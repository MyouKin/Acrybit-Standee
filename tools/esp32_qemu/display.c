/* ESP32-C3 bare-metal check for Espressif QEMU. The RGB peripheral is virtual. */
#include "acrybit_wire.h"
#include "string.h"

extern uint8_t packet[], packet_end[];
enum { WIDTH = 320, HEIGHT = 480, CAPACITY = WIDTH * HEIGHT * 2 };

void *memset(void *dst, int value, size_t n) {
    unsigned char *p = dst;
    while (n--) *p++ = (unsigned char)value;
    return dst;
}

int memcmp(const void *lhs, const void *rhs, size_t n) {
    const unsigned char *a = lhs, *b = rhs;
    for (size_t i = 0; i < n; ++i)
        if (a[i] != b[i]) return (int)a[i] - (int)b[i];
    return 0;
}

static void uart(const char *s) {
    volatile uint32_t *fifo = (volatile uint32_t *)0x60000000u;
    while (*s) *fifo = (uint8_t)*s++;
}

static void hex(uint32_t v) {
    char digits[9];
    for (int i = 7; i >= 0; --i, v >>= 4)
        digits[i] = "0123456789abcdef"[v & 15u];
    digits[8] = 0;
    uart(digits);
}

#define CHECK(expr, msg) do { if (!(expr)) { uart("FAIL " msg "\n"); return; } } while (0)

void check_display(void) {
    const size_t n = (uintptr_t)packet_end - (uintptr_t)packet;
    acrybit_frame frame;
    uint16_t row[WIDTH];
    CHECK(acrybit_parse_frame(packet, n - 1, WIDTH, HEIGHT, CAPACITY, &frame) == ACRYBIT_BAD_LENGTH,
          "truncated");
    packet[0] ^= 1u;
    CHECK(acrybit_parse_frame(packet, n, WIDTH, HEIGHT, CAPACITY, &frame) == ACRYBIT_BAD_HEADER,
          "magic");
    packet[0] ^= 1u;
    CHECK(acrybit_parse_frame(packet, n, WIDTH, HEIGHT, CAPACITY, &frame) == ACRYBIT_OK, "frame");
    CHECK(frame.format == ACRYBIT_RGB565_BE, "format");
    CHECK(acrybit_rgb565_row(&frame, frame.height, row, WIDTH) == ACRYBIT_BAD_LENGTH, "extra row");
    CHECK(acrybit_rgb565_row(&frame, 0, row, frame.width - 1) == ACRYBIT_BAD_LENGTH, "short row");

    volatile uint16_t *vram = (volatile uint16_t *)0x20000000u;
    for (uint16_t y = 0; y < frame.height; ++y) {
        CHECK(acrybit_rgb565_row(&frame, y, row, WIDTH) == ACRYBIT_OK, "pixels");
        for (uint16_t x = 0; x < frame.width; ++x) *vram++ = row[x];
    }

    /* QEMU esp_rgb v0.2 registers. Origin inclusive, end exclusive.
     * UPDATE_CONTENT references the start of emulated VRAM. */
    volatile uint32_t *rgb = (volatile uint32_t *)0x21000000u;
    const uint32_t size = (uint32_t)frame.width << 16 | frame.height;
    rgb[0x18 / 4] = 16;
    rgb[0x04 / 4] = size;
    rgb[0x08 / 4] = 0;
    rgb[0x0c / 4] = size;
    rgb[0x10 / 4] = 0x20000000u;
    rgb[0x14 / 4] = 1;
    uart("ACRY ");
    hex(frame.seq);
    uart(" ");
    hex(frame.timestamp_ms >> 32);
    hex((uint32_t)frame.timestamp_ms);
    uart(" READY\n");
}
