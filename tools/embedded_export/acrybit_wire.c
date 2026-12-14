#include "acrybit_wire.h"
#include <string.h>

static uint16_t be16(const uint8_t *p) {
    return (uint16_t)(((uint16_t)p[0] << 8) | p[1]);
}

static uint32_t be32(const uint8_t *p) {
    return ((uint32_t)be16(p) << 16) | be16(p + 2);
}

acrybit_result acrybit_parse_frame(
    const uint8_t *message, size_t size,
    uint16_t max_width, uint16_t max_height, uint32_t max_payload,
    acrybit_frame *out) {
    if (!out) return ACRYBIT_BAD_ARGUMENT;
    memset(out, 0, sizeof(*out));
    if (!message) return ACRYBIT_BAD_ARGUMENT;
    if (size < ACRYBIT_HEADER_BYTES) return ACRYBIT_BAD_LENGTH;
    if (memcmp(message, "ACRY", 4) || message[4] != ACRYBIT_VERSION || be16(message + 6))
        return ACRYBIT_BAD_HEADER;
    uint8_t fmt = message[5];
    uint16_t w = be16(message + 12), h = be16(message + 14);
    uint32_t n = be32(message + 24);
    if (!w || !h || w > 1280u || h > 1920u || w > max_width || h > max_height)
        return ACRYBIT_UNSUPPORTED;
    if (!n || n > max_payload || n > 10485760u || n != size - ACRYBIT_HEADER_BYTES)
        return ACRYBIT_BAD_LENGTH;
    const uint8_t *payload = message + ACRYBIT_HEADER_BYTES;
    switch (fmt) {
        case ACRYBIT_JPEG:
            if (n < 2 || payload[0] != 0xff || payload[1] != 0xd8)
                return ACRYBIT_BAD_PIXELS;
            break;
        case ACRYBIT_RGB565_BE:
            if (n != (uint32_t)w * h * 2u) return ACRYBIT_BAD_PIXELS;
            break;
        case ACRYBIT_PNG:
            if (n < 8 || memcmp(payload, "\x89PNG\r\n\x1a\n", 8))
                return ACRYBIT_BAD_PIXELS;
            break;
        default:
            return ACRYBIT_UNSUPPORTED;
    }
    out->seq = be32(message + 8);
    out->width = w;
    out->height = h;
    out->timestamp_ms = ((uint64_t)be32(message + 16) << 32) | be32(message + 20);
    out->format = fmt;
    out->payload_size = n;
    out->pixels = payload;
    return ACRYBIT_OK;
}

acrybit_result acrybit_rgb565_row(
    const acrybit_frame *frame, uint16_t row, uint16_t *words, size_t capacity) {
    if (!frame || !frame->pixels || !words) return ACRYBIT_BAD_ARGUMENT;
    if (frame->format != ACRYBIT_RGB565_BE) return ACRYBIT_UNSUPPORTED;
    if (!frame->width || frame->width > 1280u || frame->height > 1920u ||
        row >= frame->height || capacity < frame->width ||
        frame->payload_size != (uint32_t)frame->width * frame->height * 2u)
        return ACRYBIT_BAD_LENGTH;
    const uint8_t *p = frame->pixels + (size_t)row * frame->width * 2u;
    for (size_t i = 0; i < frame->width; ++i)
        words[i] = be16(p + i * 2u);
    return ACRYBIT_OK;
}
