/** Exercise the slow path on edited PC wiring outside the routine unit suite. */
import assert from 'node:assert/strict';
import '../test/_setup.js';
import {createI80386DXMemoryBoard, createI80386DXCircuitBoard} from 'cw-board/experimental/i80386dx-memory-board.js';
import {Circuit} from '../src/model/circuit.js';
import {createI80386DXLesson, WIRED_386DX_PC} from '../src/model/i80386dx-wired-lesson.js';
import {startI80386DXLessonExecution} from '../src/model/i80386dx-lesson-execution.js';
import {createIRQ7Diskette, createPrinterDiskette} from '../src/model/i80386dx-printer.js';

const expected = [...Buffer.from('LPT1\r\na\r\n')];
for (const mode of ['stock', 'cut', 'crossed']) {
  const drawing = createI80386DXLesson(createI80386DXMemoryBoard, {profile: WIRED_386DX_PC});
  if (mode === 'cut') {
    const count = drawing.wires.length;
    drawing.wires = drawing.wires.filter(({to}) => to.part !== 'printer' || to.terminal !== 'strobe_n');
    assert.equal(drawing.wires.length, count - 1);
  } else if (mode === 'crossed') {
    for (const {to} of drawing.wires) {
      if (to.part === 'printer' && ['pd0', 'pd1'].includes(to.terminal)) {
        to.terminal = to.terminal === 'pd0' ? 'pd1' : 'pd0';
      }
    }
  }
  const doc = Circuit.fromJSON(JSON.parse(JSON.stringify(drawing))).toJSON();
  const output = [], frames = [];
  let time = 0, receipt;
  const control = startI80386DXLessonExecution(doc, createI80386DXMemoryBoard, r => { receipt = r; }, {
    createCircuitBoard: createI80386DXCircuitBoard,
    diskette: createPrinterDiskette(), onPrint: bytes => output.push(...bytes),
    now: () => time += 50, schedule: fn => frames.push(fn), cancel: () => {}
  });
  for (let frame = 0; frame < 16 && control.isRunning(); frame++) {
    frames.shift()();
    if (frame === 3) {
      // Make and break A, Enter and Escape through the keyboard controller.
      for (const code of [0x1e, 0x9e, 0x1c, 0x9c, 0x01, 0x81]) assert.ok(control.sendKey([code]));
    }
  }
  assert.equal(receipt.status, 'halted', JSON.stringify(receipt));
  const cross = byte => (byte & 0xfc) | ((byte & 1) << 1) | ((byte & 2) >> 1);
  assert.deepEqual(output, mode === 'cut' ? [] : mode === 'crossed' ? expected.map(cross) : expected);
  console.log(mode, receipt.phases, 'phases, printer bytes', JSON.stringify(output));
}

// The interrupt handler waits for the next ACK before sending another byte.
// Keep the disk identical and change only one connection in each drawing.
for (const [signal, post, line] of [
  ['irq7', 0xe0, ''], ['strobe_n', 0xe1, ''], ['ack_n', 0xe1, 'I']
]) {
  const drawing = createI80386DXLesson(createI80386DXMemoryBoard, {profile: WIRED_386DX_PC});
  const wire = drawing.wires.find(({from}) => from.terminal === signal);
  assert.ok(wire);
  if (signal === 'irq7') wire.from = {part: 'inputs', terminal: 'gnd'};
  else drawing.wires.splice(drawing.wires.indexOf(wire), 1);
  const doc = Circuit.fromJSON(JSON.parse(JSON.stringify(drawing))).toJSON();
  const frames = [], bytes = [];
  let time = 0, receipt;
  const control = startI80386DXLessonExecution(doc, createI80386DXMemoryBoard, r => { receipt = r; }, {
    createCircuitBoard: createI80386DXCircuitBoard,
    diskette: createIRQ7Diskette(), onPrint: chunk => bytes.push(...chunk),
    now: () => time += 50, schedule: fn => frames.push(fn), cancel: () => {}
  });
  for (let frame = 0; frame < 16 && control.isRunning(); frame++) frames.shift()();
  assert.equal(receipt.status, 'halted', JSON.stringify(receipt));
  assert.equal(receipt.postByte, post, signal);
  assert.deepEqual(bytes, [...Buffer.from(line)], signal);
  console.log(signal, 'POST', post.toString(16), 'printer bytes', JSON.stringify(bytes));
}
