# 从桌面原型到手机与 ESP32

当前交付的运行端是 Ubuntu 桌面应用、独立浏览器终端和主机侧 C 验证工具。设备协议已贯通。ESP-IDF 固件、具体开发板引脚、LCD、双摄、音频外设和原生手机应用均尚未在实物上完成。

## 先选接入成本

| 方式 | 设备收到什么 | 设备负责什么 | 适用情况 |
| --- | --- | --- | --- |
| 主机合成 | 最终 JPEG、RGB565 或 PNG | 解码、刷屏、触摸与按键 | 优先验证整机体验，保留完整桌面表情、物理、字幕与仿透明 |
| 预计算姿态 | 约 20 Hz 的姿态 JSON | 从预装 RGB565 和 A8 平面中选帧或混合 | S3 预算紧、可接受有限姿态 |
| EL2D Lite | 同一份姿态 JSON | 读取本地 C 资源、插值、绘制 RGB565 | 希望常驻、低带宽、无浏览器 |
| 外部 P4 资产 | 姿态或控制标签 | 对接外部运行时的已开放接口 | 已经有匹配转换器与可用板卡 |

手机第一次只需在「设备」打开局域网，扫二维码后选择「跟随主机」。建议原生客户端也先做 [协议 v1](PROTOCOL.md) 的 hello、图像、ACK 和触摸。保留持码配对和用户可见的断开开关。首版手机浏览器只显示和回传交互，语音由 PC 播放。协议没有传送麦克风、摄像头原始流或音频。未来如加远端传感器，需要另行设计显式授权、加密、时钟和停止采集事件。

## 主机渲染的板端入口

1. 先用独立浏览器模拟器跑通一帧，再把 [acrybit_wire.c](../tools/embedded_export/acrybit_wire.c) 和 [acrybit_wire.h](../tools/embedded_export/acrybit_wire.h) 作为普通源文件加入 ESP-IDF 组件。只有标准 C 依赖，不需要 Python、Electron 或 Cubism Core。可在 PC 执行 `.venv/bin/python -m pytest -q tests/test_c_wire.py`。
2. 接收任务先按本机上限重组完整的二进制 WebSocket 消息。`acrybit_parse_frame` 从不对齐的字节安全读取网络序字段，校验基本签名、长度与设备上限。输出指向调用方缓冲，直到解码或 DMA 结束前不要复用。JPEG、PNG 还必须让解码器确认尺寸和内容有效性。
3. 按设备能力选 JPEG 或 RGB565。RGB565 线序为高字节在前。如果屏幕驱动使用大端字节流，可直接提交。需要本机 `uint16_t` 时用 `acrybit_rgb565_row` 逐行转换。只在显示任务取得稳定缓冲后 ACK，并在刷屏完成回调后归还缓冲。模拟器通过 Canvas 提交后 ACK。
4. 处理触摸时先扣除本机留边再归一化。用 ping/pong 判断存活和钟差。掉线后清空旧缓冲，显示最后一帧或本地待机，重连重新 hello。对始终无法解码的格式改用低档重新协商。

```c
#include "acrybit_wire.h"

/* data 必须是一条已经重组完整的消息。该示例只解析，不申请内存。 */
acrybit_result inspect_s3(const uint8_t *data, size_t size, acrybit_frame *view) {
    return acrybit_parse_frame(data, size, 240, 320, 240u * 320u * 2u, view);
}
```

### 先核算内存和传输

| 模拟档位 | 单帧 RGB565 | 双缓冲 | 原始负载带宽 |
| --- | ---: | ---: | ---: |
| S3，240 × 320，10 FPS | 153,600 B | 307,200 B | 12.288 Mbit/s |
| P4，480 × 800，24 FPS | 768,000 B | 1,536,000 B | 147.456 Mbit/s |

表中尚未计入协议、压缩缓冲、LCD 行缓冲、Wi-Fi 栈、LVGL、摄像头和模型。先测 JPEG，尤其是 P4 档。PNG 用来排查像素准确性和画质。实机要分别量接收、解码、刷屏、抖动与峰值内存，在板上确认网络接口和 PSRAM 配置。PC 回环测量见 [测试报告](TEST_REPORT.md)。

ESP-IDF 可从 [esp_lcd](https://github.com/espressif/esp-idf/tree/2ef4b3a9efb42740056f535aa2ff3312f8434c38/components/esp_lcd) 和目标芯片支持的 JPEG 路径开始。摄像头可考察 [esp_video](https://github.com/espressif/esp-video-components/tree/76da506371ee468cc1c5ddac674f2ecb4098f158/esp_video) 与 [esp-iot-solution](https://github.com/espressif/esp-iot-solution/tree/11ba5269a35a5a37f1fdb9982352b26091bf7f94) 的 UVC 及显示组件。LVGL 界面在独立显示任务操作，核对 [lv_display](https://github.com/lvgl/lvgl/blob/a2a83fe81cc2608b08dd5c72c6ba7b42573edd43/include/lvgl/display/lv_display.h) 的缓冲所有权和 flush 完成语义。请先确定具体 SoC、开发板与 IDF 版本，再选硬件解码和 DMA 路径。

## 用自己的模型导出

运行命令前在工程根目录执行 `source scripts/env.sh`。以下 `PACK` 代表已解压、带 `character.json` 的自有模型工程。`planes` 还需要制作时的 `review/parameters.json` 和姿态 PNG。每次导出指定一个尚不存在的目录。不要向设备复制官方样例、SDK、用户数据库、个人立绘源文件或未获许可的资产。

```bash
source scripts/env.sh
PACK=.local/creator/jobs/example/package
OUT=.local/exports
python3 --version
.venv/bin/python tools/embedded_export/export.py "$PACK" "$OUT/descriptor" --profile s3
.venv/bin/python tools/embedded_export/export.py "$PACK" "$OUT/planes" --mode planes --profile s3 --fps 10
```

仅需设备能力清单时，也可将工作室「调试」导出的 `*.capabilities.json` 作为第一个参数。`acrybit.json` 记录协议、模型 ID、显示配置、轴映射、范围、中立值、姿态频率、可用标签和文件的 SHA-256。`source_motions` 与 `source_expressions` 仅表示原模型有哪些资源，发送 hello 时声明实际可执行的标签。姿态平面把透明图居中，输出非预乘的高字节在前 RGB565 与逐像素 8 位透明度，忽略极限测试帧和未实现姿态。

## EL2D Lite 网格路线

安装仅在 PC 进行。需要 CMake、CTest、C/C++ 编译器、Make、可用图形会话和已授权的本机 Cubism SDK。安装脚本获取上游固定提交、校验、用两个并行作业编译并运行 CTest。无需常驻制作模型或运行 Torch。

```bash
./scripts/setup.sh --embedded
source scripts/env.sh
.venv/bin/python tools/embedded_export/export.py "$PACK" "$OUT/el2d" \
  --mode el2d --profile s3 --texture 768 --host-check
```

- 通过已安装的 Web SDK 采样可绘制网格。桌面适配器只导出公开的顶点、索引、UV、遮罩、顺序和透明度，未自行实现 MOC3 解码。临时快照经检查后输入 [EL2D Lite 生成工具](https://github.com/zidongmo/el2d-lite/blob/89ff8fcc8e41d242d399bd9b79169395f3cbe0d8/tools/generate_el2d_mesh_asset.py)。
- 本适配器支持 1–4 张纹理、普通混合和正向遮罩。导出时按长边限制将纹理量化为 RGB565 加 4 位透明度。基础拓扑要能对应各采样姿态。反向遮罩、复杂混合或拓扑不兼容时改用主机帧或预计算平面。
- `el2d/avatar.c`、`avatar.h` 是生成数据，`pose_adapter.c/.h` 将归一化姿态投到 17 个参考状态。11 个输入分别是三轴转头、左右眼开合、双轴凝视、开口、嘴形、呼吸和笑眼。限制多轴同时达到极限，闭眼时减弱凝视变化。衣袖、发丝物理和 Cubism 原动作不会在板端完整重算。
- `--triangles N` 可试用上游自适应减面。预算过低时上游可能因保留边界和遮罩拒绝导出，从保留原网格开始。`host/preview` 是 Linux 验证程序，`host/preview.png` 是它的 RGB565 读回。板上编译生成的 C 资源、适配器和匹配版 EL2D Lite 运行时即可，不要把 PC 可执行文件刷入设备。

### 让独立 C 预览接收姿态

开启桌面，选择相同角色。从启动日志取得本机端口，从设备页读取配对码。以下命令会在终端无回显地询问配对码，请把 `PORT` 改为实际端口。

```bash
.venv/bin/python tools/embedded_export/receive.py \
  ws://127.0.0.1:PORT/terminal/ws "$OUT/el2d/host/preview" \
  --profile s3 --frames 120 --last "$OUT/last.png"
```

Python 仅负责握手、JSON 校验和本地测试进程的输入输出。实际图像由 C 运行时绘制。硬件只需实现匹配的网络解析、显示和缓冲调度。当前配置在 PC 已完成自有角色验证，本机不同姿态的像素变化不代表真机速度或画质。

## P4 外置格式

[Live2D on ESP32-P4](https://github.com/XxAZVDxX/Live2D_on_ESP32_P4/tree/e47a5ae366df6832848b0d2b93662f6e4cd99026) 使用转换后的 `.l2d`、独立 RGB565 与 Alpha 页、可选 `.motion`。上游示例的管理器包含动画、眨眼、呼吸与低分辨率遮罩缓冲。公开头文件可用 `l2d_create`、`l2d_switch_to`、`l2d_set_touch_point` 及帧回调。取走 `l2d_get_frame_buffer` 后按实际情况调用 `l2d_frame_consumed` 或 `l2d_frame_dropped`。该接口没有给出通用 Cubism 参数写入入口，接入逐轴控制需要继续适配。

```bash
.venv/bin/python tools/embedded_export/export.py "$PACK" "$OUT/p4" \
  --mode p4 --profile p4 --converted .local/already-converted
```

`--converted` 必须有唯一 `name.l2d`、`name_tex.rgb565`、`name_tex.alpha`。可带第 1、2 号扩展页以及同名 `.motion`。Acrybit 仅校验文件集合并复制，不生成此格式。尚未在 Linux 上运行 [上游转换应用](https://github.com/XxAZVDxX/ESP32_P4_Live2D_Convert_Tools_App) 或在 P4 运行它的产物。两条轻量路径的格式不可互换。留意上游 P4 项目的非商业条款，见 [第三方说明](../THIRD_PARTY_NOTICES.md)。
