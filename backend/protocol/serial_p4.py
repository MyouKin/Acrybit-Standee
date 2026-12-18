"""Opt-in USB transport for one paired Waveshare stand. No port scanning or LAN listener."""

import argparse
import asyncio
import io
import json
import os
import re
import tempfile
import time
import zlib
from collections import deque
from pathlib import Path

import numpy as np
import serial
from PIL import Image

from backend.config import HOME
from backend.protocol.frames import HEADER, MAGIC, VERSION

DIRECTORY = Path("/dev/serial/by-id")
PROFILE = "p4-usb.json"
GRID = 9 * 13 * 4
PIXELS = 320 * 480
FOREGROUND_SIZE = 8 + GRID + 4 * PIXELS
LIMIT = 96 * 1024
READY = re.compile(rb"P4 READY 2 ([a-f0-9]{12}) 320 480 ([01])\n")
ACK = re.compile(rb"P4 OK (\d+) ([a-f0-9]{8}) (\d+) ([0-2])([01])([01]) (\d+) (\d+)\n")


def pack_mask(alpha: np.ndarray) -> bytes:
    """4 bits of opacity per pixel. Prefer short runs, cap noise at half a byte per pixel."""
    a = alpha.ravel() >> 4
    edges = np.flatnonzero(np.diff(a)) + 1
    if len(edges) < PIXELS // 4:
        bounds = np.unique(np.r_[np.arange(0, PIXELS, 4096), edges, PIXELS])
        if len(bounds) <= PIXELS // 4:
            runs = (a[bounds[:-1]].astype(np.uint16) << 12) | (np.diff(bounds) - 1)
            return runs.astype(">u2").tobytes()
    return ((a[::2] << 4) | a[1::2]).tobytes()


def packet(frame: bytes) -> tuple[int, bytes, int]:
    if len(frame) != FOREGROUND_SIZE or frame[:4] != b"P4FG":
        raise ValueError("P4 前景帧无效")
    seq = int.from_bytes(frame[4:8], "big")
    rgba = np.frombuffer(frame, np.uint8, offset=8 + GRID).reshape(480, 320, 4)
    mask = pack_mask(rgba[:, :, 3])
    stream = io.BytesIO()
    Image.fromarray(rgba[:, :, :3]).save(stream, "JPEG", quality=76)
    jpeg = stream.getvalue()
    if len(jpeg) > LIMIT:
        raise ValueError("JPEG 超出设备限制")
    head = HEADER.pack(MAGIC, VERSION, 1, 0, seq, 320, 480, int(time.time() * 1000), len(jpeg))
    wire = head + jpeg + frame[8 : 8 + GRID] + len(mask).to_bytes(4, "big") + mask
    crc = zlib.crc32(wire)
    return seq, wire + crc.to_bytes(4, "big"), crc


def open_device(name):
    if not re.fullmatch(r"usb-[a-zA-Z0-9._:+-]{1,200}", name):
        raise ValueError("请指定 /dev/serial/by-id/ 下的 USB 串口")
    port = serial.Serial(None, 4000000, timeout=0.16, write_timeout=1.2, exclusive=True)
    port.port = str(DIRECTORY / name)
    port.dtr = port.rts = False
    port.open()
    return port


def identify(port):
    until = time.monotonic() + 3
    while time.monotonic() < until:
        hello = READY.fullmatch(port.read_until(size=96))
        if hello:
            return hello[1].decode(), hello[2] == b"1"
    raise TimeoutError("没有收到 Acrybit P4 就绪信息")


def transmit(port, frame):
    seq, data, crc = packet(frame)
    retry = True
    if port.write(data) != len(data):
        raise OSError("串口写入不完整")
    until = time.monotonic() + 1.5
    events = []
    while time.monotonic() < until:
        line = port.read_until(size=128)
        if line == b"P4 ERR\n":
            if retry and port.write(data) == len(data):
                retry = False
                until = time.monotonic() + 1.5
                continue
            raise OSError("设备拒绝帧")
        ack = ACK.fullmatch(line)
        if ack and int(ack[1]) == seq and int(ack[2], 16) == crc:
            return events, tuple(int(v) for v in ack.groups()[2:])
        if len(events) >= 4:
            continue
        if line == b"P4 VIEW\n":
            events.append({"type": "framing"})
        elif tap := re.fullmatch(rb"P4 TAP (\d{1,3}) (\d{1,3})\n", line):
            x, y = int(tap[1]), int(tap[2])
            if x < 320 and y < 480:
                events.append({"type": "p4touch", "x": x / 319, "y": y / 479})
    raise TimeoutError("设备刷屏超时")


class P4Display:
    def __init__(self, name, chip):
        self.name, self.chip = name, chip
        self.state = "等待连接"
        self.times = deque(maxlen=48)
        self.count = 0
        self.retries = 0

    @classmethod
    def configured(cls, home):
        try:
            data = json.loads((home / PROFILE).read_text())
            name, chip = data["port"], data["chip"]
            if isinstance(name, str) and re.fullmatch("[0-9a-f]{12}", chip):
                return cls(name, chip)
        except (TypeError, OSError, ValueError, KeyError):
            pass
        return None

    def status(self):
        return f" · P4 实机 {self.state} · 已刷 {self.count} 帧 · 重连 {self.retries}"

    async def stream(self, port, hub, touch):
        frames = hub.p4 = asyncio.Queue(maxsize=1)
        self.times.clear()
        self.state = "已连接，等待画面"
        try:
            await hub.demand()
            while True:
                try:
                    raw = await asyncio.wait_for(frames.get(), 3)
                except TimeoutError:
                    if not (DIRECTORY / self.name).exists():
                        raise OSError("设备离线")
                    self.state = "等待画面"
                    continue
                events, (cam, mode, visible, controls, decode, refresh) = await asyncio.to_thread(
                    transmit, port, raw
                )
                self.times.append(time.monotonic())
                self.count += 1
                fps = (len(self.times) - 1) / max(0.001, self.times[-1] - self.times[0])
                bg = ("后摄" if cam else "后摄无帧，回退晴空", "晴空", "暮色")[mode] if visible else "已隐藏"
                self.state = (
                    f"320×480 {fps:.1f} FPS · 解码 {decode / 1000:.1f} ms · 合成刷屏 {refresh / 1000:.1f} ms"
                    f" · 背景{bg} · 相机 {cam} 帧"
                    + (" · 触控在线" if touch else " · 触控未响应")
                    + (" · 按钮已隐藏" if not controls else "")
                )
                for event in events:
                    if event["type"] == "framing":
                        await hub.change_view({**event, "view": "upper" if hub.view == "full" else "full"})
                    else:
                        await hub.send_host(event)
        finally:
            hub.p4 = None
            await hub.demand()

    async def run(self, hub):
        while True:
            if not (DIRECTORY / self.name).exists():
                self.state = "等待 USB 连接"
                await asyncio.sleep(1)
                continue
            try:
                port = await asyncio.to_thread(open_device, self.name)
                try:
                    chip, touch = await asyncio.to_thread(identify, port)
                    if chip != self.chip:
                        self.state = "设备不匹配"
                    else:
                        await self.stream(port, hub, touch)
                finally:
                    await asyncio.to_thread(port.close)
            except (OSError, ValueError):
                self.state = "等待重连"
                self.retries += 1
            await asyncio.sleep(1.5)


def pair(path: Path):
    if path.parent != DIRECTORY:
        raise ValueError("请使用 /dev/serial/by-id/ 下的稳定串口路径")
    with open_device(path.name) as port:
        chip, touch = identify(port)
    HOME.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile("w", dir=HOME, delete=False) as tmp:
        json.dump({"port": path.name, "chip": chip}, tmp)
    os.replace(tmp.name, HOME / PROFILE)
    print("已绑定 P4 实机，触控芯片" + ("在线" if touch else "未响应"))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="绑定已烧录 Acrybit 的 P4 立牌")
    parser.add_argument("port", type=Path)
    pair(parser.parse_args().port)
