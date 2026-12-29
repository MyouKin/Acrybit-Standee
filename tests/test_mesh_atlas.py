"""PSD2Live export can repack sparse texture pages without access to a proprietary character."""

import copy

import pytest
from PIL import Image

from tools.embedded_export.atlas import pack_texture, remap_snapshot


def quad(name, x, y, w, h):
    return {
        "id": name,
        "positions": [1, 2, 3, 4],
        "uvs": [x / 512, 1 - y / 512, (x + w) / 512, 1 - (y + h) / 512],
    }


def test_sparse_atlas_keeps_iris_and_lip_texels_and_all_pose_uvs():
    image = Image.new("RGBA", (512, 512))
    neutral = {
        "drawables": [quad("body", 0, 0, 220, 192), quad("iris", 280, 1, 26, 26), quad("lip", 365, 3, 19, 12)]
    }
    image.putpixel((288, 8), (216, 125, 231, 255))
    image.putpixel((369, 11), (193, 72, 80, 172))
    page, mapping = pack_texture(image, neutral, 192)
    assert page.size == (192, 192)
    pose = copy.deepcopy(neutral)
    pose["drawables"].reverse()
    remap_snapshot(pose, mapping)
    for name, width, height, dx, dy, pixel in [
        ("iris", 26, 26, 8, 7, (288, 8)),
        ("lip", 19, 12, 4, 8, (369, 11)),
    ]:
        obj = next(d for d in pose["drawables"] if d["id"] == name)
        assert obj["positions"] == [1, 2, 3, 4]
        u, v, u2, v2 = obj["uvs"]
        assert (u2 - u) * 191 == pytest.approx(width)
        assert (v - v2) * 191 == pytest.approx(height)
        x, y = round(u * 191 + 0.5), round((1 - v) * 191 + 0.5)
        assert page.getpixel((x + dx, y + dy)) == image.getpixel(pixel)
    mismatch = copy.deepcopy(neutral)
    mismatch["drawables"][0]["uvs"][0] += 0.1
    with pytest.raises(ValueError, match="UV"):
        remap_snapshot(mismatch, mapping)
