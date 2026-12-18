/* A CPU-only smoke test for an exported character. Stdin: eleven floats per
 * line. Stdout: one row-major, big-endian RGB565 frame per valid line. */
#include "pose_adapter.h"
#include <stdio.h>
#include <stdlib.h>

int main(int argc, char **argv) {
    const int width = argc > 1 ? atoi(argv[1]) : 320;
    const int height = argc > 2 ? atoi(argv[2]) : 480;
    if (width < 80 || width > 1280 || height < 80 || height > 1920) return 2;
    const size_t n = (size_t)width * height;
    uint16_t *pixels = calloc(n, sizeof(uint16_t));
    uint8_t *bytes = malloc(2 * n);
    el2d_framebuffer fb;
    el2d_mesh_render_context *ctx = el2d_mesh_render_context_create();
    if (!ctx || !pixels || !bytes ||
        el2d_framebuffer_init(&fb, pixels, width, height) != EL2D_OK) return 3;

    acrybit_pose p;
    size_t count = 0;
    while (scanf("%f %f %f %f %f %f %f %f %f %f %f", &p.yaw, &p.pitch, &p.roll, &p.left_open,
                 &p.right_open, &p.mouth_open, &p.smile, &p.gaze_x, &p.gaze_y,
                 &p.breath, &p.mouth_form) == 11) {
        acrybit_draw(ctx, &fb, &p, el2d_rgb565(226, 232, 255));
        for (size_t i = 0; i < n; ++i) {
            bytes[2*i] = (uint8_t)(pixels[i] >> 8);
            bytes[2*i+1] = (uint8_t)pixels[i];
        }
        if (fwrite(bytes, 2, n, stdout) != n || fflush(stdout)) return 4;
        ++count;
    }
    el2d_mesh_render_context_destroy(ctx);
    free(pixels);
    free(bytes);
    return count ? 0 : 5;
}
