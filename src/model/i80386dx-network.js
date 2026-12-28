import {assembleRaw} from 'cw-board/i8086-asm.js';
import {Lan} from 'cw-board/net/lan.js';
import {macText} from 'cw-board/net/ipv4-node.js';
import {createBootDiskette} from './i80386dx-printer.js';

const GUEST = [0x02, 0x00, 0x00, 0x8b, 0x86, 0x01];
const PEER = [0x02, 0x00, 0x00, 0x8b, 0x86, 0x02];
const TYPE = [0x88, 0xb5]; // IEEE local experimental EtherType.
const TRACE_LENGTH = 16;
const REQUEST = 1, REPLY = 2, PROBE = 3;
const hex = bytes => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join(' ');

function demoFrame(destination, source, marker) {
  const frame = new Uint8Array(60);
  frame.set([...destination, ...source, ...TYPE, marker, 0x33, 0x38, 0x36]);
  return frame;
}

/** One NE2000 and one in-process peer on their own wire. Capture only the header and 16 payload bytes. */
export function connectWired386DXNetwork(card, publish, connected = true) {
  const lan = new Lan({name: '386DX bench'});
  const packets = [];
  let total = 0;
  let last;
  let closed = false;
  const peer = lan.attach({deliver(frame) {
    if (frame[14] !== REQUEST || !PEER.every((byte, i) => byte === frame[i]) ||
        !TYPE.every((byte, i) => byte === frame[12 + i])) return;
    const reply = frame.slice();
    reply.set(frame.subarray(6, 12));
    reply.set(PEER, 6);
    reply[14] = REPLY;
    lan.send(reply, peer);
  }});
  if (connected) lan.attach(card);
  // A headless PC still has its peer, without formatting a packet trace.
  if (publish) lan.tap((frame, from) => {
    if (packets.length === TRACE_LENGTH) packets.shift();
    total++;
    packets.push({direction: from === card ? 'tx' : 'rx', length: frame.length,
      source: macText(frame.subarray(6, 12)), destination: macText(frame),
      type: hex(frame.subarray(12, 14)).replace(' ', ''), payload: hex(frame.subarray(14, 30))});
  });
  function update(active, snapshot) {
    if (!publish) return;
    const {running, sent, received, ignored, dropped, waiting, mac, irq} = snapshot ?? card.inspect();
    if (last && last.running === running && last.sent === sent && last.received === received &&
        last.ignored === ignored && last.dropped === dropped && last.waiting === waiting &&
        last.irq === irq && last.active === active && last.connected === connected &&
        last.total === total && mac.every((byte, i) => byte === last.mac[i])) return;
    last = {running, sent, received, ignored, dropped, waiting, mac: mac.slice(), irq, active, connected, total};
    publish({...last, mac: macText(mac), packets: [...packets]});
  }
  return {
    update,
    setConnected(value) {
      if (closed || typeof value !== 'boolean') return false;
      if (connected === value) return true;
      connected = value;
      if (connected) lan.attach(card);
      else lan.detach(card);
      update(true);
      return true;
    },
    sendTestFrame() {
      const {mac, running, waiting} = card.inspect();
      if (closed || !connected || !running || waiting) return false;
      lan.send(demoFrame(mac, PEER, PROBE), peer);
      update(true);
      return true;
    },
    close() {
      if (closed) return;
      closed = true;
      lan.detach(card);
      update(false);
    }
  };
}

// Boot directly from the diskette and use the NE2000's ISA I/O ports. The guest
// copies a frame to page 40h by remote DMA, transmits it, then checks the
// receive ring at page 47h. POST 6Eh means a reply, E2h means the check failed.
export function createNetworkDiskette() {
  const frame = demoFrame(PEER, GUEST, REQUEST);
  return createBootDiskette(assembleRaw(`
    cli
    cld
    xor ax,ax
    mov ds,ax
    mov es,ax
    mov dx,31fh
    in al,dx
    out dx,al
    mov si,offset setup
    call registers
    mov dx,310h
    push si
    mov si,offset frame
    mov cx,${frame.length}
  transmit_data:
    lodsb
    out dx,al
    loop transmit_data
    pop si
    call registers
    mov dx,307h
    mov cx,4096
  wait_reply:
    in al,dx
    and al,3
    cmp al,3
    je read_reply
    loop wait_reply
    jmp failed
  read_reply:
    call registers
    mov dx,310h
    mov di,600h
    mov cx,19
  receive_data:
    in al,dx
    stosb
    loop receive_data
    cmp byte ptr [600h],1
    jne failed
    cmp word ptr [610h],0b588h
    jne failed
    cmp byte ptr [612h],${REPLY}
    jne failed
    mov al,6eh
    mov si,offset passed_text
    jmp finish
  failed:
    mov al,0e2h
    mov si,offset failed_text
  finish:
    out 80h,al
    mov bx,7
  print:
    lodsb
    test al,al
    jz halt
    mov ah,0eh
    int 10h
    jmp print
  halt:
    cli
    hlt
  registers:
    mov dx,300h
    lodsb
    cmp al,0ffh
    je register_end
    add dl,al
    lodsb
    out dx,al
    jmp registers
  register_end:
    ret
  setup:
    db 0,21h, 0eh,48h, 0ch,0, 0dh,0, 1,46h, 2,80h, 3,46h, 7,0ffh, 0fh,0
    db 0,61h, 7,47h, 0,22h
    db 7,40h, 8,0, 9,40h, 0ah,${frame.length}, 0bh,0, 0,12h, 0ffh
    db 4,40h, 5,${frame.length}, 6,0, 0,26h, 0ffh
    db 7,40h, 8,0, 9,47h, 0ah,19, 0bh,0, 0,0ah, 0ffh
  frame:
    db ${Array.from(frame).join(',')}
  passed_text:
    db 'NE2000: received local reply',13,10,0
  failed_text:
    db 'NE2000: no matching reply',13,10,0
  `, 0x7c00));
}
