"""Exercise the host ACRT encoder with in-memory images only."""

import io
import struct
import zlib

import numpy as np
import pytest
from PIL import Image, JpegImagePlugin

from backend.protocol import serial_p4
from backend.protocol.p4_tiles import Tiles


def frame(pixels, seq=1, grid=bytes(468)):
    return b"P4FG" + seq.to_bytes(4, "big") + grid + pixels.tobytes()


def decode(result):
    seq, data, crc = result
    assert crc == zlib.crc32(data[:-4]) == int.from_bytes(data[-4:], "big")
    magic, seq2, n, m = struct.unpack_from(">4sIII", data)
    assert magic == b"ACRT" and seq2 == seq and data[559] == 0
    assert len(data) == 560 + n + m + 4 and n <= 96 * 1024
    positions = np.flatnonzero(np.unpackbits(np.frombuffer(data[484:559], np.uint8), bitorder="little"))
    count = len(positions)
    if not count:
        assert n == m == 0
        return [], None, None
    with Image.open(io.BytesIO(data[560 : 560 + n])) as image:
        assert image.size == (320, 16 * ((count + 19) // 20))
        assert JpegImagePlugin.get_sampling(image) == 1
        rgb = np.asarray(image).reshape(-1, 16, 20, 16, 3).swapaxes(1, 2).reshape(-1, 16, 16, 3)
    mask = data[560 + n : -4]
    assert 0 < m <= count * 128
    if m == count * 128:
        pairs = np.frombuffer(mask, np.uint8)
        alpha = np.column_stack((pairs >> 4, pairs & 15))
    else:
        runs = np.frombuffer(mask, ">u2")
        alpha = np.repeat(runs >> 12, (runs & 4095) + 1)
    return positions.tolist(), rgb, alpha.reshape(count, 16, 16)


def test_first_frame_noop_grid_and_sparse_order():
    t = Tiles()
    px = np.zeros((480, 320, 4), np.uint8)
    pos, _, mask = decode(t.encode(frame(px)))
    assert pos == list(range(600)) and not mask.any()
    px[..., :3] = 210  # Fully hidden RGB should not consume a tile.
    grid = b"uv" * 234
    result = t.encode(frame(px, 0xFFFFFFFF, grid))
    assert result[0] == 0xFFFFFFFF and result[1][16:484] == grid
    assert decode(result)[0] == []
    px[:16, 112:128] = [180, 15, 55, 9]
    px[16:32, 64:80] = [21, 211, 115, 120]
    px[-16:, -16:] = [40, 110, 227, 255]
    result = t.encode(frame(px, 0))
    assert result[1][484] == 128 and result[1][487] == 1 and result[1][558] == 128
    pos, rgb, mask = decode(result)
    assert pos == [7, 24, 599]
    assert np.array_equal(mask[:, 8, 8], [1, 7, 15])
    assert np.allclose(rgb[:3, 8, 8], [[180, 15, 55], [21, 211, 115], [40, 110, 227]], atol=5)
    assert rgb[3:, 8, 8].max() < 4
    assert decode(t.encode(frame(px)))[0] == []
    px[:] = 0
    pos, _, mask = decode(t.encode(frame(px)))
    assert pos == [7, 24, 599] and not mask.any()


def test_invalid_or_oversized_packets_do_not_advance_reference(monkeypatch):
    t = Tiles()
    px = np.zeros((480, 320, 4), np.uint8)
    with pytest.raises(ValueError):
        t.encode(frame(px)[:-1])
    with pytest.raises(ValueError):
        t.encode(b"XXXX" + frame(px)[4:])
    t.encode(frame(px))
    px[:16, :16] = 255
    with monkeypatch.context() as m:
        m.setattr(serial_p4, "LIMIT", 10)
        with pytest.raises(serial_p4.FrameTooLarge):
            t.encode(frame(px))
    assert decode(t.encode(frame(px)))[0] == [0]
    px[:] = np.random.default_rng(5).integers(0, 256, px.shape, np.uint8)
    px[..., 3] = 255
    assert decode(t.encode(frame(px)))[0] == list(range(600))
