"""Reproducible camera/voice fixtures, no microphone or personal photos."""

import subprocess
from pathlib import Path

import cv2
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / ".local/checks"


def checkerboards(count=8):
    # Synthetic pinhole camera observing the same planar 9x6 inner corners.
    image = np.full((900, 1200), 255, dtype=np.uint8)
    for i in range(7):
        for j in range(10):
            if (i + j) % 2 == 0:
                image[100 + i * 100 : 200 + i * 100, 100 + j * 100 : 200 + j * 100] = 0
    corners = np.float32([[0, 0], [1200, 0], [1200, 900], [0, 900]])
    world = np.c_[(corners - [600, 450]) * 0.24, np.zeros(4)]
    lens = np.array([[850.0, 0, 480], [0, 840.0, 360], [0, 0, 1]])
    rng = np.random.default_rng(4985)
    for _ in range(count):
        pose = rng.uniform([-0.42, -0.38, -0.13], [0.42, 0.38, 0.13])
        trans = rng.uniform([-43, -37, 375], [44, 36, 510])
        dst = cv2.projectPoints(world, pose, trans, lens, None)[0][:, 0].astype(np.float32)
        warped = cv2.warpPerspective(
            image, cv2.getPerspectiveTransform(corners, dst), (960, 720), borderValue=182
        )
        yield cv2.imencode(".png", warped)[1].tobytes()


def generate():
    import imageio_ffmpeg

    cv2.setNumThreads(2)
    OUT.mkdir(parents=True, exist_ok=True)
    for i, png in enumerate(checkerboards()):
        (OUT / f"board-{i}.png").write_bytes(png)
    ff = imageio_ffmpeg.get_ffmpeg_exe()
    subprocess.run(
        [
            ff,
            "-loglevel",
            "error",
            "-framerate",
            "2",
            "-i",
            str(OUT / "board-%d.png"),
            "-codec:v",
            "libvpx",
            "-crf",
            "4",
            "-b:v",
            "2400k",
            "-pix_fmt",
            "yuv420p",
            "-threads",
            "2",
            "-an",
            "-y",
            str(OUT / "checkerboards.webm"),
        ],
        check=True,
    )
    subprocess.run(
        [
            ff,
            "-loglevel",
            "error",
            "-f",
            "lavfi",
            "-i",
            "testsrc2=size=640x480:rate=24",
            "-t",
            "2",
            "-codec:v",
            "libvpx",
            "-threads",
            "2",
            "-an",
            "-y",
            str(OUT / "video.webm"),
        ],
        check=True,
    )
    sample = next(
        (ROOT / "tools/character_creator/.venv/lib").glob("python*/site-packages/skimage/data/astronaut.png"),
        None,
    )
    if sample:
        subprocess.run(
            [
                ff,
                "-loglevel",
                "error",
                "-loop",
                "1",
                "-i",
                str(sample),
                "-vf",
                "crop=340:340:55:0,scale=480:480",
                "-r",
                "12",
                "-t",
                "1",
                "-pix_fmt",
                "yuv420p",
                "-y",
                str(OUT / "face.y4m"),
            ],
            check=True,
        )


if __name__ == "__main__":
    generate()
