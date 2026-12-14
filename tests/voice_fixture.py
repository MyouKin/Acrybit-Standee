"""Generate non-musical speech for Chromium's simulated microphone, outside the source archive."""

import os
import subprocess
import sys
from pathlib import Path

import imageio_ffmpeg

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from backend.speech.engine import synthesize

SAMPLES = {"zh": "你好，今天想从哪件小事聊起？", "ja": "おはようございます。今日はいい天気ですね。"}


if __name__ == "__main__":
    os.umask(0o077)
    out = ROOT / ".local/checks"
    out.mkdir(parents=True, exist_ok=True)
    for lang, text in SAMPLES.items():
        audio = synthesize(text, 1, lang)
        subprocess.run(
            [
                imageio_ffmpeg.get_ffmpeg_exe(),
                "-loglevel",
                "error",
                "-y",
                "-f",
                "wav",
                "-i",
                "pipe:0",
                "-af",
                "adelay=630,apad=pad_dur=1.4",
                "-ar",
                "48000",
                "-ac",
                "1",
                "-codec:a",
                "pcm_s16le",
                str(out / (lang + "-input.wav")),
            ],
            check=True,
            input=audio,
        )
