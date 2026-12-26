import {pcScanCodes} from './pc-scan-codes.js';

/**
 * Turn the key events of a browser into the scan codes of a PC.
 *
 * `send(codes, repeated)` returns false for keys which the PC does not take.
 * `lockEvents` is for macOS, where Caps Lock sends one event for each press.
 */
export function createPCKeyboard(send, {lockEvents = false} = {}) {
  const held = new Set();
  const release = () => {
    for (const code of held) send(pcScanCodes(code, true), false);
    held.clear();
  };
  return {
    /** Whether the event was for the PC. */
    onKey(event) {
      const released = event.type === 'keyup';
      // Shift and Tab leaves the screen, so that the keyboard is no trap.
      if (event.code === 'Tab' && event.shiftKey) return false;
      if (event.metaKey) {
        // The browser keeps its shortcuts, and macOS then omits the release of the letters.
        release();
        return false;
      }
      const codes = pcScanCodes(event.code, released);
      if (!codes) return false;
      if (lockEvents && event.code === 'CapsLock') {
        if (send(pcScanCodes(event.code), false)) send(pcScanCodes(event.code, true), false);
        return true;
      }
      if (released) {
        if (!held.delete(event.code)) return false;
        send(codes, false);
      } else if (send(codes, held.has(event.code))) held.add(event.code);
      return true;
    },
    release
  };
}
