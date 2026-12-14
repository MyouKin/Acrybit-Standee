/* Acrybit adapter for the C asset emitted by EL2D Lite. No Cubism SDK required here. */
#include "pose_adapter.h"
#include "avatar.h"
#include <math.h>

static float unit(float value) {
    return fminf(1.0f, fmaxf(0.0f, value));
}

void acrybit_draw(el2d_mesh_render_context *context, el2d_framebuffer *output,
                  const acrybit_pose *pose, uint16_t background) {
    /* The basis uses the amplitudes from the offline review. Limit combined
       rotations so that extreme, unobserved poses don't stretch the mesh. */
    const float yaw = fabsf(pose->yaw) / 0.67f;
    const float pitch = fabsf(pose->pitch) / 0.64f;
    const float roll = unit(fabsf(pose->roll) / 0.52f);
    const float limit = fmaxf(1.0f, (yaw + pitch + roll) / 1.15f);
    const float open_l = unit(pose->left_open);
    const float open_r = unit(pose->right_open);
    const float awake = fminf(open_l, open_r);
    const el2d_mesh_expression_layer layers[] = {
        { &avatar, pose->yaw < 0 ? &avatar_left : &avatar_right, unit(yaw / limit) },
        { &avatar, pose->pitch < 0 ? &avatar_down : &avatar_up, unit(pitch / limit) },
        { &avatar, pose->roll < 0 ? &avatar_rollneg : &avatar_tilt, unit(roll / limit) },
        { &avatar, &avatar_eyel, 1.0f - open_l },
        { &avatar, &avatar_eyer, 1.0f - open_r },
        { &avatar, pose->gaze_x < 0 ? &avatar_gxneg : &avatar_gxpos, awake * unit(fabsf(pose->gaze_x) / 0.8f) },
        { &avatar, pose->gaze_y < 0 ? &avatar_gyneg : &avatar_gypos, awake * unit(fabsf(pose->gaze_y) / 0.8f) },
        { &avatar, &avatar_breath, unit(pose->breath) },
        { &avatar, pose->mouth_form < 0 ? &avatar_sad : &avatar_happy, unit(fabsf(pose->mouth_form)) },
        { &avatar, &avatar_mouth, unit(pose->mouth_open) },
        { &avatar, &avatar_eyes, unit(pose->smile) * awake },
    };
    el2d_mesh_render_context_rgb565_blended_expressions_clipped(
        context, output, &avatar, NULL, NULL, 0.0f,
        layers, sizeof(layers) / sizeof(layers[0]), background, 0, output->height, 1);
}
