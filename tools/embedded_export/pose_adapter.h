#ifndef ACRYBIT_POSE_ADAPTER_H
#define ACRYBIT_POSE_ADAPTER_H

#include "el2d/mesh_renderer.h"

/* The host sends signed directions and unit-normalised strengths. This
 * small target renders only the exported basis, using EL2D's own delta layers. */
typedef struct {
    float yaw, pitch, roll;
    float left_open, right_open;
    float mouth_open, smile;
    float gaze_x, gaze_y, breath, mouth_form;
} acrybit_pose;

void acrybit_draw(el2d_mesh_render_context *context, el2d_framebuffer *output,
                  const acrybit_pose *pose, uint16_t background);

#endif
