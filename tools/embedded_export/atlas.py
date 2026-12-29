"""Pack a sparse PSD2Live texture page for EL2D without shrinking facial details."""

from __future__ import annotations

from dataclasses import dataclass
from math import ceil, floor

from PIL import Image


@dataclass(frozen=True)
class Tile:
    source: tuple[int, int, int, int]
    size: tuple[int, int]
    x: int
    y: int


def _layout(rects, limit, scale):
    # Place taller pieces first. Fine features (irises, lips, glasses, etc.)
    # get a higher density than long strips of clothing.
    sizes = {}
    for name, (x0, y0, x1, y1) in rects.items():
        side = max(x1 - x0, y1 - y0)
        density = min(1.0, scale * (2.5 if side <= 192 else 1.25 if side <= 400 else 1.0))
        sizes[name] = round((x1 - x0) * density), round((y1 - y0) * density)
    result = {}
    heights = [0] * limit
    for name in sorted(sizes, key=lambda n: sizes[n][::-1], reverse=True):
        w, h = sizes[name]
        if min(w, h) < 1 or max(w, h) + 2 > limit:
            return None
        # A lowest-fit candidate only needs to start at a change in height.
        y, x = min(
            (max(heights[i : i + w + 2]), i)
            for i in range(limit - w - 1)
            if not i or heights[i] != heights[i - 1]
        )
        if y + h + 2 > limit:
            return None
        result[name] = Tile(rects[name], (w, h), x + 1, y + 1)
        heights[x : x + w + 2] = [y + h + 2] * (w + 2)
    return result


def pack_texture(image, neutral, limit):
    """Return a compact page and UV substitutions, or retain the original layout."""
    if not 0 < limit < image.width or image.width != image.height:
        return None
    side = image.width
    rects = {}
    for d in neutral["drawables"]:
        uv = d["uvs"]
        xs = [u * side for u in uv[::2]]
        ys = [(1 - v) * side for v in uv[1::2]]
        if not xs or len(xs) != len(ys) or d["id"] in rects:
            return None
        # A few edge vertices may extend just past the transparent page.
        if min(*xs, *ys) < -4 or max(*xs, *ys) > side + 4:
            return None
        rects[d["id"]] = floor(min(xs)) - 1, floor(min(ys)) - 1, ceil(max(xs)) + 1, ceil(max(ys)) + 1
    # Never sacrifice density compared with scaling the full texture page.
    for percent in range(100, ceil(limit / side * 100) - 1, -2):
        tiles = _layout(rects, limit, percent / 100)
        if tiles:
            break
    else:
        return None
    page = Image.new("RGBA", (limit, limit))
    remap = {}
    for d in neutral["drawables"]:
        tile = tiles[d["id"]]
        x0, y0, x1, y1 = tile.source
        w, h = tile.size
        rgba = image.crop(tile.source).convert("RGBA")
        page.paste(rgba.resize((w, h), Image.Resampling.LANCZOS), (tile.x, tile.y))
        # Cubism UVs address pixel edges. EL2D nearest sampling spans the first
        # through the last texel centre, with V measured from the bottom.
        uv = d["uvs"]
        mapped = []
        for u, v in zip(uv[::2], uv[1::2], strict=True):
            x = (u * side - x0) * w / (x1 - x0) + tile.x - 0.5
            y = ((1 - v) * side - y0) * h / (y1 - y0) + tile.y - 0.5
            mapped.extend((x / (limit - 1), 1 - y / (limit - 1)))
        remap[d["id"]] = uv, mapped
    return page, remap


def remap_snapshot(data, mapping):
    for d in data["drawables"]:
        item = mapping.get(d["id"])
        if not item or d["uvs"] != item[0]:
            raise ValueError("表情快照与中立姿态的 UV 不一致")
        d["uvs"] = item[1]
