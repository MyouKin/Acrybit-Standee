# Acrybit 0.4 · 在不同设备使用 Studio

桌面、浏览器、PWA 和 Android 共用同一套 Web Studio。点顶栏角色名切换或导入角色，用「表演」跟拍、录制和回放，在「画面」调背景和滤镜。Live2D 与 VRM 使用同一套操作和 320 × 480 的预览画幅。[模型能力与动作交换](PERFORMANCE.md)

## 选择入口

| 入口 | 适合的用法 | 设备连接 | 本地数据 |
| --- | --- | --- | --- |
| Linux、Windows、macOS 桌面完整版 | 从「更多」进入对话、人设、语音、场景、组件或桌宠 | 后端连接已绑定 P4，可校准后摄、接收本机 VMC、开启局域网显示 | `.local/user`，可用 `ACRYBIT_HOME` 指定 |
| 本机浏览器完整版 | 用浏览器访问同一服务，保留编辑功能，系统窗口操作需 Electron | 同一套后端和 USB，支持的浏览器可用 WebXR | 与桌面共用 |
| 静态网页或安装后的 PWA | 脱离电脑打开模型、表演和分享动作 | 支持时可用 WebXR、Web Serial | 当前站点的 IndexedDB |
| Android APK | 独立使用，可调用系统保存与分享 | 摄像头和实验性 USB Host 直连 | 应用私有 WebView 数据及另存的文件 |

各端在「画面 → 校准」都可以切换视角补偿、拖动四角、调整几何、镜头视场角、前摄和观察点。使用「网格」或「棋盘」即可离线试调。

独立版无需 Python 服务，按设备能力显示「P4」入口。OpenCV 棋盘格解算、实机回传和写入、桌宠、对话及 VMC 接收需要完整版。角色副本和动作库不会跨设备自动同步，可通过 `.acrymotion` 交换动作。当前不含 iOS 构建。若只需要手机显示电脑画面，可用[局域网终端](PROTOCOL.md)。

## 使用现成包

- 桌面归档解压到本机可写目录。Linux x64 运行 `./Acrybit`，Windows x64 运行 `Acrybit.cmd`，Apple Silicon 运行 `./Acrybit.command`。启动器附加 `--web --port 8800` 可只运行本机服务。保留整个目录结构。升级前备份自己的 `.local`，切勿把它发给别人。
- 便携版包含 Python、Electron、前端和本机服务。首次无需模型权重。画面需要 WebGL 2。Release 版预装三种动捕模型，安装获准的 Live2D 组件需要网络及 curl。语音与角色制作环境以 Linux 源码版为准。桌面包未经平台签名或公证，实际运行仍受系统策略约束。
- `Acrybit-0.5.0-web.zip` 为轻量网页，第一次开启相机时按需下载识别组件。`Acrybit-0.5.0-web-offline.zip` 自带脸、身体、手部的三个识别文件，适合网络不便或希望离线使用的设备。解压后发布到 HTTPS 静态站点或使用本机 HTTP 服务器，目录内各文件保持相对位置。以 `file://` 打开不支持安装和可靠的离线缓存。
- 在目标浏览器打开网页，等到「更多」底部显示「离线就绪」，选择「安装到此设备」或浏览器菜单里的「添加到主屏幕」。离线前点顶栏角色名，选择「在此设备保留当前角色」。轻量版还需在联网时先启用所需的相机识别功能。清除站点数据、改变站点端口或卸载应用会影响本地保存的内容，重要片段先导出。详见 [PWA 安装条件](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable)。
- `Acrybit-0.5.0-android-release.apk` 为签名版，支持 Android 侧载。系统最低 API 24，目标 API 36，还需要支持 WebGL 2、ES 模块和 Worker 的现代 Android System WebView。只有开启相机或主动连接 USB 才请求对应权限。调试版和发布版签名不同，安装前请导出动作。

## 从源码启动

Linux 在项目根目录操作。后台桌面、前台本机网页和独立 PWA 可以分别启动。使用实体屏时只让一个进程占用 UART。

```bash
./start.sh start                 # 桌面，自动连接已绑定的 P4
./start.sh status
./start.sh stop
./start.sh start --local --p4    # 可选，预加载本机推理并跳过实体 USB
./start.sh --web --port 8800     # 前台，打开终端打印的私有登录链接
./start.sh pwa                   # http://127.0.0.1:8811，前台
```

前台服务用 Ctrl+C 退出。完整版链接携带一次会话凭据，请勿转发。在本机浏览器完整版选择「更多 → 打开独立版 Studio」进入 `/studio.html`，可从已登录的本机服务读取角色库和 SDK。使用这些资源时需保持服务运行。只需独立 PWA 时，固定使用相同主机和端口便于找回动作库。

跨系统源码构建需要 Python 3.12、[uv](https://docs.astral.sh/uv/concepts/python-versions/)、Node 24 或更新版及 npm。在命令行把 `python` 换成当地 Python 3.12 命令。Linux 当前项目可先 `source scripts/env.sh`，再用 `.venv/bin/python`。脚本读取根目录的 `uv.lock` 和 `frontend/package-lock.json`。

```bash
python scripts/desktop.py run
python scripts/desktop.py web --port 8800
python scripts/desktop.py serve-pwa --port 8811
python scripts/desktop.py test
python scripts/desktop.py bundle --offline-tracker
python scripts/desktop.py pwa
python scripts/desktop.py pwa --offline-tracker
python scripts/desktop.py android --offline-tracker
python scripts/package.py
```

`bundle` 默认组装当前系统，输出到 `.local/exports`，带独立 SHA-256 文件。Linux 还可以运行下列两条命令，用目标平台的 CPython、锁定的 wheel、[Electron 发行物](https://www.electronjs.org/docs/latest/tutorial/application-distribution)和 esbuild 组装便携包。交叉组装检查 PE 或 Mach-O 头，需在目标系统验证窗口、沙箱和外设。[发布工作流](../.github/workflows/build.yml) 在版本标签推送时启动三平台原生构建和 Web/Android 构建。

```bash
python scripts/desktop.py bundle --target windows-x64
python scripts/desktop.py bundle --target macos-arm64
```

Android 构建使用 [Capacitor](https://capacitorjs.com/docs/android)、JDK 21 和 Android SDK 36。阅读并接受 [Android SDK 许可](https://developer.android.com/studio/terms) 后，以 `ANDROID_HOME` 指向自己的 SDK。本机专用配置如存在，可先 `source .local/android/env`。脚本在运行 cap sync 前从锁定的 CLI 模板恢复并校验 Gradle Wrapper。省略 `--offline-tracker` 可生成轻量版。两种 APK 使用同一输出文件名，后一次构建覆盖前一次。发布签名与版本号规则见下文。

## Live2D 自用组件

完整版可以在「更多 → 组件管理」接受条款后安装官方 SDK。仅在已阅读并接受 [Web SDK 许可](https://www.live2d.com/en/sdk/download/web/)、[免费素材许可](https://www.live2d.com/eula/live2d-free-material-license-agreement_en.html)及[样例使用条款](https://www.live2d.com/en/learn/sample/model-terms/) 时，才可使用下面的授权命令。已有本机官方 SDK 可跳过第一行。

```bash
python scripts/desktop.py demo --accept-licenses
python scripts/desktop.py local-sdk --accept-licenses
```

第二行从本机已验证的官方 Web 5 R5 生成 `.local/sdk/Studio.acrysdk`。在许可允许的自用设备上打开静态网页、PWA 或 APK，点顶栏角色名后选「导入本机组件」，再导入包含单个 `.model3.json` 的模型 ZIP。组件按固定摘要验证，且与模型分开读取。个人组件不进入桌面、网页、APK、源码或动作分享包。请勿把运行组件或购买的素材放到公开静态目录。Web 站点如额外配置 CSP，个人组件需要允许经过校验的本地 Blob 脚本，完整桌面服务保持原有同源限制。

## 连接微雪 P4

完整版通过本机服务连接已配对的设备。独立版需要浏览器提供 Web Serial 或 Android 提供 USB Host，并支持 OffscreenCanvas。先退出占用串口的进程，再从「P4 → 连接微雪 P4 · USB」选择微雪 ESP32-P4-WIFI6-Touch-LCD-3.5 的 **UART** 口。使用数据线或支持 OTG 的转接头，Android 仅连接一块 WCH 串口。主机需支持 6 Mbaud。无法获得授权、无就绪消息、端口忙或连续超时均可停止送屏，检查连接后重试。

独立版的 [Web Serial](https://developer.mozilla.org/en-US/docs/Web/API/Web_Serial_API) 和 [Android USB Host](https://developer.android.com/develop/connectivity/usb/host) 路径仍需在实机验证。当前只发送透明前景及取景网格。设备用已有固件合成后摄，手机背景图也可用于本地预览或截图。板端角色写入、相机标定和触控同步请使用完整版。更多用法见[角色表演](PERFORMANCE.md)。

## 发布新版本

1. 一起更新 pyproject.toml、uv.lock、前端 package.json 与 package-lock.json、Android 的 versionName，并递增 versionCode。先运行 ./scripts/test.sh 和 python scripts/package.py。
2. 桌面发行时给 bundle 加上 --offline-tracker 可预装三项动捕模型。轻量包省略该参数，首次动捕时按需安装。
3. 用受保护的环境变量 ACRYBIT_KEYSTORE、ACRYBIT_KEY_ALIAS、ACRYBIT_STORE_PASSWORD 指定 Android 签名文件绝对路径、别名和密码。密钥口令与文件密码不同时单独设置 ACRYBIT_KEY_PASSWORD。执行 python scripts/desktop.py android --offline-tracker --release 生成已对齐且验签的 APK。签名材料单独备份，不放进源码或导出目录。
4. 推送匹配版本的 v主.次.修订 标签。工作流检查版本并构建桌面、网页、源码及校验文件，自动创建或补齐同名 Release。Android 调试包仅供工作流测试，正式 APK 和校验文件由持有密钥的维护者上传。手动运行时选择对应标签并勾选 publish 可补齐缺失文件。已有下载保留原样。
