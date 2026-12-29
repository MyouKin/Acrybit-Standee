# Acrybit Studio 安卓 APK 与后续设备编辑

0.3 已有 Capacitor 安卓工程和调试 APK。当前提供独立角色表演、滤镜与构图预览、相机识别、动作录放、系统保存及分享，另有 WCH USB Host 前景送屏。手机实际安装、相机授权及 6 Mbaud OTG 稳定性仍需真机验收。[安装与构建](PLATFORMS.md)和[动作格式](PERFORMANCE.md)介绍现有功能。

以下是后续的设备设置与回传设计。当前 APK 没有开放绑定、NVS 校准写入、P4 后摄回读或板载角色烧写，这些操作仍在电脑完整版中完成。

## 用户流程

1. 手机接微雪 ESP32-P4-WIFI6-Touch-LCD-3.5 带电池版的 **UART** 口。首次打开授权系统 USB 请求，识别到 Acrybit 后选择绑定，之后按系统授权状态重连。无需帐号、局域网或电脑常驻。[微雪官方接口说明](https://github.com/waveshareteam/ESP32-P4-WIFI6-Touch-LCD-3.5#readme)
2. 顶部显示当前板载角色和连接状态。中间是可拖动、双指缩放的 320 × 480 竖屏预览。底部切换角色、画幅、后摄和滤镜。手机横竖屏只改变布局，设备画面始终等比显示，触点扣除留白再映射为板端像素。
3. 日常操作直接看实体屏。打开校准才回传设备 JPEG，可看单独后摄或叠加角色。调整优先显示最新预览，点「写入设备」才保存当前角色与视角的构图和共用后摄。断开后保留手机草稿并明确标记未同步。
4. 明瑾固定半身，比耶为保持开关。其他角色按能力显示全身与半身切换。未接设备时可以导入、检查和导出草稿，隐藏实机操作，避免把本地预览误当作设备确认。

## 先验证串口

微雪[原理图](https://github.com/waveshareteam/ESP32-P4-WIFI6-Touch-LCD-3.5/blob/main/schematic/ESP32-P4-WIFI6-Touch-LCD-3.5-schematic.pdf)标注 CH343P。手机作为 USB Host，优先试用 [usb-serial-for-android](https://github.com/mik3y/usb-serial-for-android) 的 CDC/ACM 驱动。该库列出 CH343，具体手机、数据线与 6 Mbaud 组合仍需验证。[驱动关于高波特率丢包的说明](https://github.com/mik3y/usb-serial-for-android/wiki/FAQ)

先用一个最小 Android 调试界面，按 [Android USB Host 指南](https://developer.android.com/develop/connectivity/usb/host) 声明 `android.hardware.usb.host`，枚举候选、通过 `UsbManager.requestPermission` 请求授权，在工作线程打开串口。按 [serial_p4.py](../backend/protocol/serial_p4.py) 使用 6,000,000 baud、8N1、无流控。检查开关串口时 DTR/RTS 是否让板子复位或唤醒。拔线、拒绝权限或应用退到后台时停止回传并释放连接，前台恢复时重新握手。

| 实验 | 进入下一步的条件 |
| --- | --- |
| 只读识别 | 先等 `P4 READY 2`，核对芯片 ID 和 320 × 480。匹配后发 `ACRPCAP` 和 `ACRPUI?`，收到 `P4 LOCAL` 和角色列表。陌生设备不写设置 |
| 板端操作 | 切换角色、视角、滤镜、动态光效、背景、自动熄屏和明瑾比耶。拔插后 UI 采用板上状态，未确认的写入不自动重放 |
| 预览压力 | 建议用两款目标手机各跑 10 分钟，统计有效帧、CRC 错误、重连、操作延迟、板端 FPS 和手机发热。单独测试电池供电及手机作为主机时的供电表现 |

**性能预算。** UART 8N1 每字节占 10 位，6 Mbaud 理论上限约 600 kB/s。单张 JPEG 上限 98,304 字节，按 6.25 帧/秒持续发送约 614 kB/s，已超出上限。取景从 4 帧/秒开始，上一帧接收完成后再请求，按实测耗时调节，最高约 6.25 帧/秒。优先处理触摸、切换和保存，收起校准即停传。正常播放的目标是板端约 30 FPS，单独记录校准期间的刷新率和手机预览帧率。

如果只有高负载时丢包，先降取景频率并减少 JPEG 大小。如果连握手都不稳定，另建低波特率的固件配置与手机端配套验证，保留桌面当前默认值。现有固件固定 6 Mbaud，手机单端降速无效。C6 无线直连可在后续单独验证。

## 代码边界

当前 [desk.ts](../frontend/src/app/desk.ts) 启动时依赖登录、FastAPI 状态和桌面会话，[sink.ts](../frontend/src/display/sink.ts) 通过本机 WebSocket 的 `/api/host` 连接 Python 串口桥。直接打包现有网页会缺少这些服务。建议按以下顺序拆分，桌面继续使用现有入口。

| 模块 | 具体改动 |
| --- | --- |
| 安卓入口 | 新建 `frontend/mobile/index.html` 和 `frontend/src/mobile/MobileStudio.vue`。独立 Vite 配置使用 `mobile` 为根目录，输出 `frontend/dist-android/index.html`。Capacitor 的 `webDir` 指向 `dist-android`。构建绕开桌面专用的 SDK 拷贝和 review 页面。[Capacitor 接入说明](https://capacitorjs.com/docs/getting-started) |
| 共用设备逻辑 | 在 `frontend/src/network` 定义 `P4Transport`，提供连接、读取面板、切换、预览、校准、保存和断开。桌面适配现有 `sink.ts`，移动端适配原生插件。抽出 [PanelControls](../frontend/src/ui/device/PanelControls.vue)、[P4Calibration](../frontend/src/ui/device/P4Calibration.vue) 和 [PanelMirror](../frontend/src/ui/device/PanelMirror.vue) 对桌面 `desk()` 的依赖，改为注入设备状态与操作 |
| 几何与存档 | 共用 [p4Grid](../frontend/src/calibration/p4.ts)、[角色画幅与导出](../frontend/src/calibration/placement.ts) 和滤镜线协议 ID。将 [scene.ts](../frontend/src/compositor/scene.ts) 的同步文件解析提取为纯函数，避免安卓校准引入人脸跟踪和完整渲染。按芯片 ID、角色 ID、视角保存草稿。文件选择器读写 `acrybit-p4` v1 JSON，限制 64 KiB。[Android 文件选择器](https://developer.android.com/training/data-storage/shared/documents-files) |
| USB 插件 | 在 `frontend/android/app/src/main/java/` 下新增 `P4UsbPlugin`、`P4Session`、`P4Codec`，由 `MainActivity` 注册。处理 USB 授权、单连接读写、长度及 CRC 校验和断开。只向 Vue 暴露有限的设备方法及状态事件，禁止任意串口命令、文件路径和 shell。[Capacitor Android 原生插件](https://capacitorjs.com/docs/android/custom-code) |

首版可将已校验的 JPEG 通过插件按需编码成 Base64 返回，限制为一张在途，解码后立即释放。若实测桥接引发卡顿，再改成仅应用内可读的内存图像通道。预览不落盘、不写日志、不转发。WebView 只加载包内可信页面，外链交给系统浏览器。只看板载后摄无需申请手机相机或麦克风权限。[Android 原生桥安全建议](https://developer.android.com/privacy-and-security/risks/insecure-webview-native-bridges)

## 协议与防误写

沿用 [协议第 5 节](PROTOCOL.md) 和 [板端实现](../firmware/waveshare_p4/main/main.c)。例如前端的 `P4CF` 是主机消息标签，串口实际发送 `ACRPCFG\n` 加 480 字节负载及大端 CRC32。保留一个串口读取者，解析换行状态和定长二进制的混合流。根据 `CFG1`、`V2`、`PV1`、`PV2` 开放功能，单独后摄需要 `PV2`。

**首次接入尤其要保护已有校准。** `ACRPGEO` 只返回当前画幅、测光参数、网格 CRC 和是否已有保存，不能恢复 468 字节网格或原始镜头滑块。现有 `ACRPCFG` 每次都附带共用后摄网格，仅改人物位置也可能覆盖后摄。

1. 首版先读 `GEO`。若手机草稿或导入的同步文件生成的网格 CRC 匹配，可保留后摄继续调人物。没有匹配配置时允许看画面和控制面板，明确选择重新校准后才可替换旧网格，禁止默认值自动下发。
2. 为免导入，建议固件后续增加带能力标记的只读查询，返回当前网格原始字节和 CRC。手机只改画幅时原样带回。要复原所有镜头滑块仍需同步文件或另存源参数。协议、固件、桌面解析与测试一同更新。
3. 临时预览只保留最新值。保存独立排队，先等 `P4 CFG` 成功且 CRC 一致，再查 `GEO` 比较当前角色、视角、坐标、缩放、测光与网格。失败显示未确认，保留草稿。批量保存逐项确认，非当前画幅需切到对应视角才能用 `GEO` 复核。
4. 验收时写入非默认值，临时预览第二组值，断开手机并重启 P4，确认设备画面和读数均恢复第一组值。再切角色验证互不污染。使用同一批 320 × 480 协议样本对比 Python 和 Android 的字节、CRC、超时、断包与重连结果。

## 构建与后续范围

实现阶段在 `frontend` 用 npm 安装同一主版本的 `@capacitor/core`、`@capacitor/android` 及开发依赖 `@capacitor/cli`，锁定版本。执行一次 `npx cap init` 和 `npx cap add android`，配置独立的 `build:android` 脚本后，日常调试构建如下。当前仓库尚未创建这些构建目标。

```bash
cd frontend
npm ci
npm run build:android
npx cap sync android
cd android
./gradlew :app:assembleDebug
```

预期产物为 `frontend/android/app/build/outputs/apk/debug/app-debug.apk`。发布版独立签名，密钥留在仓库外。新增移动构建后仍执行桌面 `./scripts/test.sh`，检查桌面网络协议、画幅与角色能力。该命令不启动界面。[Android APK 构建说明](https://developer.android.com/build/building-cmdline)

**第二阶段**再加手机端离线角色预览和动作编辑。优先支持用户导入的透明立绘及已授权分件，复用现有 WebGL 渲染并实测设备兼容性。可选按 [24 通道动作参数](PROTOCOL.md) 发送，每包 36 字节、30 Hz 时约 1,080 字节/秒。完整 Cubism、官方样例、用户角色、模型权重与私有固件不进入通用 APK。引入 Cubism 前单独核对 [SDK 发布许可](https://www.live2d.com/en/sdk/license/) 和 [样例条款](https://www.live2d.com/en/learn/sample/model-terms/)。

**可选电脑协作**保留电脑上的拆层、模型制作、本地推理和固件构建。早期通过用户选择的同步文件交换设置。后续若要无线联动，另做可撤销配对、限定操作范围的加密通道，只传授权的控制和动作数据。现有本机 `/api/host`、Studio 会话、角色目录与密钥保持本机隔离。手机首版仅管理板上已有角色，新增角色仍走现有桌面导出及烧录流程。
