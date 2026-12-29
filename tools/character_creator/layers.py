"""Prepare See-through pixel layers for PSD2Live. Keep the original PSD untouched."""

from __future__ import annotations

import json
import re
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageOps
from psd_tools import PSDImage
from psd_tools.api.layers import PixelLayer

# Semantics, not depth medians, decide occlusion of small facial features.
STACK = (
    "back hair",
    "tail",
    "wings",
    "legwear",
    "footwear",
    "bottomwear",
    "neck",
    "topwear",
    "neckwear",
    "handwear",
    "ears",
    "face",
    "nose",
    "eyewhite",
    "irides",
    "eyebrow",
    "eyelash",
    "mouth",
    "earwear",
    "front hair",
    "headwear",
    "eyewear",
    "objects",
)


def role(name):
    return name.lower().strip().removesuffix("-l").removesuffix("-r")


def order(layer):
    part = role(layer.name)
    return STACK.index(part) if part in STACK else len(STACK)


def recover_lip(source, anchor, face_width):
    """Recover the mouth stroke from the supplied original when the AI mask is faint."""
    x, y = anchor
    r = max(6, round(face_width * 0.085))
    x0, y0 = max(0, x - r), max(0, y - r // 2)
    sample = np.array(source.crop((x0, y0, x + r + 1, y + r // 2 + 1)))
    green = sample[:, :, 1].astype(np.float32)
    baseline = np.median(green)
    detail = (baseline - green).clip(0, None)
    mask = (detail > max(6, detail.max() * 0.12)) & (sample[:, :, 3] > 100)
    n, labels, stats, centers = cv2.connectedComponentsWithStats(mask.astype("uint8"))
    ids = [
        i for i in range(1, n) if stats[i, 4] > 2 and np.linalg.norm(centers[i] - [x - x0, y - y0]) < r * 0.8
    ]
    if not ids:
        return
    keep = np.isin(labels, ids)
    opacity = detail / max(12, np.max(detail[keep]))
    sample[:, :, 3] = np.clip(350 * opacity * keep, 0, 255).astype("uint8")
    image = Image.fromarray(sample)
    box = image.getbbox()
    if box and box[2] - box[0] > 3:
        return image.crop(box), x0 + box[0], y0 + box[1]


def speech_aperture(lip: Image.Image, x: int, y: int, face_width: float):
    """A parameterized inner-mouth proxy for a missing open state, not a recovered texture.

    PSD2Live maps maximum opening to the drawn extent. A closed stroke on its own
    becomes almost invisible at rest. Anchor a small, tapered opening to that stroke.
    """
    line = np.asarray(lip)
    stroke = line[:, :, :3][line[:, :, 3] > 60]
    tint = np.median(stroke, axis=0) if len(stroke) else np.array([221, 165, 164])
    width = max(12, round(max(face_width * 0.12, min(lip.width * 1.6, face_width * 0.22))))
    height = max(8, round(width * 0.62))
    factor = 6
    v, u = np.mgrid[0 : height * factor, 0 : width * factor]
    u = (u + 0.5) / (width * factor) * 2 - 1
    v = (v + 0.5) / (height * factor)
    upper = 0.035 + 0.26 * u**2
    lower = 0.975 - 0.68 * abs(u) ** 2.4
    inside = np.minimum(v - upper, lower - v)
    shade = np.clip((v - upper) * 0.62 + 0.22, 0, 1)
    tongue = np.clip((v - 0.59 - 0.16 * (u - 0.18) ** 2) * 50, 0, 1)
    dark = tint * np.array([0.70, 0.44, 0.52])
    bright = tint * np.array([0.94, 0.55, 0.58])
    light = tint * np.array([1.03, 0.72, 0.72])
    base = dark + (bright - dark) * shade[:, :, None]
    base += (light - base) * tongue[:, :, None]
    base *= np.where(inside < 0.057, 0.88, 1)[:, :, None]
    rgba = np.dstack([base, np.where(inside >= 0, 255, 0)]).clip(0, 255).astype(np.uint8)
    shape = Image.fromarray(rgba).resize((width, height), Image.Resampling.LANCZOS)
    return shape, round(x + lip.width / 2 - width / 2), round(y + lip.height / 2 - height * 0.465)


def write_piece(assets, name, cut, rect):
    """Keep an editable, same-name PNG beside the PSD and a portable v1 layout."""
    if not re.fullmatch(r"[a-zA-Z][a-zA-Z0-9 _-]{0,62}", name) or name != name.strip():
        raise ValueError("分件名称只允许英文、数字、空格、横线与下划线")
    assets.mkdir(parents=True, exist_ok=True)
    path = assets / (name + ".png")
    if path.is_symlink() or assets.is_symlink():
        raise ValueError("不允许向符号链接写入分件")
    cut.save(path)
    return {
        "name": name,
        "image": {"path": "parts/" + path.name, "width": cut.width, "height": cut.height},
        "rect": dict(zip(("left", "top", "width", "height"), rect, strict=True)),
    }


def write_layout(output, w, h, entries):
    layout = {
        "format": "psd2live-layout",
        "version": 1,
        "canvas": {"width": w, "height": h},
        "layers": entries,
    }
    output.with_suffix(".layout.json").write_text(json.dumps(layout, ensure_ascii=False, indent=2))


def prepare(psd: Path, source: Path, dest: Path, restore=True, mouth_proxy=True):
    cv2.setNumThreads(2)
    model = PSDImage.open(psd)
    if not (128 <= model.width == model.height <= 2048) or model.depth != 8:
        raise ValueError("需要方形、8 位的 See-through 分层 PSD")
    if len(model) > 96 or sum(l.width * l.height for l in model) > 96_000_000:
        raise ValueError("PSD 图层数量或总面积过大")
    if any(l.left < 0 or l.top < 0 or l.right > model.width or l.bottom > model.height for l in model):
        raise ValueError("图层位置超出 PSD 画布")
    with Image.open(source) as image:
        original = ImageOps.exif_transpose(image).convert("RGBA")
    n = max(original.size)
    side = min(2048, max(n, model.width))
    ratio = side / model.width
    if n == side:
        page = Image.new("RGBA", (n, n))
        page.paste(original, ((n - original.width) // 2, (n - original.height) // 2))
    else:
        # Avoid allocating a square the size of the original long edge for extreme aspect ratios.
        page = ImageOps.pad(original, (side, side), method=Image.Resampling.LANCZOS, color=(0, 0, 0, 0))
    doc = PSDImage.new("RGB", (side, side), color=(255, 255, 255))
    accepted, skipped, edits = [], [], []
    used_proxy = False
    face_width = next((l.width * ratio for l in model if role(l.name) == "face"), side * 0.12)
    overlap = np.zeros((side, side), np.float32)
    layers = []
    for l in sorted(model, key=order, reverse=True):
        name = l.name.strip()
        if not l.visible or not l.width or not l.height or l.is_group():
            skipped.append(name)
            continue
        part = role(name)
        cut = l.topil().convert("RGBA")
        x, y = round(l.left * ratio), round(l.top * ratio)
        cut = cut.resize(
            (min(side - x, max(1, round(l.width * ratio))), min(side - y, max(1, round(l.height * ratio)))),
            Image.Resampling.LANCZOS,
        )
        if part == "mouth" and restore and (cut.height < 8 or cut.getchannel("A").getextrema()[1] < 190):
            recovered = recover_lip(page, (x + cut.width // 2, y + cut.height // 2), face_width)
            if recovered:
                cut, x, y = recovered
                edits.append("从原画的口部定位区提取线条")
        if part == "mouth" and mouth_proxy and cut.height < max(6, face_width * 0.04):
            cut, x, y = speech_aperture(cut, x, y, face_width)
            used_proxy = True
            x, y = max(0, min(x, side - cut.width)), max(0, min(y, side - cut.height))
            edits.append("原画缺少张口差分，使用以原唇线为锚点的近似口腔网格")
        a = np.asarray(cut)[:, :, 3]
        if np.sum(a > 30) < 4:
            skipped.append(name)
            continue
        pixels = np.array(cut)
        # The visible surface can recover the original line work. Keep hidden fill from
        # the diffusion model for the regions revealed by head/hair movement.
        covered = overlap[y : y + cut.height, x : x + cut.width]
        if restore and part in {
            "back hair",
            "front hair",
            "headwear",
            "topwear",
            "bottomwear",
            "footwear",
            "handwear",
            "legwear",
            "neckwear",
        }:
            src = np.array(page.crop((x, y, x + cut.width, y + cut.height)))
            ref = src[:, :, :3].astype(np.float32)
            delta = ref - pixels[:, :, :3]
            confidence = np.clip((a.astype(np.float32) - 80) / 140, 0, 1)
            confidence *= np.clip((src[:, :, 3].astype(np.float32) - 140) / 80, 0, 1) * (1 - covered)
            confidence *= np.clip(1.6 - np.max(abs(delta), axis=2) / 100, 0, 1)
            # Do not transfer edges of an overlying feature to a hidden layer.
            weight = cv2.erode(confidence, np.ones((3, 3), np.uint8))
            if part == "handwear":
                # The sleeve often overlaps the cape. Match the artwork in exposed overlap.
                weight = np.maximum(
                    weight, np.clip((src[:, :, 3].astype(np.float32) - 145) / 70, 0, 1) * (1 - covered)
                )
            pixels[:, :, :3] = np.clip(pixels[:, :, :3] + delta * weight[:, :, None], 0, 255).astype(np.uint8)
        covered += a.astype(np.float32) / 255 * (1 - covered)
        pixels[:, :, 3][a < 6] = 0
        cut = Image.fromarray(pixels)
        box = cut.getbbox()
        if not box:
            skipped.append(name)
            continue
        layers.append((name, cut.crop(box), x + box[0], y + box[1]))
    if not layers:
        raise ValueError("拆层未产生有效素材")
    if len({name.lower() for name, *_ in layers}) != len(layers):
        raise ValueError("PSD 中存在重名部件，请按左右区分并使用不同名称")
    layout = []
    for name, cut, x, y in reversed(layers):
        PixelLayer.frompil(cut, doc, name=name, top=y, left=x)
        rect = [x, y, cut.width, cut.height]
        accepted.append({"name": name, "rect": rect})
        layout.append(write_piece(dest.parent / "parts", name, cut, rect))
    write_layout(dest, side, side, layout)
    dest.parent.mkdir(exist_ok=True, parents=True)
    doc.save(dest)
    summary = {
        "canvas": [side, side],
        "bottom_to_top": accepted,
        "dropped": skipped,
        "operations": edits,
        "source_detail": restore,
        "mouth_proxy": used_proxy,
        "warning": "闭唇原画没有牙齿或口腔内侧，张口仅能近似。",
    }
    dest.with_suffix(".layers.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2))
    return summary


def assemble(folder: Path, plan_file: Path, output: Path, source: Path):
    """Accept externally prepared, named PNGs, and emit a PSD and PSD2Live v1 layout."""
    spec = json.loads(plan_file.read_text())
    with Image.open(source) as im:
        w, h = ImageOps.exif_transpose(im).size
    doc = PSDImage.new("RGB", (w, h), color=(255, 255, 255))
    layout = []
    assets = output.parent / "parts"
    count, resized = 0, 0
    for layer in spec["layers"]:
        name = layer["name"]
        path = (folder / (name + ".png")).resolve()
        if not path.is_relative_to(folder.resolve()) or not path.is_file():
            raise ValueError("缺少分件 " + name + ".png")
        with Image.open(path) as im:
            count += im.width * im.height
            if im.format != "PNG" or im.width * im.height > 16_000_000 or count > 96_000_000:
                raise ValueError("分件必须是适当大小的 PNG")
            im.load()
            cut = im.convert("RGBA")
        x, y, a, b = [round(k * dim / 1000) for k, dim in zip(layer["box"], [w, h, w, h])]
        if cut.size == (w, h):
            x, y, a, b = 0, 0, w, h
        if a <= x or b <= y:
            raise ValueError("规划中的分件小于一个像素，请放大 " + name + " 的坐标框")
        resized += (a - x) * (b - y)
        if resized > 96_000_000:
            raise ValueError("按规划缩放后的所有分件合计超过 9600 万像素，请降低尺寸")
        layout.append(write_piece(assets, name, cut, (x, y, a - x, b - y)))
        cut = cut.resize((a - x, b - y), Image.Resampling.LANCZOS)
        region = cut.getbbox()
        if region:
            PixelLayer.frompil(cut.crop(region), doc, name=name, top=y + region[1], left=x + region[0])
    if not len(doc):
        raise ValueError("所有分件都是透明的")
    doc.save(output)
    write_layout(output, w, h, layout)


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser()
    parser.add_argument("src", type=Path)
    parser.add_argument("psd", type=Path)
    parser.add_argument("out", type=Path)
    parser.add_argument("--parts", type=Path)
    parser.add_argument("--plan", type=Path)
    parser.add_argument("--no-proxy", action="store_true")
    options = parser.parse_args()
    if options.parts:
        assemble(options.parts, options.plan, options.out, options.src)
    else:
        prepare(options.psd, options.src, options.out, mouth_proxy=not options.no_proxy)
