import './_setup.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import * as board from 'cw-board/experimental/i80386dx-memory-board.js';
import {runWired386} from '../bin/wired386.mjs';

const cli = fileURLToPath(new URL('../bin/bwc.mjs', import.meta.url));
function bwc(code, ...args) {
  const result = spawnSync(process.execPath, [cli, 'wired386', ...args], {encoding: 'utf8', timeout: 30000});
  if (result.error) throw result.error;
  assert.equal(result.status, code, result.stderr || result.stdout);
  return code === 2 ? result.stderr : JSON.parse(result.stdout);
}
function directory(t) {
  const dir = mkdtempSync(join(tmpdir(), 'bwc-pc-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  return dir;
}
const run = (source, opts) => runWired386(source, opts, board);

test('bwc saves an editable drawing, refuses overwrite and tests the actual POST wires', t => {
  const file = join(directory(t), 'memory.json');
  assert.equal(bwc(0, 'memory-v1', '--save', file).status, 'saved');
  assert.match(bwc(2, 'timer-irq-v1', '--save', file), /EEXIST/);
  const doc = JSON.parse(readFileSync(file, 'utf8'));
  const pins = doc.wires.flatMap(({from, to}) => [from, to]).filter(p => p.part === 'post' && /^d[01]$/.test(p.terminal));
  assert.equal(pins.length, 2);
  [pins[0].terminal, pins[1].terminal] = [pins[1].terminal, pins[0].terminal];
  writeFileSync(file, JSON.stringify(doc));
  const result = bwc(1, file, '--expect-post', '0x5a');
  assert.equal(result.postByte, 0x59);
  assert.deepEqual(result.errors, ['POST byte mismatch']);
});

test('both solvers agree on reset fetch, POST and the IRQ0 wakeup', () => {
  for (const solver of ['reference', 'compiled']) {
    const first = run('memory-v1', {solver, phases: '7', trace: '1'});
    assert.equal(first.status, 'limit');
    assert.equal(first.phases, 7);
    assert.equal(first.trace[0].transfer.address, 0xfffffff0);
    const irq = run('timer-irq-v1', {solver, 'expect-post': '134'});
    assert.equal(irq.lastVector, 8);
    assert.equal(irq.interruptCount, 1);
    assert.equal(irq.phases, 433);
    assert.deepEqual(irq.errors, []);
  }
});

test('serial echo preserves UTF-8 bytes and flags an unfinished exchange', () => {
  const serial = 'Grüße\n';
  const echo = run('com1-echo-v1', {serial});
  assert.equal(echo.status, 'echo');
  assert.deepEqual(echo.serial, [...Buffer.from(serial)]);
  assert.deepEqual(run('com1-echo-v1', {serial, phases: '2'}).errors, ['COM1 echo mismatch']);
});

test('the printer disk accepts real keys and the captured screen is a binary PPM', t => {
  const frame = join(directory(t), 'screen.ppm');
  const result = run('pc-v1', {'printer-demo': true, keys: 'KeyA,Enter,Escape', 'expect-print': 'LPT1\r\na\r\n', frame});
  assert.equal(result.status, 'halted');
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.printed, [...Buffer.from('LPT1\r\na\r\n')]);
  const ppm = readFileSync(frame);
  const header = 'P6\n640 200\n255\n';
  assert.equal(ppm.length, header.length + 640 * 200 * 3);
  assert.equal(ppm.subarray(0, header.length).toString(), header);
  assert.ok(ppm.subarray(header.length).some(value => value > 0));
});

test('interactive VGA stops after a complete frame and responds to a key', () => {
  const first = run('pc-vga-v1', {});
  assert.equal(first.status, 'frame');
  assert.equal(first.postByte, 1);
  assert.equal(first.frame.width, 320);
  const second = run('pc-vga-v1', {keys: 'Space'});
  assert.equal(second.postByte, 2);
  assert.notEqual(first.frame.sha256, second.frame.sha256);
});

test('bad flags, ambiguous media and unbounded work fail before executing', () => {
  assert.match(bwc(2, 'memory-v1', '--phases', '3', '--phases', '4'), /duplicate/);
  assert.throws(() => run('memory-v1', {phases: '20000001'}), /phases/);
  assert.throws(() => run('memory-v1', {trace: '-1'}), /trace/);
  assert.throws(() => run('memory-v1', {serial: 'A'}), /COM1/);
  assert.throws(() => run('memory-v1', {'expect-post': '256'}), /byte/);
  assert.throws(() => run('pc-v1', {'printer-demo': true, diskette: 'a.img'}), /one diskette/);
  assert.throws(() => run('pc-v1', {keys: 'Unknown'}), /key names/);
  assert.throws(() => run('pc-v1', {keys: 'Space', phases: '7'}), /before/);
  assert.throws(() => run('pc-v1', {solver: 'reference'}), /compiled/);
});

const irqSource = fileURLToPath(new URL('../docs/lessons/irq7.asm', import.meta.url));

test('the IRQ7 demo boots exactly the editable assembly and checks the printed line', async () => {
  const {assembleRaw} = await import('cw-board/i8086-asm.js');
  const {createIRQ7Diskette, createBootDiskette} = await import('../src/model/i80386dx-printer.js');
  const bytes = assembleRaw(readFileSync(irqSource, 'utf8'), 0x7c00);
  assert.deepEqual(createIRQ7Diskette(), createBootDiskette(bytes));
  const demo = bwc(0, 'pc-v1', '--printer-irq7');
  assert.equal(demo.status, 'halted');
  assert.equal(demo.postByte, 0x77);
  assert.equal(demo.lastVector, 15);
  assert.deepEqual(demo.printed, [...Buffer.from('IRQ7\r\n')]);
  const rebuilt = bwc(0, 'pc-v1', '--boot-asm', irqSource, '--expect-post', '119');
  assert.deepEqual(rebuilt, demo);
});

test('boot assembly uses the supplied program and rejects missing, empty and oversized input', t => {
  const file = join(directory(t), 'boot.asm');
  writeFileSync(file, 'cli\nmov al,0abh\nout 80h,al\nhlt\n');
  const result = bwc(0, 'pc-vga-v1', '--boot-asm', file, '--expect-post', '0xab');
  assert.equal(result.status, 'halted');
  assert.equal(result.postByte, 0xab);
  writeFileSync(file, '; empty\n');
  assert.match(bwc(2, 'pc-v1', '--boot-asm', file), /1 to 510 bytes/);
  writeFileSync(file, 'db ' + Array(511).fill('1').join(','));
  assert.match(bwc(2, 'pc-v1', '--boot-asm', file), /1 to 510 bytes/);
  writeFileSync(file, ' '.repeat(65537));
  assert.match(bwc(2, 'pc-v1', '--boot-asm', file), /64 KiB/);
  assert.match(bwc(2, 'pc-v1', '--boot-asm'), /needs a value/);
});

test('printer demos and user media are mutually exclusive', () => {
  for (const other of [{'printer-demo': true}, {diskette: 'a.img'}, {'boot-asm': irqSource}]) {
    assert.throws(() => run('pc-v1', {'printer-irq7': true, ...other}), /one diskette/);
  }
  assert.throws(() => run('memory-v1', {'printer-irq7': true}), /PC lesson/);
  assert.deepEqual(run('pc-vga-v1', {'printer-irq7': true, phases: '25'}).errors, []);
});

test('the guest reports unavailable paper and an offline printer on the PC screen', () => {
  for (const printer of ['offline', 'empty']) {
    const result = run('pc-v1', {printer, 'printer-irq7': true, 'expect-post': '0xe2', 'expect-print': ''});
    assert.equal(result.status, 'halted');
    assert.deepEqual(result.errors, []);
    assert.match(Buffer.from(result.serial).toString(), /Printer busy/);
  }
  assert.throws(() => run('pc-v1', {printer: 'off'}), /online, offline or empty/);
});

test('accelerated and clock-stepped wiring agree including timer wakeup and the exact halt phase', () => {
  for (const profile of ['memory-v1', 'timer-irq-v1']) {
    const fast = run(profile, {mode: 'wired'});
    const slow = run(profile, {mode: 'clocked'});
    assert.equal(slow.mode, 'clocked');
    assert.equal(slow.status, 'halted');
    assert.deepEqual({...slow, mode: 'wired'}, fast);
  }
  assert.throws(() => run('memory-v1', {mode: 'functional'}), /wired or clocked/);
});

test('clock-stepped frames keep manual bus tracing and yield at peripheral edges', async () => {
  const {advanceWired386DX} = await import('../src/model/i80386dx-clock.js');
  const log = [];
  const runner = {runUntilEvent: (...args) => { log.push(args); return {state: {phases: 4}, reason: 'irq'}; }};
  const edge = advanceWired386DX(runner, null, 50000, undefined, true);
  assert.equal(edge.reason, 'irq');
  advanceWired386DX(runner, 1, 200, undefined, true);
  advanceWired386DX(runner, null, 12, undefined, true);
  assert.deepEqual(log, [[1024, {stopOnBus: false}], [1], [12, {stopOnBus: false}]]);
});

test('bwc saves a physical NE2000 and refuses to retrofit a saved PC', t => {
  const file = join(directory(t), 'lan.json');
  assert.equal(bwc(0, 'pc-vga-v1', '--ne2000', '--save', file).status, 'saved');
  const doc = JSON.parse(readFileSync(file, 'utf8'));
  assert.ok(doc.parts.some(p => p.id === 'lan' && p.params.pins.includes('lan_irq')));
  assert.ok(doc.wires.some(w => w.from.part === 'lan' && w.from.terminal === 'lan_irq'));
  assert.throws(() => run(file, {ne2000: true}), /saved drawing/);
  assert.throws(() => run('memory-v1', {ne2000: true}), /PC lesson/);
  assert.throws(() => run('pc-v1', {unplugged: true}), /NE2000/);
});

test('the offline demo reports the missing peer with the Ethernet cable unplugged', () => {
  const result = run('pc-v1', {'network-demo': true, unplugged: true});
  assert.equal(result.status, 'halted');
  assert.equal(result.postByte, 0xe2);
  assert.equal(result.ethernet.connected, false);
  assert.equal(result.ethernet.received, 0);
  assert.deepEqual(result.errors, []);
});

test('cable events split traced and clocked slices at the same guest phases', () => {
  for (const mode of ['wired', 'clocked']) {
    const result = run('pc-vga-v1', {mode, ne2000: true, 'cable-at': '1,4,9', phases: '10', trace: '1'});
    assert.deepEqual(result.cable, [
      {phase: 1, connected: false, sent: 0, received: 0},
      {phase: 4, connected: true, sent: 0, received: 0},
      {phase: 9, connected: false, sent: 0, received: 0}
    ]);
    assert.equal(result.phases, 10);
    assert.equal(result.ethernet.connected, false);
    assert.deepEqual(result.errors, []);
  }
});

test('the CLI reconnects before transmit and retains the reply after a later disconnect', () => {
  const result = bwc(0, 'pc-v1', '--network-demo', '--unplugged', '--cable-at', '1,220000');
  assert.equal(result.postByte, 0x6e);
  assert.deepEqual(result.cable[1], {phase: 220000, connected: false, sent: 1, received: 1});
  assert.equal(result.ethernet.connected, false);
});

test('cable changes after a terminal halt fail the CLI expectation', () => {
  const result = run('pc-v1', {'network-demo': true, 'cable-at': '19000000'});
  assert.deepEqual(result.errors, ['Ethernet cable change still pending']);
  assert.deepEqual(result.cable, []);
});

test('cable schedules require a card and increasing phases inside the capture', () => {
  assert.throws(() => run('pc-v1', {'cable-at': '1'}), /NE2000/);
  for (const times of ['0', '10', '1.5', '2,2', '4,3', '2,']) {
    assert.throws(() => run('pc-v1', {ne2000: true, phases: '10', 'cable-at': times}), /cable-at/);
  }
});

test('a failed Ethernet run releases the attached card', () => {
  let closed = false;
  const network = {
    connectWired386DXNetwork() {
      return {
        setConnected() { throw new Error('test cable failure'); },
        close() { closed = true; }
      };
    }
  };
  assert.throws(() => runWired386('pc-vga-v1', {ne2000: true, 'cable-at': '1'}, board, null, network), /test cable failure/);
  assert.equal(closed, true);
});
