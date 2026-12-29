// Pure panel logic, also exercised by the host-side C tests.
#include <stdlib.h>
#include <string.h>
#include "panel.h"
#include "solved_pose.h"

enum {
    BUTTON_X = W - 34, MODE_Y = 34, SPACING = 57, BUTTON_HALF = 22,
    EYE_Y = MODE_Y + SPACING, VIEW_Y = EYE_Y + SPACING, LOOK_Y = VIEW_Y + SPACING,
    SLEEP_Y = LOOK_Y + SPACING,
    BUTTON_SPAN = BUTTON_HALF * 2 + 1, CELL = 40,
};

static const uint8_t expand5[32] = {
    0, 8, 16, 25, 33, 41, 49, 58, 66, 74, 82, 90, 99, 107, 115, 123,
    132, 140, 148, 156, 165, 173, 181, 189, 197, 206, 214, 222, 230, 239, 247, 255
};
static const uint8_t expand6[64] = {
    0, 4, 8, 12, 16, 20, 24, 28, 32, 36, 40, 45, 49, 53, 57, 61,
    65, 69, 73, 77, 81, 85, 89, 93, 97, 101, 105, 109, 113, 117, 121, 125,
    130, 134, 138, 142, 146, 150, 154, 158, 162, 166, 170, 174, 178, 182, 186, 190,
    194, 198, 202, 206, 210, 215, 219, 223, 227, 231, 235, 239, 243, 247, 251, 255
};

bool panel_peace(const panel_state *state, int x, int y) {
    return state->controls && state->fixed_view && state->peace &&
           abs(x - BUTTON_X) <= 28 && abs(y - VIEW_Y) <= 28;
}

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
        if (abs(y - VIEW_Y) <= 28) {
            if (!state->fixed_view) state->upper = !state->upper;
            return true;
        }
        if (abs(y - LOOK_Y) <= 28) {
            state->look = (state->look + 1) % 8;
            return true;
        }
        if (abs(y - SLEEP_Y) <= 28) {
            state->auto_sleep = !state->auto_sleep;
            return true;
        }
    }
    // The corner stays reachable even when the upper-body view fills the panel.
    if (!on_figure || (x >= W - 64 && y <= SLEEP_Y + 28)) {
        state->controls = !state->controls;
        return true;
    }
    return false;
}

static inline uint16_t be16(const uint8_t *p) {
    return (uint16_t)((p[0] << 8) | p[1]);
}

enum { SIDE = 16, AREA = SIDE * SIDE, COLS = W / SIDE, TILES = W * H / AREA };
_Static_assert(W % SIDE == 0 && H % SIDE == 0 && TILES == 600, "P4 tile geometry");

bool unpack_tile_mask(uint8_t *alpha, const uint8_t *src, size_t length, unsigned count) {
    if (!count || count > TILES || !length || length > count * (AREA / 2) || (length & 1)) return false;
    if (length == count * (AREA / 2)) {
        for (size_t i = 0; i < length; i++) {
            alpha[2*i] = src[i] >> 4;
            alpha[2*i+1] = src[i] & 15;
        }
        return true;
    }
    size_t total = 0;
    for (size_t i = 0; i < length; i += 2) total += (be16(src+i) & 4095) + 1;
    if (total != count * AREA) return false;
    for (size_t i = 0; i < length; i += 2) {
        uint16_t word = be16(src+i);
        int run = (word & 4095) + 1;
        memset(alpha, word >> 12, run);
        alpha += run;
    }
    return true;
}

bool unpack_mask(uint8_t *alpha, const uint8_t *src, size_t length) {
    return unpack_tile_mask(alpha, src, length, TILES);
}

// Evaluate each grid edge once per scanline. Keep both half-pixel weights
// unrounded until the final UV division, including when the grid is mirrored.
enum { SPAN = 2 * CELL, GRID_STRIDE = (W / CELL + 1) * 4 };

static inline int edge(const uint8_t *p, int row) {
    return be16(p) * (SPAN - row) + be16(p + GRID_STRIDE) * row;
}

static inline uint32_t sample_index(uint32_t value, uint32_t size) {
    uint32_t uv = value / (SPAN * SPAN);
    return (uv * (size - 1) + 32767u) / 65535u;
}

void project_grid(uint32_t *map, const uint8_t *grid) {
    for (int y = 0; y < H; y++) {
        const uint8_t *p = grid + (y / CELL) * GRID_STRIDE;
        int row = 2 * (y % CELL) + 1;
        int left_u = edge(p, row), left_v = edge(p + 2, row);
        for (int col = 0; col < W / CELL; col++) {
            p += 4;
            int right_u = edge(p, row), right_v = edge(p + 2, row);
            int du = right_u - left_u, dv = right_v - left_v;
            int u = left_u * SPAN + du, v = left_v * SPAN + dv;
            for (int x = 0; x < CELL; x++, u += 2 * du, v += 2 * dv)
                *map++ = sample_index(v, BG_H) * BG_W + sample_index(u, BG_W);
            left_u = right_u;
            left_v = right_v;
        }
    }
}

// 8 x 8 Bayer thresholds. 8-bit intermediates are rounded through an ordered
// dither because the panel stores only 5-6 bits per channel.
static const uint8_t bayer[8][8] = {
    { 0,32, 8,40, 2,34,10,42}, {48,16,56,24,50,18,58,26},
    {12,44, 4,36,14,46, 6,38}, {60,28,52,20,62,30,54,22},
    { 3,35,11,43, 1,33, 9,41}, {51,19,59,27,49,17,57,25},
    {15,47, 7,39,13,45, 5,37}, {63,31,55,23,61,29,53,21},
};

static inline uint16_t to565(const uint8_t *p, unsigned bias) {
    unsigned r = (p[0] * 31u + bias) / 255u;
    unsigned g = (p[1] * 63u + bias) / 255u;
    unsigned b = (p[2] * 31u + bias) / 255u;
    return __builtin_bswap16((uint16_t)((r << 11) | (g << 5) | b));
}

void dither_figure(uint16_t *out, const uint8_t *figure, const uint8_t *alpha) {
    for (int y = 0; y < H; y++) {
        for (int x = 0; x < W; x++) {
            int i = y * W + x;
            if (alpha[i] == 15) out[i] = to565(figure + i * 3, bayer[y & 7][x & 7] * 4u + 2u);
        }
    }
}

void apply_tiles(uint8_t *rgb, uint16_t *fg565, uint8_t *alpha,
                 const uint8_t *atlas, const uint8_t *mask, const uint8_t *bits) {
    int slot = 0;
    for (int tile = 0; tile < TILES; ++tile) {
        if (!(bits[tile / 8] & (1u << (tile & 7)))) continue;
        int to = (tile / COLS * W + tile % COLS) * SIDE;
        int from = (slot / COLS * W + slot % COLS) * SIDE;
        for (int y = 0; y < SIDE; ++y, to += W, from += W, mask += SIDE) {
            const uint8_t *row = atlas + 3 * from;
            memcpy(rgb + 3 * to, row, SIDE * 3);
            memcpy(alpha + to, mask, SIDE);
            // 16-pixel tile origins are always aligned with the 8x8 Bayer matrix.
            for (int x = 0; x < SIDE; ++x)
                if (mask[x] == 15)
                    fg565[to+x] = to565(row + 3*x, bayer[y & 7][x & 7] * 4u + 2u);
        }
        ++slot;
    }
}

static void gradient(enum background mode, int y, int fill[3]) {
    static const int sky_top[3] = {180, 206, 255}, sky_bottom[3] = {255, 242, 246};
    static const int dusk_top[3] = {24, 28, 57}, dusk_bottom[3] = {98, 76, 131};
    const int *top = mode == DUSK ? dusk_top : sky_top;
    const int *bottom = mode == DUSK ? dusk_bottom : sky_bottom;
    int t = (y * 255 + (H - 1) / 2) / (H - 1);
    for (int c = 0; c < 3; c++) fill[c] = top[c] + ((bottom[c] - top[c]) * t + 127) / 255;
}

void build_background(uint16_t *out, enum background mode) {
    for (int y = 0; y < H; y++) {
        int fill[3];
        gradient(mode, y, fill);
        const uint8_t p[3] = {(uint8_t)fill[0], (uint8_t)fill[1], (uint8_t)fill[2]};
        for (int x = 0; x < W; x++)
            out[y * W + x] = to565(p, bayer[y & 7][x & 7] * 4u + 2u);
    }
}

// Control masks encode 16 coverage levels for each of the rim, face, icon
// and indicator dots. Build once. Only the palette changes on a tap.
enum { IMAGE, EYE, HIDDEN, FULL, UPPER, SPARK, MOON, V_SIGN, GLYPHS };
enum { RIM = 0, FACE = 16, ICON = 32, DOT = 48, INKS = DOT + 8 * 16 + 1 };
static uint8_t masks[GLYPHS][BUTTON_SPAN * BUTTON_SPAN];

static inline int sq(int v) { return v * v; }

static bool capsule(int x, int y, int ax, int ay, int bx, int by, int r) {
    int vx = bx - ax, vy = by - ay, wx = x - ax, wy = y - ay;
    int len = sq(vx) + sq(vy), dot = wx*vx + wy*vy;
    if (dot <= 0) return sq(wx) + sq(wy) <= sq(r);
    if (dot >= len) return sq(x-bx) + sq(y-by) <= sq(r);
    int cross = wx*vy - wy*vx;
    return (int64_t)cross*cross <= sq(r)*len;
}

static bool image_shape(int x, int y) {
    int dx = abs(x) - 62, dy = abs(y+12) - 42;
    int corner = (dx > 0 ? sq(dx) : 0) + (dy > 0 ? sq(dy) : 0);
    return (corner <= sq(29) && corner >= sq(14)) ||
           sq(x+40) + sq(y+38) < sq(15) ||
           capsule(x,y,-79,34,-31,-6,7) || capsule(x,y,-31,-6,5,25,7) ||
           capsule(x,y,5,25,39,-19,7) || capsule(x,y,39,-19,80,28,7);
}

static bool eye_shape(int x, int y) {
    int d = sq(x) + sq(y);
    return abs(sq(x) + sq(abs(y)+56) - sq(117)) <= 2*117*8 ||
           abs(d - sq(30)) <= 2*30*8;
}

static bool portrait(int x, int y, bool upper) {
    x = abs(x);
    if (upper) {
        int head = sq(x) + sq(y+42);
        return (head <= sq(45) && head >= sq(28)) ||
               (y >= 21 && y <= 89 && abs(sq(x) + sq(y-108) - sq(85)) <= 2*85*9) ||
               capsule(x,y,82,83,82,94,8);
    }
    return sq(x) + sq(y+83) <= sq(23) ||
           capsule(x,y,0,-27,53,-8,10) || capsule(x,y,53,-8,58,16,10) ||
           capsule(x,y,0,-33,0,26,19) || capsule(x,y,6,25,29,100,11);
}

// Same path as PanelControls.vue, in eighths of a display pixel.
static bool peace_sign(int x, int y) {
    static const int8_t outline[][2] = {
        {-52,6},{-78,-80},{-77,-91},{-68,-99},{-55,-99},{-46,-91},{-10,-16},
        {22,-91},{30,-103},{43,-105},{54,-98},{57,-87},{32,-1},
        {57,8},{65,18},{66,34},{63,57},{53,77},{36,91},{15,98},{-10,100},
        {-34,95},{-53,84},{-65,68},{-70,51},{-71,25},{-68,12},{-60,6},
        {-49,7},{-40,18},{-34,39},{-37,50},{-48,55},{-59,52},{-70,37},
        {-128,0},{-43,13},{-43,4},{-36,-4},{-26,-5},{-18,-1},{-12,10},
        {-4,33},{-8,45},{-19,50},{-34,44},
        {-128,0},{32,-1},{14,-5},{3,-4},{-5,3},{-7,15},{0,25},{26,36},{12,48},{6,62},
    };
    if (x < -85 || x > 73 || y < -112 || y > 107) return false;
    for (size_t i = 1; i < sizeof(outline)/sizeof(*outline); ++i) {
        const int8_t *a = outline[i-1], *b = outline[i];
        if (a[0] != -128 && b[0] != -128 && capsule(x,y,a[0],a[1],b[0],b[1],7)) return true;
    }
    return false;
}

static bool sparkle(int x, int y, int r) {
    x = abs(x);
    y = abs(y);
    return x <= r && y <= r && sq(r-x) + sq(r-y) >= sq(r);
}

static bool glyph(int which, int x, int y) {
    switch (which) {
    case IMAGE: return image_shape(x,y);
    case EYE: return eye_shape(x,y);
    case HIDDEN:
        return capsule(x,y,-86,-86,86,86,9) || (abs(x-y) > 39 && eye_shape(x,y));
    case FULL: case UPPER: return portrait(x,y,which == UPPER);
    case V_SIGN: return peace_sign(x,y);
    case SPARK:
        return sparkle(x+23,y+7,88) || sparkle(x-63,y+66,39) || sparkle(x-59,y-24,27);
    default:
        return (sq(x+4) + sq(y-2) <= sq(92) && sq(x-36) + sq(y+36) >= sq(83)) ||
               sparkle(x-51,y+57,34);
    }
}

static void init_buttons(void) {
    static bool ready;
    if (ready) return;
    for (int y = -BUTTON_HALF; y <= BUTTON_HALF; ++y) {
        for (int x = -BUTTON_HALF; x <= BUTTON_HALF; ++x) {
            unsigned rim = 0, face = 0, icon[GLYPHS] = {0}, dots[2] = {0};
            int index[] = { (x+10)/7, (x+16)/4 };
            for (int sy = -3; sy <= 3; sy += 2) {
                for (int sx = -3; sx <= 3; sx += 2) {
                    int dx = x*8+sx, dy = y*8+sy;
                    int d2 = sq(dx) + sq(dy);
                    rim += d2 <= sq(177);
                    face += d2 <= sq(168);
                    if (d2 > sq(138)) continue;
                    for (int k = 0; k < GLYPHS; ++k) icon[k] += glyph(k,dx,dy);
                    dots[0] += sq(dx-56*(index[0]-1)) + sq(dy-104) <= sq(14);
                    dots[1] += sq(dx-(index[1]*32-112)) + sq(dy-99) <= sq(10);
                }
            }
            int p = (y + BUTTON_HALF)*BUTTON_SPAN + x + BUTTON_HALF;
            for (int k = 0; k < GLYPHS; ++k)
                masks[k][p] = icon[k] ? ICON+icon[k] : face ? FACE+face : RIM+rim;
            if (dots[0] && (unsigned)index[0] < 3)
                masks[IMAGE][p] = DOT + 16*index[0] + dots[0];
            if (dots[1] && (unsigned)index[1] < 8)
                masks[SPARK][p] = DOT + 16*index[1] + dots[1];
        }
    }
    ready = true;
}

static inline uint32_t lanes(uint16_t c) {
    return (c | ((uint32_t)c << 16)) & 0x07e0f81fu;
}

// Alpha in units of 1/32. Keep red, green and blue in separate lanes,
// with headroom for the multiply. The top five bits store the inverse alpha.
static uint32_t ink(uint16_t a, uint16_t b, unsigned coverage, unsigned alpha) {
    uint32_t color = ((lanes(a)*(16-coverage) + lanes(b)*coverage) >> 4) & 0x07e0f81fu;
    return color | ((32-alpha) << 27);
}

static void button(uint16_t *out, int y, int shape, uint16_t color, int selected, uint16_t accent) {
    const uint16_t rim = 0xa57b, face = 0x1929;
    uint32_t palette[INKS];
    int dots = shape == IMAGE ? 3 : shape == SPARK ? 8 : 0;
    for (int n = 1; n <= 16; ++n) {
        palette[RIM+n] = ink(rim, rim, n, (21*n+8)/16);
        palette[FACE+n] = ink(rim, face, n, 21+(6*n+8)/16);
        palette[ICON+n] = ink(face, color, n, 27+(5*n+8)/16);
        for (int i = 0; i < dots; ++i)
            palette[DOT+16*i+n] = ink(face, i == selected ? accent : 0x73b2, n, 27+(5*n+8)/16);
    }
    const uint8_t *mask = masks[shape];
    for (int dy = -BUTTON_HALF; dy <= BUTTON_HALF; ++dy) {
        uint16_t *row = out + (y+dy)*W + BUTTON_X - BUTTON_HALF;
        for (int x = 0; x < BUTTON_SPAN; ++x) {
            unsigned index = *mask++;
            if (!index) continue;
            unsigned tint = palette[index], inv = tint >> 27;
            unsigned mixed = (lanes(__builtin_bswap16(row[x]))*inv +
                              (tint & 0x07e0f81fu)*(32-inv) + 0x02008010u) >> 5;
            mixed &= 0x07e0f81fu;
            row[x] = __builtin_bswap16((uint16_t)(mixed | (mixed >> 16)));
        }
    }
}

void panel_controls(uint16_t *out, panel_state state, bool cam_live) {
    static const uint16_t swatch[8] = {
        0xffff, 0xfda9, 0xf57f, 0xd59f, 0x67fa, 0xfe3f, 0xff13, 0xfb89
    };
    const uint16_t mint = 0x8ffb, muted = 0x8c79;
    init_buttons();
    button(out, MODE_Y, IMAGE, 0xffff, state.mode, state.mode == CAMERA && !cam_live ? 0xfd87 : mint);
    button(out, EYE_Y, state.visible ? EYE : HIDDEN, state.visible ? 0xffff : muted, 0, 0);
    if (!state.fixed_view) button(out, VIEW_Y, state.upper ? UPPER : FULL, 0xffff, 0, 0);
    else if (state.peace) button(out, VIEW_Y, V_SIGN, state.peace_active ? mint : 0xffff, 0, 0);
    button(out, LOOK_Y, SPARK, swatch[state.look & 7], state.look, mint);
    button(out, SLEEP_Y, MOON, state.auto_sleep ? mint : muted, 0, 0);
}

static inline void camera8(uint16_t c, int *r, int *g, int *b) {
    *r = expand5[(c >> 11) & 31];
    *g = expand6[(c >> 5) & 63];
    *b = expand5[c & 31];
}

// Resolve only mixed pixels at full RGB precision.
static inline void composite_rgb(uint8_t *p, const uint8_t *rgb, uint16_t wire, unsigned a,
                                 const uint16_t *camera, const uint32_t *map,
                                 const int *fill, int i, int src) {
    uint8_t local[3];
    if (a && !rgb) {
        int r, g, b;
        camera8(__builtin_bswap16(wire), &r, &g, &b);
        local[0] = r; local[1] = g; local[2] = b;
    }
    const uint8_t *fg = rgb ? rgb + src * 3 : local;
    if (a == 15) {
        memcpy(p, fg, 3);
        return;
    }
    int r, g, b;
    if (camera) camera8(camera[map[i]], &r, &g, &b);
    else {
        r = fill[0]; g = fill[1]; b = fill[2];
    }
    if (!a) {
        p[0] = r; p[1] = g; p[2] = b;
        return;
    }
    p[0] = (fg[0] * a + r * (15 - a) + 7) / 15;
    p[1] = (fg[1] * a + g * (15 - a) + 7) / 15;
    p[2] = (fg[2] * a + b * (15 - a) + 7) / 15;
}

void compose_motion(uint16_t *out, const uint8_t *figure, const uint16_t *figure565,
             const uint8_t *alpha, const uint16_t *camera, const uint32_t *map,
             const uint16_t *background, panel_state state, const int8_t *motion) {
    compose_lit(out, figure, figure565, alpha, camera, map, background, state, motion, NULL);
}

void compose_lit(uint16_t *out, const uint8_t *figure, const uint16_t *figure565,
             const uint8_t *alpha, const uint16_t *camera, const uint32_t *map,
             const uint16_t *background, panel_state state, const int8_t *motion,
             const style_light *light) {
    compose_rows(out, figure, figure565, alpha, camera, map, background, state, motion, light, 0, H);
    if (state.controls) panel_controls(out, state, camera != NULL);
}

void compose_rows(uint16_t *out, const uint8_t *figure, const uint16_t *figure565,
             const uint8_t *alpha, const uint16_t *camera, const uint32_t *map,
             const uint16_t *background, panel_state state, const int8_t *motion,
             const style_light *light, int begin, int end) {
    out = __builtin_assume_aligned(out, 4);
    figure565 = __builtin_assume_aligned(figure565, 4);
    alpha = __builtin_assume_aligned(alpha, 4);
    background = __builtin_assume_aligned(background, 4);
    if (!state.visible || state.mode != CAMERA) camera = NULL;
    if (!state.visible) background = NULL;
    for (int y = begin; y < end; y++) {
        int dx = 0, dy = 0;
        if (motion) motion_offset(motion, state.upper, y, &dx, &dy);
        int sy = y-dy;
        const uint8_t *phase = light && (unsigned)sy < H ? light->phase + light->row[sy] : NULL;
        const uint16_t *uniform = phase && light->uniform_row ? light->channel[*phase] : NULL;
        int delta = -dy*W - dx;
        int fill[3] = {0};
        if (!camera && background) gradient(state.mode, y, fill);
        for (int i = y * W; i < (y + 1) * W; i += 4) {
            // Whole runs of opacity 0 or 15 dominate the foreground mask.
            int x = i-y*W;
            bool interior = (unsigned)sy < H && (unsigned)(x-dx) <= W-4;
            uint32_t word = 0;
            if (interior) memcpy(&word, alpha + i + delta, sizeof(word));
            else if ((unsigned)sy < H && x-dx < W && x-dx+3 >= 0) word = 1;
            if (word == 0x0f0f0f0fu) {
                const uint16_t *in = figure565 + i + delta;
                if (!phase) memcpy(out + i, in, 8);
                else {
                    const uint8_t *k = phase+(x-dx);
                    for (int n=0; n<4; n++) {
                        const uint16_t *t = uniform ? uniform : light->channel[k[n]];
                        out[i+n] = style_pixel(t, in[n]);
                    }
                }
                continue;
            }
            if (!word) {
                if (camera) {
                    out[i] = __builtin_bswap16(camera[map[i]]);
                    out[i+1] = __builtin_bswap16(camera[map[i+1]]);
                    out[i+2] = __builtin_bswap16(camera[map[i+2]]);
                    out[i+3] = __builtin_bswap16(camera[map[i+3]]);
                } else if (background) memcpy(out + i, background + i, 8);
                else memset(out + i, 0, 8);
                continue;
            }
            for (int j = i; j < i + 4; ++j) {
                unsigned a = (unsigned)(j-y*W-dx) < W ? alpha[j+delta] : 0;
                uint16_t pixel = a ? figure565[j+delta] : 0;
                if (a && phase) {
                    const uint16_t *t = uniform ? uniform : light->channel[phase[j-y*W-dx]];
                    pixel = style_pixel(t, pixel);
                }
                if (a == 15) out[j] = pixel;
                else if (!a) {
                    if (camera) out[j] = __builtin_bswap16(camera[map[j]]);
                    else out[j] = background ? background[j] : 0;
                } else {
                    uint8_t p[3];
                    composite_rgb(p, figure, pixel, a, camera, map, fill, j, j+delta);
                    out[j] = to565(p, bayer[y & 7][j & 7] * 4u + 2u);
                }
            }
        }
    }
}

void compose(uint16_t *out, const uint8_t *figure, const uint16_t *figure565,
             const uint8_t *alpha, const uint16_t *camera, const uint32_t *map,
             const uint16_t *background, panel_state state) {
    compose_motion(out, figure, figure565, alpha, camera, map, background, state, NULL);
}
