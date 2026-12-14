"""Bounded, local-only OpenCV intrinsic calibration from checkerboard observations."""

from __future__ import annotations

import io
import math
import threading

import cv2
import numpy as np
from PIL import Image, UnidentifiedImageError

_busy = threading.Lock()


def calibrate(images: list[bytes], columns: int, rows: int, square_mm: float) -> dict:
    if not (3 <= len(images) <= 24 and 3 <= columns <= 16 and 3 <= rows <= 16 and 0.1 <= square_mm <= 500):
        raise ValueError("需要 3–24 张棋盘格照片，请检查内角点和方格边长")
    if not _busy.acquire(blocking=False):
        raise ValueError("另一个标定任务正在计算")
    try:
        return _fit(images, columns, rows, square_mm)
    finally:
        _busy.release()


def _fit(images, columns, rows, square_mm):
    board = np.zeros((columns * rows, 3), np.float32)
    board[:, :2] = np.mgrid[0:columns, 0:rows].T.reshape(-1, 2) * square_mm
    points, accepted = [], []
    size = None
    for i, data in enumerate(images):
        # Validate headers before a decoder can allocate a full-size frame.
        try:
            with Image.open(io.BytesIO(data), formats=("PNG", "JPEG")) as im:
                if im.width * im.height > 16_000_000:
                    continue
        except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError):
            continue
        gray = cv2.imdecode(np.frombuffer(data, dtype=np.uint8), cv2.IMREAD_GRAYSCALE)
        if gray is None or gray.size > 16_000_000:
            continue
        if size and size != gray.shape[::-1]:
            raise ValueError("请使用相同分辨率和朝向的棋盘格照片")
        ratio = min(1.0, math.sqrt(1_600_000 / gray.size))
        reduced = (
            cv2.resize(gray, None, fx=ratio, fy=ratio, interpolation=cv2.INTER_AREA) if ratio < 1 else gray
        )
        ok, corners = cv2.findChessboardCornersSB(reduced, (columns, rows), cv2.CALIB_CB_NORMALIZE_IMAGE)
        if ok:
            if ratio < 1:
                corners = (corners + 0.5) * np.float32(
                    [gray.shape[1] / reduced.shape[1], gray.shape[0] / reduced.shape[0]]
                ) - 0.5
                corners = cv2.cornerSubPix(
                    gray,
                    corners,
                    (6, 6),
                    (-1, -1),
                    (cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_MAX_ITER, 20, 0.01),
                )
            size = gray.shape[::-1]
            points.append(corners)
            accepted.append(i)
    if len(points) < 3:
        raise ValueError(f"只识别到 {len(points)} 张，确保白边完整，填写横向及纵向的内角点数")
    rms, k, distortion, _, _ = cv2.calibrateCamera([board] * len(points), points, size, None, None)
    if (
        not np.isfinite([rms, *k.flatten(), *distortion.flatten()]).all()
        or rms > 10
        or not all(0.1 * size[0] <= f <= 10 * size[0] for f in [k[0, 0], k[1, 1]])
    ):
        raise ValueError("误差过大，请补拍不同方向、距离和倾角的棋盘格")
    return {
        "accepted": accepted,
        "rms": rms,
        "width": size[0],
        "height": size[1],
        "fx": k[0, 0],
        "fy": k[1, 1],
        "cx": k[0, 2],
        "cy": k[1, 2],
        "distortion": distortion.ravel()[:5].tolist(),
    }
