"""Boot an ESP32-P4 RAM image and reconstruct the ST7796 write trace from UART0."""

import binascii
import hashlib
import operator
import struct
import subprocess
from functools import reduce
from pathlib import Path

ENTRY = 0x4FF40000  # Must match the HP SRAM region in p4.ld.
BOOT_OFFSET = 0x2000


def flash_image(code: bytes) -> bytes:
    """One RAM segment at the ROM's boot offset. No partition table or ESP-IDF required."""
    if not 0 < len(code) <= 336 * 1024:
        raise ValueError("P4 测试镜像超出链接脚本的片内 SRAM 范围")
    code += bytes(-len(code) % 4)
    # DIO, 16 MiB flash, 40 MHz. Chip ID 18, rev 3.0+, append SHA-256.
    header = struct.pack("<4BI4BHBHH4xB", 0xE9, 1, 2, 0x40, ENTRY, 0xEE, 0, 0, 0, 18, 0, 300, 65535, 1)
    raw = header + struct.pack("<II", ENTRY, len(code)) + code
    body = raw + bytes((-len(raw) - 1) % 16) + bytes([reduce(operator.xor, code, 0xEF)])
    return b"\xff" * BOOT_OFFSET + body + hashlib.sha256(body).digest()


def decode_trace(console: bytes, expected: str, w: int, h: int) -> bytes:
    """Check one RGB565 window at origin and unpack the transmitted pixels into a P6 image."""
    lines = console.splitlines()
    if not console.startswith(b"ESP-ROM:esp32p4") or b"SHA-256 comparison failed" in console:
        raise ValueError("未确认 ESP32-P4 ROM 启动或镜像校验失败")
    for line in lines:
        if line.startswith(b"FAIL "):
            raise ValueError(f"P4 固件自检失败 {line[:60].decode(errors='replace')}")
    if lines[-2:] != [expected.encode(), b"ACRY_END"]:
        raise ValueError("P4 串口输出不完整或帧序号、时间戳不符")
    # One command and one data record per setup register, then RAMWR and one record per row.
    start = len(lines) - h - 9
    config = [
        b"C3a",
        b"D55",
        b"C2a",
        f"D0000{w - 1:04x}".encode(),
        b"C2b",
        f"D0000{h - 1:04x}".encode(),
        b"C2c",
    ]
    if start < 1 or lines[start : start + 7] != config:
        raise ValueError("ST7796 像素格式、写窗口或行数错误")
    ppm = bytearray(f"P6\n{w} {h}\n255\n".encode())
    for y, line in enumerate(lines[start + 7 : -2]):
        if not line.startswith(b"D") or len(line) != 1 + 4 * w:
            raise ValueError(f"ST7796 第 {y} 行数据无效")
        for (word,) in struct.iter_unpack("!H", binascii.unhexlify(line[1:])):
            r, g, b = word >> 11, (word >> 5) & 63, word & 31
            ppm.extend(((r << 3) | (r >> 2), (g << 2) | (g >> 4), (b << 3) | (b >> 2)))
    return bytes(ppm)


def boot(build: Path, emulator: Path, expected: str, w: int, h: int):
    (build / "flash.bin").write_bytes(flash_image((build / "firmware.bin").read_bytes()))
    # Keep the network restricted. This firmware only touches SRAM and UART0.
    proc = subprocess.run(
        [
            emulator,
            "--chip",
            "esp32p4",
            "--firmware",
            "flash.bin",
            "--psram-size",
            "32M",
            "--net",
            "user,restrict=yes,net=10.0.2.0/24",
            "--console",
            "uart0",
            "--log-color",
            "never",
            "--exit-on",
            "ACRY_END",
            "--timeout",
            "8s",
        ],
        cwd=build,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        timeout=14,
        check=False,
    )
    if proc.returncode:
        raise ValueError(f"esp-emu 运行失败 {proc.stderr[-320:].decode(errors='replace')}")
    (build / "screen.ppm").write_bytes(decode_trace(proc.stdout, expected, w, h))
    print(f"ESP32-P4 · esp-emu · ROM → 裸机程序 → UART0 · {expected}")
    print("主机回放 ST7796 写入记录，未测物理 SPI、实屏和触控")
