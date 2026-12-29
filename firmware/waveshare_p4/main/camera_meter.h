#pragma once
#include <stdbool.h>
#include <stdint.h>
#include "panel.h"

enum {
    CAMERA_AUTO_EXPOSURE = 1, CAMERA_AUTO_GAIN = 2, CAMERA_AUTO_WB = 4,
    CAMERA_ADAPTIVE_TARGET = 8, CAMERA_SENSOR_READ = 16,
};

enum {
    CAMERA_TARGET_AUTO = 0, CAMERA_TARGET_MIN = 52,
    CAMERA_TARGET_DEFAULT = 80, CAMERA_TARGET_MAX = 104,
};

static inline unsigned camera_target_request(bool automatic, unsigned target) {
    if (automatic) return CAMERA_TARGET_AUTO;
    if (target < CAMERA_TARGET_MIN) return CAMERA_TARGET_MIN;
    return target > CAMERA_TARGET_MAX ? CAMERA_TARGET_MAX : target;
}

typedef struct {
    unsigned valid, luma, p10, p90, clipped;
    unsigned red, green, blue;
    unsigned target, exposure_us, gain_raw, auto_flags;
} camera_stats_t;

static inline void camera_sensor_stats(camera_stats_t *s, const uint8_t shutter[4],
                                       const uint8_t gain[2], uint8_t wb) {
    // RAW10 binning mode: HTS 0x0704 (1796), pixel clock 88.333333 MHz.
    unsigned lines16 = ((shutter[0] & 15) << 16) | (shutter[1] << 8) | shutter[2];
    s->exposure_us = ((uint64_t)lines16 * 1796 * 1000000 + 8*88333333) / (16*88333333);
    s->gain_raw = ((gain[0] & 3) << 8) | gain[1];
    s->auto_flags = CAMERA_SENSOR_READ;
    if (!(shutter[3] & 1)) s->auto_flags |= CAMERA_AUTO_EXPOSURE;
    if (!(shutter[3] & 2)) s->auto_flags |= CAMERA_AUTO_GAIN;
    if (wb & 1) s->auto_flags |= CAMERA_AUTO_WB;
}

// Meter the default portrait crop, independent of the character and buttons.
// Only read a sparse grid and keep its aggregate values.
static inline camera_stats_t camera_meter(const uint16_t *pixels) {
    enum { NX = 32, NY = 30, N = NX*NY, DX = W/NX, DY = H/NY };
    _Static_assert(W % NX == 0 && H % NY == 0 && H == BG_H, "portrait metering grid");
    uint16_t bins[256] = {0};
    unsigned red = 0, green = 0, blue = 0, sum = 0, clipped = 0;
    for (int y = DY/2; y < H; y += DY) {
        const uint16_t *row = pixels + y*BG_W + (BG_W-W)/2;
        for (int x = DX/2; x < W; x += DX) {
            unsigned px = row[x];
            unsigned r = px >> 11, g = (px >> 5) & 63, b = px & 31;
            r = r*8 + (r >> 2);
            g = g*4 + (g >> 4);
            b = b*8 + (b >> 2);
            unsigned luma = (54*r + 183*g + 19*b + 128) >> 8;
            red += r;
            green += g;
            blue += b;
            sum += luma;
            ++bins[luma];
            clipped += luma >= 248;
        }
    }
    camera_stats_t s = {
        .valid = 1, .luma = (sum+N/2)/N, .clipped = (clipped*1000+N/2)/N,
        .red = (red+N/2)/N, .green = (green+N/2)/N, .blue = (blue+N/2)/N,
    };
    unsigned total = 0;
    for (int i = 0; i < 256; ++i) {
        total += bins[i];
        if (total < N/10) ++s.p10;
        if (total < 9*N/10) ++s.p90;
    }
    return s;
}

// The ESP OV5647 driver accepts an AE luminance target (default 80), not
// a shutter time. Leave exposure, gain and flicker timing to the sensor.
static inline unsigned camera_next_target(camera_stats_t s, unsigned t) {
    if (s.clipped >= 40 || s.luma > 174)
        return t > CAMERA_TARGET_MIN+8 ? t-8 : CAMERA_TARGET_MIN;
    if (s.luma < 88 && s.p90 < 186 && s.clipped < 8)
        return t < CAMERA_TARGET_MAX-8 ? t+8 : CAMERA_TARGET_MAX;
    // Hold a wide dead band so an isolated light or a changing composition
    // cannot continually push the sensor from one AE target to the other.
    if (t > CAMERA_TARGET_DEFAULT && (s.luma > 118 || s.p90 > 224 || s.clipped >= 18))
        return t-4;
    if (t < CAMERA_TARGET_DEFAULT && s.luma < 145 && s.p90 < 216 && s.clipped < 10)
        return t+4;
    return t;
}

static inline unsigned camera_desired_target(camera_stats_t s, unsigned request,
                                             unsigned current, bool was_adaptive) {
    if (request != CAMERA_TARGET_AUTO) return request;
    // Give the sensor one sampling period to settle on startup or a mode switch.
    return was_adaptive ? camera_next_target(s, current) : CAMERA_TARGET_DEFAULT;
}
