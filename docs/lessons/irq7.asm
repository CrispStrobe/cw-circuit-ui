; Wired 386DX boot sector, assembled at 0000:7C00.
; The BIOS supplies the stack. The first rising edge of IRQ7 starts the
; line. Every later edge needs the printer to finish an ACK# pulse.
    cli
    cld
    xor ax,ax
    mov ds,ax
    mov word ptr [003ch],offset service
    mov word ptr [003eh],ax
    mov al,7fh                  ; only IRQ7 on the primary PIC
    out 21h,al
    mov si,offset line
    xor bx,bx                   ; BL counts bytes strobed, BH is the verdict
    mov dx,37ah
    mov al,1ch                  ; release INIT#, enable the interrupt
    out dx,al
    mov cx,2048                 ; finite wait even if IRQ7 is disconnected
    sti
again:
    test bh,bh
    jnz report
    loop again
    cli
    test bh,bh                  ; an interrupt may have just arrived
    jnz report
    mov bh,0e0h
    test bl,bl
    jz report
    mov bh,0e1h
report:
    cli
    mov al,bh
    out 80h,al
    mov si,offset success
    cmp al,77h
    je display
    mov si,offset noirq
    cmp al,0e0h
    je display
    mov si,offset noack
    cmp al,0e1h
    je display
    mov si,offset busy
display:
    mov bx,7
letter:
    lodsb
    test al,al
    jz done
    mov ah,0eh
    int 10h
    jmp letter
done:
    cli
    hlt

service:
    push ax
    mov dx,379h
    in al,dx
    test al,80h                ; BUSY is inverted
    jz blocked
    lodsb
    test al,al
    jz complete
    dec dx
    out dx,al                  ; eight data wires
    inc dx
    inc dx
    mov al,1dh
    out dx,al                  ; STROBE# low
    mov al,1ch
    out dx,al                  ; STROBE# high
    inc bl
    jmp eoi
blocked:
    mov bh,0e2h
    jmp eoi
complete:
    mov bh,77h                 ; only after the final byte was acknowledged
eoi:
    mov al,20h
    out 20h,al
    pop ax
    iret

line:
    db 'IRQ7',13,10,0
success:
    db 'IRQ7 complete. Check the printed line.',0
noirq:
    db 'No IRQ7. Check LPT1 to PIC IR7.',0
noack:
    db 'No next IRQ7. Check STROBE# and ACK#.',0
busy:
    db 'Printer busy. Check online, paper and BUSY.',0
