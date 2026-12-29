"""Compare every P4 camera index against the previous per-pixel UV calculation."""

import subprocess
from pathlib import Path

import numpy as np


def test_grid_matches_quarter_pixel_reference(tmp_path):
    src = Path(__file__).resolve().parents[1] / "firmware/waveshare_p4/main"
    binary = tmp_path / "project"
    subprocess.run(
        [
            "cc",
            "-std=c11",
            "-O2",
            "-Wall",
            "-Wextra",
            "-Werror",
            "-I",
            src,
            src / "panel.c",
            "-x",
            "c",
            "-",
            "-o",
            binary,
        ],
        input=r"""
#include <stdio.h>
#include "panel.h"
int main(void) {
    static uint32_t map[W * H];
    uint8_t grid[GRID];
    while (fread(grid, 1, GRID, stdin) == GRID) {
        project_grid(map, grid);
        if (fwrite(map, sizeof(map[0]), W * H, stdout) != W * H) return 1;
    }
    return ferror(stdin);
}
""",
        text=True,
        check=True,
    )

    rng = np.random.default_rng(5647)
    grids = rng.integers(0, 65536, (16, 13, 9, 2), dtype=np.int64)
    grids[0] = 0
    grids[1] = 65535
    grids[2] = (grids[2] & 1) * 65535
    grids[3, :, :, 0] = np.rint(np.linspace(65535, 0, 9))
    grids[3, :, :, 1] = np.rint(np.linspace(0, 65535, 13))[:, None]
    output = subprocess.check_output([binary], input=grids.astype(">u2").tobytes())
    maps = np.frombuffer(output, np.uint32).reshape(len(grids), 480, 320)

    # Cell boundaries lie 160 quarter pixels apart. Preserve the old truncation
    # to u16 UV before rounding onto the 640 x 480 source image.
    span = 160
    col, tx = np.divmod(4 * np.arange(320) + 2, span)
    row, ty = np.divmod(4 * np.arange(480) + 2, span)
    tx = tx[None, :, None]
    ty = ty[:, None, None]
    for grid, actual in zip(grids, maps, strict=True):
        lines = grid[:, col] * (span - tx) + grid[:, col + 1] * tx
        uv = (lines[row] * (span - ty) + lines[row + 1] * ty) // (span * span)
        xy = (uv * [639, 479] + 32767) // 65535
        np.testing.assert_array_equal(actual, xy[:, :, 1] * 640 + xy[:, :, 0])
