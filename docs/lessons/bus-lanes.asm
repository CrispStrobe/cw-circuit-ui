; Entered at F000:0100 following the reset jump. DS starts at zero.
cli
mov byte ptr [0500h],0a0h
mov byte ptr [0501h],0b1h
mov byte ptr [0502h],0c2h
mov byte ptr [0503h],0d3h
; Emit 386 operand-size prefixes explicitly for the included 8086 assembler.
db 66h,0b8h                  ; MOV EAX,78563412h
dw 3412h,7856h
db 66h                       ; MOV [0503h],EAX
mov [0503h],ax
db 66h                       ; XOR EAX,EAX
xor ax,ax
db 66h                       ; MOV EAX,[0503h]
mov ax,[0503h]
out 80h,al
hlt
