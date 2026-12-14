"""Reproducible, offline companion to the Studio workshop. No model/API credentials required."""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from backend.behavior.intents import procedural
from backend.behavior.motion import Adjustment, Motion, motion3, retime
from backend.persona.packs import read_json
from tools.embedded_export.manifest import read_report


def prepare(
    report: Path,
    *,
    prompt: str | None = None,
    clip: Path | None = None,
    tempo: float = 1,
    strength: float = 1,
):
    _, catalog, _ = read_report(report)
    if bool(clip) == bool(prompt):
        raise ValueError("需要选择一种动作来源")
    if clip:
        obj = read_json(clip)
        source = Motion.model_validate(obj.get("motion", obj))
    else:
        source = procedural(prompt, catalog)
    request = Adjustment(motion=source, catalog=catalog, strength=strength, tempo=tempo)
    result = retime(source, catalog, request.strength, request.tempo)
    return result, motion3(result, catalog)


def write(dest: Path, motion: Motion, baked: dict):
    data = dest.with_suffix(".acrybit.json")
    native = dest.with_suffix(".motion3.json")
    if data.exists() or native.exists():
        raise ValueError("输出文件已存在，请更换文件名前缀")
    data.parent.mkdir(parents=True, exist_ok=True)
    data.write_text(motion.model_dump_json(indent=2) + "\n")
    native.write_text(json.dumps(baked, indent=2, ensure_ascii=False) + "\n")
    return data, native


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser(description="离线生成、检查、调整及导出动作")
    parser.add_argument("report", type=Path, help="工作室导出的能力文件、检查报告或角色工程包目录")
    parser.add_argument("output", type=Path, help="输出文件名前缀")
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--prompt", help="使用离线语义动作，例如 轻轻点头")
    source.add_argument("--clip", type=Path, help="已有的 Acrybit 关键帧 JSON")
    parser.add_argument("--tempo", type=float, default=1)
    parser.add_argument("--strength", type=float, default=1)
    args = parser.parse_args()
    try:
        m, baked = prepare(
            args.report, clip=args.clip, prompt=args.prompt, tempo=args.tempo, strength=args.strength
        )
        print(*write(args.output, m, baked), sep="\n")
    except (ValueError, KeyError, OSError) as e:
        parser.error(str(e))
