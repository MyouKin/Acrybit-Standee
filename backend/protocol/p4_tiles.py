"""ACRT foreground deltas for a single ordered P4 connection."""

import io
import struct
import zlib

import cv2
import numpy as np
from PIL import Image

WIDTH, HEIGHT, SIDE = 320, 480, 16
COLS, ROWS = WIDTH // SIDE, HEIGHT // SIDE
GRID = 9 * 13 * 4
OFFSET = 8 + GRID
HEADER = struct.Struct(">4sIII468s75sx")
TARGET = 17 * 1024
ALPHA = (((np.arange(256, dtype=np.uint16) + 8) // 17) * 17).astype(np.uint8)


def _tiles(image):
    h, w = image.shape[:2]
    return image.reshape(h // SIDE, SIDE, w // SIDE, SIDE, *image.shape[2:]).swapaxes(1, 2)


def _atlas(rgba, where):
    from backend.protocol.serial_p4 import BLEED, bleed_rgb

    count = where[0].size
    if count == ROWS * COLS:
        return bleed_rgb(rgba)
    # Keep a border for the colour extension kernel. Never blur across atlas seams.
    y, x = where
    border = (BLEED // 2 + SIDE - 1) // SIDE
    top = max(0, y[0] - border)
    left = max(0, x.min() - border)
    region = rgba[top * SIDE : (y[-1] + 1 + border) * SIDE, left * SIDE : (x.max() + 1 + border) * SIDE]
    rows = (count + COLS - 1) // COLS
    blocks = np.zeros((rows * COLS, SIDE, SIDE, 3), dtype=np.uint8)
    blocks[:count] = _tiles(bleed_rgb(region))[y - top, x - left]
    return blocks.reshape(rows, COLS, SIDE, SIDE, 3).swapaxes(1, 2).reshape(-1, WIDTH, 3)


def _jpeg(atlas, allowance):
    from backend.protocol.serial_p4 import LIMIT, FrameTooLarge

    image = Image.fromarray(atlas)
    quality = 80
    for attempt in range(3):
        stream = io.BytesIO()
        image.save(stream, "JPEG", quality=quality, subsampling=1, optimize=True)
        data = stream.getvalue()
        if not attempt:
            original_size = len(data)
            budget = LIMIT if allowance is None else min(LIMIT, allowance)
            if original_size <= budget:
                return data, original_size
            quality = max(55, 80 * budget // original_size)
        elif len(data) <= LIMIT:
            return data, original_size
        else:
            quality = 48
    raise FrameTooLarge("P4 JPEG atlas exceeds decoder capacity")


class Tiles:
    """Create one encoder per session. On a failed transfer, discard the encoder."""

    def __init__(self):
        self.reset()

    def reset(self):
        """Invalidate a rejected delta and force a complete foreground next."""
        self._sent = None
        self._age = np.zeros((ROWS, COLS), dtype=np.uint16)
        self._capacity = 92

    def _select(self, current):
        if self._sent is None:
            return np.ones((ROWS, COLS), bool)

        delta = cv2.absdiff(current, self._sent)
        if not cv2.norm(delta, cv2.NORM_INF):
            return np.zeros((ROWS, COLS), bool)
        mean = cv2.resize(delta, (COLS, ROWS), interpolation=cv2.INTER_AREA).max(axis=2)
        lines = cv2.reduce(delta.reshape(-1, SIDE * 4), 1, cv2.REDUCE_MAX)
        peak = lines.reshape(ROWS, SIDE, COLS).max(axis=1)
        # A scene cut should update together even when it costs more than one frame.
        if mean.sum() >= 18 * COLS * ROWS:
            return np.ones((ROWS, COLS), bool)
        # Catch a single changed highlight as well as broad, gradual shading.
        dirty = (mean >= 2) | (peak >= 16)
        self._age[~dirty] = 0
        if np.count_nonzero(dirty) <= self._capacity:
            return dirty
        # Defer the least visible changes, with ageing to bound stale patches.
        score = mean.astype(np.uint16) * 12 + peak + self._age * 48
        score[~dirty] = 0
        order = np.argpartition(score.ravel(), -self._capacity)
        selected = np.zeros_like(dirty)
        selected.flat[order[-self._capacity :]] = True
        return selected

    def encode(self, frame: bytes) -> tuple[int, bytes, int]:
        from backend.protocol.serial_p4 import pack_mask

        if len(frame) != OFFSET + WIDTH * HEIGHT * 4 or frame[:4] != b"P4FG":
            raise ValueError("Invalid P4 foreground")
        seq = int.from_bytes(frame[4:8], "big")
        rgba = np.frombuffer(frame, np.uint8, offset=OFFSET).reshape(HEIGHT, WIDTH, 4)
        # Compare visible source pixels, never JPEG output or skipped input frames.
        current = rgba.copy()
        cv2.insertChannel(cv2.LUT(rgba[..., 3], ALPHA), current, 3)
        cv2.cvtColor(current, cv2.COLOR_RGBA2mRGBA, dst=current)
        selected = self._select(current)
        where = np.nonzero(selected)
        count = where[0].size
        jpeg = mask = b""
        if count:
            mask = pack_mask(_tiles(rgba[..., 3])[where])
            atlas = _atlas(rgba, where)
            allowance = TARGET - HEADER.size - 4 - len(mask)
            jpeg, original_size = _jpeg(atlas, allowance if count != ROWS * COLS else None)

        flags = np.packbits(selected, bitorder="little").tobytes()
        wire = HEADER.pack(b"ACRT", seq, len(jpeg), len(mask), frame[8:OFFSET], flags) + jpeg + mask
        crc = zlib.crc32(wire)
        if count == ROWS * COLS:
            self._sent = current
            self._age.fill(0)
        elif count:
            _tiles(self._sent)[where] = _tiles(current)[where]
            self._age = np.minimum(self._age + 1, 100)
            self._age[selected] = 0
            if count >= self._capacity // 2:
                estimate = count * (TARGET - HEADER.size - 4) // (original_size + len(mask))
                self._capacity = min(160, max(36, (self._capacity + estimate) // 2))
        return seq, wire + crc.to_bytes(4, "big"), crc
