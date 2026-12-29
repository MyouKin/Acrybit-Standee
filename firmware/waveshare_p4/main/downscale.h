#pragma once
#include <stdint.h>
#include <string.h>
#include "panel.h"

_Static_assert(CAM_W == BG_W * 2 && CAM_H == BG_H * 2 && BG_W % 2 == 0, "2x2 RGB565 boxes");

// The CSI buffers and row strides are word-aligned. memcpy keeps aliasing legal.
static inline uint32_t camera_pair(const uint16_t *pixels) {
    uint32_t pair;
    memcpy(&pair, __builtin_assume_aligned(pixels, 4), sizeof(pair));
    return pair;
}

static inline uint16_t camera_box(const uint16_t *row0, const uint16_t *row1) {
    uint32_t a = camera_pair(row0), b = camera_pair(row1);
    // Keep B, R, G in lanes starting at bits 0, 11, 21 with two spare bits
    // each. Shift the complementary half-pair first to avoid overflow
    // at bit 31. Rotate its sum back into the same lanes, then round once.
    const uint32_t mask = 0x07e0f81fu;
    uint32_t first = (a & mask) + (b & mask);
    uint32_t other = ((a & ~mask) >> 1) + ((b & ~mask) >> 1);
    uint32_t sum = first + ((other << 17) | (other >> 15));
    uint32_t avg = ((sum + ((2u << 21) | (2u << 11) | 2u)) >> 2) & mask;
    return (uint16_t)(avg | (avg >> 16));
}

static inline void downscale(const uint16_t *restrict raw, uint16_t *restrict out) {
    for (int y = 0; y < BG_H; y++) {
        const uint16_t *r0 = raw + y * 2 * CAM_W, *r1 = r0 + CAM_W;
        uint16_t *o = out + y * BG_W;
        for (int x = 0; x < BG_W; x += 2) {
            o[x] = camera_box(r0 + 2*x, r1 + 2*x);
            o[x + 1] = camera_box(r0 + 2*x + 2, r1 + 2*x + 2);
        }
    }
}
