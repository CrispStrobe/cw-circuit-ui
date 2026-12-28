import './_setup.js';
import {test} from 'node:test';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {runWired386} from '../bin/wired386.mjs';
import assert from 'node:assert/strict';
import * as wiredBoard from 'cw-board/experimental/i80386dx-memory-board.js';
import {Circuit} from '../src/model/circuit.js';
import {FOOTPRINTS} from '../src/model/footprints.js';
import {
  createI80386DXLesson, createI80386DXLessonRunner, WIRED_386DX_COM1, WIRED_386DX_IRQ
} from '../src/model/i80386dx-wired-lesson.js';
import {startI80386DXLessonExecution} from '../src/model/i80386dx-lesson-execution.js';

const {
  createI80386DXMemoryBoard, createI80386DXCOM1EchoROM, createI80386DXTimerInterruptROM, createI80386DXCircuitBoard
} = wiredBoard;
const needsBuilder = {skip: typeof createI80386DXCircuitBoard !== 'function' && 'requires an engine with the drawn-circuit builder'};
const BOTTOM = 'fghij', TOP = 'edcba';
const reload = data => Circuit.fromJSON(JSON.parse(JSON.stringify(data)));

/** Rebuild a lesson through the editor with its memory chips renamed and seated. */
function breadboardLesson(profile) {
  const document = createI80386DXLesson(createI80386DXMemoryBoard, profile && {profile});
  const names = new Map(), seats = [];
  for (const part of document.parts.filter(({id}) => /^(ram|rom)\d$/.test(id))) {
    const boardId = `bb-${part.id.slice(0, 3)}`, first = 1 + Number(part.id.at(-1)) * 15;
    const leadMap = {};
    for (const [terminal, {dRow, dCol}] of Object.entries(FOOTPRINTS[part.kind].leads)) {
      leadMap[terminal] = `${dRow ? 'f' : 'e'}${first + dCol}`;
    }
    assert.equal(new Set(Object.values(leadMap)).size, 28);
    names.set(part.id, `chip-${names.size + 1}`);
    part.id = names.get(part.id);
    delete part.declName;
    seats.push([part.id, boardId, leadMap]);
  }
  const links = document.wires;
  const scene = reload({...document, wires: [], parts: [...document.parts,
    ...['bb-ram', 'bb-rom'].map(id => ({id, kind: 'breadboard', params: {size: 'full'}, terminals: [], x: 900, y: 900}))]});
  for (const seat of seats) assert.ok(scene.seatPart(...seat), `seat ${seat[0]}`);
  // A wire to a seated leg goes into the next free hole of its strip.
  const used = new Map();
  const end = ({part, terminal}) => {
    const seat = seats.find(([id]) => id === names.get(part));
    if (!seat) return {part, terminal};
    const lead = seat[2][terminal], key = `${seat[1]} ${lead}`, row = (used.get(key) ?? 0) + 1;
    used.set(key, row);
    const hole = (lead[0] === 'f' ? BOTTOM : TOP)[row] + lead.slice(1);
    assert.match(hole, /^[a-j]\d+$/);
    return {board: seat[1], hole};
  };
  for (const link of links) {
    const from = end(link.from), to = end(link.to);
    if (from.hole && to.hole && from.board === to.board) assert.ok(scene.addHoleWire(from.board, from.hole, to.hole));
    else if (from.hole && to.hole) assert.fail('no lesson wire joins two breadboards');
    else if (from.hole) assert.ok(scene.addTapWire(to.part, to.terminal, from.board, from.hole));
    else if (to.hole) assert.ok(scene.addTapWire(from.part, from.terminal, to.board, to.hole));
    else assert.ok(scene.addWire(from.part, from.terminal, to.part, to.terminal));
  }
  const loaded = reload(scene.toJSON());
  assert.equal(loaded.netlistError, null);
  return {loaded, seats};
}

function execute(document, options = {}, createCircuitBoard = createI80386DXCircuitBoard) {
  const callbacks = [], receipts = [], output = [];
  const terminal = startI80386DXLessonExecution(document, createI80386DXMemoryBoard, receipt => receipts.push(receipt), {
    createCircuitBoard, createEchoROM: createI80386DXCOM1EchoROM, createInterruptROM: createI80386DXTimerInterruptROM,
    onSerial: byte => output.push(byte), cancel: () => {},
    schedule: callback => { callbacks.push(callback); return callback; }, ...options
  });
  const flush = () => {
    for (let i = 0; callbacks.length && i < 500; i++) callbacks.shift()();
    assert.equal(callbacks.length, 0);
  };
  return {terminal, flush, output, receipts};
}

test('a stock lesson gives the same receipt through the drawn-circuit builder', needsBuilder, () => {
  const document = reload(createI80386DXLesson(createI80386DXMemoryBoard)).toJSON();
  const [stock, drawn] = [null, createI80386DXCircuitBoard].map(create => {
    const run = execute(document, {}, create);
    run.flush();
    return run.receipts;
  });
  assert.equal(stock.at(-1).status, 'halted');
  assert.deepEqual(drawn, stock);
});

test('seated and renamed chips boot from breadboard wiring, and a pulled wire faults', needsBuilder, () => {
  const {loaded} = breadboardLesson();
  const stock = execute(reload(createI80386DXLesson(createI80386DXMemoryBoard)).toJSON());
  const run = execute(loaded.toJSON());
  stock.flush();
  run.flush();
  assert.equal(run.receipts.at(-1).status, 'halted', run.receipts.at(-1).error);
  assert.deepEqual(run.receipts, stock.receipts);

  const lead = loaded.getPart('chip-5').seat.leadMap.d0;
  const strip = new RegExp(`^[${lead[0] === 'f' ? BOTTOM : TOP}]${lead.slice(1)}$`);
  const cut = loaded.wires.find(({to}) => to.board === 'bb-rom' && strip.test(to.hole));
  assert.ok(cut);
  assert.ok(loaded.removeWire(cut.id));
  const broken = execute(loaded.toJSON());
  broken.flush();
  assert.equal(broken.receipts.at(-1).status, 'faulted');
});

test('breadboarded COM1 echoes and the timer interrupt arrives', needsBuilder, () => {
  const com1 = execute(breadboardLesson(WIRED_386DX_COM1).loaded.toJSON());
  assert.equal(com1.terminal.sendSerialBytes(new TextEncoder().encode('Grüße\n')), true);
  com1.flush();
  assert.equal(new TextDecoder().decode(Uint8Array.from(com1.output)), 'Grüße\n');

  const irq = execute(breadboardLesson(WIRED_386DX_IRQ).loaded.toJSON());
  irq.flush();
  assert.equal(irq.receipts.at(-1).status, 'halted', irq.receipts.at(-1).error);
  assert.equal(irq.receipts.at(-1).irq.vector, 8);
});

test('a part without a model is named, and a host without the builder keeps the stock contract', needsBuilder, () => {
  const {loaded} = breadboardLesson();
  const document = loaded.toJSON();
  assert.throws(() => createI80386DXLessonRunner(document, createI80386DXMemoryBoard), /386DX lesson/);
  loaded.addPart('led', {}, 100, 100);
  const run = execute(loaded.toJSON());
  assert.equal(run.receipts.at(-1).status, 'faulted');
  assert.match(run.receipts.at(-1).error, /no model for ".*" \(led\)/);
});

test('the host builder gets the whole document, and only the ROM comes from the profile', () => {
  const wires = [{from: 'cpu', fromTerminal: 'H12', to: {board: 'bb1', hole: 'a1'}}];
  const document = {vcc: 5, wires, holeWires: [{boardId: 'bb1', a: 'a1', b: 'a2'}],
    parts: [{id: 'cpu', kind: 'i80386dx_pga', params: {wired386dx: WIRED_386DX_COM1}}, {id: 'bb1', kind: 'breadboard'}]};
  const rom = Uint8Array.of(1), board = {serialIn() {}, drainSerial() {}}, calls = [];
  const createBoard = () => assert.fail('the stock factory was used');
  const createCircuitBoard = (...args) => { calls.push(args); return {board}; };
  assert.equal(createI80386DXLessonRunner(document, createBoard, {createCircuitBoard, createEchoROM: () => rom}), board);
  assert.deepEqual(calls, [[document, {netBackend: 'reference', rom}]]);
  assert.throws(() => createI80386DXLessonRunner({...document, vcc: 3.3}, createBoard, {createCircuitBoard}), /5 V 386DX circuit/);
});

test('wired386 runs saved breadboard taps and rejects a cut ROM data line', t => {
  const dir = mkdtempSync(join(tmpdir(), 'bwc-taps-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  const file = join(dir, 'seated.json');
  const {loaded} = breadboardLesson();
  const drawing = loaded.toJSON();
  writeFileSync(file, JSON.stringify(drawing));
  const result = runWired386(file, {trace: '3'}, wiredBoard);
  assert.equal(result.postByte, 0x5a);
  assert.equal(result.trace[0].transfer.address, 0xfffffff0);
  assert.equal(result.phases, 135);
  assert.equal(result.jumpers, drawing.holeWires.length);
  const lead = loaded.getPart('chip-5').seat.leadMap.d0;
  const strip = new RegExp(`^[${lead[0] === 'f' ? BOTTOM : TOP}]${lead.slice(1)}$`);
  const cut = loaded.wires.find(({to}) => to.board === 'bb-rom' && strip.test(to.hole));
  assert.ok(loaded.removeWire(cut.id));
  writeFileSync(file, JSON.stringify(loaded.toJSON()));
  assert.throws(() => runWired386(file, {}, wiredBoard), /rom|signal|drive|wire|floating/i);
});
