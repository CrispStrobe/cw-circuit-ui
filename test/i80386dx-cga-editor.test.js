import './_setup.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as wiredBoard from 'cw-board/experimental/i80386dx-memory-board.js';
import {Circuit} from '../src/model/circuit.js';
import {createI80386DXLesson, createI80386DXLessonRunner, WIRED_386DX_CGA} from '../src/model/i80386dx-wired-lesson.js';
import {startI80386DXLessonExecution} from '../src/model/i80386dx-lesson-execution.js';

const {createI80386DXMemoryBoard: createBoard, createI80386DXCGARingsROM: createCGAROM, createI80386DXCircuitBoard: createCircuitBoard} = wiredBoard;
const needsCard = {skip: typeof createCGAROM !== 'function' && 'requires an engine with the wired graphics card'};

function launch(document, options = {}) {
  const ticks = [], receipts = [], pictures = [];
  const stop = startI80386DXLessonExecution(document, createBoard, receipt => receipts.push(receipt), {
    createCGAROM, createCircuitBoard, onPicture: picture => pictures.push(picture),
    schedule: tick => { ticks.push(tick); return tick; }, cancel: () => {}, ...options
  });
  return {ticks, receipts, pictures, stop, drain() {
    for (let i = 0; ticks.length && i < 200; i++) ticks.shift()();
    assert.equal(ticks.length, 0);
  }};
}

const lesson = () => Circuit.fromJSON(JSON.parse(JSON.stringify(
  createI80386DXLesson(createBoard, {profile: WIRED_386DX_CGA})))).toJSON();

test('the graphics lesson asks for a board and a ROM with the card', () => {
  const parts = [{id: 'cpu', terminals: ['B7']}];
  assert.throws(() => createI80386DXLesson(() => ({describeTopology: () => ({parts, wires: []})}), {profile: WIRED_386DX_CGA}),
    /lacks the 386DX color graphics topology/);
  const document = {vcc: 5, wires: [], parts: [{kind: 'i80386dx_pga', params: {wired386dx: WIRED_386DX_CGA}}]};
  assert.throws(() => createI80386DXLessonRunner(document, () => {}), /color graphics ROM is unavailable/);
});

test('a reloaded lesson draws its picture step by step and halts', needsCard, () => {
  const run = launch(lesson());
  run.drain();
  const {status, postByte, error} = run.receipts.at(-1);
  assert.deepEqual({status, postByte, error}, {status: 'halted', postByte: 0xc6, error: undefined});
  const lit = ({rgba}) => rgba.reduce((count, value, index) => count + ((index & 3) !== 3 && value > 0), 0);
  assert.ok(run.pictures.length > 10);
  const [middle, last] = [run.pictures[run.pictures.length >> 1], run.pictures.at(-1)];
  assert.deepEqual([last.width, last.height], [320, 200]);
  assert.ok(lit(middle) > 0 && lit(middle) < lit(last));
});

test('Stop ends the drawing, and a cut wire of the card faults', needsCard, () => {
  const stopped = launch(lesson());
  stopped.ticks.shift()();
  stopped.stop();
  const {length} = stopped.pictures;
  stopped.drain();
  assert.equal(stopped.receipts.at(-1).status, 'stopped');
  assert.equal(stopped.pictures.length, length);
  const document = lesson();
  document.wires = document.wires.filter(({from, to}) => ![from, to].some(({part, terminal}) => part === 'cga' && terminal === 'd0'));
  const cut = launch(document);
  cut.drain();
  assert.equal(cut.receipts.at(-1).status, 'faulted');
});

test('the CGA card can be inspected at reset and stopped without dispatching another frame', needsCard, () => {
  const run = launch(lesson(), {startPaused: true});
  assert.ok(run.stop.step());
  assert.equal(run.receipts.at(-1).phases, 2);
  assert.ok(run.stop.nextEvent());
  assert.equal(run.receipts.at(-1).phase.transfer.address, 0xfffffff0);
  assert.equal(run.ticks.length, 0);
  assert.ok(run.stop.resume());
  assert.ok(run.stop.pause());
  run.stop();
  const frames = run.pictures.length;
  run.drain();
  assert.equal(run.pictures.length, frames);
  assert.equal(run.receipts.at(-1).status, 'stopped');
});
