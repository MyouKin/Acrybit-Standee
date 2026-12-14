"""Launch the optional offline creator without importing its runtime or trusting user paths."""

from __future__ import annotations

import asyncio
import contextlib
import json
import os
import re
import shutil
import signal
import struct
import sys
import tempfile
from pathlib import Path

from fastapi import HTTPException, UploadFile

from backend.config import LOCAL, ROOT
from backend.llm.local import LocalEngine, models, projector
from backend.persona.packs import Library, Pack, safe_path
from backend.storage.store import Store

SCRIPT = ROOT / "tools/character_creator/create.py"
PSD_LIMIT = 64 * 1024**2


def save_psd(upload: UploadFile, dest: Path):
    """Accept a bounded, square 8-bit RGB PSD. The creator subprocess checks the actual layers."""
    stream = upload.file
    stream.seek(0, 2)
    size = stream.tell()
    if not 40 <= size <= PSD_LIMIT:
        raise HTTPException(422, "请使用不超过 64 MiB 的 See-through 分层 PSD")
    stream.seek(0)
    signature, version, channels, height, width, bits, mode = struct.unpack(">4sH6xHIIHH", stream.read(26))
    if (
        signature != b"8BPS"
        or version != 1
        or channels not in (3, 4)
        or bits != 8
        or mode != 3
        or width != height
        or not 128 <= width <= 2048
    ):
        raise HTTPException(422, "需要与原图对应的正方形、8 位 RGB 分层 PSD，长边至多 2048 像素")
    stream.seek(0)
    dest.parent.mkdir(exist_ok=True, parents=True, mode=0o700)
    with tempfile.TemporaryDirectory(dir=dest.parent) as tmp:
        stage = Path(tmp) / "input.psd"
        with stage.open("wb") as fp:
            shutil.copyfileobj(stream, fp, length=1024**2)
        stage.replace(dest)


class Creator:
    def __init__(self, root: Path, library: Library, engine: LocalEngine, store: Store):
        self.store = store
        self.root = root / "creation"
        self.library = library
        self.engine = engine
        self.process: asyncio.subprocess.Process | None = None
        self.watcher: asyncio.Task | None = None
        self.owner = ""
        self.lock = asyncio.Lock()

    @staticmethod
    def binder_installed():
        site = SCRIPT.parent / ".venv/lib/python3.12/site-packages"
        return all(
            p.is_file()
            for p in [
                SCRIPT,
                SCRIPT.parent / ".venv/bin/python",
                site / "psd_tools/__init__.py",
                site / "cv2/__init__.py",
                LOCAL / "creator/PSD2Live/bin/PSD2Live",
            ]
        )

    @staticmethod
    def installed():
        tools = [
            SCRIPT.parent / ".venv/lib/python3.12/site-packages/torch/__init__.py",
            LOCAL / "creator/see-through/inference/scripts/inference_psd_quantized.py",
        ]
        if not Creator.binder_installed() or not all(p.is_file() for p in tools):
            return False
        try:
            manifest = json.loads((SCRIPT.parent / "models.json").read_text())
            # Quick completeness check after interruption. Full hashes are checked at setup.
            return all(
                (LOCAL / "creator/weights" / group / name).stat().st_size == size
                for group, model in manifest.items()
                for name, (size, _) in model["files"].items()
            )
        except (OSError, ValueError, KeyError):
            return False

    def portrait(self, slug):
        pack = self.library.items.get(slug)
        if not pack or pack.kind != "portrait":
            raise HTTPException(404, "请选择一张已导入的立绘")
        return pack

    def folder(self, slug):
        self.portrait(slug)
        return self.root / slug

    def project(self, target: str):
        """Link a local build to its source, never trusting metadata from imported archives."""
        if self.library.items[target].kind != "live2d":
            return None
        for record in self.root.glob("*/status.json"):
            slug = record.parent.name
            source = self.library.items.get(slug)
            if not source or source.kind != "portrait":
                continue
            try:
                info = json.loads(record.read_text())
            except (OSError, ValueError):
                continue
            if not isinstance(info, dict) or info.get("step") != "done" or info.get("id") != target:
                continue
            folder = record.parent
            if (folder / f"Acrybit-{target}.zip").is_file():
                return {"source": slug, "poses": (folder / "package/review/poses.png").is_file()}
        return None

    def review(self, slug):
        folder = self.folder(slug) / "package/review"
        sheet = folder / "parameters.json"
        if not sheet.is_file() or sheet.is_symlink() or sheet.stat().st_size > 2 * 1024**2:
            return {"poses": []}
        try:
            data = json.loads(sheet.read_text())
            poses = []
            for index, entry in enumerate(data["poses"][:32]):
                name = entry["id"]
                if not re.fullmatch(r"[a-z0-9_-]{1,32}", name):
                    continue
                path = folder / (name + ".png")
                if not path.is_file() or path.is_symlink() or path.resolve() != path:
                    continue
                poses.append(
                    {
                        "index": index,
                        "id": name,
                        "label": str(entry["label"])[:24],
                        "check": str(entry.get("check", ""))[:24],
                    }
                )
            return {"poses": poses, "parameters": len(data["capabilities"]["parameters"])}
        except (ValueError, KeyError, TypeError, OSError, AttributeError):
            return {"poses": []}

    def status(self, slug):
        folder = self.folder(slug)
        info = {}
        if (folder / "status.json").is_file():
            info = json.loads((folder / "status.json").read_text())
        running = self.owner == slug and self.process is not None
        if not running and info.get("step") not in (None, "done", "planned", "failed"):
            info.update(step="failed", message="上次制作已中断，保留了已完成的步骤。")
        if (folder / "planning/plan.json").is_file():
            info["plan"] = json.loads((folder / "planning/plan.json").read_text())
        if info.get("step") == "failed":
            # Avoid exposing local directories, commands, model output or service credentials.
            msg = info.get("message", "")
            info["message"] = (
                msg
                if msg.startswith(
                    ("本地视觉", "当前可用", "内存", "制作暂停", "已保护性", "另一个", "需要一对", "图像")
                )
                else "制作未完成。已保留中间素材和本机日志。"
            )
        return {
            **info,
            "running": running,
            "available": self.installed(),
            "binder": self.binder_installed(),
            "layers": (folder / "input.psd").is_file(),
            "locked": self.locked(folder),
            "busy": bool(self.owner and not running),
            "vision": any(projector(path) for path in models().values()),
        }

    @staticmethod
    def locked(folder):
        return any((folder / "prepared").glob("[!.]*.psd")) or (folder / "package/character.json").is_file()

    async def layers(self, slug: str, upload: UploadFile | None):
        async with self.lock:
            folder = self.folder(slug)
            if self.owner or self.locked(folder):
                raise HTTPException(409, "制作已开始，不能更换源 PSD")
            dest = folder / "input.psd"
            if upload is None:
                dest.unlink(missing_ok=True)
            else:
                await asyncio.to_thread(save_psd, upload, dest)
            # No completed binding to discard. Allow recovery after an invalid PSD.
            (folder / "job.json").unlink(missing_ok=True)
            return self.status(slug)

    async def start(self, slug: str, plan_only: bool, vision: bool):
        async with self.lock:
            pack = self.portrait(slug)
            if self.owner:
                raise HTTPException(409, "已有角色正在制作")
            folder = self.folder(slug)
            psd = folder / "input.psd"
            if not plan_only:
                if psd.is_file() and not self.binder_installed():
                    raise HTTPException(409, "请先安装 PSD 绑定工具")
                if not psd.is_file() and not self.installed():
                    raise HTTPException(409, "请先安装立绘转 Live2D 组件")
            if not plan_only and not (folder / "planning/plan.json").is_file():
                raise HTTPException(409, "请先生成并查看规划")
            folder.mkdir(parents=True, exist_ok=True, mode=0o700)
            target = "live-" + slug.removeprefix("local-")[:50]
            if target in self.library.items:
                raise HTTPException(409, "这个角色已在角色库")
            src = safe_path(pack.root, pack.model)
            profile = self.store.profile(slug, pack.initial)
            (folder / "persona.md").write_text(profile.persona)
            cmd = [
                sys.executable,
                str(SCRIPT),
                str(src),
                "--job",
                str(folder),
                "--name",
                profile.name,
                "--id",
                target,
                "--persona",
                str(folder / "persona.md"),
            ]
            if plan_only:
                cmd.append("--plan-only")
                if vision:
                    cmd.append("--vision")
            else:
                cmd.append("--install")
                if psd.is_file():
                    cmd.extend(["--layers-psd", str(psd)])
            if not plan_only or vision:
                await self.engine.close()
            # Inherit the app's private home only. No external endpoint/API key is accepted.
            env = {
                k: v
                for k, v in os.environ.items()
                if k
                in {
                    "DISPLAY",
                    "XAUTHORITY",
                    "XDG_RUNTIME_DIR",
                    "XDG_SESSION_TYPE",
                    "WAYLAND_DISPLAY",
                    "PATH",
                    "HOME",
                    "LANG",
                    "LC_ALL",
                    "LD_LIBRARY_PATH",
                    "CUDA_VISIBLE_DEVICES",
                    "ACRYBIT_MODEL_DIR",
                    "ACRYBIT_LLAMA_SERVER",
                    "DBUS_SESSION_BUS_ADDRESS",
                }
            }
            env.update(
                ACRYBIT_HOME=str(self.root.parent),
                PYTHONUNBUFFERED="1",
                OMP_NUM_THREADS="2",
                OPENBLAS_NUM_THREADS="2",
                PYTHONPATH=str(ROOT),
            )
            with (folder / "local.log").open("ab") as log:
                process = await asyncio.create_subprocess_exec(
                    *cmd,
                    env=env,
                    cwd=ROOT,
                    stdout=log,
                    stderr=asyncio.subprocess.STDOUT,
                    start_new_session=True,
                )
            self.owner = slug
            self.process = process
            self.watcher = asyncio.create_task(self.finish(process, folder, target, plan_only))
            return self.status(slug)

    async def finish(self, process, folder, target, plan_only):
        try:
            code = await process.wait()
            if code == 0 and not plan_only:
                path = self.library.root / target
                pack = await asyncio.to_thread(Pack.read, path)
                original = self.portrait(self.owner)
                profile = self.store.profile(self.owner, original.initial)
                profile.parameter_map = pack.initial.parameter_map
                self.store.save_profile(target, profile)
                self.library.items[target] = pack
        finally:
            if self.process is process:
                self.process = None
                self.owner = ""

    async def cancel(self, slug=None):
        async with self.lock:
            if slug and self.owner != slug:
                return
            process = self.process
            if process and process.returncode is None:
                with contextlib.suppress(ProcessLookupError):
                    os.killpg(process.pid, signal.SIGTERM)
                try:
                    await asyncio.wait_for(process.wait(), 6)
                except TimeoutError:
                    with contextlib.suppress(ProcessLookupError):
                        os.killpg(process.pid, signal.SIGKILL)
            if self.watcher:
                await asyncio.gather(self.watcher, return_exceptions=True)
                self.watcher = None
