// One reset ROM and identical guest work. Construction and reset are outside
// the timer. The functional CPU has RAM and POST callbacks, no electrical nets.
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {ExperimentalI80386} from 'cw-board/experimental/i80386.js';
import {createI80386DXBootROM, createI80386DXMemoryBoard} from 'cw-board/experimental/i80386dx-memory-board.js';

const count = Number(process.argv[2] ?? 256);
if (!Number.isInteger(count) || count < 1 || count > 8192) throw new RangeError('Choose 1 to 8192 iterations');
const rom = createI80386DXBootROM();
rom.set([
  0xb9, count & 255, count >> 8, 0x31, 0xc0, // MOV CX,count / XOR AX,AX
  0x40, 0xa3, 0x03, 0x05, 0xa1, 0x03, 0x05, // INC AX / store and reload an unaligned word
  0xe2, 0xf7, 0xe6, 0x80, 0xf4              // LOOP / OUT 80h,AL / HLT
], 0x100);
const retired = 5 + count * 4;
const memory = new Uint8Array(0x100000);
memory.set(rom, 0xf0000);
let post;
const cpu = new ExperimentalI80386({
  read: a => memory[a & 0xfffff],
  write: (a, v) => { memory[a & 0xfffff] = v; },
  outPort: (port, v) => { if (port === 128) post = v; }
}, {cpuProfile: 'strict386'});
cpu.cs = 0xf000;
cpu.segmentCaches[1].base = 0xf0000;
cpu.eip = 0xfff0;
function measure(mode, run) {
  const before = process.cpuUsage();
  const start = performance.now();
  const result = run();
  const ms = performance.now() - start;
  const used = process.cpuUsage(before);
  const cpuMs = (used.user + used.system) / 1000;
  assert.equal(result.post, count & 255);
  assert.equal(result.retired, retired);
  return {mode, ...result, ms, cpuMs, instructionsPerSecond: Math.round(retired * 1000 / ms)};
}
const results = [measure('functional', () => {
  let n = 0;
  while (!cpu.halted && n <= retired) { cpu.step(); n++; }
  assert.ok(cpu.halted);
  assert.equal(cpu.ax, count);
  return {post, retired: n};
})];
for (const mode of ['wired', 'clocked']) {
  const board = createI80386DXMemoryBoard({enabled: true, cpuPackage: 'pga132', netBackend: 'compiled', rom});
  board.stepPhase({reset: true});
  results.push(measure(mode, () => {
    let state;
    for (let i = 0; i < retired; i++) {
      state = mode === 'wired' ? board.runPhases(4096) : board.runUntilEvent(4096, {stopOnBus: false}).state;
      if (state.fault || state.cpu.status === 'halted') break;
    }
    assert.equal(state.cpu.status, 'halted');
    return {post: state.postByte, retired: state.cpu.retired, phases: state.phases};
  }));
}
assert.equal(results[1].phases, results[2].phases);
console.log(JSON.stringify({iterations: count, results}, null, 2));
