/* Freestanding subset for acrybit_wire.c. No target libc is linked. */
#ifndef ACRYBIT_TEST_STRING_H
#define ACRYBIT_TEST_STRING_H

#include <stddef.h>

void *memset(void *dst, int value, size_t n);
int memcmp(const void *lhs, const void *rhs, size_t n);

#endif
