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
      // The key events of React 16, which some hosts use, have no `code` of their own.
      const code = event.code ?? event.nativeEvent?.code;
      // Shift and Tab leaves the screen, so that the keyboard is no trap.
      if (code === 'Tab' && event.shiftKey) return false;
      if (event.metaKey) {
        // The browser keeps its shortcuts, and macOS then omits the release of the letters.
        release();
        return false;
      }
      const codes = pcScanCodes(code, released);
      if (!codes) return false;
      if (lockEvents && code === 'CapsLock') {
        if (send(pcScanCodes(code), false)) send(pcScanCodes(code, true), false);
        return true;
      }
      if (released) {
        if (!held.delete(code)) return false;
        send(codes, false);
      } else if (send(codes, held.has(code))) held.add(code);
      return true;
    },
    release
  };
}
