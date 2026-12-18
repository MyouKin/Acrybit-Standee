# Acrybit 特色屏幕与亚克力立牌做法

**调试基准为[微雪 P4 3.5″ 带电池版](WAVESHARE_P4_35.md)。** 下列屏幕用于对比构图和材料。 看重细长的实体轮廓，试 7.9 英寸长条屏。想让人物浮在桌面布景前，先用黑底手机做一次 45° 反射实验。要让实物真的透过屏幕可见，下面两块透明 OLED 能做发光字和小图案，只有单色。常规彩屏一体板和通用物料见[国内硬件选购指南](HARDWARE_CN.md)。

点击型号看国内商城的实物图和购买入口，点击规格或接法看厂商资料。淘宝、京东或华强北询货时，可直接报「微雪 + 完整型号 + 货号」或「DFRobot DFR0934 带转接板」。保留 HDMI、DSI、Touch、HAT 和括号里的版本号。以下为 2026 年 12 月 15 日查到的单品人民币标价，未计主机、外壳、加工、运费，未核实库存或实机效果。

## 电脑直连与树莓派副屏

| 看实物、购买与货号 | 面板与适用画面 | 接法和另备物料 | 参考价 |
| --- | --- | --- | ---: |
| [7.9inch HDMI LCD](https://www.waveshare.net/shop/7.9inch-HDMI-LCD.htm) · 17916 | 7.9″ 彩色 IPS，400 × 1280，五点触摸。适合长裙全身像和上下分区的字幕 | [电脑 HDMI + USB Touch](https://www.waveshare.net/wiki/7.9inch_HDMI_LCD)，供电不足时按说明外接 5 V / 2 A | [¥379.76](https://www.waveshare.net/left_column/LCD-OLED.htm) |
| [7.9inch DSI LCD](https://www.waveshare.net/shop/7.9inch-DSI-LCD.htm) · 22293 | 7.9″ 彩色 IPS，400 × 1280，五点触摸。已有树莓派时能把主机藏在背面 | [树莓派 DSI](https://docs.waveshare.net/7.9inch_DSI_LCD/)，另备匹配板型的显示排线、主机电源、系统卡。普通电脑的 HDMI 线接不上 | [¥379.76](https://www.waveshare.net/left_column/LCD-OLED.htm) |
| [5.5inch HDMI AMOLED](https://www.waveshare.net/shop/5.5inch-HDMI-AMOLED.htm) · 16103 | 5.5″ 彩色 AMOLED，1080 × 1920，五点触摸。深黑背景适合做反射光源 | [电脑 HDMI + USB Touch](https://www.waveshare.net/wiki/5.5inch_HDMI_AMOLED)，加护框和理线夹。插拔时扶稳电路板，避免压玻璃 | [¥566.61](https://www.waveshare.net/left_column/OLED.html) |
| [10.5inch HDMI AMOLED](https://www.waveshare.net/shop/10.5inch-HDMI-AMOLED.htm) · 21322 | 10.5″ 彩色 AMOLED，2560 × 1600，十点触摸。竖放后适合宽裙摆、双侧饰物与较大的字幕 | [电脑 HDMI + USB Touch](https://www.waveshare.net/wiki/10.5inch_HDMI_AMOLED)，备 5 V / 3 A Type-C 电源接 Power 口，另配宽底座 | [¥999.90](https://www.waveshare.net/left_column/OLED.html) |
| [3.4inch 800x800 LCD](https://www.waveshare.net/shop/3.4inch-800x800-LCD.htm) · 27478 | 3.4″ 圆形彩色 IPS，800 × 800，十点触摸。[显示直径约 87.6 mm](https://docs.waveshare.net/3.4inch_800x800_LCD/)，整板宽高各 115 mm。适合头像相框 | [电脑 HDMI + USB Touch](https://www.waveshare.net/wiki/3.4inch_800x800_LCD)，供电不足时用 5 V / 1 A 接 Power 口。留出方形背板空间 | [¥422.18](https://www.waveshare.net/left_column/LCD-OLED.htm) |

上述 HDMI 成套模块带视频接口，无需另买裸屏转接板。先用系统扩展桌面，把独立浏览器终端移到副屏，调好方向，再把触摸映射到对应显示器。USB 线需支持数据。自定义分辨率和触摸旋转应在装壳前验证。AMOLED 屏体本身不透景，长期展示时可调暗、轮换画面并定时熄屏。DSI 款需要兼容的树莓派和驱动，选购前核对排线针数。有 DSI 接口的 ESP32-P4 也要另查面板时序和初始化支持。

**先检查构图。** 400 × 1280 的长条屏宽高比只有 0.3125。举例来说，裁去空白后裙摆宽度为身高 38% 的立绘，左右各留 10 像素时，人物最多高约 1000 像素，剩余 280 像素可分给发饰、脚边和字幕。圆屏把眼睛和嘴放在中央，240 像素圆内可完整容纳约 169 × 169 的正方形，800 像素圆内约为 565 × 565。

## 可以嵌进透卡、胸针和底座的模块

这四款都需要另配主控、供电和连接线。可用已有的 ESP32-S3 开发板，先跑厂商例程。显示驱动和触摸芯片已在模块上，接入 Acrybit 仍需编写接收和绘制固件。

| 看实物、购买与货号 | 显示效果 | 主控端接法 | 参考价 |
| --- | --- | --- | ---: |
| [0.96inch Transparent OLED](https://www.waveshare.net/shop/0.96inch-Transparent-OLED.htm) · 33163 | 0.96″ 白色单色透明 OLED，128 × 64，显示区 21.74 × 10.86 mm。适合名字旁的发光星点 | [SSD1312，3.3 V，默认四线 SPI](https://docs.waveshare.net/0.96inch_Transparent_OLED/)，改 I²C 需切换焊点 | [¥39.39](https://www.waveshare.net/left_column/OLED.html) |
| [Fermion 1.51″ 透明 OLED](https://www.dfrobot.com.cn/goods-3443.html) · DFR0934 | 蓝色单色，128 × 64，屏片 42 × 27 mm。完全透明区仅 128 × 56，靠排线的 8 行也能点亮 | [SSD1309，3.3 V，随附转接板接 SPI 或 GDI](https://wiki.dfrobot.com.cn/SKU_DFR0934_Fermion_1.51%27%27_128x64_OLED_Transparent_Display_with_Converter_Breakout)，可从 U8g2 示例开始 | [¥169.00](https://www.dfrobot.com.cn/goods-3443.html) |
| [1.28inch Touch LCD](https://www.waveshare.net/shop/1.28inch-Touch-LCD.htm) · 24155 | 1.28″ 圆形彩色 IPS，240 × 240，直径 32.4 mm，支持 RGB565。适合可点按的表情徽章 | [GC9A01 四线 SPI，CST816S 触摸走 I²C](https://docs.waveshare.net/1.28inch_Touch_LCD/)，ESP32 用 3.3 V 供电和逻辑 | [¥99.99](https://www.waveshare.net/left_column/Display.htm) |
| [1.47inch Touch LCD](https://www.waveshare.net/shop/1.47inch-Touch-LCD.htm) · 30499 | 1.47″ 竖向彩色 IPS，172 × 320，约 26 万色，显示区 17.63 × 32.83 mm。适合迷你半身像 | [JD9853 走 SPI，AXS5106L 触摸走 I²C](https://docs.waveshare.net/1.47inch_Touch_LCD/)，选带扩展板版本，核对转接线 | [¥62.62](https://www.waveshare.net/left_column/LCD-OLED.htm) |

透明 OLED 只在亮点处发光，关掉的像素会露出背后的实物。背后放浅色墙面时字可能很淡。可把彩色人物印在亚克力上，屏幕叠在人物旁侧的透明区域，用它显示符号、心情或短词。先垫深灰纸试对比度，排线和转接板藏到不透明底座内。

## 会换画的桌牌和像素灯

| 看实物、购买与货号 | 画面和限制 | 接法和另备物料 | 参考价 |
| --- | --- | --- | ---: |
| [2.53inch NFC-Powered e-Paper (G)](https://www.waveshare.net/shop/2.53inch-NFC-Powered-e-Paper-G.htm) · 35445 | 2.53″ 方形，[425 × 425，黑白红黄四色](https://docs.waveshare.net/2.53inch_NFC-Powered_e-Paper_G/)，有效边长约 45.5 mm。刷新约 18 秒，另计传输时间 | [支持 NFC 的 Android 或 iOS 手机与厂商应用](https://docs.waveshare.net/2.53inch_NFC-Powered_e-Paper_G/mobile-APP/)，贴近并保持到完成。无需常接电源或另购主控 | [¥199.98](https://www.waveshare.net/left_column/e-Paper.htm) |
| [7.3inch e-Paper HAT (E)](https://www.waveshare.net/shop/7.3inch-e-Paper-HAT-E.htm) · 27875 | 7.3″ E6 六色，黑白红黄蓝绿，800 × 480，显示区 160 × 96 mm。全刷约 25 秒且会闪烁，适合每日插画 | [带驱动板的 HAT，经 SPI 接树莓派或微控制器](https://docs.waveshare.net/7.3inch_e-Paper_HAT_E/)，电源与逻辑电平需匹配。厂商建议间隔至少 180 秒，使用中每 24 小时至少刷新一次 | [¥432.28](https://www.waveshare.net/left_column/e-Paper.htm) |
| [RGB-Matrix-P2.5-64x32](https://www.waveshare.net/shop/RGB-Matrix-P2.5-64x32.htm) · 23707 | 全彩 RGB 点阵，64 × 32，点距 2.5 mm，160 × 80 mm。竖装为 32 × 64，适合像素角色或底座灯效 | [HUB75，1/16 扫，VH4 输入 5 V / 2.5 A](https://docs.waveshare.net/RGB-Matrix-Px-64x32/)。另备兼容控制板、排线和独立 5 V 电源，核对信号电平、共地及电源极性，勿从 GPIO 取电 | [¥95.95](https://www.waveshare.net/left_column/Add-on-Misc.htm) |

墨水屏适合从角色画面挑一张静帧，裁剪并减色后更新。紫发、肤色可以先转灰阶，用疏密不同的色点模拟明暗。小字保留纯色。NFC 版由厂商应用刷图，尚未接入 Acrybit。点阵优先画清晰轮廓和两三种表情，原画直接缩小很难认出五官。

## 三种亚克力结构

### 一、可换前片的全身立牌

**另备**一片按屏幕开窗的透明亚克力、一个双槽底座、一片哑黑背板、软垫和固定件。搜「高透亚克力透卡 UV 反印 局部白墨 异形切割 圆角精磨」，可看[上海佳美的透卡样品与工艺](https://www.jmgoods.cn/100.html)，按图询价。

先用硬纸开窗试 7.9″ 条屏或手边的手机。前片只印花框、铭牌和底部遮线区，这些区域加局部白墨，显示窗口保持透明。需要触摸时把操作区切空，避免隔着厚板影响手感。屏与装饰片分槽安装，便于换角色。只在边缘固定，先看斜视时是否挡住发梢、裙摆，再决定是否做永久贴合。开孔以实物和厂商机械图为准。

### 二、黑底画面与 45° 分光片

**另备**一片分光玻璃、一对带软垫的 45° 固定槽、哑黑遮光罩、小布景和稳固底座。先用现有手机和透明亚克力试角度。若看到两层轮廓，再询「提词器分光玻璃 45 度 2 mm 透 70 反 30 背面增透 磨边」。可看[深圳诚隆的提词器玻璃实物与可选规格](https://m.glass.com.cn/szclglass/supplydetail-2468300.html)。下单前让商家注明透射与反射各占多少、镀膜面朝向、含磨边的尺寸和单片打样价。

1. 手机或 5.5″ AMOLED 平放朝上。侧面看，观察者在左，玻璃靠人一端高，远端低。光从下方射到斜片，向左反射到眼睛。小布景立在玻璃后方。
2. 用黑底白字和单向箭头校准朝向，再换人物。一次反射会改变图像方向，根据实际观感调整出图。遮住能被直接看到的光源、系统栏和亮边，调暗布景，直至黑底边界不显眼。
3. 正面平视时，想覆盖 120 mm 高的画面，斜片沿斜面至少要有约 170 mm 净长，即 120 × √2。还需为视角、固定槽和移动余量留空间。先用纸板在坐姿和站姿各试一次再裁片。

看到的是屏幕的平面虚像。透射比例越高越容易看清布景，同等光源下人物的反射可能更淡。反射结构会占桌面纵深，前方玻璃也不具备触摸功能。交互可放在底座按键或电脑上。

### 三、断电也有画面的收藏座

**另备**一块印好角色的异形透卡、一块可拆的 2.53″ NFC 墨水屏和一个非金属卡槽。把屏放在脚边显示日期、心情或对话。预留手机可贴近感应区的空间，先试能否隔着前片刷图。要在夜间看到动态灯光，可改用 0.96″ 透明 OLED 和控制板，这时需要持续供电。

## 给接入端的尺寸建议

按[显示协议 v1](PROTOCOL.md) 的范围规划传输，屏幕的物理像素和网络帧可以不同。以下为设计建议，板端与光学效果都要实测。

| 目标 | 建议做法 |
| --- | --- |
| 10.5″ AMOLED 竖屏 | 系统旋到 1600 × 2560，先传 800 × 1280，再由终端等比放大。若使用 HDMI 直接显示本机窗口，视频输出模式由电脑决定 |
| 圆形屏 | 接收方形帧，显示端裁圆。先检查眼睛和字幕的位置，再验证圆外触摸是否被忽略 |
| 128 × 64 透明 OLED 或 64 × 32 点阵 | 两者短边都小于协议最小值 80。可接收 256 × 128 后分别缩小 2 倍、4 倍，再做单色阈值或 RGB 映射。竖放时相应交换宽高。帧协议不含透明通道，单色发光区域需自行选取 |
| 墨水屏 | 单独设计静帧更新。协议的 8 秒确认超时短于整屏刷新时间，避免保持一个等待墨水屏刷完才确认的实时连接 |

继续开发可参考[从桌面原型到手机与 ESP32](EMBEDDED_PORTING.md)。请分别记录主机输出尺寸、实际可视面积、刷新耗时、供电和触摸结果，便于比较装壳前后的差异。
