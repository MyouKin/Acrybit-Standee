"""Check the C receiver on ESP32-P4 (esp-emu) or ESP32-C3 (Espressif QEMU)."""

import argparse
import hashlib
import os
import platform
import struct
import subprocess
import tempfile
import time
from pathlib import Path

if __package__:
    from . import p4
else:
    import p4

HERE = Path(__file__).resolve().parent
WIRE = HERE.parent / "embedded_export"
WORK = HERE.parents[1] / ".local" / "esp32_qemu"
HEADER = struct.Struct("!4sBBHIHHQI")
WIDTH, HEIGHT = 320, 480

# Espressif tools.json and Ubuntu 24.04 amd64 package manifests.
ESP_EMU = "espressif/esp-emulator/releases/download/v1.2.0/esp-emu-1.2.0-x86_64-unknown-linux-gnu.tar.gz"
P4_RUNTIME = {ESP_EMU: "560236344fd69dc8d74bc862c79aea01f7a69ac626ae3f54b1b0946bbce078c1"}
QEMU = (
    "espressif/qemu/releases/download/esp-develop-9.2.2-20260417/"
    "qemu-riscv32-softmmu-esp_develop_9.2.2_20260417-x86_64-linux-gnu.tar.xz"
)
SLIRP = {
    "main/libs/libslirp/libslirp0_4.7.0-1ubuntu3.1_amd64.deb": "4efa2d1c509de4d10fe965e86a3d864bf542996caf476d9111fd882c73857164",
}
COMPILER = {
    "universe/b/binutils-riscv64-unknown-elf/binutils-riscv64-unknown-elf_2.42-1ubuntu1+6_amd64.deb": "d42d42efdaa0563155d0e1263675852255b20864cc525db9265247a5dec2ce30",
    "universe/g/gcc-riscv64-unknown-elf/gcc-riscv64-unknown-elf_13.2.0-11ubuntu1+12_amd64.deb": "47d4670801c391c65513e2002a19280c6bbdba158f5a467ac5100bff813de0e3",
}
C3_RUNTIME = {
    QEMU: "547f03e04701a92cbb699f7f7d015adc1f5b5ef93cbb94c0dd9b7107e2d84e77",
    **SLIRP,
}


def download(path: str, digest: str, offline: bool) -> Path:
    archive = WORK / Path(path).name

    def valid(file):
        with file.open("rb") as stream:
            return hashlib.file_digest(stream, "sha256").hexdigest() == digest

    if archive.is_file() and valid(archive):
        return archive
    if offline:
        raise ValueError(f"{archive.name} 缺失或校验失败，请去掉 --offline 后重试")
    mirrors = (
        ["dl.espressif.cn/github_assets", "dl.espressif.com/github_assets", "github.com"]
        if path in (QEMU, ESP_EMU)
        else ["repo.huaweicloud.com/ubuntu/pool", "archive.ubuntu.com/ubuntu/pool"]
    )
    # Ignore user curl configuration. Extract only verified, pinned archives.
    for mirror in mirrors:
        print(f"下载 {archive.name}  ·  {mirror}", flush=True)
        with tempfile.TemporaryDirectory(dir=WORK) as staging:
            tmp = Path(staging) / "download"
            result = subprocess.run(
                [
                    "curl",
                    "-q",
                    "-fsSL",
                    "--proto",
                    "=https",
                    "--connect-timeout",
                    "8",
                    "--max-time",
                    "180",
                    "-o",
                    tmp,
                    f"https://{mirror}/{path}",
                ],
                check=False,
            )
            if result.returncode == 0 and valid(tmp):
                tmp.replace(archive)
                return archive
    raise ValueError(f"{archive.name} 下载或 SHA-256 校验失败")


def cache_path(archives: dict[str, str]) -> Path:
    version = hashlib.sha256("".join(archives.values()).encode()).hexdigest()[:12]
    return WORK / ("toolchain-" + version)


def install(archives: dict[str, str], offline: bool) -> Path:
    folder = cache_path(archives)
    if folder.is_dir():
        return folder
    if platform.system() != "Linux" or platform.machine() != "x86_64":
        raise ValueError("自动准备工具仅支持 x86_64 Linux，已测试 Ubuntu 24.04")
    with tempfile.TemporaryDirectory(dir=WORK) as stage:
        for path, digest in archives.items():
            archive = download(path, digest, offline)
            if path in (QEMU, ESP_EMU):
                subprocess.run(["tar", "-xf", archive, "--strip-components=1", "-C", stage], check=True)
            else:
                subprocess.run(["dpkg-deb", "-x", archive, stage], check=True)
        Path(stage).rename(folder)
    return folder


def toolchain(target: str, offline: bool) -> tuple[Path, Path]:
    # Reuse v0.2.0's combined GCC + QEMU installation. Fresh P4 installs do not need QEMU.
    legacy = cache_path({**C3_RUNTIME, **COMPILER})
    compiler = legacy if legacy.is_dir() else install(COMPILER, offline)
    if target == "p4":
        return compiler, install(P4_RUNTIME, offline)
    return compiler, legacy if legacy.is_dir() else install(C3_RUNTIME, offline)


def test_chart() -> bytes:
    bars = (0xFFFF, 0xFFE0, 0x07FF, 0x07E0, 0xF81F, 0xF800, 0x001F, 0x0000)
    pixels = bytearray()
    for y in range(HEIGHT):
        for x in range(WIDTH):
            word = bars[x * 8 // WIDTH] if y < HEIGHT // 2 else (x * 373 + y * 859) & 0xFFFF
            pixels.extend(word.to_bytes(2, "big"))
    return HEADER.pack(b"ACRY", 1, 2, 0, 0xFFFFFFFE, WIDTH, HEIGHT, 1797000000001, len(pixels)) + pixels


def validate(data: bytes):
    if len(data) < HEADER.size:
        raise ValueError("缺少完整的 28 字节帧头")
    magic, ver, fmt, flags, seq, w, h, timestamp, n = HEADER.unpack_from(data)
    if (magic, ver, fmt, flags) != (b"ACRY", 1, 2, 0):
        raise ValueError("请导入独立的 Acrybit v1 RGB565-BE 帧")
    if not (80 <= w <= WIDTH and 80 <= h <= HEIGHT) or w % 2:
        raise ValueError("虚拟屏要求宽 80～320 且为偶数，高 80～480")
    if n != w * h * 2 or len(data) != HEADER.size + n:
        raise ValueError("RGB565 负载与帧头不匹配")
    return w, h, f"ACRY {seq:08x} {timestamp:016x} READY"


def compile_image(build: Path, tools: Path, target: str):
    architecture = (
        ["-march=rv32imafc", "-mabi=ilp32f", "-DACRYBIT_P4"]
        if target == "p4"
        else ["-march=rv32imc", "-mabi=ilp32"]
    )
    env = {
        **os.environ,
        "PATH": str(tools / "usr/bin") + os.pathsep + os.environ["PATH"],
    }
    subprocess.run(
        [
            tools / "usr/bin/riscv64-unknown-elf-gcc",
            *architecture,
            "-ffreestanding",
            "-nostdlib",
            "-fno-builtin",
            "-msmall-data-limit=0",
            "-Wall",
            "-Wextra",
            "-Werror",
            "-std=c99",
            "-Os",
            f"-I{HERE}",
            f"-I{WIRE}",
            f"-T{HERE / (target + '.ld')}",
            HERE / "start.S",
            HERE / "display.c",
            WIRE / "acrybit_wire.c",
            "-o",
            "frame.elf",
        ],
        env=env,
        cwd=build,
        check=True,
        timeout=30,
    )
    if target == "p4":
        subprocess.run(
            [tools / "usr/bin/riscv64-unknown-elf-objcopy", "-O", "binary", "frame.elf", "firmware.bin"],
            cwd=build,
            check=True,
            timeout=10,
        )


def emulate_c3(build: Path, tools: Path, expected: str):
    env = {**os.environ, "LD_LIBRARY_PATH": str(tools / "usr/lib/x86_64-linux-gnu")}
    cmd = [
        tools / "bin/qemu-system-riscv32",
        "-machine",
        "esp32c3",
        "-display",
        "none",
        "-monitor",
        "none",
        "-nic",
        "none",
        "-serial",
        "file:uart.log",
        "-qmp",
        "stdio",
        "-global",
        "driver=timer.esp32c3.timg,property=wdt_disable,value=true",
        "-kernel",
        "frame.elf",
    ]
    # A UART line means all RGB registers are ready. QMP screendump refreshes the surface.
    uart = build / "uart.log"
    with subprocess.Popen(cmd, env=env, cwd=build, stdin=subprocess.PIPE, stdout=subprocess.PIPE) as qemu:
        try:
            deadline = time.monotonic() + 8
            while qemu.poll() is None and time.monotonic() < deadline:
                if uart.exists() and b"\n" in uart.read_bytes():
                    break
                time.sleep(0.01)
            line = uart.read_text().strip() if uart.exists() else ""
            if line != expected:
                raise ValueError(f"UART 验证失败，收到 {line or '空响应'}")
            print(f"ESP32-C3 UART0  {line}")
            result, _ = qemu.communicate(
                b'{"execute":"qmp_capabilities"}\n'
                b'{"execute":"screendump","arguments":{"filename":"screen.ppm"}}\n'
                b'{"execute":"quit"}\n',
                timeout=5,
            )
            if qemu.returncode or b'"error"' in result:
                raise ValueError(f"QEMU 虚拟面板读取失败 {result[-500:]!r}")
        finally:
            if qemu.poll() is None:
                qemu.kill()


def check_panel(file: Path, data: bytes, w: int, h: int):
    prefix = f"P6\n{w} {h}\n255\n".encode()
    ppm = file.read_bytes()
    if not ppm.startswith(prefix) or len(ppm) != len(prefix) + w * h * 3:
        raise ValueError("虚拟面板尺寸或颜色格式错误")
    pixels = struct.iter_unpack("BBB", ppm[len(prefix) :])
    words = struct.iter_unpack("!H", data[HEADER.size :])
    for i, ((r, g, b), (word,)) in enumerate(zip(pixels, words, strict=True)):
        pixel = (r >> 3) << 11 | (g >> 2) << 5 | (b >> 3)
        if pixel != word:
            raise ValueError(f"屏幕回读不一致，坐标 ({i % w}, {i // w})")


def verify(data: bytes, target: str, offline: bool, output: Path):
    if target not in ("p4", "c3"):
        raise ValueError("未知芯片")
    w, h, expected = validate(data)
    compiler, runtime = toolchain(target, offline)
    with tempfile.TemporaryDirectory(dir=WORK) as tmp:
        build = Path(tmp)
        (build / "frame.bin").write_bytes(data)
        compile_image(build, compiler, target)
        if target == "p4":
            p4.boot(build, runtime / "esp-emu", expected, w, h)
        else:
            emulate_c3(build, runtime, expected)
        shot = build / "screen.ppm"
        check_panel(shot, data, w, h)
        shot.replace(output)
    print(f"PASS  RGB565 {w} × {h} · {w * h:,} 个像素全部一致 · 4 项错误输入检查通过")
    print(output)


def main():
    parser = argparse.ArgumentParser(description="ESP32-P4 · ST7796 320×480 RGB565 写入校验")
    parser.add_argument("--target", choices=("p4", "c3"), default="p4", help="默认 P4 esp-emu，可选 C3 QEMU")
    parser.add_argument("--offline", action="store_true", help="仅使用本地工具或已下载的校验包")
    parser.add_argument("--frame", type=Path, help="可选的 Acrybit v1 RGB565-BE 二进制帧文件")
    args = parser.parse_args()
    os.umask(0o077)
    WORK.mkdir(parents=True, exist_ok=True)
    if args.frame:
        with args.frame.open("rb") as src:
            data = src.read(HEADER.size + WIDTH * HEIGHT * 2 + 1)
    else:
        data = test_chart()
    verify(data, args.target, args.offline, WORK / ("p4-screen.ppm" if args.target == "p4" else "screen.ppm"))


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, subprocess.SubprocessError) as exc:
        raise SystemExit(f"ESP32 帧检查失败 · {exc}") from exc
