# Acrybit 第三方组件与素材说明

更新日期为 2026-12-27。`scripts/package.py` 生成 UTF-8 源码包，不打包已安装的第三方代码、Node、Electron、Python 环境、编译产物、SDK、模型、样例资源、用户立绘、数据库或密钥。安装命令按需获取各自上游的独立发行物。下列内容帮助追溯本机使用的组件，不能替代随各发行物提供的完整许可证和 NOTICE。若再发布准备好的环境、固件、模型或包含依赖的二进制，需针对实际分发物另行审查许可、署名、素材使用范围及源码提供要求。

## Live2D

Live2D、Cubism 及相关标识属于 Live2D Inc.，Acrybit 是独立项目。Core、Framework、示例素材的许可范围各有不同。样例角色的名字和本仓库中用于测试的文字配置不意味着获得模型的分发权。

- 本地使用 [Live2D Cubism SDK for Web 5 R5](https://www.live2d.com/en/sdk/download/web/)。官方归档 `CubismSdkForWeb-5-r.5.zip` 的 SHA-256 为 `67064a7fb1812cf502f5c4a03bfe12cc638c75a621bb4acf06bb28763df06ba0`。安装器验证哈希并在 `.local/sdk/source.json` 记录版本、地址和安装时间。保留上游 LICENSE 和 NOTICE。
- Core 按 [专有软件许可](https://www.live2d.com/eula/live2d-proprietary-software-license-agreement_en.html) 在本机加载。Framework 依 [开放软件许可](https://www.live2d.com/eula/live2d-open-software-license-agreement_en.html) 在本机由 esbuild 汇出所需类，保留内联法律声明。无上游源文件补丁。
- Niziiro Mao 与 Hiyori Momose 来自同一官方归档中的 `Samples/Resources`。仅在明确接受 [免费素材许可](https://www.live2d.com/eula/live2d-free-material-license-agreement_en.html) 和 [样例使用条款](https://www.live2d.com/en/learn/sample/model-terms/) 后用于本机测试。`characters/*-demo` 只有 Acrybit 的配置和测试人设，模型在本机 `.local/demos`。
- PSD2Live 发行包自身附有上游运行库与许可，包含 `lib/app/resources/licenses` 下的 Cubism Native 说明。该独立工具与桌面 Web SDK 分开管理。导出工程不包含这些运行库。

## 日常桌面与开发工具

具体下载和传递依赖见 [npm 锁](frontend/package-lock.json) 与 [uv 锁](uv.lock)。表中为当前测试安装的直接依赖，均以发布版本使用，未修改上游源码。

| 组件 | 版本及许可 | 用途 |
| --- | --- | --- |
| Electron | 45.7.0 MIT，另见 Chromium 等随附声明 | 桌面、安全隔离、媒体、WebGL |
| Vue、@lucide/vue、qrcode-generator | 3.5.47 MIT、1.91.0 ISC、2.0.4 MIT | 界面、图标、本地生成配对码 |
| [MediaPipe Tasks Vision](https://github.com/google-ai-edge/mediapipe) | 1.4.0 Apache-2.0 | 本机 WASM、面部、姿态和手部识别 |
| Vite、@vitejs/plugin-vue、esbuild | 8.4.3、6.1.1、0.28.2，MIT | 前端构建、本地 SDK 封装 |
| TypeScript、vue-tsc、tsx、@types/node | 5.9.3 Apache-2.0，3.4.1、4.23.16、26.6.12 MIT | 类型、脚本及前端测试 |
| Playwright Core、Prettier | 1.66.0 Apache-2.0、3.10.3 MIT | 开发工具与格式化 |
| FastAPI、Pydantic | 0.168.0、2.14.4，MIT | 本机 API、数据边界 |
| Uvicorn、WebSockets、HTTPX | 0.56.0、17.4、0.29.0，BSD-3-Clause | 会话、设备和推理流 |
| python-multipart、opencv-python-headless | 0.0.34、4.14.0.94，Apache-2.0 | 本机导入、棋盘格标定 |
| [pySerial](https://github.com/pyserial/pyserial) | 3.5 BSD | 已配对 P4 的本地串口通信 |
| NumPy、Pillow | 2.4.6 BSD-3-Clause 及 0BSD、MIT、Zlib、CC0，12.3.0 MIT-CMU | 采样、图像解码与验证 |
| pytest、pytest-asyncio、httpx2、ruff、imageio-ffmpeg | 9.2.0 MIT、1.5.0 Apache-2.0、2.18.1 BSD-3-Clause、0.17.7 MIT、0.8.2 BSD-2-Clause | 测试、格式、合成测试视频。FFmpeg 二进制以实际构建许可为准 |

本机启动辅助使用官方 Node.js 26.15.0 Linux x64 发行包（MIT 和附带第三方许可），系统已有满足要求的 Node 和 npm 时直接使用。uv 缺失时项目内引导 0.13.12（MIT 或 Apache-2.0）。浏览器、编解码器、CUDA 组件和操作系统库有各自的第三方声明。

## 3D、网页与移动平台

- [Three.js](https://github.com/mrdoob/three.js) 0.188.0、[three-vrm 与 three-vrm-animation](https://github.com/pixiv/three-vrm) 3.7.0，MIT。用于人形角色、MToon、BVH、VRMA 和 WebXR。用户导入的 VRM、动作数据集和商品模型各有独立授权，发行物不含这些私人素材。
- idb 8.0.4，ISC。image-size 2.4.0 和 fflate 0.8.4，MIT。用于浏览器持久化、输入尺寸检查和本机 ZIP 读取。@resvg/resvg-js 2.6.2，MPL-2.0，构建时生成应用图标。
- [Capacitor](https://github.com/ionic-team/capacitor) 8.7.2，MIT。Android 使用 [usb-serial-for-android](https://github.com/mik3y/usb-serial-for-android) 3.12.0，MIT。AndroidX 依实际解析版本附带许可。Gradle Wrapper 8.14.3、Android Gradle Plugin 及 JDK 是构建工具。SDK 需由构建者接受 [Android SDK 条款](https://developer.android.com/studio/terms)。
- 可选便携包使用 uv 提供的 CPython 3.12.16 独立发行物及其随附声明。目标平台的 esbuild 命令行按 npm 锁文件验证，用于用户主动安装 SDK 后在本机打包 Framework。网页和 APK 内置 licenses.txt，桌面保留 Electron、Python、esbuild 和依赖的许可文件。官方 Live2D 组件不随上述包分发。
- 人脸、[Pose Landmarker Lite](https://ai.google.dev/edge/mediapipe/solutions/vision/pose_landmarker) 和[手部识别](https://ai.google.dev/edge/mediapipe/solutions/vision/hand_landmarker)使用 Google 发布的任务包。[版本配置](configs/vision.json)固定下载地址和 SHA-256。轻量网页在授权操作时按需获取，带识别组件的本机离线包包含三份任务文件。测试使用的公开参考帧见 [MediaPipe 视觉测试资料](https://github.com/google-ai-edge/mediapipe/blob/master/mediapipe/tasks/testdata/vision/BUILD)，未随包分发。

## 语音、追踪与推理

- [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) 2.0.4，Apache-2.0。中文使用 [MeloTTS](https://github.com/myshell-ai/MeloTTS) 的 `vits-melo-tts-zh_en` 官方 sherpa 转换包。© 2024 MyShell.ai，MIT，完整 LICENSE 随包保留。单音色。
- 日文使用 [pyopenjtalk-plus](https://github.com/tsukumijima/pyopenjtalk-plus) 0.4.1.post10，MIT。Open JTalk 为 Modified BSD。HTS Voice **Mei** 由 MMDAgent Project Team 发布，© 2009–2013 Nagoya Institute of Technology, Department of Computer Science，采用 [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/)。使用其 `mei_normal.htsvoice`，署名与条款见安装包 `pyopenjtalk/htsvoice/LICENSE_mei_normal.htsvoice`。字典、marine 等依各自声明。
- [faster-whisper](https://github.com/SYSTRAN/faster-whisper) 1.2.1 与其 Whisper [tiny](https://huggingface.co/Systran/faster-whisper-tiny/tree/d90ca5fe260221311c53c58e660288d3deb8d356)、[small](https://huggingface.co/Systran/faster-whisper-small/tree/536b0662742c02347bc0e980a01041f333bce120) 模型卡标注 MIT。`configs/whisper.json` 锁定语音文件。CTranslate2、ONNX Runtime 与 [Silero VAD](https://github.com/snakers4/silero-vad) 为 MIT。PyAV 19.1.0 BSD-3-Clause 负责音频解码，FFmpeg 许可另计。
- 可选 SenseVoice 来自 [sherpa ASR 发布集](https://github.com/k2-fsa/sherpa-onnx/releases/tag/asr-models) 的 `zh-en-ja-ko-yue-int8-2025-09-09`。转换说明指向 [ASLP-lab/WSYue-ASR](https://huggingface.co/ASLP-lab/WSYue-ASR) 的 `sensevoice_small_yue`，上游仓库卡标注 Apache-2.0。转换包内没有单独的权重许可全文，不据此对衍生权重另作授权。
- [Face Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/face_landmarker) 用 Google 发布的 float16/1 [任务包](https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task)。模型卡和数据集条件与代码包分开看待。`scripts/setup_extras.py` 固定此包、中文合成及 SenseVoice 的来源和 SHA-256。
- 本地推理可复用 [llama.cpp](https://github.com/ggml-org/llama.cpp) 的 MIT 许可服务程序或用户已有的 LM Studio 运行组件。Acrybit 不提供 LM Studio、用户 GGUF、视觉投影、外部推理服务、音色或 API 密钥。实际模型和服务分别遵守其提供方条款。没有改动其安装目录。

## 独立制作与设备工具

| 组件及固定版本 | 条款与使用方式 |
| --- | --- |
| [See-through fc4440db7c07](https://github.com/shitagaki-lab/see-through/tree/fc4440db7c076518e313f378e28b1504e9886a95) | 代码 Apache-2.0。运行原有 NF4 入口，额外链接本地资源目录，由独立包装进程限制 torch 分配和线程。未修改模型代码。 |
| [LayerDiff 3D NF4 96f9311f](https://huggingface.co/24yearsold/seethroughv0.0.2_layerdiff3d_nf4/tree/96f9311ff449dc86cfaba101ce4dfb4fd4958b80) | © 2026 The See-through Authors。贡献为 Apache-2.0。继承 Animagine XL 4.0 / SDXL 的 CreativeML Open RAIL++-M、LayerDiffuse 的 CreativeML Open RAIL-M 及 VAE 的 MIT 声明。含使用限制。 |
| [Marigold Depth NF4 e53b344b](https://huggingface.co/24yearsold/seethroughv0.0.1_marigold_nf4/tree/e53b344b5aa5beec7c141bd5601decaaff0898c9) | © 2026 The See-through Authors。贡献为 Apache-2.0，另含 Marigold Depth v1.1 的 Open RAIL++-M 与 Stable Diffusion 2 的 CreativeML Open RAIL++-M 及使用限制。两套权重均保留 LICENSE、NOTICE。 |
| [PSD2Live v3.13.2](https://github.com/tsunehimatoi/psd2live/tree/778cd0fe8a74cc7221cecfd83a46a4f5a469f680) | GPL-3.0。使用未修改的 Linux x64 发布程序，命令行以 PSD 与工程目录交换数据，不内嵌其代码。包含的运行库另见发行包。 |
| [EL2D Lite 89ff8fcc8e41](https://github.com/zidongmo/el2d-lite/tree/89ff8fcc8e41d242d399bd9b79169395f3cbe0d8) | © 2026 EL2D Lite contributors，Apache-2.0。上游含 meshoptimizer 子集，© 2016–2026 Arseny Kapoulkine，MIT。使用生成器和编译的主机运行时，自写姿态适配。分发含其代码的固件需保留相关许可和 NOTICE。 |

[实机固件](firmware/waveshare_p4)使用 [ESP-IDF 5.5.5](https://github.com/espressif/esp-idf/tree/v5.5.5)、乐鑫 esp_lcd_st7796、esp_video、esp_cam_sensor、esp_ipa 等组件，版本和传递依赖见 [组件锁](firmware/waveshare_p4/dependencies.lock)。引脚与初始化顺序参考[微雪 BSP](https://github.com/waveshareteam/Waveshare-ESP32-components/tree/main/bsp/esp32_p4_wifi6_touch_lcd_3_5)和[摄像头示例](https://github.com/waveshareteam/ESP32-P4-WIFI6-Touch-LCD-3.5/tree/main/examples/esp-idf/09_video_lcd_display)。源码包不附带上述 SDK、组件、二进制库或个人角色。

[ESP32 验证工具](tools/esp32_qemu/README.md) 使用 RISC-V GCC 和 Binutils。P4 默认使用乐鑫 [esp-emu 1.2.0](https://github.com/espressif/esp-emulator/releases/tag/v1.2.0)，C3 对照使用乐鑫 QEMU 和 libslirp0。版本、来源与校验见 [准备脚本](tools/esp32_qemu/run.py)。这些独立工具的可执行文件和库仅在用户运行测试时下载到本机，保留上游许可，不随本项目源码包分发。

制作工具的其他依赖由 [独立锁文件](tools/character_creator/uv.lock) 指定，包括 psd-tools 1.14.2、PyTorch 2.11.0+cu130、torchvision 0.26.0+cu130、bitsandbytes 0.49.2、diffusers 0.37.0 和 transformers 5.0.0。它们及 NVIDIA 运行组件保留上游许可。制作权重的完整提交及逐文件校验见 [models.json](tools/character_creator/models.json)。

[研究来源与接口](docs/REFERENCES.md) 还列出未集成的项目。特别是未复制无明确许可的 Live2D-AutoRig 或 P4 转换器内容，未引入 MintoAI AutoRig，未发布 P4 的非商业授权代码或模型。用户的原始画作、角色 ZIP、工程、预览和设备资产均为独立本机文件。

## 离线动捕

桌面离线版、离线 Web 和完整 APK 随附 Google MediaPipe 的原版 Face Landmarker、Pose Landmarker Lite、Hand Landmarker，版本均为 float16/1。下载地址与摘要见 [vision.json](configs/vision.json)。遵循上游[许可说明](https://github.com/google-ai-edge/mediapipe/issues/6355#issuecomment-5997480830)，发行包的 `licenses.txt` 收录 Apache License 2.0 和 MediaPipe NOTICE。角色模型和 Live2D 官方运行组件由使用者在本机提供。
