# 用 ESP32-C3 虚拟机检查一帧画面

本工具让乐鑫 QEMU 在虚拟的 ESP32-C3 CPU 上执行项目的 [C 接收器](../embedded_export/acrybit_wire.c)。先试一张测试图，再换成自己的立牌帧。出现 `PASS` 表示串口收到正确的帧序号、时间戳，且模拟屏幕回读的每个 RGB565 像素都与输入相同。

## 直接运行

从项目根目录执行。无需启动桌面、模型、GPU 推理服务或 ESP-IDF，也不需要开发板。

```bash
python3 tools/esp32_qemu/run.py
```

首轮下载约 65 MiB，解压后连同缓存共约 394 MiB。所有内容都留在忽略目录 `.local/esp32_qemu/`。再次执行可加 `--offline` 明确禁止下载。成功后用图片查看器打开 `.local/esp32_qemu/screen.ppm`，上半是八色条，下半是用于检查行列和字节序的测试纹理。下一次成功运行将覆盖此图。

从设备模拟器导出测试帧后，将文件路径代入下方命令。文件包含完整画面，可能含私人角色、字幕和摄像头背景，请保存在本机。

```bash
python3 tools/esp32_qemu/run.py --offline --frame "/path/to/sample.acry"
```

测试帧是 [协议 v1](../../docs/PROTOCOL.md) 的一条完整二进制消息，包含 28 字节帧头和大端 RGB565 数据。这个测试台限定宽 80～320 像素、高 80～480 像素，宽度取偶数以便每行对齐到 4 字节。320 × 480 的帧连头共 307,228 字节。JPEG、PNG、原始截图和不带帧头的像素文件请先通过模拟器导出。

## 测到什么

1. [启动脚本](run.py) 将选定的帧放进临时文件，使用 RISC-V GCC 编译 `rv32imc` 裸机 ELF。输入帧刻意放到非对齐地址，模拟接收缓冲中的偏移。
2. [测试固件](display.c) 在 [ESP32-C3 虚拟机](https://docs.espressif.com/projects/esp-idf/en/stable/esp32c3/api-guides/tools/qemu.html) 中检查错误魔数、帧截断、越界行号、行缓冲过短四种情况。随后调用 C 接收器，以一行 640 字节的临时缓冲逐行转换像素，写入 QEMU 专用的虚拟 RGB 面板。
3. 通过 UART0 校验序号和时间戳，再由 QEMU 的 `screendump` 读回面板。主机将 PPM 像素量化回 RGB565，逐个与源帧比较，失败时给出首个不同的坐标。临时 ELF、帧副本和串口日志在退出时清理。

这里选择 C3 是为了在本地运行可复现的 RISC-V 接收测试。乐鑫明确说明[虚拟 RGB 面板](https://github.com/espressif/esp-toolchain-docs/blob/main/qemu/esp32c3/README.md)只在模拟环境中提供。显存与寄存器地址来自 [C3 机型](https://github.com/espressif/qemu/blob/esp-develop-9.2.2-20260417/hw/riscv/esp32c3.c)、[寄存器表](https://github.com/espressif/qemu/blob/esp-develop-9.2.2-20260417/include/hw/display/esp_rgb.h) 和 [RGB 面板实现](https://github.com/espressif/qemu/blob/esp-develop-9.2.2-20260417/hw/display/esp_rgb.c)。不要把这个 ELF 烧录到开发板。

此测试直接把数据装入内存，关闭虚拟网卡和定时器看门狗。它未覆盖 ROM 启动、Wi-Fi、WebSocket、JPEG 解码、触摸、DMA 或实际屏驱动，也无法预测 S3、P4 的帧率、功耗与内存余量。连续传输与交互请用桌面模拟器，硬件验证见[移植指南](../../docs/EMBEDDED_PORTING.md)。

## 运行依赖

已测试 Ubuntu 24.04 x86_64、Python 3.12、curl、tar、xz、dpkg-deb。在其他 Linux 发行版上，编译器和动态库可能不兼容。若 QEMU 提示缺少共享库，先对照[乐鑫列出的依赖](https://docs.espressif.com/projects/esp-idf/en/stable/esp32c3/api-guides/tools/qemu.html)检查主机。自动准备只解压文件到项目目录，无需 sudo。

| 组件 | 版本与来源 |
| --- | --- |
| Espressif QEMU | 9.2.2，20260417，SHA-256 取自 [ESP-IDF v6.1 清单](https://github.com/espressif/esp-idf/blob/v6.1/tools/tools.json)，优先走[乐鑫中国镜像](https://docs.espressif.com/projects/esp-idf/en/stable/esp32c3/api-guides/tools/idf-tools.html#github-assets-mirror) |
| RISC-V GCC、Binutils、libslirp0 | Ubuntu 24.04 amd64 的 13.2.0、2.42、4.7.0 软件包，版本和 SHA-256 按本机 Ubuntu 软件源清单锁定。优先使用[华为云 Ubuntu 镜像](https://repo.huaweicloud.com/ubuntu/)，备用 [Ubuntu 官方仓库](https://archive.ubuntu.com/ubuntu/) |

下载后先校验 SHA-256 再解压。运行依赖、官方工具和测试图均不随源码分发。
