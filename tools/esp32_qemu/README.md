# 在 ESP32-P4 模拟器中核对一帧立牌画面

默认目标对应[微雪 ESP32-P4-WIFI6-Touch-LCD-3.5](https://docs.waveshare.net/ESP32-P4-WIFI6-Touch-LCD-3.5/) 的 320 × 480 竖屏，主线物料为带电池的 SKU 33360。乐鑫 [esp-emu](https://docs.espressif.com/projects/esp-idf/en/latest/esp32p4/api-guides/tools/esp-emu.html) 运行 ESP32-P4 的启动 ROM 和本项目的 RISC-V [C 接收器](../embedded_export/acrybit_wire.c)。电脑从模拟串口记录还原 ST7796 写窗口和像素，逐一核对输入。另保留 C3 的 QEMU 虚拟 RGB 屏进行对照。

## 运行

从项目根目录执行。无需开发板、桌面窗口、模型、GPU 或完整 ESP-IDF。

```bash
python3 tools/esp32_qemu/run.py
```

初次运行会在 `.local/esp32_qemu/` 准备工具，并测试彩条和纹理。看到 `PASS` 后打开 `.local/esp32_qemu/p4-screen.ppm` 查看片内程序发出的画面。若要检查自己的立牌，在桌面设备模拟器导出测试帧，将路径替换到下方命令。已有工具或下载缓存时可加 `--offline` 禁止下载。

```bash
python3 tools/esp32_qemu/run.py --offline --frame "/path/to/sample.acry"
```

| 目标 | 运行命令 | 读回方法 | 输出文件名 |
| --- | --- | --- | --- |
| ESP32-P4，默认 | `python3 tools/esp32_qemu/run.py --target p4` | esp-emu 的 UART0 导出 ST7796 写入记录，主机重建 | `p4-screen.ppm` |
| ESP32-C3，可选 | `python3 tools/esp32_qemu/run.py --target c3` | QEMU 的虚拟 RGB 面板直接截图 | `screen.ppm` |

两个目标均可加 `--frame` 和 `--offline`。成功后覆盖本目标上次的输出，失败时保留旧图。帧文件和截图可能含私人角色、字幕或摄像头背景，请保存在本机。

输入为[协议 v1](../../docs/PROTOCOL.md) 的一条完整二进制消息，含 28 字节帧头及大端 RGB565 数据。320 × 480 的帧共 307,228 字节。也接受宽 80～320、高 80～480 的小窗口，宽度取偶数，使 C3 的面板行宽对齐到 4 字节。按原始窗口大小核对，不做拉伸。JPEG、PNG 截图和裸像素文件不能直接输入。

## 校验范围

1. [启动脚本](run.py) 将输入按非对齐地址放入临时测试镜像，模拟已收齐的一帧数据。两个目标都运行[同一份测试固件](display.c)，先验证错误魔数、帧截断、越界行号和行缓冲过短四种情况。随后解析帧头，通过至多 640 字节的行缓冲逐行转换像素。
2. P4 用 RISC-V GCC 编译 `rv32imafc / ilp32f` 裸机代码。[打包器](p4.py) 依[乐鑫镜像格式](https://docs.espressif.com/projects/esptool/en/latest/esp32p4/advanced-topics/firmware-image-format.html) 写入芯片 ID、16 MiB Flash 标识、校验字节和 SHA-256，启动偏移为 `0x2000`。esp-emu 设置 32 MiB PSRAM，由模拟芯片 ROM 将程序加载到片内 SRAM。测试未分配外部 RAM，也不检查 PSRAM 带宽。
3. P4 固件把像素格式 `3A 55`、列范围 `2A`、行范围 `2B`、写入 `2C` 和每行 RGB565 数据按命令与数据分开发送给 UART0。主机根据[ST7796 系列指令](https://www.lcdwiki.com/res/MSP4021/ST7796S-Sitronix.pdf#page=170) 校验窗口起点和包含式终点、行数及每行长度。此处只检查显示写入序列，未运行完整的 LCD 初始化或 SPI 总线仿真。
4. C3 用 `rv32imc / ilp32` 编译并直接加载 ELF，关闭虚拟网卡和定时器看门狗。C 接收器写入[乐鑫 QEMU 虚拟 RGB 面板](https://github.com/espressif/esp-toolchain-docs/blob/main/qemu/esp32c3/README.md)，主机通过 QMP 的 `screendump` 截图。该面板只在模拟器中提供。地址和寄存器依据 [C3 机型](https://github.com/espressif/qemu/blob/esp-develop-9.2.2-20260417/hw/riscv/esp32c3.c) 和 [RGB 实现](https://github.com/espressif/qemu/blob/esp-develop-9.2.2-20260417/hw/display/esp_rgb.c)。
5. 两条路径都核对 UART0 输出的序号和时间戳，并将 PPM 的像素量化回 RGB565 与输入逐个比较。失败时报告首个不一致坐标。退出时清理临时镜像、输入副本和日志。

**验证边界**　P4 模拟器执行目标指令和内置 ROM，代码直接使用测试镜像里的帧。测试没有运行整板固件，未经过 C6、Wi-Fi、WebSocket、JPEG 解码、DMA、实物 LCD、FT6336 触摸或电源管理。无法据此估算真机帧率、颜色顺序、功耗或续航。不要将测试镜像烧录到设备。连续传输和交互请用桌面模拟器，实机验证见[移植指南](../../docs/EMBEDDED_PORTING.md)。

## 安装和重测

已在 Ubuntu 24.04 x86_64、Python 3.12 验证。系统需要 curl、tar、gzip、xz、dpkg-deb。脚本从 HTTPS 下载固定版本，先校验 SHA-256 再解压到本项目，复用已有编译器，无需 sudo。新环境跑 P4 下载约 56.8 MiB，连解压缓存约 346 MiB。已有 0.2.0 的 C3 工具时，只需额外下载约 7.75 MiB。仅 C3 首次下载约 65 MiB。

| 组件 | 来源 |
| --- | --- |
| P4 的 esp-emu 1.2.0 | [乐鑫发行版](https://github.com/espressif/esp-emulator/releases/tag/v1.2.0)，版本和校验值来自 [ESP-IDF 工具清单](https://github.com/espressif/esp-idf/blob/master/tools/tools.json) |
| C3 的 Espressif QEMU 9.2.2，20260417 | [ESP-IDF v6.1 清单](https://github.com/espressif/esp-idf/blob/v6.1/tools/tools.json)，缺动态库时参考[系统依赖](https://docs.espressif.com/projects/esp-idf/en/stable/esp32c3/api-guides/tools/qemu.html) |
| RISC-V GCC 13.2.0、Binutils 2.42，C3 另需 libslirp0 4.7.0 | Ubuntu 24.04 amd64 软件源清单。优先[华为云 Ubuntu 镜像](https://repo.huaweicloud.com/ubuntu/)，备用 [Ubuntu 官方仓库](https://archive.ubuntu.com/ubuntu/) |

模拟器优先从[乐鑫中国镜像](https://docs.espressif.com/projects/esp-idf/en/stable/esp32c3/api-guides/tools/idf-tools.html#github-assets-mirror) 获取。手动离线准备时，把 [run.py](run.py) 中 `COMPILER` 和对应目标的原始压缩包按原文件名放到 `.local/esp32_qemu/`，保留扩展名，运行上述命令并加 `--offline`。若已解压的工具损坏，移走对应的 `toolchain-*` 子目录，再运行即可重新校验与解压。

```bash
source scripts/env.sh
.venv/bin/python -m pytest -q tests/test_qemu.py tests/test_c_wire.py
```

测试本身不下载工具。已安装的目标会运行完整交叉编译、模拟与回读，未安装的目标只跳过对应集成测试。其余镜像、帧、异常输出和颜色测试仍会执行。
