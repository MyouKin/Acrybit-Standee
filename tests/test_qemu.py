"""P4 esp-emu checks. Tests never download compilers or emulator binaries."""

import hashlib
import struct

import pytest

from tools.esp32_qemu import p4, run
from tools.esp32_qemu.run import test_chart as make_chart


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


def test_missing_offline_tools_do_not_trigger_network(tmp_path, monkeypatch):
    monkeypatch.setattr(run, "WORK", tmp_path)
    monkeypatch.setattr(run.subprocess, "run", lambda *args, **kwargs: pytest.fail("unexpected subprocess"))
    with pytest.raises(ValueError, match="offline"):
        run.toolchain("p4", True)
    assert not list(tmp_path.iterdir())


def test_emulated_receiver_when_locally_installed(tmp_path, monkeypatch):
    legacy = run.cache_path({**run.C3_RUNTIME, **run.COMPILER})
    runtime = run.cache_path(run.P4_RUNTIME)
    if not (legacy.is_dir() or run.cache_path(run.COMPILER).is_dir()):
        pytest.skip("未准备交叉编译器")
    if not runtime.is_dir():
        pytest.skip("未准备 P4 模拟器")
    # Only link to existing tool directories. Do not touch the user's last screenshot.
    for directory in {legacy, runtime, run.cache_path(run.COMPILER)}:
        if directory.is_dir():
            (tmp_path / directory.name).symlink_to(directory, target_is_directory=True)
    monkeypatch.setattr(run, "WORK", tmp_path)
    output = tmp_path / "screen.ppm"
    run.verify(make_chart(), "p4", True, output)
    assert output.read_bytes().startswith(b"P6\n320 480\n255\n")
