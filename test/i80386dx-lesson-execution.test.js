import './_setup.js';
import {advanceWired386DX} from '../src/model/i80386dx-clock.js';

import {
  createI80386DXCOM1EchoROM, createI80386DXMemoryBoard
} from 'cw-board/experimental/i80386dx-memory-board.js';
import * as wiredBoard from 'cw-board/experimental/i80386dx-memory-board.js';
import {Circuit} from '../src/model/circuit.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {startI80386DXLessonExecution, wired386DXCircuitKey} from '../src/model/i80386dx-lesson-execution.js';
import {
  createI80386DXLesson, isI80386DXLesson, WIRED_386DX_COM1, WIRED_386DX_IRQ
} from '../src/model/i80386dx-wired-lesson.js';

const manifest = [{id: 'cpu', terminals: ['H12']}, {id: 'post', terminals: ['d0']}];
const wires = [{from: 'cpu', fromTerminal: 'H12', to: 'post', toTerminal: 'd0'}];

function harness({haltAt = 135} = {}) {
  const options = {schedule: callback => { callbacks.push(callback); return callback; }, cancel: () => {}};
  const callbacks = [];
  const receipts = [];
  const document = createI80386DXLesson(() => ({describeTopology: () => ({parts: manifest, wires})}));
  const factory = ({cpuPackage, editWires, netBackend}) => {
    assert.equal(cpuPackage, 'pga132');
    assert.equal(netBackend, 'compiled');
    const authored = editWires(wires, manifest);
    let phases = 0;
    const snapshot = () => ({
      phases,
      cpu: {status: phases === haltAt ? 'halted' : 'running'},
      postByte: phases === haltAt ? 0x5a : null,
    });
    return {
      stepPhase({reset}) { assert.equal(reset, true); phases = 1; },
      snapshot,
      runPhases(budget) {
        assert.ok(budget <= 16);
        if (!authored.length) throw new Error('FLOATING: cpu.h12');
        phases = Math.min(haltAt, phases + budget);
        return snapshot();
      }
    };
  };
  return {
    document, receipts,
    start: () => startI80386DXLessonExecution(document, factory, receipt => receipts.push(receipt), options),
    tick: () => callbacks.shift()(),
    drain() {
      for (let i = 0; callbacks.length && i < 50; i++) callbacks.shift()();
      assert.equal(callbacks.length, 0);
    }
  };
}

test('editor execution yields between bounded batches and publishes actual POST at halt', () => {
  const run = harness();
  run.start();
  run.tick();
  assert.equal(run.receipts.at(-1).status, 'running');
  run.drain();
  assert.deepEqual(run.receipts.at(-1), {status: 'halted', phases: 135, postByte: 0x5a, error: undefined});
  run.start();
  assert.equal(run.receipts.at(-1).postByte, null);
  run.drain();
  assert.equal(run.receipts.at(-1).phases, 135);
});

test('Stop and silent replacement ignore callbacks left in the queue', () => {
  const run = harness();
  const stop = run.start();
  run.tick();
  stop();
  run.drain();
  assert.equal(run.receipts.at(-1).status, 'stopped');
  assert.equal(run.receipts.at(-1).phases, 17);
  const abandon = run.start();
  const restarted = run.receipts.length;
  abandon({silent: true});
  run.drain();
  assert.equal(run.receipts.length, restarted);
});

test('cut wires and exhausted budgets surface faults in the editor receipt', () => {
  const broken = harness();
  broken.document.wires = [];
  broken.start();
  broken.drain();
  assert.equal(broken.receipts.at(-1).error, 'FLOATING: cpu.h12');
  const stalled = harness({haltAt: Infinity});
  stalled.start();
  stalled.drain();
  assert.equal(stalled.receipts.at(-1).status, 'faulted');
  assert.equal(stalled.receipts.at(-1).phases, 512);
});

test('a bare PGA package keeps normal Run ownership, and an incomplete lesson keeps wired ownership', () => {
  const {document} = harness();
  assert.equal(isI80386DXLesson([{kind: 'i80386dx_pga'}]), false);
  assert.equal(isI80386DXLesson(document.parts), true);
  assert.equal(isI80386DXLesson(document.parts.slice(1)), true);
});

test('only a change of the circuit itself ends a run', () => {
  const lesson = createI80386DXLesson(createI80386DXMemoryBoard);
  const key = edit => {
    const document = structuredClone(lesson);
    edit?.(document);
    return wired386DXCircuitKey(document);
  };
  const same = key();
  assert.equal(key(({parts}) => Object.assign(parts[0], {x: 5, y: 6, rotation: 90, declName: 'Mine'})), same);
  assert.equal(key(({wires}) => { wires[0].color = '#fff'; }), same);
  assert.notEqual(key(({wires}) => wires.pop()), same);
  assert.notEqual(key(({parts}) => { parts[0].params = {...parts[0].params, role: 'other'}; }), same);
  assert.notEqual(key(({parts}) => { parts[0].seat = {board: 'bb'}; }), same);
});

test('the editor routes the canvas, host Run tokens and global controls through the wired hook', () => {
  const source = readFileSync(new URL('../src/components/CircuitDesigner.jsx', import.meta.url), 'utf8');
  assert.match(source, /useWired386DXLesson\(circuit, rev, externalBoard, createWired386DXBoard,\s*createWired386DXEchoROM, createWired386DXInterruptROM, createWired386DXCircuitBoard, createWired386DXCGAROM\)/);
  assert.match(source, /lastRunToken\.current = runToken;\s+if \(setWired386DXRunning\(true\)\) return;/);
  assert.match(source, /lastStopToken\.current = stopToken;\s+if \(setWired386DXRunning\(false\)\) return;/);
  assert.match(source, /if \(live\.setWired386DXRunning\(true\)\) return;/);
  assert.match(source, /if \(liveRef\.current\.setWired386DXRunning\(false\)\) return;/);
  assert.match(source, /if \(setWired386DXRunning\(nextMode === 'simulate'\)\) return;/);
  assert.match(source, /if \(hasExternalBoard \|\| wired386DX\.ownsRun\) return;/);
});


test('the installed Board boots from a reloaded editor document and reports a cut ROM wire', async () => {
  const document = createI80386DXLesson(createI80386DXMemoryBoard);
  const scene = Circuit.fromJSON(JSON.parse(JSON.stringify(document)));
  assert.equal(scene.netlistError, null);
  const run = () => new Promise(resolve => {
    startI80386DXLessonExecution(scene.toJSON(), createI80386DXMemoryBoard, receipt => {
      if (receipt.status !== 'running') resolve(receipt);
    });
  });
  assert.deepEqual(await run(), {status: 'halted', phases: 135, postByte: 0x5a, error: undefined});

  const romData = scene.wires.find(({from, to}) =>
    from.part === 'cpu' && from.terminal === 'H12' && to.part === 'rom0' && to.terminal === 'd0');
  assert.ok(romData);
  scene.removeWire(romData.id);
  const fault = await run();
  assert.equal(fault.status, 'faulted');
  assert.match(fault.error, /FLOATING: cpu\.h12/);
});


test('the pinned Board echoes UTF-8 after a Circuit document reload and faults on a cut COM1 wire', () => {
  const document = createI80386DXLesson(createI80386DXMemoryBoard, {profile: WIRED_386DX_COM1});
  const reload = data => Circuit.fromJSON(JSON.parse(JSON.stringify(data)));
  const scene = reload(reload(document).toJSON());
  assert.equal(scene.netlistError, null);
  assert.deepEqual(scene.wires.map(({from, to}) => [from, to]), document.wires.map(({from, to}) => [from, to]));

  const callbacks = [];
  const output = [];
  const receipts = [];
  const run = () => startI80386DXLessonExecution(
    scene.toJSON(), createI80386DXMemoryBoard, receipt => receipts.push(receipt), {
      createEchoROM: createI80386DXCOM1EchoROM,
      onSerial: byte => output.push(byte),
      schedule: callback => { callbacks.push(callback); return callback; },
      cancel: () => {}
    });
  const flush = () => {
    for (let i = 0; callbacks.length && i < 500; i++) callbacks.shift()();
    assert.equal(callbacks.length, 0);
  };

  const terminal = run();
  assert.equal(callbacks.length, 0);
  assert.equal(terminal.sendSerialBytes(new TextEncoder().encode('Grüße\n')), true);
  flush();
  assert.equal(new TextDecoder().decode(Uint8Array.from(output)), 'Grüße\n');
  assert.equal(terminal.sendSerial(0x41), true);
  terminal();
  flush();
  assert.equal(new TextDecoder().decode(Uint8Array.from(output)), 'Grüße\n');
  assert.equal(receipts.at(-1).status, 'stopped');
  assert.equal(terminal.sendSerial(0x42), false);

  const data = scene.wires.find(({to}) => to.part === 'com1' && to.terminal === 'd0');
  assert.ok(data);
  assert.ok(scene.removeWire(data.id));
  const disconnected = run();
  assert.equal(disconnected.sendSerial(0x41), true);
  flush();
  assert.equal(receipts.at(-1).status, 'faulted');
  assert.match(receipts.at(-1).error, /FLOATING: com1\.d0/);
  assert.equal(new TextDecoder().decode(Uint8Array.from(output)), 'Grüße\n');
});

test('the installed IRQ Board reaches the handler after a Circuit reload and faults with INTR grounded',
  {skip: typeof wiredBoard.createI80386DXTimerInterruptROM !== 'function' && 'requires the IRQ Board candidate'}, () => {
    const document = createI80386DXLesson(createI80386DXMemoryBoard, {profile: WIRED_386DX_IRQ});
    const reload = data => Circuit.fromJSON(JSON.parse(JSON.stringify(data)));
    const scene = reload(reload(document).toJSON());
    assert.equal(scene.netlistError, null);
    assert.deepEqual(scene.wires.map(({from, to}) => [from, to]), document.wires.map(({from, to}) => [from, to]));

    const run = data => {
      const callbacks = [], receipts = [];
      startI80386DXLessonExecution(data, createI80386DXMemoryBoard, receipt => receipts.push(receipt), {
        createInterruptROM: wiredBoard.createI80386DXTimerInterruptROM,
        schedule: callback => { callbacks.push(callback); return callback; }
      });
      for (let i = 0; callbacks.length && i < 40; i++) callbacks.shift()();
      assert.equal(callbacks.length, 0);
      return receipts;
    };

    const receipts = run(scene.toJSON());
    assert.ok(receipts.some(receipt => receipt.status === 'running' && receipt.irq.waiting));
    const completed = receipts.at(-1);
    assert.equal(completed.status, 'halted');
    assert.equal(completed.postByte, 0x86);
    assert.deepEqual(completed.irq, {waiting: false, count: 1, vector: 8, pending: 0, inService: 0});

    const changed = scene.toJSON();
    const intr = changed.wires.find(({from, to}) => from.part === 'pic' && from.terminal === 'int' && to.part === 'cpu');
    assert.ok(intr);
    intr.from = {part: 'inputs', terminal: 'gnd'};
    const grounded = run(reload(changed).toJSON()).at(-1);
    assert.equal(grounded.status, 'faulted');
    assert.equal(grounded.postByte, null);
    assert.match(grounded.error, /did not receive a timer interrupt/);
  });

test('supply, jumpers and string terminal changes invalidate execution, cosmetic edits do not', () => {
  const jump = {boardId: 'bb1', a: 'a1', b: 'b2', color: 'red'};
  const circuit = {vcc: 5, parts: [], wires, holeWires: () => [jump]};
  const key = wired386DXCircuitKey(circuit);
  const changed = patch => wired386DXCircuitKey({...circuit, ...patch});
  assert.equal(changed({holeWires: [{...jump, color: 'blue'}]}), key);
  assert.notEqual(changed({vcc: 3.3}), key);
  assert.notEqual(changed({holeWires: []}), key);
  assert.notEqual(changed({holeWires: [{...jump, b: 'b3'}]}), key);
  assert.notEqual(changed({holeWires: [{...jump, boardId: 'bb2'}]}), key);
  assert.notEqual(changed({wires: [{...wires[0], fromTerminal: 'H13'}]}), key);
});

test('pause owns the outstanding callback even after resume and a paused Stop is final', () => {
  const run = harness();
  const control = run.start();
  assert.equal(control.step(), false);
  assert.equal(control.pause(), true);
  assert.equal(control.pause(), false);
  assert.equal(control.isRunning(), false);
  assert.equal(control.isActive(), true);
  assert.equal(run.receipts.at(-1).phases, 1);
  assert.equal(control.resume(), true);
  assert.equal(control.resume(), false);
  run.tick(); // the cancelled tick must not take the new ticket
  control.pause();
  assert.equal(run.receipts.at(-1).phases, 1);
  control.resume();
  run.tick(); // another cancelled tick
  run.tick();
  control.pause();
  assert.equal(run.receipts.at(-1).phases, 17);
  control();
  run.drain();
  assert.equal(run.receipts.at(-1).status, 'stopped');
  assert.equal(control.resume(), false);
  assert.equal(control.nextEvent(), false);
  assert.equal(control.isActive(), false);
});

function clockedLesson(profile, options = {}) {
  const doc = createI80386DXLesson(createI80386DXMemoryBoard, {profile});
  const circuit = Circuit.fromJSON(JSON.parse(JSON.stringify(doc)));
  const ticks = [], receipts = [], output = [];
  const control = startI80386DXLessonExecution(circuit.toJSON(), createI80386DXMemoryBoard,
    value => receipts.push(value), {
      schedule: tick => { ticks.push(tick); return tick; }, cancel: () => {},
      startPaused: true, createCircuitBoard: wiredBoard.createI80386DXCircuitBoard,
      createInterruptROM: wiredBoard.createI80386DXTimerInterruptROM,
      createEchoROM: createI80386DXCOM1EchoROM, onSerial: byte => output.push(byte), ...options
    });
  const last = () => receipts.at(-1);
  const drain = () => {
    for (let n = 0; ticks.length && n < 100; n++) ticks.shift()();
    assert.equal(ticks.length, 0);
  };
  return {control, ticks, receipts, output, last, drain};
}

for (const netBackend of ['compiled', 'reference']) {
  test(`memory single phases, next transfer and Run agree on the ${netBackend} circuit`, () => {
    const {control, ticks, last} = clockedLesson(undefined, {netBackend,
      createCircuitBoard(document, options) {
        assert.equal(options.netBackend, netBackend);
        return wiredBoard.createI80386DXCircuitBoard(document, options);
      }
    });
    assert.equal(ticks.length, 0);
    assert.equal(last().status, 'paused');
    assert.equal(last().phases, 1);
    assert.equal(control.nextEvent(), true);
    assert.equal(last().phase.reason, 'bus');
    const read = last().phase.transfer;
    assert.deepEqual([read.kind, read.address, read.width, read.value], ['code-read', 0xfffffff0, 1, 0xea]);
    assert.ok(last().phases > 2);
    while (last().status === 'paused' && last().phases < 512) {
      const before = last().phases;
      assert.equal(control.step(), true);
      assert.equal(last().phases, before + 1);
    }
    const {status, phases, postByte, phase} = last();
    assert.equal(status, 'halted');
    assert.deepEqual([phases, postByte, phase.retired], [135, 0x5a, 7]);
    assert.equal(ticks.length, 0);
    assert.equal(control.step(), false);
    const batch = clockedLesson(undefined, {netBackend, startPaused: false});
    batch.drain();
    assert.deepEqual(batch.last(), {status, phases, postByte, error: undefined});
  });

  test(`IRQ0 crosses HLT and reaches the same vector after event stepping on ${netBackend}`, () => {
    const {control, receipts, last, drain} = clockedLesson(WIRED_386DX_IRQ, {netBackend});
    for (let i = 0; i < 512 && !last().irq?.vector && last().status === 'paused'; i++) control.nextEvent();
    assert.ok(receipts.some(r => r.phase?.transfer?.kind === 'interrupt-acknowledge'));
    assert.ok(receipts.some(r => r.phase?.reason === 'irq'));
    assert.ok(receipts.some(r => r.phase?.pit && r.phase.pic));
    assert.equal(last().irq.vector, 8);
    assert.ok(control.resume());
    drain();
    assert.deepEqual([last().status, last().phases, last().postByte, last().irq.count], ['halted', 433, 0x86, 1]);
  });
}

test('COM1 queues input while paused and steps without injecting phantom bytes', () => {
  const {control, ticks, last, output, drain} = clockedLesson(WIRED_386DX_COM1);
  for (let i = 0; i < 12; i++) control.step();
  assert.equal(last().phases, 13);
  assert.deepEqual(output, []);
  assert.ok(control.sendSerialBytes(Uint8Array.of(0x41, 0x42)));
  assert.equal(ticks.length, 0);
  for (let i = 0; i < 512 && !output.length; i++) control.nextEvent();
  assert.deepEqual(output, [0x41]);
  assert.ok(control.resume());
  drain();
  assert.deepEqual(output, [0x41, 0x42]);
  control.pause();
  control({silent: true});
  assert.equal(control.sendSerial(0x43), false);
});

test('the trace retains the last sixteen manual events and never bridges an unobserved batch', () => {
  const {control, last, receipts, ticks} = clockedLesson(WIRED_386DX_IRQ);
  for (let i = 0; i < 20; i++) assert.ok(control.nextEvent());
  const steps = receipts.slice(1);
  assert.equal(steps[0].phase.trace.length, 1);
  assert.equal(last().phase.trace.length, 16);
  assert.deepEqual(last().phase.trace.map(e => e.phase), steps.slice(-16).map(s => s.phases));
  assert.equal(last().phase.trace.at(-1).transfer, last().phase.transfer);
  assert.ok(control.resume());
  ticks.shift()();
  assert.ok(control.pause());
  assert.deepEqual(last().phase.trace, []);
  control();
});

test('executing batches uses the returned snapshot without rereading the entire board', () => {
  let snapshots = 0;
  const {drain, last} = clockedLesson(undefined, {
    startPaused: false,
    createCircuitBoard(document, options) {
      const result = wiredBoard.createI80386DXCircuitBoard(document, options);
      const {snapshot} = result.board;
      result.board.snapshot = () => { snapshots++; return snapshot(); };
      return result;
    }
  });
  drain();
  assert.equal(last().postByte, 0x5a);
  assert.equal(snapshots, 1);
});

test('scheduled frames yield on time with one board snapshot', () => {
  const calls = [];
  let phases = 0, snapshots = 0, now = 0;
  const runner = {
    advancePhases(budget) {
      calls.push(budget);
      phases += budget;
      now += 5;
      return budget;
    },
    snapshot() {
      snapshots++;
      return {phases, cpu: {status: 'running'}};
    },
    runPhases() { assert.fail('an intermediate chunk must not take a snapshot'); }
  };
  const {state} = advanceWired386DX(runner, 0, 100000, () => now);
  assert.deepEqual(calls, [1024, 512, 256]);
  assert.equal(snapshots, 1);
  assert.equal(state.phases, 1792);
});

test('scheduled frames stop after a short phase count and preserve older board paths', () => {
  const halt = {phases: 62, cpu: {status: 'halted', eflags: 0}};
  let calls = 0;
  const runner = {
    advancePhases(budget) {
      assert.equal(budget, 1024);
      calls++;
      return 61;
    },
    runPhases(budget) {
      assert.equal(budget, 8192);
      return halt;
    },
    runUntilEvent(budget) {
      return {budget, state: halt};
    },
    snapshot: () => halt
  };
  assert.equal(advanceWired386DX(runner, 0, 8192, () => 0).state, halt);
  assert.equal(advanceWired386DX(runner, 0, 8192).state, halt);
  assert.equal(advanceWired386DX(runner, 1, 8192, () => 0).budget, 1);
  assert.equal(advanceWired386DX(runner, 0, 8192, () => 0, true).budget, 1024);
  assert.equal(calls, 1);
  const old = {runPhases: () => halt};
  assert.equal(advanceWired386DX(old, 0, 8192, () => 0).state, halt);
});

test('pasted UTF-8 reaches the same COM1 phase as individually sampled UART output', () => {
  const bytes = new TextEncoder().encode('Grüße, wired DX\n');
  const run = batched => {
    const ticks = [], output = [];
    let board;
    const doc = createI80386DXLesson(createI80386DXMemoryBoard, {profile: WIRED_386DX_COM1});
    const stop = startI80386DXLessonExecution(doc, options => {
      board = createI80386DXMemoryBoard(options);
      if (!batched) board.runWhileSerialQuiet = undefined;
      return board;
    }, () => {}, {
      createEchoROM: createI80386DXCOM1EchoROM, workNow: () => 0,
      onSerial: byte => output.push(byte), schedule: cb => ticks.push(cb), cancel() {}
    });
    let count = 0;
    assert.ok(stop.sendSerialBytes(bytes));
    while (ticks.length && count < 500) {
      count++;
      ticks.shift()();
    }
    assert.equal(ticks.length, 0);
    assert.deepEqual(output, [...bytes]);
    stop();
    return {count, state: board.snapshot()};
  };
  const sampled = run(false);
  const batched = run(true);
  assert.deepEqual(batched.state, sampled.state);
  assert.equal(batched.count, 2);
  assert.ok(batched.count < sampled.count);
});
