"""Download pinned upstream weights without sending portraits off-device."""

import concurrent.futures
import hashlib
import subprocess
import time
from pathlib import Path


def matches(path: Path, size: int, digest: str) -> bool:
    if not path.is_file() or path.stat().st_size != size:
        return False
    with path.open("rb") as f:
        if len(digest) == 64:
            return hashlib.file_digest(f, "sha256").hexdigest() == digest
        # Small files use the Git blob object ID.
        return hashlib.sha1(f"blob {size}\0".encode() + f.read()).hexdigest() == digest


def get_file(entry):
    root, key, model, filename, size, digest = entry
    target = root / key / filename
    if matches(target, size, digest):
        return
    target.parent.mkdir(parents=True, exist_ok=True)
    url = f"https://huggingface.co/{model['repo']}/resolve/{model['commit']}/{filename}"
    part = target.with_name(target.name + ".part")
    for attempt in range(12):
        if matches(part, size, digest):
            break
        if part.exists() and part.stat().st_size >= size:
            part.unlink()
        res = subprocess.run(
            [
                "curl",
                "--proto",
                "=https",
                "-fsSL",
                "--connect-timeout",
                "20",
                "--speed-time",
                "45",
                "--speed-limit",
                "3000",
                "--continue-at",
                "-",
                "--output",
                part,
                url,
            ],
            check=False,
        )
        if not res.returncode and matches(part, size, digest):
            break
        if res.returncode == 33:
            part.unlink(missing_ok=True)
        time.sleep(min(65, 2**attempt))
    else:
        raise RuntimeError(f"下载或校验失败 {filename}")
    part.replace(target)
    print(f"✓ {key}/{filename} ({size:,})", flush=True)


def fetch(root: Path, manifest: dict):
    entries = [
        (root, key, model, name, *info)
        for key, model in manifest.items()
        for name, info in model["files"].items()
    ]
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        list(pool.map(get_file, sorted(entries, key=lambda r: -r[4])))
