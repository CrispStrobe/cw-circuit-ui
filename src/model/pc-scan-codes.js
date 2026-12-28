// Make codes of set 1, by the browser's name of the key's place.
const RANGES = [
  [0x01, 'Escape Digit1 Digit2 Digit3 Digit4 Digit5 Digit6 Digit7 Digit8 Digit9 Digit0 Minus Equal Backspace'],
  [0x0f, 'Tab KeyQ KeyW KeyE KeyR KeyT KeyY KeyU KeyI KeyO KeyP BracketLeft BracketRight Enter ControlLeft'],
  [0x1e, 'KeyA KeyS KeyD KeyF KeyG KeyH KeyJ KeyK KeyL Semicolon Quote Backquote ShiftLeft Backslash'],
  [0x2c, 'KeyZ KeyX KeyC KeyV KeyB KeyN KeyM Comma Period Slash ShiftRight NumpadMultiply AltLeft Space CapsLock'],
  [0x3b, 'F1 F2 F3 F4 F5 F6 F7 F8 F9 F10 NumLock ScrollLock Numpad7 Numpad8 Numpad9 NumpadSubtract'],
  [0x4b, 'Numpad4 Numpad5 Numpad6 NumpadAdd Numpad1 Numpad2 Numpad3 Numpad0 NumpadDecimal'],
  [0x56, 'IntlBackslash F11 F12']
];
const EXTENDED = {
  NumpadEnter: 0x1c, ControlRight: 0x1d, NumpadDivide: 0x35, AltRight: 0x38, Home: 0x47, ArrowUp: 0x48, PageUp: 0x49,
  ArrowLeft: 0x4b, ArrowRight: 0x4d, End: 0x4f, ArrowDown: 0x50, PageDown: 0x51, Insert: 0x52, Delete: 0x53
};
const CODES = new Map([
  ...RANGES.flatMap(([first, names]) => names.split(' ').map((name, i) => [name, [first + i]])),
  ...Object.entries(EXTENDED).map(([name, code]) => [name, [0xe0, code]])
]);

/** Scan codes for a key which goes down or up; null for a key the PC lacks. */
export function pcScanCodes(code, released = false) {
  if (code === 'PrintScreen') return released ? [0xe0, 0xb7, 0xe0, 0xaa] : [0xe0, 0x2a, 0xe0, 0x37];
  if (code === 'Pause') return released ? [] : [0xe1, 0x1d, 0x45, 0xe1, 0x9d, 0xc5];
  const make = CODES.get(code);
  if (!make) return null;
  return released ? [...make.slice(0, -1), make.at(-1) | 0x80] : [...make];
}
