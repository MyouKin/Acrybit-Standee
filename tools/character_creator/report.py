"""Review artifacts derived solely from local Cubism renders and the CLI's own report."""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont


def write_report(review: Path, metadata: dict | None = None):
    report = json.loads((review / "parameters.json").read_text())
    caps = report["capabilities"]
    frames = report["poses"]
    chosen = next((s for s in frames if s["id"] == "blink"), frames[0])
    with Image.open(review / "neutral.png") as base, Image.open(review / (chosen["id"] + ".png")) as eyes:
        w, h = base.size
        mask = np.max(abs(np.asarray(base, dtype=np.int16) - np.asarray(eyes, dtype=np.int16)), axis=2) > 20
        yy, xx = np.nonzero(mask)
        cx, cy, size = w // 2, h // 6, round(w * 0.52)
        if xx.size > 40:
            cx, cy = int(np.median(xx)), int(np.median(yy))
            size = int(min(w, max(310, np.percentile(xx, 98) - np.percentile(xx, 2)) * 1.14))
        left = int(max(0, min(w - size, cx - size / 2)))
        top = int(max(0, min(h - size, cy - size * 0.52)))
    full = Image.new("RGB", (4 * 288, ((len(frames) + 3) // 4) * 286), "#f8f7fc")
    font = ImageFont.load_default(size=14)
    draw = ImageDraw.Draw(full)
    for i, item in enumerate(frames):
        with Image.open(review / (item["id"] + ".png")) as img:
            face = img.crop((left, top, left + size, top + size)).resize((254, 254), Image.Resampling.LANCZOS)
            x, y = i % 4 * 288 + 17, i // 4 * 286 + 4
            draw.rounded_rectangle((x, y, x + 254, y + 254), radius=16, fill="#e2e6fa")
            full.paste(face, (x, y), face.getchannel("A"))
            draw.text((x + 127, y + 266), item["id"].upper(), anchor="mm", font=font, fill="#514d82")
    full.save(review / "poses.png")
    params = caps["parameters"]
    for item in frames:
        if item["id"] == "neutral":
            item["check"] = "基准"
        elif item["missing"]:
            item["check"] = "缺少映射"
        elif item["edge_pixels"]:
            item["check"] = "检查裁切"
        elif item["changed_pixels"] < 20:
            item["check"] = "变化较小"
        else:
            item["check"] = "检测到变化"
    meta = metadata or {}
    report["binding_warnings"] = meta.get("warnings", [])
    (review / "parameters.json").write_text(json.dumps(report, ensure_ascii=False, indent=2))
    lines = [
        "# Acrybit 角色检查",
        "",
        (
            f"通过本机 Cubism SDK 扫描到 {len(params)} 个参数、{len(caps['parts'])} 个部件、"
            f"{len(caps['motions'])} 段动作、{len(caps['expressions'])} 个表情。"
        ),
        f"采样帧读数越界 {len(report['failed_bounds'])} 项。物理测试中检测到 {len(report['physics_changes'])} 个非语义参数发生变化。",
        "",
        "![姿态检查](poses.png)",
        "",
        "|姿态|与中立帧不同的像素|接触画布边缘的像素|检查结果|",
        "|---|---:|---:|---|",
    ]
    for p in frames:
        lines.append(f"|[{p['label']}]({p['id']}.png)|{p['changed_pixels']}|{p['edge_pixels']}|{p['check']}|")
    lines += [
        "",
        (
            "检查分辨率为 900 × 1500。像素差按任意通道差值大于 8 统计。转头极限用于发现明显异常。"
            "参数读数来自播放器限幅后的采样。请放大查看睫毛、嘴部、发饰、领口和接缝，像素变化本身不能判断美术质量。"
        ),
        "",
        "物理响应参数",
        "",
        "、".join(report["physics_changes"]) or "未检测到",
        "",
        "## 绑定器诊断",
        "",
    ]
    lines.extend("- " + w for w in report["binding_warnings"])
    if not report["binding_warnings"]:
        lines.append("没有随附诊断。")
    (review / "README.md").write_text("\n".join(lines) + "\n")
    return {p["semantic"]: p["id"] for p in params if p["writable"] and p["semantic"]}
