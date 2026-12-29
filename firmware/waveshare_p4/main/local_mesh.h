#pragma once
#include <stdbool.h>
#include <stdint.h>

#ifdef ACRYBIT_MESH
// Muted blue-grey limits fringes at translucent edges of RGB565 textures.
#define LOCAL_CLEAR 0x8573u

typedef struct {
    float yaw, roll, breath, blink_l, blink_r, mouth, smile, gaze, gaze_y;
} mesh_pose;
void local_mesh_render(uint16_t *pixels, bool upper, mesh_pose p, uint8_t *alpha);
#endif
