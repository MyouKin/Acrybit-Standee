"""Resolve the sandboxed Electron runtime for development and portable builds."""

import errno
import os
import shutil
import stat
import sys
import tempfile
from pathlib import Path

from backend.config import ROOT

SYSTEM_HELPERS = (
    Path("/opt/google/chrome/chrome-sandbox"),
    Path("/usr/lib/chromium/chrome-sandbox"),
)


def restricted_session() -> bool:
    """Ubuntu can restrict an ordinary terminal but permit a profiled IDE."""
    if sys.platform != "linux":
        return False
    try:
        restriction = Path("/proc/sys/kernel/apparmor_restrict_unprivileged_userns")
        current = Path("/proc/self/attr/apparmor/current")
        if not current.exists():
            current = Path("/proc/self/attr/current")
        return restriction.read_text().strip() == "1" and current.read_text().strip() == "unconfined"
    except OSError:
        return False


def valid_helper(info: os.stat_result) -> bool:
    return info.st_uid == 0 and info.st_mode == (stat.S_IFREG | 0o4755)


def system_helper(path: Path) -> bool:
    """Only reuse an existing system installation. Do not grant permissions."""
    try:
        if not valid_helper(path.lstat()):
            return False
        for parent in path.parents:
            folder = parent.lstat()
            if folder.st_uid != 0 or not stat.S_ISDIR(folder.st_mode) or folder.st_mode & 0o022:
                return False
        return not (os.statvfs(path).f_flag & (os.ST_NOSUID | os.ST_NOEXEC))
    except OSError:
        return False


def runtime_dir() -> Path:
    dist = ROOT / "frontend/node_modules/electron/dist"
    if not restricted_session():
        return dist
    bundled = dist / "chrome-sandbox"
    if bundled.exists() and valid_helper(bundled.stat()):
        return dist
    helper = next((path for path in SYSTEM_HELPERS if system_helper(path)), None)
    if not helper:
        print("未找到可用的系统沙箱助手。若桌面启动失败，可运行 ./start.sh --web。", file=sys.stderr)
        return dist

    # Chromium checks the sibling helper before CHROME_DEVEL_SANDBOX. Give the
    # executable a real directory entry here without changing npm's install.
    target = ROOT / ".local/electron"
    target.mkdir(mode=0o700, parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=target) as tmp:
        for source in [*dist.iterdir(), helper]:
            if source == bundled:
                continue
            entry = target / source.name
            staged = Path(tmp) / source.name
            if source.name == "electron":
                if not entry.is_symlink() and entry.exists() and entry.samefile(source):
                    continue
                try:
                    os.link(source, staged)
                except OSError as exc:
                    if exc.errno != errno.EXDEV:
                        raise
                    if not entry.is_symlink() and entry.is_file():
                        old, new = entry.stat(), source.stat()
                        if (old.st_size, old.st_mtime_ns) == (new.st_size, new.st_mtime_ns):
                            continue
                    shutil.copy2(source, staged)
            else:
                if entry.is_symlink() and entry.readlink() == source:
                    continue
                staged.symlink_to(source)
            staged.replace(entry)
    return target


def executable(platform: str | None = None) -> Path:
    name = {
        "win32": "electron.exe",
        "darwin": "Electron.app/Contents/MacOS/Electron",
        "linux": "electron",
    }.get(platform or sys.platform)
    if not name:
        raise RuntimeError("此系统没有对应的桌面运行时，可用 --web 启动本机服务")
    return runtime_dir() / name


if __name__ == "__main__":
    print(runtime_dir())
