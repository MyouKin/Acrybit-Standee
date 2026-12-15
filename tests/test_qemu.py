"""Exercise QEMU packet and screen checks without fetching the cross compiler."""

import struct

import pytest

from backend.protocol.frames import HEADER, header
from tools.esp32_qemu.run import check_panel, validate
from tools.esp32_qemu.run import test_chart as make_chart


def test_wire_and_virtual_screen_agree(tmp_path):
    data = make_chart()
    assert header(data)[1:4] == (320, 480, 2)
    assert validate(data)[:2] == (320, 480)
    small = HEADER.pack(b"ACRY", 1, 2, 0, 7, 80, 80, 99, 12800) + bytes.fromhex("f800") * 6400
    assert validate(small)[2] == "ACRY 00000007 0000000000000063 READY"
    ppm = tmp_path / "screen.ppm"
    pixels = b"P6\n80 80\n255\n" + bytes.fromhex("ff0000") * 6400
    ppm.write_bytes(pixels)
    check_panel(ppm, small, 80, 80)
    ppm.write_bytes(pixels[:-3] + bytes(3))
    with pytest.raises(ValueError, match=r"79, 79"):
        check_panel(ppm, small, 80, 80)


@pytest.mark.parametrize("w,h", [(79, 80), (81, 80), (322, 480), (320, 481)])
def test_virtual_screen_limits(w, h):
    payload = bytes(w * h * 2)
    with pytest.raises(ValueError):
        validate(struct.pack("!4sBBHIHHQI", b"ACRY", 1, 2, 0, 7, w, h, 99, len(payload)) + payload)
    with pytest.raises(ValueError):
        validate(make_chart()[:-1])
