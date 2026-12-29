# 桌面使用手册

[快速开始](../README.md) · [动捕与录放](PERFORMANCE.md) · [下载与构建](PLATFORMS.md) · [设备联调](WAVESHARE_P4_35.md)

## 安装和启动

在项目目录打开终端，执行一条命令。

```bash
./start.sh
```

已有安装只需再次执行同一命令。想从文件管理器启动，可运行一次 `./scripts/setup.sh --launcher`，再双击项目目录的 `Acrybit.desktop`。移动目录后重新生成快捷方式。首次运行联网安装项目内依赖和构建前端，后续在不更换依赖的情况下可离线使用本机资源。

- 已测试 Ubuntu 24.04 x86_64、X11。需要可用图形桌面、WebGL 2、Bash、curl、tar、xz 和 Python 环境。Python 3.12 由 uv 管理。若找不到 uv，会尝试通过 `python3 -m venv` 和 pip 安装到项目内。若没有 Node 24+ 和 npm，会校验并解压本地 Node 26 LTS。无需全局 npm 安装，不更换 CUDA 或驱动。
- 初始无需密钥。离线演示用规则驱动对话和动作。全新环境未装 SDK 时使用「小晶」，它是程序化测试角色。已装官方组件且没有保存过角色选择时，默认使用虹色茉央，可切换桃濑日和。已有用户目录会优先恢复上次的角色和对话配置。
- 如 Electron 无法显示，也可 `./start.sh --web`，用本机浏览器打开终端打印的私有链接，按 Ctrl+C 关闭服务。链接包含本次登录凭据，请勿分享。桌面置顶、系统透明和窗口控制需要 Electron。
- 资源按需安装。聊天、动作、摄像头、语音和角色制作可以单独使用。整套拆层环境只在制作时需要。

### Ubuntu 终端提示 `SUID sandbox helper`

[Ubuntu 24.04 的 AppArmor 规则](https://documentation.ubuntu.com/release-notes/24.04/#unprivileged-user-namespace-restrictions)可能让同一个 Electron 程序在编辑器和普通终端表现不同。遇到这一限制时，直接用 `./start.sh`。启动器会检查系统安装的 [Chrome 或 Chromium 沙箱助手](https://chromium.googlesource.com/chromium/src/+/main/docs/security/apparmor-userns-restrictions.md)，在 `.local/electron` 准备运行目录，前台与后台启动共用这个选择逻辑。无需修改系统配置或 npm 文件权限。

若本机没有可用的系统助手，可用 `./start.sh --web` 在浏览器启动。不要给项目里的可执行文件手动授予 root 权限，或关闭 Chromium 沙箱。

## 快捷操作与窗口

以下快捷操作供桌面版使用。

| 快捷操作 | 效果 |
| --- | --- |
| 拖动上方空白区 | 移动立牌 |
| Ctrl + , | 在工作室和桌宠模式间切换 |
| Ctrl + K | 定位到输入框 |
| Ctrl + H | 隐藏或恢复界面，也可右键恢复 |
| 按住 F2 | 在立牌内录音，松开转写。按 Esc 取消，失去焦点时取消按键录音 |
| F11 | 进入或退出全屏 |
| Esc | 按当前状态退出浮层、恢复界面、打断或退出全屏 |
| 点击角色或发送新消息 | 打断当前回复并做出新反应 |

选择「更多 → 切换为桌宠」打开小窗，点桌宠上方的设置图标或右键回到工作室。两种模式共用同一画布，分别记住窗口位置和大小。「P4 → 桌宠窗口设置」可恢复 320 × 480 或自定义窗口尺寸。手机网页与独立终端的宽高、格式和帧率在「P4 → 画面输出与帧率 → 软件终端输出」调整。实机和硬件模拟器始终使用微雪 P4 的 320 × 480 画幅。

## 获取可选组件

普通使用直接打开「更多 → 组件管理」，可随时取消并重试。从某项功能进入组件页时，对应安装项会排在最上面。终端批量配置可用下列参数。`./scripts/setup.sh` 不加参数只准备桌面运行环境。

| 参数 | 用途 |
| --- | --- |
| `--tracker` | MediaPipe 人脸、身体与手指追踪，支持前摄跟随和动态视点 |
| `--speech` | 中文 MeloTTS、日文 Open JTalk、Whisper tiny |
| `--small` | 本机 Whisper small，支持中日语 |
| `--sense` | SenseVoice，中文优先 |
| `--binder` | 已有 See-through PSD 或 PNG 分件的 CPU 绑定 |
| `--creator` | 单张立绘自动拆层、绑定和工程导出，包含上一项，建议预留 25 GiB |
| `--embedded` | EL2D Lite 转换和主机 C 测试，需要 CMake、CTest、Make、C/C++ 编译器 |
| `--launcher` | 只在本目录生成快捷方式 |

### 官方 Live2D 组件

请先阅读 [SDK 下载页](https://www.live2d.com/en/sdk/download/web/)、[Core 许可](https://www.live2d.com/eula/live2d-proprietary-software-license-agreement_en.html)、[Framework 许可](https://www.live2d.com/eula/live2d-open-software-license-agreement_en.html)、[免费素材许可](https://www.live2d.com/eula/live2d-free-material-license-agreement_en.html) 和 [样例条款](https://www.live2d.com/en/learn/sample/model-terms/)。同意后可在组件页勾选并安装，或显式执行以下命令。

```bash
./scripts/setup.sh --demo --accept-licenses
```

安装器只从 Live2D 官方获取固定的 Cubism SDK for Web 5 R5，校验 SHA-256，在 `.local/sdk/source.json` 登记来源、版本和许可。首次导入自有模型时若缺 SDK，角色会先保存。完成组件安装后，如未切换到其他角色或发起互动，自动载入刚导入的模型。若已有官网下载的原始 R5 压缩包，可以在桌面环境准备完毕后执行以下命令，然后重新启动。

```bash
.venv/bin/python scripts/setup_demo_models.py --accept-licenses --archive "$HOME/Downloads/CubismSdkForWeb-5-r.5.zip"
./start.sh
```

样例与 SDK 保留在本机。不要将它们提交到仓库、随源码分发或未经许可用于设备销售。请参阅 [第三方说明](../THIRD_PARTY_NOTICES.md)。

## 如何选择推理方式

| 方式 | 需要准备什么 |
| --- | --- |
| 离线演示 | 无需下载，适合先体验点击、口型、动作和终端。自由回答能力有限 |
| 本机模型 | 已有 llama-server 和 GGUF。发现后用下拉框选择，首次对话时启动，闲置约三分钟卸载。可在工作室手动卸载 |
| Ollama | 已运行的服务，常用地址 `http://127.0.0.1:11434`，通过 [模型列表](https://docs.ollama.com/api/tags) 选已安装的模型 |
| llama.cpp | 已运行的 [llama-server](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md)，如 `http://127.0.0.1:8080/v1` |
| OpenAI 兼容 | 填有版本前缀的 Base URL、模型名和所需凭据。也可一键填入 [LM Studio 本机地址](https://lmstudio.ai/docs/developer/openai-compat/models) `http://127.0.0.1:1234/v1` |

本机模式会寻找 PATH 中的 `llama-server` 或 Linux 上已有的 LM Studio 运行组件，扫描 `.local/models` 和 `~/.lmstudio/models`。需要指定其他目录时使用以下环境变量，值须替换为实际路径。配置后在「对话设置」点「重新查找本机模型」。没有自带 GGUF。

```bash
ACRYBIT_LLAMA_SERVER=/path/to/llama-server ACRYBIT_MODEL_DIR=/path/to/gguf ./start.sh
```

读取外部列表由用户点击触发，仅访问相应服务的[模型列表](https://platform.openai.com/docs/api-reference/models/list)，不进行对话，不追随重定向。列表查询和推理都会使用该地址配置的凭据。列表可能包含非聊天模型。未实现列表接口的服务仍可手填。更换地址会清空尚未保存的密钥输入。外部模型会收到人设、记忆、近期对话、动作能力和必要交互状态。可独立控制观察位置和场景类型摘要，不向聊天模型发送摄像头画面。外部 TTS 会收到朗读文字。若使用计费服务，请留意动作工坊的无效片段最多会再请求一次纠错，语音按句分次请求。

**共用显卡时**，先用 4096 上下文。本机推理和拆层任务互斥。工作室显示可用内存和 GPU 0 的空闲显存。加载本机对话模型时优先使用 GPU，显存不足且系统内存有余时自动改用 CPU。也可在「对话设置」勾选「本机对话仅用 CPU」。两者都不够时回退离线演示，运行中余量过低时卸载本应用启动的模型。该机制不能保证应对其他进程突发的全部资源请求。自行启动的 Ollama、LM Studio 服务和其他进程不受 Acrybit 控制。详细阈值见 [制作指南](CHARACTER_CREATOR.md#共享-gpu)。

## 数据和隐私

| 位置 | 内容 |
| --- | --- |
| `.local/user/characters` | 本机导入的角色和运行资源 |
| `.local/user/acrybit.sqlite3` | 设置、历史、记忆、校准、动作以及按服务地址隔离的密钥。权限 0600，未做数据库加密 |
| `.local/user/creation` | 工作室制作记录、工程和 ZIP |
| `.local/user/window.json`、`.local/user/electron` | 窗口和浏览器配置 |
| `.local/sdk`、`.local/demos`、`.local/models`、`.local/creator` | 本机可选资源和 CLI 制作目录 |
| `.local/logs`、`.local/checks`、`.local/exports` | 日志、验收截图和导出物，可能含个人素材 |

用户目录可用 `ACRYBIT_HOME` 更改。迁移前退出应用，再完整备份用户目录，保护好其中的密钥和对话。将私有文件留在忽略目录，避免上传大模型或官方素材。默认不持续录音，不录制原始摄像头画面。相机、麦克风只在主动启用后采集，可点立牌上的关闭按钮同时释放。手动截图、主动保存的棋盘样本、导出的工程和开启终端后显示的背景由你控制。

桌面服务只监听回环。手动开启局域网才会在独立端口提供终端网页和 WebSocket。局域网使用明文和一次会话的持码配对，画面可能包含后摄环境和字幕。不要暴露到公网。换码能断开客户端，重新启动后不会自动打开外部接入。

## 常见问题

| 现象 | 排查顺序 |
| --- | --- |
| 首次运行卡在下载 | 在终端运行 `./scripts/setup.sh` 查看失败项。检查网络、可用磁盘和 npm、PyPI、Electron、GitHub 官方源连通性。组件日志是 `.local/logs/install-*.log`。中断后重试，已有校验通过的下载可复用 |
| 没有图形窗口 | 使用当前已登录的普通桌面用户。检查 DISPLAY 或 Wayland 图形会话、Electron 依赖、应用沙箱和 WebGL 2 是否可用。可用 `--web` 先排除窗口层问题。不要以 root 启动或禁用沙箱 |
| 只看到小晶或静态立绘 | 检查组件状态与角色类型。Live2D ZIP 应含一个 model3 和其引用的 moc3、贴图、物理、动作等相对路径，Linux 区分大小写。完整版限 1024 个文件、解压后 256 MiB，独立版见[导入限制](PERFORMANCE.md#选择角色) |
| 有回复但没有声音 | 检查小喇叭、系统输出设备和本地语音组件。用「应用并试听」看能量表，再确认角色有可映射的开口轴。纯汉字日文可改为固定日语 |
| 回复退回演示 | 检查模型是否已选、Base URL 和上下文，确认模型能直接输出可见文字。共享 GPU 时先检查空闲内存。空白、断流和鉴权失败会显示提示 |
| 摄像头黑屏、透明无效 | 关闭其他占用程序，降低采集规格，检查当前设备与系统权限。透明挂件需无边框和合成器，X11 不支持时回退普通显示。缺少相机可改用视频和模拟点 |
| 终端连不上 | 先在「P4 → 模拟终端与 P4 测试」打开独立模拟终端。手机与电脑在同一可信局域网，选对网卡并重新扫码。检查访客网络隔离和防火墙。先试 JPEG，原始 RGB565 很耗带宽 |
| 制作停止 | 原立绘可继续用。查看对应任务的 `status.json` 和 `local.log`。内存恢复后点继续。已有原始 PSD 时优先用轻量绑定路径 |
