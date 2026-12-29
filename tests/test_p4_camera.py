"""Host checks for P4 RGB565 reduction, metering and OV5647 ISP settings."""

import json
import subprocess
from itertools import pairwise
from pathlib import Path

P4 = Path(__file__).resolve().parents[1] / "firmware/waveshare_p4"


def test_p4_rgb565_downscale(tmp_path):
    src = P4 / "main"
    binary = tmp_path / "camera"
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
            "-x",
            "c",
            "-",
            "-o",
            binary,
        ],
        input=r"""
#include <assert.h>
#include "downscale.h"

_Alignas(4) static uint16_t raw[CAM_W * CAM_H];
static uint16_t out[BG_W * BG_H];

static unsigned channel(const uint16_t *p, int shift, unsigned mask) {
    unsigned sum = ((p[0] >> shift) & mask) + ((p[1] >> shift) & mask)
                 + ((p[CAM_W] >> shift) & mask) + ((p[CAM_W + 1] >> shift) & mask);
    return ((sum + 2) >> 2) << shift;
}

static void compare(void) {
    downscale(raw, out);
    for (int y = 0; y < BG_H; ++y) {
        for (int x = 0; x < BG_W; ++x) {
            const uint16_t *p = raw + 2 * (CAM_W * y + x);
            unsigned expected = channel(p, 11, 31) | channel(p, 5, 63) | channel(p, 0, 31);
            assert(out[y * BG_W + x] == expected);
        }
    }
}

int main(void) {
    // Every RGB565 value, including the all-ones carry cases, as a flat box.
    for (int y = 0; y < CAM_H; ++y)
        for (int x = 0; x < CAM_W; ++x)
            raw[y * CAM_W + x] = (uint16_t)((y / 2) * BG_W + x / 2);
    compare();
    // Exercise mixed channel extrema, each rounding boundary and every lane.
    uint32_t seed = 5647;
    for (int pass = 0; pass < 4; ++pass) {
        for (int i = 0; i < CAM_W * CAM_H; ++i) {
            seed = seed * 1664525u + 1013904223u;
            raw[i] = (uint16_t)(seed >> 16);
        }
        compare();
    }
}
""",
        text=True,
        check=True,
    )
    subprocess.run([binary], check=True)


def test_p4_camera_meter(tmp_path):
    binary = tmp_path / "meter"
    subprocess.run(
        [
            "cc",
            "-std=c11",
            "-O2",
            "-Wall",
            "-Wextra",
            "-Werror",
            "-I",
            P4 / "main",
            "-x",
            "c",
            "-",
            "-o",
            binary,
        ],
        input=r"""
#include <assert.h>
#include "camera_meter.h"
static uint16_t image[BG_W * BG_H];

int main(void) {
    // Bright strips outside the visible portrait crop do not drive exposure.
    for (int i = 0; i < BG_W * BG_H; ++i) {
        int x = i % BG_W;
        if (x < (BG_W-W)/2 || x >= (BG_W+W)/2) image[i] = 0xffff;
    }
    camera_stats_t s = camera_meter(image);
    assert(s.valid && !s.luma && !s.clipped && !s.p10 && !s.p90);
    unsigned t = 80;
    for (int i = 0; i < 20; ++i) {
        unsigned next = camera_next_target(s, t);
        assert(next >= t && next <= t + 8);
        t = next;
    }
    assert(t == 104);
    for (int i = 0; i < BG_W * BG_H; ++i) image[i] = i < BG_W * BG_H/2 ? 0xffff : 0;
    s = camera_meter(image);
    assert(s.luma == 128 && s.p10 == 0 && s.p90 == 255 && s.clipped == 500);
    assert(s.red == 128 && s.green == 128 && s.blue == 128);
    for (int i = 0; i < 20; ++i) {
        unsigned next = camera_next_target(s, t);
        assert(next <= t && next + 8 >= t);
        t = next;
    }
    assert(t == 52);
    s = (camera_stats_t){ .luma = 106, .p90 = 197, .clipped = 5 };
    assert(camera_next_target(s, 80) == 80);
    assert(camera_next_target(s, 88) == 88);
    assert(camera_next_target(s, 52) == 56);
    s = (camera_stats_t){ .luma = 50, .p90 = 122, .clipped = 45 };
    assert(camera_next_target(s, 80) == 72);

    // Automatic mode starts at 80, even when restoring another saved target.
    unsigned automatic = camera_target_request(true, 98);
    assert(automatic == CAMERA_TARGET_AUTO);
    assert(camera_desired_target(s, automatic, 80, false) == 80);
    assert(camera_desired_target(s, automatic, 80, true) == 72);

    // Fixed values apply at the first sample and hold under either extreme.
    assert(camera_target_request(false, 0) == 52);
    assert(camera_target_request(false, UINT32_MAX) == 104);
    for (unsigned t = 52; t <= 104; ++t) {
        unsigned fixed = camera_target_request(false, t);
        assert(camera_desired_target(s, fixed, 80, false) == t);
        assert(camera_desired_target(s, fixed, 72, true) == t);
        assert(camera_desired_target((camera_stats_t){0}, fixed, t, false) == t);
        assert(camera_desired_target(s, automatic, t, false) == 80);
    }

    for (int i = 0; i < BG_W * BG_H; ++i) image[i] = 0xf800;
    s = camera_meter(image);
    assert(s.red == 255 && !s.green && !s.blue && s.luma == 54);
    uint8_t shutter[] = { 0, 0x3e, 0x80, 0x60 }, gain[] = {0xf5, 0x2c};
    camera_sensor_stats(&s, shutter, gain, 1);
    assert(s.exposure_us == 20332 && s.gain_raw == 300 && s.auto_flags == 23);
    shutter[3] = 3;
    camera_sensor_stats(&s, shutter, gain, 0);
    assert(s.auto_flags == CAMERA_SENSOR_READ);
}
""",
        text=True,
        check=True,
    )
    subprocess.run([binary], check=True)


def test_ov5647_ipa():
    config = (P4 / "sdkconfig.defaults").read_text()
    key = "CONFIG_CAMERA_OV5647_CUSTOMIZED_IPA_JSON_CONFIGURATION_FILE"
    assert f"{key}=y" in config
    path = config.split(f'{key}_PATH="')[1].split('"')[0]
    ipa = json.loads((P4 / path).read_text())["OV5647"]
    assert "awb" not in ipa and "agc" not in ipa
    weights = ipa["ian"]["luma"]["ae"]["weight"]
    assert len(weights) == 25 and weights[2] > weights[0]
    curve = ipa["aen"]["gamma"]["table"]
    assert len(curve) >= 3
    for low, high in pairwise(curve):
        assert low["luma"] < high["luma"]
        assert 0 < low["gamma_param"] < high["gamma_param"] <= 1
    ccm = ipa["acc"]["ccm"]
    for entry in [ccm["low_luma"], *ccm["table"]]:
        matrix = entry["matrix"]
        assert len(matrix) == 9
        for i in (0, 3, 6):
            assert abs(sum(matrix[i : i + 3]) - 1) < 1e-6
