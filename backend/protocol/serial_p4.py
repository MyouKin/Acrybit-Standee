"""Opt-in USB transport for one paired Waveshare stand. No port scanning or LAN listener."""

import argparse
import asyncio
import io
import json
import os
import re
import struct
import sys
import tempfile
import time
import zlib
from collections import deque
from pathlib import Path

import cv2
import numpy as np
import serial
from PIL import Image

from backend.config import HOME, ID
from backend.protocol.frames import HEADER, MAGIC, VERSION
from backend.protocol.p4_tiles import Tiles

DIRECTORY = Path("/dev/serial/by-id")
PROFILE = "p4-usb.json"
GRID = 9 * 13 * 4
PIXELS = 320 * 480
FOREGROUND_SIZE = 8 + GRID + 4 * PIXELS
LOCAL_SIZE = 8 + GRID
ADJUSTMENT = struct.Struct(">BBBBhhHBB")
CONFIG_ACK = re.compile(rb"P4 CFG ([0-9A-Fa-f]{8}) ([01])\n")
PREVIEW_ACK = re.compile(rb"P4 PVW ([0-9]{1,5}) ([0-9A-Fa-f]{8})\n")
LINE_BYTES = 320  # PANEL can contain four 63-byte slugs.
LIMIT = 96 * 1024
BLEED = 17
ALPHA_STEP = 255 // 15
READY = re.compile(rb"P4 READY 2 ([a-f0-9]{12}) 320 480 ([01])\n")
ACK = re.compile(rb"P4 OK (\d+) ([a-f0-9]{8}) (\d+) ([0-2])([01])([01]) (\d+) (\d+)\n")


class FrameTooLarge(ValueError):
    """The current foreground exceeded the JPEG decoder's input buffer."""


def pack_mask(alpha: np.ndarray) -> bytes:
    """Round to the nearest of the panel's 16 levels, including faint glow."""
    a = ((alpha.astype(np.uint16) + ALPHA_STEP // 2) // ALPHA_STEP).astype(np.uint8).ravel()
    changes = np.diff(a)
    changes[4095::4096] = 1  # Split long runs without sorting all the boundaries.
    edges = np.flatnonzero(changes) + 1
    if len(edges) + 1 < a.size // 4:
        bounds = np.r_[0, edges, a.size]
        runs = (a[bounds[:-1]].astype(np.uint16) << 12) | (np.diff(bounds) - 1)
        return runs.astype(">u2").tobytes()
    return ((a[::2] << 4) | a[1::2]).tobytes()


def bleed_rgb(rgba: np.ndarray) -> np.ndarray:
    """Extend visible colour into nearby transparent pixels before JPEG.

    The board cuts the picture with a separate 4-bit mask. Without this, an 8x8
    DCT block that straddles the silhouette mixes black into the visible edge
    pixels and leaves a dark fringe.
    """
    r, g, b, a = cv2.split(rgba)
    # Ignore RGB noise from pixels the quantised mask will fully hide.
    visible = cv2.threshold(a, ALPHA_STEP // 2, 1, cv2.THRESH_BINARY)[1]
    count = cv2.countNonZero(visible)
    if count == visible.size:
        return cv2.merge((r, g, b))
    if not count:
        return np.zeros((*a.shape, 3), dtype=np.uint8)
    kernel = (BLEED, BLEED)
    weights = cv2.boxFilter(visible, cv2.CV_32F, kernel, normalize=False)
    fill = (weights > 0) & (visible == 0)
    cv2.max(weights, 1.0, dst=weights)
    for channel in (r, g, b):
        total = cv2.boxFilter(cv2.copyTo(channel, visible), cv2.CV_32F, kernel, normalize=False)
        cv2.copyTo(cv2.divide(total, weights, dtype=cv2.CV_8U), fill.view(np.uint8), channel)
    return cv2.merge((r, g, b))


def packet(frame: bytes) -> tuple[int, bytes, int]:
    if len(frame) != FOREGROUND_SIZE or frame[:4] != b"P4FG":
        raise ValueError("P4 前景帧无效")
    seq = int.from_bytes(frame[4:8], "big")
    rgba = np.frombuffer(frame, np.uint8, offset=8 + GRID).reshape(480, 320, 4)
    mask = pack_mask(rgba[:, :, 3])
    image = Image.fromarray(bleed_rgb(rgba))
    for quality in (80, 64, 48):
        stream = io.BytesIO()
        image.save(stream, "JPEG", quality=quality, subsampling=1, optimize=True)
        jpeg = stream.getvalue()
        if len(jpeg) <= LIMIT:
            break
    else:
        raise FrameTooLarge("JPEG 超出设备限制")
    head = HEADER.pack(MAGIC, VERSION, 1, 0, seq, 320, 480, int(time.time() * 1000), len(jpeg))
    wire = head + jpeg + frame[8 : 8 + GRID] + len(mask).to_bytes(4, "big") + mask
    crc = zlib.crc32(wire)
    return seq, wire + crc.to_bytes(4, "big"), crc


def port_name(name: str, platform: str | None = None) -> str:
    """Resolve only a user-selected serial endpoint, never scan unrelated hardware."""
    platform = platform or sys.platform
    if platform == "win32":
        if not re.fullmatch(r"COM[1-9][0-9]{0,3}", name, flags=re.IGNORECASE | re.ASCII):
            raise ValueError("请指定 Windows 串口名称，如 COM5")
        return name.upper()
    if platform == "darwin":
        if not re.fullmatch(r"cu\.(?:usbserial|usbmodem|wchusbserial)[a-zA-Z0-9._-]{0,128}", name):
            raise ValueError("请指定 /dev/cu.usbserial、cu.usbmodem 或 cu.wchusbserial 串口")
        return "/dev/" + name
    if not re.fullmatch(r"usb-[a-zA-Z0-9._:+-]{1,200}", name):
        raise ValueError("请指定 /dev/serial/by-id/ 下的 USB 串口")
    return str(DIRECTORY / name)


def open_device(name, *, preserve_power=False):
    path = port_name(name)
    port = serial.Serial(None, 6000000, timeout=0.16, write_timeout=1.2, exclusive=True)
    port.port = path
    # For a status query, keep both signals at the paired cdc_acm open state.
    # Dropping DTR before RTS can briefly assert EN and wake a sleeping board.
    port.dtr = port.rts = preserve_power
    port.open()
    return port


def identify(port):
    until = time.monotonic() + 3
    while time.monotonic() < until:
        hello = READY.fullmatch(port.read_until(size=96))
        if hello:
            return hello[1].decode(), hello[2] == b"1"
    raise TimeoutError("没有收到 Acrybit P4 就绪信息")


def capabilities(port):
    """Probe only after chip identification. Earlier v2 firmware ignores CAP."""
    if port.write(b"ACRPCAP\n") != 8:
        raise OSError("串口写入不完整")
    until = time.monotonic() + 0.5
    while time.monotonic() < until:
        line = port.read_until(size=128)
        if line == b"P4 TILES 1\n":
            return True, ""
        if line.startswith(b"P4 LOCAL ") and line.endswith(b"\n"):
            slug = line[9:-1].decode("ascii", "replace")
            if re.fullmatch(ID, slug):
                return True, slug
        if line == b"P4 BOOT\n":
            raise OSError("P4 已重启")
    return False, ""


def valid_local(frame: bytes, panel=None):
    if len(frame) != LOCAL_SIZE or frame[:4] != b"P4LC":
        return False
    animated = panel is not None and isinstance(panel.get("look_motion"), bool)
    index = (frame[7] >> 1) & 3
    return (
        frame[4] <= 1
        and frame[5] <= 7
        and frame[6] <= 100
        and not frame[7] & 0x78
        and (not frame[7] & 0x80 or animated)
        and (not index or (animated and index < len(panel.get("characters", ()))))
    )


def valid_adjustment(frame, panel):
    if (
        not panel
        or not panel.get("placement")
        or len(frame) != 4 + ADJUSTMENT.size + GRID
        or frame[:4] != b"P4CF"
    ):
        return False
    version, slot, upper, save, x, y, zoom, auto, exposure = ADJUSTMENT.unpack_from(frame, 4)
    return (
        version == 1
        and slot < min(4, len(panel.get("characters", ())))
        and upper <= 1
        and save <= 1
        and abs(x) <= 320
        and abs(y) <= 480
        and 50 <= zoom <= 200
        and auto <= 1
        and 52 <= exposure <= 104
    )


def can_peace(panel):
    return bool(
        panel
        and panel.get("peace")
        and panel.get("character_index") == 0
        and panel.get("characters", [])[:1] == ["myoukin"]
    )


def panel_event(line):
    match = re.fullmatch(
        rb"P4 PANEL (\d{1,2}) ([01]) ([0-7]) (\d{1,3}) ([01])"
        rb"(?: ([01])(?: ([0-3]) ([a-z0-9_,-]{1,255})( CFG1(?: V1| V2 ([01]))?)?)?)?( PV[12])?\n",
        line,
    )
    if match:
        flags, upper, look, strength, asleep = map(int, match.groups()[:5])
        if flags < 32 and flags & 3 != 3 and strength <= 100:
            panel = {
                "type": "p4panel",
                "flags": flags,
                "upper": bool(upper),
                "look": look,
                "strength": strength,
                "asleep": bool(asleep),
            }
            if match[6] is not None:
                panel["look_motion"] = match[6] == b"1"
            if match[7] is not None:
                index = int(match[7])
                roster = match[8].decode("ascii").split(",")
                if not index < len(roster) <= 4 or len(set(roster)) != len(roster):
                    return None
                if not all(re.fullmatch(ID, slug) for slug in roster):
                    return None
                panel.update(character_index=index, characters=roster)
                if match[9]:
                    panel["placement"] = True
                if match[10] is not None and roster[0] == "myoukin":
                    panel["peace"] = True
                    panel["peace_active"] = index == 0 and match[10] == b"1"
            if match[11]:
                panel["preview"] = True
            if match[11] == b" PV2":
                panel["rear_preview"] = True
            return panel


def probe_panel(port):
    port.write(b"ACRPUI?\n")
    until = time.monotonic() + 0.38
    while time.monotonic() < until:
        if panel := panel_event(port.read_until(size=LINE_BYTES)):
            return panel
    return None


def send_updates(port, action, motion):
    for prefix, payload in ((b"ACRPUI!\n", action), (b"ACRPPOS\n", motion)):
        if payload:
            data = prefix + payload + zlib.crc32(payload).to_bytes(4, "big")
            if port.write(data) != len(data):
                raise OSError("P4 参数写入不完整")
    return _poll(port)


def _event(line, events):
    if line == b"P4 BOOT\n":
        raise OSError("P4 已重启")
    if panel := panel_event(line):
        if len(events) >= 4:
            events.pop()
        events.append(panel)
    elif len(events) >= 4:
        return
    elif line == b"P4 VIEW\n":
        events.append({"type": "framing"})
    elif tap := re.fullmatch(rb"P4 TAP (\d{1,3}) (\d{1,3})\n", line):
        x, y = int(tap[1]), int(tap[2])
        if x < 320 and y < 480:
            events.append({"type": "p4touch", "x": x / 319, "y": y / 479})


def _poll(port):
    events = []
    for _ in range(8):
        if not port.in_waiting:
            break
        _event(port.read_until(size=LINE_BYTES), events)
    return events


def read_snapshot(port, rear=False):
    """Consume the entire length-delimited image before resuming UART line parsing."""
    if port.write(b"ACRPBKG\n" if rear else b"ACRPPVW\n") != 8:
        raise OSError("P4 预览请求写入不完整")
    events = []
    until = time.monotonic() + 0.5
    while time.monotonic() < until:
        line = port.read_until(size=LINE_BYTES)
        if line == b"P4 ERR\n":
            return events, b""
        if not line.startswith(b"P4 PVW"):
            _event(line, events)
            continue
        ack = PREVIEW_ACK.fullmatch(line)
        if not ack or int(ack[1]) > LIMIT:
            raise OSError("P4 预览帧长度无效")
        size = int(ack[1])
        if not size:
            return events, b""
        jpeg = bytearray()
        while len(jpeg) < size and time.monotonic() < until:
            block = port.read(min(8192, size - len(jpeg)))
            if not block:
                break
            jpeg.extend(block)
        if len(jpeg) != size:
            raise OSError("P4 预览帧不完整")
        if (
            not jpeg.startswith(b"\xff\xd8")
            or not jpeg.endswith(b"\xff\xd9")
            or zlib.crc32(jpeg) != int(ack[2], 16)
        ):
            return events, b""
        return events, bytes(jpeg)
    raise TimeoutError("P4 预览应答超时")


def set_local(port, frame, panel=None):
    if not valid_local(frame, panel):
        raise ValueError("P4 本机设置无效")
    payload = frame[4:]
    data = b"ACRPSET\n" + payload + zlib.crc32(payload).to_bytes(4, "big")
    if port.write(data) != len(data):
        raise OSError("串口写入不完整")
    events = []
    until = time.monotonic() + 1.5
    while time.monotonic() < until:
        line = port.read_until(size=LINE_BYTES)
        if line == b"P4 SET\n":
            if panel and "character_index" in panel:
                index = (frame[7] >> 1) & 3
                if index != panel["character_index"]:
                    latest = next((e for e in reversed(events) if e["type"] == "p4panel"), None)
                    if latest is None and panel.get("placement"):
                        # SET can arrive without its panel echo. Verify once without replaying SET.
                        latest = probe_panel(port)
                        if latest:
                            events.append(latest)
                    if (
                        not latest
                        or latest.get("character_index") != index
                        or latest.get("characters") != panel["characters"]
                    ):
                        raise OSError("P4 未确认板载角色切换")
            return events
        if line == b"P4 ERR\n":
            raise OSError("P4 拒绝本机设置")
        _event(line, events)
    raise TimeoutError("P4 设置确认超时")


def set_adjustment(port, frame, panel):
    if not valid_adjustment(frame, panel):
        raise ValueError("P4 校准参数无效")
    payload = frame[4:]
    crc = zlib.crc32(payload)
    data = b"ACRPCFG\n" + payload + crc.to_bytes(4, "big")
    if port.write(data) != len(data):
        raise OSError("P4 校准参数写入不完整")
    events = []
    until = time.monotonic() + 2.5
    while time.monotonic() < until:
        line = port.read_until(size=LINE_BYTES)
        ack = CONFIG_ACK.fullmatch(line)
        if ack and int(ack[1], 16) == crc:
            return events, ack[2] == b"1"
        if line == b"P4 ERR\n":
            return events, False
        _event(line, events)
    raise TimeoutError("P4 校准确认超时")


def transmit(port, frame, tiles=None):
    seq, data, crc = tiles.encode(frame) if tiles else packet(frame)
    retry = True
    if port.write(data) != len(data):
        raise OSError("串口写入不完整")
    until = time.monotonic() + 1.5
    events = []
    while time.monotonic() < until:
        line = port.read_until(size=LINE_BYTES)
        if line == b"P4 ERR\n":
            if retry and tiles:
                tiles.reset()
                seq, data, crc = tiles.encode(frame)
            if retry and port.write(data) == len(data):
                retry = False
                until = time.monotonic() + 1.5
                continue
            raise OSError("设备拒绝帧")
        ack = ACK.fullmatch(line)
        if ack and int(ack[1]) == seq and int(ack[2], 16) == crc:
            return events, tuple(int(v) for v in ack.groups()[2:])
        _event(line, events)
    raise TimeoutError("设备刷屏超时")


class P4Display:
    def __init__(self, name, chip):
        self.name, self.chip = name, chip
        self.state = "等待连接"
        self.times = deque(maxlen=48)
        self.count = 0
        self.motion_count = 0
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
        return (
            f" · P4 实机 {self.state} · 动作参数 {self.motion_count} 包"
            f" · USB 图传 {self.count} 帧 · 重连 {self.retries}"
        )

    async def stream(self, port, hub, touch, *, tiled=False, local="", panel=None):
        if panel and "characters" in panel:
            if panel["characters"][0] != local:
                raise OSError("P4 角色列表与固件标识不一致")
            local = panel["characters"][panel["character_index"]]
        frames = hub.p4 = asyncio.Queue(maxsize=1)
        hub.p4_local = local
        hub.p4_panel = panel
        hub.p4_resident = bool(local)
        tiles = Tiles() if tiled or local else None
        last_control = None
        self.times.clear()
        self.state = "已连接，等待画面"
        try:
            if panel and (not hub.host_portrait or hub.host_portrait == hub.p4_local):
                await hub.change_view({"type": "framing", "view": "upper" if panel["upper"] else "full"})
            await hub.demand()
            while True:
                try:
                    raw = await asyncio.wait_for(frames.get(), 0.04 if local else 3)
                except TimeoutError:
                    if local:
                        await self._dispatch(hub, await asyncio.to_thread(_poll, port))
                    else:
                        if not (DIRECTORY / self.name).exists():
                            raise OSError("设备离线")
                        self.state = "等待画面"
                    continue
                # One write per iteration keeps queued poses and view changes moving.
                if pending := hub.p4_save or hub.p4_preview:
                    request, owner = pending
                    saving = bool(request[7])
                    if not saving:
                        hub.p4_preview = None
                    events, ok = await asyncio.to_thread(set_adjustment, port, request, hub.p4_panel)
                    if saving:
                        hub.p4_save = None
                        await hub.adjustment_result(owner, request, ok)
                    await self._dispatch(hub, events)
                    if hub.p4_preview and frames.empty():
                        frames.put_nowait(b"")
                if hub.p4_action or hub.p4_motion:
                    action, motion = hub.p4_action, hub.p4_motion
                    hub.p4_action = hub.p4_motion = None
                    if action and action[0] & 64 and not can_peace(hub.p4_panel):
                        action = bytes([action[0] & 63])
                    if raw.startswith(b"P4FG"):
                        motion = None
                    events = await asyncio.to_thread(send_updates, port, action, motion)
                    if motion:
                        self.motion_count += 1
                    await self._dispatch(hub, events)
                if not raw:
                    if owner := hub.p4_snapshot:
                        if owner is not hub.host or not hub.p4_resident or hub.p4_panel["asleep"]:
                            await hub.finish_snapshot(owner)
                        elif hub.p4_save or hub.p4_preview or not frames.empty():
                            # Commit pending settings before requesting their resulting image.
                            if frames.empty():
                                frames.put_nowait(b"")
                        else:
                            await self._snapshot(port, hub, owner)
                    continue
                if hub.p4_snapshot and frames.empty():
                    frames.put_nowait(b"")
                if raw.startswith(b"P4LC"):
                    if not local or not valid_local(raw, hub.p4_panel):
                        continue
                    # A board tap can change the active view or filter without a host write.
                    panel = hub.p4_panel
                    changed_on_board = panel and (
                        (panel["upper"], panel["look"], panel["strength"]) != tuple(raw[4:7])
                        or panel.get("character_index", 0) != (raw[7] >> 1) & 3
                        or panel.get("look_motion", True) != (not raw[7] & 128)
                    )
                    if raw != last_control or changed_on_board:
                        events = await asyncio.to_thread(set_local, port, raw, hub.p4_panel)
                        if hub.p4_panel is not None:
                            panel = hub.p4_panel
                            changed = (panel["upper"], panel["look"], panel["strength"]) != tuple(raw[4:7])
                            hub.p4_panel = {
                                **panel,
                                "upper": bool(raw[4]),
                                "look": raw[5],
                                "strength": raw[6],
                                "asleep": panel["asleep"] and not changed,
                            }
                            if "look_motion" in panel:
                                hub.p4_panel["look_motion"] = not (raw[7] & 0x80)
                                # SET supersedes the animation state in older, queued UI echoes.
                                for event in events:
                                    if event["type"] == "p4panel":
                                        event["look_motion"] = hub.p4_panel["look_motion"]
                            if panel["asleep"] and changed:
                                await hub.send_host(hub.p4_panel)
                        last_control = raw
                        self.times.clear()
                        tiles.reset()
                    else:
                        events = await asyncio.to_thread(_poll, port)
                    await self._dispatch(hub, events)
                    hub.p4_resident = True
                    self.state = f"320×480 · 板端渲染 {hub.p4_local} · " + ("上半身" if raw[4] else "全身")
                    continue
                hub.p4_resident = False
                try:
                    events, (cam, mode, visible, controls, decode, refresh) = await asyncio.to_thread(
                        transmit, port, raw, tiles
                    )
                except FrameTooLarge:
                    self.state = "已跳过超限画面，等待下一帧"
                    continue
                last_control = None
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
                await self._dispatch(hub, events)
        finally:
            hub.p4 = None
            hub.p4_resident = False
            if hub.p4_snapshot:
                await hub.finish_snapshot(hub.p4_snapshot)
            if hub.p4_save:
                request, owner = hub.p4_save
                hub.p4_save = None
                await hub.adjustment_result(owner, request, False)
            hub.p4_preview = None
            hub.p4_local = ""
            hub.p4_panel = hub.p4_action = hub.p4_motion = None
            await hub.demand()

    @staticmethod
    async def _snapshot(port, hub, owner):
        hub.p4_snapshot_after = time.monotonic() + 0.125
        events, jpeg = await asyncio.to_thread(read_snapshot, port, hub.p4_rear)
        await P4Display._dispatch(hub, events)
        await hub.finish_snapshot(owner, jpeg)

    @staticmethod
    async def _dispatch(hub, events):
        for event in events:
            if event["type"] == "p4panel":
                changed = False
                previous = hub.p4_panel or {}
                if any(
                    previous.get(key) != event.get(key)
                    for key in ("characters", "placement", "peace", "preview", "rear_preview")
                ):
                    raise OSError("P4 角色列表或设备能力发生变化，需要重新握手")
                if "characters" in event:
                    active = event["characters"][event["character_index"]]
                    if active != hub.p4_local:
                        hub.p4_local = active
                        hub.p4_motion = None  # Discard poses queued for the preceding character.
                        if hub.p4_action:
                            hub.p4_action = bytes([hub.p4_action[0] & 63])
                        changed = True
                hub.p4_panel = event
                view = "upper" if event["upper"] else "full"
                follows = not hub.host_portrait or hub.host_portrait == hub.p4_local
                if follows and not hub.upper_only and view != hub.view:
                    await hub.change_view({"type": "framing", "view": view})
                elif changed:
                    await hub.demand()
                await hub.send_host(event)
            elif event["type"] == "framing":
                await hub.change_view({**event, "view": "upper" if hub.view == "full" else "full"})
            else:
                await hub.send_host(event)

    async def run(self, hub):
        while True:
            try:
                path = port_name(self.name)
                if sys.platform != "win32" and not Path(path).exists():
                    self.state = "等待 USB 连接"
                    await asyncio.sleep(1)
                    continue
                port = await asyncio.to_thread(open_device, self.name, preserve_power=True)
                try:
                    chip, touch = await asyncio.to_thread(identify, port)
                    if chip != self.chip:
                        self.state = "设备不匹配"
                    else:
                        tiled, local = await asyncio.to_thread(capabilities, port)
                        panel = await asyncio.to_thread(probe_panel, port) if local else None
                        await self.stream(port, hub, touch, tiled=tiled, local=local, panel=panel)
                finally:
                    await asyncio.to_thread(port.close)
            except (OSError, ValueError):
                self.state = "等待重连"
                self.retries += 1
            await asyncio.sleep(1.5)


def pair(path: Path):
    if path != Path(port_name(path.name)):
        raise ValueError("请指定当前系统的完整串口路径")
    with open_device(path.name) as port:
        chip, touch = identify(port)
    HOME.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile("w", dir=HOME, delete=False) as tmp:
        json.dump({"port": path.name, "chip": chip}, tmp)
    os.replace(tmp.name, HOME / PROFILE)
    print("已绑定 P4 实机，触控芯片" + ("在线" if touch else "未响应"))


def _stats(port):
    port.write(b"ACRPSTA\n")
    until = time.monotonic() + 1
    while time.monotonic() < until:
        reply = re.fullmatch(rb"P4 STATS ((?:\d+ ){6}\d+)\n", port.read_until(size=128))
        if reply:
            return time.monotonic(), tuple(map(int, reply[1].split()))
    raise TimeoutError("未收到统计回执，请检查固件版本")


def screen_fps(home=HOME, seconds=3):
    """Sample completed panel transfers without waking the display or sending images."""
    device = P4Display.configured(home)
    if not device:
        raise ValueError("未绑定 P4 实机")
    with open_device(device.name, preserve_power=True) as port:
        if identify(port)[0] != device.chip:
            raise ValueError("P4 设备不匹配")
        start, before = _stats(port)
        time.sleep(seconds)
        end, after = _stats(port)
        if after[0] == before[0]:
            return "P4 没有刷新，若已关屏可先执行 ./start.sh screen on"
        fps = (after[0] - before[0]) / (end - start)
        camera = (after[1] - before[1]) / (end - start)
        rate = f"{camera:.1f} FPS" if before[1] and after[1] >= before[1] else "无连续采样"
        return f"P4 刷屏 {fps:.1f} FPS · 后摄 {rate} · 缓存姿态 {after[2]}/{after[3]}"


def screen_power(action, home=HOME):
    command = {"off": b"ACRPOFF\n", "on": b"ACRPON!\n", "status": b"ACRPGET\n"}[action]
    device = P4Display.configured(home)
    if not device:
        raise ValueError("未绑定 P4 实机")
    with open_device(device.name, preserve_power=True) as port:
        if identify(port)[0] != device.chip:
            raise ValueError("P4 设备不匹配")
        port.write(command)
        until = time.monotonic() + 2
        while time.monotonic() < until:
            reply = re.fullmatch(rb"P4 POWER ([01]) ([01])\n", port.read_until(size=96))
            if reply:
                enabled = reply[1] == b"1"
                if reply[1] != reply[2] or (action != "status" and enabled != (action == "on")):
                    raise OSError("P4 面板与背光未达到目标状态")
                return enabled
        raise TimeoutError("P4 未确认屏幕状态，请检查固件版本")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="绑定或控制已烧录 Acrybit 的 P4 立牌")
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("port", type=Path, nargs="?")
    group.add_argument("--screen", choices=("on", "off", "status", "fps"))
    args = parser.parse_args()
    if args.screen:
        try:
            if args.screen == "fps":
                print(screen_fps())
            else:
                print("P4 面板和背光已开启" if screen_power(args.screen) else "P4 面板和背光已关闭")
        except (OSError, ValueError) as exc:
            parser.exit(1, f"P4 控制失败，{exc}\n")
    else:
        pair(args.port)
