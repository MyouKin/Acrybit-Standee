"""Optional local speech and tracker assets, installed outside Git."""

import argparse
import json
import tarfile

from assets import ROOT, download, publish, staging
from hf_assets import fetch


def install(parts):
    target = ROOT / ".local/models"
    target.mkdir(exist_ok=True, parents=True)
    if "zh" in parts:
        name = "vits-melo-tts-zh_en.tar.bz2"
        source = download(
            "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/" + name,
            name,
            "e58351ed7149f290a54534538badd4077cdbe6fddc964b24d0bee870415d1514",
        )
        with staging(target) as work, tarfile.open(source) as compressed:
            compressed.extractall(work, filter="data")
            publish(work / "vits-melo-tts-zh_en", target / "vits-melo-tts-zh_en")
    if "sensevoice" in parts:
        bundle = download(
            "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/"
            "sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2025-09-09.tar.bz2",
            "sensevoice.tar.bz2",
            "7305f7905bfcf77fa0b39388a313f3da35c68d971661a65475b56fb2162c8e63",
        )
        with staging(target) as work, tarfile.open(bundle) as compressed:
            for item in compressed:
                name = item.name.rsplit("/", 1)[-1]
                if item.isfile() and name in {"tokens.txt", "model.int8.onnx", "README.md", "LICENSE"}:
                    item.name = name
                    compressed.extract(item, work / "sensevoice", filter="data")
            publish(work / "sensevoice", target / "sensevoice")
    if "face" in parts:
        download(
            "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
            "face_landmarker.task",
            "64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff",
        )
    for size in ["tiny", "small"]:
        if size in parts:
            fetch(target, {"whisper-" + size: json.loads((ROOT / "configs/whisper.json").read_text())[size]})


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("assets", nargs="+", choices=["zh", "face", "tiny", "small", "sensevoice"])
    install(parser.parse_args().assets)
