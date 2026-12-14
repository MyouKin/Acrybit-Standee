"""Cooperate with other workloads. Never signal another application's process."""

from __future__ import annotations

import fcntl
import subprocess
from dataclasses import dataclass
from pathlib import Path

MIB = 1024 * 1024
LOCK = Path(__file__).resolve().parents[1] / ".local/heavy.lock"


@dataclass(frozen=True)
class Resources:
    ram: int
    vram: int | None
    gpu_busy: int = 0

    def tight(self, gpu: bool = True) -> bool:
        return self.ram < 4608 or (gpu and (self.vram is None or self.vram < 2400))


def available() -> Resources:
    ram = 0
    for line in Path("/proc/meminfo").read_text().splitlines():
        if line.startswith("MemAvailable:"):
            ram = int(line.split()[1]) // 1024
            break
    try:
        probe = subprocess.run(
            [
                "nvidia-smi",
                "-i",
                "0",
                "--query-gpu=memory.free,utilization.gpu",
                "--format=csv,noheader,nounits",
            ],
            timeout=2,
            capture_output=True,
            check=True,
            text=True,
        )
        vram, busy = map(int, probe.stdout.strip().split(","))
        return Resources(ram, vram, busy)
    except (OSError, subprocess.SubprocessError, ValueError):
        return Resources(ram, None)


class ComputeLease:
    """A project-local advisory lock, automatically released if the owner exits."""

    def __init__(self):
        self.handle = None

    def acquire(self):
        LOCK.parent.mkdir(parents=True, exist_ok=True)
        h = LOCK.open("a")
        try:
            fcntl.flock(h, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError as exc:
            h.close()
            raise RuntimeError("另一个 Acrybit 制作或推理任务正在使用计算资源") from exc
        self.handle = h

    def close(self):
        if self.handle:
            self.handle.close()
            self.handle = None

    def __enter__(self):
        self.acquire()
        return self

    def __exit__(self, *args):
        self.close()
