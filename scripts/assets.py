"""Small, verified local downloads shared by the optional setup commands."""

import hashlib
import signal
import subprocess
import tempfile
from contextlib import contextmanager
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def sha256(path: Path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def download(url: str, name: str, digest: str) -> Path:
    archive = ROOT / ".local" / "downloads" / name
    archive.parent.mkdir(parents=True, exist_ok=True)
    if archive.is_file() and sha256(archive) == digest:
        return archive
    temp = archive.with_suffix(archive.suffix + ".part")
    print(f"正在下载 {name}", flush=True)
    subprocess.run(
        [
            "curl",
            "--proto",
            "=https",
            "-fsSL",
            "--connect-timeout",
            "15",
            "--speed-time",
            "45",
            "--speed-limit",
            "1000",
            "--retry",
            "4",
            "--retry-all-errors",
            "-o",
            temp,
            url,
        ],
        check=True,
    )
    if sha256(temp) != digest:
        temp.unlink()
        raise ValueError(f"{name} 的 SHA-256 与锁定版本不符")
    temp.replace(archive)
    return archive


@contextmanager
def staging(parent: Path):
    """The Studio can stop an install safely during a large extraction."""

    def cancel(*_):
        raise SystemExit(143)

    previous = signal.signal(signal.SIGTERM, cancel)
    try:
        with tempfile.TemporaryDirectory(prefix=".install-", dir=parent) as folder:
            yield Path(folder)
    finally:
        signal.signal(signal.SIGTERM, previous)


def publish(source: Path, target: Path):
    """Atomic first install. On repair replace whole files and retain local additions."""
    target.parent.mkdir(parents=True, exist_ok=True)
    if target.is_symlink():
        raise ValueError(f"安装目录不能是符号链接 {target.name}")
    if source.is_dir() and not target.exists():
        source.replace(target)
    elif source.is_dir():
        for child in sorted(source.iterdir(), key=lambda p: p.name in {"source.json", "character.json"}):
            publish(child, target / child.name)
    else:
        source.replace(target)
