"""Device asset interchange. No moc3 parsing, SDK redistribution, or user profile data."""

from __future__ import annotations

import hashlib
import json
import re
import shutil
from pathlib import Path

import numpy as np
from PIL import Image

from backend.behavior.motion import Catalog
from backend.config import ID
from backend.persona.packs import read_json, safe_path
from backend.protocol.frames import VERSION, Display

KIT = json.loads(
    (Path(__file__).resolve().parents[1] / "device_simulator/waveshare.json").read_text(encoding="utf-8")
)
DEFAULT_PROFILE = "p4"
PROFILES = {
    DEFAULT_PROFILE: Display.model_validate(KIT["display"]),
    "s3": Display(width=240, height=320, fps=10),
    "p43": Display(width=480, height=800, fps=24),
}
# Names of optional controls in the pose protocol, not model-specific IDs.
POSE_MAP = {
    "eyes.left_smile": "eyes.smile",
    "eyes.right_smile": "eyes.smile",
    "brows.left_angle": "brows.angle",
    "brows.right_angle": "brows.angle",
}
BASIS = (
    "left",
    "right",
    "down",
    "up",
    "tilt",
    "rollneg",
    "eyel",
    "eyer",
    "gxneg",
    "gxpos",
    "gyneg",
    "gypos",
    "breath",
    "happy",
    "sad",
    "mouth",
    "eyes",
)


def read_report(src: Path):
    path = src / "review/parameters.json" if src.is_dir() else src
    data = read_json(path)
    if data.get("version") != VERSION or not re.fullmatch(ID, data.get("model", "")):
        raise ValueError("请选择由调试面板或姿态检查工具导出的 v1 能力文件")
    info = data["capabilities"]
    catalog = Catalog.model_validate(
        {k: info[k] for k in ("parameters", "motions", "expressions") if k in info}
    )
    return data, catalog, path.parent


def device_info(report: dict, cat: Catalog, profile: str, fps: int | None = None):
    display = PROFILES[profile].model_dump()
    if fps is not None:
        display = Display.model_validate({**display, "fps": fps}).model_dump()
    mapping = []
    for p in cat.supported().values():
        if not p.semantic:
            continue
        key = POSE_MAP.get(p.semantic, p.semantic)
        mapping.append(
            {
                "pose": key,
                "id": p.id,
                "min": p.min,
                "max": p.max,
                "neutral": p.default,
                "unit": key.startswith("eyes.") or key in ("mouth.open", "breath", "cheek"),
            }
        )
    return {
        "format": "acrybit.device",
        "version": VERSION,
        "model": report["model"],
        "profile": profile,
        **({"board": KIT["part"], "sku": KIT["sku"]} if profile == DEFAULT_PROFILE else {}),
        "display": display,
        "pose_hz": 20,
        "parameter_map": mapping,
        "source_motions": cat.motions,
        "source_expressions": cat.expressions,
        "gestures": [],
        "expressions": [],
    }


def encode_rgba(image: Image.Image, width: int, height: int):
    """Centre fit without premultiplication. Pack RGB high byte first, alpha separately."""
    image = image.convert("RGBA")
    image.thumbnail((width, height), Image.Resampling.LANCZOS)
    canvas = Image.new("RGBA", (width, height))
    canvas.paste(image, ((width - image.width) // 2, (height - image.height) // 2))
    pixels = np.asarray(canvas, dtype=np.uint16)
    red, green, blue, alpha = np.moveaxis(pixels, 2, 0)
    rgb = ((red >> 3) << 11) | ((green >> 2) << 5) | (blue >> 3)
    return rgb.astype(">u2").tobytes(), alpha.astype("u1").tobytes()


def bake_planes(root: Path, review: Path, report: dict, info: dict):
    frames = []
    display = info["display"]
    folder = root / "poses"
    folder.mkdir()
    rows = report.get("poses", [])
    if not 1 <= len(rows) <= 40:
        raise ValueError("姿态平面需要角色制作包内的 review/parameters.json 和渲染结果")
    for pose in rows:
        name = pose["id"]
        if not re.fullmatch(ID, name) or name in {r["id"] for r in frames}:
            raise ValueError("姿态名无效或重复")
        if pose.get("missing") or name == "edge":
            continue
        with Image.open(safe_path(review, name + ".png")) as image:
            if image.width * image.height > 16_000_000:
                raise ValueError("姿态图片过大")
            rgb, alpha = encode_rgba(image, display["width"], display["height"])
        (folder / (name + ".rgb565")).write_bytes(rgb)
        (folder / (name + ".a8")).write_bytes(alpha)
        frames.append({"id": name, "pose": pose.get("map", {}), "expression": pose.get("expression")})
    if "neutral" not in {r["id"] for r in frames}:
        raise ValueError("缺少中立姿态")
    info.update(
        runtime="planes",
        pixels="RGB565-BE + A8",
        frames=frames,
        expressions=[r["expression"] for r in frames if r["expression"]],
        gestures=[name for name in ("blink", "smile") if name in {r["id"] for r in frames}],
    )


def copy_converted(root: Path, source: Path, info: dict):
    if info["profile"] not in ("p4", "p43"):
        raise ValueError("外部 .l2d 仅可用于 P4 档")
    models = [p for p in source.glob("*.l2d") if p.is_file()]
    if len(models) != 1 or not re.fullmatch(r"[A-Za-z0-9_-]{1,63}", models[0].stem):
        raise ValueError("目录中需要唯一、以英文或数字命名的 .l2d")
    base = models[0].stem
    assets = [models[0]]
    for index in ("", "1", "2"):
        group = [source / (base + "_tex" + index + ext) for ext in (".rgb565", ".alpha")]
        if index and not any(p.exists() for p in group):
            continue
        assets.extend(group)
    motion = source / (base + ".motion")
    if motion.exists():
        assets.append(motion)
    target = root / "live2d"
    target.mkdir()
    for p in assets:
        if p.is_symlink() or not p.is_file() or not 0 < p.stat().st_size <= 64 * 1024**2:
            raise ValueError(f"资源缺失或大小异常 {p.name}")
        shutil.copyfile(p, target / p.name)
    info.update(
        runtime="p4-external", entry="live2d/" + models[0].name, validation="file set only, not device-tested"
    )


def finish(root: Path, info: dict):
    assets = []
    for path in sorted(root.rglob("*")):
        if not path.is_file() or path.is_symlink():
            continue
        with path.open("rb") as file:
            digest = hashlib.file_digest(file, "sha256").hexdigest()
        assets.append(
            {"path": path.relative_to(root).as_posix(), "size": path.stat().st_size, "sha256": digest}
        )
    manifest = root / "acrybit.json"
    manifest.write_text(
        json.dumps({**info, "files": assets}, ensure_ascii=False, allow_nan=False, indent=2) + "\n"
    )
    return manifest
