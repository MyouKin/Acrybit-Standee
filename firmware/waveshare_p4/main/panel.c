// Pure panel logic, also exercised by the host-side C tests.
#include <stdlib.h>
#include <string.h>
#include "panel.h"

enum { BUTTON_X = W - 34, MODE_Y = 34, EYE_Y = 91, CELL = 40 };

bool panel_tap(panel_state *state, int x, int y, bool on_figure) {
    // Touch targets extend beyond the disks. Hidden disks never intercept a tap.
    if (state->controls && abs(x - BUTTON_X) <= 28) {
        if (abs(y - MODE_Y) <= 28) {
            state->mode = (state->mode + 1) % 3;
            state->visible = true;
            return true;
        }
        if (abs(y - EYE_Y) <= 28) {
            state->visible = !state->visible;
            return true;
        }
    }
    // The corner stays reachable even when the upper-body view fills the panel.
    if (!on_figure || (x >= W - 64 && y < 125)) {
        state->controls = !state->controls;
        return true;
    }
    return false;
}

static inline uint16_t be16(const uint8_t *p) {
    return (uint16_t)((p[0] << 8) | p[1]);
}

bool unpack_mask(uint8_t *alpha, const uint8_t *src, size_t length) {
    if (!length || length > MASK_CAP || (length & 1)) return false;
    if (length == MASK_CAP) {
        for (size_t i = 0; i < length; i++) {
            alpha[2*i] = src[i] >> 4;
            alpha[2*i+1] = src[i] & 15;
        }
        return true;
    }
    size_t total = 0;
    for (size_t i = 0; i < length; i += 2) total += (be16(src+i) & 4095) + 1;
    if (total != W*H) return false;
    for (size_t i = 0; i < length; i += 2) {
        uint16_t word = be16(src+i);
        int run = (word & 4095) + 1;
        memset(alpha, word >> 12, run);
        alpha += run;
    }
    return true;
}

// 9 × 13 normalized UVs, interpolated at pixel centres. Convert to source indices
// only when calibration changes, leaving the refresh loop with one table lookup.
static int vertex(const uint8_t *p, int row, int size) {
    int uv = (int)be16(p) * (CELL*2-row) + (int)be16(p+36) * row;
    return (int)((int64_t)uv * (size-1) * 256 / (65535*CELL*2));
}

void project_grid(uint32_t *map, const uint8_t *grid) {
    for (int y = 0; y < H; y++) {
        const uint8_t *p = grid + y/CELL * 36;
        int row = y % CELL * 2 + 1;
        int u = vertex(p, row, CAM_W), v = vertex(p+2, row, CAM_H);
        for (int col = 0; col < W/CELL; col++) {
            p += 4;
            int right = vertex(p, row, CAM_W), bottom = vertex(p+2, row, CAM_H);
            int dx = right-u, dy = bottom-v;
            int fx = (u+128)*CELL*2 + dx, fy = (v+128)*CELL*2 + dy;
            for (int x = 0; x < CELL; x++, fx += 2*dx, fy += 2*dy)
                *map++ = (fy/(CELL*512))*CAM_W + fx/(CELL*512);
            u = right;
            v = bottom;
        }
    }
}

static inline uint16_t mix(uint16_t a, uint16_t b, unsigned t) {
    // Blend independently in RGB565, t in [0,15].
    unsigned r = ((a >> 11)*(15-t) + (b >> 11)*t + 7)/15;
    unsigned g = (((a >> 5)&63)*(15-t) + ((b >> 5)&63)*t + 7)/15;
    unsigned l = ((a&31)*(15-t) + (b&31)*t + 7)/15;
    return (r<<11) | (g<<5) | l;
}

static void button(uint16_t *out, int cy, panel_state state, bool live) {
    for (int y = -23; y <= 23; ++y) for (int x = -23; x <= 23; ++x) {
        int r = x*x + y*y;
        if (r > 23*23) continue;
        uint16_t *p = out + (cy+y)*W + BUTTON_X+x;
        uint16_t c = mix(__builtin_bswap16(*p), 0x212a, 12);
        if (r >= 21*21) c = mix(c, 0xe71f, r > 22*22 ? 4 : 9);
        int ax = abs(x), ay = abs(y);
        bool stroke;
        if (cy == MODE_Y) {
            int sun = (x-6)*(x-6)+(y+4)*(y+4);
            stroke = (ax <= 12 && ay <= 9 && (ax >= 11 || ay >= 8) && ax+ay <= 20)
                || (ax <= 10 && y <= 7 && (abs(y-abs(x+4)+2) <= 1 || abs(y-abs(x-5)-2) <= 1))
                || sun <= 5;
            for (int i = 0; i < 3; i++) {
                int d = x - (i-1)*7;
                if (d*d+(y-15)*(y-15) <= 4)
                    c = i != (int)state.mode ? 0x84b3 : i == CAMERA && !live ? 0xfd87 : 0x8ffb;
            }
        } else {
            int curve = ax*ax + 18*ay;
            stroke = (curve >= 110 && curve <= 155) || (r <= 16 && r >= 4);
            if (!state.visible && ax <= 10 && abs(x-y) <= 3) stroke = abs(x-y) <= 1;
        }
        *p = __builtin_bswap16(stroke ? 0xffff : c);
    }
}

void compose(uint16_t *out, const uint16_t *figure, const uint8_t *alpha,
             const uint16_t *camera, const uint32_t *map, panel_state state) {
    bool live = camera && state.mode == CAMERA && state.visible;
    for (int y = 0; y < H; y++) {
        unsigned t = (y*15 + H/2)/H;
        uint16_t fill = !state.visible ? 0 :
            state.mode == DUSK ? mix(0x18e7, 0x6270, t) : mix(0xb67f, 0xff9e, t);
        for (int i = y*W; i < (y+1)*W; i++) {
            unsigned a = alpha[i];
            if (a == 15) {
                out[i] = figure[i];
                continue;
            }
            uint16_t bg = live ? camera[map[i]] : fill;
            if (a) bg = mix(bg, __builtin_bswap16(figure[i]), a);
            out[i] = __builtin_bswap16(bg);
        }
    }
    if (state.controls) {
        button(out, MODE_Y, state, camera != NULL);
        button(out, EYE_Y, state, camera != NULL);
    }
}
