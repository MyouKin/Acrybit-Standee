"""Build the desktop, local browser, installable web or Android Studio from the same lock files."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tarfile
import tempfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FRONT = ROOT / "frontend"
LOCAL = ROOT / ".local"
EXPORTS = LOCAL / "exports"
ANDROID = FRONT / "android"
WINDOWS = os.name == "nt"
PYTHON = ROOT / (".venv/Scripts/python.exe" if WINDOWS else ".venv/bin/python")
WRAPPER_SHA = "7d3a4ac4de1c32b59bc6a4eb8ecb8e612ccd0cf1ae1e99f66902da64df296172"


def command(*args, cwd=ROOT, env=None):
    subprocess.run([str(x) for x in args], cwd=cwd, check=True, env=env)


def tool(name):
    path = shutil.which(name)
    if not path:
        raise SystemExit(f"需要 {name}，请参照 docs/PLATFORMS.md 安装后重试")
    return path


def checksum(path: Path):
    with path.open("rb") as f:
        digest = hashlib.file_digest(f, "sha256").hexdigest()
    path.with_suffix(path.suffix + ".sha256").write_text(f"{digest}  {path.name}\n", encoding="utf-8")
    print(f"{path} · {path.stat().st_size / 1024**2:.1f} MiB · {digest}", flush=True)


def version():
    return json.loads((FRONT / "package.json").read_text(encoding="utf-8"))["version"]


def prepare_node(electron: bool, clean=False):
    node, npm = tool("node"), tool("npm")
    command(node, "-e", "if(parseInt(process.versions.node)<24)throw Error('Node 24+ required')", cwd=FRONT)
    files = (FRONT / "package.json", FRONT / "package-lock.json")
    digest = "".join(
        f"{hashlib.sha256(p.read_bytes()).hexdigest()}  {p.relative_to(ROOT).as_posix()}\n" for p in files
    )
    stamp = LOCAL / "node.stamp"
    existing = (FRONT / "node_modules/vite/package.json").is_file()
    if clean or not existing or not stamp.is_file() or stamp.read_text() != digest:
        command(npm, "ci", "--ignore-scripts", "--no-fund", "--no-audit", cwd=FRONT)
        stamp.parent.mkdir(parents=True, exist_ok=True)
        stamp.write_text(digest)
    if electron:
        command(node, "node_modules/electron/install.js", cwd=FRONT)


def vision_files():
    files = json.loads((ROOT / "configs/vision.json").read_text(encoding="utf-8"))
    names = {spec["file"]: spec["sha256"] for spec in files.values()}
    if names.keys() != {"face_landmarker.task", "pose_landmarker_lite.task", "hand_landmarker.task"}:
        raise ValueError("识别组件清单不符合发布白名单")
    return names


def pwa_current(offline):
    index = FRONT / "dist-web/index.html"
    if not index.is_file() or not (index.parent / "sw.js").is_file():
        return False
    if offline != (index.parent / "vision").is_dir():
        return False
    stamp = index.stat().st_mtime_ns
    inputs = [
        LOCAL / "node.stamp",
        ROOT / "configs/vision.json",
        ROOT / "configs/cubism.json",
        ROOT / "THIRD_PARTY_NOTICES.md",
        ROOT / "tools/device_simulator/waveshare.json",
        ROOT / "characters/acry/behavior.json",
    ]
    inputs.extend(
        FRONT / item for item in ("studio.html", "vite.config.ts", "package.json", "package-lock.json")
    )
    for folder in ("src", "scripts", "public"):
        inputs.extend((FRONT / folder).rglob("*"))
    return all(p.is_file() and p.stat().st_mtime_ns <= stamp for p in inputs if not p.is_dir())


def build_web(offline):
    command(
        tool("npm"),
        "run",
        "build:web",
        cwd=FRONT,
        env={**os.environ, "ACRYBIT_VISION_BUNDLE": str(int(offline))},
    )
    suffix = "web-offline" if offline else "web"
    out = EXPORTS / f"Acrybit-{version()}-{suffix}.zip"
    tasks = {"vision/" + file for file in vision_files()} if offline else set()
    out.parent.mkdir(parents=True, exist_ok=True)
    base = FRONT / "dist-web"
    with zipfile.ZipFile(out.with_suffix(".part"), "w", compression=zipfile.ZIP_DEFLATED) as archive:
        for path in sorted(base.rglob("*")):
            relative = path.relative_to(base)
            if path.is_symlink():
                raise ValueError("Web 发行目录不能有符号链接")
            if path.is_file():
                if (
                    relative.as_posix() != "licenses.txt"
                    and relative.as_posix() not in tasks
                    and relative.suffix
                    not in {".js", ".css", ".html", ".wasm", ".webmanifest", ".svg", ".png"}
                ):
                    raise ValueError(f"未知网页文件 {relative}")
                archive.write(path, relative.as_posix())
    out.with_suffix(".part").replace(out)
    checksum(out)


def android_env():
    env = os.environ.copy()
    private = LOCAL / "android"
    if (private / "sdk").is_dir():
        env.setdefault("ANDROID_HOME", str(private / "sdk"))
        env.setdefault("ANDROID_USER_HOME", str(private / "home"))
        env.setdefault("GRADLE_USER_HOME", str(private / "gradle"))
    if (
        not env.get("ANDROID_HOME")
        and not env.get("ANDROID_SDK_ROOT")
        and not (ANDROID / "local.properties").is_file()
    ):
        raise SystemExit("请安装 Android SDK 36，并设置 ANDROID_HOME 或 android/local.properties")
    return env


def android_signing(release: bool) -> dict[str, str]:
    """Keep credentials out of npm, Capacitor and Gradle. Only apksigner needs them."""
    keys = ("ACRYBIT_KEYSTORE", "ACRYBIT_KEY_ALIAS", "ACRYBIT_STORE_PASSWORD", "ACRYBIT_KEY_PASSWORD")
    values = {key: os.environ.pop(key, "") for key in keys}
    if not release:
        return {}
    for key in keys[:3]:
        if not values[key]:
            raise SystemExit(f"签名 APK 需要环境变量 {key}")
    values["ACRYBIT_KEY_PASSWORD"] = values["ACRYBIT_KEY_PASSWORD"] or values["ACRYBIT_STORE_PASSWORD"]
    store = Path(values["ACRYBIT_KEYSTORE"]).resolve(strict=True)
    if not store.is_file() or store.is_relative_to(FRONT) or store.is_relative_to(EXPORTS):
        raise SystemExit("请将签名文件保留在应用源码和导出目录之外")
    values["ACRYBIT_KEYSTORE"] = str(store)
    return values


def sign_android(unsigned: Path, output: Path, signing: dict[str, str], env: dict[str, str]):
    sdk = env.get("ANDROID_HOME") or env.get("ANDROID_SDK_ROOT")
    if not sdk:
        raise SystemExit("正式签名需要设置 ANDROID_HOME 或 ANDROID_SDK_ROOT")
    tools = Path(sdk) / "build-tools/36.0.0"
    java = (
        Path(env["JAVA_HOME"]) / "bin" / ("java.exe" if WINDOWS else "java")
        if env.get("JAVA_HOME")
        else tool("java")
    )
    signer = [java, "-jar", tools / "lib/apksigner.jar"]
    with tempfile.TemporaryDirectory(dir=output.parent) as tmp:
        aligned = Path(tmp) / "aligned.apk"
        signed = Path(tmp) / "signed.apk"
        command(tools / ("zipalign.exe" if WINDOWS else "zipalign"), "-P", "16", "4", unsigned, aligned)
        command(
            *signer,
            "sign",
            "--ks",
            signing["ACRYBIT_KEYSTORE"],
            "--ks-key-alias",
            signing["ACRYBIT_KEY_ALIAS"],
            "--ks-pass",
            "env:ACRYBIT_STORE_PASSWORD",
            "--key-pass",
            "env:ACRYBIT_KEY_PASSWORD",
            "--out",
            signed,
            aligned,
            env={**env, **signing},
        )
        command(*signer, "verify", "--verbose", signed, env=env)
        signed.replace(output)


def build_android(offline_tracker: bool, signing: dict[str, str]):
    # The upstream CLI ships the wrapper as part of its locked package. No binary in the source release.
    env = android_env()
    jar = "gradle/wrapper/gradle-wrapper.jar"
    with tarfile.open(FRONT / "node_modules/@capacitor/cli/assets/android-template.tar.gz") as archive:
        content = archive.extractfile(jar).read()
    if hashlib.sha256(content).hexdigest() != WRAPPER_SHA:
        raise ValueError("Gradle Wrapper 校验失败，请检查 Capacitor 版本")
    (ANDROID / jar).write_bytes(content)
    command(tool("node"), "node_modules/@capacitor/cli/bin/capacitor", "sync", "android", cwd=FRONT, env=env)
    wrapper = [ANDROID / "gradlew.bat"] if WINDOWS else ["sh", ANDROID / "gradlew"]
    mode = "release" if signing else "debug"
    command(*wrapper, "--no-daemon", ":app:assemble" + mode.title(), cwd=ANDROID, env=env)
    target = EXPORTS / f"Acrybit-{version()}-android-{mode}.apk"
    filename = "app-release-unsigned.apk" if signing else "app-debug.apk"
    path = ANDROID / "app/build/outputs/apk" / mode / filename
    with zipfile.ZipFile(path) as apk:
        if "assets/public/index.html" not in apk.namelist() or apk.testzip():
            raise ValueError("APK 完整性检查失败")
        if any(
            p.lower().endswith(
                (
                    ".vrm",
                    ".moc3",
                    ".gguf",
                    ".sqlite3",
                    ".onnx",
                    ".acrymotion",
                    ".acrysdk",
                    ".vrma",
                    ".bvh",
                    ".keystore",
                    ".jks",
                    ".p12",
                )
            )
            for p in apk.namelist()
        ):
            raise ValueError("APK 包含私有数据")
        tasks = [p for p in apk.namelist() if p.lower().endswith(".task")]
        pinned = vision_files() if offline_tracker else {}
        if sorted(tasks) != sorted("assets/public/vision/" + name for name in pinned):
            raise ValueError("APK 识别组件数量不符")
        for name, digest in pinned.items():
            if hashlib.sha256(apk.read("assets/public/vision/" + name)).hexdigest() != digest:
                raise ValueError(f"APK 识别组件校验失败 {name}")
    if signing:
        sign_android(path, target, signing, env)
    else:
        shutil.copyfile(path, target)
    checksum(target)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "action",
        choices=("build", "run", "web", "pwa", "bundle", "android", "demo", "test", "serve-pwa", "local-sdk"),
    )
    parser.add_argument("--clean", action="store_true", help="重新安装锁定的 Node 依赖")
    parser.add_argument(
        "--target",
        choices=("native", "windows-x64", "macos-arm64"),
        default="native",
        help="bundle 的目标系统，交叉组装仅在 Linux 上启用",
    )
    parser.add_argument("--port", type=int, default=0)
    parser.add_argument(
        "--offline-tracker",
        action="store_true",
        help="为桌面便携包、PWA 或 Android APK 内置人脸、身体和手指追踪组件",
    )
    parser.add_argument("--accept-licenses", action="store_true")
    parser.add_argument("--release", action="store_true", help="使用本机密钥生成签名 Android 正式版")
    args = parser.parse_args()
    if args.offline_tracker and args.action not in {"bundle", "android", "pwa", "serve-pwa"}:
        parser.error("--offline-tracker 仅适用于 bundle、android、pwa 或 serve-pwa")
    if args.release and args.action != "android":
        parser.error("--release 仅适用于 android")
    signing = android_signing(args.release)
    if args.target != "native" and (args.action != "bundle" or sys.platform != "linux"):
        parser.error("交叉组装请在 Linux 上执行 bundle --target ...")
    if args.action in {"demo", "local-sdk"} and not args.accept_licenses:
        parser.error("请先阅读并接受 README 中的 SDK 和样例条款")
    if not 0 <= args.port <= 65535:
        parser.error("端口必须在 0 到 65535 之间")
    os.chdir(ROOT)
    os.environ.update(PYTHONUTF8="1", PYTHONPATH=str(ROOT))
    os.environ.setdefault("ELECTRON_CACHE", str(LOCAL / "cache/electron"))
    if args.action == "demo" and os.getenv("ACRYBIT_IN_APP") == "1":
        command(sys.executable, "scripts/setup_demo_models.py", "--accept-licenses")
        command(tool("node"), "scripts/build-sdk.mjs", cwd=FRONT)
        return
    os.environ.setdefault("electron_config_cache", os.environ["ELECTRON_CACHE"])
    prepare_node(args.action in {"run", "bundle", "build"} and args.target == "native", args.clean)
    if args.action == "local-sdk":
        command(tool("node"), "scripts/build-sdk.mjs", "--personal", "--accept-licenses", cwd=FRONT)
        return
    offline = args.offline_tracker or (
        args.action == "serve-pwa" and all((LOCAL / "downloads" / name).is_file() for name in vision_files())
    )
    if offline:
        from setup_extras import install

        vision_files()
        install(["face"])
    if args.action in {"android", "pwa", "serve-pwa"}:
        if args.action != "serve-pwa" or not pwa_current(offline):
            build_web(offline)
        if args.action == "android":
            build_android(args.offline_tracker, signing)
        elif args.action == "serve-pwa":
            command(
                sys.executable,
                "-m",
                "http.server",
                args.port or 8811,
                "--bind",
                "127.0.0.1",
                "--directory",
                FRONT / "dist-web",
            )
        return
    sync = ["--group", "dev"] if args.action == "test" else ["--no-dev"]
    command(tool("uv"), "sync", "--frozen", "--inexact", *sync)
    if args.action == "demo":
        command(PYTHON, "scripts/setup_demo_models.py", "--accept-licenses")
    command(tool("npm"), "run", "build", cwd=FRONT)
    if args.action == "bundle":
        from portable import bundle

        checksum(bundle(args.target, vision_files() if offline else {}))
    elif args.action == "test":
        os.environ.pop("DISPLAY", None)
        os.environ.pop("WAYLAND_DISPLAY", None)
        command(tool("npm"), "run", "check", cwd=FRONT)
        command(tool("npm"), "test", cwd=FRONT)
        command(tool("node"), "--import", "tsx", "tests/native-mix.mjs", cwd=FRONT)
        command(PYTHON, "-m", "pytest", "-q", "tests/test_performance.py", "tests/test_release.py")
    elif args.action in {"run", "web"}:
        options = ["--web"] if args.action == "web" else []
        command(PYTHON, "-m", "backend.launch", "--port", args.port, *options)


if __name__ == "__main__":
    try:
        main()
    except subprocess.CalledProcessError as exc:
        raise SystemExit(exc.returncode) from exc
    except KeyboardInterrupt:
        pass
