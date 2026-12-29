#pragma once
#include <stdbool.h>
#include <stdint.h>

#define PANEL_TIMEOUT_US (300LL * 1000000)
static inline bool sleep_due(bool enabled, bool asleep, int64_t now, int64_t last_input) {
    return enabled && !asleep && now-last_input >= PANEL_TIMEOUT_US;
}
