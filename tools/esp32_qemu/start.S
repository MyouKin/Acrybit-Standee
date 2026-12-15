    .section .text.start,"ax"
    .global _start
_start:
    la sp, stack_top
    call check_display
1:  wfi
    j 1b

    # Capture one complete WebSocket message. Exercise an unaligned payload.
    .section .packet,"aw"
    .byte 0
    .global packet, packet_end
packet:
    .incbin "frame.bin"
packet_end:
