"""Exercise the board's pose selection, clipping and inactivity timer on the host."""

import subprocess
from pathlib import Path


def test_solved_pose_and_sleep(tmp_path):
    src = Path(__file__).resolve().parents[1] / "firmware/waveshare_p4/main"
    exe = tmp_path / "motion"
    subprocess.run(
        [
            "cc",
            "-std=c11",
            "-Wall",
            "-Wextra",
            "-Werror",
            "-O2",
            "-I",
            src,
            src / "panel.c",
            "-x",
            "c",
            "-",
            "-o",
            exe,
        ],
        text=True,
        check=True,
        input=r"""
#include <assert.h>
#include <string.h>
#include "panel.h"
#include "solved_pose.h"
#include "sleep_timer.h"

enum { N = W*H, GUARD = 16 };
_Static_assert(MOTION_BYTES == 24, "motion packet size");
_Alignas(4) static uint16_t frame[N + 2*GUARD], expected[N], fg[N], moved[N], bg[N], camera[BG_W*BG_H];
_Alignas(4) static uint8_t rgb[N*3], moved_rgb[N*3], alpha[N], moved_alpha[N];
static uint32_t map[N];

static void check_faces(void) {
    int8_t p[MOTION_BYTES] = { [OPEN_L]=127, [OPEN_R]=127 };
    assert(motion_face(p, FIRST_TURN) == REST);
    p[GAZE_X] = -128;
    assert(motion_face(p, FIRST_TURN) == LOOK_L);
    p[GAZE_X] = 127;
    assert(motion_face(p, FIRST_TURN) == LOOK_R);
    p[GAZE_X] = 31;
    p[GAZE_Y] = -128;
    assert(motion_face(p, FIRST_TURN) == LOOK_DOWN);
    p[GAZE_Y] = 127;
    assert(motion_face(p, FIRST_TURN) == LOOK_UP);
    p[BROW_L] = p[BROW_R] = -55;
    assert(motion_face(p, FIRST_TURN) == SAD);
    p[OPEN_L] = p[OPEN_R] = 60;
    assert(motion_face(p, FIRST_TURN) == HALF_BLINK);
    p[FORM] = 40;
    assert(motion_face(p, FIRST_TURN) == SMILE);
    p[MOUTH] = 70;
    assert(motion_face(p, FIRST_TURN) == HALF_SPEAK);
    assert(motion_face(p, HALF_SPEAK) == SPEAK);
    p[LIP] = 6;
    assert(motion_face(p, FIRST_TURN) == SPEAK);
    p[EYE_SMILE] = 100;
    assert(motion_face(p, FIRST_TURN) == LAUGH);
    assert(motion_face(p, LAUGH) == SMILE);
    p[OPEN_L] = p[OPEN_R] = 0;
    assert(motion_face(p, FIRST_TURN) == HAPPY_BLINK);
    assert(motion_face(p, HAPPY_BLINK) == CLOSED);
    p[EYE_SMILE] = 0;
    assert(motion_face(p, FIRST_TURN) == CLOSED);
    p[OPEN_L] = 127;
    assert(motion_face(p, FIRST_TURN) == WINK_R);
    p[OPEN_L] = 0;
    p[OPEN_R] = 127;
    assert(motion_face(p, FIRST_TURN) == WINK_L);
    assert(motion_face(p, WINK_L) == CLOSED);
    assert(motion_face(p, 1) == REST);
    assert(motion_face(p, 0) == REST);
}

static void check_timer(void) {
    const int64_t last = 9000000000LL, limit = last + 300000000LL;
    assert(!sleep_due(true, false, limit-1, last));
    assert(sleep_due(true, false, limit, last));
    assert(sleep_due(true, false, limit+1, last));
    assert(!sleep_due(false, false, limit+1, last));
    assert(!sleep_due(true, true, limit+1, last));
    assert(!sleep_due(true, false, limit+1, limit));
}

static void compare(panel_state state, const int8_t *pose, bool local) {
    // Independent scalar translation. Off-screen pixels must expose the
    // destination background, never wrap into an adjacent source row.
    memset(moved_alpha, 0, sizeof(moved_alpha));
    int clipped = 0;
    for (int y = 0; y < H; ++y) {
        int dx, dy;
        motion_offset(pose, state.upper, y, &dx, &dy);
        assert(abs(dx) < W/4 && abs(dy) < H/4);
        if (!state.upper && y == H-1) assert(!dx && !dy);
        for (int x = 0; x < W; ++x) {
            int u = x-dx, v = y-dy;
            if (u < 0 || u >= W || v < 0 || v >= H) {
                ++clipped;
                continue;
            }
            int i = y*W+x, j = v*W+u;
            moved_alpha[i] = alpha[j];
            moved[i] = fg[j];
            memcpy(moved_rgb+3*i, rgb+3*j, 3);
        }
    }
    if (pose[YAW]) assert(clipped > 0);
    compose(expected, local ? NULL : moved_rgb, moved, moved_alpha, camera, map, bg, state);
    memset(frame, 0xa5, sizeof(frame));
    compose_motion(frame+GUARD, local ? NULL : rgb, fg, alpha, camera, map, bg, state, pose);
    assert(!memcmp(frame+GUARD, expected, sizeof(expected)));
    for (int j = 0; j < GUARD; ++j)
        assert(frame[j] == 0xa5a5 && frame[N+GUARD+j] == 0xa5a5);
}

int main(void) {
    check_faces();
    check_timer();
    for (int i = 0; i < BG_W*BG_H; ++i) camera[i] = i*17u;
    for (int i = 0; i < N; ++i) {
        map[i] = (i*37u) % (BG_W*BG_H);
        fg[i] = (i+15)*43u;
        for (int c = 0; c < 3; ++c) rgb[3*i+c] = (i*23u) >> c;
    }
    build_background(bg, DUSK);
    for (int k = 0; k < 3; ++k) {
        int8_t pose[MOTION_BYTES] = {0};
        if (k) {
            memset(pose, k == 1 ? 127 : 128, sizeof(pose));
            pose[ARM_R] = k == 1 ? -128 : 127;
        }
        for (int i = 0; i < N; ++i)
            alpha[i] = i%43 < 12 ? 0 : i%43 < 25 ? 15 : i%16;
        for (int upper = 0; upper <= 1; ++upper) {
            panel_state state = { .upper=upper, .visible=true, .mode=CAMERA };
            compare(state, pose, true);
            compare(state, pose, false);
            state.mode = DUSK;
            state.controls = true;
            compare(state, pose, true);
            state.visible = false;
            compare(state, pose, false);
        }
        memset(alpha, 0, sizeof(alpha));
        panel_state clear = { .visible=true, .mode=CAMERA, .upper=true };
        compose_motion(frame+GUARD, NULL, fg, alpha, camera, map, bg, clear, pose);
        for (int i = 0; i < N; ++i) assert(frame[i+GUARD] == __builtin_bswap16(camera[map[i]]));
    }
}
""",
    )
    subprocess.run([exe], check=True)
