"""Produce a reproducible source tarball. No SDK, demos, user media, runtime or credentials."""

from __future__ import annotations

import gzip
import hashlib
import io
import json
import os
import re
import tarfile
import tomllib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
VERSION = tomllib.loads((ROOT / "pyproject.toml").read_text())["project"]["version"]
OUTPUT = ROOT / ".local/exports" / f"Acrybit-{VERSION}-source.tar.gz"
FILES = [
    ".gitignore",
    ".github/release-notes.md",
    ".github/workflows/build.yml",
    "frontend/studio.html",
    "frontend/public/manifest.webmanifest",
    "frontend/capacitor.config.json",
    "frontend/android/.gitignore",
    "frontend/android/app/.gitignore",
    "frontend/android/app/build.gradle",
    "frontend/android/app/capacitor.build.gradle",
    "frontend/android/app/proguard-rules.pro",
    "frontend/android/app/src/main/AndroidManifest.xml",
    "frontend/android/app/src/main/java/studio/acrybit/standee/MainActivity.java",
    "frontend/android/app/src/main/java/studio/acrybit/standee/PerformanceFiles.java",
    "frontend/android/app/src/main/java/studio/acrybit/standee/P4Display.java",
    "frontend/android/app/src/main/java/studio/acrybit/standee/P4Frame.java",
    "frontend/android/app/src/main/res/mipmap-anydpi/acrybit.xml",
    "frontend/android/app/src/main/res/layout/activity_main.xml",
    "frontend/android/app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml",
    "frontend/android/app/src/main/res/values/ic_launcher_background.xml",
    "frontend/android/app/src/main/res/values/legacy.xml",
    "frontend/android/app/src/main/res/values/strings.xml",
    "frontend/android/app/src/main/res/values/styles.xml",
    "frontend/android/app/src/main/res/xml/file_paths.xml",
    "frontend/android/build.gradle",
    "frontend/android/capacitor.settings.gradle",
    "frontend/android/gradle.properties",
    "frontend/android/gradle/wrapper/gradle-wrapper.properties",
    "frontend/android/gradlew",
    "frontend/android/gradlew.bat",
    "frontend/android/settings.gradle",
    "frontend/android/variables.gradle",
    "AGENTS.md",
    "THIRD_PARTY_NOTICES.md",
    "frontend/.prettierrc.json",
    "docs/ARCHITECTURE.md",
    "docs/GUIDE.md",
    "docs/MIGRATION.md",
    "docs/PLATFORMS.md",
    "docs/PERFORMANCE.md",
    "docs/ANDROID_STUDIO.md",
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
    "firmware/waveshare_p4/main/camera_meter.h",
    "firmware/waveshare_p4/main/camera_ov5647.json",
    "firmware/waveshare_p4/main/downscale.h",
    "firmware/waveshare_p4/main/gallery.c",
    "firmware/waveshare_p4/main/local_mesh.c",
    "firmware/waveshare_p4/main/local_mesh.h",
    "firmware/waveshare_p4/main/local_style.c",
    "firmware/waveshare_p4/main/local_style.h",
    "firmware/waveshare_p4/main/resident.c",
    "firmware/waveshare_p4/main/resident.h",
    "firmware/waveshare_p4/main/solved_pose.h",
    "firmware/waveshare_p4/main/sleep_timer.h",
    "firmware/waveshare_p4/main/panel.c",
    "firmware/waveshare_p4/main/panel.h",
    "firmware/waveshare_p4/main/placement.h",
    "tools/device_simulator/waveshare.json",
    "model/prototype.html",
    "model/src/prototype.js",
    "model/src/prototype.css",
    "model/src/brand.svg",
    "model/src/check_prototype.mjs",
    "docs/DISPLAY_IDEAS.md",
    "docs/CAMERA_CALIBRATION.md",
    "docs/CHARACTER_CREATOR.md",
    "docs/PORTRAIT_LAYERS.md",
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
    "configs/vision.json",
    "configs/cubism.json",
]
FOLDERS = {
    "backend": {".py"},
    "desktop": {".py", ".cjs"},
    "scripts": {".py", ".sh"},
    "tests": {".py"},
    "frontend/scripts": {".mjs"},
    "frontend/tests": {".ts", ".mjs"},
    "frontend/src": {".ts", ".vue", ".css", ".frag"},
    "tools/esp32_qemu": {".c", ".h", ".ld", ".S", ".py", ".md"},
    "tools/device_simulator": {".js", ".html", ".css"},
    "tools/embedded_export": {".c", ".h", ".py", ".mjs", ".ts"},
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


def check_versions(tag: str | None = None):
    frontend = ROOT / "frontend"
    package = json.loads((frontend / "package.json").read_text(encoding="utf-8"))
    lock = json.loads((frontend / "package-lock.json").read_text(encoding="utf-8"))
    gradle = (frontend / "android/app/build.gradle").read_text(encoding="utf-8")
    android = re.search(r'versionName\s+"([^"]+)"', gradle)
    versions = {VERSION, package["version"], lock["version"], lock["packages"][""]["version"]}
    if not android or versions != {android[1]} or not re.fullmatch(r"\d+\.\d+\.\d+", VERSION):
        raise ValueError("请同步 pyproject.toml、frontend/package*.json 与 Android versionName")
    if tag is not None and tag != "v" + VERSION:
        raise ValueError(f"发行标签必须为 v{VERSION}")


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
    check_versions(os.getenv("GITHUB_REF_NAME") if os.getenv("GITHUB_REF_TYPE") == "tag" else None)
    count, digest = build()
    print(f"{OUTPUT} · {count} files · SHA-256 {digest}")
