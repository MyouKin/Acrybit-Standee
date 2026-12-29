"""Local CLI. Planning, separation, binding and rendering are independently resumable."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import zipfile
from datetime import UTC, datetime
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(ROOT))
from backend.config import HOME, ID
from backend.electron import runtime_dir
from backend.persona.packs import validate_model
from tools.character_creator.pipeline import WORK, bind, guarded, package, separate
from tools.character_creator.planning import GOAL, fingerprint, match_layers, save_plan
from tools.character_creator.report import write_report


def status(folder: Path, step: str, percent: int, message: str, **more):
    info = {
        "step": step,
        "percent": percent,
        "message": message,
        "time": datetime.now(UTC).isoformat(),
        **more,
    }
    temp = folder / "status.tmp"
    temp.write_text(json.dumps(info, ensure_ascii=False, indent=2))
    temp.replace(folder / "status.json")
    print(f"[{percent:>3}%] {message}", flush=True)


def digest(path: Path):
    with path.open("rb") as fh:
        return hashlib.file_digest(fh, "sha256").hexdigest()


def archive(folder: Path, target: Path):
    # The reproducible source archive sets mtime=0 on role templates; DOS dates start in 1980.
    with zipfile.ZipFile(
        target.with_suffix(".tmp"), "w", zipfile.ZIP_DEFLATED, compresslevel=3, strict_timestamps=False
    ) as z:
        for p in sorted(folder.rglob("*")):
            if not p.is_file() or p.is_symlink():
                continue
            z.write(p, p.relative_to(folder))
    target.with_suffix(".tmp").replace(target)


def install(folder: Path, home: Path):
    meta = json.loads((folder / "character.json").read_text())
    slug = meta["id"]
    if not re.fullmatch(ID, slug):
        raise ValueError("无效的角色标识")
    target = home / "characters" / slug
    if target.exists():
        if (
            (target / "character.json").exists()
            and (target / meta["model"]).is_file()
            and digest(target / meta["model"]) == digest(folder / meta["model"])
        ):
            raise ValueError("角色已存在，保留原有版本。新文件在工作目录的 package 内。")
        raise ValueError("已有同名角色，请使用不同的 --id，不会覆盖用户素材")
    target.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".install-", dir=target.parent) as scratch:
        temp = Path(scratch) / slug
        shutil.copytree(folder, temp, ignore=shutil.ignore_patterns("creation", "review"))
        temp.rename(target)


def run(opts, job: Path):
    src = opts.image.resolve(strict=True)
    stamp = fingerprint(src, opts.goal)
    if not re.fullmatch(ID, opts.id):
        raise ValueError("id 只接受小写英文字母、数字、下划线与短横线")
    if not 1 <= len(opts.name.strip()) <= 48:
        raise ValueError("名字长度需要在 1–48 字之间")
    status(job, "plan", 5, "分析原图与动作需求")
    planning = job / "planning"
    plan = save_plan(src, planning, opts.goal, opts.vision, opts.plan_json)
    status(
        job,
        "planned",
        12,
        f"规划包含 {len(plan.layers)} 个分件，详见 planning/PLAN.md",
        plan=plan.model_dump(exclude_none=True),
    )
    if opts.plan_only:
        return
    if opts.parts and not opts.plan_json and not opts.vision:
        raise ValueError("导入外部分件需要 --plan-json 或已经完成的视觉规划")
    psd_src = job / f"nf4-{opts.resolution}" / (src.stem + ".psd")
    if opts.layers_psd:
        psd_src = opts.layers_psd.resolve(strict=True)
    config = {
        "input": stamp,
        "resolution": opts.resolution,
        "id": opts.id,
        "mouth": not opts.no_proxy,
        "strength": opts.strength,
        "seed": opts.seed,
        "steps": opts.steps,
        "layers_psd": digest(psd_src) if opts.layers_psd else None,
        "parts": {p.name: digest(p) for p in opts.parts.glob("*.png")} if opts.parts else {},
        "plan": digest(planning / "plan.json"),
    }
    manifest = job / "job.json"
    if manifest.exists() and json.loads(manifest.read_text()) != config:
        raise ValueError("输入或制作参数改变，请使用新的 --job 目录")
    manifest.write_text(json.dumps(config, ensure_ascii=False, indent=2))
    output = job / "package"
    if not opts.parts and not psd_src.is_file():
        status(job, "separate", 20, "See-through 正在本地拆层，请保留窗口")
        psd_src = separate(src, psd_src.parent, opts.resolution, opts.seed, opts.steps)
    sorted_psd = job / "prepared" / (opts.id + ".psd")
    sorted_psd.parent.mkdir(parents=True, exist_ok=True)
    if not sorted_psd.exists():
        status(job, "layers", 61, "整理五官左右、衣饰遮挡和口型")
        tmp = sorted_psd.with_name(".work.psd")
        cmd = [str(HERE / ".venv/bin/python"), str(HERE / "layers.py"), str(src), str(psd_src), str(tmp)]
        if opts.parts:
            cmd.extend(
                ["--parts", str(opts.parts.resolve()), "--plan", str((planning / "plan.json").resolve())]
            )
        if opts.no_proxy:
            cmd.append("--no-proxy")
        guarded(cmd, ROOT, {**os.environ, "OPENBLAS_NUM_THREADS": "2", "OMP_NUM_THREADS": "2"}, gpu=False)
        for ext in (".layers.json", ".layout.json"):
            if tmp.with_suffix(ext).exists():
                tmp.with_suffix(ext).rename(sorted_psd.with_suffix(ext))
        tmp.rename(sorted_psd)
    rig = job / "rig"
    model = rig / (opts.id + ".model3.json")
    if not (rig / ".complete").is_file():
        status(job, "bind", 69, "PSD2Live 正在生成网格、变形器和 Cubism 工程")
        model = bind(sorted_psd, rig, opts.strength)
        validate_model(model)
        (rig / ".complete").touch()
    validate_model(model)
    status(job, "pack", 81, "检查模型引用与角色包")
    text = (opts.persona or ROOT / "configs/portrait.md").read_text("utf-8-sig")
    layers = sorted_psd.with_suffix(".layers.json")
    proxy = layers.exists() and json.loads(layers.read_text()).get("mouth_proxy") is True
    package(model, output, opts.name.strip(), opts.id, text, src, parts=bool(opts.parts), mouth_proxy=proxy)
    creation = output / "creation"
    creation.mkdir(exist_ok=True)
    for p in [
        *planning.glob("*.json"),
        planning / "PLAN.md",
        *sorted_psd.parent.glob("*.json"),
        sorted_psd,
        *rig.glob("*.cmo3"),
        *rig.glob("*.can3"),
        *rig.glob("*.psd2live.json"),
    ]:
        if p.is_file():
            shutil.copy2(p, creation / p.name)
    layout = sorted_psd.with_suffix(".layout.json")
    if layout.is_file():
        # Copy only files named in the validated layout, never stale parts from failed runs.
        manifest = json.loads(layout.read_text())
        manifest["name"] = opts.id
        (creation / layout.name).write_text(json.dumps(manifest, ensure_ascii=False, indent=2))
        (creation / "parts").mkdir(exist_ok=True)
        for item in manifest["layers"]:
            name = item["name"]
            if not re.fullmatch(r"[a-zA-Z][a-zA-Z0-9 _-]{0,62}", name):
                raise ValueError("分件名称不合法")
            path = Path("parts") / (name + ".png")
            shutil.copy2(sorted_psd.parent / path, creation / path)
    if not opts.parts and psd_src.is_file():
        shutil.copy2(psd_src, creation / "raw.psd")
    measurements = sorted_psd.with_suffix(".layers.json")
    if measurements.exists():
        match_layers(creation, measurements, plan, stamp["size"])
    diagnostic = next(rig.glob("*.psd2live.json"), None)
    metadata = json.loads(diagnostic.read_text()) if diagnostic else {}
    checked = False
    if (
        not opts.skip_review
        and (ROOT / ".local/sdk/runtime.js").is_file()
        and (ROOT / "frontend/dist/review.html").is_file()
    ):
        status(job, "preview", 88, "用本机 Cubism SDK 检查参数和姿态")
        node = ROOT / ".local/node/bin/node"
        subprocess.run(
            [
                str(node) if node.exists() else "node",
                str(HERE / "preview.mjs"),
                str(output),
                str(output / "review"),
            ],
            cwd=ROOT,
            # Studio deliberately starts the creator with a minimal environment.
            # Give SDK review the same sandboxed runtime as a desktop launch.
            env={**os.environ, "ELECTRON_OVERRIDE_DIST_PATH": str(runtime_dir())},
            check=True,
            timeout=105,
        )
        mapping = write_report(output / "review", metadata)
        (creation / "PENDING.md").unlink(missing_ok=True)
        (output / "parameter_map.json").write_text(json.dumps(mapping, ensure_ascii=False, indent=2))
        checked = True
    else:
        (creation / "PENDING.md").write_text(
            "尚未做 Web SDK 姿态验证。安装已授权的 Web SDK，构建桌面端后重新运行同一条命令。"
        )
    status(job, "archive", 97, "生成可直接导入的 ZIP")
    target = job / ("Acrybit-" + opts.id + ".zip")
    archive(output, target)
    if opts.install:
        install(output, HOME)
    status(
        job,
        "done",
        100,
        "角色包已生成" + ("，姿态检查已完成" if checked else "，尚未做姿态检查"),
        id=opts.id,
        checked=checked,
        archive=target.name,
    )
    print(target)


def parser():
    p = argparse.ArgumentParser(description="Acrybit 本机角色制作")
    p.add_argument("image", type=Path, help="单张中性全身 PNG / JPEG / WebP，推荐去背景")
    p.add_argument("--name", help="显示名称")
    p.add_argument("--id", help="包标识，默认按图片摘要生成")
    p.add_argument("--job", type=Path, help="制作工作目录，同参数重跑时复用已完成阶段")
    p.add_argument("--goal", default=GOAL)
    plan = p.add_mutually_exclusive_group()
    plan.add_argument(
        "--vision", nargs="?", const="auto", help="使用本机匹配的 GGUF 和 mmproj 规划，允许指定本机模型 ID"
    )
    plan.add_argument("--plan-json", type=Path, help="已有 AutoRig 风格数据清单")
    p.add_argument("--plan-only", action="store_true", help="只出规划，便于审阅")
    inputs = p.add_mutually_exclusive_group()
    inputs.add_argument("--layers-psd", type=Path, help="复用 See-through 的原始 PSD")
    inputs.add_argument("--parts", type=Path, help="按规划命名的透明 PNG 文件夹，跳过 AI 拆层")
    p.add_argument("--resolution", type=int, choices=[768, 1024, 1280], default=1024)
    p.add_argument("--seed", type=int, default=42)
    p.add_argument("--steps", type=int, choices=range(10, 51), default=30, metavar="10..50")
    p.add_argument("--strength", type=float, default=0.46)
    p.add_argument("--no-proxy", action="store_true", help="不补近似张口差分")
    p.add_argument("--persona", type=Path)
    p.add_argument("--install", action="store_true", help="另存运行包到角色库")
    p.add_argument("--skip-review", action="store_true")
    return p


def main():
    os.umask(0o077)
    opts = parser().parse_args()
    if not 0.05 <= opts.strength <= 1:
        raise ValueError("绑定幅度请设在 .05–1.0 之间")
    opts.id = opts.id or "live-" + digest(opts.image)[:10]
    opts.name = opts.name or opts.image.stem[:48]
    job = (opts.job or WORK / "jobs" / opts.id).resolve()
    job.mkdir(exist_ok=True, parents=True)
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))
    try:
        run(opts, job)
    except (Exception, KeyboardInterrupt, SystemExit) as e:
        msg = (
            "制作暂停，已保留中间文件"
            if isinstance(e, (KeyboardInterrupt, SystemExit))
            else str(e).splitlines()[0][:250]
        )
        status(job, "failed", 0, msg)
        raise


if __name__ == "__main__":
    main()
