"""Opt-in LAN listener. The same isolated ASGI app is also mounted on loopback."""

import asyncio
import contextlib
import ipaddress
import socket

import uvicorn
from fastapi import FastAPI, WebSocket
from fastapi.staticfiles import StaticFiles

from backend.config import ROOT
from backend.protocol.hub import DisplayHub


class LocalUvicorn(uvicorn.Server):
    @contextlib.contextmanager
    def capture_signals(self):
        yield


class DeviceGateway:
    def __init__(self):
        self.hub = DisplayHub()
        self.app = FastAPI(openapi_url=None, docs_url=None, redoc_url=None)
        self.server: LocalUvicorn | None = None
        self.task: asyncio.Task | None = None
        self.port = 0
        self.lock = asyncio.Lock()

        @self.app.websocket("/ws")
        async def wire(ws: WebSocket):
            await self.hub.receive_device(ws)

        self.app.mount("/", StaticFiles(directory=ROOT / "tools/device_simulator", html=True))

    async def switch(self, enabled: bool):
        async with self.lock:
            if self.server and not enabled:
                self.server.should_exit = True
                await self.hub.reset()
                await self.task
                self.port = 0
                self.server = self.task = None
            elif enabled and not self.server:
                sock = socket.socket()
                sock.bind(("0.0.0.0", 0))
                self.port = sock.getsockname()[1]
                self.server = LocalUvicorn(
                    uvicorn.Config(
                        self.app,
                        log_level="error",
                        access_log=False,
                        ws_max_size=4096,
                        ws_max_queue=2,
                        timeout_graceful_shutdown=2,
                        lifespan="off",
                    )
                )
                self.task = asyncio.create_task(self.server.serve(sockets=[sock]))
                while not self.server.started:
                    if self.task.done():
                        self.task.result()
                        raise RuntimeError("局域网监听失败")
                    await asyncio.sleep(0.02)
        return self.status()

    def status(self):
        ips = []
        if self.port:
            # Query local interfaces only when the user has enabled LAN display.
            try:
                import fcntl
                import struct

                with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
                    for _, name in socket.if_nameindex():
                        if name == "lo":
                            continue
                        with contextlib.suppress(OSError):
                            info = fcntl.ioctl(sock.fileno(), 0x8915, struct.pack("256s", name.encode()[:15]))
                            ip = socket.inet_ntoa(info[20:24])
                            ips.append(f"http://{ip}:{self.port}/")
            except ImportError:
                pass
            if not ips:
                # SIOCGIFADDR above is Linux-specific. Windows and macOS may
                # publish interface addresses through their own host resolver.
                with contextlib.suppress(OSError):
                    for ip in socket.gethostbyname_ex(socket.gethostname())[2]:
                        addr = ipaddress.ip_address(ip)
                        item = f"http://{ip}:{self.port}/"
                        if not (addr.is_loopback or addr.is_unspecified) and item not in ips:
                            ips.append(item)
        return {**self.hub.info(), "lan": bool(self.port), "urls": ips}
