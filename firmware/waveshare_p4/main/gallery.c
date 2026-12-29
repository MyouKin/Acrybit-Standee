// The ROM inflater runs on the worker. Only the compositor edits an active
// bank, so the LCD can never see a partially changed expression.
#include "resident.h"
#include "panel.h"
#include "solved_pose.h"
#include <math.h>
#include <stdatomic.h>
#include <string.h>
#include "esp_heap_caps.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "freertos/semphr.h"
#include "miniz.h"

typedef struct { unsigned offset, packed, size; } entry;
typedef struct { int x,y,w,h; } art_rect;
#include "gallery_data.h"
#if GALLERY_RIG_VERSION != 2
#error "Rebuild gallery with tools/embedded_export/guests.py (unfiltered rig v2)"
#endif

enum { N = W*H, LOOKS = 7, TILES = N/64, TILE_BYTES = 196 };
typedef struct { uint16_t rgb[N]; uint8_t alpha[N]; } plate;
typedef struct { uint32_t offset; uint16_t rgb[64]; uint8_t alpha[64]; } patch;
_Static_assert(sizeof(patch)==TILE_BYTES, "gallery tile stride");
typedef struct {
    plate *base;
    const patch *tiles[FIRST_TURN];
    unsigned count[FIRST_TURN], pose;
} grade;
typedef struct {
    uint8_t *data;
    grade grades[LOOKS];
    unsigned view;
    atomic_uint ready;
} bank;

extern const uint8_t archive[] asm("_binary_gallery_start");
extern const uint8_t archive_end[] asm("_binary_gallery_end");
static bank slots[2];
static bank *active;
static TaskHandle_t worker;
static atomic_uint request;
static unsigned person, style, amount, current;
static int64_t reaction, last_motion;
static int8_t solved[MOTION_BYTES], live[MOTION_BYTES];
static plate *mixed;
static plate *placed;
static placement positions[CFG_SLOTS][2];
static unsigned placed_generation, placed_look, placed_pose;
static bool peace_active;
static int64_t raised_at;
static uint8_t *peace_data;
static plate *animated, *rig_wire;
static style_cache *filter_cache;
static uint32_t previous[STYLE_ROWS], touched[STYLE_ROWS];
static unsigned rig_strength, rig_key;
static TaskHandle_t animator;
static SemaphoreHandle_t rig_done;
static struct { unsigned look, strength; int64_t start; } job;
static void run_rig(void *unused);
static atomic_bool art_ready;
_Static_assert(GALLERY_COUNT<=CFG_SLOTS,"too many character positions");

void resident_place(unsigned index, bool upper, placement p) {
    if (index>=GALLERY_COUNT || !placement_valid(p)) return;
    placement *old=&positions[index][upper];
    if (old->x!=p.x || old->y!=p.y || old->zoom!=p.zoom) {
        *old=p;
        placed_generation=0;
    }
}
static unsigned mix_key, mix_pose;
static uint8_t dirty[TILES];

bool resident_fixed(unsigned index) { return index<GALLERY_COUNT && upper_only[index]; }
bool resident_has_peace(void) {
    if (!PEACE_BYTES || !upper_only[0] || strcmp(GALLERY_PRIMARY,"myoukin")) return false;
    unsigned size=sizeof(plate);
    for (int i=0; i<5; ++i) {
        art_rect r=rects[i];
        if (r.w<3 || r.h<3 || (r.w&1) || r.w>492 || r.h>492) return false;
        size+=3*r.w*r.h;
    }
    return size==PEACE_BYTES && peace_blob.size==size;
}
void resident_peace(bool enabled) {
    if (enabled && !peace_active) raised_at=esp_timer_get_time();
    peace_active=enabled && person==0 && resident_has_peace();
    reaction=0;
}
unsigned resident_count(void) { return GALLERY_COUNT; }
unsigned resident_slot(void) { return person; }
const char *resident_ids(void) { return GALLERY_IDS; }
const char *resident_primary(void) { return GALLERY_PRIMARY; }
unsigned resident_index(void) { return current; }
void resident_update(const int8_t *pose) {
    memcpy(solved, pose, MOTION_BYTES);
    last_motion = esp_timer_get_time();
}
const int8_t *resident_motion(void) { return live; }
bool resident_driven(void) { return last_motion && esp_timer_get_time()-last_motion<450000; }
void resident_tap(void) { reaction = esp_timer_get_time()+1550000; }

static bool inflate_grade(grade *g, uint8_t *data, const entry *e) {
    if ((uint64_t)e->offset+e->packed > (size_t)(archive_end-archive) || e->size<sizeof(plate)) return false;
    if (tinfl_decompress_mem_to_mem(data, e->size, archive+e->offset, e->packed,
                                  TINFL_FLAG_PARSE_ZLIB_HEADER) != e->size) return false;
    g->base=(plate *)data;
    g->pose=0;
    unsigned pos=sizeof(plate);
    for (int i=1; i<FIRST_TURN; ++i) {
        if (e->size-pos<4) return false;
        unsigned n;
        memcpy(&n,data+pos,4);
        pos+=4;
        if (n>TILES || n*TILE_BYTES>e->size-pos) return false;
        g->count[i]=n;
        g->tiles[i]=(const patch *)(data+pos);
        for (unsigned j=0; j<n; ++j) {
            unsigned start=g->tiles[i][j].offset;
            if (start>=N || start%8 || (start/W)%8) return false;
        }
        pos+=n*TILE_BYTES;
    }
    return pos==e->size;
}

// The worker only writes a bank after a queue request from the compositor.
// A generation mismatch discards a late result on a rapid character change.
static void prepare(void *unused) {
    for (;;) {
        ulTaskNotifyTake(pdTRUE, portMAX_DELAY);
        unsigned key=request;
        bank *b=&slots[key&1];
        if (!key || b->ready==key) continue;
        unsigned view=(key>>1)&7, pos=0;
        const entry *parts=views[view>>1][view&1];
        for (int i=0; i<LOOKS && request==key; ++i) {
            if (parts[i].size>GALLERY_BYTES-pos || !inflate_grade(&b->grades[i], b->data+pos, &parts[i])) break;
            pos+=parts[i].size;
            if (i==LOOKS-1) {
                b->view=view;
                b->ready=key;
            }
            vTaskDelay(1);
        }
        if (view==0 && request==key && peace_data && !art_ready) {
            const entry e=peace_blob;
            art_ready=(uint64_t)e.offset+e.packed<=(size_t)(archive_end-archive) &&
                tinfl_decompress_mem_to_mem(peace_data,e.size,archive+e.offset,e.packed,
                                            TINFL_FLAG_PARSE_ZLIB_HEADER)==e.size;
        }
    }
}

void resident_select(unsigned index, bool upper, unsigned look, unsigned strength) {
    if (!worker || index>=GALLERY_COUNT) return;
    if (person!=index) {
        last_motion=reaction=0;
        peace_active=false;
        person=index;
    }
    style=look<LOOKS && strength ? look : 0;
    rig_strength=strength;
    amount=(strength*32+50)/100;
    unsigned view=2*person+(upper && !upper_only[person]);
    unsigned key=request;
    if (key && ((key>>1)&7)==view) return;
    if (active && active->view==view) {
        // Cancel any in-flight load of a different view.
        request=active->ready;
        return;
    }
    unsigned next=active==&slots[0] ? 1 : 0;
    static unsigned serial;
    request=(++serial<<4)|(view<<1)|next;
    xTaskNotifyGive(worker);
}

void resident_set(bool upper, unsigned look, unsigned strength) {
    resident_select(person, upper, look, strength);
}

void resident_start(void) {
    for (int i=0; i<2; ++i) {
        slots[i].data=heap_caps_aligned_alloc(64,GALLERY_BYTES,MALLOC_CAP_SPIRAM);
        if (!slots[i].data) return;
    }
    mixed=heap_caps_aligned_alloc(64,sizeof(plate),MALLOC_CAP_SPIRAM);
    placed=heap_caps_aligned_alloc(64,sizeof(plate),MALLOC_CAP_SPIRAM);
    if (!mixed || !placed) return;
    if (resident_has_peace()) {
        animated=heap_caps_aligned_alloc(64,sizeof(plate),MALLOC_CAP_SPIRAM);
        rig_wire=heap_caps_aligned_alloc(64,sizeof(plate),MALLOC_CAP_SPIRAM);
        peace_data=heap_caps_aligned_alloc(64,PEACE_BYTES,MALLOC_CAP_SPIRAM);
        filter_cache=heap_caps_calloc(1,sizeof(style_cache),MALLOC_CAP_SPIRAM);
        rig_done=xSemaphoreCreateBinary();
        if (!animated || !peace_data || !filter_cache || !rig_wire || !rig_done) return;
        if (xTaskCreatePinnedToCore(run_rig,"gesture",6144,NULL,1,&animator,0)!=pdPASS) return;
    }
    if (xTaskCreatePinnedToCore(prepare,"gallery",24576,NULL,2,&worker,1)!=pdPASS) {
        worker=NULL;
        return;
    }
    resident_set(upper_only[0],0,0);
}

unsigned resident_ready(void) {
    unsigned key=request;
    return key && slots[key&1].ready==key ? FIRST_TURN : 0;
}
unsigned resident_capacity(void) { return worker ? FIRST_TURN : 0; }

static void toggle(grade *g, unsigned index) {
    for (unsigned i=0; i<g->count[index]; ++i) {
        const patch *p=&g->tiles[index][i];
        unsigned start=p->offset;
        dirty[start/(W*8)*(W/8)+(start%W)/8]=1;
        for (int row=0; row<8; ++row) {
            unsigned x=start+row*W;
            for (int j=0; j<8; ++j) {
                g->base->rgb[x+j]^=p->rgb[row*8+j];
                g->base->alpha[x+j]^=p->alpha[row*8+j];
            }
        }
    }
}

static plate *select_pose(grade *g, unsigned index) {
    if (g->pose != index) {
        toggle(g,g->pose);
        toggle(g,index);
        g->pose=index;
    }
    return g->base;
}

static void blend_tile(const plate *a, const plate *b, unsigned start) {
    for (int row=0; row<8; ++row) {
        for (unsigned i=start+row*W; i<start+row*W+8; ++i) {
            unsigned x=a->alpha[i], y=b->alpha[i];
            unsigned weight=x==y ? amount : (!x ? 32 : (!y ? 0 : amount*y*32/(amount*y+(32-amount)*x)));
            mixed->alpha[i]=(x*(32-amount)+y*amount+16)>>5;
            uint32_t u=__builtin_bswap16(a->rgb[i]), v=__builtin_bswap16(b->rgb[i]);
            u=(u|(u<<16))&0x07e0f81f;
            v=(v|(v<<16))&0x07e0f81f;
            uint32_t q=((u*(32-weight)+v*weight)>>5)&0x07e0f81f;
            mixed->rgb[i]=__builtin_bswap16((uint16_t)(q|(q>>16)));
        }
    }
}

static const plate *choose(unsigned i) {
    unsigned key=1+style*64+amount;
    grade *g=active->grades;
    if (!style || !amount || amount==32) {
        mix_key=0;
        return select_pose(&g[amount ? style : 0],i);
    }
    if (mix_key==key && mix_pose==i) return mixed;
    memset(dirty, mix_key==key ? 0 : 1, sizeof(dirty));
    plate *a=select_pose(&g[0],i);
    plate *b=select_pose(&g[style],i);
    for (int j=0; j<TILES; ++j) {
        if (dirty[j]) blend_tile(a,b,(j/(W/8)*W+j%(W/8))*8);
    }
    mix_key=key;
    mix_pose=i;
    return mixed;
}

// Coordinates are in the native 320x480 plate. The wrist inherits the
// sleeve rotation about the elbow before adding its own movement.
// Bilinear interpolation of premultiplied RGB565, followed by source-over.
// The four alpha samples include a transparent guard texel on each edge.
static inline void over(unsigned j, const uint16_t *colors, const uint8_t *mask,
                        unsigned i, unsigned w, unsigned u, unsigned v) {
    unsigned m0=mask[i], m1=mask[i+1], m2=mask[i+w], m3=mask[i+w+1];
    if (!(m0|m1|m2|m3)) return;
    unsigned a=m0*(16-u)*(16-v), b=m1*u*(16-v), c=m2*(16-u)*v, d=m3*u*v;
    unsigned fg=a+b+c+d;
    if (fg<128) return;
    unsigned bg=((3840-fg)*animated->alpha[j]+7)/15;
    unsigned total=fg+bg;
    unsigned p=colors[i], q=colors[i+1], r=colors[i+w], s=colors[i+w+1], t=animated->rgb[j];
    unsigned red=(a*(p>>11)+b*(q>>11)+c*(r>>11)+d*(s>>11)+bg*(t>>11)+total/2)/total;
    unsigned green=(a*((p>>5)&63)+b*((q>>5)&63)+c*((r>>5)&63)+d*((s>>5)&63)+bg*((t>>5)&63)+total/2)/total;
    unsigned blue=(a*(p&31)+b*(q&31)+c*(r&31)+d*(s&31)+bg*(t&31)+total/2)/total;
    animated->rgb[j]=(red<<11)|(green<<5)|blue;
    animated->alpha[j]=(total+128)>>8;
}

static void draw_part(art_rect r, unsigned offset, float px, float py, float dx, float dy,
                      float angle, float stretch) {
    const uint16_t *colors=(const uint16_t*)(peace_data+offset);
    const uint8_t *mask=peace_data+offset+2*r.w*r.h;
    int cs=lroundf(cosf(angle)*4096), sn=lroundf(sinf(angle)*4096);
    int cy=lroundf(cs/stretch);
    int left=(int)fmaxf(0,r.x+dx-17), right=(int)fminf(W,r.x+r.w+dx+17);
    int top=(int)fmaxf(0,r.y+dy-10), bottom=(int)fminf(H,r.y+r.h+dy+10);
    if (left>=right || top>=bottom) return;
    for (int y=top;y<bottom;++y) {
        int u=lroundf((px-r.x)*4096+(left-px-dx)*cs+(y-py-dy)*sn)+128;
        int v=lroundf((py-r.y)*4096-(left-px-dx)*sn+(y-py-dy)*cy)+128;
        unsigned changed=0;
        for (int x=left;x<right;++x,u+=cs,v-=sn) {
            int sx=u>>12,sy=v>>12;
            if ((unsigned)sx>=(unsigned)(r.w-1) || (unsigned)sy>=(unsigned)(r.h-1)) continue;
            unsigned i=sy*r.w+sx;
            if (!(mask[i]|mask[i+1]|mask[i+r.w]|mask[i+r.w+1])) continue;
            over(y*W+x,colors,mask,i,r.w,(u>>8)&15,(v>>8)&15);
            changed|=1u<<(x/STYLE_TILE);
        }
        touched[y/STYLE_TILE]|=changed;
    }
}

static void animate_peace(const plate *base,int64_t now) {
    float t=((now-job.start)%1800000000)*.000001f;
    float drop=fmaxf(0,1-t/.5f);
    drop=drop*drop*(3-2*drop);
    float sleeve=.025f*sinf(t*2.75f)-.07f*drop;
    float wrist=.062f*sinf(t*2.75f-.4f)+.021f*sinf(t*5.5f)-.027f*drop;
    float lift=128*drop+1.5f*sinf(t*1.75f);
    float smile=.5f+.5f*sinf(t*2.05f);
    float dx=(cosf(sleeve)-1)*20+sinf(sleeve)*96;
    float dy=lift+sinf(sleeve)*20-(cosf(sleeve)-1)*96;
    memset(touched,0,sizeof(touched));
    memcpy(animated,base,sizeof(plate));
    unsigned offset=sizeof(plate);
    for (int i=0;i<5;++i) {
        art_rect r=rects[i];
        if (i==0) draw_part(r,offset,35,490,0,lift,sleeve,1);
        else if (i==1) draw_part(r,offset,55,394,dx,dy,sleeve+wrist,1);
        else if (i<4) draw_part(r,offset,r.x+r.w/2,r.y+r.h/2,0,-1.3f*smile,0,1+.06f*smile);
        else draw_part(r,offset,172,262,0,-smile,0,1+.24f*smile);
        offset+=r.w*r.h*3;
    }
    // Filter once in portrait coordinates, including exposed pixels from the last pose.
    unsigned key=1+job.look*128+job.strength;
    for (int r=0; r<STYLE_ROWS; ++r) {
        filter_cache->changed[r]=rig_key==key ? previous[r]|touched[r] : (1u<<STYLE_COLS)-1;
        previous[r]=touched[r];
    }
    style_refresh(animated->rgb,animated->alpha,job.look,job.strength,filter_cache,rig_wire->rgb,rig_wire->alpha);
    rig_key=key;
}

static void run_rig(void *unused) {
    for (;;) {
        ulTaskNotifyTake(pdTRUE,portMAX_DELAY);
        animate_peace((const plate*)peace_data,esp_timer_get_time());
        xSemaphoreGive(rig_done);
    }
}

// The worker owns rig_wire until it signals completion. The compositor
// only reads placed, so LCD refresh and motion can continue independently.
static const plate *peace_frame(placement pos,int64_t now) {
    static bool pending;
    unsigned key=1+style*128+rig_strength;
    bool reset=placed_generation!=active->ready || placed_pose!=FIRST_TURN ||
               placed_look!=key || job.start!=raised_at;
    if (!pos.zoom) pos=(placement){0,0,100};
    if (!pending || job.start!=raised_at || job.look!=style || job.strength!=rig_strength) {
        if (pending) xSemaphoreTake(rig_done,portMAX_DELAY);
        job.start=raised_at;
        job.look=style;
        job.strength=rig_strength;
        xTaskNotifyGive(animator);
        pending=true;
        reset=true;
    }
    if (xSemaphoreTake(rig_done,reset ? portMAX_DELAY : 0)) {
        if (reset) layout_apply(pos,placed->rgb,placed->alpha,rig_wire->rgb,rig_wire->alpha);
        else layout_refresh(pos,placed->rgb,placed->alpha,rig_wire->rgb,rig_wire->alpha,filter_cache->changed);
        placed_generation=active->ready;
        placed_look=key;
        placed_pose=FIRST_TURN;
        xTaskNotifyGive(animator);
    }
    if (live[BREATH]<70) live[BREATH]+=20;
    live[ROLL]=live[ROLL]/2+(int)(17*sinf(((now-raised_at)%1800000000)*.0000016f));
    return placed;
}

bool resident_frame(const uint16_t **pixels, const uint8_t **alpha, bool speaking) {
    unsigned key=request;
    if (key && slots[key&1].ready==key && active!=&slots[key&1]) {
        active=&slots[key&1];
        mix_key=0;
    }
    if (!active) return false;
    int64_t now=esp_timer_get_time();
    uint32_t ms=now/1000;
    bool driven=resident_driven();
    unsigned i=idle_pose(ms, driven ? solved : NULL, speaking, reaction-now, live);
    if (peace_active && art_ready && active->view==0) i=FIRST_TURN;
    unsigned slot=active->view>>1;
    placement pos=positions[slot][upper_only[slot] || (active->view&1)];
    const plate *p=i==FIRST_TURN ? peace_frame(pos,now) : choose(i);
    if (i!=FIRST_TURN && pos.zoom && (pos.x || pos.y || pos.zoom!=100)) {
        unsigned grade_key=style*64+amount;
        if (placed_generation!=active->ready || placed_look!=grade_key || placed_pose!=i) {
            layout_apply(pos,placed->rgb,placed->alpha,p->rgb,p->alpha);
            placed_generation=active->ready;
            placed_look=grade_key;
            placed_pose=i;
        }
        p=placed;
    }
    current=i;
    *pixels=p->rgb;
    *alpha=p->alpha;
    return true;
}
