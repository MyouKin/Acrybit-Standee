"""Headless, local-only adapter for See-through NF4 and the PSD2Live release CLI."""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
WORK = ROOT / ".local/creator"
sys.path.insert(0, str(ROOT))
from backend.resources import ComputeLease, available


def guarded(args, directory, env, *, gpu=True):
    with ComputeLease():
        info = available()
        if info.ram < (11000 if gpu else 8192) or (gpu and (not info.vram or info.vram < 8600)):
            raise RuntimeError(
                f"当前可用内存 {info.ram} MiB，显存 {info.vram} MiB。待其他任务释放资源后可继续。"
            )
        if gpu:
            limit = min(7680, info.vram - 3200)
            env["ACRYBIT_GPU_BUDGET_MB"] = str(limit)
            print(f"GPU 预算 {limit} MiB，预留 3200 MiB。", flush=True)
        with subprocess.Popen(args, cwd=directory, env=env) as process:
            try:
                lowest_ram, lowest_vram = info.ram, info.vram or 0
                while process.poll() is None:
                    try:
                        process.wait(timeout=1.25)
                    except subprocess.TimeoutExpired:
                        current = available()
                        lowest_ram = min(lowest_ram, current.ram)
                        lowest_vram = min(lowest_vram, current.vram or 0)
                        if current.tight(gpu):
                            raise RuntimeError(
                                f"已保护性停止制作。可用内存 {current.ram} MiB，显存 {current.vram} MiB。"
                            )
                print(f"运行期最低可用内存 {lowest_ram} MiB，最低空闲显存 {lowest_vram} MiB。")
                if process.returncode:
                    raise subprocess.CalledProcessError(process.returncode, args)
            finally:
                if process.poll() is None:
                    process.terminate()
                    try:
                        process.wait(timeout=3)
                    except subprocess.TimeoutExpired:
                        process.kill()


def separate(src: Path, out: Path, resolution=1024, seed=42, steps=30):
    directory = WORK / "see-through"
    python = HERE / ".venv/bin/python"
    if not python.exists() or not directory.exists():
        raise RuntimeError("请先运行 python3 tools/character_creator/setup.py")
    script = directory / "inference/scripts/inference_psd_quantized.py"
    env = {
        **os.environ,
        "PYTHONPATH": f"{directory}/common:{directory}",
        "HF_HUB_OFFLINE": "1",
        "HF_HOME": str(WORK / "hf"),
        "MPLCONFIGDIR": str(WORK / "mpl"),
        "PYTHONUNBUFFERED": "1",
        "PYTORCH_ALLOC_CONF": "expandable_segments:True",
        "OMP_NUM_THREADS": "4",
        "OPENBLAS_NUM_THREADS": "4",
    }
    args = [
        str(python),
        str(HERE / "limited_inference.py"),
        str(script),
        "--srcp",
        str(src.resolve()),
        "--save_dir",
        str(out.resolve()),
        "--seed",
        str(seed),
        "--resolution",
        str(resolution),
        "--num_inference_steps",
        str(steps),
        "--resolution_depth",
        "768",
        "--group_offload",
        "--quant_mode",
        "nf4",
        "--save_to_psd",
        "--tblr_split",
        "--repo_id_layerdiff",
        str(WORK / "weights/layers"),
        "--repo_id_depth",
        str(WORK / "weights/depth"),
    ]
    out.mkdir(exist_ok=True, parents=True)
    guarded(args, directory, env)
    files = [p for p in [out / (src.stem + ".psd"), *sorted((out / src.stem).glob("*.psd"))] if p.is_file()]
    if not files:
        raise RuntimeError("未找到分层 PSD，请查看各个中间 PNG")
    return next((f for f in files if "depth" not in f.name.lower()), files[0])


def bind(psd: Path, directory: Path, strength=0.46, atlas=4096):
    directory.mkdir(exist_ok=True, parents=True)
    runtime = Path(os.environ.get("PSD2LIVE_EXE", WORK / "PSD2Live/bin/PSD2Live"))
    if not runtime.is_file():
        raise RuntimeError("找不到 PSD2Live，请运行 setup.py 或指定 PSD2LIVE_EXE")
    env = {**os.environ, "HOME": str(WORK), "JAVA_TOOL_OPTIONS": f"-Duser.home={WORK} -Xmx5g"}
    guarded(
        [
            str(runtime.resolve()),
            "--input",
            str(psd.resolve()),
            "--output",
            str(directory.resolve()),
            "--lang",
            "en",
            "--atlas",
            str(atlas),
            "--mesh-spacing",
            "48",
            "--head-strength",
            str(strength),
            "--body-strength",
            "0.6",
            "--no-see-through",
        ],
        WORK,
        env,
        gpu=False,
    )
    models = list(directory.rglob("*.model3.json"))
    if not models:
        raise RuntimeError("没有导出运行包，已保留制作文件")
    return models[0]


def package(
    model: Path,
    output: Path,
    display_name: str,
    slug: str,
    persona: str,
    original: Path | None = None,
    *,
    parts=False,
    mouth_proxy=False,
):
    output.mkdir(parents=True, exist_ok=True)
    shutil.copytree(
        model.parent,
        output / "model",
        dirs_exist_ok=True,
        ignore=shutil.ignore_patterns(
            "*.cmo3", "*.psd", "*.psd2live", "*.psd2live.json", "*.can3", "*.log", ".complete"
        ),
    )
    if mouth_proxy:
        entry = output / "model" / model.name
        manifest = json.loads(entry.read_text())
        manifest["AcrybitFace"] = "psd2live-proxy-v1"
        entry.write_text(json.dumps(manifest, ensure_ascii=False, indent=2))
    if original:
        shutil.copy2(original, output / ("original" + original.suffix))
    meta = {
        "id": slug,
        "name": display_name,
        "alt": display_name,
        "model": "model/" + model.name,
        "kind": "live2d",
        "greeting": "回来啦。要不要一起歇一会儿？",
        "credit": "本机分件绑定 · PSD2Live" if parts else "本机制作 · See-through / PSD2Live",
    }
    (output / "character.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2))
    (output / "persona.md").write_text(persona)
    for file in ["behavior.json", "voice.json", "parameter_map.json"]:
        shutil.copy2(ROOT / "characters/hiyori-demo" / file, output / file)
    return output
