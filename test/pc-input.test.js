import {test} from 'node:test';
import assert from 'node:assert/strict';
import {pcScanCodes} from '../src/model/pc-scan-codes.js';
import {createPCKeyboard} from '../src/model/pc-keyboard.js';

import {createPCInputQueue} from '../src/model/pc-input-queue.js';
import {bindPCScreenOutput} from '../src/model/pc-screen-output.js';
import {createWired386DXSession} from '../src/model/i80386dx-session.js';
import {WIRED_386DX_CGA} from '../src/model/i80386dx-wired-lesson.js';
import {bindPCScreenInput} from '../src/model/pc-screen-input.js';

function keyboard() {
  const keys = [];
  const input = createPCKeyboard(bytes => { keys.push(bytes); return true; });
  const key = (code, options = {}) => input.onKey({code, type: 'keydown', ...options});
  return {keys, key, release: input.release};
}

test('Print Screen sends both synthetic shift sequences', () => {
  const {key, release, keys} = keyboard();
  key('PrintScreen');
  release();
  assert.deepEqual(keys, [[224, 42, 224, 55], [224, 183, 224, 170]]);
});

test('Pause sends one self-contained sequence without a release or repeat', () => {
  const {key, release, keys} = keyboard();
  key('Pause');
  key('Pause', {repeat: true});
  release();
  assert.deepEqual(keys, [[225, 29, 69, 225, 157, 197]]);
  assert.deepEqual(pcScanCodes('Pause', true), []);
});

test('Tab pressed before Shift still gets a release', () => {
  const {key, keys} = keyboard();
  key('Tab');
  key('Tab', {type: 'keyup', shiftKey: true});
  assert.deepEqual(keys, [[15], [143]]);
});

test('repeats after focus loss cannot restart a held key', () => {
  const {key, release, keys} = keyboard();
  key('KeyA');
  release();
  key('KeyA', {repeat: true});
  assert.deepEqual(keys, [[30], [158]]);
});

test('composition and already handled presses stay outside the PC', () => {
  const {key, keys} = keyboard();
  key('KeyA', {isComposing: true});
  key('KeyB', {nativeEvent: {isComposing: true}});
  key('KeyC', {defaultPrevented: true});
  key('KeyD', {keyCode: 229});
  assert.deepEqual(keys, []);
});

test('a composition or handled keyup cannot strand a modifier', () => {
  const {key, keys} = keyboard();
  key('ControlRight');
  key('ControlRight', {type: 'keyup', isComposing: true, defaultPrevented: true});
  assert.deepEqual(keys, [[224, 29], [224, 157]]);
});

function drain(input, count = 1) {
  const keys = [], motions = [];
  const runner = {
    keyboardIn(bytes, options) {
      assert.equal(options.waitForRoom, true);
      keys.push(bytes);
      return true;
    },
    mouseIn(motion) { motions.push(motion); return true; }
  };
  for (let i = 0; i < count; i++) input.deliver(runner);
  return {keys, motions};
}

test('mouse releases preserve each edge at the queue limit', () => {
  const input = createPCInputQueue();
  const expected = Array.from({length: 64}, (_, i) => i % 2 ? 7 : 0);
  for (const buttons of expected) assert.ok(input.moveMouse({buttons}));
  for (const buttons of [3, 1, 0]) assert.ok(input.moveMouse({buttons}));
  assert.equal(input.moveMouse({buttons: 1}), false);
  assert.deepEqual(drain(input, 70).motions.map(m => m.buttons), [...expected, 3, 1, 0]);
});

test('motion rejected by the device stays queued without delaying keyboard input', () => {
  const input = createPCInputQueue();
  input.moveMouse({buttons: 1, dx: 4});
  input.moveMouse({buttons: 1, dy: -2});
  input.deliver({mouseIn: () => false});
  input.sendKey([30]);
  assert.deepEqual(drain(input), {motions: [{buttons: 1, dx: 4, dy: -2}], keys: [[30]]});
});

test('invalid input cannot poison the next bus slice', () => {
  const input = createPCInputQueue();
  for (const packet of [{dx: NaN}, {dy: Infinity}, {buttons: 8}, {dx: 0.1}]) {
    assert.equal(input.moveMouse(packet), false);
  }
  for (const bytes of [[], [NaN], [256], [-1], [1.5], Array(17).fill(1)]) {
    assert.equal(input.sendKey(bytes), false);
  }
  assert.deepEqual(drain(input), {keys: [], motions: []});
});

test('a busy keyboard retains an immutable copy and admits only owed breaks past capacity', () => {
  const input = createPCInputQueue();
  const make = pcScanCodes('PrintScreen');
  assert.ok(input.sendKey(make));
  make.fill(0);
  assert.ok(input.sendKey(pcScanCodes('ControlRight')));
  for (let i = 2; i < 64; i++) assert.ok(input.sendKey([30]));
  input.deliver({keyboardIn: () => false});
  assert.equal(input.sendKey(pcScanCodes('Pause')), false);
  assert.equal(input.sendKey(pcScanCodes('ControlLeft', true)), false);
  assert.ok(input.sendKey(pcScanCodes('ControlRight', true)));
  assert.ok(input.sendKey(pcScanCodes('PrintScreen', true)));
  assert.equal(input.sendKey(pcScanCodes('PrintScreen', true)), false);
  const {keys} = drain(input);
  assert.deepEqual(keys[0], pcScanCodes('PrintScreen'));
  assert.equal(keys.length, 66);
  assert.deepEqual(keys.slice(-2), [[224, 157], [224, 183, 224, 170]]);
});

function screen(t) {
  const host = Object.assign(new EventTarget(), {navigator: {platform: 'Linux'}});
  const doc = Object.assign(new EventTarget(), {defaultView: host, hidden: false});
  const canvas = Object.assign(new EventTarget(), {
    ownerDocument: doc, focus() { doc.activeElement = canvas; },
    setPointerCapture() { throw new Error('capture unavailable'); }
  });
  const input = createPCInputQueue();
  const detach = bindPCScreenInput(canvas, input);
  t.after(detach);
  const fire = (target, type, fields) => target.dispatchEvent(Object.assign(new Event(type, {cancelable: true}), fields));
  const press = () => fire(canvas, 'pointerdown', {pointerId: 7, buttons: 1, clientX: 20, clientY: 30});
  return {host, doc, canvas, detach, fire, press, input};
}

for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  test(name + ' ends only the owning pointer even without capture', t => {
    const {host, canvas, fire, press, input} = screen(t);
    press();
    fire(host, 'pointerup', {pointerId: 9});
    fire(canvas, 'pointermove', {pointerId: 9, buttons: 2, movementX: 80});
    fire(canvas, 'pointermove', {pointerId: 7, buttons: 1, clientX: 27, clientY: 32});
    fire(name === 'lostpointercapture' ? canvas : host, name, {pointerId: 7});
    fire(host, 'pointerup', {pointerId: 7});
    assert.deepEqual(drain(input, 4).motions, [{buttons: 1, dx: 7, dy: -2}, {buttons: 0, dx: 0, dy: 0}]);
  });
}

for (const name of ['blur', 'pagehide', 'visibilitychange', 'detach']) {
  test(name + ' releases the active keyboard and mouse exactly once', t => {
    const {host, doc, canvas, fire, press, input, detach} = screen(t);
    press();
    assert.equal(fire(canvas, 'keydown', {code: 'ControlRight'}), false);
    if (name === 'visibilitychange') {
      doc.hidden = true;
      fire(doc, name);
      press();
      fire(canvas, 'keydown', {code: 'KeyC'});
    } else if (name === 'detach') detach();
    else fire(host, name);
    detach();
    doc.hidden = false;
    press();
    fire(canvas, 'keydown', {code: 'KeyD'});
    const {keys, motions} = drain(input, 5);
    assert.deepEqual(keys, [[224, 29], [224, 157]]);
    assert.deepEqual(motions.map(m => m.buttons), [1, 0]);
  });
}

test('wired AT controller clocks the exact Print Screen and Pause bytes through port 60h', async t => {
  const {Wired386DXKeyboardPort, KEYBOARD_BYTE_PHASES} = await import('cw-board/experimental/i80386dx-keyboard-port.js');
  const port = new Wired386DXKeyboardPort({mouse: true});
  port.reset();
  const {canvas, fire, input} = screen(t);
  canvas.focus();
  for (const code of ['PrintScreen', 'Pause']) {
    fire(canvas, 'keydown', {code});
    fire(canvas, 'keyup', {code});
  }
  const bytes = [];
  for (let i = 0; i < 20; i++) {
    const phase = i * KEYBOARD_BYTE_PHASES;
    port.sync(phase);
    input.deliver({keyboardIn: codes => port.empty && port.type(codes, phase)});
    if (port.peek(4) & 1) {
      bytes.push(port.peek(0));
      port.read(0);
    }
  }
  assert.deepEqual(bytes, [224, 42, 224, 55, 224, 183, 224, 170, 225, 29, 69, 225, 157, 197]);
  assert.ok(port.empty);
});

test('the wired mouse reports a down packet and a separate release after lost capture', async t => {
  const {Wired386DXKeyboardPort, KEYBOARD_BYTE_PHASES} = await import('cw-board/experimental/i80386dx-keyboard-port.js');
  const port = new Wired386DXKeyboardPort({mouse: true});
  port.reset();
  port.write(4, 0xd4);
  port.write(0, 0xf4);
  let phase = 0;
  function receive() {
    port.sync(phase += KEYBOARD_BYTE_PHASES);
    assert.equal(port.peek(4) & 33, 33);
    const byte = port.peek(0);
    port.read(0);
    return byte;
  }
  assert.equal(receive(), 0xfa);
  const {canvas, host, fire, press, input} = screen(t);
  press();
  fire(canvas, 'pointermove', {pointerId: 7, buttons: 1, movementX: 5, movementY: 2});
  for (let i = 0; i < 4; i++) {
    fire(host, 'pointermove', {pointerId: 7, buttons: 1, movementX: 0.25, movementY: 0.25});
  }
  fire(canvas, 'lostpointercapture', {pointerId: 7});
  const runner = {mouseIn({dx, dy, buttons}) {
    port.moveMouse(dx, dy, buttons, phase);
    return true;
  }};
  input.deliver(runner);
  assert.deepEqual([receive(), receive(), receive()], [0x29, 6, 253]);
  input.deliver(runner);
  assert.deepEqual([receive(), receive(), receive()], [8, 0, 0]);
});

test('screen capture is relinquished on blur and hover cannot invent a press', t => {
  const {canvas, fire, press, input} = screen(t);
  let capture = null;
  canvas.setPointerCapture = id => { capture = id; };
  canvas.hasPointerCapture = id => id === capture;
  canvas.releasePointerCapture = id => {
    capture = null;
    fire(canvas, 'lostpointercapture', {pointerId: id});
  };
  press();
  assert.equal(capture, 7);
  fire(canvas, 'blur');
  assert.equal(capture, null);
  fire(canvas, 'pointermove', {pointerId: 7, buttons: 1, movementX: 4, movementY: 0});
  assert.deepEqual(drain(input, 3).motions.map(m => m.buttons), [1, 0]);
});

test('a raw key repeat cannot delay a new key after a stalled device resumes', () => {
  const input = createPCInputQueue();
  assert.ok(input.sendKey([30]));
  assert.equal(input.sendKey([30], true), false);
  assert.ok(input.sendKey([48]));
  assert.deepEqual(drain(input).keys, [[30], [48]]);
});

function outputScreen(hidden = false) {
  const host = new EventTarget();
  host.ImageData = class {
    constructor(data, width, height) {
      assert.ok(data instanceof Uint8ClampedArray);
      assert.equal(data.length, width * height * 4);
      Object.assign(this, {data, width, height});
    }
  };
  const doc = Object.assign(new EventTarget(), {defaultView: host, hidden});
  const frames = [];
  const context = {
    clearRect() { frames.push(null); },
    putImageData(image) { frames.push(image); }
  };
  const canvas = Object.assign(new EventTarget(), {ownerDocument: doc, getContext: () => context});
  const session = createWired386DXSession(WIRED_386DX_CGA, null, null);
  const fire = (target, type) => target.dispatchEvent(new Event(type));
  const visible = value => {
    doc.hidden = !value;
    fire(doc, 'visibilitychange');
  };
  const paint = (value, width = 1) => {
    const rgba = new Uint8Array(new ArrayBuffer(width * 4 + 8), 4, width * 4).fill(value);
    session.publishPicture({rgba, width, height: 1});
    return rgba;
  };
  return {host, canvas, frames, context, session, fire, visible, paint,
    bind: () => bindPCScreenOutput(canvas, session.display), watching: session.pictureOptions().wantsPicture};
}

test('the wired canvas uses the exact byte range and storage of a sliced frame', () => {
  const {bind, paint, frames, canvas, session} = outputScreen();
  const detach = bind();
  const bytes = paint(37, 320);
  const {data} = frames.at(-1);
  assert.equal(data.buffer, bytes.buffer);
  assert.equal(data.byteOffset, 4);
  assert.equal(data.length, 1280);
  assert.equal(data[0], 37);
  assert.equal(canvas.width, 320);
  paint(9, 640);
  assert.equal(canvas.width, 640);
  session.publishPicture(null);
  assert.equal(frames.at(-1), null);
  detach();
});

test('hidden and cached pages stop watching and repaint only the latest display', () => {
  const {bind, paint, visible, fire, host, watching, frames} = outputScreen(true);
  const detach = bind();
  paint(1);
  assert.equal(watching(), false);
  assert.equal(frames.length, 0);
  visible(true);
  visible(true);
  assert.equal(frames.length, 2);
  assert.equal(frames.at(-1).data[0], 1);
  fire(host, 'pagehide');
  visible(false);
  paint(2);
  visible(true);
  assert.equal(watching(), false);
  paint(3);
  assert.equal(frames.length, 2);
  fire(host, 'pageshow');
  assert.equal(frames.at(-1).data[0], 3);
  visible(false);
  assert.equal(watching(), false);
  detach();
  visible(true);
  fire(host, 'pageshow');
  assert.equal(watching(), false);
});

test('context recovery respects document visibility and a stopped screen can replay', () => {
  const {bind, paint, visible, fire, canvas, watching, frames, session} = outputScreen();
  const detach = bind();
  paint(1);
  fire(canvas, 'contextlost');
  assert.equal(watching(), false);
  visible(false);
  paint(2);
  fire(canvas, 'contextrestored');
  assert.equal(watching(), false);
  visible(true);
  assert.equal(frames.at(-1).data[0], 2);
  fire(canvas, 'contextlost');
  session.publishPicture(null);
  fire(canvas, 'contextrestored');
  assert.equal(frames.at(-1), null);
  detach();
  fire(canvas, 'contextrestored');
  assert.equal(watching(), false);
});

test('slow subpixel motion reaches the PC without drift in either direction', t => {
  const {canvas, fire, input} = screen(t);
  canvas.focus();
  for (const step of [0.25, -0.25, 0.75, -0.75]) {
    for (let i = 0; i < 4; i++) fire(canvas, 'pointermove',
      {pointerId: 7, movementX: step, movementY: -step});
    assert.deepEqual(drain(input).motions, [{buttons: 0, dx: 4 * step, dy: 4 * step}]);
  }
});

test('zero movement fields fall back to client coordinates and retain fractions', t => {
  const {canvas, fire, press, input} = screen(t);
  press();
  for (let i = 1; i <= 4; i++) fire(canvas, 'pointermove',
    {pointerId: 7, buttons: 1, movementX: 0, movementY: 0, clientX: 20 + i / 4, clientY: 30 - i / 4});
  assert.deepEqual(drain(input).motions, [{buttons: 1, dx: 1, dy: 1}]);
});

test('capture fallback tracks only the active drag outside the screen', t => {
  const {host, fire, press, input} = screen(t);
  press();
  const move = pointerId => fire(host, 'pointermove', {pointerId, buttons: 1, movementX: 3, movementY: 1});
  move(9);
  move(7);
  fire(host, 'pointerup', {pointerId: 7});
  move(7);
  assert.deepEqual(drain(input, 3).motions, [{buttons: 1, dx: 3, dy: -1}, {buttons: 0, dx: 0, dy: 0}]);
});

test('hover fractions never leak to a different pointer or across focus loss', t => {
  const {canvas, fire, input} = screen(t);
  canvas.focus();
  const move = pointerId => fire(canvas, 'pointermove', {pointerId, movementX: 0.375});
  move(1);
  move(2);
  fire(canvas, 'blur');
  move(2);
  assert.deepEqual(drain(input).motions, []);
});

test('a stopped guest cannot trap Tab or swallow a host shortcut', () => {
  const keyboard = createPCKeyboard(() => false);
  for (const code of ['Tab', 'KeyS', 'Pause']) {
    assert.equal(keyboard.onKey({type: 'keydown', code}), false);
    assert.equal(keyboard.onKey({type: 'keyup', code}), false);
  }
});

test('key repeats stay captured during backpressure and the original press is released', () => {
  const keys = [];
  const keyboard = createPCKeyboard((bytes, repeat) => !repeat && !!keys.push(bytes));
  for (const repeat of [false, true]) assert.ok(keyboard.onKey({type: 'keydown', code: 'KeyA', repeat}));
  keyboard.release();
  assert.deepEqual(keys, [[30], [158]]);
});

test('returning to the canvas does not count movement over the rest of the window', t => {
  const {canvas, fire, input} = screen(t);
  canvas.focus();
  const hover = clientX => fire(canvas, 'pointermove', {pointerId: 1, clientX, clientY: 10});
  hover(40);
  fire(canvas, 'pointerleave', {pointerId: 1});
  hover(400);
  hover(401);
  assert.deepEqual(drain(input).motions, [{buttons: 0, dx: 1, dy: 0}]);
});

test('macOS lock events remain available to the host when the guest refuses input', () => {
  const keyboard = createPCKeyboard(() => false, {lockEvents: true});
  for (const type of ['keydown', 'keyup']) assert.equal(keyboard.onKey({type, code: 'CapsLock'}), false);
});

test('guest shortcuts retain separate controller packets across pauses in delivery', () => {
  const input = createPCInputQueue(), seen = [];
  assert.equal(input.tapKey('Bogus'), false);
  assert.ok(input.tapKey('CtrlAltDelete'));
  assert.ok(input.tapKey('Pause'));
  assert.ok(input.tapKey('PrintScreen'));
  input.deliver({keyboardIn: bytes => seen.length < 2 && seen.push(bytes)});
  assert.deepEqual(seen, [[29], [56]]);
  input.deliver({keyboardIn: bytes => seen.push(bytes)});
  assert.deepEqual(seen.slice(2), [[224, 83], [224, 211], [184], [157],
    [225, 29, 69, 225, 157, 197], [224, 42, 224, 55], [224, 183, 224, 170]]);
});

test('a guest tap never steals a held modifier or partially fills a busy queue', () => {
  const input = createPCInputQueue(), seen = [];
  assert.ok(input.sendKey([29]));
  assert.equal(input.tapKey('CtrlAltDelete'), false);
  assert.ok(input.sendKey([157]));
  for (let i = 0; i < 29; i++) assert.ok(input.tapKey('F12'));
  assert.equal(input.tapKey('CtrlAltDelete'), false);
  assert.ok(input.tapKey('Home'));
  assert.ok(input.tapKey('End'));
  assert.equal(input.tapKey('Tab'), false);
  input.deliver({keyboardIn: bytes => seen.push(bytes)});
  assert.equal(seen.length, 64);
  assert.deepEqual(seen.slice(0, 4), [[29], [157], [88], [216]]);
  assert.deepEqual(seen.slice(-4), [[224, 71], [224, 199], [224, 79], [224, 207]]);
});
