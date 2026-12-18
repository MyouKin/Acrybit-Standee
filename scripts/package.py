"""Produce a reproducible source tarball. No SDK, demos, user media, runtime or credentials."""

from __future__ import annotations

import gzip
import hashlib
import io
import tarfile
import tomllib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
VERSION = tomllib.loads((ROOT / "pyproject.toml").read_text())["project"]["version"]
OUTPUT = ROOT / ".local/exports" / f"Acrybit-{VERSION}-source.tar.gz"
FILES = [
    ".gitignore",
    "AGENTS.md",
    "THIRD_PARTY_NOTICES.md",
    "frontend/.prettierrc.json",
    "docs/ARCHITECTURE.md",
    "docs/HARDWARE_CN.md",
    "docs/WAVESHARE_P4_35.md",
    "firmware/waveshare_p4/.gitignore",
    "firmware/waveshare_p4/CMakeLists.txt",
    "firmware/waveshare_p4/sdkconfig.defaults",
    "firmware/waveshare_p4/partitions.csv",
    "firmware/waveshare_p4/dependencies.lock",
    "firmware/waveshare_p4/main/CMakeLists.txt",
    "firmware/waveshare_p4/main/idf_component.yml",
    "firmware/waveshare_p4/main/main.c",
    "firmware/waveshare_p4/main/camera.c",
    "firmware/waveshare_p4/main/camera.h",
    "firmware/waveshare_p4/main/panel.c",
    "firmware/waveshare_p4/main/panel.h",
    "tools/device_simulator/waveshare.json",
    "model/prototype.html",
    "model/src/prototype.js",
    "model/src/prototype.css",
    "model/src/brand.svg",
    "model/src/check_prototype.mjs",
    "docs/DISPLAY_IDEAS.md",
    "docs/CAMERA_CALIBRATION.md",
    "docs/CHARACTER_CREATOR.md",
    "docs/EMBEDDED_PORTING.md",
    "docs/PROTOCOL.md",
    "docs/REFERENCES.md",
    "docs/TEST_REPORT.md",
    "docs/board-9x6-24mm.svg",
    "README.md",
    "pyproject.toml",
    "start.sh",
    "uv.lock",
    "frontend/index.html",
    "frontend/review.html",
    "frontend/tsconfig.json",
    "frontend/vite.config.ts",
    "frontend/package.json",
    "frontend/package-lock.json",
    "frontend/public/mark.svg",
    "tools/character_creator/pyproject.toml",
    "tools/character_creator/uv.lock",
    "tools/character_creator/models.json",
    "configs/portrait.md",
    "configs/whisper.json",
]
FOLDERS = {
    "backend": {".py"},
    "desktop": {".py", ".cjs"},
    "scripts": {".py", ".sh"},
    "tests": {".py"},
    "frontend/scripts": {".mjs"},
    "frontend/tests": {".ts", ".mjs"},
    "frontend/src": {".ts", ".vue", ".css"},
    "tools/esp32_qemu": {".c", ".h", ".ld", ".S", ".py", ".md"},
    "tools/device_simulator": {".js", ".html", ".css"},
    "tools/embedded_export": {".c", ".h", ".py"},
    "tools/motion_workshop": {".py"},
}


def sources(root: Path):
    include = [root / name for name in FILES]
    for char in ["acry", "mao-demo", "hiyori-demo"]:
        for name in ["behavior.json", "character.json", "parameter_map.json", "persona.md", "voice.json"]:
            include.append(root / "characters" / char / name)
    for pattern in ["*.py", "*.mjs"]:
        include.extend((root / "tools/character_creator").glob(pattern))
    for folder, extensions in FOLDERS.items():
        for path in (root / folder).rglob("*"):
            parts = path.relative_to(root).parts
            if any(s in {"node_modules", "dist", "build", "workspace"} for s in parts):
                continue
            if path.suffix not in extensions or any(s.startswith(".") or s == "__pycache__" for s in parts):
                continue
            include.append(path)
    for path in sorted(set(include)):
        # Reject symlinks, including in parent paths. Do not dereference a user's home.
        if not path.is_file() or path.resolve() != path or path.stat().st_size > 4 * 1024**2:
            raise ValueError(f"无法打包 {path.relative_to(root)}")
        yield path


def build(root: Path = ROOT, dest: Path = OUTPUT):
    dest.parent.mkdir(exist_ok=True, parents=True)
    stage = dest.with_suffix(".part")
    count = 0
    with (
        stage.open("wb") as raw,
        gzip.GzipFile(filename="", fileobj=raw, mode="wb", mtime=0) as out,
        tarfile.open(mode="w|", fileobj=out, format=tarfile.GNU_FORMAT) as tar,
    ):
        for path in sources(root):
            data = path.read_bytes()
            if b"\0" in data:
                raise ValueError(f"源码包不包含二进制文件 {path}")
            data.decode("utf-8")
            info = tarfile.TarInfo("Acrybit/" + path.relative_to(root).as_posix())
            info.mode = 0o755 if path.suffix == ".sh" else 0o644
            info.size = len(data)
            tar.addfile(info, io.BytesIO(data))
            count += 1
    stage.replace(dest)
    digest = hashlib.sha256(dest.read_bytes()).hexdigest()
    dest.with_suffix(dest.suffix + ".sha256").write_text(f"{digest}  {dest.name}\n")
    return count, digest


if __name__ == "__main__":
    count, digest = build()
    print(f"{OUTPUT} · {count} files · SHA-256 {digest}")
