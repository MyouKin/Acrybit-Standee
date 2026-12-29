"""Exercise placement, animated lighting and offline expressions without private artwork."""

import json
import subprocess
from pathlib import Path

import numpy as np
from PIL import Image

from tools.embedded_export.guests import peace_rig


def test_unfiltered_parts_are_padded_and_keep_all_ink(tmp_path):
    folder = tmp_path / "peace"
    folder.mkdir()
    layout = {}
    raw = []
    for i, name in enumerate(("base", "sleeve", "hand", "lash-r", "lash-l", "smile")):
        im = Image.new("RGBA", (1254, 1254))
        # Include the bottom edge of the artwork, and a part extending off screen.
        left, top = (186, 1184) if i == 1 else (270 + 85 * i, 470 + 32 * i)
        im.paste((255, 0, 0, 255), (left, top, left + 90, top + 70))
        box = im.getbbox()
        layout[name] = box
        im.crop(box).save(folder / f"{name}.png")
        a = np.array(im.getchannel("A").resize((488, 488), Image.Resampling.LANCZOS))
        raw.append(((a.astype(int) + 8) // 17).astype(np.uint8))
    (folder / "parts.json").write_text(json.dumps(layout))
    data, rects = peace_rig(tmp_path / "peace.png")
    assert len(rects) == 5
    off = 320 * 480 * 3
    for rect, expected in zip(rects, raw[1:], strict=True):
        x, y, w, h = map(int, rect.strip("{}").split(","))
        rgb = np.frombuffer(data, dtype="<u2", count=w * h, offset=off)
        mask = np.frombuffer(data, dtype=np.uint8, count=w * h, offset=off + 2 * w * h).reshape(h, w)
        assert not mask[[0, -1]].any() and not mask[:, [0, -1]].any()
        assert (rgb[mask.ravel() > 0] == 0xF800).all()
        rows, cols = np.nonzero(mask)
        restored = np.zeros_like(expected)
        restored[rows + y - 2, cols + x + 81] = mask[rows, cols]
        assert np.array_equal(restored, expected)
        off += w * h * 3
    assert off == len(data)


def test_p4_gallery_controls(tmp_path):
    src = Path(__file__).resolve().parents[1] / "firmware/waveshare_p4/main"
    exe = tmp_path / "gallery"
    subprocess.run(
        [
            "cc",
            "-std=c11",
            "-Wall",
            "-Wextra",
            "-Werror",
            "-O2",
            "-I",
            src,
            src / "panel.c",
            src / "local_style.c",
            "-x",
            "c",
            "-",
            "-lm",
            "-o",
            exe,
        ],
        check=True,
        text=True,
        input=r"""
#include <assert.h>
#include <stdio.h>
#include "placement.h"
#include "solved_pose.h"

enum { N=W*H };
static uint16_t original[N], out[N], first[N], background[N];
static uint8_t alpha[N], mask[N];

// Move a bright, feathered part over a textured silhouette, behind an opaque
// band and off the panel. The last two frames uncover the original pixels.
static void check_style_refresh(unsigned look, unsigned strength) {
    static const int path[][2] = {
        {-32,-32}, {2,1}, {11,11}, {12,12}, {13,15}, {35,63},
        {139,239}, {145,240}, {154,245}, {307,462}, {319,479}, {-32,-32}, {-32,-32},
    };
    static style_cache cache;
    static uint16_t previous[N], wire[N];
    static uint8_t previous_alpha[N], wire_alpha[N];
    for (unsigned frame=0; frame<sizeof(path)/sizeof(path[0]); ++frame) {
        memset(cache.changed,0,sizeof(cache.changed));
        for (int y=0; y<H; ++y) for (int x=0; x<W; ++x) {
            int i=y*W+x, dx=x-path[frame][0], dy=y-path[frame][1];
            int radius=dx*dx+dy*dy;
            uint16_t color=(i*479u) & 0x7bef;
            uint8_t a=(x>27 && x<W-26 && y>17 && y<H-24) ? 15 : 0;
            if (radius<196 && (x<144 || x>=151)) {
                color=0xffff;
                a=radius<144 ? 15 : 6;
            }
            if (!frame || previous[i]!=color || previous_alpha[i]!=a)
                cache.changed[y/STYLE_TILE] |= 1u<<(x/STYLE_TILE);
            previous[i]=original[i]=out[i]=color;
            previous_alpha[i]=alpha[i]=mask[i]=a;
        }
        local_style(out,mask,look,strength);
        style_refresh(original,alpha,look,strength,&cache,wire,wire_alpha);
        for (int i=0; i<N; ++i) {
            uint16_t native=__builtin_bswap16(wire[i]);
            if (native==out[i] && wire_alpha[i]==mask[i]) continue;
            fprintf(stderr,"look=%u strength=%u frame=%u at (%d,%d) "
                    "local=%04x/%u full=%04x/%u\n",look,strength,frame,
                    i%W,i/W,native,wire_alpha[i],out[i],mask[i]);
            assert(0);
        }
    }
}

static void check_clip(placement p) {
    layout_apply(p,out,mask,original,alpha);
    uint32_t changed[STYLE_ROWS];
    uint8_t coverage[N]={0};
    memset(first,0,sizeof(first));
    for (int pass=0; pass<2; ++pass) {
        for (int row=0; row<STYLE_ROWS; ++row)
            changed[row]=((row+pass)&1) ? 0x55555555u : 0xaaaaaaaau;
        layout_refresh(p,first,coverage,original,alpha,changed);
    }
    for (int y=0; y<H; ++y) for (int x=0; x<W; ++x) {
        int u=floor((x+0.5-W/2-p.x)/(p.zoom/100.0)+W/2+1e-8);
        int v=floor((y+0.5-H/2-p.y)/(p.zoom/100.0)+H/2+1e-8);
        int i=y*W+x;
        assert(coverage[i]==mask[i] && (!mask[i] || first[i]==out[i]));
        if ((unsigned)u<W && (unsigned)v<H) {
            assert(mask[i]==15 && out[i]==original[v*W+u]);
        } else assert(mask[i]==0);
    }
}

int main(void) {
    _Static_assert(CFG_BYTES==480,"unexpected frame length");
    uint8_t msg[CFG_BYTES]={1,3,1,0,254,192,1,224,0,200,1,104};
    placement p;
    assert(layout_decode(msg,&p) && p.x==-320 && p.y==480 && p.zoom==200);
    msg[5]--;
    assert(!layout_decode(msg,&p));
    msg[5]++;
    msg[11]=51;
    assert(!layout_decode(msg,&p));
    msg[11]=52;
    msg[1]=CFG_SLOTS;
    assert(!layout_decode(msg,&p));
    for (int i=0; i<N; ++i) {
        original[i]=(i+1)*479u;
        alpha[i]=15;
    }
    check_clip((placement){320,-480,100});
    check_clip((placement){-131,65,100});
    check_clip((placement){0,0,50});
    check_clip((placement){5,95,89});
    check_clip((placement){20,-120,115});
    check_clip((placement){-308,423,200});
    int8_t motion[MOTION_BYTES];
    assert(idle_pose(1900,NULL,false,0,motion)==CLOSED);
    assert(idle_pose(6130,NULL,false,0,motion)==SMILE);
    assert(idle_pose(6460,NULL,false,0,motion)==HAPPY_BLINK);
    assert(idle_pose(10420,NULL,false,0,motion)==CLOSED);
    assert(idle_pose(11400,NULL,false,0,motion)==LOOK_L);
    assert(idle_pose(16100,NULL,false,0,motion)==LOOK_R);
    assert(idle_pose(3000,NULL,false,0,motion)==REST);
    assert(motion[BREATH] && motion[YAW]);
    panel_state state={.mode=SKY,.visible=true,.fixed_view=true,.upper=true,.controls=true};
    assert(panel_tap(&state,286,148,true) && state.upper);
    state.controls=false;
    assert(!style_prepare(0,85,1,0));
    for (unsigned look=1; look<=7; ++look) {
        assert(!style_prepare(look,0,1,1));
        const style_light *s=style_prepare(look,85,1,0);
        compose_lit(first,NULL,original,alpha,NULL,NULL,background,state,NULL,s);
        s=style_prepare(look,85,1,1170000);
        compose_lit(out,NULL,original,alpha,NULL,NULL,background,state,NULL,s);
        assert(memcmp(first,out,sizeof(out)));
        s=style_prepare(look,85,1,0);
        compose_lit(out,NULL,original,alpha,NULL,NULL,background,state,NULL,s);
        assert(!memcmp(first,out,sizeof(out)));
    }
    const unsigned strengths[]={0,35,85,100};
    for (unsigned look=0; look<=7; ++look)
        for (unsigned j=0; j<sizeof(strengths)/sizeof(strengths[0]); ++j)
            check_style_refresh(look,strengths[j]);
}
""",
    )
    subprocess.run([exe], check=True)
