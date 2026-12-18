# 微雪 ESP32-P4-WIFI6-Touch-LCD-3.5 上机指南

调试原型选用 [SKU 33360 带电池版](https://www.waveshare.net/shop/ESP32-P4-WIFI6-Touch-LCD-3.5.htm)。2026-12-18 在 ESP32-P4 rev3.2、16 MB Flash 的实板上运行了 [Acrybit 固件](../firmware/waveshare_p4)。实测范围见[测试记录](TEST_REPORT.md)。

## 已绑定原型机

用数据线连接 UART 口，在仓库根目录执行 `./start.sh start`。运行 `./start.sh status` 可看后摄计数和实际刷屏速度，`./start.sh stop` 停止电脑端服务。板子有独立电源时，断流约三秒后回到本地待机画面。普通启动不开模拟器，显式启动 `--p4` 则跳过 USB。

| 操作 | 结果 |
| --- | --- |
| 点右上角风景键 | 在校正后摄、晴空和暮色间循环。下方三个点标识当前模式。后摄无有效帧时第一点变成橙色，临时显示晴空。 |
| 点下方眼睛键 | 在当前背景与纯黑底之间切换，保留角色。隐藏时点风景键会直接显示下一个背景。 |
| 点空白处 | 收起或恢复两枚按钮。上半身构图中，右上角也能唤回按钮。隐藏时首次点击只唤回按钮。 |
| 点人物 | 联机时传回角色触摸坐标。 |
| 在按钮外长按至少 550 ms 后松开 | 切换全身和上半身。 |

重启恢复后摄、背景可见、按钮可见。隐藏背景只影响显示，OV5647 保持取景。原始画面不会发到电脑或局域网。电脑端「场景 → 校准、几何、镜头」用于微调实机背景。默认使用标称尺寸与假设视场角，详见[相机校准](CAMERA_CALIBRATION.md)。

## 固件和首次绑定

- 使用 ESP-IDF 5.5.5，在 `firmware/waveshare_p4` 下执行 `idf.py -D IDF_TARGET=esp32p4 reconfigure` 和 `idf.py app`。当前目标最低 rev3.1。依赖版本在 `dependencies.lock`。构建使用 ST7796、ESP-Video 与 OV5647，沿用[微雪相机示例](https://github.com/waveshareteam/ESP32-P4-WIFI6-Touch-LCD-3.5/tree/main/examples/esp-idf/09_video_lcd_display)的传感器模式、共享总线及 RGB565 处理方式。
- 默认构建不内置角色。个人版将 `-D ACRYBIT_STILLS=/绝对路径` 传给 reconfigure，目录内的 `Acrybit-P4-full.p4` 与 `Acrybit-P4-upper.p4` 是含 CRC 的 [USB v2 前景包](PROTOCOL.md)。本机版本保存了两张待机静帧，实时动作由桌面渲染。私有帧、包含角色的固件和完整 Flash 备份均留在本机。
- 此台设备原厂分区表位于 `0x9000`，factory 应用位于 `0x200000`，大小 8 MiB。本机已经私下备份完整 Flash 并核对原厂分区表。对相同布局、确认启动 factory 且没有安全启动与 Flash 加密的设备，关闭桌面后只写应用，使用 `esptool --chip esp32p4 -p PORT -b 460800 write-flash 0x200000 build/acrybit_p4.bin`。其他布局需先核对，勿照搬地址或用整片烧录覆盖引导器和数据区。
- 初次绑定时回到仓库根目录，执行 `source scripts/env.sh` 后运行 `.venv/bin/python -m backend.protocol.serial_p4 /dev/serial/by-id/你的USB串口名`。绑定保存 USB 路径和芯片标识，只连接该设备。已绑定的本机无需再执行。要解除绑定，停止桌面并移走用户目录中的 `p4-usb.json`。

## 在电脑上先看效果

- 已配置本机模型时，在仓库根目录执行 `./start.sh start --local --p4` 一起打开动作工坊与模拟器。用 `./start.sh status` 查模型，`./start.sh stop` 退出。仅体验模拟器可用 `./start.sh start --p4`。
- 默认先看全身，检查发顶和鞋底。随后点「上半身」，预览点头、眼神和嘴角变化。两种视角都可以点人物测试触摸，检查字幕是否在屏幕内。用设备端导出的帧验证构图，桌面窗口还要为输入框和控制按钮留位。
- 打开仓库内的 `model/prototype.html` 看正面、背面和底部。用实物尺校准一次，再看 1:1 大小。4.39″ Mini 属于另一个定制外壳方案，其主板、开孔和相机排线均不适用于本机。
- [原型配置](../tools/device_simulator/waveshare.json)供桌面、选屏模拟器和嵌入式导出复用。打开「工作室 → 设备 → ESP32 选屏模拟器」，默认是带电池的 3.5″ P4。单屏按外框比例，画面按 RGB565 色阶预览。对比模式只比较各屏显示区。
- [P4 仿真](../tools/esp32_qemu/README.md)可用导出的单帧执行接收器，核验像素和显示窗口。实物另按下表分项验证。

## 尺寸和接口

| 部位 | 竖放时的规格与操作依据 |
| --- | --- |
| 外壳 | [原厂尺寸图](https://www.waveshare.net/photo/development-board/ESP32-P4-WIFI6-Touch-LCD-3.5/ESP32-P4-WIFI6-Touch-LCD-3.5-details-size.jpg) 标注 63.67 × 95.11 mm，圆角 R7.30，壳厚 13.50 mm，图中另标 14.10 mm，含脚垫总厚度待实测。背壳宽 59.50 mm、高 83.20 mm。支架要避开背面镜头、按键和双 USB-C 口。 |
| 显示 | 有效区 **48.96 × 73.44 mm**，320 × 480，像素间距 0.153 mm。3.5″ IPS，ST7796 走 SPI，FT6336 走 I²C。板上预留的 MIPI DSI 焊盘不驱动这块屏。 |
| 计算和无线 | ESP32-P4，32 MB PSRAM，16 MB NOR Flash。ESP32-C6 通过 SDIO 提供 2.4 GHz Wi-Fi 6 和 BLE。中文[硬件说明](https://docs.waveshare.net/ESP32-P4-WIFI6-Touch-LCD-3.5/)标为 P4NRW32X、C6H8，[官方仓库](https://github.com/waveshareteam/ESP32-P4-WIFI6-Touch-LCD-3.5/blob/main/README.md#L38-L48)写 P4NRW32、C6FH8。选固件按实机硅片修订号。 |
| 后摄 | OV5647，500 万像素，双通道 MIPI CSI，15 针、0.5 mm 间距。保留原配模组。定制机身曾参考的 1.0 mm 排线相机不能直接插入。 |
| 音频和电池 | ES8311，单麦克风，8 Ω / 2 W 喇叭。AXP2101，3.7 V 锂电池接口 MX1.25 2P。清单列出主机、电池、螺丝刀各一，未注明容量或承诺预装。电池若分装，断开外部供电后按[原厂安装视频](https://docs.waveshare.net/ESP32-P4-WIFI6-Touch-LCD-3.5/#拆后盖电池安装教程)操作。 |

下表为 P4 的 GPIO 编号，来自[主板原理图](https://github.com/waveshareteam/ESP32-P4-WIFI6-Touch-LCD-3.5/blob/main/schematic/ESP32-P4-WIFI6-Touch-LCD-3.5-schematic.pdf)及 [BSP 2.0.2 引脚表](https://github.com/waveshareteam/Waveshare-ESP32-components/blob/3812a4c6146ccba2448695f3df7f24b9d9be1d34/bsp/esp32_p4_wifi6_touch_lcd_3_5/include/bsp/esp32_p4_wifi6_touch_lcd_3_5.h#L37-L65)。

| 外设 | 引脚与注意事项 |
| --- | --- |
| LCD | MOSI 20、SCLK 21、CS 23、D/C 26、复位 27、背光 28。原理图标出 MISO 22，[显示驱动](https://github.com/waveshareteam/Waveshare-ESP32-components/blob/3812a4c6146ccba2448695f3df7f24b9d9be1d34/bsp/esp32_p4_wifi6_touch_lcd_3_5/esp32_p4_wifi6_touch_lcd_3_5.c#L431-L459)按单数据线写入，MISO 设为 NC。 |
| 触摸与相机 | 触摸复位 29、中断 50。I²C 共享 SDA 7、SCL 8，使用 BSP 已建总线。J13 的 13/14 脚分别为 SCL/SDA，15 脚为 3.3 V。CSI 数据与时钟走专用差分线。 |
| 音频 | MCLK 13、BCLK 12、LRCLK 10、扬声器数据 9、麦克风数据 11、功放使能 53。 |
| microSD | D0–D3 为 39–42，CLK 43、CMD 44。 |

## 新板的出厂检查与厂商例程

1. **先看出厂程序。** 用可传数据的 USB-C 线接标有 UART 的口，另一个口用于 USB OTG 高速通信。短按 PWR 开机，记录标签和版本。检查四角触摸、背光、摄像头方向；断开 USB 后单独记录电池供电表现。
2. **核对版本再写入。** 关闭占用串口的监视器，用 [esptool 5](https://docs.espressif.com/projects/esptool/en/latest/esp32p4/esptool/basic-commands.html) 的 `esptool -p PORT flash-id` 读取芯片修订号及 Flash 容量，`PORT` 替换为实机串口。若需保留原机内容，先用 `esptool -p PORT read-flash 0 ALL factory.bin` 备份到私有目录。刷写会覆盖现有程序。按[厂商恢复说明](https://github.com/waveshareteam/ESP32-P4-WIFI6-Touch-LCD-3.5/tree/main/firmware)核对对应镜像，日期最新的一份未必匹配。
3. **选软件栈。** 从[官方 GitHub](https://github.com/waveshareteam/ESP32-P4-WIFI6-Touch-LCD-3.5/tree/main/examples/esp-idf) 或 [Gitee](https://gitee.com/waveshare/ESP32-P4-WIFI6-Touch-LCD-3.5) 获取整套工程，记录使用的提交。建议先用 [ESP-IDF v5.5.5](https://docs.espressif.com/projects/esp-idf/en/v5.5.5/esp32p4/get-started/index.html)。上游也用 v6.0.2 编译。08、09 固定 [BSP 2.0.2](https://components.espressif.com/components/waveshare/esp32_p4_wifi6_touch_lcd_3_5/versions/2.0.2)，08 使用 LVGL 9.4.x，09 使用 esp_video。
4. **逐项验收。** 确认芯片是 rev3.x 时，在已启用 ESP-IDF 的终端进入各例程目录，依次运行 `idf.py set-target esp32p4`、`idf.py build`，确认要更换固件后运行 `idf.py -p PORT flash monitor`。rev1.x 含 v1.3 应改用[独立的 rev1_3 配置和构建目录](https://github.com/waveshareteam/ESP32-P4-WIFI6-Touch-LCD-3.5/blob/main/docs/ci.md#esp32-p4-revision-profiles)。版本不明时先核实。自动下载失败时按住 BOOT、点按 RST，再松开 BOOT。

| 顺序 | 官方例程目录 | 验收和记录 |
| --- | --- | --- |
| 1 | `07_Displaycolorbar` | 八条色带依次为红、绿、蓝、黄、品红、青、白、黑。排除红蓝反转、偏移和缺行。 |
| 2 | `08_lvgl_demo_v9` | 默认跑 LVGL 基准，记录场景、帧率和触控表现。15 ms 的调度周期不代表实际刷新率。 |
| 3 | [09_video_lcd_display](https://github.com/waveshareteam/ESP32-P4-WIFI6-Touch-LCD-3.5/tree/main/examples/esp-idf/09_video_lcd_display) | 默认相机模式 RAW10 1280 × 960、45 fps。PPA 裁切、水平镜像、缩放后按 RGB565 分条刷屏。让镜头对准有字纸张，确认方向，再用[标定板](CAMERA_CALIBRATION.md)检查背景对齐，避免重复镜像。 |
| 4 | `04_wifistation` | 编译前在 `idf.py menuconfig` 的 Example Configuration 配置 2.4 GHz 网络。确认 C6 固件兼容 esp_hosted，取得 IP，重启后能重新联网。凭据只留本机。 |
| 5 | `06_I2SCodec` | 需要音频时在 menuconfig 选 echo、调低播放音量，用短句检查麦克风与喇叭。 |

## 接入 Acrybit 时的测量边界

当前原型走 4 Mbaud USB 串口，每次等 12 条 SPI 分块全部完成再确认一帧。相机采集速度与角色刷新速度独立。C6 无线和网络 v1 的板端接收仍待验证。

按 [80 MHz SPI 配置](https://github.com/waveshareteam/Waveshare-ESP32-components/blob/3812a4c6146ccba2448695f3df7f24b9d9be1d34/bsp/esp32_p4_wifi6_touch_lcd_3_5/include/bsp/esp32_p4_wifi6_touch_lcd_3_5.h#L250)和 [RGB565 格式](https://github.com/waveshareteam/Waveshare-ESP32-components/blob/3812a4c6146ccba2448695f3df7f24b9d9be1d34/bsp/esp32_p4_wifi6_touch_lcd_3_5/include/bsp/display.h#L11-L20)，全屏像素为 307,200 字节，连续传输至少需 30.72 ms，理论上限为 32.55 帧/秒。实测合成与刷屏合计约 53–55 ms，另有串口传输和解码开销。
