#include "resident.h"
#include <stdatomic.h>
#include <math.h>
#include <stdlib.h>
#include "esp_heap_caps.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "local_mesh.h"
#include "local_style.h"
#include "panel.h"
#include "solved_pose.h"
#include <string.h>

enum { MAX_POSES = 32, N = W*H };
typedef struct { uint16_t rgb[N]; uint8_t alpha[N]; } pose;
static pose *cache[MAX_POSES];
static unsigned capacity;
static atomic_uint requested, published;
static int64_t reaction, last_motion;
static int8_t solved[MOTION_BYTES];
static unsigned current;

void resident_update(const int8_t *pose) {
    memcpy(solved, pose, MOTION_BYTES);
    last_motion = esp_timer_get_time();
}
const int8_t *resident_motion(void) {
    return last_motion && esp_timer_get_time()-last_motion < 450000 ? solved : NULL;
}
unsigned resident_index(void) { return current; }
static TaskHandle_t worker;

// Main owns configuration and consumes poses synchronously. The worker publishes
// a growing prefix. Only a new generation permits overwriting it.
static void prepare(void *unused) {
    for (;;) {
        ulTaskNotifyTake(pdTRUE, portMAX_DELAY);
        unsigned key = requested;
        if (published == (key | capacity)) continue;
        if (published) vTaskDelay(pdMS_TO_TICKS(140));
        unsigned look = (key >> 9) & 7, strength = (key >> 12) & 127;
        static const mesh_pose expressions[FIRST_TURN] = {
            [REST] = {0}, [SMILE] = {.smile=1},
            [CLOSED] = {.blink_l=1,.blink_r=1},
            [HALF_BLINK] = {.blink_l=.54f,.blink_r=.54f},
            [SPEAK] = {.mouth=.86f}, [HALF_SPEAK] = {.mouth=.37f},
            [LAUGH] = {.mouth=.65f,.smile=1}, [SAD] = {.smile=-1},
            [WINK_L] = {.blink_l=1}, [WINK_R] = {.blink_r=1},
            [LOOK_L] = {.gaze=-1}, [LOOK_R] = {.gaze=1},
            [LOOK_UP] = {.gaze_y=1}, [LOOK_DOWN] = {.gaze_y=-1},
            [HAPPY_BLINK] = {.blink_l=1,.blink_r=1,.smile=1},
        };
        for (unsigned i = 0; i < capacity && requested == key; i++) {
            pose *out = cache[i];
            mesh_pose frame = {0};
            if (i < FIRST_TURN) frame = expressions[i];
            else {
                float t = (float)(i-FIRST_TURN+1) / (capacity-FIRST_TURN);
                float ease = .5f - .5f*cosf(3.141593f*t);
                frame.yaw = .21f*ease;
                frame.roll = -.09f*t;
                frame.breath = .88f*ease;
            }
            local_mesh_render(out->rgb, !!(key & 256), frame, out->alpha);
            if (look && strength) local_style(out->rgb, out->alpha, look, strength);
            for (int k = 0; k < N; k++) out->rgb[k] = __builtin_bswap16(out->rgb[k]);
            published = key | (i+1);
            vTaskDelay(1);
        }
    }
}

void resident_set(bool upper, unsigned look, unsigned strength) {
    unsigned options = (upper << 8) | (look << 9) | ((look ? strength : 0) << 12);
    if (!worker || ((requested & 0x7ff00) == options && requested)) return;
    requested = ((requested + (1u<<19)) & ~0x7ffffu) | options;
    xTaskNotifyGive(worker);
}

void resident_start(void) {
    while (capacity < MAX_POSES && heap_caps_get_free_size(MALLOC_CAP_SPIRAM) > 3*1024*1024) {
        pose *p = heap_caps_aligned_alloc(64, sizeof(pose), MALLOC_CAP_SPIRAM);
        if (!p) break;
        cache[capacity++] = p;
    }
    if (capacity < 10 || xTaskCreatePinnedToCore(prepare, "mesh", 16384, NULL, 1, &worker, 1) != pdPASS) {
        while (capacity) free(cache[--capacity]);
        worker = NULL;
        return;
    }
    resident_set(false, 0, 0);
}

unsigned resident_ready(void) {
    unsigned p = published;
    return (p & ~255u) == requested ? p & 255u : 0;
}
unsigned resident_capacity(void) { return capacity; }
void resident_tap(void) { reaction = esp_timer_get_time() + 1650000; }

bool resident_frame(const uint16_t **pixels, const uint8_t **alpha, bool speaking) {
    unsigned n = resident_ready();
    if (!n) return false;
    int64_t now = esp_timer_get_time();
    unsigned tick = now * 30 / 1000000;
    unsigned phase = tick % 110;
    unsigned i = REST;
    if (resident_motion()) i = motion_face(solved, n);
    else if (speaking && n > HALF_SPEAK) {
        static const unsigned talk[] = {REST, HALF_SPEAK, SPEAK, HALF_SPEAK, HALF_SPEAK, REST, HALF_SPEAK, SPEAK};
        i = talk[(tick/2) % 8];
    } else if (phase < 4 && n > HALF_BLINK) {
        i = phase == 1 || phase == 2 ? CLOSED : HALF_BLINK;
    } else if (tick % 430 < 46 && n > SMILE) {
        i = SMILE;
    } else if (n > FIRST_TURN) {
        unsigned span = n-FIRST_TURN;
        unsigned step = tick % (span*4) / 2;
        if (step > span) step=2*span-step;
        if (step) i=FIRST_TURN+step-1;
    }
    if (now < reaction && n > SMILE) {
        i = n > HAPPY_BLINK && reaction-now > 1400000 ? HAPPY_BLINK : SMILE;
    }
    current = i;
    *pixels = cache[i]->rgb;
    *alpha = cache[i]->alpha;
    return true;
}
