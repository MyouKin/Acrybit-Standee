"""Optional EL2D Lite host toolchain. Firmware and the Cubism runtime are separate."""

import shutil
import subprocess
import tarfile
import tempfile
from pathlib import Path

from assets import ROOT, download

COMMIT = "89ff8fcc8e41d242d399bd9b79169395f3cbe0d8"
DIGEST = "256b5b48ca8432cc024600c3fb9d4aedae8ccc0b2bc41feb3abc6b6f659360cf"


def setup():
    for command in ["cmake", "ctest", "cc", "c++", "make"]:
        if not shutil.which(command):
            raise SystemExit(f"缺少本机工具 {command}，未更改系统配置。")
    work = ROOT / ".local/embedded"
    work.mkdir(exist_ok=True, parents=True)
    source = work / "el2d"
    marker = work / "revision"
    if not marker.exists() or marker.read_text().strip() != COMMIT:
        if source.exists():
            raise SystemExit(f"已有未登记的 EL2D Lite 目录 {source}，请先移到其他位置。")
        package = download(
            f"https://codeload.github.com/zidongmo/el2d-lite/tar.gz/{COMMIT}", "el2d-lite.tar.gz", DIGEST
        )
        with tempfile.TemporaryDirectory(dir=work) as tmp, tarfile.open(package) as archive:
            archive.extractall(tmp, filter="data")
            (Path(tmp) / f"el2d-lite-{COMMIT}").rename(source)
        marker.write_text(COMMIT + "\n")
    subprocess.run(["cmake", "-S", "el2d", "-B", "build", "-DCMAKE_BUILD_TYPE=Release"], cwd=work, check=True)
    subprocess.run(["cmake", "--build", "build", "--parallel", "2"], cwd=work, check=True)
    subprocess.run(["ctest", "--test-dir", "build", "--output-on-failure"], cwd=work, check=True)


if __name__ == "__main__":
    setup()
