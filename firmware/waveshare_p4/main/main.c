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
#include "driver/jpeg_encode.h"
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
#include "resident.h"
#include "solved_pose.h"
#include "sleep_timer.h"
#include "nvs_flash.h"
#include "nvs.h"
#include <stdatomic.h>

enum { ROWS = 48, PIXELS = W * H * 2, RGB_BYTES = W * H * 3, JPEG_CAP = 96 * 1024,
       TILES = W*H/256, TILE_HEAD = 16 + GRID + TILES/8 + 1,
       PACKET_CAP = TILE_HEAD + JPEG_CAP + MASK_CAP + 4,
       BACKLIGHT = 28, TOUCH_RESET = 29, BAUD = 6000000 };
static esp_lcd_panel_handle_t lcd;
static SemaphoreHandle_t done;
static uint8_t *packet, *rgb, *atlas, *tile_alpha;
static jpeg_decoder_handle_t decoder;
#ifdef ACRYBIT_GALLERY
static jpeg_encoder_handle_t preview_encoder;
static uint8_t *preview_jpeg;
static uint16_t *preview_rgb;
#endif
static QueueHandle_t touches;
static i2c_master_bus_handle_t i2c;
static uint8_t *alpha, grid[GRID];
static uint16_t *output, *fg565, *sky565, *dusk565;
static uint32_t *map, camera_frames;
static panel_state state = { .mode = CAMERA, .visible = true, .controls = true, .auto_sleep = true };
static bool mapped, screen_off, have_tiles;
static int64_t next_refresh;
static void standby(bool upper);
static bool online, settings_available;
static int64_t last_input;
static uint8_t strength = 85;
static bool look_motion = true;
#ifdef ACRYBIT_MESH
static unsigned motions;
#endif
static int8_t drawn_motion[MOTION_BYTES];
static bool moved;
static atomic_uint completed, transfer_us;
static unsigned compose_us;
static const uint8_t *shown_alpha;
#ifdef ACRYBIT_MESH
static int64_t speaking_until;
#endif
static uint32_t be32(const uint8_t *b);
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
    gpio_set_direction(BACKLIGHT, GPIO_MODE_INPUT_OUTPUT);
    gpio_set_level(BACKLIGHT, 0);
    done = xSemaphoreCreateBinary();
    assert(done);
    const spi_bus_config_t bus = {
        .mosi_io_num = 20, .miso_io_num = -1, .sclk_io_num = 21,
        .quadwp_io_num = -1, .quadhd_io_num = -1, .max_transfer_sz = W * ROWS * 2,
    };
    ESP_ERROR_CHECK(spi_bus_initialize(SPI2_HOST, &bus, SPI_DMA_CH_AUTO));
    esp_lcd_panel_io_handle_t io;
    const esp_lcd_panel_io_spi_config_t spi = {
        .dc_gpio_num = 26, .cs_gpio_num = 23, .spi_mode = 3, .pclk_hz = 80000000,
        .lcd_cmd_bits = 8, .lcd_param_bits = 8, .trans_queue_depth = 4,
        .on_color_trans_done = flushed, .flags.psram_dma_direct = 1,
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

typedef struct {
    uint16_t *pixels;
    uint32_t seq, crc, camera;
    panel_state state;
    int decode_us;
    int64_t start;
    bool ack;
} transfer;
static QueueHandle_t transfers;
static SemaphoreHandle_t idle;
static uint16_t *back;

// The display task owns the front buffer until the last SPI callback. Only
// the producer swaps buffers and there is at most one outstanding transfer.
static void flush_panel(void *unused) {
    transfer job;
    for (;;) {
        xQueueReceive(transfers, &job, portMAX_DELAY);
        int64_t started = esp_timer_get_time();
        // IDF splits RAMWR at spi_bus_get_max_transaction_len and only calls
        // on_color_trans_done for the last transaction, keeping CS between chunks.
        ESP_ERROR_CHECK(esp_lcd_panel_draw_bitmap(lcd, 0, 0, W, H, job.pixels));
        if (!xSemaphoreTake(done, pdMS_TO_TICKS(250))) abort();
        transfer_us = esp_timer_get_time() - started;
        completed++;
        if (job.ack) {
            char line[112];
            snprintf(line, sizeof(line), "P4 OK %" PRIu32 " %08" PRIx32 " %" PRIu32 " %d%d%d %d %d\n",
                     job.seq, job.crc, job.camera, job.state.mode, job.state.visible, job.state.controls,
                     job.decode_us, (int)(esp_timer_get_time() - job.start));
            send_line(line);
        }
        xSemaphoreGive(idle);
    }
}

static void drain_panel(void) {
    xSemaphoreTake(idle, portMAX_DELAY);
    xSemaphoreGive(idle);
}

#ifdef ACRYBIT_MESH
// The compositor owns both buffers until the lower half signals completion.
// Camera capture preempts the helper, and pose preparation uses its idle time.
static TaskHandle_t lower_half;
static SemaphoreHandle_t half_ready;
static struct {
    const uint16_t *wire, *camera, *background;
    const style_light *light;
} lower_job;

static void render_lower(void *unused) {
    for (;;) {
        ulTaskNotifyTake(pdTRUE, portMAX_DELAY);
        compose_rows(back, NULL, lower_job.wire, shown_alpha, lower_job.camera, map, lower_job.background,
                     state, moved ? drawn_motion : NULL, lower_job.light, H/2, H);
        xSemaphoreGive(half_ready);
    }
}
#endif

static void present(transfer job) {
    int64_t start = esp_timer_get_time();
    const uint16_t *camera = camera_acquire(&camera_frames);
    const uint16_t *background = state.mode == DUSK ? dusk565 : sky565;
    const uint8_t *source = rgb;
    const uint16_t *wire = fg565;
    shown_alpha = alpha;
    const style_light *light = NULL;
    moved = false;
#ifdef ACRYBIT_MESH
    if (!online && resident_frame(&wire, &shown_alpha, esp_timer_get_time() < speaking_until)) {
        source = NULL;
        light = style_prepare(state.look, strength, state.upper, look_motion ? start : 0);
        const int8_t *motion = resident_motion();
        if (motion) {
            memcpy(drawn_motion, motion, MOTION_BYTES);
            moved = true;
        }
    }
#endif
#ifdef ACRYBIT_MESH
    if (!source && lower_half) {
        lower_job.wire = wire;
        lower_job.camera = camera;
        lower_job.background = background;
        lower_job.light = light;
        xTaskNotifyGive(lower_half);
        compose_rows(back, NULL, wire, shown_alpha, camera, map, background, state,
                     moved ? drawn_motion : NULL, light, 0, H/2);
        xSemaphoreTake(half_ready, portMAX_DELAY);
        if (state.controls) panel_controls(back, state, camera != NULL);
    } else
#endif
    {
        panel_state base=state;
        base.controls=false;
        compose_lit(back, source, wire, shown_alpha, camera, map, background, base,
                    moved ? drawn_motion : NULL, light);
        base.controls=state.controls;
        if (online) base.peace=false;
        if (base.controls) panel_controls(back, base, camera != NULL);
    }
    if (camera) camera_release();
    compose_us = esp_timer_get_time() - start;
    xSemaphoreTake(idle, portMAX_DELAY);
    job.pixels = back;
    back = output;
    output = job.pixels;
    job.camera = camera_frames;
    job.state = state;
    int64_t now = esp_timer_get_time();
    // SPI owns the other buffer while we compose. Keep an absolute 30 Hz
    // deadline so fractional ticks and small late frames do not accumulate.
    if (now < next_refresh && !online && !job.ack) {
        vTaskDelay(pdMS_TO_TICKS((next_refresh - now) / 1000));
    }
    next_refresh = (now > next_refresh + 33333 || online ? now : next_refresh) + 33333;
    xQueueSend(transfers, &job, portMAX_DELAY);
}

static void display(void) {
    if (screen_off) return;
    present((transfer){0});
    drain_panel();
}

// Called between full SPI transfers only. The next tap or valid host frame wakes the panel.
static void set_screen_off(bool off) {
    if (!off) last_input = esp_timer_get_time();
    if (off == screen_off) return;
    drain_panel();
    if (!off) {
        screen_off = false;
        display();
        ESP_ERROR_CHECK(esp_lcd_panel_disp_on_off(lcd, true));
        ESP_ERROR_CHECK(gpio_set_level(BACKLIGHT, 1));
    } else {
        ESP_ERROR_CHECK(gpio_set_level(BACKLIGHT, 0));
        ESP_ERROR_CHECK(esp_lcd_panel_disp_on_off(lcd, false));
        screen_off = true;
    }
}

static void report_panel(void) {
    unsigned flags = state.mode | state.visible<<2 | state.controls<<3 | state.auto_sleep<<4;
#ifdef ACRYBIT_GALLERY
    char line[320];
    const char *pose = !resident_has_peace() ? "" : state.peace_active ? " V2 1" : " V2 0";
    snprintf(line, sizeof(line), "P4 PANEL %u %d %u %u %d %d %u %s CFG1%s%s\n", flags, state.upper,
             state.look, strength, screen_off, look_motion, resident_slot(), resident_ids(),
             pose, preview_encoder ? " PV2" : "");
#else
    char line[64];
    snprintf(line, sizeof(line), "P4 PANEL %u %d %u %u %d %d\n", flags, state.upper, state.look, strength, screen_off, look_motion);
#endif
    send_line(line);
}

static void sleep_preference(bool save) {
    nvs_handle_t handle;
    if (!settings_available || nvs_open("acrybit", save ? NVS_READWRITE : NVS_READONLY, &handle) != ESP_OK) return;
    uint8_t value;
    if (save) {
        if (nvs_set_u8(handle, "auto_sleep", state.auto_sleep) == ESP_OK) nvs_commit(handle);
    } else if (nvs_get_u8(handle, "auto_sleep", &value) == ESP_OK) state.auto_sleep = value != 0;
    nvs_close(handle);
}

static bool read_payload(uint8_t *msg, unsigned length) {
    int bytes = length + 4;
    return uart_read_bytes(0, msg, bytes, pdMS_TO_TICKS(80)) == bytes &&
           esp_rom_crc32_le(0, msg, length) == be32(msg+length);
}

#ifdef ACRYBIT_GALLERY
static device_layout saved_layout, preview;
static bool has_layout, calibrated;

static void init_preview(void) {
    size_t capacity;
    const jpeg_encode_memory_alloc_cfg_t mem = { .buffer_direction = JPEG_ENC_ALLOC_OUTPUT_BUFFER };
    const jpeg_encode_engine_cfg_t cfg = { .timeout_ms = 80 };
    preview_jpeg = jpeg_alloc_encoder_mem(JPEG_CAP, &mem, &capacity);
    preview_rgb = heap_caps_aligned_alloc(128, PIXELS, MALLOC_CAP_SPIRAM | MALLOC_CAP_DMA);
    if (!preview_jpeg || !preview_rgb || capacity<JPEG_CAP ||
        jpeg_new_encoder_engine(&cfg, &preview_encoder)!=ESP_OK) {
        free(preview_jpeg);
        free(preview_rgb);
        preview_encoder=NULL;
    }
}

// USB calibration returns the last LCD composition or the mapped camera view.
static void preview_frame(bool background_only) {
    static int64_t next;
    int64_t now=esp_timer_get_time();
    if (!preview_encoder || screen_off || online || now<next) goto empty;
    next=now+100000;
    const jpeg_encode_cfg_t cfg = {
        .width=W, .height=H, .src_type=JPEG_ENCODE_IN_FORMAT_RGB565,
        .sub_sample=JPEG_DOWN_SAMPLING_YUV420, .image_quality=75,
    };
    // The LCD takes high byte first. The encoder expects native RGB565.
    if (background_only) {
        uint32_t seq;
        const uint16_t *camera=camera_acquire(&seq);
        if (!camera) goto empty;
        for (int i=0; i<W*H; ++i) preview_rgb[i]=camera[map[i]];
        camera_release();
    } else {
        for (int i=0; i<W*H; ++i) preview_rgb[i]=__builtin_bswap16(output[i]);
    }
    uint32_t length=0;
    if (jpeg_encoder_process(preview_encoder, &cfg, (const uint8_t *)preview_rgb,
                             PIXELS, preview_jpeg, JPEG_CAP, &length)!=ESP_OK ||
        length<4 || length>JPEG_CAP) goto empty;
    while (length>2 && (preview_jpeg[length-2]!=0xff || preview_jpeg[length-1]!=0xd9)) length--;
    if (length<4) goto empty;
    uint32_t crc=esp_rom_crc32_le(0,preview_jpeg,length);
    char header[48];
    snprintf(header,sizeof(header),"P4 PVW %" PRIu32 " %08" PRIx32 "\n",length,crc);
    send_line(header);
    uart_write_bytes(UART_NUM_0, (const char *)preview_jpeg, length);
    return;
empty:
    send_line("P4 PVW 0 00000000\n");
}

static void apply_camera(void) {
    calibrated=true;
    if (!mapped || memcmp(grid,preview.uv,GRID)) {
        memcpy(grid,preview.uv,GRID);
        project_grid(map,grid);
        mapped=true;
    }
    camera_adjust(preview.automatic,preview.target);
}

static void load_layout(void) {
    const char *ids=resident_ids();
    preview.roster=esp_rom_crc32_le(0,(const uint8_t *)ids,strlen(ids));
    preview.target=80;
    preview.automatic=1;
    for (int i=0; i<CFG_SLOTS; ++i)
        for (int j=0; j<2; ++j) preview.frame[i][j].zoom=100;
    saved_layout=preview;
    nvs_handle_t handle;
    if (!settings_available || nvs_open("acrybit",NVS_READONLY,&handle)!=ESP_OK) return;
    size_t len=sizeof(saved_layout);
    has_layout=nvs_get_blob(handle,"layout_v1",&saved_layout,&len)==ESP_OK &&
               len==sizeof(saved_layout) && layout_valid(&saved_layout);
    nvs_close(handle);
    if (!has_layout) {
        saved_layout=preview;
        return;
    }
    // Keep camera calibration if a newly flashed gallery reorders the slots.
    if (saved_layout.roster!=preview.roster) {
        memcpy(saved_layout.frame,preview.frame,sizeof(preview.frame));
        saved_layout.roster=preview.roster;
    }
    preview=saved_layout;
    apply_camera();
    for (unsigned i=0; i<resident_count(); ++i)
        for (int j=0; j<2; ++j) resident_place(i,j,preview.frame[i][j]);
}

static bool configure_layout(const uint8_t *msg) {
    unsigned slot=msg[1], upper=msg[2];
    placement p;
    if (!layout_decode(msg,&p) || slot>=resident_count() || (!upper && resident_fixed(slot))) return false;
    if (msg[3]) {
        // Only commit this framing and the global camera. Another role's
        // unsaved preview must never leak into the next power cycle.
        static device_layout next;
        next=saved_layout;
        next.frame[slot][upper]=p;
        next.automatic=msg[10];
        next.target=msg[11];
        memcpy(next.uv,msg+12,GRID);
        if (!has_layout || memcmp(&next,&saved_layout,sizeof(next))) {
            nvs_handle_t handle;
            if (!settings_available || nvs_open("acrybit",NVS_READWRITE,&handle)!=ESP_OK) return false;
            bool ok=nvs_set_blob(handle,"layout_v1",&next,sizeof(next))==ESP_OK && nvs_commit(handle)==ESP_OK;
            device_layout check;
            size_t bytes=sizeof(check);
            ok=ok && nvs_get_blob(handle,"layout_v1",&check,&bytes)==ESP_OK &&
               bytes==sizeof(check) && !memcmp(&check,&next,bytes);
            nvs_close(handle);
            if (!ok) return false;
            saved_layout=next;
            has_layout=true;
        }
    }
    preview.frame[slot][upper]=p;
    preview.automatic=msg[10];
    preview.target=msg[11];
    memcpy(preview.uv,msg+12,GRID);
    resident_place(slot,upper,p);
    apply_camera();
    bool was_off=screen_off;
    set_screen_off(false);
    if (was_off) report_panel();
    return true;
}
#endif

static void panel_command(void) {
    char request[4];
    if (uart_read_bytes(0, request, sizeof(request), pdMS_TO_TICKS(120)) != sizeof(request)) return;
    if (!memcmp(request, "CAP\n", 4)) {
#ifdef ACRYBIT_MESH
#ifdef ACRYBIT_GALLERY
        if (resident_capacity()) {
            char line[80];
            snprintf(line, sizeof(line), "P4 LOCAL %s\n", resident_primary());
            send_line(line);
        }
#else
        if (resident_capacity()) send_line("P4 LOCAL " ACRYBIT_MESH_ID "\n");
#endif
        else
#endif
            send_line("P4 TILES 1\n");
        return;
    }
    if (!memcmp(request, "AE?\n", 4)) {
        camera_stats_t c = camera_stats();
        char line[124];
        snprintf(line, sizeof(line), "P4 AE %u %u %u %u %u %u %u %u %u %u %u %u\n",
                 c.valid, c.luma, c.p10, c.p90, c.clipped, c.red, c.green, c.blue,
                 c.target, c.exposure_us, c.gain_raw, c.auto_flags);
        send_line(line);
        return;
    }
    if (!memcmp(request, "UI?\n", 4)) {
        report_panel();
        return;
    }
#ifdef ACRYBIT_GALLERY
    if (!memcmp(request,"PVW\n",4) || !memcmp(request,"BKG\n",4)) {
        preview_frame(request[0]=='B');
        return;
    }
    if (!memcmp(request,"CFG\n",4)) {
        uint8_t msg[CFG_BYTES+4]={0};
        bool ok=read_payload(msg,CFG_BYTES) && configure_layout(msg);
        char line[32];
        snprintf(line,sizeof(line),"P4 CFG %08" PRIx32 " %d\n",be32(msg+CFG_BYTES),ok);
        send_line(line);
        return;
    }
    if (!memcmp(request,"GEO\n",4)) {
        unsigned id=resident_slot();
        placement p=preview.frame[id][state.upper];
        char line[96];
        snprintf(line,sizeof(line),"P4 GEO %u %d %d %d %u %d %u %" PRIu32 " %d\n",
                 id,state.upper,p.x,p.y,p.zoom,preview.automatic,preview.target,
                 esp_rom_crc32_le(0,grid,GRID),has_layout);
        send_line(line);
        return;
    }
#endif
    if (!memcmp(request, "UI!\n", 4)) {
        uint8_t msg[5];
        if (!read_payload(msg, 1) || (msg[0] & 192) == 128 || (msg[0] & 3) == 3) return;
        uint8_t flags = msg[0];
        if (flags & 64) {
            if (!state.peace || online) return;
#ifdef ACRYBIT_GALLERY
            state.peace_active = (flags & 128) != 0;
            resident_peace(state.peace_active);
#endif
        }
        bool changed = state.auto_sleep != !!(flags & 16);
        state.mode = flags & 3;
        state.visible = !!(flags & 4);
        state.controls = !!(flags & 8);
        state.auto_sleep = !!(flags & 16);
        if (changed) sleep_preference(true);
        last_input = esp_timer_get_time();
        if (flags & 32) set_screen_off(false);
        if (!screen_off && !online && state.mode != CAMERA) display();
        report_panel();
        return;
    }
#ifdef ACRYBIT_MESH
    if (!memcmp(request, "POS\n", 4)) {
        uint8_t msg[MOTION_BYTES+4];
        if (read_payload(msg, MOTION_BYTES) && !online && !screen_off) {
            resident_update((const int8_t *)msg);
            motions++;
        }
        return;
    }
    if (!memcmp(request, "MOT\n", 4)) {
        char line[72];
        snprintf(line, sizeof(line), "P4 MOT %u %d %u %u\n", motions,
#ifdef ACRYBIT_GALLERY
                 resident_driven() && !screen_off && !online, resident_index(),
#else
                 resident_motion()!=NULL && !screen_off && !online, resident_index(),
#endif
                 (unsigned)((esp_timer_get_time()-last_input)/1000000));
        send_line(line);
        return;
    }
#endif
    if (!memcmp(request, "CAM\n", 4)) {
        char line[64];
        snprintf(line, sizeof(line), "P4 PPA %d %u %u\n", camera_accelerated(), compose_us, transfer_us);
        send_line(line);
        return;
    }
    if (!memcmp(request, "STA\n", 4)) {
        char line[112];
        unsigned ready = 0, total = 0, style = 0;
#ifdef ACRYBIT_MESH
        ready = resident_ready();
        total = resident_capacity();
        style = state.look;
#endif
        snprintf(line, sizeof(line), "P4 STATS %u %" PRIu32 " %u %u %d %u %u\n",
                 completed, camera_frames, ready, total, state.upper, style,
                 (unsigned)heap_caps_get_free_size(MALLOC_CAP_SPIRAM));
        send_line(line);
        return;
    }
#ifdef ACRYBIT_MESH
    if (!memcmp(request, "SET\n", 4)) {
        uint8_t msg[4+GRID+4];
        if (uart_read_bytes(0, msg, sizeof(msg), pdMS_TO_TICKS(120)) != sizeof(msg) ||
            msg[0] > 1 || msg[1] > 7 || msg[2] > 100 || (msg[3] & 0x78) ||
            esp_rom_crc32_le(0, msg, GRID+4) != be32(msg+GRID+4)) {
            send_line("P4 ERR\n");
            return;
        }
        const unsigned index=(msg[3]>>1)&3;
#ifdef ACRYBIT_GALLERY
        bool valid=index<resident_count();
        bool changed=index!=resident_slot();
#else
        bool valid=index==0;
        bool changed=false;
#endif
        if (!valid) {
            send_line("P4 ERR\n");
            return;
        }
#ifdef ACRYBIT_GALLERY
        state.fixed_view=resident_fixed(index);
        state.peace=index==0 && resident_has_peace();
        if (changed) state.peace_active=false;
        if (state.fixed_view) msg[0]=1;
        if (calibrated) memcpy(msg+4,preview.uv,GRID);
#endif
        if (!mapped || memcmp(grid, msg+4, GRID)) {
            memcpy(grid, msg+4, GRID);
            project_grid(map, grid);
            mapped = true;
        }
        bool refresh = online || changed || state.upper != msg[0];
        bool edited = refresh || state.look != msg[1] || strength != msg[2];
        have_tiles = online = false;
        state.upper = msg[0];
        state.look = msg[1];
        strength = msg[2];
        look_motion = !(msg[3] & 128);
        speaking_until = (msg[3] & 1) ? esp_timer_get_time() + 60000000 : 0;
#ifdef ACRYBIT_GALLERY
        resident_select(index,state.upper,state.look,strength);
#else
        resident_set(state.upper, state.look, strength);
#endif
        if (refresh) shown_alpha = alpha;
        if (refresh) standby(state.upper);
        if (edited) {
            last_input = esp_timer_get_time();
            set_screen_off(false);
        }
        if (changed) report_panel();
        send_line("P4 SET\n");
        return;
    }
#endif
    drain_panel();
    if (!memcmp(request, "OFF\n", 4)) set_screen_off(true);
    else if (!memcmp(request, "ON!\n", 4)) set_screen_off(false);
#ifdef ACRYBIT_SHOT
    else if (!memcmp(request, "PNG\n", 4)) {
        uint32_t crc = esp_rom_crc32_le(0, (const uint8_t *)output, PIXELS);
        char line[40];
        snprintf(line, sizeof(line), "P4 LCD %08" PRIx32 "\n", crc);
        send_line(line);
        uart_write_bytes(UART_NUM_0, (const char *)output, PIXELS);
        return;
    } else if (!memcmp(request, "RAW\n", 4)) {
        uint32_t frames = 0;
        const uint16_t *camera = camera_acquire(&frames);
        if (!camera) {
            send_line("P4 RAW NONE\n");
            return;
        }
        uint32_t crc = esp_rom_crc32_le(0, (const uint8_t *)camera, BG_W * BG_H * 2);
        char line[48];
        snprintf(line, sizeof(line), "P4 RAW %" PRIu32 " %08" PRIx32 "\n", frames, crc);
        send_line(line);
        uart_write_bytes(UART_NUM_0, (const char *)camera, BG_W * BG_H * 2);
        camera_release();
        return;
    } else if (!memcmp(request, "TIM\n", 4)) {
        uint32_t frames = 0;
        const uint16_t *camera = camera_acquire(&frames);
        panel_state saved = state;
        int64_t t = esp_timer_get_time();
        for (int i = 0; i < 10; i++)
            compose(output, rgb, fg565, alpha, camera, map,
                    state.mode == DUSK ? dusk565 : sky565, state);
        int all = (int)((esp_timer_get_time() - t) / 10);
        state.controls = false;
        t = esp_timer_get_time();
        for (int i = 0; i < 10; i++)
            compose(output, rgb, fg565, alpha, camera, map,
                    state.mode == DUSK ? dusk565 : sky565, state);
        int quiet = (int)((esp_timer_get_time() - t) / 10);
        state.mode = SKY;
        t = esp_timer_get_time();
        for (int i = 0; i < 10; i++) compose(output, rgb, fg565, alpha, NULL, map, sky565, state);
        int sky = (int)((esp_timer_get_time() - t) / 10);
        state = saved;
        if (camera) camera_release();
        char line[96];
        snprintf(line, sizeof(line), "P4 TIME %d %d %d\n", all, quiet, sky);
        send_line(line);
        display();
        return;
    } else if (!memcmp(request, "MOD\n", 4)) {
        state.mode = (state.mode + 1) % 3;
        state.visible = true;
        display();
    } else if (!memcmp(request, "VIS\n", 4)) {
        state.visible = !state.visible;
        display();
    } else if (!memcmp(request, "CTL\n", 4)) {
        state.controls = !state.controls;
        display();
    } else if (!memcmp(request, "CAM\n", 4)) {
        state.mode = CAMERA;
        state.visible = true;
        state.controls = true;
        display();
    } else if (memcmp(request, "GET\n", 4)) return;
#else
    else if (memcmp(request, "GET\n", 4)) return;
#endif
    char status[40];
    snprintf(status, sizeof(status), "P4 POWER %d %d\n", !screen_off, gpio_get_level(BACKLIGHT));
    send_line(status);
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
        .output_format = JPEG_DECODE_OUT_FORMAT_RGB888,
        .rgb_order = JPEG_DEC_RGB_ELEMENT_ORDER_RGB, .conv_std = JPEG_YUV_RGB_CONV_STD_BT601,
    };
    uint32_t size = 0;
    int64_t start = esp_timer_get_time();
    if (jpeg_decoder_process(decoder, &cfg, frame.pixels, n, rgb, RGB_BYTES, &size) != ESP_OK ||
        size != RGB_BYTES) return false;
    if (!unpack_mask(alpha, uv+GRID+4, mask)) return false;
    have_tiles = false;
    // Keep live calibration when returning to a saved foreground on disconnect.
    if (!mapped || (reply && memcmp(uv, grid, GRID))) {
        memcpy(grid, uv, GRID);
        project_grid(map, grid);
        mapped = true;
    }
    dither_figure(fg565, rgb, alpha);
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

static bool receive_tiles(void) {
    memcpy(packet, "ACRT", 4);
    if (uart_read_bytes(0, packet+4, TILE_HEAD-4, pdMS_TO_TICKS(120)) != TILE_HEAD-4) return false;
    uint32_t n = be32(packet+8), bytes = be32(packet+12);
    const uint8_t *uv = packet+16, *bits = uv+GRID, *jpeg = packet+TILE_HEAD;
    if (n > JPEG_CAP || bytes > MASK_CAP || packet[TILE_HEAD-1]) return false;
    unsigned count = 0;
    for (int i = 0; i < TILES/8; i++) count += __builtin_popcount((unsigned)bits[i]);
    if (uart_read_bytes(0, packet+TILE_HEAD, n+bytes+4, pdMS_TO_TICKS(700)) != n+bytes+4) return false;
    if ((!have_tiles && count != TILES) || (!count && (n || bytes))) return false;
    int64_t start = esp_timer_get_time();
    uint32_t crc = esp_rom_crc32_le(0, packet, TILE_HEAD+n+bytes);
    if (crc != be32(jpeg+n+bytes)) return false;
    if (count) {
        unsigned height = ((count + W/16 - 1) / (W/16)) * 16;
        jpeg_decode_picture_info_t info;
        if (n < 4 || !unpack_tile_mask(tile_alpha, jpeg+n, bytes, count) ||
            jpeg_decoder_get_info(jpeg, n, &info) != ESP_OK ||
            info.width != W || info.height != height) return false;
        const jpeg_decode_cfg_t cfg = {
            .output_format = JPEG_DECODE_OUT_FORMAT_RGB888,
            .rgb_order = JPEG_DEC_RGB_ELEMENT_ORDER_RGB, .conv_std = JPEG_YUV_RGB_CONV_STD_BT601,
        };
        uint32_t size = 0;
        if (jpeg_decoder_process(decoder, &cfg, jpeg, n, atlas, RGB_BYTES, &size) != ESP_OK ||
            size != W * height * 3) return false;
        apply_tiles(rgb, fg565, alpha, atlas, tile_alpha, bits);
        have_tiles = true;
    }
    if (!mapped || memcmp(uv, grid, GRID)) {
        memcpy(grid, uv, GRID);
        project_grid(map, grid);
        mapped = true;
    }
    int64_t decoded = esp_timer_get_time();
    if (screen_off) {
        char line[96];
        snprintf(line, sizeof(line), "P4 OK %" PRIu32 " %08" PRIx32 " 0 %d%d%d %d 0\n",
                 be32(packet+4), crc, state.mode, state.visible, state.controls, (int)(decoded-start));
        send_line(line);
    } else {
        present((transfer){.seq = be32(packet+4), .crc = crc, .ack = true,
                           .decode_us = (int)(decoded-start), .start = decoded});
    }
    return true;
}

static void standby(bool upper) {
    have_tiles = false;
#ifdef ACRYBIT_GALLERY
    if (calibrated) apply_camera();
#endif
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
        // Centred, full-height OV5647 crop, matching the desktop's direct view.
        for (int y = 0; y < H; ++y) for (int x = 0; x < W; ++x)
            map[y*W + x] = y*BG_W + (BG_W - W)/2 + x;
    }
    display();
}

void app_main(void) {
    const uart_config_t uart = {
        .baud_rate = BAUD, .data_bits = UART_DATA_8_BITS, .parity = UART_PARITY_DISABLE,
        .stop_bits = UART_STOP_BITS_1, .flow_ctrl = UART_HW_FLOWCTRL_DISABLE, .source_clk = UART_SCLK_DEFAULT,
    };
    // Queue a typical 320x480 preview JPEG without stalling the render loop.
#ifdef ACRYBIT_GALLERY
    const int tx_bytes = 64 * 1024;
#else
    const int tx_bytes = 24 * 1024;
#endif
    ESP_ERROR_CHECK(uart_driver_install(0, 65536, tx_bytes, 0, NULL, 0));
    ESP_ERROR_CHECK(uart_param_config(0, &uart));
    ESP_ERROR_CHECK(uart_set_pin(0, 37, 38, UART_PIN_NO_CHANGE, UART_PIN_NO_CHANGE));
    // IDF defaults to 120/128 bytes. Leave 96 bytes for bursts during other ISRs.
    ESP_ERROR_CHECK(uart_set_rx_full_threshold(0, 32));
    send_line("P4 BOOT\n");
    // Never erase an existing NVS partition if preferences are inaccessible.
    settings_available = nvs_flash_init() == ESP_OK;
    sleep_preference(false);
    last_input = esp_timer_get_time();
    init_panel();
    const jpeg_decode_engine_cfg_t engine = { .timeout_ms = 100 };
    ESP_ERROR_CHECK(jpeg_new_decoder_engine(&engine, &decoder));
    const jpeg_decode_memory_alloc_cfg_t out = { .buffer_direction = JPEG_DEC_ALLOC_OUTPUT_BUFFER };
    size_t capacity;
    rgb = jpeg_alloc_decoder_mem(RGB_BYTES, &out, &capacity);
    assert(rgb && capacity >= RGB_BYTES);
    atlas = jpeg_alloc_decoder_mem(RGB_BYTES, &out, &capacity);
    tile_alpha = heap_caps_malloc(W*H, MALLOC_CAP_SPIRAM);
    packet = heap_caps_malloc(PACKET_CAP, MALLOC_CAP_SPIRAM);
    alpha = heap_caps_malloc(W*H, MALLOC_CAP_SPIRAM);
    output = heap_caps_aligned_alloc(128, PIXELS, MALLOC_CAP_SPIRAM | MALLOC_CAP_DMA);
    back = heap_caps_aligned_alloc(128, PIXELS, MALLOC_CAP_SPIRAM | MALLOC_CAP_DMA);
    transfers = xQueueCreate(1, sizeof(transfer));
    idle = xSemaphoreCreateBinary();
    assert(back && atlas && tile_alpha && transfers && idle);
    xSemaphoreGive(idle);
    BaseType_t created = xTaskCreatePinnedToCore(flush_panel, "panel_dma", 4096, NULL, 8, NULL, 0);
    ESP_ERROR_CHECK(created == pdPASS ? ESP_OK : ESP_ERR_NO_MEM);
    map = heap_caps_malloc(W*H*sizeof(*map), MALLOC_CAP_SPIRAM);
    fg565 = heap_caps_malloc(PIXELS, MALLOC_CAP_SPIRAM);
    sky565 = heap_caps_malloc(PIXELS, MALLOC_CAP_SPIRAM);
    dusk565 = heap_caps_malloc(PIXELS, MALLOC_CAP_SPIRAM);
    assert(rgb && packet && map && output && alpha && fg565 && sky565 && dusk565 && capacity >= RGB_BYTES);
    build_background(sky565, SKY);
    build_background(dusk565, DUSK);
#ifdef ACRYBIT_GALLERY
    init_preview();
    load_layout();
#endif
    standby(state.upper);
    gpio_set_level(BACKLIGHT, 1);
    bool has_touch = init_touch();
    camera_start(i2c);
#ifdef ACRYBIT_MESH
    vTaskDelay(pdMS_TO_TICKS(500));
    half_ready = xSemaphoreCreateBinary();
    if (half_ready && xTaskCreatePinnedToCore(render_lower, "panel_half", 4096, NULL, 3,
                                              &lower_half, 1) != pdPASS) lower_half = NULL;
#ifdef ACRYBIT_GALLERY
    state.fixed_view=resident_fixed(0);
    state.peace=resident_has_peace();
    state.upper=state.fixed_view;
#endif
    resident_start();
#endif
    uint8_t mac[6];
    ESP_ERROR_CHECK(esp_efuse_mac_get_default(mac));
    char ready[96];
    snprintf(ready, sizeof(ready), "P4 READY 2 %02x%02x%02x%02x%02x%02x 320 480 %d\n",
             mac[0], mac[1], mac[2], mac[3], mac[4], mac[5], has_touch);
    int64_t ping = 0, last = 0;
    vTaskPrioritySet(NULL, 2);
    unsigned matched = 0;
    int64_t prefix = 0;
    while (true) {
        int64_t now = esp_timer_get_time();
        if (sleep_due(state.auto_sleep, screen_off, now, last_input)) {
            set_screen_off(true);
            report_panel();
        }
        if (online && now - last > 3000000) {
            online = false;
#ifdef ACRYBIT_MESH
            speaking_until = 0;
            resident_set(state.upper, state.look, strength);
#endif
            standby(state.upper);
        }
        if (now >= ping) {
            send_line(ready);
            ping = now + 750000;
        }
        touch_t touch;
        if (has_touch && xQueueReceive(touches, &touch, 0)) {
            last_input = now;
            if (screen_off) {
                set_screen_off(false);
                report_panel();
            } else {
                panel_state before = state;
                int dx = 0, dy = 0;
                if (moved) motion_offset(drawn_motion, state.upper, touch.y, &dx, &dy);
                int tx = touch.x-dx, ty = touch.y-dy;
                bool hit = (unsigned)tx < W && (unsigned)ty < H && shown_alpha[ty*W+tx] >= 8;
                bool hold = touch.hold && !(state.controls && touch.x >= W-64 && touch.y < 291);
                if (hold && !state.fixed_view) state.upper = !state.upper;
#ifdef ACRYBIT_GALLERY
                if (!online && panel_peace(&state,touch.x,touch.y)) {
                    state.peace_active=!state.peace_active;
                    resident_peace(state.peace_active);
                    report_panel();
                } else
#endif
                if (hold || panel_tap(&state, touch.x, touch.y, hit)) {
                    if (before.auto_sleep != state.auto_sleep) sleep_preference(true);
                    if (before.look != state.look && !strength) strength = 85;
                    bool reset = before.upper != state.upper || before.look != state.look;
                    if (reset && !online) {
#ifdef ACRYBIT_MESH
                        if (before.upper!=state.upper) shown_alpha = alpha;
                        resident_set(state.upper, state.look, strength);
#endif
                        if (before.upper!=state.upper) standby(state.upper);
                        else display();
                    } else display();
                    report_panel();
                } else {
#ifdef ACRYBIT_MESH
                    if (!online) resident_tap();
#endif
                    char msg[48];
                    snprintf(msg, sizeof(msg), "P4 TAP %d %d\n", touch.x, touch.y);
                    send_line(msg);
                }
            }
        }
        uint8_t ch;
        bool live = state.mode == CAMERA && state.visible;
#ifdef ACRYBIT_MESH
        live |= resident_capacity() > 0;
#endif
        live = live && !screen_off && !online;
        if (matched && now - prefix > 50000) matched = 0;
        if (uart_read_bytes(0, &ch, 1, pdMS_TO_TICKS(live ? 1 : 12)) != 1) {
            if (live && !matched)
                present((transfer){0});
            continue;
        }
        prefix = esp_timer_get_time();
        if (matched == 3 && ch == 'P') {
            matched = 0;
            panel_command();
            continue;
        }
        bool tiles = matched == 3 && ch == 'T';
        matched = (tiles || ch == "ACRY"[matched]) ? matched + 1 : (ch == 'A');
        if (matched == 4) {
            matched = 0;
            bool streaming = online;
            online = true;
            if (tiles ? receive_tiles() : receive_frame()) {
                last = esp_timer_get_time();
            } else {
                online = streaming;
                have_tiles = false;
                uart_flush_input(0);
                send_line("P4 ERR\n");
            }
        }
    }
}
