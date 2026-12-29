"""Transport tests use memory-backed frames and a fake port, never a physical device."""

import asyncio
import io
import json
import struct
import subprocess
import zlib
from collections import deque
from pathlib import Path
from unittest.mock import AsyncMock, Mock, patch

import numpy as np
import pytest
from PIL import Image

from backend.protocol.frames import HEADER, header
from backend.protocol.hub import DisplayHub
from backend.protocol.serial_p4 import (
    GRID,
    LIMIT,
    PIXELS,
    PROFILE,
    P4Display,
    identify,
    open_device,
    packet,
    panel_event,
    probe_panel,
    read_snapshot,
    screen_power,
    set_adjustment,
    set_local,
    transmit,
    valid_adjustment,
    valid_local,
)


def frame(noise=False):
    alpha = np.zeros(PIXELS, np.uint8)
    alpha[1000:80000] = 255
    if noise:
        alpha[::2] = 150
        alpha[1::2] = 32
    rgba = np.zeros((PIXELS, 4), np.uint8)
    rgba[:, 0] = 255
    rgba[:, 3] = alpha
    return b"P4FG" + (12).to_bytes(4, "big") + b"uv" * (GRID // 2) + rgba.tobytes()


@pytest.mark.parametrize("noise", [False, True])
def test_p4_foreground_and_mask(noise):
    raw = frame(noise)
    seq, data, crc = packet(raw)
    assert seq == 12 and zlib.crc32(data[:-4]) == crc == int.from_bytes(data[-4:], "big")
    end = HEADER.size + HEADER.unpack_from(data)[-1]
    assert header(data[:end])[:4] == (12, 320, 480, 1)
    with Image.open(io.BytesIO(data[HEADER.size : end])) as image:
        assert image.size == (320, 480)
        r, g, b = image.getpixel((160, 240))
        assert r > 235 and g < 10 and b < 10
    assert data[end : end + GRID] == raw[8 : 8 + GRID]
    n = int.from_bytes(data[end + GRID : end + GRID + 4], "big")
    mask = data[end + GRID + 4 : -4]
    assert len(mask) == n
    if noise:
        assert n == PIXELS // 2 and mask == b"\x92" * n
    else:
        runs = np.frombuffer(mask, ">u2")
        values = np.repeat(runs >> 12, (runs & 4095) + 1)
        assert np.array_equal(values, np.frombuffer(raw, np.uint8)[8 + GRID + 3 :: 4] >> 4)
    with pytest.raises(ValueError):
        packet(raw[:-1])


def test_usb_frames_are_local_and_latest_only():
    async def exercise():
        hub = DisplayHub()
        client = Mock()
        client.dropped = 0
        client.hello.mode = "frames"
        hub.clients.add(client)
        ws = AsyncMock()
        hub.p4 = asyncio.Queue(maxsize=1)
        last = frame(True)
        ws.receive.side_effect = [
            {"type": "websocket.receive", "bytes": b} for b in [frame(), last, last[:-1]]
        ] + [{"type": "websocket.disconnect"}]
        await hub.receive_host(ws)
        assert hub.info()["device_count"] == 2
        assert hub.p4.get_nowait() == last
        client.push.assert_not_called()
        assert ws.send_json.await_args.args[0]["p4"]

    asyncio.run(exercise())


def controls(upper=0, look=6, strength=88, speaking=0):
    return b"P4LC" + bytes((upper, look, strength, speaking)) + b"uv" * (GRID // 2)


@pytest.mark.parametrize("name", ["", "myoukin"])
async def test_local_commands_only_go_to_a_matching_usb_session(name):
    hub = DisplayHub()
    hub.p4 = asyncio.Queue(maxsize=1)
    hub.p4_local = name
    client = Mock()
    client.dropped = 0
    client.hello.mode = "frames"
    hub.clients.add(client)
    ws = AsyncMock()
    last = controls(1, 7, 100, 1)
    invalid = [controls(2), controls(look=8), controls(strength=101), controls(speaking=2), last[:-1]]
    ws.receive.side_effect = [
        {"type": "websocket.receive", "bytes": b} for b in [controls(), last, *invalid]
    ] + [{"type": "websocket.disconnect"}]
    await hub.receive_host(ws)
    assert ws.send_json.await_args.args[0]["p4_local"] == name
    assert "p4_local" not in hub.info()
    if name:
        assert hub.p4.get_nowait() == last
    else:
        assert hub.p4.empty()
    client.push.assert_not_called()
    for command in invalid:
        with pytest.raises(ValueError):
            set_local(Mock(), command)


class LocalPort:
    def __init__(self):
        self.received = deque()
        self.writes = []

    @property
    def in_waiting(self):
        return len(self.received)

    def read_until(self, *, size):
        return self.received.popleft()

    def write(self, data):
        self.writes.append(data)
        if data.startswith(b"ACRPSET\n"):
            self.received.append(b"P4 SET\n")
        elif data.startswith((b"ACRT", b"ACRY")):
            seq = int.from_bytes(data[4:8], "big")
            self.received.append(f"P4 OK {seq} {data[-4:].hex()} 317 011 12 13\n".encode())
        return len(data)


async def wait_for(check):
    async with asyncio.timeout(2):
        while not check():
            await asyncio.sleep(0.005)


async def test_control_and_pose_coalescing_preserves_calibration_and_privacy():
    hub = DisplayHub()
    hub.p4 = asyncio.Queue(maxsize=1)
    hub.p4_local = "myoukin"
    client = Mock()
    client.dropped = 0
    client.hello.mode = "frames"
    hub.clients.add(client)
    latest = bytes(range(24))
    sequence = [
        b"P4PS" + bytes(24),
        controls(1),
        b"P4UI\x3c",
        b"P4PS" + latest,
        b"P4UI\x3f",
        b"P4UI\x40",
        b"P4PS" + bytes(25),
        b"P4UI\x05\x00",
    ]
    for supported in (False, True):
        hub.p4_panel = panel_event(b"P4 PANEL 28 0 0 85 0\n") if supported else None
        ws = AsyncMock()
        ws.receive.side_effect = [{"type": "websocket.receive", "bytes": raw} for raw in sequence] + [
            {"type": "websocket.disconnect"}
        ]
        await hub.receive_host(ws)
        assert hub.p4.get_nowait() == controls(1)
        assert hub.p4_motion == (latest if supported else None)
        assert hub.p4_action == (b"\x3c" if supported else None)
    client.push.assert_not_called()
    assert "p4_panel" not in hub.info()


async def test_animated_look_toggle_while_asleep_ignores_stale_echo_and_sends_no_frames():
    port = LocalPort()
    hub = DisplayHub()
    device = P4Display("usb-test", "abcdef012345")
    echo = b"P4 PANEL 28 0 6 88 1 1\n"
    task = asyncio.create_task(device.stream(port, hub, True, local="a", panel=panel_event(echo)))
    try:
        await wait_for(lambda: hub.p4 is not None)
        port.received.append(echo)
        command = controls(speaking=129)
        hub.p4.put_nowait(command)
        await wait_for(lambda: not hub.p4_panel["look_motion"])
        payload = command[4:]
        assert port.writes == [b"ACRPSET\n" + payload + zlib.crc32(payload).to_bytes(4, "big")]
        hub.p4.put_nowait(controls(speaking=1))
        await wait_for(lambda: hub.p4_panel["look_motion"])
        assert hub.p4_panel["asleep"] and device.count == 0
        assert len(port.writes) == 2
    finally:
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task


def test_board_roster_validation_and_speech_bits():
    header = b"P4 PANEL 28 1 2 85 0 1 "
    for suffix in (b"4 a,b,c,d", b"0 a,b,c,d,e", b"1 a", b"0 a,a", b"0 ,a", b"0 a,../b", b"0 a," + b"b" * 64):
        assert panel_event(header + suffix + b"\n") is None
    roster = b",".join(bytes([n]) * 63 for n in b"abcd")
    panel = panel_event(header + b"3 " + roster + b"\n")
    assert panel["characters"] == [c * 63 for c in "abcd"]
    assert panel["character_index"] == 3
    assert [n for n in range(256) if valid_local(controls(speaking=n), panel)] == [
        *range(8),
        *range(128, 136),
    ]
    panel = panel_event(header + b"0 myoukin,m2\n")
    port = LocalPort()
    with pytest.raises(ValueError):
        set_local(port, controls(speaking=4), panel)
    assert not port.writes
    with pytest.raises(OSError, match="角色切换"):
        set_local(port, controls(speaking=2), panel)


@pytest.mark.parametrize("reply", [b"1 myoukin,m2", b"1 myoukin,m3"])
def test_missing_switch_echo_reads_back_cfg_panel_without_replaying_set(reply):
    header = b"P4 PANEL 28 1 0 85 0 1 "
    panel = panel_event(header + b"0 myoukin,m2 CFG1 V1\n")
    answer = header + reply + b" CFG1 V1\n"

    class ReadbackPort(LocalPort):
        def write(self, data):
            if data == b"ACRPUI?\n":
                self.received.append(answer)
            return super().write(data)

    port = ReadbackPort()
    if reply == b"1 myoukin,m2":
        assert set_local(port, controls(speaking=2), panel) == [panel_event(answer)]
    else:
        with pytest.raises(OSError, match="角色切换"):
            set_local(port, controls(speaking=2), panel)
    assert len(port.writes) == 2
    assert port.writes[-1] == b"ACRPUI?\n"


async def test_p4_roster_restores_active_portrait_and_switches_without_frames():
    port = LocalPort()
    hub = DisplayHub()
    hub.host = AsyncMock()
    device = P4Display("usb-test", "abcdef012345")
    panel = panel_event(b"P4 PANEL 28 0 6 88 0 1 1 myoukin,m2,m3\n")
    task = asyncio.create_task(device.stream(port, hub, True, local="myoukin", panel=panel))
    try:
        await wait_for(lambda: hub.p4 is not None)
        assert hub.p4_local == "m2"
        assert hub.host.send_json.await_args.args[0]["p4_local"] == "m2"
        port.received.append(b"P4 PANEL 28 0 6 88 0 0 2 myoukin,m2,m3\n")
        hub.p4.put_nowait(controls(speaking=133))
        await wait_for(lambda: hub.p4_local == "m3")
        assert hub.p4_panel["character_index"] == 2 and hub.p4_panel["look_motion"] is False
        assert any(call.args[0].get("p4_local") == "m3" for call in hub.host.send_json.await_args_list)
        assert len(port.writes) == 1 and port.writes[-1][11] == 133
        assert device.count == 0
    finally:
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task


def adjustment(slot=1, upper=1, save=0, x=-320, y=480, zoom=200, auto=1, exposure=52):
    prefix = struct.pack(">BBBBhhHBB", 1, slot, upper, save, x, y, zoom, auto, exposure)
    return b"P4CF" + prefix + b"uv" * (GRID // 2)


def test_adjustment_requires_capability_and_strict_ranges():
    base = b"P4 PANEL 28 1 6 88 0 1 0 bust,m2"
    panel = panel_event(base + b" CFG1\n")
    assert panel["placement"] and panel["characters"] == ["bust", "m2"]
    assert not panel_event(base + b" CFG2\n")
    assert not panel_event(b"P4 PANEL 28 1 6 88 0 1 CFG1\n")
    assert not valid_adjustment(adjustment(), panel_event(base + b"\n"))
    assert not valid_adjustment(adjustment(), None)
    assert valid_adjustment(adjustment(), panel)
    assert valid_adjustment(adjustment(0, 0, 1, 320, -480, 50, 0, 104), panel)
    for raw in (
        adjustment()[:-1],
        adjustment() + b"\0",
        b"P4CF\x02" + adjustment()[5:],
        adjustment(slot=2),
        adjustment(save=2),
        adjustment(upper=2),
        adjustment(x=-321),
        adjustment(y=481),
        adjustment(zoom=49),
        adjustment(zoom=201),
        adjustment(auto=2),
        adjustment(exposure=51),
        adjustment(exposure=105),
    ):
        assert not valid_adjustment(raw, panel)


def test_config_crc_ack_preserves_input_and_reports_failed_writes():
    panel = panel_event(b"P4 PANEL 28 1 6 88 0 1 0 bust,m2 CFG1\n")
    port = LocalPort()
    raw = adjustment(save=1)
    crc = zlib.crc32(raw[4:])
    port.received.extend([b"P4 CFG deadbeef 1\n", b"P4 TAP 0 479\n", f"P4 CFG {crc:08X} 0\n".encode()])
    events, ok = set_adjustment(port, raw, panel)
    assert port.writes == [b"ACRPCFG\n" + raw[4:] + crc.to_bytes(4, "big")]
    assert not ok and events == [{"type": "p4touch", "x": 0, "y": 1}]
    port.received.append(b"P4 ERR\n")
    assert set_adjustment(port, raw, panel) == ([], False)
    with patch("backend.protocol.serial_p4.time.monotonic", side_effect=[1, 5]), pytest.raises(TimeoutError):
        set_adjustment(port, raw, panel)


async def test_adjustment_queue_protects_save_and_preserves_pending_controls():
    class ConfigPort(LocalPort):
        def write(self, data):
            if data.startswith(b"ACRPCFG\n"):
                self.received.append(f"P4 CFG {data[-4:].hex()} 1\n".encode())
            return super().write(data)

    port = ConfigPort()
    hub = DisplayHub()
    host = hub.host = AsyncMock()
    device = P4Display("usb-test", "abcdef012345")
    panel = panel_event(b"P4 PANEL 28 1 6 88 0 1 0 bust,m2 CFG1\n")
    task = asyncio.create_task(device.stream(port, hub, True, local="bust", panel=panel))
    try:
        await wait_for(lambda: hub.p4 is not None)
        hub.p4.put_nowait(controls(1))
        save, preview = adjustment(save=1), adjustment(x=30)
        await hub.adjust(host, adjustment(x=10))
        await hub.adjust(host, save)
        await hub.adjust(host, adjustment(save=1, y=0))
        assert host.send_json.await_args.args[0]["ok"] is False
        await hub.adjust(host, adjustment(x=20))
        await hub.adjust(host, preview)
        await wait_for(lambda: len(port.writes) == 3)
        assert [packet[:8] for packet in port.writes] == [b"ACRPCFG\n", b"ACRPSET\n", b"ACRPCFG\n"]
        assert port.writes[0][8:-4] == save[4:]
        assert port.writes[2][8:-4] == preview[4:]
        host.send_json.assert_awaited_with({"type": "p4cfg", "crc": zlib.crc32(save[4:]), "ok": True})
        assert hub.p4_preview is hub.p4_save is None
        assert not device.count
    finally:
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task


async def test_config_replies_are_private_and_failed_on_disconnect():
    hub = DisplayHub()
    ws = AsyncMock()
    client = Mock()
    client.hello.mode = "frames"
    hub.clients.add(client)
    raw = adjustment(save=1)
    ws.receive.side_effect = [
        {"type": "websocket.receive", "bytes": b"P4PV"},
        {"type": "websocket.receive", "bytes": raw},
        {"type": "websocket.disconnect"},
    ]
    await hub.receive_host(ws)
    error = {"type": "p4cfg", "crc": zlib.crc32(raw[4:]), "ok": False}
    ws.send_json.assert_awaited_with(error)
    ws.send_bytes.assert_awaited_once_with(b"P4PV")
    client.push.assert_not_called()
    hub.clients.remove(client)
    new = hub.host = AsyncMock()
    await hub.adjustment_result(ws, raw, True)
    new.send_json.assert_not_awaited()
    panel = panel_event(b"P4 PANEL 28 1 6 88 0 1 0 bust,m2 CFG1\n")
    port = LocalPort()
    device = P4Display("usb-test", "abcdef012345")
    task = asyncio.create_task(device.stream(port, hub, True, local="bust", panel=panel))
    await wait_for(lambda: hub.p4 is not None)
    port.received.append(b"P4 BOOT\n")
    await hub.adjust(new, raw)
    with pytest.raises(OSError, match="重启"):
        await asyncio.wait_for(task, 2)
    assert error in [call.args[0] for call in new.send_json.await_args_list]
    assert hub.p4_save is hub.p4_preview is hub.p4 is None


def test_config_save_through_authenticated_host_to_memory_port(client, app):
    jpeg = b"\xff\xd8" + b"\x00\n" * 4500 + b"\xff\xd9"

    class ConfigPort(LocalPort):
        def write(self, data):
            if data in (b"ACRPPVW\n", b"ACRPBKG\n"):
                self.image = io.BytesIO(jpeg)
                self.received.append(f"P4 PVW {len(jpeg)} {zlib.crc32(jpeg):08x}\n".encode())
            else:
                self.received.append(f"P4 CFG {data[-4:].hex()} 1\n".encode())
            return super().write(data)

        def read(self, size):
            return self.image.read(min(size, 919))

    port = ConfigPort()
    panel = panel_event(b"P4 PANEL 28 1 6 88 0 1 0 bust,m2 CFG1 PV2\n")
    hub = app.state.gateway.hub
    device = P4Display("usb-test", "abcdef012345")

    async def run():
        await device.stream(port, hub, True, local="bust", panel=panel)

    task = client.portal.start_task_soon(run)
    try:
        client.portal.call(wait_for, lambda: hub.p4_panel is not None)
        with client.websocket_connect("/api/host", headers={"cookie": "acrybit_session=test-session"}) as ws:
            assert ws.receive_json()["p4_panel"]["placement"] is True
            raw = adjustment(save=1)
            ws.send_bytes(raw)
            assert ws.receive_json() == {"type": "p4cfg", "crc": zlib.crc32(raw[4:]), "ok": True}
            assert len(port.writes) == 1
            assert port.writes[0][8:-4] == raw[4:]
            ws.send_bytes(adjustment(save=1, upper=2))
            assert ws.receive_json()["ok"] is False
            assert len(port.writes) == 1
            ws.send_bytes(b"P4PV")
            assert ws.receive_bytes() == b"P4PV" + jpeg
            ws.send_bytes(b"P4PV")
            assert ws.receive_bytes() == b"P4PV"
            assert port.writes[1:] == [b"ACRPPVW\n"]
            hub.p4_snapshot_after = 0
            ws.send_bytes(b"P4BG")
            assert ws.receive_bytes() == b"P4PV" + jpeg
            assert port.writes[-1] == b"ACRPBKG\n"
    finally:
        task.cancel()


def test_panel_preview_bounds_and_crc():
    port = LocalPort()
    port.received.extend([b"P4 PANEL 28 1 6 88 0 1 0 myoukin,m2 CFG1 V2 1 PV1\n", b"P4 PVW 0 00000000\n"])
    events, data = read_snapshot(port)
    assert events[0]["peace_active"] and events[0]["preview"] and not data
    port.received.append(b"P4 PVW 4 00000000\n")
    port.read = io.BytesIO(b"\xff\xd8\xff\xd9").read
    assert read_snapshot(port) == ([], b"")
    for size in [LIMIT + 1, 80]:
        port.received.append(f"P4 PVW {size} 00000000\n".encode())
        with pytest.raises(OSError):
            read_snapshot(port)


@pytest.mark.parametrize("slot", [0, 1])
async def test_peace_requires_v2_and_active_myoukin_and_merges_latest_target(slot):
    header = b"P4 PANEL 28 1 6 88 0 1 "
    base = header + f"{slot} myoukin,m2".encode()
    assert not panel_event(base + b" CFG1 V1\n").get("peace")
    assert not panel_event(base + b" CFG1 V2\n")
    assert not panel_event(header + b"0 mao-demo,myoukin CFG1 V2 1\n").get("peace")
    panel = panel_event(base + b" CFG1 V2 1\n")
    assert panel["placement"] and panel["peace"] and panel["peace_active"] == (slot == 0)
    hub = DisplayHub()
    hub.p4_panel = panel
    hub.p4_local = panel["characters"][slot]
    hub.p4 = asyncio.Queue(maxsize=1)
    ws = AsyncMock()
    ws.receive.side_effect = [
        {"type": "websocket.receive", "bytes": raw}
        for raw in (b"P4UI\xfc", b"P4UI\x5c", b"P4UI\x9c", b"P4UI\xff", b"P4UI\x1e")
    ] + [{"type": "websocket.disconnect"}]
    await hub.receive_host(ws)
    assert hub.p4_action == (b"\x7e" if slot == 0 else b"\x1e")
    if slot == 0:
        await P4Display._dispatch(hub, [panel_event(header + b"1 myoukin,m2 CFG1 V2 0\n")])
        assert hub.p4_action == b"\x3e"


def test_peace_from_host_or_physical_button_has_no_feedback_loop(client, app):
    line = b"P4 PANEL 28 1 6 88 0 1 0 myoukin,m2 CFG1 V2 0\n"
    on = line[:-2] + b"1\n"
    port = LocalPort()
    hub = app.state.gateway.hub
    device = P4Display("usb-test", "abcdef012345")

    async def run():
        await device.stream(port, hub, True, local="myoukin", panel=panel_event(line))

    task = client.portal.start_task_soon(run)
    try:
        client.portal.call(wait_for, lambda: hub.p4_panel is not None)
        with client.websocket_connect("/api/host", headers={"cookie": "acrybit_session=test-session"}) as ws:
            assert ws.receive_json()["p4_panel"]["peace"] is True
            ws.send_bytes(b"P4UI\xfc")
            client.portal.call(wait_for, lambda: len(port.writes) == 1)
            assert port.writes == [b"ACRPUI!\n\xfc" + zlib.crc32(b"\xfc").to_bytes(4, "big")]
            port.received.extend([on, on, line])
            assert [ws.receive_json()["peace_active"] for _ in range(3)] == [True, True, False]
            assert len(port.writes) == 1 and hub.p4_action is None
    finally:
        task.cancel()


async def test_board_panel_echo_pose_crc_and_idle_sleep():
    port = LocalPort()
    port.received.extend([b"P4 PANEL 31 0 2 50 0\n", b"P4 PANEL 28 0 0 85 1\n"])
    panel = probe_panel(port)
    assert panel["asleep"] and panel["flags"] == 28
    assert not port.received
    assert not panel_event(b"P4 PANEL 28 1 7 101 0\n")
    assert not panel_event(b"P4 PANEL 12 1 8 100 1\n")
    port.writes.clear()
    hub = DisplayHub()
    hub.host = AsyncMock()
    device = P4Display("usb-test", "abcdef012345")
    task = asyncio.create_task(device.stream(port, hub, True, local="myoukin", panel=panel))
    try:
        await wait_for(lambda: hub.p4 is not None)
        hub.p4.put_nowait(controls(1, 3))
        await wait_for(lambda: not hub.p4_panel["asleep"])
        assert hub.p4_panel["upper"] and hub.p4_panel["look"] == 3
        port.received.append(b"P4 PANEL 12 0 6 50 0\n")
        hub.p4_motion = pose = bytes(range(24))
        hub.p4_action = flags = b"\x2c"
        hub.p4.put_nowait(b"")
        await wait_for(lambda: device.motion_count == 1)
        assert device.count == 0 and hub.p4_panel["flags"] == 12
        assert hub.p4_panel["look"] == 6 and not hub.p4_panel["upper"]
        for wire, prefix, payload in zip(
            port.writes[1:], (b"ACRPUI!\n", b"ACRPPOS\n"), (flags, pose), strict=True
        ):
            assert wire == prefix + payload + zlib.crc32(payload).to_bytes(4, "big")
        port.received.append(b"P4 PANEL 28 0 6 50 1\n")
        await wait_for(lambda: hub.p4_panel["asleep"])
        assert len(port.writes) == 3
        hub.p4.put_nowait(controls(1, 3))
        await wait_for(lambda: not hub.p4_panel["asleep"])
        assert port.writes[-1] == port.writes[0]
    finally:
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
    assert hub.p4_panel is hub.p4_motion is hub.p4_action is None


async def test_local_idle_receives_touch_and_view_and_resets_after_reconnect():
    port = LocalPort()
    hub = DisplayHub()
    hub.host = AsyncMock()
    device = P4Display("usb-test", "abcdef012345")
    for session in range(2):
        task = asyncio.create_task(device.stream(port, hub, True, local="myoukin"))
        try:
            await wait_for(lambda: hub.p4 is not None)
            assert hub.p4_local == "myoukin"
            payload = controls()[4:]
            previous = len(port.writes)
            hub.p4.put_nowait(controls())
            await wait_for(lambda previous=previous: len(port.writes) > previous)
            assert port.writes[-1] == b"ACRPSET\n" + payload + zlib.crc32(payload).to_bytes(4, "big")
            hub.p4.put_nowait(controls())
            await wait_for(hub.p4.empty)
            if session == 0:
                port.received.extend([b"P4 TAP 319 0\n", b"P4 VIEW\n"])
                await wait_for(lambda: hub.view == "upper")
                hub.host.send_json.assert_any_await({"type": "p4touch", "x": 1, "y": 0})
                assert len(port.writes) == previous + 1
                hub.p4.put_nowait(controls(1, speaking=1))
                await wait_for(lambda previous=previous: len(port.writes) == previous + 2)
                hub.p4.put_nowait(frame())
                await wait_for(lambda: device.count == 1)
                assert port.writes[-1][:4] == b"ACRT"
                hub.p4.put_nowait(controls(1, speaking=1))
                await wait_for(lambda previous=previous: len(port.writes) == previous + 4)
                assert port.writes[-1][:8] == b"ACRPSET\n"
                hub.p4.put_nowait(frame())
                await wait_for(lambda: device.count == 2)
                assert port.writes[-1][484:559] == b"\xff" * 75
        finally:
            task.cancel()
            with pytest.raises(asyncio.CancelledError):
                await task
        assert hub.p4 is None and hub.p4_local == ""
        assert hub.host.send_json.await_args.args[0]["p4_local"] == ""


@patch("backend.protocol.serial_p4.time.time", return_value=123.0)
def test_p4_ack_requires_crc_and_sequence(_time):
    raw = frame()
    crc = packet(raw)[2]
    port = Mock()
    port.write.side_effect = len
    port.read_until.side_effect = [
        b"P4 ERR\n",
        f"P4 OK 11 {crc:08x} 317 011 12 13\n".encode(),
        b"P4 OK 12 00000000 317 011 1 2\n",
        b"P4 TAP 320 0\n",
        b"P4 TAP 319 479\n",
        b"P4 VIEW\n",
        f"P4 OK 12 {crc:08x} 317 011 2400 36200\n".encode(),
    ]
    assert transmit(port, raw) == (
        [{"type": "p4touch", "x": 1, "y": 1}, {"type": "framing"}],
        (317, 0, 1, 1, 2400, 36200),
    )
    assert port.write.call_count == 2
    port.read_until.side_effect = [b"P4 ERR\n"] * 2
    with pytest.raises(OSError):
        transmit(port, raw)


def test_usb_binding_is_opt_in(tmp_path):
    assert P4Display.configured(tmp_path) is None
    with pytest.raises(ValueError):
        open_device("usb-name/../../other")
    port = Mock()
    port.read_until.side_effect = [b"boot\n", b"P4 READY 2 abcdef012345 320 480 1\n"]
    chip, touch = identify(port)
    assert touch and chip == "abcdef012345"
    path = tmp_path / PROFILE
    path.write_text(json.dumps({"port": "usb-test", "chip": chip}))
    assert P4Display.configured(tmp_path).chip == chip
    path.write_text("broken")
    assert P4Display.configured(tmp_path) is None


@patch("backend.protocol.serial_p4.open_device")
def test_panel_power_requires_bound_chip_and_backlight_confirmation(connect, tmp_path):
    chip = "abcdef012345"
    (tmp_path / PROFILE).write_text(json.dumps({"port": "usb-test", "chip": chip}))
    port = connect.return_value.__enter__.return_value
    hello = b"P4 READY 2 abcdef012345 320 480 1\n"
    port.read_until.side_effect = [hello, b"P4 POWER 0 0\n", hello, b"P4 POWER 0 1\n"]
    assert screen_power("off", tmp_path) is False
    connect.assert_called_once_with("usb-test", preserve_power=True)
    port.write.assert_called_once_with(b"ACRPOFF\n")
    with pytest.raises(OSError):
        screen_power("status", tmp_path)
    port.write.reset_mock()
    port.read_until.side_effect = [hello.replace(b"abcdef", b"ffffff")]
    with pytest.raises(ValueError):
        screen_power("on", tmp_path)
    port.write.assert_not_called()


def test_real_panel_logic_with_synthetic_touches(tmp_path):
    src = Path(__file__).resolve().parents[1] / "firmware/waveshare_p4/main"
    binary = tmp_path / "panel"
    subprocess.run(
        [
            "cc",
            "-std=c11",
            "-Wall",
            "-Wextra",
            "-Werror",
            "-I",
            src,
            src / "panel.c",
            "-x",
            "c",
            "-",
            "-o",
            binary,
        ],
        check=True,
        input=r"""
#include <assert.h>
#include <string.h>
#include "panel.h"
static uint16_t out[W*H], camera[BG_W*BG_H], figure565[W*H], sky565[W*H], dusk565[W*H];
static uint8_t figure[W*H*3], alpha[W*H], grid[GRID], mask[MASK_CAP];
static uint32_t map[W*H];
int main(void) {
    panel_state state = { .mode = CAMERA, .visible = true, .controls = true };
    assert(panel_tap(&state,286,34,true) && state.mode == SKY);
    assert(panel_tap(&state,286,91,true) && !state.visible);
    assert(panel_tap(&state,286,91,false) && state.visible && state.mode == SKY);
    assert(panel_tap(&state,286,34,true) && state.mode == DUSK);
    assert(panel_tap(&state,286,34,false) && state.mode == CAMERA);
    assert(!panel_tap(&state,160,110,true) && state.controls);
    assert(panel_tap(&state,9,234,false) && !state.controls);
    assert(panel_tap(&state,286,34,true) && state.controls && state.mode == CAMERA);
    assert(panel_tap(&state,12,64,false) && !state.controls);
    memset(grid,255,sizeof grid);
    project_grid(map,grid);
    for(int i=0;i<W*H;i++) assert(map[i] == BG_W*BG_H-1);
    for(int i=0;i<GRID;i++) grid[i]=(i*31)%256;
    project_grid(map,grid);
    for(int i=0;i<W*H;i++) assert(map[i] < BG_W*BG_H);
    memset(mask,0xf0,sizeof mask);
    assert(!unpack_mask(alpha,mask,11) && !unpack_mask(alpha,mask,2));
    assert(unpack_mask(alpha,mask,MASK_CAP));
    assert(alpha[0]==15 && alpha[1]==0);
    build_background(sky565,SKY);
    build_background(dusk565,DUSK);
    for(int i=0;i<W*H;i++) { figure[3*i]=0; figure[3*i+1]=255; figure[3*i+2]=0; }
    for(int i=0;i<BG_W*BG_H;i++) camera[i]=0xf800;
    dither_figure(figure565,figure,alpha);
    compose(out,figure,figure565,alpha,camera,map,state.mode==DUSK?dusk565:sky565,state);
    assert(out[0]==0xe007 && out[1]==0x00f8);
    state.visible=false;
    compose(out,figure,figure565,alpha,camera,map,state.mode==DUSK?dusk565:sky565,state);
    assert(out[1]==0 && out[0]==0xe007);
    for(int i=0;i<W*H;i++) { figure[3*i]=128; figure[3*i+1]=0; figure[3*i+2]=0; alpha[i]=15; }
    state.controls=false;
    dither_figure(figure565,figure,alpha);
    compose(out,figure,figure565,alpha,camera,map,state.mode==DUSK?dusk565:sky565,state);
    int low=0, high=0;
    for(int i=0;i<W*H;i++) {
        unsigned r=(__builtin_bswap16(out[i])>>11)&31;
        assert(r==15 || r==16);
        if(r==15) low++; else high++;
    }
    assert(low>0 && high>0);
    for(int i=0;i<38;i++) { mask[2*i]=0xff; mask[2*i+1]=255; }
    mask[74]=0xf7;
    assert(unpack_mask(alpha,mask,76) && alpha[W*H-1]==15);
    return 0;
}
""",
        text=True,
    )
    subprocess.run([binary], check=True)
