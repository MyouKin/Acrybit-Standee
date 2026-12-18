#pragma once
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

enum { W = 320, H = 480, CAM_W = 1280, CAM_H = 960, GRID = 9*13*4, MASK_CAP = W*H/2 };
enum background { CAMERA, SKY, DUSK };
typedef struct {
    enum background mode;
    bool visible;
    bool controls;
} panel_state;

bool panel_tap(panel_state *state, int x, int y, bool on_figure);
bool unpack_mask(uint8_t *alpha, const uint8_t *src, size_t length);
void project_grid(uint32_t *map, const uint8_t *grid);
void compose(uint16_t *out, const uint16_t *figure, const uint8_t *alpha,
             const uint16_t *camera, const uint32_t *map, panel_state state);
