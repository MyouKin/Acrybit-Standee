// Waveshare ESP32-P4-WIFI6-Touch-LCD-3.5. UART0 carries only the display stream.
#include <inttypes.h>
#include <stdio.h>
#include <string.h>
#include "freertos/FreeRTOS.h"
#include "freertos/queue.h"
#include "freertos/semphr.h"
#include "freertos/task.h"
#include "driver/gpio.h"
#include "driver/i2c_master.h"
#include "driver/jpeg_decode.h"
#include "driver/spi_master.h"
#include "driver/uart.h"
#include "esp_heap_caps.h"
#include "esp_lcd_panel_io.h"
#include "esp_lcd_panel_ops.h"
#include "esp_lcd_st7796.h"
#include "esp_mac.h"
#include "esp_rom_crc.h"
#include "esp_timer.h"
#include "acrybit_wire.h"
#include "camera.h"
#include "panel.h"

enum { ROWS = 40, PIXELS = W * H * 2, JPEG_CAP = 96 * 1024,
       PACKET_CAP = ACRYBIT_HEADER_BYTES + JPEG_CAP + GRID + 4 + MASK_CAP + 4,
       BACKLIGHT = 28, TOUCH_RESET = 29, BAUD = 4000000 };
static esp_lcd_panel_handle_t lcd;
static SemaphoreHandle_t done;
static uint8_t *stripe, *packet, *rgb;
static jpeg_decoder_handle_t decoder;
static QueueHandle_t touches;
static i2c_master_bus_handle_t i2c;
static uint8_t *alpha, grid[GRID];
static uint16_t *output;
static uint32_t *map, camera_frames;
static panel_state state = { .mode = CAMERA, .visible = true, .controls = true };
static bool mapped;
static int64_t painted;
static i2c_master_dev_handle_t touch_dev;

static void send_line(const char *s) {
    uart_write_bytes(UART_NUM_0, s, strlen(s));
}

static bool flushed(esp_lcd_panel_io_handle_t io, esp_lcd_panel_io_event_data_t *event, void *ctx) {
    BaseType_t wake = pdFALSE;
    xSemaphoreGiveFromISR(done, &wake);
    return wake == pdTRUE;
}

static void init_panel(void) {
    gpio_set_direction(BACKLIGHT, GPIO_MODE_OUTPUT);
    gpio_set_level(BACKLIGHT, 0);
    done = xSemaphoreCreateBinary();
    stripe = heap_caps_malloc(W * ROWS * 2, MALLOC_CAP_INTERNAL | MALLOC_CAP_DMA);
    assert(done && stripe);
    const spi_bus_config_t bus = {
        .mosi_io_num = 20, .miso_io_num = -1, .sclk_io_num = 21,
        .quadwp_io_num = -1, .quadhd_io_num = -1, .max_transfer_sz = W * ROWS * 2,
    };
    ESP_ERROR_CHECK(spi_bus_initialize(SPI2_HOST, &bus, SPI_DMA_CH_AUTO));
    esp_lcd_panel_io_handle_t io;
    const esp_lcd_panel_io_spi_config_t spi = {
        .dc_gpio_num = 26, .cs_gpio_num = 23, .spi_mode = 3, .pclk_hz = 80000000,
        .lcd_cmd_bits = 8, .lcd_param_bits = 8, .trans_queue_depth = 2,
        .on_color_trans_done = flushed,
    };
    ESP_ERROR_CHECK(esp_lcd_new_panel_io_spi((esp_lcd_spi_bus_handle_t)SPI2_HOST, &spi, &io));
    const esp_lcd_panel_dev_config_t panel = {
        .reset_gpio_num = 27, .rgb_ele_order = LCD_RGB_ELEMENT_ORDER_BGR, .bits_per_pixel = 16,
    };
    ESP_ERROR_CHECK(esp_lcd_new_panel_st7796(io, &panel, &lcd));
    ESP_ERROR_CHECK(esp_lcd_panel_reset(lcd));
    ESP_ERROR_CHECK(esp_lcd_panel_init(lcd));
    ESP_ERROR_CHECK(esp_lcd_panel_invert_color(lcd, true));
    ESP_ERROR_CHECK(esp_lcd_panel_mirror(lcd, true, false));
    ESP_ERROR_CHECK(esp_lcd_panel_disp_on_off(lcd, true));
}

static void display(void) {
    const uint16_t *camera = camera_acquire(&camera_frames);
    compose(output, (uint16_t *)rgb, alpha, camera, map, state);
    if (camera) camera_release();
    const uint8_t *bytes = (const uint8_t *)output;
    painted = esp_timer_get_time();
    for (int y = 0; y < H; y += ROWS) {
        memcpy(stripe, bytes + y * W * 2, W * ROWS * 2);
        ESP_ERROR_CHECK(esp_lcd_panel_draw_bitmap(lcd, 0, y, W, y + ROWS, stripe));
        // The next stripe must never overwrite a transfer still owned by SPI DMA.
        if (!xSemaphoreTake(done, pdMS_TO_TICKS(250))) abort();
    }
}

typedef struct { int x, y; bool hold; } touch_t;
static void read_touch(void *arg) {
    int64_t start = 0;
    touch_t press = {0};
    while (true) {
        vTaskDelay(pdMS_TO_TICKS(18));
        uint8_t reg = 2, data[5];
        if (i2c_master_transmit_receive(touch_dev, &reg, 1, data, sizeof(data), 30) != ESP_OK) {
            start = 0;
            continue;
        }
        if ((data[0] & 15) == 1) {
            if (!start) {
                press.x = ((data[1] & 15) << 8) | data[2];
                press.y = ((data[3] & 15) << 8) | data[4];
                start = esp_timer_get_time();
            }
        } else if (start) {
            press.hold = esp_timer_get_time() - start >= 550000;
            if (press.x < W && press.y < H) xQueueOverwrite(touches, &press);
            start = 0;
        }
    }
}

static bool init_touch(void) {
    gpio_set_direction(TOUCH_RESET, GPIO_MODE_OUTPUT);
    gpio_set_level(TOUCH_RESET, 0);
    vTaskDelay(pdMS_TO_TICKS(12));
    gpio_set_level(TOUCH_RESET, 1);
    vTaskDelay(pdMS_TO_TICKS(210));
    const i2c_master_bus_config_t cfg = {
        .i2c_port = 0, .sda_io_num = 7, .scl_io_num = 8, .clk_source = I2C_CLK_SRC_DEFAULT,
        .glitch_ignore_cnt = 7, .flags.enable_internal_pullup = true,
    };
    const i2c_device_config_t dev = {
        .device_address = 0x38, .dev_addr_length = I2C_ADDR_BIT_LEN_7, .scl_speed_hz = 100000,
    };
    touches = xQueueCreate(1, sizeof(touch_t));
    if (!touches || i2c_new_master_bus(&cfg, &i2c) != ESP_OK ||
        i2c_master_probe(i2c, 0x38, 60) != ESP_OK ||
        i2c_master_bus_add_device(i2c, &dev, &touch_dev) != ESP_OK) return false;
    return xTaskCreate(read_touch, "ft6336", 4096, NULL, 4, NULL) == pdPASS;
}

static uint32_t be32(const uint8_t *b) {
    return ((uint32_t)b[0] << 24) | ((uint32_t)b[1] << 16) | ((uint32_t)b[2] << 8) | b[3];
}

static bool decode(size_t length, bool reply) {
    const size_t head = ACRYBIT_HEADER_BYTES;
    if (length < head + GRID + 8 || length > PACKET_CAP) return false;
    uint32_t n = be32(packet + 24);
    if (n < 4 || n > JPEG_CAP || packet[5] != ACRYBIT_JPEG ||
        length < head + n + GRID + 8) return false;
    const uint8_t *uv = packet + head + n;
    uint32_t mask = be32(uv + GRID);
    if (mask > MASK_CAP || head + n + GRID + 8 + mask != length) return false;
    uint32_t crc = esp_rom_crc32_le(0, packet, length-4);
    if (crc != be32(packet + length-4)) return false;
    acrybit_frame frame;
    if (acrybit_parse_frame(packet, head + n, W, H, JPEG_CAP, &frame) != ACRYBIT_OK ||
        frame.width != W || frame.height != H) return false;
    jpeg_decode_picture_info_t info;
    if (jpeg_decoder_get_info(frame.pixels, n, &info) != ESP_OK ||
        info.width != W || info.height != H) return false;
    const jpeg_decode_cfg_t cfg = {
        .output_format = JPEG_DECODE_OUT_FORMAT_RGB565,
        .rgb_order = JPEG_DEC_RGB_ELEMENT_ORDER_RGB, .conv_std = JPEG_YUV_RGB_CONV_STD_BT601,
    };
    uint32_t size = 0;
    int64_t start = esp_timer_get_time();
    if (jpeg_decoder_process(decoder, &cfg, frame.pixels, n, rgb, PIXELS, &size) != ESP_OK ||
        size != PIXELS) return false;
    if (!unpack_mask(alpha, uv+GRID+4, mask)) return false;
    // Keep live calibration when returning to a saved foreground on disconnect.
    if (!mapped || (reply && memcmp(uv, grid, GRID))) {
        memcpy(grid, uv, GRID);
        project_grid(map, grid);
        mapped = true;
    }
    int64_t decoded = esp_timer_get_time();
    display();
    if (!reply) return true;
    int64_t end = esp_timer_get_time();
    char line[112];
    snprintf(line, sizeof(line), "P4 OK %" PRIu32 " %08" PRIx32 " %" PRIu32 " %d%d%d %d %d\n",
             frame.seq, crc, camera_frames, state.mode, state.visible, state.controls,
             (int)(decoded - start), (int)(end - decoded));
    send_line(line);
    return true;
}

static bool receive_frame(void) {
    const size_t head = ACRYBIT_HEADER_BYTES;
    memcpy(packet, "ACRY", 4);
    if (uart_read_bytes(0, packet+4, head-4, pdMS_TO_TICKS(120)) != head-4) return false;
    uint32_t n = be32(packet+24);
    if (n < 4 || n > JPEG_CAP || packet[5] != ACRYBIT_JPEG) return false;
    size_t body = n + GRID + 4;
    if (uart_read_bytes(0, packet+head, body, pdMS_TO_TICKS(700)) != body) return false;
    uint32_t mask = be32(packet+head+body-4);
    if (mask > MASK_CAP || mask == 0) return false;
    if (uart_read_bytes(0, packet+head+body, mask+4, pdMS_TO_TICKS(600)) != mask+4) return false;
    return decode(head + body + mask + 4, true);
}

static void standby(bool upper) {
#ifdef ACRYBIT_STILLS
    extern const uint8_t full[] asm("_binary_full_start"), full_end[] asm("_binary_full_end");
    extern const uint8_t half[] asm("_binary_upper_start"), half_end[] asm("_binary_upper_end");
    size_t length = upper ? half_end - half : full_end - full;
    if (length <= PACKET_CAP) {
        memcpy(packet, upper ? half : full, length);
        if (decode(length, false)) return;
    }
#endif
    // Unpersonalised builds show the local camera without a bundled character.
    memset(alpha, 0, W*H);
    if (!mapped) {
        for (int y = 0; y < H; ++y) for (int x = 0; x < W; ++x)
            map[y*W+x] = (CAM_H/2 + (y-H/2)*5/8)*CAM_W + CAM_W/2 - (x-W/2)*5/8;
    }
    display();
}

void app_main(void) {
    const uart_config_t uart = {
        .baud_rate = BAUD, .data_bits = UART_DATA_8_BITS, .parity = UART_PARITY_DISABLE,
        .stop_bits = UART_STOP_BITS_1, .flow_ctrl = UART_HW_FLOWCTRL_DISABLE, .source_clk = UART_SCLK_DEFAULT,
    };
    ESP_ERROR_CHECK(uart_driver_install(0, 32768, 0, 0, NULL, 0));
    ESP_ERROR_CHECK(uart_param_config(0, &uart));
    ESP_ERROR_CHECK(uart_set_pin(0, 37, 38, UART_PIN_NO_CHANGE, UART_PIN_NO_CHANGE));
    // IDF defaults to 120/128 bytes. Leave 96 bytes for bursts during other ISRs.
    ESP_ERROR_CHECK(uart_set_rx_full_threshold(0, 32));
    send_line("P4 BOOT\n");
    init_panel();
    const jpeg_decode_engine_cfg_t engine = { .timeout_ms = 100 };
    ESP_ERROR_CHECK(jpeg_new_decoder_engine(&engine, &decoder));
    const jpeg_decode_memory_alloc_cfg_t out = { .buffer_direction = JPEG_DEC_ALLOC_OUTPUT_BUFFER };
    size_t capacity;
    rgb = jpeg_alloc_decoder_mem(PIXELS, &out, &capacity);
    packet = heap_caps_malloc(PACKET_CAP, MALLOC_CAP_SPIRAM);
    alpha = heap_caps_malloc(W*H, MALLOC_CAP_SPIRAM);
    output = heap_caps_malloc(PIXELS, MALLOC_CAP_SPIRAM);
    map = heap_caps_malloc(W*H*sizeof(*map), MALLOC_CAP_SPIRAM);
    assert(rgb && packet && map && output && alpha && capacity >= PIXELS);
    bool upper = false, online = false;
    standby(upper);
    gpio_set_level(BACKLIGHT, 1);
    bool has_touch = init_touch();
    camera_start(i2c);
    uint8_t mac[6];
    ESP_ERROR_CHECK(esp_efuse_mac_get_default(mac));
    char ready[96];
    snprintf(ready, sizeof(ready), "P4 READY 2 %02x%02x%02x%02x%02x%02x 320 480 %d\n",
             mac[0], mac[1], mac[2], mac[3], mac[4], mac[5], has_touch);
    int64_t ping = 0, last = 0;
    unsigned matched = 0;
    while (true) {
        int64_t now = esp_timer_get_time();
        if (online && now - last > 3000000) {
            online = false;
            standby(upper);
        }
        if (now >= ping) {
            send_line(ready);
            ping = now + 750000;
        }
        touch_t touch;
        if (has_touch && xQueueReceive(touches, &touch, 0)) {
            if (touch.hold && !(state.controls && touch.x >= W - 64 && touch.y < 125)) {
                upper = !upper;
                if (online) send_line("P4 VIEW\n");
                else standby(upper);
            } else if (panel_tap(&state, touch.x, touch.y, alpha[touch.y*W+touch.x] >= 8)) {
                display();
            } else if (online) {
                char msg[48];
                snprintf(msg, sizeof(msg), "P4 TAP %d %d\n", touch.x, touch.y);
                send_line(msg);
            }
        }
        uint8_t ch;
        if (uart_read_bytes(0, &ch, 1, pdMS_TO_TICKS(12)) != 1) {
            if (!online && state.mode == CAMERA && state.visible && now - painted >= 66000)
                display();
            continue;
        }
        matched = ch == "ACRY"[matched] ? matched + 1 : (ch == 'A');
        if (matched == 4) {
            matched = 0;
            if (receive_frame()) {
                online = true;
                last = esp_timer_get_time();
            } else {
                uart_flush_input(0);
                send_line("P4 ERR\n");
            }
        }
    }
}
