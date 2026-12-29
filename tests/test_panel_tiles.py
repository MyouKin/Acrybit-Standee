"""Check the P4's packed atlas, mask decoder and RGB565 composition on the host."""

import hashlib
import subprocess
import sys
from pathlib import Path


def test_panel_tiles_and_compositor(tmp_path):
    src = Path(__file__).resolve().parents[1] / "firmware/waveshare_p4/main"
    binary = tmp_path / "tiles"
    subprocess.run(
        [
            "cc",
            "-std=c11",
            "-O2",
            "-Wall",
            "-Wextra",
            "-Werror",
            "-I",
            src,
            src / "panel.c",
            "-x",
            "c",
            "-",
            "-o",
            binary,
        ],
        input=r"""
#include <stdio.h>
#include <assert.h>
#include <string.h>
#include "panel.h"

enum { N = W * H, SIDE = 16, AREA = SIDE * SIDE, COUNT = N / AREA };
_Alignas(4) static uint8_t alpha[N], rgb[3*N], mask[N], packed[N/2], atlas[3*N];
_Alignas(4) static uint16_t fg[N], reference[N], sky[N], dusk[N], camera[BG_W*BG_H], out[N];
static uint32_t map[N];

static void frames(void) {
    build_background(sky, SKY);
    build_background(dusk, DUSK);
    for (int i = 0; i < BG_W*BG_H; ++i) camera[i] = i * 37u ^ i;
    for (int i = 0; i < N; ++i) {
        map[i] = (i * 13u + 24u) % (BG_W*BG_H);
        alpha[i] = i % 67 < 23 ? 0 : i % 67 < 45 ? 15 : i % 16;
        for (int c = 0; c < 3; ++c) rgb[i*3+c] = (i * 11u + c * 71u) ^ (i >> c);
    }
    dither_figure(fg, rgb, alpha);
    for (int mode = CAMERA; mode <= DUSK; ++mode) {
        for (int flags = 0; flags < 8; ++flags) {
            panel_state state = { .mode = mode, .visible = flags & 1, .controls = flags & 2 };
            compose(out, rgb, fg, alpha, flags & 4 ? camera : NULL, map, mode == DUSK ? dusk : sky, state);
            assert(fwrite(out, sizeof(out), 1, stdout) == 1);
        }
    }
}

static void controls(void) {
    panel_state s = { .mode = CAMERA, .visible = true, .controls = true };
    assert(panel_tap(&s,286,34,true) && s.mode == SKY);
    assert(panel_tap(&s,286,91,true) && !s.visible);
    assert(panel_tap(&s,286,148,true) && s.upper);
    for (int n = 1; n <= 8; ++n)
        assert(panel_tap(&s,286,205,true) && s.look == n % 8);
    assert(panel_tap(&s,286,262,true) && s.auto_sleep);
    assert(!panel_tap(&s,256,291,true) && s.controls);
    assert(panel_tap(&s,256,290,true) && !s.controls);
    assert(panel_tap(&s,286,262,true) && s.controls && s.auto_sleep);
    assert(panel_tap(&s,286,262,true) && !s.auto_sleep);
    assert(panel_tap(&s,10,100,false) && !s.controls);
    assert(panel_tap(&s,286,205,true) && s.controls && s.look == 0);
    assert(!panel_tap(&s,160,110,true));
    // Changing one control only changes pixels in its own disk.
    s.visible = true;
    memset(alpha,0,sizeof(alpha));
    compose(reference,NULL,fg,alpha,NULL,map,sky,s);
    for (int k = 2; k < 5; ++k) {
        panel_state changed = s;
        int y = 34 + 57*k;
        assert(panel_tap(&changed,286,y,true));
        compose(out,NULL,fg,alpha,NULL,map,sky,changed);
        int diff = 0;
        for (int i = 0; i < N; ++i) if (out[i] != reference[i]) {
            assert(i/W >= y-22 && i/W <= y+22 && i%W >= 264 && i%W <= 308);
            ++diff;
        }
        assert(diff > 15);
    }
    // A portrait without an alternate framing may use that slot for a V sign.
    s.peace = true;
    assert(!panel_peace(&s,286,148));
    compose(out,NULL,fg,alpha,NULL,map,sky,s);
    assert(!memcmp(reference,out,sizeof(out)));
    s.upper = s.fixed_view = true;
    s.peace = false;
    assert(!panel_peace(&s,286,148));
    compose(reference,NULL,fg,alpha,NULL,map,sky,s);
    assert(reference[148*W+286] == sky[148*W+286]);
    s.peace = true;
    assert(panel_peace(&s,286,148));
    assert(panel_peace(&s,258,120) && panel_peace(&s,314,176));
    assert(!panel_peace(&s,257,148) && !panel_peace(&s,315,148));
    assert(!panel_peace(&s,286,119) && !panel_peace(&s,286,177));
    assert(panel_tap(&s,286,148,true) && s.upper && s.controls);
    compose(out,NULL,fg,alpha,NULL,map,sky,s);
    int changed = 0;
    for (int i = 0; i < N; ++i) if (reference[i] != out[i]) {
        assert(i/W >= 126 && i/W <= 170 && i%W >= 264 && i%W <= 308);
        ++changed;
    }
    assert(changed > 1000);
    s.controls = false;
    assert(!panel_peace(&s,286,148));
}

static void unpack(void) {
    uint8_t runs[] = {0xf0, 0x7f, 0x01, 0x7f};
    memset(mask, 17, N);
    assert(!unpack_tile_mask(mask, runs, 4, 0));
    assert(!unpack_tile_mask(mask, runs, 4, COUNT + 1));
    assert(!unpack_tile_mask(mask, runs, 0, 2));
    assert(!unpack_tile_mask(mask, runs, 3, 2));
    assert(!unpack_tile_mask(mask, runs, 4, 1));
    assert(!unpack_tile_mask(mask, runs, 4, 3));
    assert(!unpack_tile_mask(mask, packed, 130, 1));
    for (int i = 0; i < N; ++i) assert(mask[i] == 17);
    assert(unpack_tile_mask(mask, runs, 4, 2));
    for (int i = 0; i < N; ++i) assert(mask[i] == (i < 128 ? 15 : i < 512 ? 0 : 17));
}

static void update(int count) {
    uint8_t bits[COUNT / 8] = {0};
    for (int i = 0; i < count; ++i) {
        int tile = (599 + 137 * i) % COUNT;
        bits[tile / 8] |= 1u << (tile & 7);
    }
    for (int i = 0; i < N/2; ++i) packed[i] = (uint8_t)(i * 79u ^ (i >> 4));
    if (count) assert(unpack_tile_mask(mask, packed, count * AREA / 2, count));
    for (int i = 0; i < 3*N; ++i) atlas[i] = (uint8_t)(i * 53u ^ (i >> 9));
    memset(alpha, 7, N);
    memset(rgb, 123, 3*N);
    memset(fg, 0xbb, sizeof(fg));
    apply_tiles(rgb, fg, alpha, atlas, mask, bits);
    int slot = 0;
    for (int tile = 0; tile < COUNT; ++tile) {
        int selected = bits[tile/8] & (1 << (tile & 7));
        for (int k = 0; k < AREA; ++k) {
            int y = (tile / 20) * SIDE + k / SIDE, x = (tile % 20) * SIDE + k % SIDE;
            int i = y * W + x;
            int p = slot * AREA + k;
            int src = ((slot / 20) * SIDE + k / SIDE) * W + (slot % 20) * SIDE + k % SIDE;
            int a = selected ? (packed[p/2] >> ((p & 1) ? 0 : 4)) & 15 : 7;
            assert(alpha[i] == a);
            for (int c = 0; c < 3; ++c)
                assert(rgb[3*i+c] == (selected ? atlas[3*src+c] : 123));
        }
        slot += !!selected;
    }
    assert(slot == count);
    memset(reference, 0xbb, sizeof(reference));
    dither_figure(reference, rgb, alpha);
    assert(!memcmp(fg, reference, sizeof(fg)));
}

int main(void) {
    unpack();
    const int cases[] = {0, 1, 7, 19, 20, 21, 92, 599, 600};
    for (size_t i = 0; i < sizeof(cases)/sizeof(*cases); ++i) update(cases[i]);
    frames();
    controls();
}
""",
        text=True,
        check=True,
    )

    # Preserve the original scalar renderer's frames with controls hidden.
    # Check visible control geometry independently of the palette.
    frames = subprocess.check_output([binary])
    if sys.byteorder == "big":
        import array

        words = array.array("H", frames)
        words.byteswap()
        frames = words.tobytes()
    n = 320 * 480 * 2
    assert len(frames) == 24 * n
    hidden = b"".join(frames[i : i + 2 * n] for i in range(0, len(frames), 4 * n))
    assert (
        hashlib.sha256(hidden).hexdigest()
        == "5182454f8af1e1964df1249d896823f2035aed6b190349aa5eb4d14bbda1c83d"
    )
    for i in range(0, len(frames), 4 * n):
        for j in (i, i + n):
            clean = frames[j : j + n]
            overlay = frames[j + 2 * n : j + 3 * n]
            for k in range(5):
                centre = 34 + 57 * k
                row = slice(centre * 640 + 528, centre * 640 + 618)
                assert overlay[row] != clean[row]
            for y in range(480):
                x = y * 640
                assert overlay[x : x + 528] == clean[x : x + 528]
                assert overlay[x + 618 : x + 640] == clean[x + 618 : x + 640]
            assert overlay[285 * 640 :] == clean[285 * 640 :]
