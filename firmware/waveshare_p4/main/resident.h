#pragma once
#include <stdbool.h>
#include <stdint.h>
void resident_start(void);
void resident_set(bool upper, unsigned look, unsigned strength);
void resident_tap(void);
unsigned resident_ready(void);
unsigned resident_capacity(void);
bool resident_frame(const uint16_t **pixels, const uint8_t **alpha, bool speaking);
void resident_update(const int8_t *pose);
const int8_t *resident_motion(void);
unsigned resident_index(void);

#ifdef ACRYBIT_GALLERY
#include "placement.h"
void resident_place(unsigned index, bool upper, placement p);
bool resident_has_peace(void);
void resident_peace(bool enabled);
const char *resident_ids(void);
const char *resident_primary(void);
unsigned resident_count(void);
unsigned resident_slot(void);
bool resident_fixed(unsigned index);
bool resident_driven(void);
void resident_select(unsigned index, bool upper, unsigned look, unsigned strength);
#endif
