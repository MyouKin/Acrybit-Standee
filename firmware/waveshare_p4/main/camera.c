// Waveshare 3.5" reference wiring, ESP-Video MIPI CSI + ISP, no camera uplink.
#include <fcntl.h>
#include <stdlib.h>
#include <sys/ioctl.h>
#include <unistd.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "driver/ppa.h"
#include "esp_flash_encrypt.h"
#include "esp_heap_caps.h"
#include "esp_timer.h"
#include "linux/videodev2.h"
#include "esp_video_device.h"
#include "esp_video_init.h"
#include "camera.h"
#include "downscale.h"
#include <stdatomic.h>

static atomic_bool accelerated;
bool camera_accelerated(void) { return accelerated; }

// A single atomic value keeps mode and target together. Only capture does I/O.
static atomic_uint requested_target = CAMERA_TARGET_AUTO;
void camera_adjust(bool automatic, unsigned target) {
    atomic_store(&requested_target, camera_target_request(automatic, target));
}

enum { BUFFERS = 3, SCALED = 3 };
static portMUX_TYPE lock = portMUX_INITIALIZER_UNLOCKED;
static const uint16_t *latest, *pinned;
static int64_t captured;
static uint32_t count;
static camera_stats_t stats;

camera_stats_t camera_stats(void) {
    taskENTER_CRITICAL(&lock);
    camera_stats_t value = stats;
    if (!latest || esp_timer_get_time() - captured > 600000) value = (camera_stats_t){0};
    taskEXIT_CRITICAL(&lock);
    return value;
}

const uint16_t *camera_acquire(uint32_t *counter) {
    const uint16_t *frame = NULL;
    *counter = 0;
    taskENTER_CRITICAL(&lock);
    if (!pinned && latest && esp_timer_get_time() - captured <= 600000) {
        frame = pinned = latest;
        *counter = count;
    }
    taskEXIT_CRITICAL(&lock);
    return frame;
}

void camera_release(void) {
    taskENTER_CRITICAL(&lock);
    pinned = NULL;
    taskEXIT_CRITICAL(&lock);
}

// Only the capture task publishes. Until it does, a new reader can pin
// only latest, so this spare remains private for the whole reduction.
static uint16_t *spare(uint16_t *scaled[SCALED]) {
    taskENTER_CRITICAL(&lock);
    int i = 0;
    while (scaled[i] == latest || scaled[i] == pinned) ++i;
    taskEXIT_CRITICAL(&lock);
    return scaled[i];
}

// SRM handles cache maintenance for the 128-byte-aligned PSRAM buffers.
// Blocking mode keeps the CSI buffer private until its final DMA read.
static esp_err_t halve(ppa_client_handle_t client, const uint16_t *src,
                       uint16_t *dst, unsigned w, unsigned h) {
    const ppa_srm_oper_config_t op = {
        .in = {
            .buffer = src, .pic_w = w, .pic_h = h, .block_w = w, .block_h = h,
            .srm_cm = PPA_SRM_COLOR_MODE_RGB565,
        },
        .out = {
            .buffer = dst, .buffer_size = (w / 2) * (h / 2) * sizeof(*dst),
            .pic_w = w / 2, .pic_h = h / 2, .srm_cm = PPA_SRM_COLOR_MODE_RGB565,
        },
        .rotation_angle = PPA_SRM_ROTATION_ANGLE_0,
        .scale_x = 0.5f, .scale_y = 0.5f, .mode = PPA_TRANS_MODE_BLOCKING,
    };
    return ppa_do_scale_rotate_mirror(client, &op);
}

// Verify the sampling phase before using PPA. A single bright pixel in each
// of the four positions must contribute equally, within RGB565 rounding.
// Borrow two unowned output slots for this one-time test before STREAMON.
static ppa_client_handle_t start_scaler(uint16_t *src, uint16_t *dst) {
    enum { TW = 128, TH = 64 };
    const ppa_client_config_t cfg = { .oper_type = PPA_OPERATION_SRM };
    ppa_client_handle_t client = NULL;
    // IDF's SRM driver does not support encrypted external memory.
    if (esp_flash_encryption_enabled() || ppa_register_client(&cfg, &client) != ESP_OK) return NULL;
    const uint16_t colors[] = { 0xf800, 0x07e0, 0x001f, 0xffff };
    for (int y = 0; y < TH; ++y) {
        for (int x = 0; x < TW; ++x) {
            int corner = 2*(y & 1) + (x & 1);
            src[y*TW+x] = corner == ((x >> 1) & 3) ? colors[(y >> 1) & 3] : 0;
        }
    }
    if (halve(client, src, dst, TW, TH) != ESP_OK) goto fallback;
    for (int y = 0; y < TH/2; ++y) {
        for (int x = 0; x < TW/2; ++x) {
            const uint16_t *row = src + 2*(y*TW+x);
            int expected = camera_box(row, row+TW), pixel = dst[y*(TW/2)+x];
            if (abs((pixel >> 11) - (expected >> 11)) > 1 ||
                abs(((pixel >> 5) & 63) - ((expected >> 5) & 63)) > 1 ||
                abs((pixel & 31) - (expected & 31)) > 1) goto fallback;
        }
    }
    return client;
fallback:
    ppa_unregister_client(client);
    return NULL;
}

// esp_video 0.8 exposes OV5647's write-only AE target. Read the actual
// settings via the same serialized I2C bus, never changing registers here.
static bool sensor_read(i2c_master_dev_handle_t dev, uint16_t reg, uint8_t *out, size_t n) {
    uint8_t addr[] = { (uint8_t)(reg >> 8), (uint8_t)reg };
    return i2c_master_transmit_receive(dev, addr, sizeof(addr), out, n, 10) == ESP_OK;
}

static i2c_master_dev_handle_t open_meter(i2c_master_bus_handle_t bus, int fd) {
    struct v4l2_query_ext_ctrl ctrl = { .id = V4L2_CID_EXPOSURE };
    if (ioctl(fd, VIDIOC_QUERY_EXT_CTRL, &ctrl) || ctrl.minimum != 2 ||
        ctrl.maximum != 235 || ctrl.default_value != CAMERA_TARGET_DEFAULT) return NULL;
    const i2c_device_config_t cfg = {
        .dev_addr_length = I2C_ADDR_BIT_LEN_7, .device_address = 0x36, .scl_speed_hz = 100000,
    };
    i2c_master_dev_handle_t dev = NULL;
    if (i2c_master_bus_add_device(bus, &cfg, &dev) != ESP_OK) return NULL;
    uint8_t id[2];
    if (sensor_read(dev, 0x300a, id, sizeof(id)) && id[0] == 0x56 && id[1] == 0x47)
        return dev;
    i2c_master_bus_rm_device(dev);
    return NULL;
}

static bool read_exposure(i2c_master_dev_handle_t dev, camera_stats_t *s) {
    uint8_t shutter[4], gain[2], wb;
    if (!sensor_read(dev, 0x3500, shutter, sizeof(shutter)) ||
        !sensor_read(dev, 0x350a, gain, sizeof(gain)) ||
        !sensor_read(dev, 0x5001, &wb, 1)) return false;
    camera_sensor_stats(s, shutter, gain, wb);
    return true;
}

static bool set_target(int fd, unsigned target) {
    // EXPOSURE_ABSOLUTE would reinterpret this target as a time.
    struct v4l2_ext_control value = { .id = V4L2_CID_EXPOSURE, .value = target };
    struct v4l2_ext_controls controls = {
        .ctrl_class = V4L2_CTRL_CLASS_USER, .count = 1, .controls = &value,
    };
    return ioctl(fd, VIDIOC_S_EXT_CTRLS, &controls) == 0;
}

static void capture(void *bus) {
    const esp_video_init_csi_config_t csi = {
        .sccb_config = { .init_sccb = false, .i2c_handle = bus, .freq = 100000 },
        .reset_pin = -1, .pwdn_pin = -1,
    };
    const esp_video_init_config_t config = { .csi = &csi };
    const int type = V4L2_BUF_TYPE_VIDEO_CAPTURE;
    struct v4l2_format fmt = { .type = type };
    struct v4l2_requestbuffers req = { .type = type, .memory = V4L2_MEMORY_USERPTR, .count = BUFFERS };
    uint16_t *buffers[BUFFERS] = {0};
    uint16_t *scaled[SCALED] = {0};
    ppa_client_handle_t scaler = NULL;
    i2c_master_dev_handle_t meter = NULL;
    bool writable = true, was_adaptive = false;
    unsigned target = CAMERA_TARGET_DEFAULT;
    int64_t next_sample = 0;
    int fd = -1;
    if (esp_video_init(&config) != ESP_OK) goto end;
    fd = open(ESP_VIDEO_MIPI_CSI_DEVICE_NAME, O_RDONLY);
    if (fd < 0 || ioctl(fd, VIDIOC_G_FMT, &fmt) ||
        fmt.fmt.pix.width != CAM_W || fmt.fmt.pix.height != CAM_H) goto end;
    // As in Waveshare's 09_video_lcd_display, leave the negotiated ISP format
    // alone if already RGB565. G_FMT contains read-only fields unsuitable for S_FMT.
    if (fmt.fmt.pix.pixelformat != V4L2_PIX_FMT_RGB565) {
        struct v4l2_format out = {
            .type = type,
            .fmt.pix = { .width = CAM_W, .height = CAM_H, .pixelformat = V4L2_PIX_FMT_RGB565 },
        };
        if (ioctl(fd, VIDIOC_S_FMT, &out)) goto end;
    }
    if (ioctl(fd, VIDIOC_REQBUFS, &req) || req.count != BUFFERS) goto end;
    for (int i = 0; i < SCALED; i++) {
        scaled[i] = heap_caps_aligned_calloc(128, 1, BG_W * BG_H * 2, MALLOC_CAP_SPIRAM);
        if (!scaled[i]) goto end;
    }
    for (int i = 0; i < BUFFERS; i++) {
        struct v4l2_buffer buf = { .type = type, .memory = req.memory, .index = i };
        if (ioctl(fd, VIDIOC_QUERYBUF, &buf) || buf.length != CAM_W * CAM_H * 2) goto end;
        buffers[i] = heap_caps_aligned_calloc(128, 1, buf.length, MALLOC_CAP_SPIRAM);
        if (!buffers[i]) goto end;
        buf.m.userptr = (unsigned long)buffers[i];
        if (ioctl(fd, VIDIOC_QBUF, &buf)) goto end;
    }
    scaler = start_scaler(scaled[0], scaled[1]);
    meter = open_meter(bus, fd);
    if (ioctl(fd, VIDIOC_STREAMON, &type)) goto end;
    for (;;) {
        struct v4l2_buffer buf = { .type = type, .memory = req.memory };
        if (ioctl(fd, VIDIOC_DQBUF, &buf) || buf.index >= BUFFERS) break;
        buf.m.userptr = (unsigned long)buffers[buf.index];
        buf.length = CAM_W * CAM_H * 2;
        if ((buf.flags & V4L2_BUF_FLAG_ERROR) || buf.bytesused < buf.length) {
            if (ioctl(fd, VIDIOC_QBUF, &buf)) break;
            continue;
        }
        uint16_t *next = spare(scaled);
        if (scaler && halve(scaler, buffers[buf.index], next, CAM_W, CAM_H) != ESP_OK) {
            ppa_unregister_client(scaler);
            scaler = NULL;
        }
        accelerated = scaler != NULL;
        if (!scaler) downscale(buffers[buf.index], next);
        if (ioctl(fd, VIDIOC_QBUF, &buf)) break;
        int64_t now = esp_timer_get_time();
        bool sample = now >= next_sample;
        camera_stats_t reading;
        if (sample) {
            reading = camera_meter(next);
            if (meter && !read_exposure(meter, &reading)) {
                i2c_master_bus_rm_device(meter);
                meter = NULL;
            }
            if (meter && writable && (reading.auto_flags & CAMERA_AUTO_EXPOSURE)) {
                unsigned request = atomic_load(&requested_target);
                unsigned desired = camera_desired_target(reading, request, target, was_adaptive);
                if (desired != target) writable = set_target(fd, desired);
                if (writable) {
                    target = desired;
                    reading.target = target;
                    was_adaptive = request == CAMERA_TARGET_AUTO;
                    if (was_adaptive) reading.auto_flags |= CAMERA_ADAPTIVE_TARGET;
                }
            } else {
                was_adaptive = false;
            }
            next_sample = now + 500000;
        }
        taskENTER_CRITICAL(&lock);
        latest = next;
        if (sample) stats = reading;
        captured = esp_timer_get_time();
        count++;
        taskEXIT_CRITICAL(&lock);
    }
    taskENTER_CRITICAL(&lock);
    latest = NULL;
    taskEXIT_CRITICAL(&lock);
    ioctl(fd, VIDIOC_STREAMOFF, &type);
    // Stop new pins before waiting for any in-flight compositor to finish.
    for (;;) {
        taskENTER_CRITICAL(&lock);
        bool busy = pinned != NULL;
        taskEXIT_CRITICAL(&lock);
        if (!busy) break;
        vTaskDelay(1);
    }
end:
    accelerated = false;
    if (meter) i2c_master_bus_rm_device(meter);
    if (scaler) ppa_unregister_client(scaler);
    if (fd >= 0) close(fd);
    for (int i = 0; i < BUFFERS; i++) free(buffers[i]);
    for (int i = 0; i < SCALED; i++) free(scaled[i]);
    vTaskDelete(NULL);
}

void camera_start(i2c_master_bus_handle_t bus) {
    if (bus) xTaskCreatePinnedToCore(capture, "ov5647", 12288, bus, 5, NULL, 1);
}
