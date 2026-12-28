import {createPCKeyboard} from './pc-keyboard.js';

/** Bind input to one screen and one PC, including a screen in a detached window. */
export function bindPCScreenInput(canvas, display) {
  const doc = canvas.ownerDocument;
  const host = doc.defaultView;
  const keyboard = createPCKeyboard((bytes, repeat) => display.sendKey(bytes, repeat),
    {lockEvents: /^Mac/.test(host.navigator?.platform)});
  let owner = null, point = null;
  const focused = () => !doc.hidden && doc.activeElement === canvas;
  const key = event => {
    if (!focused() || !keyboard.onKey(event)) return;
    event.preventDefault();
    event.stopPropagation();
  };
  const end = event => {
    if (event && owner !== event.pointerId) return;
    const id = owner;
    owner = point = null;
    if (id === null) return;
    display.moveMouse({buttons: 0});
    try {
      if (canvas.hasPointerCapture?.(id)) canvas.releasePointerCapture(id);
    } catch { /* The browser already ended this pointer. */ }
  };
  const release = () => {
    keyboard.release();
    end();
  };
  const down = event => {
    if (doc.hidden || owner !== null || !(event.buttons & 7)) return;
    canvas.focus();
    if (!focused() || !display.moveMouse({buttons: event.buttons & 7})) return;
    owner = event.pointerId;
    point = {id: owner, x: event.clientX, y: event.clientY};
    try { canvas.setPointerCapture?.(owner); } catch { /* Window listeners still see releases. */ }
  };
  const move = event => {
    if (!focused() || (owner !== null && event.pointerId !== owner)) return;
    const buttons = owner === null ? 0 : event.buttons & 7;
    if (owner !== null && !buttons) return end(event);
    const previous = point;
    point = {id: event.pointerId, x: event.clientX, y: event.clientY};
    const delta = (movement, axis) => {
      if (Number.isFinite(movement)) return Math.round(movement);
      const distance = previous?.id === point.id ? point[axis] - previous[axis] : 0;
      return Number.isFinite(distance) ? Math.round(distance) : 0;
    };
    const dx = delta(event.movementX, 'x'), dy = -delta(event.movementY, 'y');
    if (owner !== null || dx || dy) display.moveMouse({dx, dy, buttons});
  };
  const visibility = () => { if (doc.hidden) release(); };
  const listeners = [
    [canvas, 'keydown', key], [canvas, 'keyup', key], [canvas, 'blur', release],
    [canvas, 'pointerdown', down], [canvas, 'pointermove', move], [canvas, 'lostpointercapture', end],
    [host, 'pointerup', end], [host, 'pointercancel', end], [host, 'blur', release],
    [host, 'pagehide', release], [doc, 'visibilitychange', visibility]
  ];
  for (const [target, name, handler] of listeners) target.addEventListener(name, handler, {capture: true});
  return () => {
    for (const [target, name, handler] of listeners) target.removeEventListener(name, handler, {capture: true});
    release();
  };
}
