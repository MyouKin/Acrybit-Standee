"""Own a loopback API and the Electron process for the lifetime of the stand."""

import argparse
import asyncio
import json
import os
import secrets
import signal
import socket
import sys
import tempfile
from pathlib import Path

import uvicorn

from backend.config import HOME, ROOT
from backend.electron import executable
from backend.main import create_app
from backend.protocol.gateway import LocalUvicorn
from backend.protocol.serial_p4 import P4Display


def session_file(target: Path, origin: str, token: str):
    # Publish a complete private file, even when a test client is watching for its name.
    with tempfile.TemporaryDirectory(dir=target.parent) as tmp:
        stage = Path(tmp) / "session"
        with stage.open("w", encoding="utf-8") as stream:
            json.dump({"origin": origin, "token": token}, stream)
        stage.chmod(0o600)
        # Windows rename refuses to replace an existing target, including on exFAT.
        if os.name == "nt":
            stage.rename(target)
        else:
            os.link(stage, target)


async def run(args, *, stop=None, before_desktop=None):
    token = secrets.token_hex(32)
    sock = socket.socket()
    option = socket.SO_EXCLUSIVEADDRUSE if os.name == "nt" else socket.SO_REUSEADDR
    sock.setsockopt(socket.SOL_SOCKET, option, 1)
    sock.bind(("127.0.0.1", args.port))
    origin = f"http://127.0.0.1:{sock.getsockname()[1]}"
    app = create_app(HOME, token)
    server = LocalUvicorn(
        uvicorn.Config(
            app,
            log_level="warning",
            access_log=False,
            ws_per_message_deflate=False,
            ws_max_size=11 * 1024**2,
            ws_max_queue=2,
            timeout_graceful_shutdown=4,
        )
    )
    task = asyncio.create_task(server.serve(sockets=[sock]))
    stop = stop or asyncio.Event()
    loop = asyncio.get_running_loop()
    # ProactorEventLoop has no add_signal_handler. asyncio.run handles Ctrl+C
    # there and the finally block still closes the owned UI and listener.
    if sys.platform != "win32":
        for sig in [signal.SIGTERM, signal.SIGINT, signal.SIGHUP]:
            loop.add_signal_handler(sig, stop.set)
    process = preload = usb = None
    try:
        while not server.started:
            if task.done():
                return task.result()
            await asyncio.sleep(0.03)
        app.state.p4 = None
        # Temporary session files are used by isolated, headless tools and must never acquire USB.
        if not args.session_file and os.environ.get("ACRYBIT_OPEN_P4") != "1":
            app.state.p4 = P4Display.configured(HOME)
            if app.state.p4:
                usb = asyncio.create_task(app.state.p4.run(app.state.gateway.hub))
        if args.session_file:
            await asyncio.to_thread(session_file, Path(args.session_file), origin, token)
        if args.web or args.session_file:
            if args.web:
                print(f"浏览器本机入口（请勿分享） {origin}/#session={token}", flush=True)
            await stop.wait()
        else:
            if before_desktop:
                preload = before_desktop(app)
            if stop.is_set():
                return
            binary = await asyncio.to_thread(executable)
            print(f"Acrybit · 本地服务 {origin}", flush=True)
            env = {
                **os.environ,
                "ACRYBIT_ORIGIN": origin,
                "ACRYBIT_SESSION": token,
                "ACRYBIT_HOME": str(HOME),
                "ACRYBIT_PYTHON": sys.executable,
            }
            env.pop("ELECTRON_RUN_AS_NODE", None)
            process = await asyncio.create_subprocess_exec(
                str(binary), str(ROOT / "desktop/main/index.cjs"), env=env
            )
            await asyncio.wait(
                [asyncio.create_task(process.wait()), asyncio.create_task(stop.wait()), task],
                return_when=asyncio.FIRST_COMPLETED,
            )
            if process.returncode:
                raise SystemExit(process.returncode)
    finally:
        if usb:
            usb.cancel()
            await asyncio.gather(usb, return_exceptions=True)
        if preload:
            preload.cancel()
            await asyncio.gather(preload, return_exceptions=True)
        if process and process.returncode is None:
            process.terminate()
            try:
                await asyncio.wait_for(process.wait(), 5)
            except TimeoutError:
                process.kill()
                await process.wait()
        server.should_exit = True
        await task


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=0)
    parser.add_argument("--web", action="store_true", help="仅在本机浏览器运行")
    parser.add_argument("--session-file", help=argparse.SUPPRESS)
    asyncio.run(run(parser.parse_args()))
