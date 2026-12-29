"""Bounded, self-contained VRM 0.x / 1.0 glTF binaries. Never resolve a model URI."""

import io
import json
import struct
from pathlib import Path

from PIL import Image


def validate_vrm(path: Path, thumbnail: Path | None = None):
    def reject():
        raise ValueError("请选择完整、自包含的 VRM 0.x 或 1.0 人形角色")

    def index(value, seq):
        if type(value) is not int or not 0 <= value < len(seq):
            reject()
        return seq[value]

    size = path.stat().st_size
    if not 36 <= size <= 192 * 1024**2:
        raise ValueError("VRM 文件须小于 192 MiB")
    with path.open("rb") as stream:
        magic, version, length, n, kind = struct.unpack("<4sIII4s", stream.read(20))
        if (magic, version, length, kind) != (b"glTF", 2, size, b"JSON") or n > min(8 * 1024**2, size - 28):
            reject()
        try:
            doc = json.loads(stream.read(n))
            length, kind = struct.unpack("<I4s", stream.read(8))
            offset = stream.tell()
            if length + offset != size or kind != b"BIN\0" or doc["asset"]["version"] != "2.0":
                reject()
            buffers = doc["buffers"]
            if len(buffers) != 1 or "uri" in buffers[0] or not 0 <= length - buffers[0]["byteLength"] <= 3:
                reject()
            ext = doc["extensions"]
            if "VRMC_vrm" in ext:
                vrm = ext["VRMC_vrm"]
                bones = vrm["humanoid"]["humanBones"]
                preview = vrm.get("meta", {}).get("thumbnailImage")
            else:
                vrm = ext["VRM"]
                bones = {b["bone"]: b for b in vrm["humanoid"]["humanBones"]}
                tex = vrm.get("meta", {}).get("texture", -1)
                preview = index(tex, doc["textures"])["source"] if tex is not None and tex != -1 else None
            nodes = doc["nodes"]
            if len(nodes) > 8192 or not doc["meshes"] or len(doc["meshes"]) > 1024:
                reject()
            for name in ("hips", "head", "spine"):
                index(bones[name]["node"], nodes)
            # Bound decoded arrays, including sparse accessors, before the GPU loader sees them.
            counts = [a["count"] for a in doc["accessors"]]
            if (
                len(counts) > 32768
                or any(type(c) is not int or not 0 < c <= 4_000_000 for c in counts)
                or sum(counts) > 32_000_000
            ):
                reject()
            views = doc["bufferViews"]
            for view in views:
                at, num = view.get("byteOffset", 0), view["byteLength"]
                if view["buffer"] != 0 or not 0 <= at < at + num <= length:
                    reject()
            images = doc.get("images", [])
            if len(images) > 256:
                reject()
            pixels = 0
            for i, image in enumerate(images):
                if "uri" in image or image.get("mimeType") not in ("image/png", "image/jpeg", "image/webp"):
                    reject()
                view = index(image["bufferView"], views)
                stream.seek(offset + view.get("byteOffset", 0))
                with Image.open(io.BytesIO(stream.read(view["byteLength"]))) as im:
                    pixels += im.width * im.height
                    if (
                        im.format not in ("PNG", "JPEG", "WEBP")
                        or max(im.size) > 8192
                        or pixels > 96 * 1024**2
                    ):
                        raise ValueError("VRM 纹理超出预算，请压缩后再导入")
                    if i == preview and thumbnail is not None:
                        im.thumbnail((320, 320))
                        im.convert("RGBA").save(thumbnail, format="PNG")
        except (
            AttributeError,
            KeyError,
            TypeError,
            IndexError,
            RecursionError,
            OverflowError,
            struct.error,
        ) as exc:
            raise ValueError("VRM 数据或人形骨架不完整") from exc
