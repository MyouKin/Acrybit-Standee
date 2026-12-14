"""Bootstrap the optional Linux creator without changing the desktop runtime."""

import argparse
import subprocess
import sys
import tarfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
WORK = ROOT / ".local/creator"
sys.path.insert(0, str(ROOT / "scripts"))
from assets import download, publish, staging

SEE = "fc4440db7c076518e313f378e28b1504e9886a95"
PSD = "3.13.2"


def prepare_separation():
    package = download(
        f"https://codeload.github.com/shitagaki-lab/see-through/tar.gz/{SEE}",
        "see-through.tar.gz",
        "660e81cfd4f2a9f5f616fc5d335f39e51ca2a3310061b6efa7b48f6be7b53b07",
    )
    src = WORK / "see-through"
    if not src.exists():
        with staging(WORK) as tmp, tarfile.open(package) as archive:
            archive.extractall(tmp, filter="data")
            publish(tmp / f"see-through-{SEE}", src)
    if not (src / "assets").exists():
        (src / "assets").symlink_to("common/assets", target_is_directory=True)


def setup(*, binder_only: bool = False):
    WORK.mkdir(exist_ok=True, parents=True)
    if not binder_only:
        prepare_separation()
    release = download(
        f"https://github.com/tsunehimatoi/psd2live/releases/download/v{PSD}/PSD2Live-{PSD}-linux-x64.tar.gz",
        "psd2live.tar.gz",
        "8b5a07906bba8efa55a271c0b3d46184e59d3692913ca950f3e5a407b0f7e6b4",
    )
    if not (WORK / "PSD2Live/bin/PSD2Live").is_file():
        with staging(WORK) as tmp, tarfile.open(release) as archive:
            archive.extractall(tmp, filter="data")
            publish(tmp / "PSD2Live", WORK / "PSD2Live")
    command = ["uv", "sync", "--frozen", "--inexact", "--project", str(HERE)]
    if not binder_only:
        command.extend(["--group", "separation"])
    subprocess.run(command, check=True)
    if not binder_only:
        subprocess.run([sys.executable, str(HERE / "fetch_models.py")], check=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--binder-only", action="store_true", help="已有 PSD 或分件时跳过 GPU 拆层环境和权重")
    setup(binder_only=parser.parse_args().binder_only)
