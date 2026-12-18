# Acrybit 开发约定

- 桌面启动入口是 `./start.sh`。Python 3.12 用 uv 和根目录的锁文件，Node 用 frontend/package-lock.json。源码采用 UTF-8。模型制作环境独立，日常启动不得导入 torch 或启动制作工具。
- `backend/persona` 读取角色包，`storage` 独占 SQLite 与密钥，`llm` 只通过 Provider 请求推理，`behavior` 校验行为和曲线，`speech` 返回音频与转写，`perception` 负责离线标定，`protocol` 管理帧、配对与事件。FastAPI 在 main 组装路由，阻塞代码放入线程或独立进程。
- `frontend/src/network` 定义 HTTP、增量事件和设备连接。界面从公开接口拿数据。motion 只处理姿态与能力，avatar 封装 Cubism 与测试绘制。camera 与 calibration 提供图像和校正，audio 提供真实播放时钟，compositor 统一出帧，display 负责限频编码。禁止视图直接访问 Cubism 内部数据，禁止模拟器引用宿主画布。
- `desktop` 只负责 Electron 生命周期、窗口和权限。沙箱、上下文隔离、IPC 发送方校验必须保留。只允许本机可信页面请求摄像头或麦克风。设备服务不得提供 Studio、角色、密钥或文件系统接口。
- `characters` 只提交可公开的元数据与内置测试角色。用户素材、SDK、模型、校准、日志、密钥及截图仅保存在被忽略的本机目录。官方样例与 SDK 需要使用者明确接受条款。不得提交生成的专有资源或依赖第三方镜像获取 Core。
- `tools/character_creator` 只按显式命令导出独立角色包。`tools/device_simulator` 只通过 docs/PROTOCOL.md 的网络协议收发。两者均不依赖桌面私有实现。
- Python 文件和线协议字段用 snake_case，TypeScript 变量用 camelCase，Vue 组件用 PascalCase，模型 ID 保持原值。接口变更同步更新协议文档、类型和测试。
- 验证使用 `./scripts/test.sh`，图形检查使用 `./scripts/test.sh --gui`。依赖、运行方式和验证边界见 README、docs/TEST_REPORT.md。实际设备、测试替身和未经验证的能力要分开记录。
- 每次完成调试后向用户提供本机启动、查状态、停止命令，并说明是否留有运行中的实例。当前 P4 联调用 `./start.sh start --local --p4`、`./start.sh status`、`./start.sh stop`。
