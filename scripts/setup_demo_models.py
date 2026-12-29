"""Install the two licensed demo packages and Web Framework from Live2D's release."""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import zipfile
from datetime import UTC, datetime
from pathlib import Path

from assets import ROOT, download, publish, sha256, staging

VERSION = "CubismSdkForWeb-5-r.5"
URL = f"https://cubism.live2d.com/sdk-web/bin/{VERSION}.zip"
SHA256 = "67064a7fb1812cf502f5c4a03bfe12cc638c75a621bb4acf06bb28763df06ba0"
LICENSES = [
    "https://www.live2d.com/en/sdk/download/web/",
    "https://www.live2d.com/eula/live2d-proprietary-software-license-agreement_en.html",
    "https://www.live2d.com/eula/live2d-open-software-license-agreement_en.html",
    "https://www.live2d.com/eula/live2d-free-material-license-agreement_en.html",
    "https://www.live2d.com/en/learn/sample/model-terms/",
]


def install(archive: Path):
    output = ROOT / ".local"
    models = {"Mao": "mao-demo", "Hiyori": "hiyori-demo"}
    if sha256(archive) != SHA256:
        raise ValueError("SDK 校验失败，请选择官网的 Cubism 5 SDK for Web R5 原始压缩包")
    with staging(output) as work, zipfile.ZipFile(archive) as z:
        for file in z.namelist():
            path = file.removeprefix(VERSION + "/")
            if file.endswith("/") or not path.startswith(
                (
                    "Core/",
                    "Framework/src/",
                    "Framework/Shaders/",
                    "Framework/LICENSE",
                    "LICENSE",
                    "NOTICE",
                    "Samples/Resources/Mao/",
                    "Samples/Resources/Hiyori/",
                )
            ):
                continue
            dest = (work / path).resolve()
            if not dest.is_relative_to(work):
                raise ValueError(file)
            dest.parent.mkdir(parents=True, exist_ok=True)
            with z.open(file) as src, dest.open("wb") as dst:
                shutil.copyfileobj(src, dst)
        for name, slug in models.items():
            parent = work / "demos" / slug
            parent.mkdir(parents=True)
            (work / "Samples" / "Resources" / name).rename(parent / "model")
            for doc in (ROOT / "characters" / slug).iterdir():
                if doc.is_file():
                    shutil.copy2(doc, parent / doc.name)
        sdk = work / "sdk"
        sdk.mkdir()
        for folder in ("Core", "Framework"):
            (work / folder).rename(sdk / folder)
        for doc in work.glob("*.md"):
            shutil.copy2(doc, sdk / doc.name)
        (sdk / "source.json").write_text(
            json.dumps(
                {
                    "version": VERSION,
                    "url": URL,
                    "sha256": SHA256,
                    "models": models,
                    "licenses": LICENSES,
                    "installed_at": datetime.now(UTC).isoformat(),
                },
                indent=2,
            )
        )
        # Portable desktops carry just the native esbuild CLI. Same entry points as the source build.
        cli = ROOT / "tools" / ("esbuild.exe" if os.name == "nt" else "esbuild")
        if cli.is_file():
            spec = json.loads((ROOT / "configs/cubism.json").read_text(encoding="utf-8"))
            if spec["archive"] != SHA256:
                raise ValueError("SDK 版本与启动器不匹配")
            subprocess.run(
                [
                    str(cli),
                    "--bundle",
                    "--format=iife",
                    "--target=es2022",
                    "--global-name=AcrybitCubism",
                    "--legal-comments=inline",
                    "--loader=ts",
                    "--outfile=../../runtime.js",
                ],
                check=True,
                input="\n".join(spec["entry"]).encode("utf-8"),
                cwd=sdk / "Framework/src",
                creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
            )
        publish(work / "demos", output / "demos")
        publish(sdk, output / "sdk")
    print("已安装 Cubism Web R5、Mao 和 Hiyori。本机私用文件位于 .local/ 下。")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--accept-licenses", action="store_true", help="已阅读并同意 SDK 和两份素材条款")
    parser.add_argument("--archive", type=Path, help="使用本机的官方 R5 压缩包")
    args = parser.parse_args()
    if not args.accept_licenses:
        parser.error("请先阅读并同意以下条款，再使用 --accept-licenses\n" + "\n".join(LICENSES))
    (ROOT / ".local").mkdir(exist_ok=True)
    install(args.archive or download(URL, VERSION + ".zip", SHA256))
