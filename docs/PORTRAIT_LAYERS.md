# 微侧脸立绘怎样保住眼睛和嘴的细节

**当前明瑾采用新胸像，保留原图的微侧视角。** 本次在 1254 × 1254 的原图上用 See-through 重新拆层，按原画校正虹膜、睫毛和唇线，补齐眼镜层的轮廓后用 PSD2Live 重新绑定。模型清单中的 `AcrybitFaceFit` 设为 `portrait-tilt-v1`，使上唇、下唇和口腔沿同一倾斜轴变化，收窄开口和眼球移动幅度。闭眼与微笑分别检查遮挡和嘴角位置。只在这套绑定上启用该校正。

在已安装本机角色包和已授权 SDK 的项目根目录运行 `node tools/embedded_export/poses.mjs .local/p4/poses myoukin`，即可从独立临时配置导出表情。角色包的 `upper_only` 为真时，仅写入 `myoukin/0` 的 15 张 320 × 480 透明图。以中立姿态的轮廓统一取景，头顶留 4 像素，人像高 486 像素，肩部自然延伸到屏幕外。未开启此选项的角色仍分别导出全身、半身两组。

## 旧全身素材的限制

下列尺寸仅用于解释旧稿的细节损失。旧工程已有左右独立的眼白、虹膜、眉、睫毛和单独的眼镜层。两片虹膜只有 26 × 26 和 21 × 26 像素，嘴层只有 19 × 12 像素。原画是闭嘴的，制作记录显示张口时用的是[按唇线生成的近似口腔](../tools/character_creator/layers.py)。

按 1536 像素画稿缩到约 470 像素高估算，全身时整个嘴只有约 6 × 4 像素。半身约 12 × 7 像素。实际结果还受画稿留白、网格变形和缩放影响。要辨认笑容，优先保证两侧嘴角的走向、眼睑弧度和明暗分界。细小的牙齿和额外高光容易缩成白点。

## 哪些工具值得复用

| 选择 | 适合的步骤 | 成本和限制 |
| --- | --- | --- |
| [See-through](https://github.com/shitagaki-lab/see-through) 和 [PSD2Live](https://github.com/tsunehimatoi/psd2live/releases/tag/v3.13.2) | 已接入。前者拆出带遮挡补全的分层 PSD，后者绑定。眼镜、眼白、虹膜、睫毛各有语义标签。 | 已有 PNG 分件时可跳过 GPU 拆层。上游估算 1280 分辨率的 NF4 拆层峰值约 8 GB 显存。代码分别为 Apache-2.0 和 GPL-3.0，权重另有 [Open RAIL 等条款](../THIRD_PARTY_NOTICES.md)。 |
| [PNGAL](https://github.com/1mm-module/PNGAL) | 用眼、嘴两处蒙版生成差分，再选图拆层。可以借用其[自定义工作流接口](https://github.com/1mm-module/PNGAL/blob/HEAD/workflows/CUSTOM_FACE_WORKFLOWS.md)的输入输出思路。 | Windows 工具，主体 Apache-2.0。使用 [Qwen Image Edit 2511](https://huggingface.co/Qwen/Qwen-Image-Edit-2511) 的轻量配置建议 12 GB 显存、60 GiB 磁盘空间。适合作为按需制作选项。 |
| [PachiPakuGen](https://github.com/kazuya-bros/PachiPakuGen) | 复用闭眼、闭嘴及五个元音的差分组织方式。先准备七张同构图素材，再拆层、校正位置和补中间帧。 | Windows 工具，自有部分 MIT。差分需要另行绘制或生成。其 SpriTalk 或动画输出不能直接替代本项目的 Cubism 包。 |
| [Qwen-Image-Layered](https://huggingface.co/Qwen/Qwen-Image-Layered) | 通用 RGBA 拆层，可指定层数并对单层继续分解。适合先分离复杂装饰物，再检查遮挡。 | 模型卡标注 Apache-2.0。需要额外模型，输出没有本项目固定的左右眼和口部图层命名保证。 |

后面三项依据上游资料评估，未在本机安装、跑图或测显存。各工具的第三方依赖和模型分别适用自己的许可。

## 建议的制作顺序

1. **保留脸部原始分辨率。** 当前固定的 [See-through NF4 脚本](https://github.com/shitagaki-lab/see-through/blob/fc4440db7c076518e313f378e28b1504e9886a95/inference/scripts/inference_psd_quantized.py#L191-L221) 已单独裁头推理，但保存前会把头部输出缩回全身尺寸。后续可在缩小前额外保存头部 RGBA 分件、裁框、补边和缩放比例，给眼口独立分配纹理空间。仅放大旧 PSD 无法找回这些细节。
2. **固定镜框与远近眼比例。** 沿用微侧视角。以两眼内外角、鼻尖、嘴角定位，只编辑眼口。眼镜单独随头移动，虹膜裁剪在各自眼白内。闭眼时检查镜框是否断裂、瞳孔是否漏出。不要镜像复制另一只眼。
3. **先做少量差分。** 保留原闭唇，另备闭眼、微笑、半开和自然张口。生成时锁定发丝、镜框、下巴和阴影。只取局部通过对齐检查的像素。已有同名分件时可按[分件绑定流程](CHARACTER_CREATOR.md)导入副本。新表情层还要配置绑定和板端姿态映射，仅添加 PNG 不会自动触发表情。
4. **直接看 320 × 480。** 先关滤镜，对比中立、转头、闭眼、微笑、说话，再观察像素和强光效果下的轮廓。桌面看原尺寸和放大图，P4 看 RGB565 合成结果。优先在准备姿态时对脸部抗锯齿，避免把高分辨率重绘放入每次刷新。
