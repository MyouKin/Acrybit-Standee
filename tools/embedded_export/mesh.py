"""Call the pinned EL2D Lite host generator on SDK-evaluated snapshots."""

from __future__ import annotations

import json
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image

from backend.config import LOCAL, ROOT
from backend.persona.packs import read_json, safe_path, validate_model
from tools.embedded_export.atlas import pack_texture, remap_snapshot
from tools.embedded_export.manifest import BASIS

HERE = Path(__file__).resolve().parent
WORK = LOCAL / "embedded"
EL2D = WORK / "el2d"


def check_tools():
    if not all(
        p.exists()
        for p in [
            EL2D / "tools/generate_el2d_mesh_asset.py",
            WORK / "build/el2d_mesh_simplify",
            WORK / "build/libel2d_runtime.a",
        ]
    ):
        raise ValueError("请先在工程根目录运行 ./scripts/setup.sh --embedded")


def capture(package: Path, review: Path):
    check_tools()
    meta = read_json(package / "character.json")
    if meta["kind"] != "live2d" or meta["id"] in {"mao-demo", "hiyori-demo"}:
        raise ValueError("请指定自己有权导出的 Live2D 角色")
    validate_model(safe_path(package, meta["model"]))
    node = LOCAL / "node/bin/node"
    subprocess.run(
        [
            str(node) if node.is_file() else "node",
            str(ROOT / "tools/character_creator/preview.mjs"),
            str(package),
            str(review),
            "--snapshots",
        ],
        cwd=ROOT,
        check=True,
        timeout=125,
    )
    return review / "parameters.json"


def check_mesh(path: Path, texture_count: int):
    data = read_json(path)
    if data.get("format") != "el2d-lite.drawable-snapshot" or data.get("format_version") != 1:
        raise ValueError("不支持的网格快照")
    if not 1 <= len(data["drawables"]) <= 1024:
        raise ValueError("模型规模不适合该轻量预览")
    for d in data["drawables"]:
        if (
            not 0 <= d["texture_index"] < texture_count
            or not 0 < d["vertex_count"] <= 65535
            or not 0 < d["index_count"] <= 65535
            or max(d["indices"]) >= d["vertex_count"]
            or min(d["indices"]) < 0
        ):
            raise ValueError("快照索引无效或超出轻量运行时限制")
        if not re.fullmatch(r"[\w. :@-]{1,180}", d["id"]):
            raise ValueError("此网格名不适合导出为 C 数据")
        if d.get("inverted") or d.get("color_blend") or d.get("alpha_blend"):
            raise ValueError("当前适配器仅支持普通混合和正向遮罩，请改用主机渲染或姿态平面")
    return data


def generate(package: Path, root: Path, review: Path, info: dict, texture: int, triangles: int):
    check_tools()
    meta = read_json(package / "character.json")
    if info["model"] != meta["id"]:
        raise ValueError("角色与姿态采样不匹配")
    model = safe_path(package, meta["model"])
    manifest = read_json(model)
    textures = [safe_path(model.parent, s) for s in manifest["FileReferences"]["Textures"]]
    if not 0 < len(textures) <= 4:
        raise ValueError("此导出档支持 1 到 4 张纹理")
    folder = root / "el2d"
    folder.mkdir()
    extra_smile = (review / "grin.drawables.json").is_file()
    with tempfile.TemporaryDirectory(dir=root) as working:
        mapping = None
        if manifest.get("AcrybitFace") == "psd2live-proxy-v1" and len(textures) == 1:
            neutral = check_mesh(safe_path(review, "neutral.drawables.json"), 1)
            with Image.open(textures[0]) as page:
                packed = pack_texture(page, neutral, texture)
            if packed:
                atlas, mapping = packed
                textures = [Path(working) / "atlas.png"]
                atlas.save(textures[0])
        out = _generate_source(
            textures, folder, review, texture, triangles, extra_smile, Path(working), mapping
        )
    _finish(folder, info, texture, out, extra_smile)


def _generate_source(textures, folder, review, texture, triangles, extra_smile, working, mapping):

    def snapshot(name):
        path = safe_path(review, name + ".drawables.json")
        data = check_mesh(path, len(textures))
        if mapping:
            remap_snapshot(data, mapping)
            path = working / path.name
            path.write_text(json.dumps(data))
        return str(path)

    args = [
        sys.executable,
        str(EL2D / "tools/generate_el2d_mesh_asset.py"),
        "--snapshot",
        snapshot("neutral"),
        "--symbol",
        "avatar",
        "--texture-size",
        str(texture),
        "--output-header",
        str(folder / "avatar.h"),
        "--output-source",
        str(folder / "avatar.c"),
    ]
    for tex in textures:
        args.extend(["--texture", str(tex)])
    # Older reviews used "smile" for the first native expression, which might
    # be a different emotion or include speech. Use only the isolated closed-lip pose.
    for state in BASIS:
        args.extend(["--state-snapshot", state + "=" + snapshot(state)])
    if extra_smile:
        args.extend(["--state-snapshot", "smile=" + snapshot("grin")])
    if triangles:
        args.extend(
            [
                "--lod-profile",
                "adaptive",
                "--lod-target-triangles",
                str(triangles),
                "--meshoptimizer-helper",
                str(WORK / "build/el2d_mesh_simplify"),
            ]
        )
    proc = subprocess.run(args, capture_output=True, text=True, timeout=150, check=False)
    if proc.returncode:
        raise ValueError("EL2D 生成失败，可不指定三角形预算后重试。" + proc.stderr[-300:])
    return json.loads(proc.stdout)


def _finish(folder, info, texture, out, extra_smile):
    if extra_smile:
        header = folder / "avatar.h"
        declaration = "extern const el2d_mesh_model avatar_smile;"
        header.write_text(
            header.read_text().replace(declaration, declaration + "\n#define ACRYBIT_SMILE_BASIS 1")
        )
    for file in ["pose_adapter.c", "pose_adapter.h"]:
        shutil.copyfile(HERE / file, folder / file)
    for f in ["NOTICE", "LICENSE"]:
        shutil.copyfile(EL2D / f, folder / (f + ".el2d"))
    # Upstream's printf-like formatting may produce 0f, which is not a C11 literal.
    source = folder / "avatar.c"
    lines = source.read_text().splitlines(keepends=True)
    for i, line in enumerate(lines):
        if '"' not in line:
            lines[i] = re.sub(r"(?<![\w.\-+])(-?\d+)f\b", r"\1.0f", line)
    source.write_text("".join(lines))
    info.update(
        runtime="el2d-lite",
        commit=(WORK / "revision").read_text().strip(),
        state_basis=[*BASIS, "smile"] if extra_smile else list(BASIS),
        texture_limit=texture,
        triangles=out["lod"].get("output_total_triangles", out["crop"]["output_total_triangles"]),
        original_triangles=out["crop"]["original_total_triangles"],
        supported_pose=[
            "head.yaw",
            "head.pitch",
            "head.roll",
            "eyes.left_open",
            "eyes.right_open",
            "eyes.smile",
            "mouth.open",
            "mouth.form",
            "gaze.x",
            "gaze.y",
            "breath",
        ],
        layers="normal blend, non-inverted masks, delta poses",
        entry="el2d/pose_adapter.c",
    )


def compile_host(root: Path, output: Path):
    """Compile a test harness for sources just produced locally, never for received archives."""
    check_tools()
    folder = root / "el2d"
    subprocess.run(
        [
            "cc",
            "-O2",
            "-std=c11",
            "-I",
            str(EL2D / "include"),
            "-I",
            str(folder),
            str(HERE / "host.c"),
            str(folder / "pose_adapter.c"),
            str(folder / "avatar.c"),
            str(WORK / "build/libel2d_runtime.a"),
            "-lm",
            "-o",
            str(output),
        ],
        check=True,
        timeout=120,
    )


def pixels(data: bytes, w: int, h: int) -> Image.Image:
    rgb = np.frombuffer(data, ">u2").reshape(h, w)
    return Image.fromarray(
        np.stack(
            [(rgb >> 11) * 255 // 31, ((rgb >> 5) & 63) * 255 // 63, (rgb & 31) * 255 // 31], axis=-1
        ).astype("uint8")
    )


def proof(root: Path, info: dict):
    folder = root / "host"
    folder.mkdir()
    binary = folder / "preview"
    compile_host(root, binary)
    w = info["display"]["width"]
    h = info["display"]["height"]
    poses = [
        (0, 0, 0, 1, 1, 0, 0, 0, 0, 0, 0),
        (0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0),
        (0, 0, 0, 1, 1, 1, 0, 0, 0, 0, 0),
        (-0.6, 0.12, 0, 1, 1, 0, 0.3, -0.3, 0, 0.2, 0.6),
        (0.2, 0, -0.22, 0, 1, 0.25, 0.5, 0, 0, 0.14, 0.87),
    ]
    raw = subprocess.run(
        [str(binary), str(w), str(h)],
        input="".join(" ".join(map(str, row)) + "\n" for row in poses).encode(),
        stdout=subprocess.PIPE,
        check=True,
        timeout=20,
    ).stdout
    final = Image.new("RGB", (len(poses) * w, h))
    differences = []
    arrays = np.frombuffer(raw, ">u2").reshape(len(poses), h, w)
    for i, frame in enumerate(arrays):
        final.paste(pixels(frame.tobytes(), w, h), (i * w, 0))
        differences.append(int(np.count_nonzero(frame != arrays[0])))
    final.save(folder / "preview.png")
    info["host_check"] = {
        "format": "RGB565",
        "size": [w, h],
        "poses": ["neutral", "blink", "mouth", "turn", "wink"],
        "changed_pixels": differences,
        "verified_on_chip": False,
    }
    if not any(differences):
        raise ValueError("未观察到姿态差异，请检查参数映射")
