"""Optional, process-owned llama.cpp, reusing the user's installed binaries and GGUF files."""

from __future__ import annotations

import asyncio
import contextlib
import hashlib
import os
import secrets
import shutil
import socket
import tempfile
import time
from pathlib import Path

import httpx

from backend.config import LOCAL
from backend.resources import MIB, ComputeLease, Resources, available


def find_runtime() -> tuple[Path | None, dict[str, str]]:
    env = {
        k: v
        for k, v in os.environ.items()
        if k in {"PATH", "HOME", "LANG", "LC_ALL", "LD_LIBRARY_PATH", "CUDA_VISIBLE_DEVICES"}
    }
    exe = os.environ.get("ACRYBIT_LLAMA_SERVER") or shutil.which("llama-server")
    if exe and Path(exe).is_file():
        return Path(exe), env
    base = Path.home() / ".lmstudio/extensions/backends"
    for suffix in ("nvidia-cuda12-avx2", "avx2"):
        paths = sorted(base.glob(f"llama.cpp-linux-x86_64-{suffix}-*/llama-server"))
        if paths and os.access(paths[-1], os.X_OK):
            if suffix.startswith("nvidia"):
                vendor = base / "vendor/linux-llama-cuda12-vendor-v1"
                if not vendor.is_dir() or not Path("/dev/nvidia0").exists():
                    continue
                env["LD_LIBRARY_PATH"] = str(vendor) + (
                    ":" + env["LD_LIBRARY_PATH"] if env.get("LD_LIBRARY_PATH") else ""
                )
            return paths[-1], env
    return None, env


def models() -> dict[str, Path]:
    if not find_runtime()[0]:
        return {}
    roots = [LOCAL / "models", Path.home() / ".lmstudio/models"]
    if os.getenv("ACRYBIT_MODEL_DIR"):
        roots.append(Path(os.environ["ACRYBIT_MODEL_DIR"]))
    return {
        hashlib.sha256(str(p).encode()).hexdigest()[:16]: p
        for base in roots
        for p in sorted(base.rglob("*.gguf"))
        if p.is_file() and "mmproj" not in p.name.lower() and "embed" not in p.name.lower()
    }


def projector(path: Path) -> Path | None:
    candidates = [p for p in path.parent.glob("*.gguf") if "mmproj" in p.name.lower() and p.is_file()]
    return candidates[0] if len(candidates) == 1 else None


def allow_offload(info: Resources, *, model: int, context: int, projection: int = 0, cpu_only=False) -> bool:
    """Budget in MiB. On a busy GPU, only move work to RAM if there is room for the whole model."""
    needed = model + 650 + min(context, 32768) // 10
    extra = projection + 1200 if projection else 0
    if not cpu_only and info.vram is not None and info.vram >= needed + 2800:
        if info.ram >= 6000 + extra + needed // 3:
            return True
    elif info.ram >= 8704 + extra + needed:
        return False
    raise RuntimeError("内存或显存余量不足，本机模型暂未启动")


def cpu_runtime(exe: Path) -> Path:
    # Reuse an installed CPU build if LM Studio has both. Respect an explicit override.
    if os.getenv("ACRYBIT_LLAMA_SERVER") or ".lmstudio" not in exe.parts or "nvidia" not in str(exe):
        return exe
    for candidate in sorted(
        exe.parent.parent.glob("llama.cpp-linux-x86_64-avx2-*/llama-server"), reverse=True
    ):
        if candidate.is_file() and os.access(candidate, os.X_OK):
            return candidate
    return exe


class LocalEngine:
    def __init__(self):
        self.lock = asyncio.Lock()
        self.process: asyncio.subprocess.Process | None = None
        self.loaded = None
        self.offload = False
        self.address = ""
        self.token = ""
        self.lease = ComputeLease()
        self.last_request = 0.0
        self.idle_timeout = 180
        self.monitor: asyncio.Task | None = None

    @property
    def running(self):
        return self.process is not None and self.process.returncode is None

    async def _monitor(self, child, gpu):
        try:
            while child.returncode is None:
                await asyncio.sleep(1.25)
                snapshot = await asyncio.to_thread(available)
                if snapshot.tight(gpu) or time.monotonic() - self.last_request > self.idle_timeout:
                    await self._terminate(child)
                    break
            await child.wait()
        finally:
            if self.process is child:
                self.lease.close()

    @staticmethod
    async def _terminate(process):
        if process is None or process.returncode is not None:
            return
        with contextlib.suppress(ProcessLookupError):
            process.terminate()
        try:
            await asyncio.wait_for(process.wait(), 4)
        except TimeoutError:
            with contextlib.suppress(ProcessLookupError):
                process.kill()
            await process.wait()

    async def _stop(self):
        process, self.process = self.process, None
        if self.monitor:
            self.monitor.cancel()
            await asyncio.gather(self.monitor, return_exceptions=True)
            self.monitor = None
        self.loaded = None
        await self._terminate(process)
        self.lease.close()

    async def close(self):
        async with self.lock:
            await self._stop()

    async def ensure(
        self, model_id: str, context: int, *, vision: bool = False, cpu_only: bool = False
    ) -> tuple[str, str]:
        async with self.lock:
            self.last_request = time.monotonic()
            if self.loaded == (model_id, context, vision, cpu_only) and self.running:
                return self.address, self.token
            await self._stop()
            exe, env = find_runtime()
            path = models().get(model_id)
            if not exe or not path:
                raise ValueError("没有找到所选的 GGUF 或 llama-server，请重新选择模型")
            mm = projector(path) if vision else None
            if vision and not mm:
                raise ValueError("模型同目录需要唯一的配套 mmproj GGUF 文件")
            vision_args = (
                ["--mmproj", str(mm), "--no-mmproj-offload", "--image-max-tokens", "768"] if mm else []
            )
            info = await asyncio.to_thread(available)
            gpu = allow_offload(
                info,
                model=(path.stat().st_size + MIB - 1) // MIB,
                context=context,
                projection=(mm.stat().st_size + MIB - 1) // MIB if mm else 0,
                cpu_only=cpu_only or (".lmstudio" in exe.parts and "nvidia" not in str(exe)),
            )
            self.offload = gpu
            if not gpu:
                exe = cpu_runtime(exe)
                env["CUDA_VISIBLE_DEVICES"] = "-1"
                vision_args.extend(["--n-gpu-layers", "0"])
            # Keep prefill chunks and prompt cache small on a shared desktop GPU.
            # Restrict newer switches to the LM Studio bundle we actually support.
            budget_args = ["-b", "512", "-ub", "128"]
            if ".lmstudio" in str(exe):
                budget_args.extend(["--cache-ram", "256", "--poll", "0", "--no-warmup"])
            with socket.socket() as sock:
                sock.bind(("127.0.0.1", 0))
                port = sock.getsockname()[1]
            self.address = f"http://127.0.0.1:{port}/v1"
            self.token = secrets.token_urlsafe(32)
            # A short-lived, mode-0600 file keeps the private server key out of process arguments.
            with tempfile.NamedTemporaryFile("w", dir=LOCAL) as secret:
                secret.write(self.token + "\n")
                secret.flush()
                self.lease.acquire()
                try:
                    self.process = await asyncio.create_subprocess_exec(
                        str(exe),
                        "--model",
                        str(path),
                        "--alias",
                        "acrybit",
                        "--host",
                        "127.0.0.1",
                        "--port",
                        str(port),
                        "-c",
                        str(min(context, 32768)),
                        "-np",
                        "1",
                        "--threads",
                        str(min(os.cpu_count() or 2, 4)),
                        *budget_args,
                        "--offline",
                        "--no-webui",
                        "--reasoning",
                        "off",
                        "--api-key-file",
                        secret.name,
                        *vision_args,
                        stdout=asyncio.subprocess.DEVNULL,
                        stderr=asyncio.subprocess.DEVNULL,
                        env=env,
                    )
                except BaseException:
                    self.lease.close()
                    raise
                self.monitor = asyncio.create_task(self._monitor(self.process, gpu))
                try:
                    async with httpx.AsyncClient(timeout=2, trust_env=False) as client:
                        for _ in range(240):
                            if self.process.returncode is not None:
                                break
                            try:
                                r = await client.get(
                                    self.address + "/models",
                                    headers={"Authorization": f"Bearer {self.token}"},
                                )
                                if r.status_code == 200:
                                    self.loaded = (model_id, context, vision, cpu_only)
                                    return self.address, self.token
                            except httpx.HTTPError:
                                pass
                            await asyncio.sleep(0.3)
                    raise RuntimeError("本机模型启动失败，检查可用内存和 llama.cpp 版本")
                except BaseException:
                    await self._stop()
                    raise
