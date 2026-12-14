# 技术选型和上游记录

本记录基于 2026-12-14 的开发检查。表中链接固定到所查源码树，标明实际调用的项目。其余项目只用来了解接口、资源格式和实现取舍，没有把它们安装为应用依赖或复制源码。部分上游只发布说明、二进制或分组件许可，以下不推断未公开内容。

实际安装的发布包、模型、许可和改动见 [第三方说明](../THIRD_PARTY_NOTICES.md)。前端和后端的精确版本由 [npm](../frontend/package-lock.json)、[桌面 uv](../uv.lock)、[制作环境 uv](../tools/character_creator/uv.lock) 分别锁定。所列调研提交与具体安装版本分开记录。

## 角色制作

| 上游与调研提交 | 许可记录 | 参考界面及使用范围 |
| --- | --- | --- |
| [see-through](https://github.com/shitagaki-lab/see-through/tree/fc4440db7c076518e313f378e28b1504e9886a95) · `fc4440db7c07` | Apache-2.0，权重另计 | 实际调用 `inference_psd_quantized.py`。在独立环境限制 torch 显存，使用 NF4、CPU 卸载、分层 PSD。解包时为上游资源路径补一个本地链接。 |
| [psd2live](https://github.com/tsunehimatoi/psd2live/tree/bd6e9d15a0f726f9c13565cd1f2ec2e4dde2490d) · `bd6e9d15a0f7` | GPL-3.0 | 实际运行 Linux x64 v3.13.2 的独立可执行文件，使用自动绑定、设置导出和重新读取。软件包与调研提交不同，见下方。 |
| [Live2D-AutoRig](https://github.com/InariNGT-Ofiicial/Live2D-AutoRig/tree/5fc8f6a36898e870af20d672b5f0cf77dc204bf7) · `5fc8f6a36898` | 未找到明确根许可 | 阅读 `.agents/skills/nb3-cubism-pipeline`、`planner.py`、`rig_plan.py`、`planned_layers.py`。借鉴需求先行、坐标和遮挡规划。Windows + 外部图像服务链路未移植。 |
| [image-to-live2d](https://github.com/lvhaojie456/image-to-live2d/tree/3c32db19ad28e60d5da84399792f960c4a524043) · `3c32db19ad28` | MIT | `live2d_pipeline.py`、`export_live2d.py`、`verify_body_motion.py` 的阶段与极值核验。这里用 Web SDK 进行回读验证。 |
| [live2d-auto-pipeline](https://github.com/daoming07280/live2d-auto-pipeline/tree/2c0d40c988f73ed22384e85786ab6ab649cb48fc) · `2c0d40c988f7` | MIT | `run_decompose.py` 和 `finish_decompose.py` 将拆层与 PSD 修复分开。采用可复用原始 PSD 的工作流，未锁到其旧版绑定器。 |
| [Auto-live2D-beta](https://github.com/lTwTlol/Auto-live2D-beta/tree/2d67dcabd6ae62c51ea049336b44b5edb8b5b1c6) · `2d67dcabd6ae` | MIT | 浏览器中由 PSD 驱动的 2.5D 角色、自动网格与物理。作为独立渲染路线调研。 |
| [AutoLive2d](https://github.com/Fenglin-Maple/AutoLive2d/tree/d5520a61c1df23dd26f79e4cc54e718a7be72cb3) · `d5520a61c1df` | Apache-2.0，第三方另计 | `src/lib/runtimeExport.ts` 的运行包依赖自有网格运行时。不能把该输出交给 Cubism 加载。 |
| [AutoRig](https://github.com/MintoAI-Labs/AutoRig/tree/5c0b0c4b181bfdb8391fd594cc1f98679754cab4) · `5c0b0c4b181b` | AGPL-3.0 | `training/unified_rig.py` 及训练、比较脚本。早期研究实现，未提供当前生产权重。未训练、未集成。 |

## 角色、对话与运行时

| 上游与调研提交 | 许可记录 | 参考界面及使用范围 |
| --- | --- | --- |
| [promptsoul](https://github.com/promptwhisper/promptsoul/tree/76d3ddbafb9923222c22c73d34e2937af0fefdad) · `76d3ddbafb99` | MIT | `motion-generator.ts`、`motion-authoring.ts`、`motion-validator.ts`、`chat-service.ts` 与 `assets/app-runtime.ts`。借鉴能力发现、基准位检查、生成与持久化分离、音频时钟。 |
| [PromptSkin](https://github.com/promptwhisper/PromptSkin/tree/9e0b3f73524d5904c2065f5c0b54f806ff1d226e) · `9e0b3f73524d` | MIT | `package_exporter.py`、`runtimeAdapter.ts` 和后端图像编辑接口。借鉴先看方案再决定是否生成，未连接付费图像服务。 |
| [Open-LLM-VTuber](https://github.com/Open-LLM-VTuber/Open-LLM-VTuber/tree/992309c0aa19845960228f880013d4685fde93b5) · `992309c0aa19` | MIT | `config_manager/character.py`、ASR 与对话历史管理。借鉴分角色上下文、语音模块和中断边界。 |
| [airi](https://github.com/moeru-ai/airi/tree/f3d3f5a959518d0b1a404d31a207b6921eab37f6) · `f3d3f5a95951` | MIT | `packages/stage-ui-live2d`、`model-driver-lipsync` 与 `stage-pocket` 的音频输入。借鉴呈现与驱动分离，未引入整个工作区。 |
| [CubismWebSamples](https://github.com/Live2D/CubismWebSamples/tree/b1de66b0b1f1cb881d95fb6158622aeb6a2827bd) · `b1de66b0b1f1` | Live2D 专用条款 | 查看 TypeScript 样例的 LAppModel、渲染顺序及 [Mao](https://github.com/Live2D/CubismWebSamples/tree/develop/Samples/Resources/Mao)、[Hiyori](https://github.com/Live2D/CubismWebSamples/tree/develop/Samples/Resources/Hiyori) 结构。实际素材取自官方 R5 发布包。 |
| [CubismWebFramework](https://github.com/Live2D/CubismWebFramework/tree/d4da0aa07e47d2c1e4f5fa7ea6047861ea5e5d0b) · `d4da0aa07e47` | Live2D Open Software License | 实际在本机构建 R5 自带的 `CubismUserModel`、矩阵、动作与渲染器。使用扫描出的参数及碰撞区。Core 需专有许可。 |

## 追踪与语音

| 上游与调研提交 | 许可记录 | 参考界面及使用范围 |
| --- | --- | --- |
| [mediapipe](https://github.com/google-ai-edge/mediapipe/tree/d94719827cf7103eea9af86968f8112acfba0251) · `d94719827cf7` | Apache-2.0，模型另计 | 实际使用 `@mediapipe/tasks-vision` Web API，Worker 内运行 FaceLandmarker，提取关键点、变换矩阵及表情系数。 |
| [OpenSeeFace](https://github.com/emilianavt/OpenSeeFace/tree/50c09741897010faad721a218b2bbe14ecad6251) · `50c097418970` | BSD-2-Clause | `facetracker.py`、`tracker.py` 的人脸姿态与单独进程方案。未增加第二个摄像头占用者或 UDP 服务。 |
| [CosyVoice](https://github.com/FunAudioLLM/CosyVoice/tree/06becc8476ae40d1cb9afe8143e7311e650a301c) · `06becc8476ae` | Apache-2.0，模型另计 | `cosyvoice/cli/cosyvoice.py` 的合成和流式接口。未下载训练环境或语音权重。 |
| [GPT-SoVITS](https://github.com/RVC-Boss/GPT-SoVITS/tree/6d51ffceafbf240145619af4c92408a6e54b7924) · `6d51ffceafbf` | MIT，模型另计 | `api_v2.py` 的流式请求、语言和参考音频。无声音克隆和原生 SoVITS 协议适配。 |
| [faster-whisper](https://github.com/SYSTRAN/faster-whisper/tree/6cb639e70786aea42b9233006ae60eaf07190bdb) · `6cb639e70786` | MIT | 实际安装 1.2.1，`WhisperModel.transcribe` 使用本地 CTranslate2 int8 CPU 推理与 VAD。 |
| [silero-vad](https://github.com/snakers4/silero-vad/tree/446da2ad95fc90d67a3b12e12ea3f5410b9b3ec4) · `446da2ad95fc` | MIT | 参考分段与静音边界。Whisper 经内置 ONNX 路径用 VAD，没有另起后台监听。 |
| [rhubarb-lip-sync](https://github.com/DanielSWolf/rhubarb-lip-sync/tree/9b9573cd21b253c9ba58739bbd1aa0b50b991bff) · `9b9573cd21b2` | MIT 及第三方声明 | 单独测 Linux 1.14 的 `-r phonetic -f json`。中文、日文能出时间段，但没有词级真值，未作为实时依赖。 |
| [Audio2Face-3D](https://github.com/NVIDIA/Audio2Face-3D/tree/4d61b6b81ad7b5108512ea0eab10d8712ea4a236) · `4d61b6b81ad7` | 集合内分组件许可 | 总览 3D 顶点、表情权重、SDK、预训练模型的分发途径。未取权重。 |
| [Audio2Face-3D-SDK](https://github.com/NVIDIA/Audio2Face-3D-SDK/tree/1ca0f02535ed774f5dbcd724a31cd486368dc783) · `1ca0f02535ed` | SDK 代码 MIT，模型另计 | 检查 Audio2X 构建依赖、GPU 约束、下载和 TensorRT 转换步骤。没有安装，原因见下文。 |

## 设备显示

| 上游与调研提交 | 许可记录 | 参考界面及使用范围 |
| --- | --- | --- |
| [el2d-lite](https://github.com/zidongmo/el2d-lite/tree/89ff8fcc8e41d242d399bd9b79169395f3cbe0d8) · `89ff8fcc8e41` | Apache-2.0，含 MIT 第三方项 | 实际使用上游固定提交 0.1.0 技术预览的 `generate_el2d_mesh_asset.py` 和 C 运行时。通过独立的小型 C 适配器混合姿态，主机回读 RGB565。 |
| [Live2D_on_ESP32_P4](https://github.com/XxAZVDxX/Live2D_on_ESP32_P4/tree/e47a5ae366df6832848b0d2b93662f6e4cd99026) · `e47a5ae366df` | CC BY-NC 4.0，组件另计 | 研究 `.l2d`、遮罩缓冲、触摸、动作切换及帧归还。未移植上游代码或样例。 |
| [ESP32_P4_Live2D_Convert_Tools_App](https://github.com/XxAZVDxX/ESP32_P4_Live2D_Convert_Tools_App/tree/75d6bd7a3bf95477c1cfeda66e70a4401b649a18) · `75d6bd7a3bf9` | 未见明确根许可 | README 写有 Linux，但所查目录只含 Windows 与 macOS 压缩包及说明，缺少可审阅的转换器源代码。仅接收外部转换好的文件集。 |
| [esp-video-components](https://github.com/espressif/esp-video-components/tree/76da506371ee468cc1c5ddac674f2ecb4098f158) · `76da506371ee` | 按组件，esp_video 标注 ESPRESSIF MIT | 查看 `esp_video` 2.6.0 头文件与 `capture_stream` 采集示例，记录视频队列和相机管理边界。 |
| [esp-iot-solution](https://github.com/espressif/esp-iot-solution/tree/11ba5269a35a5a37f1fdb9982352b26091bf7f94) · `11ba5269a35a` | Apache-2.0，组件另计 | 参考显示适配、USB 视频和音频输入输出组件，未引入 PC 构建。 |
| [lvgl](https://github.com/lvgl/lvgl/tree/a2a83fe81cc2608b08dd5c72c6ba7b42573edd43) · `a2a83fe81cc2` | MIT | 参考显示缓冲、图像解码与刷新回调。单独评估 LCD 有效刷新率。 |
| [esp-idf](https://github.com/espressif/esp-idf/tree/2ef4b3a9efb42740056f535aa2ff3312f8434c38) · `2ef4b3a9efb4` | Apache-2.0，组件另计 | 参考 `esp_lcd`、JPEG 解码和 DMA 生命周期。提供可在主机编译的协议解析代码，未刷写开发板。 |

## 对实际实现有影响的细节

- 使用 [Cubism SDK 手册](https://docs.live2d.com/en/cubism-sdk-manual/) 和 [标准参数表](https://docs.live2d.com/en/cubism-editor-manual/standard-parameter-list/) 解释语义。实际范围、默认值、部件、碰撞区和是否可动从当前模型取得。标准名称不代表该角色一定能做对应动作。
- PSD2Live 使用 [v3.13.2](https://github.com/tsunehimatoi/psd2live/releases/tag/v3.13.2)，标签指向 [778cd0fe8a74](https://github.com/tsunehimatoi/psd2live/tree/778cd0fe8a74cc7221cecfd83a46a4f5a469f680)。拆层单独执行，绑定时传 `--no-see-through`，避免重复下载或让工具自行选显存策略。两条制作路径的实际交接文件见 [角色制作](CHARACTER_CREATOR.md)。
- Live2D-AutoRig 的技能文件只作格式参考。Acrybit 的本地规划器兼容部分 `parts` / `layers` 描述、0–1000 参考框和旋转支点。其余数据仍需按实际拆层结果重新定位。没有执行源项目的 Agent 指令、Windows 脚本或付费服务。
- 参照 PromptSoul 的验收思路，把生成约束缩到语义映射允许的轴。前端以实际播放状态和时钟处理语音，后端以毫秒关键帧、限幅和回中条件验证临时片段。未把整套 Next.js 应用嵌入桌面。
- [Face Landmarker Web 指南](https://ai.google.dev/edge/mediapipe/solutions/vision/face_landmarker/web_js) 提供关键点与变换输出。[OpenCV 标定](https://docs.opencv.org/4.x/dc/dbb/tutorial_py_calibration.html) 负责内参和畸变。单眼位置仍依赖用户给出的相机和尺寸假设。详见 [相机说明](CAMERA_CALIBRATION.md)。
- [Audio2Face-3D SDK 的构建说明](https://github.com/NVIDIA/Audio2Face-3D-SDK/tree/1ca0f02535ed774f5dbcd724a31cd486368dc783) 要求 CUDA Toolkit 12.8 至低于 13、TensorRT 10.13 至低于 11、Python 3.8–3.10。默认 [Audio2Emotion 权重](https://huggingface.co/nvidia/Audio2Emotion-v2.2) 还要另行接受许可。本机驱动报告可支持 CUDA 13.2，未安装该工具链和 TensorRT，日常 Python 为 3.12，制作环境为私有 cu130 依赖。未为此修改系统或分配额外显存。可在 `AudioMotionProvider` 适配将来的推理，当前不声称有真实 A2F 权重输出或其峰值显存结果。
- 可选 [Rhubarb 1.14.0](https://github.com/DanielSWolf/rhubarb-lip-sync/releases/tag/v1.14.0) 的 phonetic 模式适合离线比对停顿。实时使用 [sherpa-onnx VITS](https://k2-fsa.github.io/sherpa/onnx/tts/pretrained_models/vits.html) 和 Open JTalk 返回的音频信号。未为不提供可信音素时间戳的语音捏造逐字对齐。

## 方法阅读

| 来源 | 带到本项目的取舍 |
| --- | --- |
| [See-through，SIGGRAPH 2026](https://doi.org/10.1145/3799902.3811209) · [预印本](https://arxiv.org/abs/2602.03749) | 开箱使用已有拆层模型，保留分件和遮挡位置以便人工复核。用同一张图比较两档分辨率。 |
| [Bunraku，2026](https://arxiv.org/abs/2607.27348) · [演示](https://bunraku-live2d.github.io/) | 参考通过姿态检查可编辑性与角色一致性的做法。保留源图、可编辑工程、实际求值截图，避免只凭成功导出判断质量。 |
| [DiffPoseTalk，SIGGRAPH 2024](https://diffposetalk.github.io/) | 头部风格、语速和嘴型分开，保留用户设定的动作幅度和节奏。 |
| [UniTalker，ECCV 2024](https://x-niper.github.io/projects/UniTalker/) | 统一姿态表示和具体角色输出各自可替换，按模型能力重定向。 |
| [SyncAnimation，IJCAI 2025](https://ijcai.org/proceedings/2025/185) · [项目](https://syncanimation.github.io/) | 语音、表情和身体节奏同时影响观感。动画读取实际音频时钟，未引入 NeRF 人体渲染管线。 |
| [Head Tracking for Desktop VR Displays](https://www.microsoft.com/applied-sciences/projects/vr-displays-using-the-wiimote) | 根据观察点和屏幕物理平面改变投影。以一个背景深度近似视差，并提供固定观察点回退。 |

没有训练新模型或复现论文指标。实际验证、使用的替身和仍缺少的硬件见 [测试报告](TEST_REPORT.md)。
