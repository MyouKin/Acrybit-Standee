"""Exercise the board's feature crop and RGB565 resolve without private assets."""

import subprocess
from pathlib import Path


def test_local_face_supersampling(tmp_path):
    src = Path(__file__).resolve().parents[1] / "firmware/waveshare_p4/main"
    (tmp_path / "avatar.h").write_text(
        r"""
#pragma once
#include <assert.h>
typedef int el2d_mesh_render_context;
typedef struct { uint16_t *pixels; int width, height; } el2d_framebuffer;
typedef struct { float zoom, center_x, center_y; } el2d_mesh_camera;
typedef struct { const char *id; unsigned vertex_count; float *positions; } el2d_mesh_drawable;
typedef struct {
    float min_x, max_x, min_y, max_y;
    el2d_mesh_drawable *drawables;
    unsigned drawable_count;
} el2d_mesh_model;
typedef struct { const el2d_mesh_model *reference, *target; float weight; } el2d_mesh_expression_layer;
static float bounds[] = {-.04f,.4f,.04f,.36f};
static el2d_mesh_drawable feature = {"ArtMeshMouth", 2, bounds};
static el2d_mesh_model avatar = {-.2f,.2f,-.5f,.5f,&feature,1};
static el2d_mesh_model avatar_left, avatar_right, avatar_rollneg, avatar_tilt, avatar_eyel,
    avatar_eyer, avatar_breath, avatar_mouth, avatar_happy, avatar_eyes, avatar_sad,
    avatar_gxneg, avatar_gxpos, avatar_gyneg, avatar_gypos;
static int context, calls, factor;
static el2d_mesh_render_context *el2d_mesh_render_context_create(void) { return &context; }
static void el2d_framebuffer_clear(el2d_framebuffer *fb, uint16_t color) {
    for (int i=0; i<fb->width*fb->height; ++i) fb->pixels[i]=color;
}
static void el2d_mesh_render_context_rgb565_blended_expressions_clipped(
    int *ctx, el2d_framebuffer *fb, const el2d_mesh_model *model, const void *to,
    const el2d_mesh_camera *cam, float weight, const el2d_mesh_expression_layer *layers,
    size_t count, unsigned background, int lo, int hi, int clear) {
    static float scale, cx, cy;
    assert(ctx && model == &avatar && !to && !weight && layers && count);
    assert(!lo && hi == fb->height && clear);
    ++calls;
    float s=cam->zoom*.94f*fminf(fb->width/.4f, fb->height);
    if (calls <= 2) {
        assert(fb->width == W && fb->height == H);
        scale=s;
        cx=cam->center_x;
        cy=cam->center_y;
        el2d_framebuffer_clear(fb, 0xffff);
        fb->pixels[55*W+160]=background;
        fb->pixels[55*W+161]=background ? 0x7bef : 0;
        return;
    }
    assert(calls == 3 && fb->width*fb->height <= W*H);
    assert(fabsf(s/scale-factor)<.001f);
    float x0=(cam->center_x-cx)*scale + W*.5f - fb->width*.5f/factor;
    float y0=(cy-cam->center_y)*scale + H*.5f - fb->height*.5f/factor;
    assert(fabsf(roundf(x0)-x0)<.001f && fabsf(roundf(y0)-y0)<.001f);
    assert(x0>=-.001f && y0>=-.001f);
    assert(x0+fb->width/factor <= W+.001f && y0+fb->height/factor <= H+.001f);
    el2d_framebuffer_clear(fb, 0xffff);
    for (int i=0; i<fb->width*fb->height; i+=factor) fb->pixels[i]=0;
}
"""
    )
    exe = tmp_path / "face"
    subprocess.run(
        [
            "cc",
            "-std=c11",
            "-Wall",
            "-Wextra",
            "-Werror",
            "-O2",
            "-DACRYBIT_MESH",
            "-I",
            src,
            "-I",
            tmp_path,
            "-x",
            "c",
            "-",
            "-lm",
            "-o",
            exe,
        ],
        text=True,
        check=True,
        input=r"""
#include "local_mesh.c"
static uint16_t image[W*H];
static uint8_t alpha[W*H];
static void run(bool upper, int passes) {
    calls=0;
    factor=upper ? 2 : 4;
    local_mesh_render(image, upper, (mesh_pose){0}, alpha);
    assert(calls == passes);
    assert(!alpha[55*W+160] && image[55*W+160] == LOCAL_CLEAR);
    assert(alpha[55*W+161] == 8 && !image[55*W+161]);
    assert(image[H*W-1] == 0xffff);
}
int main(void) {
    run(false, 3);
    assert(image[55*W+159] == ((19<<11) | (38<<5) | 19));
    run(true, 3);
    assert(image[112*W+142] == ((16<<11) | (32<<5) | 16));
    feature.id="ArtMeshEyelashL";
    bounds[0]=-.16f; bounds[1]=.52f; bounds[2]=-.14f; bounds[3]=.49f;
    run(true, 3);
    assert(image[0]!=0xffff);
    bounds[0]=-1; bounds[1]=1; bounds[2]=1; bounds[3]=-1;
    run(false, 2);
    feature.id="ArtMeshHat";
    bounds[0]=-.04f; bounds[1]=.4f; bounds[2]=.04f; bounds[3]=.36f;
    run(false, 2);
}
""",
    )
    subprocess.run([exe], check=True)
