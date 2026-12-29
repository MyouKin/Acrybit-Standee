"""Cooperate with other workloads. Never signal another application's process."""

from __future__ import annotations

import os
import re
import subprocess
import sys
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


def _free_ram() -> int:
    """Return MiB. Keep compute-intensive features off when the OS probe fails."""
    try:
        if sys.platform == "win32":
            import ctypes

            class MemoryStatus(ctypes.Structure):
                _fields_ = [
                    ("length", ctypes.c_uint32),
                    ("load", ctypes.c_uint32),
                    ("physical", ctypes.c_uint64),
                    ("available", ctypes.c_uint64),
                    ("other", ctypes.c_uint64 * 5),
                ]

            status = MemoryStatus(length=ctypes.sizeof(MemoryStatus))
            if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(status)):
                return status.available // MIB
        elif sys.platform == "darwin":
            report = subprocess.check_output(["/usr/bin/vm_stat"], timeout=2, text=True)
            pages = re.findall(r"^Pages (?:free|inactive|speculative):\s*(\d+)", report, re.MULTILINE)
            return sum(map(int, pages)) * os.sysconf("SC_PAGE_SIZE") // MIB
        else:
            for line in Path("/proc/meminfo").read_text().splitlines():
                if line.startswith("MemAvailable:"):
                    return int(line.split()[1]) // 1024
    except (OSError, ValueError, subprocess.SubprocessError):
        pass
    return 0


def available() -> Resources:
    ram = _free_ram()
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
            creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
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
        h = LOCK.open("a+b")
        try:
            if os.name == "nt":
                import msvcrt

                h.seek(0)
                msvcrt.locking(h.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl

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
