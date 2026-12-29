# Acrybit Studio

让 Live2D 和 VRM 角色跟着你动。用摄像头实时表演，录一段动作换个角色回放，也可以把画面送到桌上的 ESP32-P4 立牌。动捕在本机运行，无需账号、云端推理或外接硬件。

[下载最新版本](https://github.com/MyouKin/Acrybit-Standee/releases/latest) · [平台与安装](docs/PLATFORMS.md) · [动作录制](docs/PERFORMANCE.md) · [P4 实机](docs/WAVESHARE_P4_35.md)

## 安装和启动

| 平台 | 在 Release 中选择 | 启动方式 |
| --- | --- | --- |
| Windows x64 | `windows-x64.zip` | 解压，双击 `Acrybit.cmd` |
| macOS Apple Silicon | `macos-arm64.tar.gz` | 解压，运行 `./Acrybit.command` |
| Linux x64 | `linux-x64.tar.gz` | 解压，运行 `./Acrybit` |
| Android | `android-release.apk` | 安装签名包 |
| 浏览器和 PWA | `web-offline.zip` | 解压后用 HTTPS 或 localhost 提供静态目录 |

桌面、Android 和离线网页包都带有人脸、身体、手部识别模型。`web.zip` 在首次动捕时下载所需模型。Live2D 需按许可[单独安装 Cubism 组件](docs/PLATFORMS.md#live2d-自用组件)。首次体验可直接使用自带角色。

## 录下第一个动作

1. 点顶栏角色名，导入 VRM 或 Live2D 模型 ZIP，在「表演」选择「摄像头」或「摄像头含手指」。
2. 点 **实时动捕** 看角色跟随。也可直接点 **录制动作**，授权后从首次识别到有效动作开始计时。
3. 点 **停止录制** 自动存入动作库。点「回放」检查效果，或「导出动作」分享 `.acrymotion`。动作文件不含相机视频、声音或角色模型。

「画面」可调构图、滤镜、背景和[相机校准](docs/CAMERA_CALIBRATION.md)。使用微雪 P4 时，从「P4」连接设备。骨骼、表情和手指效果取决于角色绑定。

## 从源码开发

Linux 在项目根目录运行。其他平台和发布命令见[构建说明](docs/PLATFORMS.md#从源码启动)。

```bash
./start.sh                     # 前台运行，首次自动准备依赖
./start.sh --web --port 8800   # 只用本机浏览器
./start.sh pwa                 # 独立版，http://127.0.0.1:8811
./scripts/test.sh              # 无窗口检查
```

| 目录 | 内容 |
| --- | --- |
| `frontend/` | 共用的 Vue 工作室、动捕、渲染、Web 和 Android |
| `backend/` · `desktop/` | 本机服务、动作库、设备通信与 Electron |
| `firmware/` · `model/` | P4 固件与立牌工业设计 |
| `characters/` · `configs/` | 内置角色元数据与公共配置 |
| `tools/` · `scripts/` · `tests/` | 角色制作、模拟器、构建和验证 |

个人素材、密钥与构建结果留在 `.local/`。升级或换电脑前请[备份和迁移](docs/MIGRATION.md)。

[桌面手册](docs/GUIDE.md) · [制作角色](docs/CHARACTER_CREATOR.md) · [代码结构](docs/ARCHITECTURE.md) · [协议](docs/PROTOCOL.md) · [验证记录](docs/TEST_REPORT.md) · [第三方许可](THIRD_PARTY_NOTICES.md)
