"""Build a small C99 consumer and check compatibility with the Python v1 header."""

import ctypes as c
import shutil
import subprocess
from pathlib import Path

import pytest

from backend.protocol.frames import HEADER, header


class Frame(c.Structure):
    _fields_ = [
        ("seq", c.c_uint32),
        ("width", c.c_uint16),
        ("height", c.c_uint16),
        ("timestamp_ms", c.c_uint64),
        ("payload_size", c.c_uint32),
        ("format", c.c_uint8),
        ("pixels", c.c_void_p),
    ]


@pytest.fixture(scope="module")
def library(tmp_path_factory):
    compiler = shutil.which("cc")
    if compiler is None:
        pytest.skip("C99 compiler unavailable")
    source = Path(__file__).resolve().parents[1] / "tools/embedded_export/acrybit_wire.c"
    output = tmp_path_factory.mktemp("wire") / "display.so"
    subprocess.run(
        [
            compiler,
            "-std=c99",
            "-Wall",
            "-Wextra",
            "-Werror",
            "-pedantic",
            "-fPIC",
            "-shared",
            str(source),
            "-o",
            str(output),
        ],
        check=True,
    )
    lib = c.CDLL(str(output))
    lib.acrybit_parse_frame.argtypes = [
        c.c_void_p,
        c.c_size_t,
        c.c_uint16,
        c.c_uint16,
        c.c_uint32,
        c.POINTER(Frame),
    ]
    lib.acrybit_rgb565_row.argtypes = [c.POINTER(Frame), c.c_uint16, c.POINTER(c.c_uint16), c.c_size_t]
    return lib


def packet(fmt, pixels, w=3, h=2):
    return HEADER.pack(b"ACRY", 1, fmt, 0, 2**32 - 1, w, h, 1797000000001, len(pixels)) + pixels


COLORS = b"\xf8\x00\x07\xe0\x00\x1f\xff\xff\x00\x00\x12\x34"


def test_unaligned_color_rows(library):
    data = packet(2, COLORS)
    buf = c.create_string_buffer(b"_prefix" + data)
    frame = Frame()
    assert library.acrybit_parse_frame(c.byref(buf, 7), len(data), 3, 2, len(COLORS), c.byref(frame)) == 0
    assert (frame.seq, frame.width, frame.height, frame.format, frame.timestamp_ms) == header(data)
    out = (c.c_uint16 * 3)()
    assert library.acrybit_rgb565_row(c.byref(frame), 0, out, 3) == 0
    assert list(out) == [0xF800, 0x07E0, 0x001F]
    assert library.acrybit_rgb565_row(c.byref(frame), 1, out, 3) == 0
    assert list(out) == [0xFFFF, 0, 0x1234]
    assert library.acrybit_rgb565_row(c.byref(frame), 1, out, 2) != 0
    assert library.acrybit_rgb565_row(c.byref(frame), 2, out, 3) != 0
    for n in range(len(data)):
        assert library.acrybit_parse_frame(data, n, 3, 2, 12, c.byref(frame)) != 0
        assert not frame.pixels
    for limits in [(2, 2, 12), (3, 1, 12), (3, 2, 11)]:
        assert library.acrybit_parse_frame(data, len(data), *limits, c.byref(frame)) != 0


@pytest.mark.parametrize("fmt,pixels", [(1, b"\xff\xd8test"), (2, COLORS), (3, b"\x89PNG\r\n\x1a\npixels")])
def test_c_and_python_decoders_agree(library, fmt, pixels):
    raw = packet(fmt, pixels)
    for offset in range(HEADER.size + 1):
        data = raw[:offset] + bytes([raw[offset] ^ 0xFE]) + raw[offset + 1 :]
        frame = Frame()
        result = library.acrybit_parse_frame(data, len(data), 1280, 1920, 10 * 1024**2, c.byref(frame))
        try:
            expected = header(data)
        except ValueError:
            assert result != 0
        else:
            assert result == 0
            assert (frame.seq, frame.width, frame.height, frame.format, frame.timestamp_ms) == expected
