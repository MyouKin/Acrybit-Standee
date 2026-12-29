"""Offline development components for a private, same-user Ubuntu x86-64 transfer."""

import hashlib
import json
import os
import shutil
import subprocess
import sys
import tarfile
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
LOCAL = ROOT / ".local"
PACKS = ("desktop", "binder", "p4")


def digest(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def python_files(rel):
    with tempfile.TemporaryDirectory(dir=LOCAL) as tmp:
        base = Path(tmp) / "runtime"
        command = ["uv", "sync", "--frozen", "--project", str((ROOT / rel).parent)]
        if rel == ".venv":
            command.extend(["--group", "dev"])
        subprocess.run(command, env={**os.environ, "UV_PROJECT_ENVIRONMENT": str(base)}, check=True)
        for sub in ("bin", "lib", "share"):
            if (base / sub).is_dir():
                yield base / sub, rel + "/" + sub


def inputs(group):
    # The new interpreter will create local launchers and pyvenv.cfg on the target.
    if group == "desktop":
        if sys.version_info[:2] != (3, 12) or sys.prefix == sys.base_prefix:
            raise ValueError("请使用项目的 .venv/bin/python")
        base = Path(sys.base_prefix).resolve()
        if not base.name.startswith("cpython-3.12."):
            raise ValueError("离线环境需要 uv 管理的独立 Python 3.12")
        yield base, ".local/portable/python"
        yield Path(shutil.which("uv")).resolve(), ".local/bin/uv"
        yield from python_files(".venv")
        paths = [".local/node", "frontend/node_modules"]
    elif group == "binder":
        yield from python_files("tools/character_creator/.venv")
        paths = [".local/creator/PSD2Live", ".local/downloads/psd2live.tar.gz"]
    elif group == "p4":
        paths = [
            ".local/p4/esp-idf-5.5.5",
            ".local/p4/espressif/tools",
            ".local/p4/pyidf/bin",
            ".local/p4/pyidf/lib",
            "firmware/waveshare_p4/managed_components",
            ".local/embedded/el2d",
            ".local/embedded/revision",
            ".local/downloads/el2d-lite.tar.gz",
        ]
        for tool in sorted((LOCAL / "esp32_qemu").glob("toolchain-*")):
            paths.append(str(tool.relative_to(ROOT)))
    else:
        raise ValueError(group)
    for name in paths:
        p = ROOT / name
        if p.exists():
            yield p, name


def make_pack(group, out):
    out.mkdir(mode=0o700, parents=True, exist_ok=True)
    name = group + ".tar.zst"
    dest = out / name
    partial = out / (name + ".part")
    size = 0

    def include(info):
        nonlocal size
        path = Path(info.name)
        if path.name in {".git", "__pycache__", ".pytest_cache", ".npmrc", ".env", ".DS_Store"}:
            return None
        if path.suffix.lower() in {
            ".log",
            ".pyc",
            ".pyo",
            ".gguf",
            ".safetensors",
            ".task",
            ".ckpt",
            ".onnx",
            ".pt",
            ".pth",
            ".tflite",
        }:
            return None
        if (
            path.parent.name == "bin"
            and path.parent.parent.name in {".venv", "pyidf"}
            and path.name.startswith(("activate", "deactivate", "python"))
        ):
            return None
        if info.issym() and os.path.isabs(info.linkname):
            raise ValueError(f"不允许绝对软链接 {path}")
        if not (info.issym() or info.islnk() or info.isfile() or info.isdir()):
            raise ValueError(f"不支持的文件 {path}")
        info.uid = info.gid = 0
        info.uname = info.gname = ""
        size += info.size
        return info

    with (
        partial.open("wb") as f,
        subprocess.Popen(["zstd", "-q", "-T3", "-2", "-c"], stdin=subprocess.PIPE, stdout=f) as proc,
    ):
        with proc.stdin, tarfile.open(fileobj=proc.stdin, mode="w|", bufsize=1024 * 1024) as archive:
            for src, target in inputs(group):
                archive.add(src, arcname=target, filter=include)
        if proc.wait():
            raise RuntimeError("压缩失败")
    partial.replace(dest)
    meta = {"size": dest.stat().st_size, "unpacked": size, "sha256": digest(dest)}
    (out / (name + ".json")).write_text(json.dumps(meta))
    print(name, meta, flush=True)


if __name__ == "__main__":
    os.umask(0o077)
    make_pack(sys.argv[1], Path(sys.argv[2]))
