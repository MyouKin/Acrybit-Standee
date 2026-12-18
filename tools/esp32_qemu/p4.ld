/* Internal HP SRAM on ESP32-P4 rev 3 and later. The ROM loads one RAM image. */
ENTRY(_start)
MEMORY
{
    app (rwx)  : ORIGIN = 0x4ff40000, LENGTH = 336K
    stack (rw) : ORIGIN = 0x4ff94000, LENGTH = 16K
}
PHDRS
{
    text PT_LOAD FLAGS(5);
    data PT_LOAD FLAGS(6);
}
SECTIONS
{
    .text : { *(.text.start) *(.text .text.*) *(.rodata*) } > app :text
    .data : { *(.data*) *(.sdata*) . = ALIGN(4); *(.packet) } > app :data
    .bss : { *(.bss*) *(.sbss*) } > app :data
    stack_top = ORIGIN(stack) + LENGTH(stack);
    ASSERT(_start == ORIGIN(app), "ESP image entry must point to _start")
}
