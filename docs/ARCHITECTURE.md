# Acrybit 桌面结构

工程由一个本机 API 进程、Electron 桌面窗口和按需启动的工具组成。网络推理、语音、图像编码和模型制作都在渲染循环外。首屏只需要后端、静态前端和一个可用角色。启动本身不申请麦克风、摄像头或 GPU 推理模型。

[微雪实机](WAVESHARE_P4_35.md)另有本机 USB 分支。桌面按需渲染固定大小的透明前景与取景网格。DisplayHub 将它们交给单槽队列，serial_p4 在线程中编码并检查回执。板端 camera.c 在第二核接收 CSI，panel.c 完成取景、透明度混合与触摸控件，main.c 负责串口、触摸和分条刷屏。原始后摄帧留在设备内存。

## 一次交互经过哪些模块

```text
用户输入 / 点击 / 设备事件
             │
             ▼
  desk.ts ───┬── HTTP ──► FastAPI ──► Persona / SQLite
             │                 │             │
             │                 └────► Dialogue + Provider
             │                             │
             ◄────── 文字增量 + 已校验行为 ──┘
             │
             ├── 分句合成 ──► Web Audio ──┐
             ├── Motion Controller ◄─────┤
             │          ▲                │
前摄 Worker ──┤          │                │
             ▼          ▼                ▼
后摄 / 视频 → WebGL 校正 + 独立角色画布 + 字幕 → 统一合成画布
                         │                       │
                      AvatarPose           DisplaySink
                         │                       ▼
                         │                编码 Worker
                         └───────► WebSocket Hub ◄─┘
                                       │   ▲
                                       ▼   │
                             独立显示终端 / 触摸回传
```

| 模块 | 输入与输出 | 主要实现 |
| --- | --- | --- |
| Persona 与存储 | 惰性角色包、编辑资料 → 角色能力、独立历史和手工摘要 | [packs.py](../backend/persona/packs.py)、[store.py](../backend/storage/store.py) |
| Perception | MediaDevices、文件、模拟点、录音、触摸 → 帧、在场与位置、待确认文本 | [camera](../frontend/src/camera)、[speech.ts](../frontend/src/audio/speech.ts) |
| LLM Provider | 配置、角色指令、近期对话与结构化状态 → 字符串流 | [providers.py](../backend/llm/providers.py)、[local.py](../backend/llm/local.py) |
| 行为生成 | 模型输出或语义规则 → 情绪、意图、语音样式、可选关键帧 | [dialogue.py](../backend/llm/dialogue.py)、[behavior](../backend/behavior) |
| 动作控制 | 行为、跟随、音量与模型量程 → 归一化姿态、参数和权重 | [controller.ts](../frontend/src/motion/controller.ts)、[pose.ts](../frontend/src/motion/pose.ts) |
| Speech | 短句 → WAV，短录音 → 可编辑文字，播放信号 → 开口和口形 | [engine.py](../backend/speech/engine.py)、[speech.ts](../frontend/src/audio/speech.ts) |
| Avatar | model3 及本机资源或立绘 → 透明画布、能力表、碰撞区 | [avatar.ts](../frontend/src/avatar/avatar.ts)、[cubism.ts](../frontend/src/avatar/cubism.ts) |
| Background | 后摄、视频、标定与观察点 → 校正后的背景 | [scene.ts](../frontend/src/compositor/scene.ts)、[calibration](../frontend/src/calibration)、[calibration.py](../backend/perception/calibration.py) |
| 合成 | 背景、基座、角色、光影、字幕、调试 → 带时间戳的当前画面 | [stage.ts](../frontend/src/app/stage.ts) |
| DisplaySink | 合成帧或姿态 → 可协商的二进制帧或 JSON → 输入事件 | [sink.ts](../frontend/src/display/sink.ts)、[protocol](../backend/protocol)、[模拟器](../tools/device_simulator) |

工作室组件只依赖应用状态和公开方法。角色加载器封装所有 Cubism 类型，动作层和嵌入式端无 SDK 依赖。设备终端是另一份静态程序，只能使用 [协议 v1](PROTOCOL.md)。制作 CLI 不需要正在运行的桌面进程，和后端共用数据校验、算力门限及本地服务适配。主后端不导入 Torch 或 PSD 工具。

## 从启动到关闭

1. [start.sh](../start.sh) 检查锁文件和本地环境标记，初次安装或源码更新才触发相应构建。[launch.py](../backend/launch.py) 预绑定随机回环端口，启动 Uvicorn。Electron 接收一次性运行凭据和本次 origin。默认不会对外监听。
2. [桌面主进程](../desktop/main/index.cjs) 管理单实例、透明支持、窗口边框、置顶、全屏、快捷恢复及终端窗口。[preload](../desktop/preload/index.cjs) 只允许指定窗口操作，IPC 验证发送方。应用和终端均开启 sandbox 与 context isolation，禁用 Node Integration。终端使用独立分区，不授予媒体权限。安全基线参考 [Electron 安全指南](https://www.electronjs.org/docs/latest/tutorial/security)。
3. 前端用 `GET /api/state` 读取设置、可用组件和角色摘要。只在新角色成功加载后释放旧实例。无法启动所选角色时保留文件并回退程序化角色。可选 SDK 在 `.local/sdk` 单独构建并经认证的本机接口载入。状态文件不依赖前端构建产物。
4. Electron 退出或收到终止信号后，后端关闭局域网入口、组件安装器、制作子进程、本机 llama-server 和数据库。设备、录音和 Worker 在切换源或卸载时释放。应用只终止自己创建的子进程。

## 角色、流式推理与中断

角色库扫描随附配置、许可样例和用户目录。导入先验证相对路径、大小、类型、图像和模型引用，再原子移入角色库。MOC3 交给 Cubism Core 检查。上传一个 ZIP 时只读允许的静态内容，不执行脚本。首次导入同一张原图按文件摘要复用进度。完整 ZIP 有独立 ID，不与原角色共享记忆。人设和动作编辑保存在 SQLite，不修改来源文件。

聊天输入包括人设、手工记忆、可容纳的近期对话、当前状态、情绪、姿态摘要、输入事件及实际模型参数。服务只收到必要的能力摘要，不向其发送 SDK、贴图或视频。外部服务默认不附加观察者位置与场景摘要。允许时附加结构化位置、在场和场景类型。程序不会把前摄作为图片发送给聊天服务。

后端解析 OpenAI 风格 SSE 和 Ollama NDJSON。普通聊天先逐步输出可见文本，再尝试读取分隔符后的 JSON。对前端始终使用逐行 JSON，`delta` 是可显示文字，`warning` 是可恢复错误，`behavior` 是验证后的整体反应，`done` 表示本轮结束。缺少动作数据时用语义行为补足。完全无有效文本时本机托管模型可做一次简短重试，外部聊天失败不会自动重投。已收到的部分回复不会被演示内容覆盖。工作室的独立动作生成允许一次结构纠错，再退回可用的程序化动作。故使用计费模型时，一次动作工坊操作可能有两次生成请求。

语音按句合成，长段落有长度上限。未完成第一句合成时渲染和文字仍在运行。Web Audio 通过 `currentTime` 安排相邻缓冲，限制预排时间，分析实际 PCM 的 RMS、带宽分布和快起慢落包络。`AudioMotionProvider` 输出强度、嘴形及播放时间。字幕在有语音时按当前句进度推进，没有可信音素标记时不假装逐字精准。较晚收到的语音样式只影响尚未合成的部分。语音关闭、失败或超时后仍可显示文字和动作。静音时取消本轮剩余朗读，后续流式片段只更新字幕。短录音支持点按或按住 F2，两种方式都只追加到当前草稿，转写不会自动发送。打断会取消请求、停止已安排的音源、清空句队列及待播动作。

## 姿态、动画层与冲突规则

每帧从中立姿态计算目标。方向采用 -1 至 1，眼口开合、呼吸和强度为 0 至 1。`parameter_map.json` 把语义轴映射到模型 ID。映射按默认值两侧分别缩放，避免假定范围对称。调试页可以查看实测上下界、当前值、部件、碰撞区和物理。模型缺少的轴保持不可用。

| 层 | 写入与混合 |
| --- | --- |
| 基础与待机 | [待机控制器](../frontend/src/motion/idle.ts) 让角色短暂看向别处再回到注视点。吸气略快于呼气，每次换气小幅改变周期。眨眼先快速闭合、短暂停留，再缓慢睁开。单眼眨眼时暂停自动眨眼 |
| 情绪和状态 | 调整眼眉、嘴形、歪头和身体，考虑倾听、思考、说话、互动、睡眠和离场 |
| 语义动作 | 动作按开始时间、持续时长和优先级混合。强交互抢占低优先级动作 |
| 追踪 | 眼神先到，头和身体依次跟随。指定注视方向的动作期间减少指针影响，追踪丢失后平滑回中 |
| 语音 | 实际发声期间接管开口轴，结束后用 180 ms 交还给原生动作。频带轻微影响嘴形，能量影响点头幅度 |
| 动态片段 | 按模型原生单位插值，支持叠加和绝对值。约 120 ms 淡入、180 ms 淡出，不能挤占正在讲话的开口轴 |
| 手动参数 | 显式调试优先，限制在安全范围，离开调试页释放。保护开关保持只读 |
| 原生动作和物理 | 还原中立值并写入控制器姿态，交给 Cubism 混合有关键帧的参数。缺省淡入淡出的短动作按时长缩短过渡，保留模型显式指定的时间。表情在动作上独立交叉淡化，收尾用 380 ms。处理打断、口型、凝视和手动参数后再求物理、Pose 和模型，最后绘制 |

`idle / listening / thinking / speaking / reacting / sleeping / user_absent` 由实际播放、输入、动作和观察状态决定。控制器用带速度状态的弹簧平滑语义轴和最终参数。打断时清掉目标队列并保留当前位置和速度，原生播放的残留值单独淡出。单步最大时长 80 ms。每帧不保存叠加后的姿势，防止物理或呼吸偏移累积。

[动作校验器](../backend/behavior/motion.py) 要求 350–8000 ms、1–24 条曲线、每条 3–24 个关键帧，总数至多 256。起点和终点分别为 0 和完整时长，回到中立值。相邻帧间隔至少 40 ms。拒绝非有限数、越界、重复覆盖、受保护部件、未知或固定轴。速度以实际参数跨度归一，普通轴每秒最多 4 个跨度，眼睑开放轴最多 10 个。调速、保存、导出时重新校验，前端播放前复查角色匹配。模型不需要逐帧推理。

## 渲染和算力分配

- 有 320 × 480 帧订阅时，宿主按编码节拍另行合成设备画面。两次合成复用同一帧的角色透明缓冲，角色控制器与 Cubism 只推进一次。背景先等比覆盖，人物按[构图函数](../frontend/src/compositor/framing.ts)绘制。全身按脚底对齐，上半身按头顶对齐。设备字幕独立分页，点击用最近一次设备构图反算。视角通过[协议](PROTOCOL.md)双向同步。
- 主画布跟随窗口 CSS 尺寸，设备像素比上限 2，最长边上限 2048。背景单独进 WebGL 变换。角色透明缓冲按物理像素对齐后叠加，避免背景透视拉伸人物。字幕和可隐藏诊断信息在最终合成层绘制。场景细节见 [相机标定](CAMERA_CALIBRATION.md)。
- 正常用 requestAnimationFrame 驱动。外部设备有需求时才关闭宿主后台节流。如超过 85 ms 没有收到绘制回调，空闲时用约 20 Hz 计时器维持输出。远端断开后恢复。该方式不能保证驱动或系统冻结时持续渲染。
- 只在有订阅且到达发送间隔时创建 ImageBitmap，通过可转移对象交给 OffscreenCanvas Worker。每次只编码一帧，拥塞时跳过，下一次取最新状态。服务器与终端一起限制等待帧。姿态通路无需图片编码。设备触摸先移除留边，再映射回逻辑画布。
- [手机终端和选屏模拟器](../tools/device_simulator) 运行在独立会话，复用同一套 WebSocket 接收、解码和统计。预览端的设备档位、限速、换算和各种屏幕的视觉近似只在本地处理。桌面编码 Worker 和虚拟机导出器共用纯字节编码函数。[微雪板卡参数](../tools/device_simulator/waveshare.json)只包含固定硬件信息与模拟目标。页面无法调用编译器、esp-emu 或 QEMU。虚拟机只由用户在命令行显式启动。
- 识别、合成和 OpenCV 工作在后端线程。Whisper / SenseVoice 和本地 TTS 用 CPU，按需加载。可选的 GGUF 服务和制作重任务通过本地文件锁互斥。本机模型按文件体积、上下文和投影估算预算，GPU 模式额外预留 2800 MiB。GPU 0 显存不足、无法读取或明确选择 CPU 时，在系统内存可以承担完整模型且额外保留 8704 MiB 的条件下改用 CPU。使用 0 层 GPU 卸载并禁止 CUDA 可见设备。内存不足会跳过启动。模型闲置约 180 秒或内存紧张时主动卸载。配置外部服务时无法代管它的资源。更多限制见 [制作与共享 GPU](CHARACTER_CREATOR.md#共享-gpu)。

## 本机接口和数据

除 `/health`、静态网页、会话交换和隔离的终端网关，应用 API 需要 HttpOnly、SameSite=Strict 的本机会话和合法来源。密钥由用户直接填写后提交，后台按用途、Provider 和精确服务地址分开保存，读取设置只返回存在标识。SQLite 采用 WAL、权限 0600。它是本地明文存储，不能抵御能读取该用户文件的进程。请勿发布数据库、会话链接、配对码或带有个人素材的 `.local` 目录。

| 接口 | 用途 |
| --- | --- |
| `/api/state`、`/api/settings`、`/api/visuals` | 引导、设置、视觉标定。仅保存可安全恢复的背景模式 |
| `GET /api/models`、`POST /api/models` | 前者重新扫描本地可用 GGUF，后者仅在用户点击后携带该服务的凭据查询模型列表，不修改配置 |
| `/api/characters/{id}` 及 `history`、`asset` | 人设、记忆、历史清理、受限角色文件 |
| `/api/import`、`/api/creator/{id}` | 角色导入，规划、制作、暂停。`layers` 接收 PSD，`archive` 返回本机工程 ZIP，`review` 列出已检查的姿态，`poses` 与 `poses/{id}` 提供总览和单帧 |
| `/api/characters/{id}/chat`、`speech`、`/api/transcribe` | 对话增量、WAV、短录音转写 |
| `/api/motion`、`adjust`、`export`、`/api/characters/{id}/motions` | 生成、验证、重定时、motion3 和角色专属片段 |
| `/api/calibrate`、`/api/compute`、`/api/components` | 棋盘格计算，资源采样和卸载，允许列表中的组件 |
| `/api/display`、`/api/display/rotate`、`/api/lan`、`/api/host` | 宿主输出、换码、外部接入、受信任宿主 WebSocket |

开发时从 [FastAPI 路由](../backend/main.py)、[前端契约](../frontend/src/network/types.ts) 和 [测试](../tests) 一起核对接口。ESP32 或手机只实现 [设备协议](PROTOCOL.md)，不使用以上私有应用接口。
