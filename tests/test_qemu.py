"""P4 esp-emu and C3 QEMU checks. Tests never download compilers or emulator binaries."""

import hashlib
import struct

import pytest

from backend.protocol.frames import HEADER, header
from tools.esp32_qemu import p4, run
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


def test_p4_rom_image_layout_and_checksums():
    image = p4.flash_image(b"\x01\x23\x45")
    assert image[:0x2000] == b"\xff" * 0x2000
    boot = image[0x2000:]
    assert struct.unpack_from("<4BI", boot) == (0xE9, 1, 2, 0x40, 0x4FF40000)
    assert struct.unpack_from("<H", boot, 12) == (18,)
    assert boot[23] == 1
    assert struct.unpack_from("<II", boot, 24) == (0x4FF40000, 4)
    assert boot[32:36] == b"\x01\x23\x45\x00"
    assert len(boot) % 16 == 0 and boot[-33] == 0xEF ^ 0x01 ^ 0x23 ^ 0x45
    assert hashlib.sha256(boot[:-32]).digest() == boot[-32:]
    for invalid in (b"", bytes(336 * 1024 + 1)):
        with pytest.raises(ValueError):
            p4.flash_image(invalid)


READY = "ACRY ffffffff 0123456789abcdef READY"
TRACE = (
    b"ESP-ROM:esp32p4-eco5-20250430\r\nentry 0x4ff40000\r\n"
    b"C3a\nD55\nC2a\nD00000001\nC2b\nD00000001\nC2c\n"
    b"Df80007e0\nD001fffff\n" + READY.encode() + b"\nACRY_END"
)


def test_st7796_trace_is_rgb_msb_first():
    assert p4.decode_trace(TRACE, READY, 2, 2) == b"P6\n2 2\n255\n" + bytes.fromhex(
        "ff0000 00ff00 0000ff ffffff"
    )


@pytest.mark.parametrize(
    ("old", "new"),
    [
        (b"esp32p4", b"esp32c3"),
        (b"entry", b"SHA-256 comparison failed\nentry"),
        (b"D55", b"D66"),
        (b"D00000001", b"D00000002"),
        (b"C2c", b"C2b"),
        (b"Df80007e0", b"Df80007"),
        (b"001fffff", b"001f----"),
        (b"ffffffff", b"fffffffe"),
        (b"0123456789abcdef", b"0123456789abcdee"),
        (b"ACRY_END", b""),
    ],
)
def test_reject_invalid_p4_trace(old, new):
    with pytest.raises(ValueError):
        p4.decode_trace(TRACE.replace(old, new), READY, 2, 2)


def test_missing_offline_tools_do_not_trigger_network(tmp_path, monkeypatch):
    monkeypatch.setattr(run, "WORK", tmp_path)
    monkeypatch.setattr(run.subprocess, "run", lambda *args, **kwargs: pytest.fail("unexpected subprocess"))
    with pytest.raises(ValueError, match="offline"):
        run.toolchain("p4", True)
    assert not list(tmp_path.iterdir())


@pytest.mark.parametrize("target", ["p4", "c3"])
def test_emulated_receiver_when_locally_installed(tmp_path, monkeypatch, target):
    legacy = run.cache_path({**run.C3_RUNTIME, **run.COMPILER})
    runtime = run.cache_path(run.P4_RUNTIME if target == "p4" else run.C3_RUNTIME)
    if not (legacy.is_dir() or run.cache_path(run.COMPILER).is_dir()):
        pytest.skip("未准备交叉编译器")
    if not (runtime.is_dir() or (target == "c3" and legacy.is_dir())):
        pytest.skip(f"未准备 {target} 模拟器")
    # Only link to existing tool directories. Do not touch the user's last screenshot.
    for directory in {legacy, runtime, run.cache_path(run.COMPILER)}:
        if directory.is_dir():
            (tmp_path / directory.name).symlink_to(directory, target_is_directory=True)
    monkeypatch.setattr(run, "WORK", tmp_path)
    output = tmp_path / "screen.ppm"
    run.verify(make_chart(), target, True, output)
    assert output.read_bytes().startswith(b"P6\n320 480\n255\n")
