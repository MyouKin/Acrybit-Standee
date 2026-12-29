"""Build or restore one personal Linux development checkout. No uploads, no flashing."""

import argparse
import hashlib
import json
import os
import platform
import shlex
import shutil
import stat
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path, PurePosixPath

NAME = "Acrybit.run"
ROLES = "Acrybit-Characters.zip"
BRANCH = "main"
REPO = "https://github.com/MyouKin/Acrybit-Standee.git"
PACKS = ("desktop", "binder", "p4")
EXTRAS = (
    "scripts/migrate.py",
    "scripts/migration_packs.py",
    "scripts/p4-env.sh",
    "backend/storage/portable.py",
    "tests/test_migration.py",
    "docs/MIGRATION.md",
)


def check(ok, why):
    if not ok:
        raise ValueError(why)


def sha(path):
    h = hashlib.sha256()
    with path.open("rb") as f:
        while data := f.read(4 * 1024 * 1024):
            h.update(data)
    return h.hexdigest()


def private_files(root, home):
    """Only authored character trees, finished jobs, board binding and selected references."""
    for d in ("characters", "creation"):
        for folder in sorted((home / d).glob("*")):
            if not folder.is_dir() or folder.name.startswith("."):
                continue
            if d == "creation":
                status = folder / "status.json"
                if not status.exists() or json.loads(status.read_text()).get("step") != "done":
                    continue
            for f in sorted(folder.rglob("*")):
                rel = f.relative_to(folder)
                if not f.is_file() or any(a.startswith(".") for a in rel.parts):
                    continue
                if d == "creation" and not (
                    rel.parts[0] in ("planning", "package")
                    or rel.name == "status.json"
                    or (len(rel.parts) == 1 and f.match("Acrybit-*.zip"))
                ):
                    continue
                if f.suffix.lower() not in {
                    ".zip",
                    ".json",
                    ".md",
                    ".txt",
                    ".png",
                    ".jpg",
                    ".jpeg",
                    ".webp",
                    ".moc3",
                    ".psd",
                    ".can3",
                    ".cmo3",
                    ".wav",
                    ".ogg",
                    ".mp3",
                }:
                    continue
                check(
                    not f.is_symlink() and f.resolve().is_relative_to(home.resolve()), "资源目录存在外部链接"
                )
                yield f, ".local/user/" + str(f.relative_to(home))
    for name in ("window.json", "p4-usb.json"):
        f = home / name
        if f.is_file():
            yield f, ".local/user/" + name
    local = root / ".local"
    for view in ("full", "upper"):
        f = local / "p4/stills" / f"Acrybit-P4-{view}.p4"
        if f.is_file():
            yield f, ".local/p4/stills/" + f.name
    for f in (local / "exports/myoukin-motion").glob("*.json"):
        yield f, str(f.relative_to(root))
    # Keep reference artwork outside the live library so only the active rig is selectable.
    for f in (local / "reference").rglob("*"):
        if f.is_file() and f.suffix in (".png", ".zip", ".json", ".psd", ".cmo3", ".can3"):
            yield f, str(f.relative_to(root))


def role_archive(out, root, reference=None):
    from backend.config import HOME
    from backend.storage.portable import snapshot

    state = snapshot(HOME)
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED, compresslevel=3) as z:
        z.writestr("settings.json", json.dumps(state, ensure_ascii=False, indent=2))
        files = {name: f for f, name in private_files(root, HOME)}
        if reference:
            for f in sorted(reference.rglob("*")):
                if f.is_file() and f.suffix in {".png", ".psd", ".json", ".zip", ".can3", ".cmo3"}:
                    check(f.resolve().is_relative_to(reference.resolve()), "参考资料不能指向外部文件")
                    files[".local/reference/" + str(f.relative_to(reference))] = f
        for name, f in files.items():
            check(not f.is_symlink(), f"不打包软链接 {name}")
            z.write(f, name)
    print(f"已打包 {len(files)} 个资源文件和 {len(state['motions'])} 条动作", flush=True)


def build(args):
    from scripts.migration_packs import make_pack

    root = Path(__file__).resolve().parents[1]
    out = args.output.resolve()
    check(out.is_relative_to(root / ".local"), "请把私有包保存在本项目 .local/ 下")
    out.mkdir(parents=True, exist_ok=True, mode=0o700)
    check(not (out / NAME).exists(), "请指定一个新输出目录，避免覆盖上次备份")
    source = args.packs or out
    packs = {}
    for part in [] if args.light else PACKS:
        name = part + ".tar.zst"
        if not args.packs:
            make_pack(part, out)
        meta = json.loads((source / (name + ".json")).read_text())
        check((source / name).stat().st_size == meta["size"], "离线包大小异常 " + name)
        if args.packs and (out / name).exists():
            check((out / name).samefile(source / name), "输出目录已有不同离线包")
        if args.packs and not (out / name).exists():
            os.link(source / name, out / name)
        packs[name] = meta
    rev = subprocess.check_output(["git", "rev-parse", BRANCH], cwd=root, text=True).strip()
    check(
        rev == subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=root, text=True).strip(),
        "请在 main 上打包",
    )
    meta = {"revision": rev, "parts": packs, "version": 1}
    with tempfile.TemporaryDirectory(dir=out) as tmp:
        stage = Path(tmp)
        subprocess.run(["git", "bundle", "create", stage / "source.bundle", BRANCH], cwd=root, check=True)
        role_archive(stage / ROLES, root, args.reference)
        # Restore the existing private installation and license notices only.
        # Do not accept terms for someone else or download the SDK.
        sdk = root / ".local/sdk/source.json"
        if sdk.exists():
            check(
                json.loads(sdk.read_text())["sha256"]
                == "67064a7fb1812cf502f5c4a03bfe12cc638c75a621bb4acf06bb28763df06ba0",
                "SDK 来源未匹配",
            )
            meta["sdk"] = True
        with (stage / NAME).open("wb") as f:
            f.write(b'#!/usr/bin/env bash\nexec python3 -I "$0" "$@"\n')
        with zipfile.ZipFile(stage / NAME, "a", zipfile.ZIP_DEFLATED, compresslevel=3) as z:
            z.write(Path(__file__), "__main__.py")
            z.write(stage / "source.bundle", "source.bundle", zipfile.ZIP_STORED)
            z.write(stage / ROLES, ROLES, zipfile.ZIP_STORED)
            z.writestr("manifest.json", json.dumps(meta))
            constraints = root / ".local/p4/espressif/espidf.constraints.v5.5.txt"
            if "p4.tar.zst" in packs and constraints.is_file():
                z.write(constraints, "espidf.constraints.v5.5.txt")
            if "sdk" in meta:
                for d in ("sdk", "demos"):
                    for f in sorted((root / ".local" / d).rglob("*")):
                        if f.is_file() and not f.is_symlink() and f.name != "runtime.js":
                            z.write(f, "licensed/" + str(f.relative_to(root)))
            portable = root / ".local/portable/llama"
            runtimes = sorted(
                (Path.home() / ".lmstudio/extensions/backends").glob("llama.cpp-linux-x86_64-avx2-*")
            )
            runtime = (
                portable if (portable / "llama-server").is_file() else (runtimes[-1] if runtimes else None)
            )
            if runtime:
                for f in sorted(runtime.iterdir()):
                    if f.is_file() and (
                        f.name == "llama-server"
                        or ".so" in f.name
                        or f.name.startswith(("LICENSE", "NOTICE"))
                    ):
                        z.write(f.resolve(), "engine/" + f.name)
            if packs:
                z.write(shutil.which("zstd"), "zstd")
            for extra in EXTRAS:
                z.write(root / extra, "overlay/" + extra)
        (stage / NAME).chmod(0o700)
        (stage / NAME).replace(out / NAME)
        (stage / ROLES).replace(out / ROLES)
    lines = [sha(out / f) + "  " + f for f in (NAME, ROLES)]
    lines.extend(data["sha256"] + "  " + f for f, data in packs.items())
    (out / "SHA256SUMS").write_text("\n".join(lines) + "\n")
    shutil.copyfile(root / "docs/MIGRATION.md", out / "使用说明.md")
    print(out / NAME)


def extract(z, name, folder, target=None):
    info = z.getinfo(name)
    rel = PurePosixPath(target or name)
    dest = folder / rel
    check(
        bool(rel.parts)
        and not rel.is_absolute()
        and ".." not in rel.parts
        and "\\" not in str(rel)
        and ".git" not in rel.parts
        and not stat.S_ISLNK(info.external_attr >> 16)
        and dest.resolve().is_relative_to(folder.resolve()),
        "不安全的迁移路径",
    )
    dest.parent.mkdir(parents=True, exist_ok=True)
    with z.open(info) as src, dest.open("xb") as out:
        shutil.copyfileobj(src, out, 1024 * 1024)
    return dest


def checked_parts(package, meta, light=False):
    parts = []
    for kind in PACKS:
        name = kind + ".tar.zst"
        if name not in meta["parts"] or light:
            continue
        path = package.parent / name
        if not path.exists():
            print("未携带可选包", name)
            continue
        print("核对", name, flush=True)
        spec = meta["parts"][name]
        check(path.stat().st_size == spec["size"] and sha(path) == spec["sha256"], "文件不完整 " + name)
        parts.append(kind)
    check(
        "desktop" in parts or not ({"binder", "p4"} & set(parts)),
        "制作或固件环境需要同时复制 desktop.tar.zst",
    )
    return parts


def choose_destination(path, rev):
    if path:
        dest = path.expanduser().absolute()
    else:
        dest = Path.home() / "Acrybit-Standee"
        if dest.exists():
            dest = dest.with_name("Acrybit-Standee-" + rev[:8])
    check(not dest.exists() and not dest.is_symlink(), f"{dest} 已存在，请指定新目录，未覆盖任何文件。")
    return dest


def run(cmd, cwd, env=None):
    subprocess.run(cmd, cwd=cwd, env=env, check=True)


def relocate(root, rel):
    # Use the bundled CPython. Never import the old machine's activate files.
    env = root / rel
    python = root / ".local/portable/python/bin/python3.12"
    run([python, "-I", "-m", "venv", "--without-pip", env], root)
    for f in (env / "bin").iterdir():
        if f.is_symlink() or not f.is_file():
            continue
        with f.open("rb") as stream:
            line = stream.readline(1024)
            if not line.startswith(b"#!") or b"/bin/python" not in line:
                continue
            source = stream.read()
        # An absolute shebang breaks when a new directory contains whitespace.
        header = "#!/bin/sh\n'''exec' " + shlex.quote(str(env / "bin/python")) + " \"$0\" \"$@\"\n' '''\n"
        f.write_bytes(header.encode() + source)


def prepare(root, parts, env):
    if "desktop" in parts:
        relocate(root, ".venv")
        for kind, folder in [("binder", "tools/character_creator/.venv"), ("p4", ".local/p4/pyidf")]:
            if kind in parts:
                relocate(root, folder)
        run(
            [
                "bash",
                "-ec",
                """
source scripts/env.sh
sha256sum pyproject.toml uv.lock > .local/python.stamp
sha256sum frontend/package{,-lock}.json > .local/node.stamp
prepare_runtime
""",
            ],
            root,
            env,
        )
    else:
        print("使用锁文件联网准备桌面和测试依赖", flush=True)
        run(
            ["bash", "-ec", "source scripts/env.sh; prepare_runtime; uv sync --frozen --inexact --group dev"],
            root,
            env,
        )
    server = root / ".local/portable/llama/llama-server"
    if server.is_file():
        server.chmod(0o700)
        wrapper = root / ".local/bin/llama-server"
        wrapper.write_text("""#!/bin/bash
set -eu
base="$(cd "$(dirname "$0")/../portable/llama" && pwd)"
export LD_LIBRARY_PATH="$base${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
exec "$base/llama-server" "$@"
""")
        wrapper.chmod(0o700)
    run(
        [
            "bash",
            "-ec",
            """source scripts/env.sh
.venv/bin/python - <<'RESTORE'
import json
from backend.config import HOME
from backend.storage.portable import restore
source=HOME.parent/"migration.json"
state=json.loads(source.read_text())
restore(HOME,state)
source.unlink()
RESTORE
""",
        ],
        root,
        env,
    )


def install(package, z, meta, parts, dest):
    check(platform.system() == "Linux" and platform.machine() == "x86_64", "此迁移包适用于 Linux x86_64")
    check(shutil.which("git"), "请先安装 Git")
    size = sum(meta["parts"][k + ".tar.zst"]["unpacked"] for k in parts)
    dest.parent.mkdir(parents=True, exist_ok=True)
    check(shutil.disk_usage(dest.parent).free >= size + 3 * 1024**3, "目标磁盘空间不足")
    env = {
        k: v
        for k, v in os.environ.items()
        if not k.startswith(("ACRYBIT_", "PYTHON", "VIRTUAL_ENV", "UV_PROJECT_ENVIRONMENT", "GIT_"))
    }
    dest.mkdir(mode=0o700)
    with tempfile.TemporaryDirectory(dir=dest.parent) as d:
        work = Path(d)
        bundle = extract(z, "source.bundle", work)
        run(["git", "clone", "--quiet", "-b", BRANCH, bundle, dest], work, env)
        check(
            subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=dest, env=env, text=True).strip()
            == meta["revision"],
            "代码版本不一致",
        )
        run(["git", "remote", "set-url", "origin", REPO], dest, env)
        for rel in EXTRAS:
            target = dest / rel
            if target.exists():
                check(target.read_bytes() == z.read("overlay/" + rel), "脚本与提交版本不一致")
            else:
                extract(z, "overlay/" + rel, dest, rel)
        with zipfile.ZipFile(extract(z, ROLES, work)) as roles:
            for name in roles.namelist():
                check(
                    name == "settings.json"
                    or name.startswith(
                        (".local/user/", ".local/p4/stills/", ".local/reference/", ".local/exports/")
                    ),
                    "未知私人资源路径",
                )
                extract(roles, name, dest, ".local/migration.json" if name == "settings.json" else name)
        if "sdk" in meta:
            for f in z.namelist():
                if f.startswith(("licensed/.local/sdk/", "licensed/.local/demos/")):
                    extract(z, f, dest, f.removeprefix("licensed/"))
        for name in z.namelist():
            if name.startswith("engine/"):
                extract(z, name, dest, ".local/portable/llama/" + name.removeprefix("engine/"))
        if "p4" in parts and "espidf.constraints.v5.5.txt" in z.namelist():
            extract(z, "espidf.constraints.v5.5.txt", dest, ".local/p4/espressif/espidf.constraints.v5.5.txt")
        if parts:
            zstd = extract(z, "zstd", work)
            zstd.chmod(0o700)
            for part in parts:
                print("恢复", part, flush=True)
                path = package.parent / (part + ".tar.zst")
                # Only a previously verified, locally generated archive reaches tar.
                with subprocess.Popen([zstd, "-dcq", path], stdout=subprocess.PIPE) as proc:
                    subprocess.run(
                        ["tar", "--extract", "--no-same-owner", "--no-same-permissions", "-f", "-"],
                        cwd=dest,
                        stdin=proc.stdout,
                        check=True,
                    )
                    check(proc.wait() == 0, "离线包解压失败")
    prepare(dest, parts, env)
    return env


def launch(args, package):
    with zipfile.ZipFile(package) as z:
        meta = json.loads(z.read("manifest.json"))
        check(meta["version"] == 1 and not z.testzip(), "主包校验未通过")
        parts = checked_parts(package, meta, args.light)
        print("代码版本", meta["revision"][:12], "· 校验通过", flush=True)
        if args.check:
            return
        dest = choose_destination(args.directory, meta["revision"])
        print("新项目目录", dest, flush=True)
        env = install(package, z, meta, parts, dest)
    print("恢复完成。后续启动请运行", shlex.join([str(dest / "start.sh"), "start"]), flush=True)
    if not args.no_start and (env.get("DISPLAY") or env.get("WAYLAND_DISPLAY")):
        run(["./start.sh", "start"], dest, env)


def main():
    os.umask(0o077)
    package = Path(sys.argv[0]).resolve()
    p = argparse.ArgumentParser(description="Acrybit 私人开发环境迁移 · 请勿公开分享")
    p.add_argument("--light", action="store_true", help="跳过离线包，联网安装桌面基础依赖")
    if zipfile.is_zipfile(package):
        p.add_argument("directory", nargs="?", type=Path, help="不存在的新目录，默认 ~/Acrybit-Standee")
        p.add_argument("--check", action="store_true", help="仅校验迁移文件")
        p.add_argument("--no-start", action="store_true", help="恢复后不打开桌面")
        launch(p.parse_args(), package)
    else:
        p.add_argument("output", type=Path)
        p.add_argument("--reference", type=Path, help="额外的私人立绘、设定图和工程目录")
        p.add_argument("--packs", type=Path, help="复用当前机器已生成的离线包缓存")
        build(p.parse_args())


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, subprocess.CalledProcessError, zipfile.BadZipFile) as exc:
        sys.exit(f"迁移未完成。{exc}")
