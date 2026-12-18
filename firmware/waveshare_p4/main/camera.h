#pragma once
#include "driver/i2c_master.h"

// Camera buffers are local to the P4. Release a non-NULL frame before SPI transfer.
void camera_start(i2c_master_bus_handle_t bus);
const uint16_t *camera_acquire(uint32_t *counter);
void camera_release(void);
