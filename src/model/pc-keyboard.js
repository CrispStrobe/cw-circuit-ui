import {pcScanCodes} from './pc-scan-codes.js';

/**
 * Turn the key events of a browser into the scan codes of a PC.
 *
 * `send(codes, repeated)` returns false for keys which the PC does not take.
 * `lockEvents` is for macOS, where Caps Lock sends one event for each press.
 */
export function createPCKeyboard(send, {lockEvents = false} = {}) {
  const held = new Set();
  const sendBreak = code => {
    const bytes = pcScanCodes(code, true);
    if (bytes.length) send(bytes, false);
  };
  const release = () => {
    for (const code of held) sendBreak(code);
    held.clear();
  };
  return {
    /** Whether the event was for the PC. */
    onKey(event) {
      const released = event.type === 'keyup';
      // The key events of React 16, which some hosts use, have no `code` of their own.
      const code = event.code ?? event.nativeEvent?.code;
      // Shift and Tab leaves the screen, so that the keyboard is no trap.
      if (!released && code === 'Tab' && event.shiftKey) return false;
      if (event.metaKey) {
        // The browser keeps its shortcuts, and macOS then omits the release of the letters.
        release();
        return false;
      }
      if (!released && (event.defaultPrevented || event.isComposing || event.nativeEvent?.isComposing ||
        event.keyCode === 229 || (event.repeat && !held.has(code)))) return false;
      const codes = pcScanCodes(code, released);
      if (!codes) return false;
      if (lockEvents && code === 'CapsLock') {
        if (!send(pcScanCodes(code), false)) return false;
        send(pcScanCodes(code, true), false);
        return true;
      }
      if (released) {
        if (!held.delete(code)) return false;
        if (codes.length) send(codes, false);
      } else if (code !== 'Pause' || !held.has(code)) {
        // A stopped PC should leave shortcuts and focus navigation to
        // the host. A busy PC still owns repeats of an accepted press.
        const repeated = held.has(code);
        if (!send(codes, repeated)) return repeated;
        held.add(code);
      }
      return true;
    },
    release
  };
}
