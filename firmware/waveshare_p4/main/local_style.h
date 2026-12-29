#pragma once
#include <stdint.h>

// Apply once while building each resident pose. Native RGB565 + byte alpha
// (0..15), in place. Look IDs match the desktop, strength is a percentage.
void local_style(uint16_t *pixels, uint8_t *alpha, unsigned look, unsigned strength);

// 12 is a common multiple of the pixel palette grid (3) and light grid (4).
enum { STYLE_TILE = 12, STYLE_ROWS = 40, STYLE_COLS = 27, LIGHT_CELLS = 80*120 };
typedef struct {
    uint32_t changed[STYLE_ROWS];
    uint8_t luma[LIGHT_CELLS], blurred[LIGHT_CELLS], work[2*LIGHT_CELLS];
} style_cache;

// Consumes a fresh, fully composited native plate. Updates only affected tiles
// in the persistent wire-order output. Mark every tile after a filter change.
void style_refresh(uint16_t *pixels, uint8_t *alpha, unsigned look, unsigned strength,
                   style_cache *cache, uint16_t *wire, uint8_t *mask);

// A single compositor owns the phase map and the channel tables. Both input
// and output pixels use the LCD's byte order. No extra frame buffer is needed.
typedef struct {
    uint16_t channel[32][128];
    uint8_t phase[1536];
    uint16_t row[480];
    unsigned look, strength;
    int uniform_row;
} style_light;

const style_light *style_prepare(unsigned look, unsigned strength, int upper, uint64_t time_us);

static inline uint16_t style_pixel(const uint16_t *t, uint16_t wire) {
    unsigned c = __builtin_bswap16(wire);
    return t[c>>11] | t[32+((c>>5)&63)] | t[96+(c&31)];
}
