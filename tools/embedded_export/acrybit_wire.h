/* Acrybit display v1. Portable C99, no allocation, no framework headers. */
#ifndef ACRYBIT_WIRE_H
#define ACRYBIT_WIRE_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define ACRYBIT_HEADER_BYTES 28u
#define ACRYBIT_VERSION 1u
#define ACRYBIT_JPEG 1u
#define ACRYBIT_RGB565_BE 2u
#define ACRYBIT_PNG 3u

typedef struct {
    uint32_t seq;
    uint16_t width;
    uint16_t height;
    uint64_t timestamp_ms;
    uint32_t payload_size;
    uint8_t format;
    /* Borrowed memory inside the caller's complete WebSocket message. */
    const uint8_t *pixels;
} acrybit_frame;

typedef enum {
    ACRYBIT_OK = 0,
    ACRYBIT_BAD_ARGUMENT,
    ACRYBIT_BAD_HEADER,
    ACRYBIT_BAD_LENGTH,
    ACRYBIT_UNSUPPORTED,
    ACRYBIT_BAD_PIXELS
} acrybit_result;

/* Use panel limits (not the protocol maxima) to protect device memory.
   Validate the actual dimensions reported by JPEG/PNG decoders separately. */
acrybit_result acrybit_parse_frame(
    const uint8_t *message, size_t size,
    uint16_t max_width, uint16_t max_height, uint32_t max_payload,
    acrybit_frame *out);

/* Read one row as native-endian 16-bit words. If the LCD expects big-endian
   bytes, use pixels directly instead and retain it until transfer completion. */
acrybit_result acrybit_rgb565_row(
    const acrybit_frame *frame, uint16_t row, uint16_t *words, size_t capacity);

#ifdef __cplusplus
}
#endif
#endif
