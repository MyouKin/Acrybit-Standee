# 从一张立绘到可以说话的角色

**最快体验**　把一张 PNG、JPEG 或 WebP 拖到立牌上，立刻可以让它轻微呼吸、摇摆、聊天。还没有拆层的静态立绘不能眨眼或开口。如果已有完整 Live2D ZIP 或模型文件夹，直接导入即可，无需安装制作工具。

## 先选成本最低的路径

| 手头的素材 | 工作室内的操作 | 额外条件 |
| --- | --- | --- |
| 标准的 Cubism 运行包 | 「角色」→「导入」，文件夹用右侧文件夹按钮 | 预览需要官方 Web SDK。在本机接受相应许可后才能安装 |
| 只有一张立绘，只想看建议 | 选立绘 →「规划 Live2D 模型」 | 默认用轮廓和几何规则，不下载模型、不运行 GPU 拆层 |
| 已有这张立绘对应的 See-through 原始分层 PSD | 查看规划 →「已有 See-through 分层 PSD？」→ 选择文件 →「开始本地制作」 | 在「组件」仅安装「仅绑定分层 PSD」。不需要 Torch、CUDA、拆层权重 |
| 只有一张立绘，想自动拆层并绑定 | 查看规划 → 安装「立绘转 Live2D」→ 回到角色 →「开始本地制作」 | NVIDIA 显卡、独立制作环境及 NF4 权重，建议预留 25 GiB 磁盘 |
| 已备齐按规划命名的透明 PNG 分件 | 用下方 `--parts` 命令组装 | 轻量绑定环境即可，检查图层顺序、布局与尺寸 |

第一次优先使用无背景的正面、中性、无遮挡、睁眼全身原图。保留鞋底和发梢，避免文字、水印、强透视和压住脸部的道具。用于拆层的原图长边最多 8192 像素，合计不超过 1600 万像素，使用视觉规划时文件不超过 16 MiB。用同一份原图重新拖入可以找到之前的角色和制作进度。重新导入 ZIP 则创建独立副本。

### 看规划与检查结果

1. 检查名字和人设。开始规划或制作时，工作室会先保存这两项及该角色的其他草稿。已保存的人设和动作习惯会传递给新角色，历史对话不会混用。
2. 展开「查看规划」检查头发、眼镜、眼睑、袖子等部位如何相互遮挡。几何模式只给出建议。启用「用本机视觉模型分析立绘」才会把立绘交给本机的独立视觉进程。自动选择能找到唯一配套 mmproj 的本地 GGUF。该功能不连接云端聊天服务。
3. 明确开始后才做拆层与绑定。可以暂停，离开面板后任务由本机后端管理。退出应用会停止子进程。再次选择原立绘可从已完成的阶段继续，未完成的单次推理要重跑。图层整理成功后锁定输入，防止旧网格用上新贴图。
4. 通过「使用新模型」切换，或「下载工程 ZIP」备份。立牌上也可点「使用 Live2D」。选中制作完成的模型后，角色页仍有下载入口。工程记录制作时的状态，聊天、之后编辑的设定和记忆保存在用户目录。点「查看姿态预览」或缩略图，再用方向键切换、点击大图放大、Esc 关闭。未安装官方 Web SDK 时仍可生成包，此时 `creation/PENDING.md` 提示尚未做 SDK 检查。先安装 SDK 再制作可以直接获得 12 张姿态预览。未检查的工程可用下文命令补做检查。

## 本机安装和命令行

以下命令都从项目根目录执行。只选自己需要的一档安装。`./start.sh` 不会自动安装制作环境。

```bash
./scripts/setup.sh                   # 只做几何规划或使用已有模型
./scripts/setup.sh --binder          # 输入为分层 PSD 或 PNG 分件
./scripts/setup.sh --creator         # 完整拆层 + 绑定，已包含上一档
```

绑定器为独立的 [PSD2Live 3.13.2 Linux x64](https://github.com/tsunehimatoi/psd2live/releases/tag/v3.13.2)。完整制作额外安装 [See-through](https://github.com/shitagaki-lab/see-through) 和两个经过哈希校验的 NF4 模型。详见 [第三方许可](../THIRD_PARTY_NOTICES.md)。日常目录 `.venv` 和 `tools/character_creator/.venv` 相互独立。两档制作环境共用固定版本，升级到完整档时增量安装。使用已授权的官方 Web SDK 进行检查的步骤见 [安装](../README.md#安装和启动)。

### 1. 先出方案

将以下变量替换为实际素材路径和一个新的工作目录。请在同一个终端中继续。

```bash
source scripts/env.sh
ART="$HOME/Downloads/portrait.png"
JOB="$PWD/.local/creator/jobs/example"
CREATE=("$ACRYBIT_PYTHON" tools/character_creator/create.py "$ART" --job "$JOB" --name "我的伙伴" --id example)
"${CREATE[@]}" --plan-only
```

查看 `$JOB/planning/PLAN.md` 和 `plan.json`。可在第一次规划命令中加 `--goal '希望能眨眼、歪头，眼镜固定在脸上'` 或 `--vision`。同一目录重跑会复用先前方案，更换图像、目标、规划方式或制作设置时，请新建工作目录。视觉规划也可显式传本地模型 ID，例如 `--vision aabbccddeeff0011`。指定的 GGUF 所在目录需有唯一且匹配的 mmproj。视觉服务只监听回环，投影在 CPU 上运行，语言模型可能占显存。

### 2. 三种输入任选一种

```bash
# A. 自动拆层，默认 1024、30 步，种子 42
"${CREATE[@]}" --install

# B. 已有与原画匹配的 See-through 方形 PSD
"${CREATE[@]}" --layers-psd "$HOME/Downloads/portrait.psd" --install

# C. 已有规划和透明 PNG
"${CREATE[@]}" --plan-json "$HOME/Downloads/plan.json" --parts "$HOME/Downloads/parts" --install
```

`--install` 将运行包副本安装到 `$ACRYBIT_HOME/characters/<id>`，遇到已有同名角色会保留原件。在命令行添加的角色可在下次启动看到，或直接把生成的 ZIP 拖进已打开的窗口。省略此参数则只写入工作目录。`--persona` 可以指定 UTF-8 人设。

- 路线 A 使用上游 NF4、分组卸载、深度分辨率 768 和左右分离。可选 `--resolution 768|1024|1280`、`--steps 10..50`、`--strength 0.05..1`。分辨率越高不一定越准。按需比较眼白边缘、眼镜、衣饰和前发。
- 路线 B 假定是同一张图居中填方后的 See-through 分层结果。工作室限制文件 64 MiB、正方形 128–2048、8 位 RGB。选择普通画稿、深度图或已经绑定过的 PSD 不一定能正确识别。保留原始文件并只处理自己信任的来源。图层整理会剔除空层、恢复可见表面细节并保留隐藏区域的补画。闭嘴图很浅时可能生成近似的开口差分，可用 `--no-proxy` 关闭。
- 路线 C 读取数据，不执行规划中的文本和脚本。每个图层要有同名的 `<name>.png`，从背景到前景排列。完整画布图层保留原面积，小分件依 `box` 定位和缩放。生成的 PSD 作为绑定输入，同时保存 PNG 和 `psd2live-layout` v1 清单。此路径跳过 See-through 的遮挡恢复与唇形补偿，分件需要自己准备好。

### 3. 仅修改一个分件

新制作的工程保留了按部位命名的透明 PNG。解压到新目录，备份原件，再修改一份副本的 `creation/parts/<部件名>.png`。保留画布和透明度，左右眼位置以角色自身为准。新建一个任务，使用轻量绑定组件重新绑定，无需重新运行 See-through。

```bash
source scripts/env.sh
PACK=/path/to/unpacked
.venv/bin/python tools/character_creator/create.py "$PACK/original.png" \
  --name "我的伙伴 2" --id example-v2 --job .local/creator/jobs/example-v2 \
  --parts "$PACK/creation/parts" --plan-json "$PACK/creation/plan.json" \
  --persona "$PACK/persona.md"
```

按实际文件修改 `original.png` 后缀。原生 `*.layout.json` 记录分层稿画布上的像素矩形，`plan.json` 记录映射到原画的归一化坐标。前者可交给兼容的 PSD2Live 版本，后者给上面的命令使用。原图外的补画可能在重新贴合长方形画布时被裁掉。重新构建会重算网格和物理，无法保留手工编辑过的绑定结果。

### 4. 如何阅读和编辑规划

规划格式借鉴 [Live2D-AutoRig](https://github.com/InariNGT-Ofiicial/Live2D-AutoRig)，按所需动作独立实现。支持本工具的 `rationale + layers` 数据结构及 `rationale + parts` 视觉检测数组。以下是一层的示例，真正绑定时还要包含身体及五官。

```json
{
  "rationale": "后发在肩后，发根固定，发梢有轻微惯性。",
  "layers": [{
    "name": "back hair",
    "box": [230, 10, 780, 460],
    "parent": "head",
    "physics": "strand",
    "pivot": [0.5, 0.1],
    "tip": [0.55, 0.95],
    "max_deg": 7,
    "prompt": "补齐颈后遮挡，保留外轮廓。",
    "reason": "随转头产生轻微摆动。"
  }]
}
```

- `box` 为原图左、上、右、下，每轴 0–1000，原点在左上角。`pivot` 和 `tip` 为分件内 0–1 比例。`-l` 是角色自身左侧，正面时在画面右边。`name` 必须以英文字母开头，允许英文、数字、空格、短横线和下划线，最多 63 字符。不同图层不能重名。
- `parts` 支持 `[name, box, parent, physics, prompt, reason, pivot?, tip?]`。标准化时会配对左右眼、整理父级关系、检查坐标并对建议角度加限制。`plan.json` 可用于布局。绑定器实际采用自身的语义网格、变形器和物理算法，规划中的支点、角度和网格密度仍属编辑建议。未移植上游 Windows 编辑器脚本。
- 使用 See-through 时会依据实际测出的分件重写最终坐标与遮挡建议，并保留原提案 `proposal.json`。眼镜和发箍通常需要随头固定。被完全挡住的手指、口腔、发根和衣服后面没有可靠真值，自动补全需要人工复核。没有接入 Nano Banana 等付费图像 API。

## 输出和复查

只有胸像的立绘可以在包内 `character.json` 顶层设置 `"upper_only": true`。工作室、桌宠及配对的帧终端会锁定上半身并隐藏底座和视角切换。切回普通角色时恢复此前的视角。该字段必须为布尔值，缺省为 `false`。

制作 [P4 板载角色](WAVESHARE_P4_35.md#为自有角色构建板端版本)时，`poses.mjs` 从已安装的角色导出每视角 15 个透明姿态。请在 `guests.py` 中为每位胸像角色传入 `--upper-only 角色ID`。右手比耶仅适配新版明瑾的半身构图，其他胸像不会自动获得这个动作。

| 内容 | 位置 |
| --- | --- |
| 运行工程和可直接导入的包 | `package/`、`Acrybit-<id>.zip` |
| 原画、人设和默认动作 | `original.*`、`character.json`、`persona.md`、`behavior.json`、`voice.json`、`parameter_map.json` |
| 模型 | `model/` 内的 model3、moc3、纹理、物理、动作和表情，实际文件取决于绑定结果 |
| 编辑素材 | `creation/` 中的规划、PSD、CMO3、CAN3、绑定配置。按输入保留原始 PSD 或分件 |
| 检查 | `review/README.md`、`parameters.json`、`poses.png` 和单姿态 PNG |
| 工作室任务 | `$ACRYBIT_HOME/creation/<立绘 ID>/` 的 `status.json`、`local.log` 和中间素材 |

需要补做 SDK 检查时，先解压自己的 ZIP 到独立目录 `PACK`，执行以下命令。仅写检查输出，不修改原始 ZIP。桌面角色库只需运行文件，完整工程请另留备份。

```bash
source scripts/env.sh
PACK=.local/creator/jobs/example/package
node tools/character_creator/preview.mjs "$PACK" "$PACK/review"
.venv/bin/python - "$PACK" <<'PY'
import json, sys
from pathlib import Path
from tools.character_creator.report import write_report
root = Path(sys.argv[1])
config = next((root / "creation").glob("*.psd2live.json"), None)
write_report(root / "review", json.loads(config.read_text()) if config else {})
PY
```

预览以 SDK 真正求值。先看中立、闭眼、张口、两侧转头、俯仰、歪头和视线，再检查发丝、饰品、表情、极限角度。报告记录变化像素、边缘裁切和限幅后读数。像素变化只能说明有响应，接缝和绘画质量仍需放大查看。CMO3 的自动回读也不能代替 Cubism Editor 人工检查。实际样本结果见 [测试报告](TEST_REPORT.md)。

## 共享 GPU

拆层前检查可用内存至少 11000 MiB、GPU 0 空闲显存至少 8600 MiB。PyTorch 分配预算取 7680 MiB 与空闲显存减 3200 MiB 的较小者，同时限制在总显存的 80% 以内。单独的整理与绑定要求可用内存至少 8192 MiB，绑定器 Java 堆上限为 5 GiB。制作与本机推理使用同一把工程锁。

对话模型加载时优先使用可监测的 GPU。预算为 GGUF 文件大小加 650 MiB，再按每 10 个上下文 token 估计 1 MiB，最多按 32768 个计算。GPU 加速要求显存满足预算并保留 2800 MiB，系统内存保留 6000 MiB 并承担约三分之一预算。显存不足、无法监测 GPU 或选择 CPU 时，要求系统内存承担整份预算并额外保留 8704 MiB。视觉规划另计投影文件体积和 1200 MiB。模式在每次加载时选择。若要提前重选，可在工作室卸载后再发消息。选择「本机对话仅用 CPU」不影响 WebGL、视觉规划或拆层。

制作期间约每 1.25 秒检查一次，系统可用内存低于 4608 MiB，或拆层期间显存低于 2400 MiB / 无法监测时，保护性停止本任务。只控制 Acrybit 启动的进程。进程外 CUDA 分配、其他任务突然占用、多 GPU 重映射或驱动异常仍可能产生竞争。保留进度后可稍后重试。不要同时用两份工程启动重负载任务。

### 明瑾比耶分件

仅适配 1254 × 1254 的明瑾半身比耶原稿。把原稿放在私有角色包的 `model/peace.png`。安装制作环境和分层权重后，在项目根目录离线重建。

```bash
M=.local/user/characters/myoukin/model
D=.local/creator/peace-rig
.venv/bin/python -c 'import sys; from pathlib import Path; from tools.character_creator.pipeline import separate; separate(Path(sys.argv[1]), Path(sys.argv[2]))' "$M/peace.png" "$D"
.venv/bin/python tools/character_creator/peace.py "$M/peace.png" "$D/peace" "$M/peace"
```

在角色的 model3.json 顶层设置 `"AcrybitPeace": "peace/parts.json"`。保留 `peace/` 内全部六张 PNG 和布局 JSON。桌面运行时按布局绘制，板端导出时裁剪到各自的有效区域。手腕、袖口和表情的驱动在运行时完成，无需常驻推理。此流程保留日常动作的 Cubism 模型，不生成新的 moc3。
