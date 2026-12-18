"""Receive a pose-only WebSocket and drive a locally built C simulator over stdin/stdout."""

from __future__ import annotations

import argparse
import asyncio
import getpass
import json
import os
import sys
import time
import zlib
from pathlib import Path

from websockets.asyncio.client import connect

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from backend.protocol.pose import PoseEvent
from tools.embedded_export.manifest import DEFAULT_PROFILE, PROFILES
from tools.embedded_export.mesh import pixels


def controls(event):
    doc = {k: v for k, v in event.items() if k != "version"}
    if event.get("version") != 1:
        raise ValueError("姿态协议版本不匹配")
    p = PoseEvent.model_validate(doc).pose
    values = (
        p.head.yaw,
        p.head.pitch,
        p.head.roll,
        p.eyes.left_open,
        p.eyes.right_open,
        p.mouth.open,
        p.eyes.smile,
        p.gaze.x,
        p.gaze.y,
        p.breath,
        p.mouth.form,
    )
    return (" ".join(f"{v:.6g}" for v in values) + "\n").encode("ascii")


async def receive(
    url: str, binary: Path, code: str, frames=120, profile=DEFAULT_PROFILE, last: Path | None = None
):
    cfg = PROFILES[profile]
    length = cfg.height * cfg.width * 2
    async with connect(url, max_size=16384, max_queue=2, proxy=None) as socket:
        await socket.send(
            json.dumps(
                {
                    "type": "hello",
                    "version": 1,
                    "mode": "pose",
                    "code": code,
                    "gestures": ["blink", "nod", "wink", "smile", "head_tilt"],
                    "expressions": [],
                }
            )
        )
        info = json.loads(await asyncio.wait_for(socket.recv(), 5))
        if info.get("type") != "welcome":
            raise ValueError("需要有效的配对码")
        proc = await asyncio.create_subprocess_exec(
            str(binary.resolve(strict=True)),
            str(cfg.width),
            str(cfg.height),
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
        )
        try:
            begin = last_ping = time.monotonic()
            unique = set()
            count = total = 0
            active = set()
            while count < frames:
                raw = await asyncio.wait_for(socket.recv(), 10)
                if not isinstance(raw, str):
                    raise ValueError("期望姿态消息，收到了二进制帧")  # noqa: TRY004 - wire format validation
                total += len(raw.encode())
                event = json.loads(raw)
                if event["type"] != "pose":
                    continue
                proc.stdin.write(controls(event))
                await proc.stdin.drain()
                image = await asyncio.wait_for(proc.stdout.readexactly(length), 5)
                count += 1
                unique.add(zlib.crc32(image))
                active.update(event.get("gestures", []))
                if time.monotonic() - last_ping > 3:
                    await socket.send(json.dumps({"type": "ping", "at": round(time.time() * 1000)}))
                    last_ping = time.monotonic()
            elapsed = time.monotonic() - begin
            if last:
                pixels(image, cfg.width, cfg.height).save(last)
            return {
                "frames": count,
                "unique": len(unique),
                "bytes_received": total,
                "fps": round(count / elapsed, 2),
                "kbps": round(8 * total / elapsed / 1000, 2),
                "gestures": sorted(active),
            }
        finally:
            proc.stdin.close()
            try:
                await asyncio.wait_for(proc.wait(), 3)
            except TimeoutError:
                proc.kill()
                await proc.wait()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="接收 Acrybit 姿态，由本机编译的 EL2D Lite 预览进程绘制。")
    parser.add_argument("url", help="例如 ws://127.0.0.1:端口/terminal/ws")
    parser.add_argument("binary", type=Path, help="只使用自己刚编译好的 host/preview")
    parser.add_argument("--profile", choices=PROFILES, default=DEFAULT_PROFILE)
    parser.add_argument("--frames", type=int, default=120)
    parser.add_argument("--last", type=Path, help="可选，将收到的末帧画为 PNG")
    args = parser.parse_args()
    if not 1 <= args.frames <= 6000:
        parser.error("需要 1 到 6000 帧")
    secret = os.environ.get("ACRYBIT_PAIR") or getpass.getpass("显示终端配对码 ")
    print(json.dumps(asyncio.run(receive(code=secret, **vars(args))), ensure_ascii=False))
