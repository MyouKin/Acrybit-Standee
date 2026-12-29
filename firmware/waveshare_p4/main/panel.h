#pragma once
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include "local_style.h"

enum {
    W = 320, H = 480, CAM_W = 1280, CAM_H = 960, BG_W = 640, BG_H = 480,
    GRID = 9 * 13 * 4, MASK_CAP = W * H / 2
};
enum background { CAMERA, SKY, DUSK };
typedef struct {
    enum background mode;
    bool visible;
    bool controls;
    bool upper;
    uint8_t look;
    bool auto_sleep;
    bool fixed_view;
    bool peace, peace_active;
} panel_state;

bool panel_peace(const panel_state *state, int x, int y);
bool panel_tap(panel_state *state, int x, int y, bool on_figure);
bool unpack_mask(uint8_t *alpha, const uint8_t *src, size_t length);
bool unpack_tile_mask(uint8_t *dst, const uint8_t *src, size_t length, unsigned count);
// Each set bit (LSB first, 75 bytes) consumes a 16x16 tile from a 320-wide
// RGB atlas and 256 consecutive mask bytes. Caller verifies the popcount.
void apply_tiles(uint8_t *rgb, uint16_t *fg565, uint8_t *alpha,
                 const uint8_t *atlas, const uint8_t *mask, const uint8_t *bits);
// One index into the 640 x 480 camera background per output pixel.
void project_grid(uint32_t *map, const uint8_t *grid);
// Fill the dithered RGB565 foreground for fully opaque pixels.
void dither_figure(uint16_t *out, const uint8_t *figure, const uint8_t *alpha);
// Pre-dither the sky or dusk gradient once; both are wire-order RGB565.
void build_background(uint16_t *out, enum background mode);
// figure is RGB888, figure565 is pre-dithered opaque RGB565, out is wire-order RGB565.
// background is the pre-dithered sky/dusk frame for the current mode (sky when CAMERA has no feed).
// out, figure565, alpha and background are word-aligned frame buffers.
void compose(uint16_t *out, const uint8_t *figure, const uint16_t *figure565,
             const uint8_t *alpha, const uint16_t *camera, const uint32_t *map,
             const uint16_t *background, panel_state state);
void compose_motion(uint16_t *out, const uint8_t *figure, const uint16_t *figure565,
             const uint8_t *alpha, const uint16_t *camera, const uint32_t *map,
             const uint16_t *background, panel_state state, const int8_t *motion);
void compose_lit(uint16_t *out, const uint8_t *figure, const uint16_t *figure565,
             const uint8_t *alpha, const uint16_t *camera, const uint32_t *map,
             const uint16_t *background, panel_state state, const int8_t *motion,
             const style_light *light);

void compose_rows(uint16_t *out, const uint8_t *figure, const uint16_t *figure565,
             const uint8_t *alpha, const uint16_t *camera, const uint32_t *map,
             const uint16_t *background, panel_state state, const int8_t *motion,
             const style_light *light, int begin, int end);
void panel_controls(uint16_t *out, panel_state state, bool cam_live);
