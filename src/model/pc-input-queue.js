import {pcScanCodes} from './pc-scan-codes.js';

// Inputs wait between wired PC slices. Only accepted presses may take
// extra room for their release when the normal queue is full.
const LIMIT = 64;

export function createPCInputQueue() {
  const keys = [], motions = [];
  const held = new Set();
  return {
    // Reserve the entire gesture before sending anything. Keep physical
    // modifier ownership separate and preserve packet boundaries at the KBC.
    tapKey(code) {
      if (held.size || typeof code !== 'string') return false;
      const chord = code === 'CtrlAltDelete' ? ['ControlLeft', 'AltLeft', 'Delete'] : [code];
      const packets = [...chord.map(key => pcScanCodes(key)),
        ...chord.reverse().map(key => pcScanCodes(key, true))];
      if (packets.includes(null)) return false;
      const nonempty = packets.filter(bytes => bytes.length);
      if (keys.length + nonempty.length > LIMIT) return false;
      keys.push(...nonempty);
      return true;
    },
    sendKey(codes, repeated = false) {
      if (!(Array.isArray(codes) || codes instanceof Uint8Array) || !codes.length || codes.length > 16) return false;
      const bytes = Array.from(codes);
      if (!bytes.every(byte => Number.isInteger(byte) && byte >= 0 && byte <= 255)) return false;
      // Pause (E1) contains its own break. Print Screen's E0 synthetic
      // Shift bytes surround the actual make (37) and break (B7).
      const extended = bytes[0] === 0xe0;
      const scan = extended && bytes.length === 4 && bytes[1] === 0xb7 ? bytes[1] : bytes.at(-1);
      const id = (extended ? 128 : 0) | (scan & 127);
      const release = bytes[0] !== 0xe1 && scan >= 128;
      if (keys.length >= (repeated ? 1 : LIMIT) && !(release && held.has(id))) return false;
      if (release) held.delete(id);
      else if (bytes[0] !== 0xe1) held.add(id);
      keys.push(bytes);
      return true;
    },
    moveMouse({dx = 0, dy = 0, buttons = 0}) {
      if (!Number.isSafeInteger(dx) || !Number.isSafeInteger(dy) ||
          !Number.isInteger(buttons) || buttons < 0 || buttons > 7) return false;
      const last = motions.at(-1);
      if (last?.buttons === buttons) {
        if (!Number.isSafeInteger(last.dx + dx) || !Number.isSafeInteger(last.dy + dy)) return false;
        last.dx += dx;
        last.dy += dy;
      } else {
        // At most three further packets can strictly decrease the mask.
        if (motions.length >= LIMIT && (buttons & last.buttons) !== buttons) return false;
        motions.push({dx, dy, buttons});
      }
      return true;
    },
    deliver(runner) {
      while (keys.length && runner.keyboardIn(keys[0], {waitForRoom: true})) keys.shift();
      // The PS/2 mouse samples the current buttons. Give each edge a slice.
      if (motions.length && runner.mouseIn(motions[0])) motions.shift();
    }
  };
}
