"""Acrybit display wire v1. A fixed 28-byte network-order header precedes the pixels."""

import struct
from typing import Literal

from pydantic import Field

from backend.config import Schema

HEADER = struct.Struct("!4sBBHIHHQI")
MAGIC = b"ACRY"
VERSION = 1
FORMATS = {"jpeg": 1, "rgb565": 2, "png": 3}


class Display(Schema):
    width: int = Field(default=320, ge=80, le=1280)
    height: int = Field(default=480, ge=80, le=1920)
    fps: int = Field(default=30, ge=1, le=60)
    format: Literal["jpeg", "rgb565", "png"] = "jpeg"
    quality: float = Field(default=0.84, ge=0.35, le=1)


def header(frame: bytes):
    if len(frame) < HEADER.size:
        raise ValueError("帧头过短")
    magic, version, fmt, flags, seq, width, height, timestamp, length = HEADER.unpack_from(frame)
    if (
        magic != MAGIC
        or version != VERSION
        or flags
        or fmt not in FORMATS.values()
        or not (1 <= width <= 1280 and 1 <= height <= 1920)
        or length != len(frame) - HEADER.size
        or not 0 < length <= 10 * 1024**2
    ):
        raise ValueError("无效的 Acrybit 帧")
    if fmt == FORMATS["rgb565"] and length != width * height * 2:
        raise ValueError("RGB565 字节数不匹配")
    if fmt == FORMATS["jpeg"] and frame[HEADER.size : HEADER.size + 2] != b"\xff\xd8":
        raise ValueError("JPEG 标记无效")
    if fmt == FORMATS["png"] and frame[HEADER.size : HEADER.size + 8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError("PNG 标记无效")
    return seq, width, height, fmt, timestamp
