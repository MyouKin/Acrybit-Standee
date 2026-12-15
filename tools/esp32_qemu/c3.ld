/* QEMU ESP32-C3 maps these addresses to aliases of the same SRAM.
 * Keep the first 16 KiB for instructions and the last 16 KiB for the stack. */
ENTRY(_start)
MEMORY
{
    code (rx)  : ORIGIN = 0x40380000, LENGTH = 16K
    data (rw)  : ORIGIN = 0x3fc84000, LENGTH = 352K
    stack (rw) : ORIGIN = 0x3fcdc000, LENGTH = 16K
}
SECTIONS
{
    .text : { *(.text.start) *(.text .text.*) } > code
    .data : { *(.rodata*) *(.data*) *(.sdata*) . = ALIGN(4); *(.packet) } > data
    .bss : { *(.bss*) *(.sbss*) } > data
    stack_top = ORIGIN(stack) + LENGTH(stack);
}
