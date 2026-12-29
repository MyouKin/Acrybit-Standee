#pragma once
#include <stdbool.h>
#include <stdint.h>
#include <math.h>
#include <string.h>
#include <stdlib.h>

enum { YAW, PITCH, ROLL, BODY_X, BODY_Y, BODY_Z, GAZE_X, GAZE_Y, OPEN_L, OPEN_R,
       EYE_SMILE, BROW_L, BROW_R, BROW_ANGLE, FORM, MOUTH, BREATH,
       HAIR_C, HAIR_L, HAIR_R, FRINGE, ARM_L, ARM_R, LIP, MOTION_BYTES };

enum { REST, SMILE, CLOSED, HALF_BLINK, SPEAK, HALF_SPEAK, LAUGH, SAD, WINK_L, WINK_R,
       LOOK_L, LOOK_R, LOOK_UP, LOOK_DOWN, HAPPY_BLINK, FIRST_TURN };

// The face poses share a neutral head transform. Stay within that family for
// speaking or blinking, while the scanline offsets follow the last solved pose.
static inline unsigned motion_face(const int8_t *p, unsigned ready) {
    int left = p[OPEN_L], right = p[OPEN_R];
    int smile = p[EYE_SMILE] > p[FORM] ? p[EYE_SMILE] : p[FORM];
    int open = p[MOUTH] + p[LIP]/6;
    int x = p[GAZE_X], y = p[GAZE_Y];
    int brows = (p[BROW_L] + p[BROW_R]) / 2;
    unsigned i = REST;
    if (left < 35 && right > 86) i = WINK_L;
    else if (right < 35 && left > 86) i = WINK_R;
    else if (left+right < 64) i = smile > 40 ? HAPPY_BLINK : CLOSED;
    else if (open > 22) i = smile > 46 ? LAUGH : open > 70 ? SPEAK : HALF_SPEAK;
    else if (smile > 32) i = SMILE;
    else if (left+right < 149) i = HALF_BLINK;
    else if (p[FORM] < -38 || brows + p[BROW_ANGLE]/3 < -54) i = SAD;
    else if (abs(x) > 31 && abs(x) >= abs(y)) i = x < 0 ? LOOK_L : LOOK_R;
    else if (abs(y) > 31) i = y < 0 ? LOOK_DOWN : LOOK_UP;
    if (i >= ready && (i == WINK_L || i == WINK_R || i == HAPPY_BLINK)) i = CLOSED;
    if (i >= ready && i == LAUGH) i = SMILE;
    if (i >= ready && i == HALF_SPEAK) i = SPEAK;
    return i < ready ? i : REST;
}

// Smooth, bounded row offsets, in pixels. Feet stay fixed. Project the
// secondary spring outputs onto the direction of motion, not onto the camera.
static inline int motion_scale(int y, int center, int radius) {
    int d = abs(y-center);
    return d >= radius ? 0 : 256 - (d*256/radius);
}
static inline void motion_offset(const int8_t *p, bool upper, int row, int *dx, int *dy) {
    int y = upper ? row/2 : row;
    int head = motion_scale(y, 52, 92);
    int torso = motion_scale(y, 132, 210);
    int hair = motion_scale(y, 146, 96);
    int arms = motion_scale(y, 190, 89);
    int lean = (p[BODY_X]*3 + p[BODY_Z]*4)*torso;
    int drift = (p[HAIR_C]+p[HAIR_L]+p[HAIR_R])*hair + p[FRINGE]*head;
    int swing = (p[ARM_L]-p[ARM_R])*arms;
    int turn = (4*p[YAW]+p[ROLL]*(70-y)/12)*head;
    int nod = -4*p[PITCH]*head - (p[BREATH]*2 + p[BODY_Y]*3)*torso;
    int divisor = upper ? 16384 : 32768;
    *dx = (turn + lean + drift + swing)/divisor;
    *dy = nod/divisor;
}


// Keep idle timing independent of pose changes, filter switches and UART traffic.
static inline unsigned idle_pose(uint32_t ms, const int8_t *remote, bool speaking,
                                 int64_t reaction_us, int8_t *out) {
    const float t=(ms%1800000u)*.001f;
    unsigned index=REST;
    if (remote) {
        memcpy(out,remote,MOTION_BYTES);
        index=motion_face(out,FIRST_TURN);
    } else {
        memset(out,0,MOTION_BYTES);
        out[OPEN_L]=out[OPEN_R]=127;
        out[BREATH]=(int8_t)(54-51*cosf(t*1.46f));
        out[YAW]=(int8_t)(27*sinf(.85f*t)+10*sinf(1.31f*t+.5f));
        out[ROLL]=(int8_t)(12*sinf(.77f*t));
        out[BODY_X]=(int8_t)(20*sinf(.63f*t));
        out[BODY_Z]=(int8_t)(15*sinf(.61f*t+.3f));
        out[HAIR_C]=(int8_t)(22*sinf(1.67f*t+.6f));
        unsigned look=ms%21700;
        if (speaking) index=(ms/118)%3==0 ? SPEAK : HALF_SPEAK;
        else if (look>5700 && look<7600) index=SMILE;
        else if (look>11100 && look<12000) index=LOOK_L;
        else if (look>15700 && look<16600) index=LOOK_R;
        else if (look>18700 && look<20100) index=SMILE;
        const unsigned times[]={1800,6380,9940,10320,14600,19300};
        for (unsigned i=0; i<sizeof(times)/sizeof(times[0]); i++) {
            unsigned dt=look-times[i];
            if (dt<216)
                index=(dt<43 || dt>=139) ? HALF_BLINK : (index==SMILE ? HAPPY_BLINK : CLOSED);
        }
    }
    if (reaction_us>0) index=reaction_us>1290000 ? HAPPY_BLINK : SMILE;
    return index;
}
