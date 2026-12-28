; Entered at F000:0100 following the reset jump. DS starts at zero.
cli
mov al,0c0h
out 0d6h,al                  ; AT channel 4 in cascade mode
mov al,00h
out 0d4h,al                  ; Unmask AT channel 4
mov al,00h
out 81h,al                   ; Channel 2 page 0
out 0ch,al                   ; Clear the first/last flip-flop
mov al,10h
out 04h,al                   ; DMA destination 0510h, low byte
mov al,05h
out 04h,al                   ; DMA destination, high byte
mov al,00h
out 05h,al                   ; Count 0 means one transfer
out 05h,al
mov al,46h
out 0bh,al                   ; Single mode, channel 2, write to memory
mov al,02h
out 0ah,al                   ; Unmask channel 2

mov word ptr [0503h],1234h
mov ax,5678h
xchg ax,[0503h]               ; Memory XCHG implicitly asserts LOCK#
out 80h,al                   ; The old low byte is 34h
hlt
