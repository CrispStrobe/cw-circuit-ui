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
    point = {id: owner, x: event.clientX, y: event.clientY, rx: 0, ry: 0};
    try { canvas.setPointerCapture?.(owner); } catch { /* Window listeners still see releases. */ }
  };
  // Some WebViews report zero movement even during a drag. Use client
  // coordinates on that axis, carrying fractional CSS pixels between packets.
  const delta = (movement, distance) => Number.isFinite(movement) && movement ? movement :
    Number.isFinite(distance) ? distance : 0;
  const move = event => {
    if (!focused() || (owner !== null && event.pointerId !== owner)) return;
    const buttons = owner === null ? 0 : event.buttons & 7;
    if (owner !== null && !buttons) return end(event);
    const previous = point?.id === event.pointerId ? point : null;
    const x = delta(event.movementX, event.clientX - previous?.x) + (previous?.rx ?? 0);
    const y = delta(event.movementY, event.clientY - previous?.y) + (previous?.ry ?? 0);
    const dx = Math.trunc(x), dy = Math.trunc(y);
    point = {id: event.pointerId, x: event.clientX, y: event.clientY, rx: x - dx, ry: y - dy};
    if (owner !== null || dx || dy) display.moveMouse({dx: dx || 0, dy: -dy || 0, buttons});
  };
  const outside = event => {
    // Capture can fail. The window also sees events destined for the canvas.
    if (owner !== null && event.target !== canvas) move(event);
  };
  const leave = () => { if (owner === null) point = null; };
  const visibility = () => { if (doc.hidden) release(); };
  const listeners = [
    [canvas, 'keydown', key], [canvas, 'keyup', key], [canvas, 'blur', release],
    [canvas, 'pointerdown', down], [canvas, 'pointermove', move], [canvas, 'lostpointercapture', end],
    [canvas, 'pointerleave', leave], [host, 'pointermove', outside],
    [host, 'pointerup', end], [host, 'pointercancel', end], [host, 'blur', release],
    [host, 'pagehide', release], [doc, 'visibilitychange', visibility]
  ];
  for (const [target, name, handler] of listeners) target.addEventListener(name, handler, {capture: true});
  return () => {
    for (const [target, name, handler] of listeners) target.removeEventListener(name, handler, {capture: true});
    release();
  };
}
