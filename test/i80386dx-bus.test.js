import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {createWired386BusDrawing, runWired386Bus} from '../bin/wired386-bus.mjs';

const run = (experiment, options) => {
  const {solver, ...result} = runWired386Bus(experiment, options);
  return result;
};

test('all four editable bus benches have identical receipts on both solvers', () => {
  for (const experiment of ['lanes', 'pipeline', 'lock-dma', 'bs16']) {
    const drawing = JSON.parse(JSON.stringify(createWired386BusDrawing(experiment)));
    const compiled = run(experiment, {drawing});
    assert.deepEqual(compiled.errors, [], experiment);
    assert.deepEqual(run(experiment, {drawing, solver: 'reference'}), compiled, experiment);
  }
});

test('an unaligned dword reaches the expected SRAM bytes with and without NA#', () => {
  const plain = run('lanes'), pipelined = run('pipeline');
  for (const result of [plain, pipelined]) {
    assert.deepEqual(result.ram, [0xa0, 0xb1, 0xc2, 0x12, 0x34, 0x56, 0x78, 0]);
    assert.equal(result.eax, 0x78563412);
    const operands = result.transfers.filter(({kind}) => kind.startsWith('memory-'));
    assert.deepEqual(operands.slice(4).map(({kind, address, width, lanes}) => [kind, address, width, lanes]), [
      ['memory-write', 0x503, 1, [3]], ['memory-write', 0x504, 3, [0, 1, 2]],
      ['memory-read', 0x503, 1, [3]], ['memory-read', 0x504, 3, [0, 1, 2]]
    ]);
  }
  assert.deepEqual(pipelined.transfers.filter(({pipelined}) => pipelined).map(({kind, address, waits}) => [kind, address, waits]), [
    ['memory-write', 0x504, 0], ['memory-read', 0x504, 0]
  ]);
});

test('the 8237 gains HLDA after XCHG and gains it earlier when XCHG is split into unlocked MOVs', t => {
  const locked = run('lock-dma');
  const {requestPhase, grants} = locked.dma;
  const after = locked.transfers.filter(({phase}) => phase >= requestPhase);
  assert.deepEqual(after.slice(0, 5).map(({kind, address, hlda}) => [kind, address, hlda]), [
    ['memory-read', 0x503, 0], ['memory-read', 0x504, 0], ['memory-write', 0x503, 0],
    ['memory-write', 0x504, 0], ['memory-write', 0x510, 1]
  ]);
  assert.equal(after[4].master, 'dma');
  assert.equal(after[4].channel, 2);
  assert.deepEqual(grants.map(({hlda}) => hlda), [1, 0]);
  assert.ok(after[3].phase < grants[0].phase && grants[1].phase > after[4].phase);

  const directory = mkdtempSync(join(tmpdir(), 'wired386-bus-'));
  t.after(() => rmSync(directory, {recursive: true, force: true}));
  const asm = join(directory, 'unlocked.asm');
  const source = readFileSync(new URL('../docs/lessons/bus-lock-dma.asm', import.meta.url), 'utf8');
  writeFileSync(asm, source.replace('xchg ax,[0503h]', 'mov bx,[0503h]\nmov [0503h],ax\nmov ax,bx'));
  const unlocked = run('lock-dma', {asm});
  assert.equal(unlocked.fault, null);
  assert.equal(unlocked.postByte, locked.postByte);
  assert.deepEqual(unlocked.errors, ['Expected both XCHG reads and writes before HLDA, then the channel 2 write and bus release']);
  const dmaWrite = unlocked.transfers.find(({master}) => master === 'dma');
  assert.ok(unlocked.transfers.some(({kind, address, phase}) => kind === 'memory-write' && address === 0x504 && phase > dmaWrite.phase));
});

test('lifting a handshake wire identifies the floating pin and its signal', () => {
  for (const [experiment, part, pin, signal] of [
    ['lanes', 'control', 'ready_n', 'READY#'], ['pipeline', 'control', 'na_n', 'NA#'], ['lock-dma', 'dma_secondary', 'hlda', 'HLDA']
  ]) {
    const drawing = createWired386BusDrawing(experiment);
    drawing.wires = drawing.wires.filter(({from, to}) =>
      ![from, to].some(end => end.part === part && end.terminal === pin));
    const result = run(experiment, {drawing});
    assert.equal(result.fault?.code, 'FLOATING');
    assert.equal(result.fault?.signal, signal);
    assert.ok(result.errors.length > 0);
  }
});

test('a wired BS16# input changes the acknowledged data and the two byte-enable strobes', () => {
  const drawing = createWired386BusDrawing('bs16');
  const narrow = run('bs16', {drawing});
  assert.deepEqual(narrow.strobes.map(({be_n, bs16_n, dataWord}) => [be_n, bs16_n, dataWord]), [
    [[0, 0, 0, 0], 0, 0x3412], [[1, 1, 0, 0], 0, 0x7856]
  ]);
  assert.equal(narrow.transfer.value, 0x78563412);

  const strap = drawing.wires.find(({id}) => id === 'bs16_n');
  strap.from = 'inputs';
  strap.fromTerminal = 'high';
  const wide = run('bs16', {drawing});
  assert.equal(wide.strobes.length, 1);
  assert.equal(wide.strobes[0].bs16_n, 1);
  assert.equal(wide.transfer.value, 0x3412);
  assert.equal(wide.errors.length, 2);

  drawing.wires = drawing.wires.filter(({id}) => id !== 'bs16_n');
  assert.equal(run('bs16', {drawing}).fault?.signal, 'BS16#');
});
