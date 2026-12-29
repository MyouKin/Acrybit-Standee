"""Optional downloads launched only by the owner's authenticated local GUI."""

from __future__ import annotations

import asyncio
import contextlib
import importlib
import os
import shutil
import signal
import subprocess
import sys
from typing import Literal

from fastapi import HTTPException
from pydantic import StrictBool

from backend.config import LOCAL, ROOT, Schema
from backend.persona.packs import Library, Pack


class Install(Schema):
    component: Literal["tracker", "speech", "small", "sense", "demo", "creator", "binder"]
    accept_licenses: StrictBool = False


class Components:
    def __init__(self, library: Library):
        self.library = library
        self.job = None
        self.watcher = None
        self.which = ""
        self.status = "idle"
        self.lock = asyncio.Lock()

    def info(self):
        return {
            "name": self.which,
            "status": self.status,
            "free_gib": round(shutil.disk_usage(ROOT).free / 1024**3, 1),
        }

    async def start(self, request: Install):
        if request.component == "demo" and not request.accept_licenses:
            raise HTTPException(422, "下载前需明确接受官方 SDK 和样例素材许可")
        async with self.lock:
            if self.job:
                raise HTTPException(409, "已有组件正在安装")
            floor = {
                "tracker": 0.05,
                "speech": 2.4,
                "small": 2.5,
                "sense": 2,
                "demo": 0.15,
                "creator": 25,
                "binder": 2,
            }
            if shutil.disk_usage(ROOT).free < floor[request.component] * 1024**3:
                raise HTTPException(409, "可用磁盘空间不足，请清理后重试")
            if sys.platform == "linux" and (ROOT / "scripts/setup.sh").is_file():
                commands = [str(ROOT / "scripts/setup.sh"), "--" + request.component]
                if request.component == "demo":
                    commands.append("--accept-licenses")
            elif request.component == "tracker":
                commands = [sys.executable, "-X", "utf8", str(ROOT / "scripts/setup_extras.py"), "face"]
            elif (
                request.component == "demo"
                and (ROOT / "tools" / ("esbuild.exe" if os.name == "nt" else "esbuild")).is_file()
            ):
                commands = [
                    sys.executable,
                    "-X",
                    "utf8",
                    str(ROOT / "scripts/setup_demo_models.py"),
                    "--accept-licenses",
                ]
            elif request.component == "demo" and (ROOT / "frontend/scripts/build-sdk.mjs").is_file():
                commands = [sys.executable, str(ROOT / "scripts/desktop.py"), "demo", "--accept-licenses"]
            else:
                raise HTTPException(422, "当前安装包不含该制作组件，请参阅桌面跨平台说明")
            logs = LOCAL / "logs"
            logs.mkdir(mode=0o700, exist_ok=True, parents=True)
            # Environment from the application, no user-controlled flags, command or URL.
            env = {**os.environ, "ACRYBIT_IN_APP": "1", "PYTHONUNBUFFERED": "1"}
            with (logs / ("install-" + request.component + ".log")).open("wb") as log:
                proc = await asyncio.create_subprocess_exec(
                    *commands,
                    cwd=ROOT,
                    env=env,
                    stdout=log,
                    stderr=asyncio.subprocess.STDOUT,
                    start_new_session=os.name != "nt",
                    creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
                )
            self.job = proc
            self.which = request.component
            self.status = "installing"
            self.watcher = asyncio.create_task(self.wait(proc))
            return self.info()

    async def wait(self, proc):
        try:
            code = await proc.wait()
            if self.status == "cancelling":
                self.status = "cancelled"
                return
            if code:
                self.status = "failed"
                return
            importlib.invalidate_caches()
            if self.which == "demo":
                for slug in ["mao-demo", "hiyori-demo"]:
                    self.library.items[slug] = Pack.read(LOCAL / "demos" / slug)
            self.status = "done"
        except (OSError, KeyError, ValueError):
            self.status = "failed"
        finally:
            self.job = None

    async def cancel(self):
        async with self.lock:
            job = self.job
            if job and job.returncode is None:
                self.status = "cancelling"
                with contextlib.suppress(ProcessLookupError):
                    if os.name == "nt":
                        job.terminate()
                    else:
                        os.killpg(job.pid, signal.SIGTERM)
                try:
                    await asyncio.wait_for(job.wait(), 5)
                except TimeoutError:
                    with contextlib.suppress(ProcessLookupError):
                        if os.name == "nt":
                            job.kill()
                        else:
                            os.killpg(job.pid, signal.SIGKILL)
            if self.watcher:
                await asyncio.gather(self.watcher, return_exceptions=True)
                self.watcher = None
            return self.info()
