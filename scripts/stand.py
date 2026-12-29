"""Manage one detached Ubuntu desktop per checkout and data directory."""

from __future__ import annotations

import argparse
import asyncio
import errno
import hashlib
import os
import socket
import struct
import subprocess
import sys
from pathlib import Path


def address() -> str:
    root = Path(__file__).resolve().parents[1]
    home = Path(os.environ.get("ACRYBIT_HOME", root / ".local/user")).expanduser().resolve()
    scope = f"{os.getuid()}\0{root}\0{home}"
    # An abstract Linux socket disappears when its last owner exits, even after a crash.
    return "\0acrybit." + hashlib.sha256(os.fsencode(scope)).hexdigest()


def same_user(sock) -> bool:
    _, uid, _ = struct.unpack("3i", sock.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, 12))
    return uid == os.getuid()


class Desktop:
    def __init__(self, options):
        self.options = options
        self.ready = asyncio.Event()
        self.stop = asyncio.Event()
        self.done = asyncio.Event()
        self.engine = None
        self.p4 = None
        self.error = ""
        self.loading = False
        self.failed = False

    def before_desktop(self, app):
        self.p4 = app.state.p4
        self.engine = app.state.local
        # Let Electron report an immediate startup failure before acknowledging start.
        asyncio.get_running_loop().call_later(0.8, self.ready.set)
        if self.options.local:
            llm = app.state.store.preferences().llm
            if llm.provider != "local" or not llm.model:
                self.error = "请先在工作室的「对话」中选择并应用本机模型，再用 --local 启动"
                self.stop.set()
                return
            self.loading = True
            return asyncio.create_task(self.preload(llm))

    async def preload(self, llm):
        from backend.llm.providers import HTTPProvider

        try:
            # Same local service, CPU preference and resource checks as chat and motion generation.
            await HTTPProvider(llm, "", self.engine).endpoint()
        except (ValueError, RuntimeError, OSError):
            self.failed = True
        finally:
            self.loading = False

    def status(self):
        if self.error:
            return self.error
        if self.done.is_set():
            return "启动失败，请用 ./start.sh 前台检查"
        if self.stop.is_set():
            return "后台正在退出"
        if not self.ready.is_set():
            return "后台正在启动"
        if self.loading:
            state = "正在加载"
        elif self.engine.running:
            state = "已加载 " + ("GPU" if self.engine.offload else "CPU")
        elif self.failed:
            state = "预加载失败，请检查模型和可用资源"
        else:
            state = "未加载"
        p4 = " · P4 仅预览，已跳过 USB 连接" if self.options.p4 else ""
        if self.p4:
            p4 = self.p4.status()
        return f"后台运行中{p4} · 本机模型{state}"

    async def control(self, reader, writer):
        try:
            if not same_user(writer.get_extra_info("socket")):
                return
            command = await asyncio.wait_for(reader.readline(), 2)
            if command == b"stop\n":
                self.stop.set()
                await self.done.wait()
                message = "后台已停止"
            elif command in (b"start\n", b"status\n"):
                if command == b"start\n":
                    await self.ready.wait()
                message = self.status()
            else:
                return
            writer.write((message + "\n").encode())
            await writer.drain()
        except (OSError, ValueError, TimeoutError):
            pass
        finally:
            writer.close()

    async def serve(self, listener):
        from backend.launch import run

        async with await asyncio.start_unix_server(self.control, sock=listener, limit=32):
            try:
                args = argparse.Namespace(port=0, web=False, session_file=None)
                await run(args, stop=self.stop, before_desktop=self.before_desktop)
            finally:
                self.done.set()
                self.ready.set()


def request(command):
    with socket.socket(socket.AF_UNIX) as client:
        client.settimeout(30 if command != "status" else 4)
        client.connect(address())
        if not same_user(client):
            raise PermissionError
        client.sendall((command + "\n").encode())
        with client.makefile("rb") as stream:
            reply = stream.readline(512)
        if not reply.endswith(b"\n"):
            raise ConnectionError
        return reply.decode().strip()


def start(options):
    with socket.socket(socket.AF_UNIX) as listener:
        try:
            listener.bind(address())
        except OSError as exc:
            if exc.errno != errno.EADDRINUSE:
                raise
            print("已有后台实例，未更改启动选项。请用 ./start.sh status 查看或先 stop。")
            return 1
        listener.listen(8)
        fd = listener.fileno()
        env = os.environ.copy()
        env.pop("ACRYBIT_OPEN_P4", None)
        if options.p4:
            env["ACRYBIT_OPEN_P4"] = "1"
        # Hand the bound socket to the child atomically. Never persist tokens, PIDs or console output.
        subprocess.Popen(
            [sys.executable, "-m", "scripts.stand", "_serve", str(fd), *sys.argv[2:]],
            env=env,
            pass_fds=(fd,),
            start_new_session=True,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
    result = request("start")
    print("Acrybit · " + result)
    return 0 if result.startswith("后台运行中") else 1


def main():
    parser = argparse.ArgumentParser(description="管理本机 Acrybit 桌面")
    actions = parser.add_subparsers(dest="action", required=True)
    actions.add_parser("status", help="查看后台桌面与本机模型状态")
    actions.add_parser("stop", help="退出本启动器创建的后台实例")
    worker = sys.argv[1:2] == ["_serve"]
    launch = actions.add_parser("_serve" if worker else "start", help="后台启动工作室")
    if worker:
        launch.add_argument("fd", type=int)
    launch.add_argument("--local", action="store_true", help="预加载工作室中已应用的本机模型")
    launch.add_argument("--p4", action="store_true", help="仅在工作室预览 P4，本次跳过 USB 实机连接")
    options = parser.parse_args()
    if worker:
        listener = socket.socket(fileno=options.fd)
        listener.set_inheritable(False)
        asyncio.run(Desktop(options).serve(listener))
        return 0
    try:
        if options.action == "start":
            return start(options)
        print("Acrybit · " + request(options.action))
    except ConnectionRefusedError:
        if options.action != "start":
            print("Acrybit · 后台未运行")
            return 0
        print("Acrybit · 启动失败，请用 ./start.sh 前台检查")
        return 1
    except (OSError, UnicodeError):
        print("Acrybit · 无法确认后台状态，请稍后用 ./start.sh status 检查")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
