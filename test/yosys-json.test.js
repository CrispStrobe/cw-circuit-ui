/**
 * Yosys JSON netlist importer acceptance tests.
 *
 * The fixtures under test/fixtures/yosys are tiny Verilog designs compiled
 * with:
 *   yosys -p "read_verilog <name>.v; synth -top <name>; write_json <name>.json"
 *
 * Acceptance is NOT "parts exist": every fixture is imported, loaded through
 * the real Circuit model, and simulated in our engine over all input
 * combinations (or a clock/reset sequence for the sequential designs). The
 * expected values are written here from the Verilog intent, not derived from
 * the importer.
 *
 * @module
 */

import './_setup.js';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Circuit } from '../src/model/circuit.js';
import { importCircuit, getSupportedFormats, IMPORT_FORMATS } from '../src/importers/index.js';
import { detectFormat } from '../src/importers/detect.js';
import { importYosysJson, looksLikeYosysJson } from '../src/importers/yosys-json.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES = path.join(here, 'fixtures', 'yosys');

function fixtureText(name) {
  return readFileSync(path.join(FIXTURES, `${name}.json`), 'utf8');
}

const SETTLE_NS = 25_000_000n;

/** Load an importer result through Circuit.fromJSON and expose switches/LEDs. */
function bench(result) {
  const circuit = Circuit.fromJSON({ parts: result.parts, wires: result.wires });
  const { board } = circuit;
  const inputs = new Map(result.io.inputs.map(i => [`${i.port}:${i.bit}`, i.switchId]));
  const outputs = new Map(result.io.outputs.map(o => [`${o.port}:${o.bit}`, o.ledId]));
  let now = 0n;
  return {
    circuit,
    board,
    set(port, value, bit = 0) {
      const id = inputs.get(`${port}:${bit}`);
      assert.ok(id, `no input ${port}[${bit}]`);
      board.setControl(id, value ? 1 : 0);
    },
    settle() {
      now += SETTLE_NS; board.advanceTo(now);
      now += SETTLE_NS; board.advanceTo(now);
    },
    read(port, bit = 0) {
      const id = outputs.get(`${port}:${bit}`);
      assert.ok(id, `no output ${port}[${bit}]`);
      return board.ledBrightness(id) > 0.05;
    },
    readBus(port, width) {
      let value = 0;
      for (let bit = 0; bit < width; bit++) if (this.read(port, bit)) value |= (1 << bit);
      return value;
    },
    setBus(port, value, width) {
      for (let bit = 0; bit < width; bit++) this.set(port, (value >> bit) & 1, bit);
    },
  };
}

function importedBench(name) {
  const r = importYosysJson(fixtureText(name));
  assert.deepEqual(r.warnings, [], `${name}: import warnings`);
  assert.deepEqual(r.unmapped, [], `${name}: unmapped cells`);
  const b = bench(r);
  assert.equal(b.circuit.netlistError, null, `${name}: imported netlist must load`);
  return { r, ...b };
}

function syntheticModule(ports, cells) {
  return JSON.stringify({
    creator: 'Yosys test',
    modules: {
      top: { ports, cells },
    },
  });
}

// ── truth tables from the Verilog intent ─────────────────────────

describe('Yosys JSON importer: fixtures', () => {
  it('half_adder: sum = a ^ b, carry = a & b', () => {
    const b = importedBench('half_adder');
    for (let a = 0; a <= 1; a++) {
      for (let bb = 0; bb <= 1; bb++) {
        b.set('a', a); b.set('b', bb); b.settle();
        assert.equal(b.read('sum'), (a ^ bb) === 1, `sum(${a},${bb})`);
        assert.equal(b.read('carry'), (a & bb) === 1, `carry(${a},${bb})`);
      }
    }
  });

  it('full_adder: sum and carry-out for all 8 input combinations', () => {
    const b = importedBench('full_adder');
    for (let a = 0; a <= 1; a++) {
      for (let bb = 0; bb <= 1; bb++) {
        for (let cin = 0; cin <= 1; cin++) {
          b.set('a', a); b.set('b', bb); b.set('cin', cin); b.settle();
          const s1 = a ^ bb;
          const sum = s1 ^ cin;
          const cout = (a & bb) | (s1 & cin);
          assert.equal(b.read('sum'), sum === 1, `sum(${a},${bb},${cin})`);
          assert.equal(b.read('cout'), cout === 1, `cout(${a},${bb},${cin})`);
        }
      }
    }
  });

  it('mux2: y = s ? b : a for all 8 combinations', () => {
    const b = importedBench('mux2');
    for (let s = 0; s <= 1; s++) {
      for (let a = 0; a <= 1; a++) {
        for (let bb = 0; bb <= 1; bb++) {
          b.set('s', s); b.set('a', a); b.set('b', bb); b.settle();
          assert.equal(b.read('y'), (s ? bb : a) === 1, `mux(s=${s},a=${a},b=${bb})`);
        }
      }
    }
  });

  it('all_gates: AND/OR/NAND/NOR/XOR/XNOR/NOT truth tables', () => {
    const b = importedBench('all_gates');
    for (let a = 0; a <= 1; a++) {
      for (let bb = 0; bb <= 1; bb++) {
        b.set('a', a); b.set('b', bb); b.settle();
        assert.equal(b.read('y_and'), (a & bb) === 1, `AND(${a},${bb})`);
        assert.equal(b.read('y_or'), (a | bb) === 1, `OR(${a},${bb})`);
        assert.equal(b.read('y_nand'), !(a & bb), `NAND(${a},${bb})`);
        assert.equal(b.read('y_nor'), !(a | bb), `NOR(${a},${bb})`);
        assert.equal(b.read('y_xor'), (a ^ bb) === 1, `XOR(${a},${bb})`);
        assert.equal(b.read('y_xnor'), !(a ^ bb), `XNOR(${a},${bb})`);
        assert.equal(b.read('y_not_a'), !a, `NOT(${a})`);
      }
    }
  });

  it('seven_seg_decoder: active-high segments a..g for 0..9, blank for 10..15', () => {
    // Written bit 0..6 (a..g) from the Verilog case table.
    const SEGMENTS = [
      '1111110', '0110000', '1101101', '1111001', '0110011',
      '1011011', '1011111', '1110000', '1111111', '1111011',
      '0000000', '0000000', '0000000', '0000000', '0000000', '0000000',
    ];
    const b = importedBench('seven_seg_decoder');
    for (let value = 0; value < 16; value++) {
      b.setBus('bin', value, 4);
      b.settle();
      let got = '';
      for (let bit = 0; bit < 7; bit++) got += b.read('seg', bit) ? '1' : '0';
      assert.equal(got, SEGMENTS[value], `segments for ${value}`);
    }
  });

  it('dff_register4: rising clock captures d; d changes without an edge do not', () => {
    const b = importedBench('dff_register4');
    b.set('clk', 0);
    b.setBus('d', 0b1010, 4);
    b.settle();
    assert.equal(b.readBus('q', 4), 0, 'initial state before any clock edge');
    b.set('clk', 1); b.settle();
    assert.equal(b.readBus('q', 4), 0b1010, 'first rising edge captures 1010');
    b.setBus('d', 0b0100, 4);
    b.settle();
    assert.equal(b.readBus('q', 4), 0b1010, 'changing d while clock is high holds q');
    b.set('clk', 0); b.settle();
    b.set('clk', 1); b.settle();
    assert.equal(b.readBus('q', 4), 0b0100, 'second rising edge captures 0100');
    b.setBus('d', 0b1111, 4);
    b.set('clk', 0); b.settle();
    assert.equal(b.readBus('q', 4), 0b0100, 'falling edge does not capture');
    b.set('clk', 1); b.settle();
    assert.equal(b.readBus('q', 4), 0b1111, 'third rising edge captures 1111');
  });

  it('counter4: synchronous reset, then counts 0..15 and wraps', () => {
    const b = importedBench('counter4');
    b.set('rst', 1);
    b.set('clk', 0);
    b.settle();
    b.set('clk', 1); b.settle();
    assert.equal(b.readBus('q', 4), 0, 'reset clears q on the clock edge');
    b.set('clk', 0); b.set('rst', 0); b.settle();
    for (let step = 1; step <= 18; step++) {
      b.set('clk', 1); b.settle();
      assert.equal(b.readBus('q', 4), step & 0x0f, `count after ${step} rising edges`);
      b.set('clk', 0); b.settle();
    }
    // Reset wins over increment on a clock edge.
    b.set('rst', 1); b.set('clk', 1); b.settle();
    assert.equal(b.readBus('q', 4), 0, 'synchronous reset clears the counter');
  });

  it('sr_latch: cross-coupled NANDs set, hold, reset and hold', () => {
    const b = importedBench('sr_latch');
    b.set('s_n', 0); b.set('r_n', 1); b.settle();
    assert.deepEqual([b.read('q'), b.read('q_n')], [true, false], 'set');
    b.set('s_n', 1); b.set('r_n', 1); b.settle();
    assert.deepEqual([b.read('q'), b.read('q_n')], [true, false], 'hold after set');
    b.set('s_n', 1); b.set('r_n', 0); b.settle();
    assert.deepEqual([b.read('q'), b.read('q_n')], [false, true], 'reset');
    b.set('s_n', 1); b.set('r_n', 1); b.settle();
    assert.deepEqual([b.read('q'), b.read('q_n')], [false, true], 'hold after reset');
    b.set('s_n', 0); b.set('r_n', 1); b.settle();
    assert.deepEqual([b.read('q'), b.read('q_n')], [true, false], 'set again');
  });
});

// ── cells not present in the eight fixtures ──────────────────────

describe('Yosys JSON importer: extra internal cells', () => {
  it('$_DFF_N_ captures on the falling edge (clock inverter + 74hc74)', () => {
    const text = syntheticModule(
      {
        clk: { direction: 'input', bits: [2] },
        d: { direction: 'input', bits: [3] },
        q: { direction: 'output', bits: [4] },
      },
      {
        ff: { type: '$_DFF_N_', connections: { D: [3], C: [2], Q: [4] } },
      });
    const r = importYosysJson(text);
    assert.deepEqual(r.unmapped, []);
    assert.equal(r.packing.packages['74hc74'], 1);
    assert.equal(r.packing.packages['74hc04'], 1);
    const b = bench(r);
    b.set('clk', 1); b.set('d', 1); b.settle();
    assert.equal(b.read('q'), false, 'no capture on the rising edge');
    b.set('clk', 0); b.settle();
    assert.equal(b.read('q'), true, 'falling edge captures d=1');
    b.set('d', 0); b.settle();
    assert.equal(b.read('q'), true, 'd change while clock low holds q');
    b.set('clk', 1); b.settle();
    assert.equal(b.read('q'), true, 'rising edge does not capture');
    b.set('clk', 0); b.settle();
    assert.equal(b.read('q'), false, 'falling edge captures d=0');
  });

  it('$_SR_NN_ maps to a cross-coupled NAND latch', () => {
    const text = syntheticModule(
      {
        s_n: { direction: 'input', bits: [2] },
        r_n: { direction: 'input', bits: [3] },
        q: { direction: 'output', bits: [4] },
      },
      {
        sr: { type: '$_SR_NN_', connections: { S: [2], R: [3], Q: [4] } },
      });
    const r = importYosysJson(text);
    assert.deepEqual(r.unmapped, []);
    assert.equal(r.packing.packages['74hc00'], 1);
    const b = bench(r);
    b.set('s_n', 0); b.set('r_n', 1); b.settle();
    assert.equal(b.read('q'), true, 'set');
    b.set('s_n', 1); b.set('r_n', 1); b.settle();
    assert.equal(b.read('q'), true, 'hold');
    b.set('s_n', 1); b.set('r_n', 0); b.settle();
    assert.equal(b.read('q'), false, 'reset');
  });

  it('unknown cells are warned and put in unmapped, never silently dropped', () => {
    const text = syntheticModule(
      {
        a: { direction: 'input', bits: [2] },
        y: { direction: 'output', bits: [3] },
      },
      {
        mystery: { type: '$_MYSTERY_', connections: { A: [2], Y: [3] } },
      });
    const r = importYosysJson(text);
    assert.equal(r.unmapped.length, 1);
    assert.equal(r.unmapped[0].ref, 'mystery');
    assert.equal(r.unmapped[0].value, '$_MYSTERY_');
    assert.ok(r.warnings.some(w => /Unsupported Yosys cell \$_MYSTERY_/.test(w) && /mystery/.test(w)));
    // The I/O still imports so the user sees the rest of the circuit.
    assert.ok(r.parts.some(p => p.kind === 'switch'));
    assert.ok(r.parts.some(p => p.kind === 'led'));
  });

  it('rejects non-Yosys JSON with a named warning', () => {
    const r = importYosysJson('{"parts":[]}');
    assert.equal(r.parts.length, 0);
    assert.ok(r.warnings.some(w => /modules/.test(w)));
    assert.equal(looksLikeYosysJson('{"parts":[]}'), false);
    assert.equal(looksLikeYosysJson('not json'), false);
  });
});

// ── packing, power wiring, registration ──────────────────────────

describe('Yosys JSON importer: packing and registration', () => {
  it('packs gates into 74-series packages and reports the counts', () => {
    const half = importYosysJson(fixtureText('half_adder'));
    assert.deepEqual(half.packing.packages, { '74hc86': 1, '74hc08': 1 });
    const reg = importYosysJson(fixtureText('dff_register4'));
    assert.deepEqual(reg.packing.packages, { '74hc74': 2 });
    assert.equal(reg.packing.cells['$_DFF_P_'], 4);
    const gates = importYosysJson(fixtureText('all_gates'));
    assert.deepEqual(gates.packing.packages, {
      '74hc86': 1, '74hc04': 1, '74hc08': 1, '74hc00': 1, '74hc32': 1, '74hc02': 1,
    });
  });

  it('wires vcc and gnd on every 74-series package', () => {
    for (const name of ['half_adder', 'full_adder', 'mux2', 'counter4',
      'sr_latch', 'seven_seg_decoder', 'dff_register4', 'all_gates']) {
      const r = importYosysJson(fixtureText(name));
      const c = Circuit.fromJSON({ parts: r.parts, wires: r.wires });
      assert.equal(c.netlistError, null, `${name}: netlist loads`);
      const vcc = c.parts.find(p => p.kind === 'vcc');
      const gnd = c.parts.find(p => p.kind === 'gnd');
      for (const chip of c.parts.filter(p => /^74hc/.test(p.kind))) {
        assert.ok(c.resolvedNets.some(n => n.terminals.some(t => t.part === chip.id && t.terminal === 'vcc')
          && n.terminals.some(t => t.part === vcc.id)), `${name}/${chip.id}: vcc wired`);
        assert.ok(c.resolvedNets.some(n => n.terminals.some(t => t.part === chip.id && t.terminal === 'gnd')
          && n.terminals.some(t => t.part === gnd.id)), `${name}/${chip.id}: gnd wired`);
      }
    }
  });

  it('is registered with bilingual labels and content auto-detection', () => {
    assert.ok(getSupportedFormats().includes('yosys-json'));
    const fmt = IMPORT_FORMATS.find(f => f.id === 'yosys-json');
    assert.ok(fmt, 'menu entry exists');
    assert.ok(fmt.label && fmt.labelDe);
    const text = fixtureText('half_adder');
    assert.equal(detectFormat(text, 'whatever.json'), 'yosys-json');
    const r = importCircuit('yosys-json', text);
    assert.equal(r.parts.length, 12);
    assert.deepEqual(r.warnings, []);
  });
});
