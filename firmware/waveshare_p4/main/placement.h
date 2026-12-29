#pragma once
#include "panel.h"
#include <string.h>

enum { CFG_BYTES = 12+GRID, CFG_SLOTS = 4 };
typedef struct { int16_t x, y; uint16_t zoom; } placement;
typedef struct {
    uint32_t roster;
    placement frame[CFG_SLOTS][2];
    uint8_t automatic, target, uv[GRID];
} device_layout;

static inline bool placement_valid(placement p) {
    return p.x>=-W && p.x<=W && p.y>=-H && p.y<=H && p.zoom>=50 && p.zoom<=200;
}

static inline bool layout_valid(const device_layout *p) {
    for (int i=0; i<CFG_SLOTS; ++i)
        for (int j=0; j<2; ++j)
            if (!placement_valid(p->frame[i][j])) return false;
    return p->automatic<=1 && p->target>=52 && p->target<=104;
}

static inline bool layout_decode(const uint8_t *msg, placement *out) {
    *out=(placement){(int16_t)(msg[4]*256+msg[5]), (int16_t)(msg[6]*256+msg[7]),
                     msg[8]*256+msg[9]};
    return msg[0]==1 && msg[1]<CFG_SLOTS && msg[2]<=1 && msg[3]<=1 &&
           placement_valid(*out) && msg[10]<=1 && msg[11]>=52 && msg[11]<=104;
}

// Invert a screen-centred zoom followed by translation in LCD pixels.
static inline int layout_source(int out, int shift, int size, int zoom) {
    int n=(out-shift-size/2)*100+50+size/2*zoom;
    return n<0 ? -1 : n/zoom;
}

static inline void layout_apply(placement p, uint16_t *out, uint8_t *mask,
                                const uint16_t *rgb, const uint8_t *alpha) {
    int16_t col[W];
    int left=W, right=0;
    for (int x=0; x<W; ++x) {
        col[x]=layout_source(x,p.x,W,p.zoom);
        if ((unsigned)col[x]<W) {
            if (x<left) left=x;
            right=x+1;
        }
    }
    memset(mask,0,W*H);
    if (!right) return;
    for (int y=0; y<H; ++y) {
        int sy=layout_source(y,p.y,H,p.zoom);
        if ((unsigned)sy>=H) continue;
        if (p.zoom==100) {
            memcpy(out+y*W+left,rgb+sy*W+col[left],(right-left)*2);
            memcpy(mask+y*W+left,alpha+sy*W+col[left],right-left);
        } else {
            for (int x=left; x<right; ++x) {
                out[y*W+x]=rgb[sy*W+col[x]];
                mask[y*W+x]=alpha[sy*W+col[x]];
            }
        }
    }
}

// Reproject just the changed source tiles using the same inverse as layout_apply.
static inline void layout_refresh(placement p, uint16_t *out, uint8_t *mask,
                                  const uint16_t *rgb, const uint8_t *alpha,
                                  const uint32_t *changed) {
    int16_t col[W], edge[STYLE_COLS+1];
    int tile=0;
    for (int x=0; x<W; ++x) {
        int u=layout_source(x,p.x,W,p.zoom);
        col[x]=u;
        while (tile<=STYLE_COLS && u>=(tile==STYLE_COLS ? W : tile*STYLE_TILE))
            edge[tile++]=x;
    }
    while (tile<=STYLE_COLS) edge[tile++]=W;
    for (int y=0; y<H; ++y) {
        int sy=layout_source(y,p.y,H,p.zoom);
        if ((unsigned)sy>=H) continue;
        unsigned bits=changed[sy/STYLE_TILE]&((1u<<STYLE_COLS)-1);
        while (bits) {
            int first=__builtin_ctz(bits), last=first+__builtin_ctz(~(bits>>first));
            bits&=~((1u<<last)-1);
            for (int x=edge[first]; x<edge[last]; ++x) {
                out[y*W+x]=rgb[sy*W+col[x]];
                mask[y*W+x]=alpha[sy*W+col[x]];
            }
        }
    }
}
