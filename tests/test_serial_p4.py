"""Transport tests use memory-backed frames and a fake port, never a physical device."""

import asyncio
import io
import json
import subprocess
import zlib
from pathlib import Path
from unittest.mock import AsyncMock, Mock, patch

import numpy as np
import pytest
from PIL import Image

from backend.protocol.frames import HEADER, header
from backend.protocol.hub import DisplayHub
from backend.protocol.serial_p4 import (
    GRID,
    PIXELS,
    PROFILE,
    P4Display,
    identify,
    open_device,
    packet,
    transmit,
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
static uint16_t out[W*H], figure[W*H], camera[CAM_W*CAM_H];
static uint32_t map[W*H];
static uint8_t alpha[W*H], grid[GRID], mask[MASK_CAP];
int main(void) {
    panel_state state = { CAMERA, true, true };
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
    for(int i=0;i<W*H;i++) assert(map[i] == CAM_W*CAM_H-1);
    for(int i=0;i<GRID;i++) grid[i]=(i*31)%256;
    project_grid(map,grid);
    for(int i=0;i<W*H;i++) assert(map[i] < CAM_W*CAM_H);
    memset(mask,0xf0,sizeof mask);
    assert(!unpack_mask(alpha,mask,11) && !unpack_mask(alpha,mask,2));
    assert(unpack_mask(alpha,mask,MASK_CAP));
    assert(alpha[0]==15 && alpha[1]==0);
    camera[map[1]]=0xf800;
    figure[0]=0x1f00;
    compose(out,figure,alpha,camera,map,state);
    assert(out[1]==0x00f8 && out[0]==figure[0]);
    state.visible=false;
    compose(out,figure,alpha,camera,map,state);
    assert(out[1]==0 && out[0]==figure[0]);
    for(int i=0;i<38;i++) { mask[2*i]=0xff; mask[2*i+1]=255; }
    mask[74]=0xf7;
    assert(unpack_mask(alpha,mask,76) && alpha[W*H-1]==15);
    return 0;
}
""",
        text=True,
    )
    subprocess.run([binary], check=True)
