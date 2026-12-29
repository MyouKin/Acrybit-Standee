"""Create one native, movable desktop distribution with no private data."""

from __future__ import annotations

import base64
import hashlib
import json
import os
import platform
import shutil
import subprocess
import sys
import tarfile
import tempfile
import zipfile
from pathlib import Path

if __package__:
    from .package import ROOT, VERSION, sources
else:
    from package import ROOT, VERSION, sources

PYTHON = "3.12.16"
WORK = ROOT / ".local/platform"
OUT = ROOT / ".local/exports"
WINDOWS = sys.platform == "win32"


def check_links(src: Path, skip=()):
    if src.resolve() != src:
        raise ValueError(f"拒绝链接目录 {src}")
    for path in src.rglob("*"):
        if (
            path not in skip
            and path.is_symlink()
            and (not path.resolve().is_relative_to(src) or Path(os.readlink(path)).is_absolute())
        ):
            raise ValueError(f"发行目录包含外部链接 {path}")


def copytree(src: Path, dest: Path, skip=()):
    check_links(src, skip)

    def ignore(parent, names):
        return [
            name
            for name in names
            if name == "__pycache__" or name.endswith((".pyc", ".pyo")) or Path(parent) / name in skip
        ]

    shutil.copytree(src, dest, symlinks=True, dirs_exist_ok=True, ignore=ignore)


def runtime(app: Path):
    env = {
        **os.environ,
        "UV_PYTHON_INSTALL_DIR": str(WORK / "runtimes"),
        "UV_PROJECT_ENVIRONMENT": str(WORK / "base"),
        "UV_LINK_MODE": "copy",
    }
    subprocess.run(["uv", "python", "install", PYTHON, "--no-bin"], cwd=ROOT, env=env, check=True)
    python = Path(
        subprocess.check_output(
            ["uv", "python", "find", "--managed-python", "--no-project", PYTHON], cwd=ROOT, env=env, text=True
        ).strip()
    )
    if not python.resolve().is_relative_to(WORK / "runtimes"):
        raise ValueError("需要项目私有的独立 Python 运行时")
    subprocess.run(
        ["uv", "sync", "--frozen", "--no-dev", "--python", str(python)], cwd=ROOT, env=env, check=True
    )
    base = python.parent if WINDOWS else python.parent.parent
    target = app / "runtime"
    copytree(base, target)
    lib = Path("Lib/site-packages" if WINDOWS else "lib/python3.12/site-packages")
    copytree(WORK / "base" / lib, target / lib)
    # uv's virtualenv helper is not part of a normal interpreter.
    for filename in ("_virtualenv.pth", "_virtualenv.py"):
        (target / lib / filename).unlink(missing_ok=True)
    return target / python.relative_to(base)


# Linux can assemble the official target runtimes and wheels. Only a native build can run the smoke test.
CROSS = {
    "windows-x64": ("windows-x86_64-none", "x86_64-pc-windows-msvc", "win32", "x64"),
    "macos-arm64": ("macos-aarch64-none", "aarch64-apple-darwin", "darwin", "arm64"),
}


def stage_esbuild(app: Path, system: str, cpu: str) -> Path:
    """Embed a verified official CLI so an optional SDK install needs no Node or npm."""
    platform_id = {"windows": "win32", "macos": "darwin", "linux": "linux"}[system]
    key = f"@esbuild/{platform_id}-{cpu}"
    project = ROOT / "frontend"
    package = json.loads((project / "package-lock.json").read_text(encoding="utf-8"))["packages"][
        "node_modules/" + key
    ]
    url = package["resolved"]
    if not url.startswith("https://registry.npmjs.org/" + key + "/-/"):
        raise ValueError("esbuild 源地址不符合锁文件")
    dest = WORK / "esbuild"
    dest.mkdir(parents=True, exist_ok=True)
    archive = dest / url.rsplit("/", 1)[-1]

    def valid():
        if not archive.is_file():
            return False
        with archive.open("rb") as handle:
            actual = base64.b64encode(hashlib.file_digest(handle, "sha512").digest()).decode("ascii")
        return package["integrity"] == "sha512-" + actual

    if not valid():
        with tempfile.TemporaryDirectory(dir=dest) as temp:
            npm = shutil.which("npm")
            if not npm:
                raise RuntimeError("需要 npm")
            subprocess.run(
                [npm, "pack", "--ignore-scripts", "--prefer-offline", "--silent", url], cwd=temp, check=True
            )
            files = list(Path(temp).glob("*.tgz"))
            if len(files) != 1:
                raise ValueError("esbuild 归档无效")
            files[0].replace(archive)
    if not valid():
        raise ValueError("esbuild 目标系统包未通过校验")
    member = "package/esbuild.exe" if system == "windows" else "package/bin/esbuild"
    target = app / "tools" / Path(member).name
    target.parent.mkdir(parents=True, exist_ok=True)
    with tarfile.open(archive, "r:gz") as bundle:
        info = bundle.getmember(member)
        if not info.isfile() or info.size > 32 * 1024**2:
            raise ValueError("esbuild 内容无效")
        with bundle.extractfile(info) as source, target.open("wb") as out:
            shutil.copyfileobj(source, out)
    target.chmod(0o755)
    shutil.copyfile(project / "node_modules/esbuild/LICENSE.md", target.parent / "esbuild-LICENSE.md")
    return target


def target_runtime(app: Path, target: str):
    platform_id, wheel_target, electron_os, electron_arch = CROSS[target]
    is_windows = electron_os == "win32"
    env = {**os.environ, "UV_PYTHON_INSTALL_DIR": str(WORK / "runtimes"), "MACOSX_DEPLOYMENT_TARGET": "14.0"}
    key = f"cpython-{PYTHON}-{platform_id}"
    base = WORK / "runtimes" / key
    python = Path("python.exe" if is_windows else "bin/python3.12")
    lib = Path("Lib/site-packages" if is_windows else "lib/python3.12/site-packages")
    stage = app / "runtime"
    subprocess.run(["uv", "python", "install", key, "--no-bin"], cwd=ROOT, env=env, check=True)
    # uv adds a host-only, absolute 'python' symlink when staging Windows on Linux.
    copytree(base, stage, skip=(base / "python",) if is_windows else ())
    with tempfile.TemporaryDirectory(dir=WORK) as temp:
        reqs = Path(temp) / "locked.txt"
        deps = Path(temp) / "wheels"
        subprocess.run(
            [
                "uv",
                "export",
                "--frozen",
                "--no-dev",
                "--no-emit-project",
                "--no-header",
                "--output-file",
                str(reqs),
            ],
            cwd=ROOT,
            env=env,
            stdout=subprocess.DEVNULL,
            check=True,
        )
        subprocess.run(
            [
                "uv",
                "pip",
                "install",
                "--target",
                str(deps),
                "--python-platform",
                wheel_target,
                "--python-version",
                PYTHON,
                "--require-hashes",
                "--no-build",
                "--link-mode",
                "copy",
                "-r",
                str(reqs),
            ],
            cwd=ROOT,
            env=env,
            check=True,
        )
        copytree(deps, stage / lib, skip=(deps / "bin", deps / "Scripts"))
    electron = app / "frontend/node_modules/electron/dist"
    electron.mkdir(parents=True, exist_ok=True)
    subprocess.run(
        ["node", "frontend/scripts/fetch-electron.mjs", electron_os, electron_arch, str(electron)],
        cwd=ROOT,
        env=env,
        check=True,
    )
    check_links(electron)
    extension = ".pyd" if is_windows else ".so"
    binaries = [
        stage / python,
        app / "tools" / ("esbuild.exe" if is_windows else "esbuild"),
        electron / ("electron.exe" if is_windows else "Electron.app/Contents/MacOS/Electron"),
    ]
    for name in ("cv2", "numpy", "pydantic_core", "PIL"):
        native = list((stage / lib / name).rglob("*" + extension))
        if not native:
            raise ValueError(f"缺少 {name} 目标系统扩展")
        binaries.extend(native)
    for file in binaries:
        with file.open("rb") as binary:
            header = binary.read(64)
            if is_windows:
                binary.seek(int.from_bytes(header[60:64], "little"))
                correct = header[:2] == b"MZ" and binary.read(6) == b"PE\0\0\x64\x86"
            else:
                # Mach-O arm64 or a universal binary containing an arm64 slice.
                correct = header[:8] == bytes.fromhex("cf fa ed fe 0c 00 00 01")
                if header[:4] in (bytes.fromhex("cafebabe"), bytes.fromhex("cafebabf")):
                    stride = 20 if header[3] == 0xBE else 32
                    binary.seek(8)
                    correct = any(
                        binary.read(stride)[:4] == bytes.fromhex("01 00 00 0c")
                        for _ in range(min(int.from_bytes(header[4:8], "big"), 32))
                    )
            if not correct:
                raise ValueError(f"架构与 {target} 不匹配 {file}")
    print(f"{target} · 已验证 {len(binaries)} 个目标二进制架构。需要在目标系统验证启动。", flush=True)
    return stage / python


def entrypoint(app: Path, python: Path, system: str):
    executable = python.relative_to(app)
    if system == "windows":
        executable = executable.as_posix().replace("/", chr(92))
        path = app / "Acrybit.cmd"
        path.write_text(
            '@echo off\nsetlocal\ncd /d "%~dp0"\nset PYTHONHOME=\nset PYTHONPATH=\n'
            f'"%~dp0{executable}" -E -X utf8 -m backend.launch %*\n'
            "if errorlevel 1 pause\n",
            encoding="ascii",
            newline="\r\n",
        )
    else:
        path = app / ("Acrybit.command" if system == "macos" else "Acrybit")
        path.write_text(
            '#!/bin/sh\nset -eu\numask 077\ncd "$(dirname "$0")"\n'
            f'exec "./{executable.as_posix()}" -E -X utf8 -m backend.launch "$@"\n',
            encoding="utf-8",
        )
        path.chmod(0o755)
    (app / "使用说明.txt").write_text(
        "解压到可写目录，运行 " + path.name + "。仅浏览器模式可在终端追加 --web。\n"
        "角色、设置和动作保存在本目录的 .local 下。升级前保留此目录，分享时不要包含它。\n"
        "未打包私人角色、推理模型或 Cubism SDK。Live2D 需用户授权后的本机 SDK。\n",
        encoding="utf-8",
    )


def check(app: Path, python: Path):
    # Import and exercise a clean, authenticated loopback app without opening Electron or USB.
    code = """
import sys, tempfile
from pathlib import Path
from backend.electron import executable
from backend.main import create_app
from fastapi.testclient import TestClient
assert executable().is_file()
assert not {'torch', 'onnxruntime'} & set(sys.modules)
with tempfile.TemporaryDirectory() as tmp:
    with TestClient(create_app(Path(tmp),'probe'),base_url='http://127.0.0.1:8190') as c:
        assert c.get('/').status_code==200
        assert c.get('/studio.html').status_code==200
        assert c.get('/api/state').status_code==401
        assert c.post('/session', headers={'x-session':'probe'}).status_code==204
        state=c.get('/api/state').json()
        assert [ch['id'] for ch in state['characters']]==['acry']
        assert not state['sdk']
        assert c.get('/api/performances').json()==[]
"""
    subprocess.run(
        [str(python), "-E", "-B", "-X", "utf8", "-c", code],
        cwd=app,
        check=True,
        env={**os.environ, "ACRYBIT_HOME": str(WORK / "probe")},
    )
    # Only the sandbox helper cache may be created in an otherwise clean stage.
    if (app / ".local").exists():
        shutil.rmtree(app / ".local")


def public_files(app: Path, vision: dict[str, str]):
    forbidden = {
        ".gguf",
        ".vrm",
        ".vrma",
        ".onnx",
        ".task",
        ".acrymotion",
        ".acrysdk",
        ".sqlite3",
        ".moc3",
        ".env",
        ".safetensors",
        ".psd",
        ".p12",
        ".jks",
        ".keystore",
    }
    approved = {app / "vision" / name for name in vision}
    for path in approved:
        if path.resolve() != path:
            raise ValueError("发行包内识别组件不能是链接")
        with path.open("rb") as handle:
            if hashlib.file_digest(handle, "sha256").hexdigest() != vision[path.name]:
                raise ValueError(f"动捕文件校验失败 {path.name}")
    for child in app.rglob("*"):
        if child in approved:
            continue
        if child.suffix.lower() in forbidden or child.name in {
            ".local",
            ".env",
            "token.txt",
            "acrybit.sqlite3",
        }:
            raise ValueError(f"私有文件不可进入发行包 {child}")


def bundle(target="native", vision: dict[str, str] | None = None):
    vision = vision or {}
    WORK.mkdir(parents=True, exist_ok=True)
    OUT.mkdir(parents=True, exist_ok=True)
    system = {"win32": "windows", "darwin": "macos", "linux": "linux"}[sys.platform]
    cpu = {"x86_64": "x64", "amd64": "x64", "aarch64": "arm64"}.get(
        platform.machine().lower(), platform.machine().lower()
    )
    if target != "native":
        system, cpu = target.split("-")
    name = f"Acrybit-{VERSION}-{system}-{cpu}"
    archive = OUT / (name + (".zip" if system == "windows" else ".tar.gz"))
    with tempfile.TemporaryDirectory(dir=WORK, prefix="native-") as temp:
        app = Path(temp) / "Acrybit"
        for src in sources(ROOT):
            rel = src.relative_to(ROOT)
            if not (
                rel.parts[0] in {"backend", "desktop", "characters", "configs"}
                or rel.parts[:2] == ("tools", "device_simulator")
                or rel.as_posix()
                in {
                    "THIRD_PARTY_NOTICES.md",
                    "README.md",
                    "docs/PLATFORMS.md",
                    "docs/PERFORMANCE.md",
                    "scripts/assets.py",
                    "scripts/hf_assets.py",
                    "scripts/setup_extras.py",
                    "scripts/setup_demo_models.py",
                }
            ):
                continue
            (app / rel).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(src, app / rel)
        copytree(ROOT / "frontend/dist", app / "frontend/dist")
        if vision:
            (app / "vision").mkdir()
            for filename in vision:
                shutil.copyfile(ROOT / ".local/downloads" / filename, app / "vision" / filename)
        cli = stage_esbuild(app, system, cpu)
        if target == "native":
            subprocess.run([str(cli), "--version"], cwd=app, check=True)
            folder = "frontend/node_modules/electron/dist"
            copytree(ROOT / folder, app / folder)
            python = runtime(app)
        else:
            python = target_runtime(app, target)
        entrypoint(app, python, system)
        if target == "native":
            check(app, python)
        public_files(app, vision)
        part = archive.with_suffix(".part")
        if system == "windows":
            with zipfile.ZipFile(part, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=4) as out:
                for file in app.rglob("*"):
                    if file.is_file():
                        out.write(file, file.relative_to(app.parent).as_posix())
        else:
            with tarfile.open(part, "w:gz", compresslevel=4) as out:
                out.add(app, arcname="Acrybit")
        part.replace(archive)
    return archive
