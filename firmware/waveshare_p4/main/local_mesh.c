#include "local_mesh.h"

#ifdef ACRYBIT_MESH
#include <math.h>
#include <stdlib.h>
#include <string.h>
#ifdef ESP_PLATFORM
#include "esp_heap_caps.h"
#endif
#include "panel.h"
#include "avatar.h"

static float unit(float x) {
    return fminf(1.0f, fmaxf(0.0f, x));
}

static unsigned unpremultiply(unsigned value, unsigned opacity, unsigned max) {
    unsigned v = (value * 125 + opacity / 2) / opacity;
    return v > max ? max : v;
}

// EL2D blends directly into RGB565. White minus black measures remaining
// background, summed over all channels to reduce rounding error (31+63+31).
static void recover_alpha(uint16_t *pixels, const uint16_t *white, uint8_t *alpha) {
    for (int i = 0; i < W * H; ++i) {
        unsigned b = pixels[i], w = white[i];
        if (b == w) {
            alpha[i] = 15;
        } else if (b == 0 && w == 0xffff) {
            alpha[i] = 0;
            pixels[i] = LOCAL_CLEAR;
            continue;
        } else {
            unsigned opacity = 125 - (w >> 11) - ((w >> 5) & 63) - (w & 31)
                               + (b >> 11) + ((b >> 5) & 63) + (b & 31);
            alpha[i] = (opacity * 15 + 62) / 125;
            if (!alpha[i]) {
                pixels[i] = LOCAL_CLEAR;
                continue;
            }
            pixels[i] = (unpremultiply(b >> 11, opacity, 31) << 11)
                      | (unpremultiply((b >> 5) & 63, opacity, 63) << 5)
                      | unpremultiply(b & 31, opacity, 31);
        }
        if (pixels[i] == LOCAL_CLEAR) pixels[i] ^= 1;
    }
}

static uint16_t face_pixel(const uint16_t *src, unsigned stride, unsigned n, uint16_t original) {
    unsigned r = 0, g = 0, b = 0, low = 126, ink = 0;
    for (unsigned v = 0; v < n; ++v) {
        for (unsigned u = 0; u < n; ++u) {
            unsigned c = src[v*stride+u];
            if (c == LOCAL_CLEAR) return original;
            unsigned red = c >> 11, green = (c >> 5) & 63, blue = c & 31;
            r += red;
            g += green;
            b += blue;
            if (n == 4 && red + green + blue < low) {
                low = red + green + blue;
                ink = c;
            }
        }
    }
    // At full height, give a subpixel line one fifth of the final coverage
    // so it stays legible. Flat colour regions are unchanged.
    unsigned weight = n == 4 ? 4 : 0;
    unsigned k = n*n + weight;
    r = (r + (ink >> 11)*weight + k/2) / k;
    g = (g + ((ink >> 5) & 63)*weight + k/2) / k;
    b = (b + (ink & 31)*weight + k/2) / k;
    uint16_t color = (r << 11) | (g << 5) | b;
    return color == LOCAL_CLEAR ? color^1 : color;
}

// EL2D uses nearest texture samples. Thin eyelids and lip lines can fall
// between sample centres. Redraw their bounds in the white-pass buffer,
// preserving the alpha and all translucent pixels of the two-pass render.
static void face_detail(el2d_mesh_render_context *context, uint16_t *pixels, const uint8_t *alpha,
                        uint16_t *scratch, const el2d_mesh_camera *view, bool upper,
                        const el2d_mesh_expression_layer *layers, size_t count) {
    float span_x = avatar.max_x - avatar.min_x, span_y = avatar.max_y - avatar.min_y;
    if (!(span_x > 0 && span_y > 0)) return;
    float scale = 0.94f * view->zoom * fminf(W/span_x, H/span_y);
    float left = W, right = 0, top = H, bottom = 0;
    for (size_t i = 0; i < avatar.drawable_count; ++i) {
        const el2d_mesh_drawable *d = &avatar.drawables[i];
        if (!d->id || !d->positions) continue;
        if (!strstr(d->id, "Eyelash") && !strstr(d->id, "Eyewhite") && !strstr(d->id, "Mouth")) continue;
        for (unsigned j = 0; j < 2u*d->vertex_count; j += 2) {
            float x = (d->positions[j] - view->center_x)*scale + W*0.5f;
            float y = (view->center_y - d->positions[j+1])*scale + H*0.5f;
            left = fminf(left, x);
            right = fmaxf(right, x);
            top = fminf(top, y);
            bottom = fmaxf(bottom, y);
        }
    }
    if (!(left < right && top < bottom)) return;
    // Include the open mouth, eyelid and head motion beyond the neutral mesh.
    int pad = upper ? 10 : 5;
    int x0 = (int)fmaxf(0, floorf(left) - pad), y0 = (int)fmaxf(0, floorf(top) - pad);
    int x1 = (int)fminf(W, ceilf(right) + pad), y1 = (int)fminf(H, ceilf(bottom) + pad);
    int sw = x1-x0, sh = y1-y0;
    if (sw <= 0 || sh <= 0) return;
    const int n = upper ? 2 : 4;
    if (sw*sh*n*n > W*H) return;
    el2d_framebuffer fb = { .pixels = scratch, .width = sw*n, .height = sh*n };
    const el2d_mesh_camera detail = {
        .zoom = scale/(0.94f*fminf(sw/span_x, sh/span_y)),
        .center_x = view->center_x + (x0+x1-W)*0.5f/scale,
        .center_y = view->center_y - (y0+y1-H)*0.5f/scale,
    };
    el2d_mesh_render_context_rgb565_blended_expressions_clipped(
        context, &fb, &avatar, NULL, &detail, 0, layers, count, LOCAL_CLEAR, 0, fb.height, 1);
    for (int y = y0; y < y1; ++y) {
        for (int x = x0; x < x1; ++x) {
            int i = y*W+x;
            if (alpha[i] != 15) continue;
            const uint16_t *src = scratch + ((y-y0)*fb.width + x-x0)*n;
            pixels[i] = face_pixel(src, fb.width, n, pixels[i]);
        }
    }
}

void local_mesh_render(uint16_t *pixels, bool upper, mesh_pose p, uint8_t *alpha) {
    float yaw = p.yaw, roll = p.roll;
    static el2d_mesh_render_context *context;
    if (!pixels) return;
    if (!context) context = el2d_mesh_render_context_create();
    el2d_framebuffer fb = { .pixels = pixels, .width = W, .height = H };
    if (!context) {
        el2d_framebuffer_clear(&fb, LOCAL_CLEAR);
        if (alpha) memset(alpha, 0, W * H);
        return;
    }
    // Keep the pose_adapter.c rotation budget. Skip inactive basis layers
    // and pass the view straight to EL2D to avoid a second crop buffer.
    const float turn = fabsf(yaw) / 0.67f;
    const float tilt = unit(fabsf(roll) / 0.52f);
    const float limit = fmaxf(1.0f, (turn + tilt) / 1.15f);
    const float awake = 1.0f - fmaxf(p.blink_l, p.blink_r);
    const el2d_mesh_expression_layer layers[] = {
        { &avatar, yaw < 0 ? &avatar_left : &avatar_right, unit(turn / limit) },
        { &avatar, roll < 0 ? &avatar_rollneg : &avatar_tilt, unit(tilt / limit) },
        { &avatar, &avatar_eyel, unit(p.blink_l) },
        { &avatar, &avatar_eyer, unit(p.blink_r) },
        { &avatar, &avatar_breath, unit(p.breath) },
        { &avatar, &avatar_mouth, unit(p.mouth) },
#ifdef ACRYBIT_SMILE_BASIS
        { &avatar, &avatar_smile, unit(p.smile)*awake },
        { &avatar, &avatar_happy, unit(p.smile)*(1-awake) },
#else
        { &avatar, &avatar_happy, unit(p.smile) },
        { &avatar, &avatar_eyes, unit(p.smile)*awake },
#endif
        { &avatar, &avatar_sad, unit(-p.smile) },
        { &avatar, p.gaze < 0 ? &avatar_gxneg : &avatar_gxpos, unit(fabsf(p.gaze))*awake },
        { &avatar, p.gaze_y < 0 ? &avatar_gyneg : &avatar_gypos, unit(fabsf(p.gaze_y))*awake },
    };
    const float height = avatar.max_y - avatar.min_y;
    const float target = upper ? 932.0f : 470.0f;
    const el2d_mesh_camera view = {
        .zoom = target / (0.94f * H),
        .center_x = (avatar.min_x + avatar.max_x) * 0.5f + (upper ? 18.0f * height / target : 0.0f),
        .center_y = avatar.max_y - (H * 0.5f - (upper ? 9.0f : 5.0f)) * height / target,
    };
    uint16_t *white = NULL;
    if (alpha) {
#ifdef ESP_PLATFORM
        white = heap_caps_malloc(W * H * sizeof(*white), MALLOC_CAP_SPIRAM);
#else
        white = malloc(W * H * sizeof(*white));
#endif
    }
    el2d_mesh_render_context_rgb565_blended_expressions_clipped(
        context, &fb, &avatar, NULL, &view, 0.0f, layers,
        sizeof(layers) / sizeof(layers[0]), white ? 0 : LOCAL_CLEAR, 0, H, 1);
    if (white) {
        fb.pixels = white;
        el2d_mesh_render_context_rgb565_blended_expressions_clipped(
            context, &fb, &avatar, NULL, &view, 0.0f, layers,
            sizeof(layers) / sizeof(layers[0]), 0xffff, 0, H, 1);
        recover_alpha(pixels, white, alpha);
        face_detail(context, pixels, alpha, white, &view, upper, layers,
                    sizeof(layers) / sizeof(layers[0]));
        free(white);
    } else if (alpha) {
        for (int i = 0; i < W * H; ++i) alpha[i] = pixels[i] == LOCAL_CLEAR ? 0 : 15;
    }
}
#endif
