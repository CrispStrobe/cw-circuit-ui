import './_setup.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as wiredBoard from 'cw-board/experimental/i80386dx-memory-board.js';
import {partBounds} from '../src/interaction/hittest.js';
import {Circuit} from '../src/model/circuit.js';
import {createPrinterPaper} from '../src/model/i80386dx-printer.js';
import {hasWired386DXPrinter, createI80386DXLesson, createI80386DXLessonRunner, disketteGeometry, hardDiskGeometry, WIRED_386DX_CGA, WIRED_386DX_PC, WIRED_386DX_VGA_PC} from '../src/model/i80386dx-wired-lesson.js';
import {startI80386DXLessonExecution} from '../src/model/i80386dx-lesson-execution.js';
import {createWired386DXSession} from '../src/model/i80386dx-session.js';
import {createDisketteBox} from '../src/model/diskette-box.js';
import {createPCKeyboard} from '../src/model/pc-keyboard.js';
import {pcScanCodes} from '../src/model/pc-scan-codes.js';

const {createI80386DXMemoryBoard: createBoard, createI80386DXCircuitBoard: createCircuitBoard} = wiredBoard;
const needsPC = {skip: typeof wiredBoard.createI80386DXCGARingsROM !== 'function' && 'requires an engine with the wired graphics card'};

/** A 360 KB diskette whose boot sector beeps, prints a letter and echoes keys. */
function diskette(letter) {
  const image = new Uint8Array(368640);
  image.set([
    0xfb,                     // STI
    0xb0, 0xb6, 0xe6, 0x43,   // Counter 2 divides by 1,193 in mode 3
    0xb0, 0xa9, 0xe6, 0x42,
    0xb0, 0x04, 0xe6, 0x42,
    0xb0, 0x03, 0xe6, 0x61,   // Speaker on
    0xb8, letter, 0x0e,       // MOV AX,0E00h + letter
    0xbb, 0x07, 0x00,         // MOV BX,7
    0xcd, 0x10,               // INT 10h
    0xe6, 0x80,               // OUT 80h,AL
    0x31, 0xc0, 0xcd, 0x16,   // XOR AX,AX; INT 16h
    0x50, 0xb0, 0x00,         // PUSH AX; MOV AL,0
    0xe6, 0x61, 0x58,         // OUT 61h,AL; POP AX
    0xb4, 0x0e,               // MOV AH,0Eh
    0x3c, 0x1b,               // CMP AL,1Bh
    0x75, 0xe9,               // JNE back to MOV BX
    0xfa, 0xf4                // CLI; HLT on Esc
  ]);
  image.set([0x55, 0xaa], 510);
  return image;
}

function launch(document, options = {}) {
  const ticks = [], receipts = [];
  let time = 0, picture = null, board;
  const stop = startI80386DXLessonExecution(document, createBoard, receipt => receipts.push(receipt), {
    createCircuitBoard: (...args) => {
      const made = createCircuitBoard(...args);
      board = made.board;
      return made;
    },
    diskette: diskette(0x41), onPicture: next => { picture = next; }, now: () => time += 50,
    schedule: tick => { ticks.push(tick); return tick; }, cancel: () => {}, ...options
  });
  return {receipts, stop, ticks, get picture() { return picture; }, get board() { return board; },
    until(done) {
      for (let i = 0; i < 400 && !done(); i++) {
        assert.ok(ticks.length, JSON.stringify(receipts.at(-1)));
        ticks.shift()();
      }
      assert.ok(done(), JSON.stringify(receipts.at(-1)));
    }};
}

test('keys have the scan codes of set 1', () => {
  assert.deepEqual(['Escape', 'KeyA', 'Enter', 'Space', 'F10', 'Numpad5', 'F12', 'ControlLeft', 'ShiftRight', 'Slash']
    .map(code => pcScanCodes(code)[0]), [0x01, 0x1e, 0x1c, 0x39, 0x44, 0x4c, 0x58, 0x1d, 0x36, 0x35]);
  assert.deepEqual(pcScanCodes('KeyA', true), [0x9e]);
  assert.deepEqual(pcScanCodes('ArrowUp'), [0xe0, 0x48]);
  assert.deepEqual(pcScanCodes('ArrowUp', true), [0xe0, 0xc8]);
  assert.equal(pcScanCodes('MediaPlayPause'), null);
});

test('the PC gets a release for every key which it took', () => {
  const sent = [];
  let takes = true;
  const send = (codes, repeated) => {
    if (takes) sent.push(repeated ? [...codes, 'repeated'] : codes);
    return takes;
  };
  const key = (keyboard, type, code, extra) => keyboard.onKey({type, code, ...extra});
  const keyboard = createPCKeyboard(send);
  assert.equal(key(keyboard, 'keydown', 'KeyA'), true);
  key(keyboard, 'keydown', 'KeyA');
  key(keyboard, 'keyup', 'KeyA');
  assert.deepEqual(sent.splice(0), [[0x1e], [0x1e, 'repeated'], [0x9e]]);
  assert.equal(key(keyboard, 'keyup', 'KeyA'), false);
  assert.equal(key(keyboard, 'keydown', 'Tab', {shiftKey: true}), false);
  takes = false;
  key(keyboard, 'keydown', 'KeyH');
  takes = true;
  key(keyboard, 'keyup', 'KeyH');
  assert.deepEqual(sent, []);
  // The command key belongs to the browser and lets go of the others.
  key(keyboard, 'keydown', 'ShiftLeft');
  assert.equal(key(keyboard, 'keydown', 'KeyC', {metaKey: true}), false);
  assert.deepEqual(sent.splice(0), [[0x2a], [0xaa]]);
  // React 16 only has the code on the browser's own event.
  assert.equal(keyboard.onKey({type: 'keydown', key: 'x', nativeEvent: {code: 'KeyX'}}), true);
  assert.equal(keyboard.onKey({type: 'keyup', key: 'x', nativeEvent: {code: 'KeyX'}}), true);
  assert.equal(keyboard.onKey({type: 'keydown', key: 'Tab', shiftKey: true, nativeEvent: {code: 'Tab'}}), false);
  assert.deepEqual(sent.splice(0), [[0x2d], [0xad]]);
  key(keyboard, 'keydown', 'KeyH');
  keyboard.release();
  assert.deepEqual(sent.splice(0), [[0x23], [0xa3]]);
  const mac = createPCKeyboard(send, {lockEvents: true});
  key(mac, 'keydown', 'CapsLock');
  key(mac, 'keyup', 'CapsLock');
  assert.deepEqual(sent, [[0x3a], [0xba], [0x3a], [0xba]]);
});

test('a diskette keeps what was written to it when another one takes its place', () => {
  const box = createDisketteBox(), image = value => Uint8Array.of(value);
  box.keep(image(9));
  assert.deepEqual([box.names, box.inserted, box.image], [[], null, null]);
  box.add('a.img', image(1));
  box.keep(image(2));
  box.add('b.img', image(3));
  box.add('a.img', image(1));
  assert.deepEqual([box.names, box.inserted], [['a.img', 'b.img', 'a.img (2)'], 'a.img (2)']);
  box.insert('a.img');
  assert.deepEqual([box.image, box.imageOf('b.img')], [image(2), image(3)]);
  assert.throws(() => box.insert('c.img'), /No diskette/);
});

test('only the size of an image tells its geometry', () => {
  assert.deepEqual(disketteGeometry(new Uint8Array(1474560)), {cylinders: 80, heads: 2, sectors: 18});
  assert.throws(() => disketteGeometry(new Uint8Array(512)), /1\.44 MB diskette image/);
  assert.deepEqual(hardDiskGeometry(new Uint8Array(516096)), {cylinders: 1, heads: 16, sectors: 63});
  for (const bytes of [0, 512, 516097]) assert.throws(() => hardDiskGeometry(new Uint8Array(bytes)), /1,024 cylinders/);
});

test('the PC asks for a diskette and for the builder of drawn circuits', () => {
  const document = {vcc: 5, wires: [], parts: [{kind: 'i80386dx_pga', params: {wired386dx: WIRED_386DX_PC}}]};
  assert.throws(() => createI80386DXLessonRunner(document, () => {}), /needs an engine which builds drawn circuits/);
  assert.throws(() => createI80386DXLessonRunner(document, () => {}, {createCircuitBoard: () => {}}), /Choose a diskette or hard-disk image/);
  assert.throws(() => createI80386DXLessonRunner(document, () => {}, {createCircuitBoard: () => {}, hardDisk: new Uint8Array(516096)}),
    /has no hard disk/);
});

test('the drawn PC boots a diskette, takes keys and another diskette, and halts', needsPC, () => {
  const circuit = Circuit.fromJSON(JSON.parse(JSON.stringify(createI80386DXLesson(createBoard, {profile: WIRED_386DX_PC}))));
  assert.equal(circuit.netlistError, null);
  const document = circuit.toJSON();
  const bounds = document.parts.map(part => [part.id, partBounds(part)]);
  const overlaps = bounds.flatMap(([id, a], i) => bounds.slice(i + 1).filter(([, b]) =>
    a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY).map(([other]) => `${id} ${other}`));
  assert.deepEqual(overlaps, []);
  const tones = [];
  const run = launch(document, {onTone: tone => tones.push(tone)});
  run.until(() => run.receipts.at(-1).postByte === 0x41);
  const line = () => run.board.readTextScreen().find(text => text.includes('A'));
  for (const code of ['KeyH', 'KeyI']) for (const released of [false, true]) assert.ok(run.stop.sendKey(pcScanCodes(code, released)));
  run.until(() => line()?.endsWith('Ahi'));
  assert.deepEqual([run.picture.width, run.picture.height], [640, 200]);
  assert.deepEqual(tones, [{hz: 1000, on: true}, {hz: 0, on: false}]);
  // A click between two slices reaches the mouse as a press and a release.
  const motions = [], {mouseIn} = run.board;
  run.board.mouseIn = motion => {
    motions.push({...motion});
    return mouseIn(motion);
  };
  for (const motion of [{dx: 3, dy: -2}, {dx: 1, dy: 1}, {buttons: 1}, {buttons: 0}]) assert.equal(run.stop.moveMouse(motion), true);
  run.until(() => motions.length === 3);
  assert.deepEqual(motions, [{dx: 4, dy: -1, buttons: 0}, {dx: 0, dy: 0, buttons: 1}, {dx: 0, dy: 0, buttons: 0}]);
  // A held key does not pile up, and its release always finds room.
  assert.equal(run.stop.sendKey(pcScanCodes('ShiftLeft')), true);
  assert.equal(run.stop.sendKey(pcScanCodes('ShiftLeft'), true), false);
  assert.equal(run.stop.sendKey(pcScanCodes('ShiftLeft', true)), true);
  assert.equal(run.stop.changeDiskette(diskette(0x42)), true);
  assert.throws(() => run.stop.changeDiskette(new Uint8Array(512)), RangeError);
  run.stop.sendKey(pcScanCodes('Escape'));
  run.until(() => run.receipts.at(-1).status === 'halted');
  assert.equal(run.stop.sendKey(pcScanCodes('KeyA')), false);
  assert.deepEqual(run.stop.exportDiskette(), diskette(0x42));

  const cut = launch({...document, wires: document.wires.filter(({from, to}) =>
    ![from, to].some(({part, terminal}) => part === 'rom0' && terminal === 'd0'))});
  cut.until(() => cut.receipts.at(-1).status !== 'running');
  assert.equal(cut.receipts.at(-1).status, 'faulted');
  const stopped = launch(document);
  stopped.ticks.shift()();
  stopped.stop();
  stopped.ticks.shift()();
  assert.equal(stopped.receipts.at(-1).status, 'stopped');
  assert.equal(stopped.ticks.length, 0);
});

test('the PC boots from its hard disk without a diskette and keeps what it writes', needsPC, () => {
  const document = createI80386DXLesson(createBoard, {profile: WIRED_386DX_PC});
  const hardDisk = new Uint8Array(516096);
  hardDisk.set([
    0x31, 0xc0, 0x8e, 0xc0,   // XOR AX,AX; MOV ES,AX
    0xbb, 0x00, 0x7c,         // MOV BX,7C00h
    0xb8, 0x01, 0x03,         // MOV AX,0301h
    0xb9, 0x02, 0x00,         // MOV CX,2
    0xba, 0x80, 0x00,         // MOV DX,80h
    0xcd, 0x13,               // INT 13h
    0xfa, 0xf4                // CLI; HLT
  ]);
  hardDisk.set([0x55, 0xaa], 510);
  const run = launch(document, {diskette: null, hardDisk});
  run.until(() => run.receipts.at(-1).status === 'halted');
  const drive = {current: {image: hardDisk, name: 'guest.img'}};
  const session = createWired386DXSession(WIRED_386DX_PC, createDisketteBox(), drive);
  session.stop = run.stop;
  session.keepDisks();
  const written = session.display.exportHardDisk();
  if (run.board.hardDiskRevision) {
    assert.equal(run.stop.hardDiskRevision(), 1);
    assert.equal(session.display.exportHardDisk(), written);
  }
  assert.deepEqual(written.subarray(512, 1024), hardDisk.subarray(0, 512));
  assert.equal(hardDisk[512], 0);
});

test('the PC reaches the memory above 1 MiB through its A20 gate and the drawn chips', needsPC, () => {
  const document = createI80386DXLesson(createBoard, {profile: WIRED_386DX_PC});
  assert.deepEqual(document.parts.filter(({kind}) => kind === 'as6c4008').map(({id}) => id), ['xram0', 'xram1', 'xram2', 'xram3']);
  const image = new Uint8Array(368640);
  image.set([
    0xb8, 0x01, 0x24,               // MOV AX,2401h
    0xcd, 0x15,                     // INT 15h opens the gate
    0xb8, 0xff, 0xff, 0x8e, 0xd8,   // MOV AX,FFFFh; MOV DS,AX
    0xc6, 0x06, 0x10, 0x00, 0x5a,   // MOV BYTE [10h],5Ah at 100000h
    0xa0, 0x10, 0x00,               // MOV AL,[10h]
    0xe6, 0x80,                     // OUT 80h,AL
    0xfa, 0xf4                      // CLI; HLT
  ]);
  image.set([0x55, 0xaa], 510);
  const run = launch(document, {diskette: image});
  run.until(() => run.receipts.at(-1).status === 'halted');
  assert.equal(run.receipts.at(-1).postByte, 0x5a);
  // The chips hold 1 to 3 MiB, and A20 is the top line of their address.
  assert.equal(run.board.inspectMemory('xram0').bytes[0x40000], 0x5a);
  const cut = launch({...document, wires: document.wires.filter(({from, to}) =>
    ![from, to].some(({part, terminal}) => part === 'xram0' && terminal === 'd1'))}, {diskette: image});
  cut.until(() => cut.receipts.at(-1).status !== 'running');
  assert.equal(cut.receipts.at(-1).status, 'faulted');
});

test('the drawn 387 calculates over its own wires', needsPC, () => {
  const document = createI80386DXLesson(createBoard, {profile: WIRED_386DX_PC});
  const image = new Uint8Array(368640);
  image.set([
    0xd9, 0xe8,               // FLD1
    0xd8, 0xc0,               // FADD ST,ST
    0xdf, 0x1e, 0x00, 0x06,   // FISTP WORD [600h]
    0x9b,                     // FWAIT
    0xa0, 0x00, 0x06,         // MOV AL,[600h]
    0xe6, 0x80,               // OUT 80h,AL
    0xfa, 0xf4                // CLI; HLT
  ]);
  image.set([0x55, 0xaa], 510);
  const run = launch(document, {diskette: image});
  run.until(() => run.receipts.at(-1).status === 'halted');
  assert.equal(run.receipts.at(-1).postByte, 2);
  const cut = launch({...document, wires: document.wires.filter(({from, to}) =>
    ![from, to].some(({part, terminal}) => part === 'npx' && terminal === 'd1'))}, {diskette: image});
  cut.until(() => cut.receipts.at(-1).status !== 'running');
  assert.equal(cut.receipts.at(-1).status, 'faulted');
});

test('the VGA PC boots its color bars after reload, takes a key and stops on Esc', () => {
  const original = createI80386DXLesson(createBoard, {profile: WIRED_386DX_VGA_PC});
  const circuit = Circuit.fromJSON(JSON.parse(JSON.stringify(original)));
  assert.equal(circuit.netlistError, null);
  const document = circuit.toJSON();
  assert.ok(document.parts.some(p => p.id === 'vga'));
  assert.ok(!document.parts.some(p => p.id === 'cga' || /^text[0-3]$/.test(p.id)));
  const run = launch(document, {diskette: null});
  run.until(() => run.receipts.at(-1).postByte === 1 && run.picture?.width === 320);
  assert.equal(run.picture.height, 200);
  const pixel = (x, y) => Array.from(run.picture.rgba.slice(4 * (y * 320 + x), 4 * (y * 320 + x + 1)));
  const colors = Array.from({length: 8}, (_, i) => pixel(0, 25 * i));
  assert.equal(new Set(colors.map(String)).size, 8);
  for (let i = 0; i < 8; i++) assert.deepEqual(pixel(319, 25 * i + 24), colors[i]);
  const session = createWired386DXSession(WIRED_386DX_VGA_PC, createDisketteBox());
  assert.equal(session.display.tapKey('Enter'), false);
  session.stop = run.stop;
  assert.ok(session.display.tapKey('Enter'));
  run.until(() => run.receipts.at(-1).postByte === 2);
  assert.deepEqual(pixel(0, 0), colors[1]);
  assert.ok(run.stop.tapKey('Escape'));
  run.until(() => run.receipts.at(-1).status === 'halted');
  assert.equal(run.stop.tapKey('Enter'), false);
  assert.equal(run.stop.sendKey(pcScanCodes('KeyA')), false);
});

test('the VGA PC must have a wired, functioning graphics adapter', () => {
  const profile = WIRED_386DX_VGA_PC;
  assert.throws(() => createI80386DXLesson(options => createBoard({...options, vga: false}), {profile}), /VGA/);
  const document = createI80386DXLesson(createBoard, {profile});
  const without = terminal => document.wires.filter(({from, to}) => ![from, to].some(pin =>
    pin.part === 'vga' && (!terminal || pin.terminal === terminal)));
  const missing = {...document, parts: document.parts.filter(part => part.id !== 'vga'), wires: without()};
  assert.throws(() => createI80386DXLessonRunner(missing, createBoard, {createCircuitBoard}), /VGA/i);
  const cut = launch({...document, wires: without('w_r')}, {diskette: null});
  cut.until(() => cut.receipts.at(-1).status !== 'running');
  assert.equal(cut.receipts.at(-1).status, 'faulted');
  assert.match(cut.receipts.at(-1).error, /vga/i);
});

test('VGA PC boots a supplied diskette first, then the hard drive when ejected', () => {
  const document = createI80386DXLesson(createBoard, {profile: WIRED_386DX_VGA_PC});
  const hardDisk = new Uint8Array(16 * 63 * 512);
  hardDisk.set(diskette(0x48).subarray(0, 512));
  for (const floppy of [diskette(0x46), null]) {
    const run = launch(document, {diskette: floppy, hardDisk});
    run.until(() => run.receipts.at(-1).postByte === (floppy ? 0x46 : 0x48));
    assert.deepEqual([run.picture.width, run.picture.height], [720, 400]);
    run.stop();
  }
});

test('a VGA demo survives panel remount and Stop followed by Run', () => {
  const document = createI80386DXLesson(createBoard, {profile: WIRED_386DX_VGA_PC});
  const box = createDisketteBox();
  const drive = {current: {image: null, name: null}};
  const session = createWired386DXSession(WIRED_386DX_VGA_PC, box, drive);
  for (let i = 0; i < 2; i++) {
    session.publishPicture(null);
    const frames = [];
    const detach = session.display.onPicture(frame => frames.push(frame));
    assert.equal(frames.length, 0);
    const run = launch(document, {diskette: box.image, hardDisk: drive.current.image, ...session.pictureOptions()});
    session.stop = run.stop;
    run.until(() => run.receipts.at(-1).postByte === 1 && frames.at(-1)?.width === 320);
    detach();
    const replay = [];
    const close = session.display.onPicture(frame => replay.push(frame));
    assert.equal(replay.length, 1);
    assert.equal(replay[0], frames.at(-1));
    close();
    run.stop();
    session.keepDisks();
    assert.equal(drive.current.image, null);
    assert.equal(session.display.disks().demo, true);
    assert.deepEqual(box.names, []);
  }
});

test('diskette eject keeps edits and only retains a generated hard drive if written', () => {
  const box = createDisketteBox();
  const drive = {current: {image: null, name: null}};
  const session = createWired386DXSession(WIRED_386DX_VGA_PC, box, drive);
  const {display} = session;
  const image = diskette(0x41);
  assert.ok(display.insertDiskette(image, 'A.img'));
  const written = image.slice();
  written[513] = 123;
  const blank = new Uint8Array(16 * 63 * 512);
  let running = true;
  const stop = {isRunning: () => running, exportDiskette: () => written, exportHardDisk: () => blank};
  session.stop = stop;
  assert.equal(display.ejectDiskette(), false);
  assert.equal(box.inserted, 'A.img');
  running = false;
  assert.ok(display.ejectDiskette());
  assert.equal(display.disks().demo, true);
  assert.ok(display.reinsertDiskette('A.img'));
  assert.equal(box.image[513], 123);
  session.stop = stop;
  blank[blank.length - 1] = 1;
  assert.ok(display.ejectDiskette());
  assert.equal(display.disks().demo, false);
  assert.equal(display.exportHardDisk().at(-1), 1);
  assert.ok(display.installHardDisk(new Uint8Array(blank.length), 'empty.img'));
  assert.equal(display.disks().demo, false);
  assert.equal(display.disks().hardDisk, 'empty.img');
});

test('a paused PC retains its media and resumes from guest time, even with a cancelled frame outstanding', needsPC, () => {
  let time = 0;
  const document = createI80386DXLesson(createBoard, {profile: WIRED_386DX_PC});
  const run = launch(document, {startPaused: true, now: () => time});
  const box = createDisketteBox();
  box.add('boot.img', diskette(0x41));
  const session = createWired386DXSession(WIRED_386DX_PC, box, {current: {name: null, image: null}});
  session.stop = run.stop;
  const {display} = session;
  const drive = new Uint8Array(516096);
  assert.equal(run.ticks.length, 0);
  assert.equal(run.receipts.at(-1).phases, 1);
  assert.ok(run.stop.step());
  assert.equal(run.board.snapshot().phases, 2);
  assert.ok(run.stop.nextEvent());
  assert.equal(run.receipts.at(-1).phase.transfer.address, 0xfffffff0);
  const before = run.board.snapshot().phases;
  assert.ok(run.stop.resume());
  assert.ok(run.stop.pause());
  assert.equal(display.ejectDiskette(), false);
  assert.equal(display.installHardDisk(drive, 'data.img'), false);
  assert.equal(display.disks().diskette, 'boot.img');
  assert.equal(display.moveMouse({dx: 5}), true);
  time += 60000;
  assert.ok(run.stop.resume());
  time++;
  run.ticks.shift()();
  assert.equal(run.board.snapshot().phases, before);
  run.ticks.shift()();
  assert.equal(run.board.snapshot().phases, before + 9545);
  assert.ok(run.stop.pause());
  run.stop();
  assert.equal(display.moveMouse({dx: 1}), false);
  assert.ok(display.ejectDiskette());
  assert.ok(display.installHardDisk(drive, 'data.img'));
  assert.equal(display.disks().hardDisk, 'data.img');
});

test('Pause silences the PC speaker and queued keys reach the same boot sector on Resume', needsPC, () => {
  const tones = [];
  const run = launch(createI80386DXLesson(createBoard, {profile: WIRED_386DX_PC}), {onTone: tone => tones.push(tone)});
  run.until(() => run.receipts.at(-1).postByte === 0x41);
  assert.deepEqual(tones, [{hz: 1000, on: true}]);
  assert.ok(run.stop.pause());
  assert.deepEqual(tones.at(-1), {hz: 0, on: false});
  assert.ok(run.stop.step());
  assert.equal(tones.length, 2);
  for (const code of ['KeyH', 'KeyI']) for (const released of [false, true]) assert.ok(run.stop.sendKey(pcScanCodes(code, released)));
  assert.ok(run.stop.resume());
  run.until(() => run.board.readTextScreen().some(line => line.endsWith('Ahi')));
  const beep = [{hz: 1000, on: true}, {hz: 0, on: false}];
  assert.deepEqual(tones, [...beep, ...beep]);
  run.stop();
});

test('printer preview replays on remount and raw export preserves binary bytes up to the paper limit', () => {
  const paper = createPrinterPaper();
  const snapshots = [];
  const close = paper.subscribe(sheet => snapshots.push(sheet));
  const bytes = Uint8Array.of(65, 13, 10, 0, 0xff, 9, 66, 12);
  paper.append(bytes);
  assert.equal(snapshots.at(-1).preview, 'A\n··\tB␌');
  assert.deepEqual(paper.exportBytes(), bytes);
  close();
  const page = Uint8Array.from({length: 65536 + 13}, (_, i) => i % 251);
  paper.append(page);
  assert.equal(snapshots.length, 2);
  assert.deepEqual(paper.exportBytes(), page.slice(-65536));
  let sheet;
  paper.subscribe(value => { sheet = value; });
  assert.equal(sheet.dropped, bytes.length + 13);
  assert.equal(sheet.total, bytes.length + page.length);
  assert.equal(sheet.preview.length, 2048);
  assert.ok(sheet.preview.includes('␌'));
  paper.append(new Uint8Array(2048).fill(90));
  assert.equal(sheet.preview, 'Z'.repeat(2048));
  assert.equal(paper.set({paper: 0}), false);
  assert.equal(paper.set({online: false}, {isActive: () => true, setPrinter: () => false}), false);
  assert.equal(sheet.online, true);
  paper.clear();
  assert.equal(sheet.total, 0);
  assert.equal(sheet.preview, '');
  assert.equal(paper.exportBytes().length, 0);
});

test('the demo disk does not replace a real image of the same name or duplicate itself', () => {
  const box = createDisketteBox();
  const {display} = createWired386DXSession(WIRED_386DX_PC, box, {current: {}}, true);
  const own = diskette(88);
  assert.ok(display.insertDiskette(own, 'LPT1.img'));
  assert.ok(display.insertPrinterDemo());
  assert.equal(display.disks().diskette, 'LPT1.img (2)');
  assert.deepEqual([...display.exportDiskette().slice(510, 512)], [85, 170]);
  assert.ok(display.reinsertDiskette('LPT1.img'));
  assert.deepEqual(display.exportDiskette(), own);
  assert.ok(display.insertPrinterDemo());
  assert.equal(display.disks().diskettes.length, 2);
});

for (const profile of [WIRED_386DX_PC, WIRED_386DX_VGA_PC]) {
  test(profile + ' prints through a reloaded PC, waits for paper and echoes keys on LPT1', () => {
    const doc = Circuit.fromJSON(JSON.parse(JSON.stringify(createI80386DXLesson(createBoard, {profile})))).toJSON();
    assert.ok(hasWired386DXPrinter(doc.parts));
    assert.ok(doc.wires.some(({from, to}) => from.part === 'lpt' && from.terminal === 'irq7' && to.part === 'pic'));
    const box = createDisketteBox();
    const session = createWired386DXSession(profile, box, {current: {}}, hasWired386DXPrinter(doc.parts));
    const {display} = session;
    assert.ok(display.insertPrinterDemo());
    assert.ok(display.setPrinter({paper: false}));
    const run = launch(doc, {diskette: box.image, ...session.printerOptions()});
    session.stop = run.stop;
    assert.equal(display.insertPrinterDemo(), false);
    for (let i = 0; i < 4; i++) run.ticks.shift()();
    assert.equal(run.board.snapshot().printer.busy, true);
    assert.equal(display.exportPaper().length, 0);
    run.stop.pause();
    assert.ok(display.setPrinter({paper: true, online: false}));
    assert.equal(run.board.snapshot().printer.online, false);
    assert.ok(display.setPrinter({online: true}));
    run.stop.resume();
    run.until(() => run.board.snapshot().printer.printed >= 6);
    for (const key of ['KeyA', 'Enter', 'Escape']) {
      for (const release of [false, true]) assert.ok(display.sendKey(pcScanCodes(key, release)));
    }
    run.until(() => run.receipts.at(-1).status === 'halted');
    assert.equal(run.board.snapshot().printer.printed, 9);
    assert.deepEqual([...display.exportPaper()], [...Buffer.from('LPT1\r\na\r\n')]);
    assert.deepEqual(run.board.drainPrinter(), []);
    display.clearPaper();
    assert.equal(display.exportPaper().length, 0);
  });
}

test('older PC drawings boot without printer controls or an invented port', () => {
  const doc = createI80386DXLesson(createBoard, {profile: WIRED_386DX_PC, printer: false});
  assert.equal(hasWired386DXPrinter(doc.parts), false);
  const session = createWired386DXSession(WIRED_386DX_PC, createDisketteBox(), {current: {}});
  assert.equal(session.display.onPaper, undefined);
  const run = launch(doc, session.printerOptions());
  run.until(() => run.receipts.at(-1).postByte === 65);
  assert.equal(run.board.snapshot().printer, undefined);
  run.stop();
});

test('a slow drawn circuit yields after one small chunk and remains stoppable', () => {
  const doc = createI80386DXLesson(createBoard, {profile: WIRED_386DX_PC});
  let elapsed = 0;
  const run = launch(doc, {workNow: () => elapsed += 15});
  run.ticks.shift()();
  assert.equal(run.board.snapshot().phases, 1025);
  assert.equal(run.ticks.length, 1);
  run.stop.pause();
  run.stop.step();
  run.ticks.shift()();
  assert.equal(run.board.snapshot().phases, 1026);
  run.stop();
  assert.equal(run.receipts.at(-1).status, 'stopped');
});

test('floppy-only PCs do not offer IDE media or hide the VGA boot demo', () => {
  const box = createDisketteBox();
  const session = createWired386DXSession(WIRED_386DX_VGA_PC, box, null);
  const {display} = session;
  assert.equal(display.disks().demo, true);
  assert.equal(display.installHardDisk, undefined);
  assert.equal(display.exportHardDisk, undefined);
  assert.equal(display.insertDiskette(diskette(65), 'boot.img'), true);
  assert.equal(display.disks().demo, false);
  assert.equal(display.ejectDiskette(), true);
  assert.equal(display.disks().demo, true);
  const doc = {vcc: 5, parts: [{kind: 'i80386dx_pga', params: {wired386dx: WIRED_386DX_PC}}], wires: []};
  assert.throws(() => createI80386DXLessonRunner(doc, createBoard, {
    createCircuitBoard, hardDisk: new Uint8Array(516096), diskette: diskette(65)
  }), /has no hard disk/);
});

test('disk geometry can be checked before reading an entire File', () => {
  assert.deepEqual(disketteGeometry({size: 368640}), disketteGeometry(new Uint8Array(368640)));
  assert.equal(hardDiskGeometry({size: 516096}).cylinders, 1);
  assert.throws(() => hardDiskGeometry({size: 2 ** 32}), /cylinders/);
  assert.throws(() => disketteGeometry({size: 516096}), /diskette/);
});

test('printer demos survive a wiring edit without replacing a user disk or duplicating a demo', () => {
  const box = createDisketteBox();
  const connect = () => createWired386DXSession(WIRED_386DX_PC, box, {current: {}}, true);
  const own = diskette(88);
  const {display} = connect();
  assert.ok(display.insertDiskette(own, 'IRQ7.img'));
  assert.ok(display.insertIRQ7Demo());
  assert.equal(box.inserted, 'IRQ7.img (2)');
  assert.ok(display.insertPrinterDemo());
  const next = connect();
  assert.ok(next.display.insertIRQ7Demo());
  assert.equal(box.inserted, 'IRQ7.img (2)');
  assert.ok(next.display.insertPrinterDemo());
  assert.deepEqual(box.names, ['IRQ7.img', 'IRQ7.img (2)', 'LPT1.img']);
  assert.deepEqual(box.imageOf('IRQ7.img'), own);
});

for (const profile of [WIRED_386DX_PC, WIRED_386DX_VGA_PC]) {
  test(profile + ' prints by IRQ7 and waits for the last ACK before reporting success', () => {
    const doc = createI80386DXLesson(createBoard, {profile});
    const box = createDisketteBox();
    const session = createWired386DXSession(profile, box, {current: {}}, true);
    assert.ok(session.display.insertIRQ7Demo());
    assert.equal(session.display.disks().demo, false);
    const run = launch(doc, {diskette: box.image, ...session.printerOptions()});
    session.stop = run.stop;
    assert.equal(session.display.insertIRQ7Demo(), false);
    run.until(() => run.receipts.at(-1)?.status === 'halted');
    const state = run.board.snapshot();
    assert.equal(state.cpu.lastVector, 15);
    assert.equal(state.postByte, 0x77);
    assert.equal(state.pic.isr, 0);
    assert.equal(state.printer.printed, 6);
    assert.deepEqual([...session.display.exportPaper()], [...Buffer.from('IRQ7\r\n')]);
  });
}

test('Controller copies only changed hard disks and scopes revisions to one PC', () => {
  const box = createDisketteBox();
  const drive = {current: {image: null, name: null}};
  const session = createWired386DXSession(WIRED_386DX_PC, box, drive);
  const original = new Uint8Array(516096);
  assert.ok(session.display.installHardDisk(original, 'disk.img'));
  let copies = 0, revision = 0;
  const start = () => ({
    hardDiskRevision: () => revision,
    exportHardDisk() {
      const image = drive.current.image.slice();
      image[0] = ++copies;
      return image;
    }
  });
  session.stop = start();
  session.keepDisks();
  assert.equal(session.display.exportHardDisk(), original);
  assert.equal(copies, 0);
  revision++;
  session.keepDisks();
  assert.equal(session.display.exportHardDisk()[0], 1);
  session.keepDisks();
  assert.equal(copies, 1);
  revision++;
  assert.equal(session.display.exportHardDisk()[0], 2);
  session.stop = start();
  assert.equal(session.display.exportHardDisk()[0], 3);
  assert.equal(original[0], 0);
});

test('missing revisions keep legacy disk writes and a failed export remains retryable', () => {
  const drive = {current: {image: new Uint8Array(516096), name: 'data.img'}};
  const session = createWired386DXSession(WIRED_386DX_PC, createDisketteBox(), drive);
  let copies = 0;
  const exportHardDisk = () => {
    const image = drive.current.image.slice();
    image[0] = ++copies;
    return image;
  };
  session.stop = {exportHardDisk};
  assert.equal(session.display.exportHardDisk()[0], 1);
  assert.equal(session.display.exportHardDisk()[0], 2);
  session.stop = {hardDiskRevision: () => 1, exportHardDisk: () => null};
  session.keepDisks();
  session.stop.exportHardDisk = exportHardDisk;
  assert.equal(session.display.exportHardDisk()[0], 3);
  assert.equal(session.display.exportHardDisk()[0], 3);
});

test('paused wired PC hands a stalled key and both click edges to the same board on separate steps', needsPC, () => {
  const document = createI80386DXLesson(createBoard, {profile: WIRED_386DX_PC});
  const run = launch(document, {startPaused: true});
  const calls = [];
  const {keyboardIn, mouseIn} = run.board;
  let busy = true;
  run.board.keyboardIn = (codes, options) => {
    calls.push([...codes]);
    if (busy) return false;
    return keyboardIn(codes, options);
  };
  run.board.mouseIn = motion => {
    calls.push(motion.buttons);
    return mouseIn(motion);
  };
  try {
    assert.ok(run.stop.sendKey(pcScanCodes('ControlRight')));
    assert.ok(run.stop.moveMouse({buttons: 1}));
    assert.ok(run.stop.moveMouse({buttons: 0}));
    assert.deepEqual(calls, []);
    assert.ok(run.stop.step());
    assert.deepEqual(calls, [[224, 29], 1]);
    busy = false;
    assert.ok(run.stop.step());
    assert.deepEqual(calls, [[224, 29], 1, [224, 29], 0]);
    assert.equal(run.ticks.length, 0);
  } finally { run.stop(); }
  assert.equal(run.stop.sendKey(pcScanCodes('ControlRight', true)), false);
  assert.equal(run.stop.moveMouse({buttons: 1}), false);
});

test('drive changes preserve guest writes across wiring edits and restore automatic boot', () => {
  for (const network of [false, true]) {
    const drive = {current: {name: null, image: null}};
    const box = createDisketteBox();
    const wire = () => createWired386DXSession(WIRED_386DX_VGA_PC, box, drive, false, network);
    const session = wire();
    const image = new Uint8Array(516096);
    const edited = image.slice();
    edited[301] = 9;
    const {display} = session;
    assert.equal(display.restoreHardDisk(), false);
    assert.ok(display.installHardDisk(image, 'work.img'));
    session.stop = {hardDiskRevision: () => 1, exportHardDisk: () => edited};
    assert.ok(display.ejectHardDisk());
    assert.equal(session.stop, null);
    assert.equal(display.disks()[network ? 'networkDemo' : 'demo'], true);
    assert.ok(display.exportHardDisk() === null);
    const rebuilt = wire().display;
    assert.equal(rebuilt.disks().previousHardDisk, 'work.img');
    assert.ok(rebuilt.restoreHardDisk());
    assert.equal(rebuilt.disks().previousHardDisk, null);
    assert.equal(rebuilt.exportHardDisk(), edited);
    assert.equal(rebuilt.disks()[network ? 'networkDemo' : 'demo'], false);
  }
});

test('drive changes swap without copying and never silently overwrite the detached disk', () => {
  const first = new Uint8Array(516096);
  const second = first.slice();
  const drive = {current: {image: first, name: 'one.img'}};
  const session = createWired386DXSession(WIRED_386DX_PC, createDisketteBox(), drive);
  const {display} = session;
  assert.ok(display.installHardDisk(second, 'two.img'));
  session.stop = {isActive: () => true, isRunning: () => false};
  assert.equal(display.restoreHardDisk(), false);
  assert.equal(display.ejectHardDisk(), false);
  session.stop = null;
  assert.equal(display.ejectHardDisk(), false);
  assert.equal(display.installHardDisk(second.slice(), 'three.img'), false);
  assert.equal(display.exportHardDisk(), second);
  assert.ok(display.restoreHardDisk());
  assert.equal(display.exportHardDisk(), first);
  assert.equal(display.disks().previousHardDisk, 'two.img');
  assert.ok(display.exportPreviousHardDisk() === second);
  assert.ok(display.forgetPreviousHardDisk());
  assert.ok(display.exportPreviousHardDisk() === null);
  assert.equal(display.restoreHardDisk(), false);
  assert.ok(display.ejectHardDisk());
  assert.ok(display.installHardDisk(second, 'two.img'));
  assert.equal(display.disks().previousHardDisk, 'one.img');
});

test('drive changes refuse a failed dirty snapshot and retry without exporting stale bytes', () => {
  const drive = {current: {image: null, name: null}};
  const session = createWired386DXSession(WIRED_386DX_PC, createDisketteBox(), drive);
  const image = new Uint8Array(516096);
  const {display} = session;
  assert.ok(display.installHardDisk(image, 'old.img'));
  const stopped = {hardDiskRevision: () => 2, exportHardDisk: () => null};
  session.stop = stopped;
  assert.ok(display.exportHardDisk() === null);
  assert.equal(display.installHardDisk(image.slice(), 'new.img'), false);
  assert.equal(display.ejectHardDisk(), false);
  assert.equal(display.ejectDiskette(), false);
  assert.equal(session.stop, stopped);
  const edited = image.slice();
  edited[50] = 1;
  stopped.exportHardDisk = () => edited;
  assert.ok(display.installHardDisk(image, 'new.img'));
  assert.ok(display.restoreHardDisk());
  assert.equal(display.exportHardDisk(), edited);
});

test('drive changes retain even zero-filled guest writes with a revision and isolate editors', () => {
  const box = createDisketteBox();
  const drive = {current: {image: null, name: null}};
  const session = createWired386DXSession(WIRED_386DX_VGA_PC, box, drive);
  const {display} = session;
  assert.ok(display.insertDiskette(diskette(0x41), 'boot.img'));
  const blank = new Uint8Array(516096);
  session.stop = {hardDiskRevision: () => 1, exportHardDisk: () => blank};
  assert.ok(display.ejectDiskette());
  assert.equal(display.disks().hasHardDiskImage, true);
  assert.ok(display.ejectHardDisk());
  assert.equal(display.disks().previousHardDisk, 'hard-disk.img');
  const other = createWired386DXSession(WIRED_386DX_VGA_PC, box, {current: {image: null, name: null}});
  assert.equal(other.display.restoreHardDisk(), false);
  assert.ok(display.restoreHardDisk());
  assert.ok(display.exportHardDisk() === blank);
});

test('drive changes retain a stopped PC until restart can recover writes across rewiring', () => {
  const box = createDisketteBox();
  const drive = {current: {image: new Uint8Array(516096), name: 'work.img'}};
  const wire = () => createWired386DXSession(WIRED_386DX_PC, box, drive);
  const old = wire();
  const edited = drive.current.image.slice();
  edited[90] = 123;
  let stops = 0, attempts = 0, ready = false;
  old.stop = Object.assign(({silent}) => {
    assert.ok(silent);
    stops++;
  }, {
    hardDiskRevision: () => 1,
    exportHardDisk() {
      attempts++;
      if (attempts === 1) throw new Error('snapshot unavailable');
      return ready ? edited : null;
    }
  });
  assert.equal(old.finishRun(), false);
  assert.equal(old.stop, null);
  const next = wire();
  assert.equal(next.finishRun(), false);
  assert.equal(next.display.ejectHardDisk(), false);
  assert.ok(next.display.exportHardDisk() === null);
  ready = true;
  assert.ok(next.finishRun());
  assert.equal(stops, 1);
  assert.ok(next.display.exportHardDisk() === edited);
  assert.ok(next.finishRun());
  assert.equal(attempts, 5);
});

test('drive changes do not discard tracked guest writes on a fallback boot', () => {
  const box = createDisketteBox();
  const drive = {current: {image: null, name: null}};
  const session = createWired386DXSession(WIRED_386DX_VGA_PC, box, drive);
  const edited = new Uint8Array(516096);
  edited[0] = 99;
  session.stop = {hardDiskRevision: () => 1, exportHardDisk: () => edited};
  assert.ok(session.display.exportHardDisk() === edited);
  assert.equal(session.display.disks().demo, false);
});

test('drive changes keep floppy writes after IDE removal and refuse stale downloads', () => {
  const box = createDisketteBox();
  const drive = {current: {image: null, name: null}};
  const session = createWired386DXSession(WIRED_386DX_PC, box, drive);
  assert.ok(session.display.insertDiskette(diskette(0x41), 'boot.img'));
  const edited = diskette(0x42);
  const stopped = Object.assign(() => {}, {exportDiskette: () => null});
  session.stop = stopped;
  assert.equal(session.finishRun(), false);
  const next = createWired386DXSession(WIRED_386DX_PC, box, null);
  assert.ok(next.display.exportDiskette() === null);
  assert.equal(next.display.insertDiskette(diskette(0x43), 'other.img'), false);
  assert.equal(next.display.ejectDiskette(), false);
  stopped.exportDiskette = () => edited;
  assert.ok(next.display.exportDiskette() === edited);
  assert.ok(next.display.ejectDiskette());
  assert.ok(next.display.reinsertDiskette('boot.img'));
  assert.ok(box.image === edited);
});

test('drive changes after a construction fault allow boot media to be corrected', () => {
  const box = createDisketteBox();
  const session = createWired386DXSession(WIRED_386DX_PC, box, null);
  assert.ok(session.display.insertDiskette(diskette(0x41), 'boot.img'));
  session.stop = Object.assign(() => {}, {hasDiskRunner: false, exportDiskette: () => null});
  assert.ok(session.finishRun());
  assert.ok(session.display.ejectDiskette());
});

test('drive changes on legacy PCs never substitute the mounted file for a failed export', () => {
  const drive = {current: {image: new Uint8Array(516096), name: 'work.img'}};
  const session = createWired386DXSession(WIRED_386DX_PC, createDisketteBox(), drive);
  const stopped = Object.assign(() => {}, {exportHardDisk: () => null});
  session.stop = stopped;
  assert.equal(session.finishRun(), false);
  assert.ok(session.display.exportHardDisk() === null);
  const edited = drive.current.image.slice();
  edited[5] = 123;
  stopped.exportHardDisk = () => edited;
  assert.ok(session.display.exportHardDisk() === edited);
});

for (const profile of [WIRED_386DX_PC, WIRED_386DX_VGA_PC, WIRED_386DX_CGA]) {
  test(`defer hidden display slices and replay the latest ${profile} frame once`, () => {
    const session = createWired386DXSession(profile, createDisketteBox(), null);
    const document = {vcc: 5, wires: [], parts: [
      {kind: 'i80386dx_pga', params: {wired386dx: profile}},
      {kind: 'i80386dx_fixture', id: 'vga'}
    ]};
    let reads = 0, phases = 1, image = {number: 1}, halt = false;
    const snapshot = () => ({phases, cpu: {status: halt ? 'halted' : 'running'}});
    const board = {
      stepPhase() {},
      runPhases() { phases++; return snapshot(); },
      snapshot, serialPending: false,
      renderDisplay() { reads++; return image; }
    };
    const run = launch(document, {
      ...session.pictureOptions(), createCGAROM: () => new Uint8Array(1),
      createCircuitBoard: () => ({board, options: {vga: true}})
    });
    session.stop = run.stop;
    for (let i = 0; i < 10; i++) run.ticks.shift()();
    assert.equal(phases, 11);
    assert.equal(reads, 0);
    const frames = [];
    const detach = session.display.onPicture(picture => frames.push(picture));
    assert.deepEqual(frames, [image]);
    assert.equal(reads, 1);
    const second = [];
    const close = session.display.onPicture(picture => second.push(picture));
    assert.equal(reads, 1);
    run.ticks.shift()();
    assert.equal(frames.length, 1);
    image = null;
    run.ticks.shift()();
    assert.equal(frames[1], null);
    assert.deepEqual(second, frames);
    close();
    detach();
    const before = reads;
    image = {number: 2};
    run.ticks.shift()();
    halt = true;
    run.ticks.shift()();
    if (profile === WIRED_386DX_CGA) assert.equal(run.receipts.at(-1).status, 'halted');
    else run.stop();
    assert.equal(reads, before);
    const replay = [];
    session.display.onPicture(picture => replay.push(picture))();
    session.display.onPicture(picture => replay.push(picture))();
    assert.equal(reads, before + 1);
    assert.deepEqual(replay, [image, image]);
    assert.ok(session.finishRun());
    session.display.onPicture(() => assert.fail('stale frame after teardown'))();
  });
}

test('a pending PC frame survives pause and media ejection without retaining the board', () => {
  const box = createDisketteBox();
  const session = createWired386DXSession(WIRED_386DX_PC, box, null);
  const document = {vcc: 5, wires: [], parts: [{kind: 'i80386dx_pga', params: {wired386dx: WIRED_386DX_PC}}]};
  let reads = 0, phases = 1;
  const snapshot = () => ({phases, cpu: {status: 'running'}});
  const board = {
    stepPhase() {}, snapshot, serialPending: false,
    runPhases() { phases++; return snapshot(); },
    renderDisplay() { reads++; return {phases}; }
  };
  const run = launch(document, {...session.pictureOptions(), createCircuitBoard: () => ({board})});
  session.stop = run.stop;
  run.ticks.shift()();
  run.stop.pause();
  const frames = [];
  session.display.onPicture(picture => frames.push(picture))();
  assert.deepEqual(frames, [{phases: 2}]);
  run.stop.resume();
  run.ticks.shift()(); // cancelled callback
  run.ticks.shift()();
  run.stop();
  assert.equal(reads, 1);
  assert.ok(session.display.ejectDiskette());
  assert.equal(session.stop, null);
  session.display.onPicture(picture => frames.push(picture))();
  assert.deepEqual(frames, [{phases: 2}, {phases: 3}]);
  assert.equal(reads, 2);
});

test('a deferred screen fault is reported to the editor instead of throwing on mount', () => {
  const session = createWired386DXSession(WIRED_386DX_PC, createDisketteBox(), null);
  const document = {vcc: 5, wires: [], parts: [{kind: 'i80386dx_pga', params: {wired386dx: WIRED_386DX_PC}}]};
  const snapshot = () => ({phases: 2, cpu: {status: 'running'}});
  const board = {
    stepPhase() {}, snapshot, serialPending: false, runPhases: snapshot,
    renderDisplay() { throw new Error('device disconnected'); }
  };
  const run = launch(document, {...session.pictureOptions(), createCircuitBoard: () => ({board})});
  session.stop = run.stop;
  run.ticks.shift()();
  session.display.onPicture(() => assert.fail('no frame on fault'))();
  assert.equal(run.receipts.at(-1).status, 'faulted');
  assert.match(run.receipts.at(-1).error, /device disconnected/);
  assert.equal(run.stop.isActive(), false);
});

test('CGA automatic boot draws eight bands, rotates from the keyboard and halts', () => {
  const doc = createI80386DXLesson(createBoard, {profile: WIRED_386DX_PC});
  const run = launch(doc, {diskette: null});
  assert.equal(run.receipts.at(-1).error, undefined);
  run.until(() => run.receipts.at(-1).postByte === 1);
  const bands = () => {
    const {width, height, rgba} = run.picture;
    assert.deepEqual([width, height], [640, 200]);
    const pixels = new Uint32Array(rgba.buffer, rgba.byteOffset, width * height);
    return Array.from({length: 8}, (_, i) => {
      const start = i * 24 * width;
      const color = pixels[start];
      assert.ok(pixels.subarray(start, start + 24 * width).every(pixel => pixel === color));
      return color;
    });
  };
  const initial = bands();
  assert.equal(new Set(initial).size, 8);
  for (const up of [false, true]) assert.ok(run.stop.sendKey(pcScanCodes('KeyA', up)));
  run.until(() => run.receipts.at(-1).postByte === 2);
  assert.deepEqual(bands(), [...initial.slice(1), initial[0]]);
  assert.ok(run.stop.tapKey('Escape'));
  run.until(() => run.receipts.at(-1).status === 'halted');
  assert.equal(run.stop.tapKey('Enter'), false);
});

for (const [profile, adapter] of [[WIRED_386DX_PC, 'CGA'], [WIRED_386DX_VGA_PC, 'VGA']]) {
  test(adapter + ' color disk is available without Ethernet and respects same-name user media', () => {
    const box = createDisketteBox();
    const wire = () => createWired386DXSession(profile, box, null);
    const session = wire();
    const {display} = session;
    assert.equal(display.disks().demo, true);
    assert.deepEqual(box.names, []);
    const user = diskette(0x41);
    assert.ok(display.insertDiskette(user, adapter + '.img'));
    assert.equal(display.disks().demo, false);
    session.stop = {isActive: () => true};
    assert.equal(display.insertColorDemo(), false);
    assert.equal(box.image, user);
    session.stop = null;
    assert.ok(display.insertColorDemo());
    assert.equal(box.inserted, adapter + '.img (2)');
    assert.deepEqual([...box.image.slice(510, 512)], [0x55, 0xaa]);
    box.image[1024] = 123;
    assert.ok(display.ejectDiskette());
    assert.equal(display.disks().demo, true);
    assert.ok(wire().display.insertColorDemo());
    assert.equal(box.image[1024], 123);
    assert.equal(box.imageOf(adapter + '.img'), user);
    assert.equal(box.names.length, 2);
  });
}

test('drive format preflight follows the boot disk and protects live writes', needsPC, () => {
  const box = createDisketteBox();
  const session = createWired386DXSession(WIRED_386DX_PC, box);
  const {display} = session;
  const large = new Uint8Array(1474560);
  assert.ok(display.insertDiskette(large, 'large.img'));
  assert.ok(display.ejectDiskette());
  const document = createI80386DXLesson(createBoard, {profile: WIRED_386DX_PC});
  const run = launch(document, {diskette: null, startPaused: true});
  session.stop = run.stop;
  try {
    assert.equal(run.stop.floppySize, 368640);
    assert.throws(() => display.checkDiskette({size: large.length}), /360 KiB.*Stop the PC/);
    assert.throws(() => display.reinsertDiskette('large.img', true), /360 KiB.*stoppen/);
    assert.throws(() => display.insertDiskette(large, 'wrong.img'), /360 KiB/);
    assert.deepEqual(box.names, ['large.img']);
    assert.equal(box.inserted, null);
    display.checkDiskette({size: 368640});
    assert.ok(display.insertDiskette(diskette(0x41), 'small.img'));
    assert.equal(box.inserted, 'small.img');
  } finally { run.stop(); }
  assert.ok(display.reinsertDiskette('large.img'));
  assert.equal(box.inserted, 'large.img');
  assert.equal(box.imageOf('small.img')[0], diskette(0x41)[0]);
});

test('pending file reads expire on run replacement, halt and same-drive changes', () => {
  const session = createWired386DXSession(WIRED_386DX_PC, createDisketteBox());
  const {mediaVersion, insertDiskette} = session.display;
  const before = mediaVersion('diskette');
  let active = true;
  session.stop = {isActive: () => active};
  const started = mediaVersion('diskette');
  active = false;
  assert.notEqual(started, mediaVersion('diskette'));
  session.stop = null;
  const stopped = mediaVersion('diskette');
  assert.notEqual(stopped, before);
  const other = mediaVersion('hardDisk');
  insertDiskette(diskette(0x41), 'small.img');
  assert.notEqual(stopped, mediaVersion('diskette'));
  assert.equal(other, mediaVersion('hardDisk'));
});
