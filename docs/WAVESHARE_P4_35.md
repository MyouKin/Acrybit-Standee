# 微雪 ESP32-P4-WIFI6-Touch-LCD-3.5 上机指南

调试原型选用 [SKU 33360 带电池版](https://www.waveshare.net/shop/ESP32-P4-WIFI6-Touch-LCD-3.5.htm)。2026-12-18 在 ESP32-P4 rev3.2、16 MB Flash 的实板上运行了 [Acrybit 固件](../firmware/waveshare_p4)，2026-12-20 更新了显示管线并复测。实测范围见[测试记录](TEST_REPORT.md)。

## 已绑定原型机

用数据线连接 UART 口，在仓库根目录执行 `./start.sh start`。默认只打开一个工作室窗口，默认进入「表演」。点顶栏「P4」查看机身、触控按钮与设备设置。已绑定的实机会自动连接。用 `./start.sh status` 查看板端状态、动作参数包数、USB 图传帧数和重连次数，`./start.sh stop` 停止电脑端服务。板子有独立电源时仍可播放角色。动作参数中断约 450 ms 后恢复本地动画，逐帧同步断流约三秒后回到板端播放。

默认 5 分钟无操作后，设备关闭面板与背光，板子和后摄仍通电。触控或明确的面板操作会重新计时，待机动画、动作参数和逐帧画面不会续时。点屏幕一次可唤醒。自动熄屏开关保存在板上，重启后仍生效。

桌面停止后可执行 `./start.sh screen off` 关屏、`./start.sh screen on` 唤醒、`./start.sh screen status` 查状态。

| 操作 | 结果 |
| --- | --- |
| 点右上角风景键 | 在校正后摄、晴空和暮色间循环。下方三个点标识当前模式。后摄无有效帧时第一点变成橙色，临时显示晴空。 |
| 点下方眼睛键 | 在当前背景与纯黑底之间切换，保留角色。隐藏时点风景键会直接显示下一个背景。 |
| 点第三键 | 人物图标切换全身和上半身。明瑾锁定上半身，点 V 手势图标抬起右手比耶并眯眼笑，再点关闭。切换角色或重启会复位。未配手势的半身角色隐藏此键。 |
| 点星光键 | 在原画和七种立绘滤镜间循环。 |
| 点月亮键 | 打开或关闭 5 分钟自动熄屏。 |
| 点空白处 | 收起或恢复按钮。上半身构图中，点右上方也能唤回。 |
| 点人物 | 联机时传回角色触摸坐标。 |
| 在按钮外长按至少 550 ms 后松开 | 双视角角色切换全身和上半身。 |

重启恢复后摄、背景可见、按钮可见。隐藏背景时 OV5647 保持取景。原始画面留在设备上。

## 调整画幅和后摄

1. 在 Studio 选择内置角色和视角，打开「P4 → 画幅与后摄校准」。在「角色画幅」直接拖动左侧人物，也可用滑块精调。人物以屏幕中心为原点缩放至 50%–200%，再水平移动 ±320 px、垂直移动 ±480 px，允许裁到屏幕外。「重置此视角」只重置当前角色的当前视角。
2. 使用板端播放并展开校准，等待「USB 实机画面」。在「后摄校准」看去掉人物的后摄画面，勾选「在取景画面叠加角色」可对照最终构图。只有 Studio 隐藏人物，实体屏仍显示角色。收起校准停止回传。旧版固件仅支持部分功能。后摄共用一套平移、缩放、旋转、分轴裁切、左右镜像和上下翻转参数。自动测光目标默认从 80 起调。关闭后可指定 52–104 的目标亮度，曝光和增益仍由传感器自动调节。镜头与几何参数见[相机校准](CAMERA_CALIBRATION.md)。
3. 调整会自动保存在电脑上。实时预览临时更新设备，未写入的调整会在重启后丢失。点「写入当前视角与后摄」将这一组位置和全局后摄设置存到设备 NVS。点「批量写入」逐项同步设备支持的已保存画幅。等待确认后即可断电，无需重刷固件。
4. 换电脑时先「导出同步文件」，在另一台电脑「导入同步文件」并核对，再决定是否写入。JSON 只包含画幅和后摄设置，不含角色素材或照片。

## 板端播放与滤镜

明瑾比耶使用第 2 版分件数据。重新构建时先用当前版本的 `guests.py` 导出角色库，再编译固件。旧版逐层上色的角色库无法直接复用，固件在编译时会提示重新导出。

导出器只保留未着色的分件和透明采样边缘。板端先在统一坐标下合成手、袖口与表情，再计算像素格、扫描线、泛光和色彩。后台任务处理分件，屏幕只读取已完成的结果。切换滤镜或强度后完整刷新，之后按上次和本次动作覆盖区及光照变化更新局部。

本机个性化固件共四位角色、七个视角。明瑾（`myoukin`）只有上半身，虹色茉央（`mao-demo`）、桃濑日和（`hiyori-demo`）、小晶（`acry`）各有全身和上半身。在工作室选择内置角色，实机随之切换。设备页显示「动作参数同步」时，电脑以最高 30 Hz 发送求解后的 24 通道参数，USB 图传帧数保持不变。未内置的角色、完整桌面动画或字幕可用「设备 → 播放方式 → 逐帧同步」显示。

每个视角预先导出 15 种眼口、表情和视线姿态。板端 [gallery.c](../firmware/waveshare_p4/main/gallery.c) 解压当前视角的底图与差分块，结合局部位移近似还原动作。离线时自动眨眼和微笑。明瑾的比耶使用新图拆出的底图、衣袖、右手、左右眼睫和嘴部，共六个部件。板上按时间独立驱动手腕、袖口、眼睫和笑容。板上无需运行 Cubism Core。

在「画面 → 角色滤镜」选择效果、强度和「动态光效」。七款滤镜都能在板端本地播放动态光效，切换滤镜和强度不重新准备表情。桌面使用 WebGL 2，板端使用预处理的色彩与实时光照，细节会有差别。桌面停止且串口空闲时执行 `./start.sh screen fps` 可读取约三秒的刷屏与相机计数，屏幕关闭时该命令不会唤醒设备。

| 效果 | 设计与参考 |
| --- | --- |
| 琥珀胶片 | 细颗粒、褪青暗部，亮暗交界处加橙红晕染，参考 [Dehancer Halation](https://www.dehancer.com/learn/article/halation) |
| 千禧棱镜 | 蓝粉镀银与轮廓高光，参考 [CARI 的 Y2K 视觉档案](https://cari.institute/aesthetics/y2k-aesthetic) |
| 像素掌机 | 低分辨率网格、色阶量化和有序抖动，参考 [Lospec 的限色示例](https://lospec.com/palette-list/endesga-32) |
| 霓虹显像管 | 青紫荧光、色差和扫描线，参考 [Libretro CRT](https://docs.libretro.com/shader/crt/) |
| 月白柔光 | 提取亮区向外扩散，保留眼镜线条，参考 [Dehancer Bloom](https://www.dehancer.com/learn/article/bloom) |
| 银盐鎏金 | 高反差冷银灰阶，保留暖色扣饰与金色斜光 |
| 落日窗影 | 用百叶窗斜影分隔琥珀色阳光与冷阴影 |

## 显示处理

逐帧模式下，主机把不透明颜色扩展到邻近透明像素，减少轮廓黑边，再用 JPEG 4:2:2、质量 80 编码。板端把收到的前景解码成 RGB888，在 8 位通道里与 4 位透明度合成，再用 8 × 8 有序抖动写入 RGB565。晴空、暮色和不透明前景在启动或换帧时预先抖成整帧。按钮图标用 4 × 4 采样预计算覆盖率。

后摄的 1280 × 960 RGB565 先做 PPA 半尺寸缩放，启动时验证四角采样与 RGB 通道，失败回退 CPU 2 × 2 盒式平均。使用三个输出槽隔离读写，发布成 640 × 480 背景，再按 9 × 13 取景网格选取。

UART0 使用 6,000,000 baud。早期全帧版本实机（`-O2`，320 × 480）回执中，解码约 16–22 ms，合成与刷屏约 56–63 ms；`ACRPTIM` 测得纯合成约 20 ms（含后摄和按钮），无后摄时约 14 ms。USB 直传 4:2:2 前景帧时，全身约 6.8 FPS、上半身约 5.8 FPS。屏幕本身的色准、暖机和低照度成像没有用色度计或标准色卡测量；当前调试环境的相机画面很暗，不能据此判断亮场颜色。

调试构建可在 `reconfigure` 时传 `-DACRYBIT_SHOT=ON`，启用 `ACRPPNG`、`ACRPRAW`、`ACRPTIM` 和模式、可见性、控件调试命令。这些命令只在本地串口使用，截图包含后摄像画面，请勿公开或提交。发布构建不带这些命令。

## 固件和首次绑定

- 使用 ESP-IDF 5.5.5，在 `firmware/waveshare_p4` 下执行 `idf.py -D IDF_TARGET=esp32p4 reconfigure` 和 `idf.py app`。当前目标最低 rev3.1。依赖版本在 `dependencies.lock`。构建使用 ST7796、ESP-Video 与 OV5647，沿用[微雪相机示例](https://github.com/waveshareteam/ESP32-P4-WIFI6-Touch-LCD-3.5/tree/main/examples/esp-idf/09_video_lcd_display)的传感器模式、共享总线及 RGB565 处理方式。
- 全新默认构建不内置角色。个人版用下方的 `ACRYBIT_GALLERY` 选项打包。角色素材、含角色的固件和完整 Flash 备份均留在本机。
- 此台设备原厂分区表位于 `0x9000`，factory 应用位于 `0x200000`，大小 8 MiB。本机已经私下备份完整 Flash 并核对原厂分区表。对相同布局、确认启动 factory 且没有安全启动与 Flash 加密的设备，关闭桌面后只写应用，使用 `esptool --chip esp32p4 -p PORT -b 460800 write-flash 0x200000 build/acrybit_p4.bin`。其他布局需先核对，勿照搬地址或用整片烧录覆盖引导器和数据区。
- 初次绑定时回到仓库根目录，执行 `source scripts/env.sh` 后运行 `.venv/bin/python -m backend.protocol.serial_p4 /dev/serial/by-id/你的USB串口名`。绑定保存 USB 路径和芯片标识，只连接该设备。已绑定的本机无需再执行。要解除绑定，停止桌面并移走用户目录中的 `p4-usb.json`。

### 为自有角色构建板端版本

日常切换内置角色无需重新构建。要更换板载素材，先在本机工作室验证各角色可正常显示。下例要求已安装新版明瑾、已接受许可并安装官方 SDK 和两个样例，另需图形桌面、C 编译器和 ESP-IDF 5.5.5。导出比耶须先准备[明瑾分件](CHARACTER_CREATOR.md#明瑾比耶分件)。在项目根目录执行以下命令。使用外部 ESP-IDF 环境时，用其激活脚本替代 `scripts/p4-env.sh`。

```bash
source scripts/env.sh
OUT="$PWD/.local/p4/export-$(date +%Y%m%d-%H%M%S)"
IDS=(myoukin mao-demo hiyori-demo acry)
node tools/embedded_export/poses.mjs "$OUT/poses" "${IDS[@]}"
.venv/bin/python tools/embedded_export/guests.py "$OUT/poses" "$OUT/gallery" \
  "${IDS[@]}" --upper-only myoukin --peace .local/user/characters/myoukin/model/peace.png
source scripts/p4-env.sh
idf.py -C firmware/waveshare_p4 -D ACRYBIT_GALLERY="$OUT/gallery" \
  -D ACRYBIT_STILLS= -D ACRYBIT_MESH= -D ACRYBIT_SHOT=OFF reconfigure
idf.py -C firmware/waveshare_p4 app
```

可传入 1–4 个已安装的角色 ID，首位为主角色。每位仅有半身的角色都要加一次 `--upper-only 角色ID`。只有首位是已适配手势的新版明瑾时才加 `--peace .local/user/characters/myoukin/model/peace.png`。仅用小晶测试时改为 `IDS=(acry)`，去掉这两个选项。

`guests.py` 生成 `gallery.bin` 与 `gallery_data.h`。上述命令只构建应用，不写设备。检查 `firmware/waveshare_p4/build/acrybit_p4.bin` 能否放入目标分区，本机为 8 MiB。超限时减少角色数。切回无内置角色构建时，显式清空 `ACRYBIT_GALLERY`、`ACRYBIT_STILLS` 和 `ACRYBIT_MESH`。

## 在电脑上先看效果

- 在仓库根目录执行 `./start.sh start --p4`，本次跳过 USB 连接，在同一工作室里预览。已配置本机模型时可用 `./start.sh start --local --p4` 预加载。要联调实机请去掉 `--p4`。更改启动参数前用 `./start.sh stop` 退出原后台实例。
- 「P4」页复用 320 × 480 设备画布，外框与显示区按实物比例绘制。触控按钮离线也能用。后摄模式在电脑上显示当前场景，校准效果需看实机。输入框和桌面工具位于屏幕外。点「桌宠模式」切到小窗，点设置图标或按 Ctrl + , 返回工作室，全程共用一个窗口和画布。
- 打开仓库内的 `model/prototype.html` 看正面、背面和底部。用实物尺校准一次，再看 1:1 大小。4.39″ Mini 属于另一个定制外壳方案，其主板、开孔和相机排线均不适用于本机。
- [原型配置](../tools/device_simulator/waveshare.json)供桌面、微雪 P4 模拟器和嵌入式导出复用。打开「设备 → 模拟终端与 P4 测试 → 微雪 P4 模拟器」，按实物外框和 RGB565 色阶预览 320 × 480 画面。手机网页和独立终端仍可调整软件输出尺寸。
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

当前原型用 6 Mbaud 串口接收动作参数、设置或可选图传。屏幕用双缓冲，整个写窗口交给 IDF 分块排队，最后一个 DMA 回调才确认完成。独立任务采集后摄。C6 无线和网络 v1 的板端接收仍待验证。

按 [80 MHz SPI 配置](https://github.com/waveshareteam/Waveshare-ESP32-components/blob/3812a4c6146ccba2448695f3df7f24b9d9be1d34/bsp/esp32_p4_wifi6_touch_lcd_3_5/include/bsp/esp32_p4_wifi6_touch_lcd_3_5.h#L250)和 [RGB565 格式](https://github.com/waveshareteam/Waveshare-ESP32-components/blob/3812a4c6146ccba2448695f3df7f24b9d9be1d34/bsp/esp32_p4_wifi6_touch_lcd_3_5/include/bsp/display.h#L11-L20)，全屏像素为 307,200 字节，连续传输至少需 30.72 ms，理论上限为 32.55 帧/秒。合成和刷屏在相邻缓冲区并行，各版本实测见[测试记录](TEST_REPORT.md)。
