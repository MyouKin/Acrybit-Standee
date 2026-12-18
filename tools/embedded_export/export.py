"""Export a device manifest, optional baked frames or EL2D Lite C data from a user-owned package."""

from __future__ import annotations

import argparse
import os
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from tools.embedded_export import manifest, mesh


def export(
    src: Path,
    dest: Path,
    *,
    profile=manifest.DEFAULT_PROFILE,
    fps=None,
    mode="manifest",
    converted=None,
    host_check=False,
    texture=768,
    triangles=0,
):
    src = src.resolve(strict=True)
    dest = dest.resolve()
    if dest.exists() or dest.is_relative_to(src):
        raise ValueError("请为导出指定一个未使用的目录，放在角色包外")
    if host_check and mode != "el2d":
        raise ValueError("--host-check 仅用于 EL2D Lite")
    if not 128 <= texture <= 1536 or not 0 <= triangles <= 65535:
        raise ValueError("纹理或三角形预算无效")
    dest.parent.mkdir(exist_ok=True, parents=True)
    with tempfile.TemporaryDirectory(dir=dest.parent, prefix=".acrybit-device-") as tmp:
        root = Path(tmp) / "device"
        root.mkdir()
        report, cat, review = manifest.read_report(
            mesh.capture(src, Path(tmp) / "snapshots") if mode == "el2d" else src
        )
        info = manifest.device_info(report, cat, profile, fps)
        if mode == "planes":
            manifest.bake_planes(root, review, report, info)
        elif mode == "el2d":
            mesh.generate(src, root, review, info, texture, triangles)
            if host_check:
                mesh.proof(root, info)
        elif mode == "p4":
            if not converted:
                raise ValueError("请指定 --converted 目录，提供已转换的 .l2d 和配套纹理")
            manifest.copy_converted(root, Path(converted), info)
        elif mode == "manifest":
            info["runtime"] = "descriptor"
        else:
            raise ValueError("未知输出类型")
        manifest.finish(root, info)
        root.rename(dest)
    return info


if __name__ == "__main__":
    os.umask(0o077)
    cli = argparse.ArgumentParser(description="Acrybit 桌面到嵌入式资产导出")
    cli.add_argument("src", type=Path, help="自有角色包目录，或工作室导出的 capabilities.json（清单模式）")
    cli.add_argument("dest", type=Path, help="新输出目录")
    cli.add_argument("--mode", choices=["manifest", "planes", "el2d", "p4"], default="manifest")
    cli.add_argument("--profile", choices=manifest.PROFILES, default=manifest.DEFAULT_PROFILE)
    cli.add_argument("--fps", type=int, help="覆盖目标帧率")
    cli.add_argument("--texture", type=int, default=768, help="EL2D 纹理长边上限")
    cli.add_argument("--triangles", type=int, default=0, help="EL2D 可选减面预算，默认保留原网格")
    cli.add_argument("--host-check", action="store_true", help="将本次生成的 C 数据在 PC 编译并绘制五张姿态")
    cli.add_argument("--converted", type=Path, help="P4 外置工具生成的目录")
    args = cli.parse_args()
    try:
        info = export(**vars(args))
    except (ValueError, KeyError, OSError) as e:
        cli.error(str(e))
    print(args.dest / "acrybit.json")
    if "host_check" in info:
        print(info["host_check"])
