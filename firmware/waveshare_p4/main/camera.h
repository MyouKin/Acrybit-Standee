#pragma once
#include <stdbool.h>
#include <stdint.h>
#include "driver/i2c_master.h"
#include "camera_meter.h"

// Safe before camera_start and from other tasks. Automatic starts at 80.
// A fixed target (52..104) still lets the sensor choose exposure and gain.
void camera_adjust(bool automatic, unsigned target);

// The compositor receives 2x2 box-averaged 640 x 480 RGB565 frames in PSRAM.
// Release a non-NULL frame before SPI transfer.
void camera_start(i2c_master_bus_handle_t bus);
const uint16_t *camera_acquire(uint32_t *counter);
void camera_release(void);
bool camera_accelerated(void);
// A snapshot only. Does not pin a frame or trigger a sensor read.
camera_stats_t camera_stats(void);
