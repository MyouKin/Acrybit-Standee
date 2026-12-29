"""Compile a private P4 gallery. Each view carries a neutral plate and sparse expression deltas."""

import argparse
import ctypes
import json
import re
import struct
import subprocess
import tempfile
import zlib
from pathlib import Path

import numpy as np
from PIL import Image

MAIN = Path(__file__).resolve().parents[2] / "firmware/waveshare_p4/main"
POSES = 15
# Sunset is lit directly from the unfiltered portrait.
PLATES = 7


def _load(path):
    with Image.open(path) as image:
        if image.size != (320, 480) or image.mode != "RGBA":
            raise ValueError(f"{path} must be 320x480 RGBA")
        return _pixels(image)


def _pixels(image):
    r, g, b, a = np.moveaxis(np.array(image, dtype=np.uint16), 2, 0)
    alpha = np.ascontiguousarray((a + 8) // 17, dtype=np.uint8)
    rgb = np.where(alpha, ((r >> 3) << 11) | ((g >> 2) << 5) | (b >> 3), 0)
    return np.ascontiguousarray(rgb, dtype=np.uint16), alpha


def _tiles(a):
    return a.reshape(60, 8, 40, 8).transpose(0, 2, 1, 3).reshape(2400, 64)


def plate(frames, grade, look):
    data = bytearray()
    for i, (rgb, alpha) in enumerate(frames):
        c, a = rgb.copy(), alpha.copy()
        grade(c.ctypes.data, a.ctypes.data, look, 100)
        c[a == 0] = 0
        c = c.astype(">u2")
        if not i:
            data.extend(c.tobytes())
            data.extend(a.tobytes())
            base = c, a
            continue
        # XOR is its own inverse, so the firmware can restore the previous face
        # without retaining a second full-sized copy.
        diff = _tiles(c ^ base[0])
        mask = _tiles(a ^ base[1])
        changed = np.flatnonzero(np.any(diff | mask, axis=1))
        data.extend(struct.pack("<I", len(changed)))
        for index in changed:
            offset = (int(index) // 40 * 320 + int(index) % 40) * 8
            data.extend(struct.pack("<I", offset))
            data.extend(diff[index].astype(">u2").tobytes())
            data.extend(mask[index].tobytes())
    return data


def peace_rig(path):
    """Only export unfiltered pixels. All spatial effects run after articulation."""
    folder = path.with_suffix("")
    layout = json.loads((folder / "parts.json").read_text())
    data, rects = bytearray(), []
    for name in ("base", "sleeve", "hand", "lash-r", "lash-l", "smile"):
        left, top, right, bottom = layout[name]
        with Image.open(folder / f"{name}.png") as part:
            if (
                part.mode != "RGBA"
                or part.size != (right - left, bottom - top)
                or not 0 <= left < right <= 1254
                or not 0 <= top < bottom <= 1254
            ):
                raise ValueError(f"invalid {name} layer")
            source = Image.new("RGBA", (1254, 1254))
            source.paste(part, (left, top))
        # Keep offscreen texels for rotations. Use the same transform for every part.
        rgb, alpha = _pixels(source.resize((488, 488), Image.Resampling.LANCZOS))
        if name == "base":
            rgb, alpha = (np.pad(a[:478, 81:401], ((2, 0), (0, 0))) for a in (rgb, alpha))
        else:
            y, x = np.nonzero(alpha)
            if not x.size:
                raise ValueError(f"empty {name} layer")
            # Transparent guard texels for alpha-aware subpixel sampling.
            x0, y0 = int(x.min()) - 1, int(y.min()) - 1
            w, h = int(x.max()) - x0 + 2, int(y.max()) - y0 + 2
            w += w % 2
            rects.append(f"{{{x0 - 81},{y0 + 2},{w},{h}}}")
            rgb, alpha = (
                np.pad(a, ((1, 1), (1, 2)))[y0 + 1 : y0 + h + 1, x0 + 1 : x0 + w + 1] for a in (rgb, alpha)
            )
        data.extend(rgb.astype("<u2").tobytes())
        data.extend(alpha.tobytes())
    return data, rects


def build(source, output, names, upper_only, peace=None):
    if not 1 <= len(set(names)) == len(names) <= 4 or not set(upper_only) <= set(names):
        raise ValueError("expected one to four unique character IDs")
    if any(not re.fullmatch("[a-z0-9][a-z0-9_-]{0,62}", name) for name in names):
        raise ValueError("invalid character ID")
    output.mkdir(parents=True, exist_ok=True)
    data = bytearray()
    if peace and (names[0] != "myoukin" or "myoukin" not in upper_only):
        raise ValueError("the peace pose requires myoukin as the upper-only primary character")
    rows = []
    rig = "{0}"
    rects = []
    pose_length = 0
    maximum = 0
    with tempfile.TemporaryDirectory() as work:
        lib = Path(work) / "looks.so"
        subprocess.run(
            ["cc", "-std=c11", "-O3", "-fPIC", "-shared", str(MAIN / "local_style.c"), "-lm", "-o", str(lib)],
            check=True,
        )
        grade = ctypes.CDLL(str(lib)).local_style
        grade.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_uint, ctypes.c_uint]
        grade.restype = None
        if peace:
            block, rects = peace_rig(peace)
            packed = zlib.compress(block, 7)
            rig = f"{{0,{len(packed)},{len(block)}}}"
            data.extend(packed)
            pose_length = len(block)
        for name in names:
            views = []
            for v in range(1 if name in upper_only else 2):
                frames = [_load(source / name / str(v) / f"{i}.png") for i in range(POSES)]
                if not np.any(frames[0][1]):
                    raise ValueError(f"{name} empty")
                parts = []
                size = 0
                for look in range(PLATES):
                    block = plate(frames, grade, look)
                    packed = zlib.compress(block, 9)
                    parts.append(f"{{{len(data)},{len(packed)},{len(block)}}}")
                    size += len(block)
                    data.extend(packed)
                maximum = max(maximum, size)
                views.append("{" + ",".join(parts) + "}")
            if len(views) == 1:
                views.append(views[0])
            rows.append("{" + ",".join(views) + "}")
    if maximum > 9 * 1024**2 or len(data) > 7500000:
        raise ValueError(f"gallery too large: {maximum} RAM, {len(data)} flash")
    header = (
        f'#define GALLERY_IDS "{",".join(names)}"\n'
        f'#define GALLERY_PRIMARY "{names[0]}"\n'
        f"#define GALLERY_BYTES {maximum}\n"
        f"#define GALLERY_COUNT {len(names)}\n"
        "#define GALLERY_RIG_VERSION 2\n"
        f"#define PEACE_BYTES {pose_length}\n"
        f"static const entry peace_blob = {rig};\n"
        "static const art_rect rects[5] = {" + (",".join(rects) or "{0}") + "};\n"
        "static const bool upper_only[] = {" + ",".join(str(int(n in upper_only)) for n in names) + "};\n"
        "static const entry views[GALLERY_COUNT][2][7] = {\n" + ",\n".join(rows) + "\n};\n"
    )
    (output / "gallery.bin").write_bytes(data)
    (output / "gallery_data.h").write_text(header)
    print(f"{len(names)} characters, {len(data)} bytes flash, {maximum} bytes max decoded")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("characters", nargs="+")
    parser.add_argument("--upper-only", action="append", default=[])
    parser.add_argument("--peace", type=Path, help="private myoukin/model/peace.png")
    args = parser.parse_args()
    build(args.source, args.output, args.characters, args.upper_only, args.peace)
