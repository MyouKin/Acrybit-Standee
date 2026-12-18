// Waveshare 3.5" reference wiring, ESP-Video MIPI CSI + ISP, no camera uplink.
#include <fcntl.h>
#include <sys/ioctl.h>
#include <unistd.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "freertos/semphr.h"
#include "esp_heap_caps.h"
#include "esp_timer.h"
#include "linux/videodev2.h"
#include "esp_video_device.h"
#include "esp_video_init.h"
#include "camera.h"
#include "panel.h"

enum { BUFFERS = 3 };
static SemaphoreHandle_t lock;
static const uint16_t *latest;
static int64_t captured;
static uint32_t count;

const uint16_t *camera_acquire(uint32_t *counter) {
    *counter = 0;
    if (!lock) return NULL;
    xSemaphoreTake(lock, portMAX_DELAY);
    if (!latest || esp_timer_get_time() - captured > 600000) {
        xSemaphoreGive(lock);
        return NULL;
    }
    *counter = count;
    return latest;
}

void camera_release(void) {
    xSemaphoreGive(lock);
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
    struct v4l2_buffer held = {0};
    uint16_t *buffers[BUFFERS] = {0};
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
    for (int i = 0; i < BUFFERS; i++) {
        struct v4l2_buffer buf = { .type = type, .memory = req.memory, .index = i };
        if (ioctl(fd, VIDIOC_QUERYBUF, &buf) || buf.length != CAM_W * CAM_H * 2) goto end;
        buffers[i] = heap_caps_aligned_calloc(128, 1, buf.length, MALLOC_CAP_SPIRAM);
        if (!buffers[i]) goto end;
        buf.m.userptr = (unsigned long)buffers[i];
        if (ioctl(fd, VIDIOC_QBUF, &buf)) goto end;
    }
    if (ioctl(fd, VIDIOC_STREAMON, &type)) goto end;
    // Never enqueue a buffer still used by the panel compositor.
    for (;;) {
        struct v4l2_buffer buf = { .type = type, .memory = req.memory };
        if (ioctl(fd, VIDIOC_DQBUF, &buf) || buf.index >= BUFFERS) break;
        buf.m.userptr = (unsigned long)buffers[buf.index];
        buf.length = CAM_W * CAM_H * 2;
        if ((buf.flags & V4L2_BUF_FLAG_ERROR) || buf.bytesused < buf.length) {
            if (ioctl(fd, VIDIOC_QBUF, &buf)) break;
            continue;
        }
        xSemaphoreTake(lock, portMAX_DELAY);
        latest = buffers[buf.index];
        captured = esp_timer_get_time();
        count++;
        xSemaphoreGive(lock);
        if (held.length && ioctl(fd, VIDIOC_QBUF, &held)) break;
        held = buf;
    }
    xSemaphoreTake(lock, portMAX_DELAY);
    latest = NULL;
    xSemaphoreGive(lock);
    ioctl(fd, VIDIOC_STREAMOFF, &type);
end:
    if (fd >= 0) close(fd);
    for (int i = 0; i < BUFFERS; i++) free(buffers[i]);
    vTaskDelete(NULL);
}

void camera_start(i2c_master_bus_handle_t bus) {
    if (bus && (lock = xSemaphoreCreateMutex()))
        xTaskCreatePinnedToCore(capture, "ov5647", 12288, bus, 5, NULL, 1);
}
