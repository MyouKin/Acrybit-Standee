#include "local_style.h"
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include "panel.h"
#ifdef ESP_PLATFORM
#include "esp_heap_caps.h"
#endif

enum { FILM = 1, PRISM, PIXEL, CRT, BLOOM, SILVER, SUNSET };
typedef struct { int r, g, b; } rgb;

static inline int clamp(int n) {
    return n < 0 ? 0 : n > 255 ? 255 : n;
}

static inline rgb unpack(uint16_t p) {
    int r = p >> 11, g = (p >> 5) & 63, b = p & 31;
    return (rgb){ (r << 3) | (r >> 2), (g << 2) | (g >> 4), (b << 3) | (b >> 2) };
}

static inline uint16_t pack(rgb c) {
    return ((clamp(c.r) >> 3) << 11) | ((clamp(c.g) >> 2) << 5) | (clamp(c.b) >> 3);
}

static inline int luma(rgb c) {
    return (54*c.r + 183*c.g + 19*c.b + 128) >> 8;
}

static inline int lerp(int x, int y, int t) {
    return (x*(256-t) + y*t + 128) >> 8;
}

static inline rgb mix(rgb a, rgb b, int t) {
    return (rgb){ lerp(a.r,b.r,t), lerp(a.g,b.g,t), lerp(a.b,b.b,t) };
}

static int smooth(int l, int low, int high) {
    int t = clamp((l-low)*255/(high-low));
    return (t*t*(765-2*t)+32768)>>16;
}

// Average premultiplied colours inside each block so the clear key never
// contributes to the palette. Partial blocks at the panel edges are valid.
static void pixelate(uint16_t *pixels, uint8_t *alpha, int amount, const style_cache *cache) {
    enum { BLOCK = 3 };
    for (int y = 0; y < H; y += BLOCK) {
        for (int x = 0; x < W; x += BLOCK) {
            if (cache && !(cache->changed[y/STYLE_TILE] & (1u<<(x/STYLE_TILE)))) continue;
            int w = x+BLOCK > W ? W-x : BLOCK, h = y+BLOCK > H ? H-y : BLOCK;
            int covered = 0, r = 0, g = 0, b = 0;
            for (int dy = 0; dy < h; ++dy) {
                for (int dx = 0; dx < w; ++dx) {
                    int i = (y+dy)*W+x+dx;
                    int a = alpha[i];
                    if (!a) continue;
                    rgb p = unpack(pixels[i]);
                    covered += a;
                    r += p.r*a;
                    g += p.g*a;
                    b += p.b*a;
                }
            }
            if (!covered) continue;
            rgb c = { r/covered, g/covered, b/covered };
            static const int offsets[4] = {51,153,204,102};
            int bias = offsets[((y/BLOCK&1)<<1) | (x/BLOCK&1)];
            rgb q = { (clamp(c.r*107/100-8)*9+bias)/255*255/9,
                      (clamp(c.g*95/100-12)*8+bias)/255*255/8,
                      (clamp(c.b*111/100+3)*10+bias)/255*255/10 };
            if (q.r < 18) q.r=18;
            if (q.g < 14) q.g=14;
            if (q.b < 41) q.b=41;
            int block_alpha = covered*2 >= 15*w*h ? 15 : 0;
            for (int dy = 0; dy < h; ++dy) {
                for (int dx = 0; dx < w; ++dx) {
                    int i = (y+dy)*W+x+dx;
                    int a = alpha[i];
                    alpha[i] = lerp(a, block_alpha, amount);
                    if (alpha[i]) pixels[i] = pack(a ? mix(unpack(pixels[i]), q, amount) : q);
                }
            }
        }
    }
}

// Quarter-size light buffer and a separable tent blur.
enum { GW = W / 4, GH = H / 4 };
_Static_assert(GW*GH == LIGHT_CELLS && (W+11)/12 == STYLE_COLS && H/12 == STYLE_ROWS, "P4 light grid");
static uint8_t *make_glow(const uint16_t *pixels, const uint8_t *alpha, style_cache *cache) {
    uint8_t *a = cache ? cache->work : NULL;
    if (!a) {
#ifdef ESP_PLATFORM
        a = heap_caps_malloc(2*GW*GH, MALLOC_CAP_SPIRAM);
#else
        a = malloc(2*GW*GH);
#endif
    }
    if (!a) return NULL;
    uint8_t *b = a + GW*GH;
    uint8_t *raw = cache ? cache->luma : a;
    for (int y = 0; y < GH; ++y) {
        for (int x = 0; x < GW; ++x) {
            if (cache && !(cache->changed[y/3] & (1u<<(x/3)))) continue;
            int s = 0;
            for (int j = 0; j < 4; ++j) {
                for (int i = (4*y+j)*W+4*x, end = i+4; i < end; ++i)
                    if (alpha[i]) s += clamp((luma(unpack(pixels[i]))-100)*2)*alpha[i];
            }
            raw[y*GW+x] = s/(16*15);
        }
    }
    if (cache) memcpy(a,raw,LIGHT_CELLS);
    for (int pass = 0; pass < 3; ++pass) {
        for (int i = 0; i < GW*GH; ++i) {
            int x = i % GW;
            int d = x < 2 || x >= GW-2 ? 0 : 2;
            b[i] = (a[i-d]+2*a[i]+a[i+d]+2) >> 2;
        }
        for (int i = 0; i < GW*GH; ++i) {
            int d = i < 2*GW || i >= GW*(GH-2) ? 0 : 2*GW;
            a[i] = (b[i-d]+2*b[i]+b[i+d]+2) >> 2;
        }
    }
    if (cache) {
        // A changed light sample affects the adjacent cells to its left and above.
        for (int y=0; y<GH; ++y) {
            for (int x=0; x<GW; ++x) {
                int i=y*GW+x;
                if (cache->blurred[i]==a[i]) continue;
                cache->blurred[i]=a[i];
                unsigned bits=1u<<(x/3);
                if (x && x%3==0) bits|=bits>>1;
                cache->changed[y/3]|=bits;
                if (y && y%3==0) cache->changed[y/3-1]|=bits;
            }
        }
    }
    return a;
}

static inline int glow_at(const uint8_t *a, int x, int y) {
    int i = (y >> 2)*GW + (x >> 2);
    int u = x < W-4, v = y < H-4 ? GW : 0;
    int fx = (x & 3)*64, fy = (y & 3)*64;
    return lerp(lerp(a[i], a[i+u], fx), lerp(a[i+v], a[i+u+v], fx), fy);
}

static void filter(uint16_t *pixels, uint8_t *alpha, unsigned look, unsigned strength, style_cache *cache) {
    if (!pixels || !alpha || !look || look > SUNSET || !strength) return;
    int amount = strength >= 100 ? 256 : (strength*256 + 50)/100;
    if (look == PIXEL) {
        pixelate(pixels, alpha, amount, cache);
        return;
    }
    if (look == SUNSET) return;
    uint8_t *glow = look == BLOOM || look == FILM || look == PRISM ? make_glow(pixels, alpha, cache) : NULL;
    for (int y = 0; y < H; ++y) {
        if (cache && !cache->changed[y/STYLE_TILE]) continue;
        uint16_t scan[W];
        if (look == CRT) {
            for (int x = 0; x < W; ++x) scan[x] = pixels[y*W+x];
        }
        for (int x = 0; x < W; ++x) {
            if (cache && !(cache->changed[y/STYLE_TILE] & (1u<<(x/STYLE_TILE)))) {
                x+=STYLE_TILE-1;
                continue;
            }
            int i = y*W+x;
            int light = glow ? glow_at(glow,x,y) : 0;
            if (!alpha[i]) {
                int halo = look == BLOOM ? 15 : look == FILM ? 7 : 6;
                int a = (light*amount*halo + 32768) >> 16;
                if (a) {
                    pixels[i] = pack(look == FILM ? (rgb){255,85,34} : (rgb){195,218,255});
                    alpha[i] = a;
                }
                continue;
            }
            rgb c = unpack(pixels[i]), q;
            int l = luma(c);
            switch (look) {
            case FILM: {
                rgb paper = mix((rgb){20,38,46}, (rgb){288,240,186}, smooth(l,5,268));
                q = mix(paper, c, 108);
                int edge = clamp(light-l*7/8);
                q = (rgb){ q.r*106/100+edge/2, q.g+edge/6, q.b*96/100+edge/16 };
                break;
            }
            case PRISM: {
                int edge = abs(l-light);
                q = (rgb){ c.r*82/100+6+edge/14, c.g*82/100+6+edge/11, c.b*82/100+22+edge/9 };
                break;
            }
            case CRT: {
                int xr = x+2 < W && alpha[i+2] ? x+2 : x;
                int xb = x>=2 && alpha[i-2] ? x-2 : x;
                rgb phosphor = mix((rgb){33,8,66}, (rgb){110,255,227}, l);
                rgb split = { unpack(scan[xr]).r, c.g, unpack(scan[xb]).b };
                int factor = y%3 == 0 ? 202 : 254;
                q = (rgb){ (phosphor.r*55+split.r*61)*factor/25600,
                           (phosphor.g*55+split.g*61)*factor/25600,
                           (phosphor.b*55+split.b*61)*factor/25600 };
                break;
            }
            case BLOOM: {
                int air = clamp(light-l);
                q = mix(c, (rgb){202,218,255}, 12+light*3/8);
                q = (rgb){ q.r+air/16, q.g+air/32, q.b+air/7 };
                break;
            }
            default: {
                int v = smooth(l,46,235);
                rgb mono = mix((rgb){4,7,21}, (rgb){240,245,255}, v);
                rgb gold = mix((rgb){130,61,5}, (rgb){306,212,107}, l);
                q = mix(mono, gold, smooth(c.r-c.b,15,61)*3/5);
                break;
            }
            }
            pixels[i] = pack(mix(c, q, amount));
        }
    }
    if (!cache) free(glow);
}

void local_style(uint16_t *pixels, uint8_t *alpha, unsigned look, unsigned strength) {
    filter(pixels,alpha,look,strength,NULL);
}

void style_refresh(uint16_t *pixels, uint8_t *alpha, unsigned look, unsigned strength,
                   style_cache *cache, uint16_t *wire, uint8_t *mask) {
    if (look==CRT) {
        for (int r=0; r<STYLE_ROWS; ++r) {
            unsigned bits=cache->changed[r];
            cache->changed[r]|=(bits<<1)|(bits>>1);
        }
    }
    filter(pixels,alpha,look,strength,cache);
    for (int r=0; r<STYLE_ROWS; ++r) {
        unsigned bits=cache->changed[r]&((1u<<STYLE_COLS)-1);
        while (bits) {
            int left=__builtin_ctz(bits);
            int right=left+__builtin_ctz(~(bits>>left));
            bits&=~((1u<<right)-1);
            left*=STYLE_TILE;
            right*=STYLE_TILE;
            if (right>W) right=W;
            for (int y=r*STYLE_TILE; y<(r+1)*STYLE_TILE; ++y) {
                int i=y*W+left;
                memcpy(mask+i,alpha+i,right-left);
                for (int end=y*W+right; i<end; ++i) wire[i]=__builtin_bswap16(pixels[i]);
            }
        }
    }
}

// Quantise only the lighting field. Colour still uses every RGB565 level.
// The table is invariant between frames while the 1D field moves over it.
static void make_table(style_light *s, int amount) {
    for (int j=0; j<32; ++j) {
        uint16_t *table = s->channel[j];
        int v = (j*256+15)/31;
        for (int i=0; i<64; ++i) {
            int n = (i*255+31)/63;
            rgb q = {n,n,n};
            switch (s->look) {
            case FILM: {
                int grain = (j-16)*3/4;
                q = (rgb){n+grain,n+grain,n+grain};
                break;
            }
            case PRISM: {
                // The high half of the table is the narrow white reflection.
                int k = j&15, shine = j>=16 ? 39 : 0;
                int light = 14+n/7;
                q = (rgb){n+light*(4+k)/19+shine,n+light*(28-k)/30+shine,
                          n+light+shine};
                break;
            }
            case PIXEL:
                q = (rgb){n+v/10,n+v/7,n+v/8};
                break;
            case CRT:
                q = (rgb){n+v*22/100,n+v/20,n+v*28/100};
                break;
            case BLOOM: {
                int a = (v-128)*(265-n)/1024;
                q = (rgb){n+a*4/5,n+a*7/8,n+a};
                break;
            }
            case SILVER:
                q = mix(q, (rgb){130+n*69/100,61+n*59/100,5+n*40/100}, v);
                break;
            case SUNSET:
                q = mix((rgb){n*52/100+3,n*61/100+5,n*82/100+14},
                        (rgb){n*122/100+51,n*88/100+14,n*58/100+4}, 33+v*223/256);
                break;
            }
            q = mix((rgb){n,n,n}, q, amount);
            table[32+i] = __builtin_bswap16(((clamp(q.g)*63+127)/255)<<5);
            if (!(i&1)) {
                int k=i/2;
                // Correct for 31 vs. 63 intervals, preserving identity at zero.
                int delta=(k*255+15)/31-n;
                table[k] = __builtin_bswap16(((clamp(q.r+delta)*31+127)/255)<<11);
                table[96+k] = __builtin_bswap16((clamp(q.b+delta)*31+127)/255);
            }
        }
    }
}

// A diagonal ramp approximates the WebGL portrait coordinates. Slide two
// samples per row, one per column. Trig and noise never run inside the pixel loop.
const style_light *style_prepare(unsigned look, unsigned strength, int upper, uint64_t time_us) {
    static style_light s;
    if (!look || look>SUNSET || !strength) return NULL;
    if (strength>100) strength=100;
    if (s.look!=look || s.strength!=strength) {
        s.look=look;
        s.strength=strength;
        make_table(&s, (strength*256+50)/100);
    }
    s.uniform_row=look==CRT || look==BLOOM;
    const float time = (time_us%3600000000ULL)*.000001f;
    const float wave = .5f+.5f*sinf(time*.83f);
    const float height = upper ? 932.f : 470.f;
    uint32_t seed = (uint32_t)(time_us*9/1000000)+9527u;
    for (int y=0; y<H; ++y) {
        int offset = 2*y;
        switch (look) {
        case FILM: offset = (y*607u+seed*3u)%1200u; break;
        case PIXEL: offset = 6*(y/3); break;
        case CRT: case BLOOM: offset = y; break;
        case SUNSET: offset = 2*(H-1-y); break;
        }
        s.row[y] = offset;
    }
    if (look==CRT || look==BLOOM) {
        for (int y=0; y<H; ++y) {
            float py=y/height;
            float v=wave;
            if (look==CRT) {
                v=.5f+.5f*sinf(py*6.f-time*1.5f);
                float square=v*v;
                v=square*square; v*=v; v*=v; v*=square;
            } else v=.68f*wave+.32f*(.5f+.5f*sinf(py*8.f-time*1.1f));
            s.phase[y]=(uint8_t)(v*31.f+.5f);
        }
        return &s;
    }
    for (int k=0; k<1536; ++k) {
        float diagonal=(k-2.f*(upper?9:5))/(2.f*height)+(upper?.055f:0.f);
        int idx;
        switch (look) {
        case FILM:
            seed^=seed<<13; seed^=seed>>17; seed^=seed<<5;
            idx=seed>>27;
            break;
        case PRISM: {
            float phase=diagonal*26.f-time*.7f;
            idx=(int)(8.f+7.49f*sinf(phase*.47f));
            if (sinf(phase)>.91f) idx+=16;
            break;
        }
        case PIXEL: {
            int cell=k/3;
            int d=abs(((cell-(int)(time_us/28500))&511)-150);
            idx=d>=23 ? 0 : (23-d)*31/23;
            break;
        }
        case SILVER: {
            float d=fabsf(diagonal-.14f-.56f*wave);
            idx=d>.21f ? 0 : (int)(31.f*expf(-28.f*d)+.5f);
            break;
        }
        default: {
            float py=(2.f*(H-1)-k)/(2.f*height) - (upper?.07f:0.f);
            int stripe=(int)(sinf(py*32.f+.8f*wave)*255.f);
            idx=smooth(stripe,-110,36)>>3;
            break;
        }
        }
        s.phase[k]=(uint8_t)idx;
    }
    return &s;
}
