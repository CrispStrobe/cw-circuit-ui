/**
 * Logisim (.circ) importer acceptance tests.
 *
 * The fixtures under test/fixtures/logisim are hand-written and small enough
 * to check by eye; each one's comment says what it draws and which geometry
 * rule it exercises. Every expected truth table below was also produced by
 * the released Logisim-evolution 5.1.0 running the same file headless
 * (`-tty table`), so the tables are Logisim's answers, not the importer's.
 *
 * Acceptance is NOT "parts exist": the logic fixtures are imported, loaded
 * through the real Circuit model and simulated in our engine through every
 * input combination.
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
import { importLogisim, looksLikeLogisim, gateInputOffsets } from '../src/importers/logisim.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES = path.join(here, 'fixtures', 'logisim');
const fixture = (name) => readFileSync(path.join(FIXTURES, `${name}.circ`), 'utf8');

const SETTLE_NS = 25_000_000n;

/** Load an import through Circuit.fromJSON and drive it by pin label. */
function bench(r) {
  const circuit = Circuit.fromJSON({ vcc: 5, parts: r.parts, wires: r.wires });
  assert.equal(circuit.netlistError, null, 'imported netlist must load');
  const { board } = circuit;
  const inputs = new Map(r.io.inputs.map(i => [i.label, i.switchId]));
  const outputs = new Map(r.io.outputs.map(o => [o.label, o.ledId]));
  let now = 0n;
  return {
    set(label, v) {
      assert.ok(inputs.has(label), `no input ${label}`);
      board.setControl(inputs.get(label), v ? 1 : 0);
    },
    settle() { now += SETTLE_NS; board.advanceTo(now); now += SETTLE_NS; board.advanceTo(now); },
    read(label) {
      assert.ok(outputs.has(label), `no output ${label}`);
      return board.ledBrightness(outputs.get(label)) > 0.05 ? 1 : 0;
    },
  };
}

function imported(name) {
  const r = importLogisim(fixture(name));
  assert.deepEqual(r.unmapped, [], `${name}: unmapped`);
  return r;
}

/** Every combination of the inputs, compared with Logisim's own table. */
function assertTable(name, ins, outs, rows) {
  const r = imported(name);
  const b = bench(r);
  for (const row of rows) {
    ins.forEach((label, i) => b.set(label, row[i]));
    b.settle();
    const got = outs.map(label => b.read(label));
    assert.deepEqual(got, row.slice(ins.length),
      `${name}: ${ins.map((l, i) => `${l}=${row[i]}`).join(' ')}`);
  }
  return r;
}

describe('Logisim importer: combinational truth tables (simulated)', () => {
  it('2-input AND', () => {
    const r = assertTable('and2', ['A', 'B'], ['Y'], [
      [0, 0, 0], [0, 1, 0], [1, 0, 0], [1, 1, 1],
    ]);
    assert.equal(r.parts.filter(p => p.kind === 'gate_and').length, 1);
  });

  it('half adder: XOR (inputs one step further back) + AND, T-junctions join, a crossing does not', () => {
    const r = assertTable('half-adder', ['A', 'B'], ['S', 'C'], [
      [0, 0, 0, 0], [0, 1, 1, 0], [1, 0, 1, 0], [1, 1, 0, 1],
    ]);
    assert.deepEqual(r.parts.filter(p => p.kind.startsWith('gate_')).map(p => p.kind).sort(),
      ['gate_and', 'gate_xor']);
  });

  it('3-input NAND as a chain, and a north-facing OR with a negated input', () => {
    const r = assertTable('gates3', ['A', 'B', 'C'], ['Y', 'Z'], [
      [0, 0, 0, 1, 1], [0, 0, 1, 1, 1], [0, 1, 0, 1, 1], [0, 1, 1, 1, 1],
      [1, 0, 0, 1, 0], [1, 0, 1, 1, 0], [1, 1, 0, 1, 1], [1, 1, 1, 0, 1],
    ]);
    assert.deepEqual(r.parts.filter(p => p.kind.startsWith('gate_')).map(p => p.kind).sort(),
      ['gate_and', 'gate_nand', 'gate_not', 'gate_or'],
      'NAND3 = AND then NAND; the negated OR input gets a NOT');
  });

  it('a tunnel pair carries a signal; a tunnel with another label joins nothing', () => {
    const r = assertTable('tunnel', ['A', 'B'], ['Y'], [
      [0, 0, 1], [0, 1, 1], [1, 0, 0], [1, 1, 0],
    ]);
    assert.equal(r.parts.filter(p => p.kind === 'gate_not').length, 1);
  });
});

describe('Logisim importer: SR latch from two NOR gates (simulated)', () => {
  it('sets, holds, resets and holds', () => {
    const r = imported('sr-latch-nor');
    assert.equal(r.parts.filter(p => p.kind === 'gate_nor').length, 2);
    const b = bench(r);
    const step = (s, rr) => { b.set('S', s); b.set('R', rr); b.settle(); return [b.read('Q'), b.read('NQ')]; };
    assert.deepEqual(step(1, 0), [1, 0], 'set');
    assert.deepEqual(step(0, 0), [1, 0], 'hold after set');
    assert.deepEqual(step(0, 1), [0, 1], 'reset');
    assert.deepEqual(step(0, 0), [0, 1], 'hold after reset');
    assert.deepEqual(step(1, 1), [0, 0], 'both asserted: both NOR outputs low, as Logisim shows');
  });
});

describe('Logisim importer: flip-flops (simulated)', () => {
  it('a D flip-flop with Q\' fed back toggles; a T flip-flop toggles only while T=1', () => {
    const r = imported('flipflops');
    assert.deepEqual(r.parts.filter(p => p.kind === 'dff' || p.kind === 'jkff').map(p => p.kind).sort(),
      ['dff', 'jkff'], 'D -> dff, T -> jkff with J=K=T');
    assert.deepEqual(r.parts.filter(p => p.kind === 'dff' || p.kind === 'jkff').map(p => p.id), ['ff1', 'ff2'],
      'unlabelled parts get plain fallback ids');
    const b = bench(r);
    const edge = () => { b.set('CLK', 0); b.settle(); b.set('CLK', 1); b.settle(); return [b.read('Q1'), b.read('Q2')]; };
    b.set('T', 1); b.set('CLK', 0); b.settle();
    assert.deepEqual([b.read('Q1'), b.read('Q2')], [0, 0], 'power-on state');
    assert.deepEqual(edge(), [1, 1], 'first rising edge toggles both');
    assert.deepEqual(edge(), [0, 0], 'second toggles both back');
    b.set('T', 0);
    assert.deepEqual(edge(), [1, 0], 'T=0: only the D toggle moves');
    assert.deepEqual(edge(), [0, 0]);
    b.set('CLK', 0); b.settle();
    assert.deepEqual([b.read('Q1'), b.read('Q2')], [0, 0], 'a falling edge changes nothing');
  });

  it('a level-triggered flip-flop is a latch: unmapped with the reason', () => {
    const r = importLogisim(fixture('flipflops').replace('name="D Flip-Flop"/>',
      'name="D Flip-Flop"><a name="trigger" val="high"/></comp>'));
    assert.equal(r.unmapped.length, 1);
    assert.match(r.unmapped[0].reason, /high-level trigger is a latch/);
  });
});

describe('Logisim importer: unknown components and reporting', () => {
  it('an Adder (no engine model) becomes a generic chip with its three wired ports', () => {
    const r = importLogisim(fixture('unknown-adder'));
    const chips = r.parts.filter(p => p.kind === 'generic_ic');
    assert.equal(chips.length, 1, 'imported, not dropped');
    assert.deepEqual(r.unmapped, []);
    assert.deepEqual(r.generic.map(g => g.value), ['Adder']);
    const chip = chips[0];
    assert.equal(chip.id, 'U1');
    assert.equal(chip.params.pins.length, 3);
    assert.ok(r.warnings.some(w => /Adder.*generic chip/.test(w)), 'says it is not simulated');
    // Each port lands on its own net: A, B and SUM each meet the chip.
    const touched = (label, idOf) => r.wires.some(w =>
      (w.from === chip.id && w.to === idOf) || (w.to === chip.id && w.from === idOf));
    const sw = Object.fromEntries(r.io.inputs.map(i => [i.label, i.switchId]));
    const led = Object.fromEntries(r.io.outputs.map(o => [o.label, o.ledId]));
    assert.ok(touched('A', sw.A) && touched('B', sw.B) && touched('SUM', led.SUM));
    const c = Circuit.fromJSON({ vcc: 5, parts: r.parts, wires: r.wires });
    assert.equal(c.netlistError, null, 'the rest of the circuit still loads');
  });

  it('a multi-bit pin is a recognised component it cannot honour: unmapped with a reason', () => {
    const text = fixture('and2').replace('<a name="label" val="A"/>',
      '<a name="label" val="A"/><a name="width" val="4"/>');
    const r = importLogisim(text);
    assert.equal(r.unmapped.length, 1);
    assert.match(r.unmapped[0].reason, /4-bit pin/);
    assert.ok(r.warnings.some(w => /4-bit pin/.test(w)));
  });

  it('a 3-input XOR in the default "exactly one" mode is unmapped; odd parity is imported', () => {
    const xor3 = fixture('gates3').replace('name="NAND Gate"', 'name="XOR Gate"');
    const one = importLogisim(xor3);
    assert.ok(one.unmapped.some(u => /exactly one/.test(u.reason)));
    const odd = importLogisim(xor3.replace('name="XOR Gate"><a name="inputs" val="3"/>',
      'name="XOR Gate"><a name="inputs" val="3"/><a name="xor" val="odd"/>'));
    assert.deepEqual(odd.unmapped, []);
    assert.equal(odd.parts.filter(p => p.kind === 'gate_xor').length, 2);
  });

  it('a sub-circuit instance becomes a generic chip named after it, ports named after its pins', () => {
    // Input pins sit ON the instance's west ports (no wire), so a port placed
    // anywhere else touches nothing.
    const text = `<?xml version="1.0" encoding="UTF-8"?>
<project source="3.8.0" version="1.0">
  <lib desc="#Wiring" name="0"/><lib desc="#Gates" name="1"/>
  <main name="main"/>
  <circuit name="main">
    <wire from="(300,300)" to="(330,300)"/>
    <comp lib="0" loc="(270,300)" name="Pin"><a name="label" val="X"/></comp>
    <comp lib="0" loc="(270,310)" name="Pin"><a name="label" val="Z"/></comp>
    <comp loc="(300,300)" name="inv"/>
    <comp lib="0" loc="(330,300)" name="Pin"><a name="output" val="true"/><a name="label" val="OUT"/></comp>
  </circuit>
  <circuit name="inv">
    <comp lib="0" loc="(100,100)" name="Pin"><a name="label" val="a"/></comp>
    <comp lib="0" loc="(100,140)" name="Pin"><a name="label" val="b"/></comp>
    <comp lib="0" loc="(300,120)" name="Pin"><a name="output" val="true"/><a name="facing" val="west"/><a name="label" val="y"/></comp>
  </circuit>
</project>`;
    const r = importLogisim(text);
    assert.equal(r.circuit, 'main');
    const chip = r.parts.find(p => p.kind === 'generic_ic');
    assert.ok(chip, 'instance imported');
    assert.equal(chip.id, 'inv');
    assert.deepEqual(chip.params.pins.map(p => p.t), ['a', 'b', 'y']);
    const has = (t, other) => r.wires.some(w => (w.from === chip.id && w.fromTerminal === t && w.to === other)
      || (w.to === chip.id && w.toTerminal === t && w.from === other));
    assert.ok(has('a', 'sw_X'), 'classic layout: first west port at the anchor row, x-30');
    assert.ok(has('b', 'sw_Z'), 'second west port 10 px lower');
    assert.ok(has('y', 'led_OUT'), 'east port at the anchor');
    assert.ok(r.warnings.some(w => /sub-circuit "inv".*generic chip/.test(w)));
    assert.ok(r.warnings.some(w => /2 circuits/.test(w)));
  });
});

describe('Logisim importer: geometry rules', () => {
  it('classic sub-circuit box: the shorter side is centred on the longer one', () => {
    // One input, three outputs: observed in Logisim with the input at
    // (-30,+10), level with the MIDDLE output. Pins sit on the ports.
    const text = `<?xml version="1.0" encoding="UTF-8"?>
<project source="3.8.0" version="1.0">
  <lib desc="#Wiring" name="0"/>
  <main name="main"/>
  <circuit name="main">
    <comp lib="0" loc="(270,310)" name="Pin"><a name="label" val="X"/></comp>
    <comp loc="(300,300)" name="fan"/>
    <comp lib="0" loc="(300,300)" name="Pin"><a name="output" val="true"/><a name="label" val="P"/></comp>
    <comp lib="0" loc="(300,310)" name="Pin"><a name="output" val="true"/><a name="label" val="Q"/></comp>
    <comp lib="0" loc="(300,320)" name="Pin"><a name="output" val="true"/><a name="label" val="R"/></comp>
  </circuit>
  <circuit name="fan">
    <comp lib="0" loc="(100,200)" name="Pin"><a name="label" val="a"/></comp>
    <comp lib="0" loc="(300,100)" name="Pin"><a name="output" val="true"/><a name="facing" val="west"/><a name="label" val="y0"/></comp>
    <comp lib="0" loc="(300,140)" name="Pin"><a name="output" val="true"/><a name="facing" val="west"/><a name="label" val="y1"/></comp>
    <comp lib="0" loc="(300,180)" name="Pin"><a name="output" val="true"/><a name="facing" val="west"/><a name="label" val="y2"/></comp>
  </circuit>
</project>`;
    const r = importLogisim(text);
    const chip = r.parts.find(p => p.kind === 'generic_ic');
    const peer = (t) => r.wires.filter(w => (w.from === chip.id && w.fromTerminal === t) || (w.to === chip.id && w.toTerminal === t))
      .map(w => (w.from === chip.id ? w.to : w.from));
    assert.deepEqual(peer('a'), ['sw_X']);
    assert.deepEqual(peer('y0'), ['led_P']);
    assert.deepEqual(peer('y1'), ['led_Q']);
    assert.deepEqual(peer('y2'), ['led_R']);
  });

  it('input offsets follow the observed table', () => {
    assert.deepEqual(gateInputOffsets(2, 30), [-10, 10]);
    assert.deepEqual(gateInputOffsets(2, 50), [-20, 20]);
    assert.deepEqual(gateInputOffsets(3, 70), [-30, 0, 30]);
    assert.deepEqual(gateInputOffsets(4, 70), [-30, -10, 10, 30]);
    assert.deepEqual(gateInputOffsets(5, 50), [-20, -10, 0, 10, 20]);
    assert.deepEqual(gateInputOffsets(6, 30), [-30, -20, -10, 10, 20, 30]);
  });

  it('a 2.x file reads an unwritten input count as 5: a wire to the centre input connects', () => {
    // AND gate at (250,200): its 5-input centre port is (200,200).
    const text = fixture('and2')
      .replace('source="3.8.0"', 'source="2.7.1"')
      .replace('<wire from="(100,220)" to="(200,220)"/>', '<wire from="(100,220)" to="(150,220)"/>'
        + '<wire from="(150,220)" to="(150,200)"/><wire from="(150,200)" to="(200,200)"/>');
    assertTableText(text, ['A', 'B'], ['Y'], [[0, 0, 0], [0, 1, 0], [1, 0, 0], [1, 1, 1]]);
    // The same drawing in a 3.x file: (200,200) is no port, B is not an input.
    const r3 = importLogisim(text.replace('source="2.7.1"', 'source="3.8.0"'));
    const b = bench(r3);
    b.set('A', 1); b.set('B', 0); b.settle();
    assert.equal(b.read('Y'), 1, 'B unconnected: the gate is a 1-input AND of A');
  });
});

function assertTableText(text, ins, outs, rows) {
  const r = importLogisim(text);
  assert.deepEqual(r.unmapped, []);
  const b = bench(r);
  for (const row of rows) {
    ins.forEach((label, i) => b.set(label, row[i]));
    b.settle();
    assert.deepEqual(outs.map(l => b.read(l)), row.slice(ins.length));
  }
}

describe('Logisim importer: registry and detection', () => {
  it('is registered, offered in the menu and found by content', () => {
    assert.ok(getSupportedFormats().includes('logisim'));
    const fmt = IMPORT_FORMATS.find(f => f.id === 'logisim');
    assert.ok(fmt, 'offered in the import menu');
    assert.match(fmt.accept, /\.circ/);
    const text = fixture('and2');
    assert.ok(looksLikeLogisim(text));
    assert.equal(detectFormat(text, 'whatever.xml'), 'logisim');
    assert.equal(importCircuit('logisim', text).parts.filter(p => p.kind === 'gate_and').length, 1);
  });

  it('is not claimed for other XML', () => {
    assert.equal(looksLikeLogisim('<?xml version="1.0"?><eagle version="9"><drawing/></eagle>'), false);
    assert.notEqual(detectFormat('<?xml version="1.0"?><eagle version="9"></eagle>', 'x.sch'), 'logisim');
  });
});
