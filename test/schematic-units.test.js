// Stage 11t: multi-unit chips drawn per unit (src/model/schematic-units.js).
import './_setup.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitUnits, restoreUnits, unitLabel } from '../src/model/schematic-units.js';
import { projectSchematic } from '../src/model/schematic-projection.js';

const T = (part, terminal) => ({ part, terminal });
// a dual op-amp with section 2 as a follower, and a quad NAND with one gate
const parts = [
  { id: 'lm358_1', kind: 'lm358', params: {} },
  { id: 'nand', kind: '74hc00', params: {} },
  { id: 'r1', kind: 'resistor', params: { ohms: 1000 } },
  { id: 'r2', kind: 'resistor', params: { ohms: 1000 } },
  { id: 'vcc', kind: 'vcc', params: {} }, { id: 'gnd', kind: 'gnd', params: {} },
];
const nets = [
  { id: 'n_vcc', terminals: [T('vcc', 'pin'), T('lm358_1', 'vcc'), T('nand', 'vcc')] },
  { id: 'n_gnd', terminals: [T('gnd', 'pin'), T('lm358_1', 'gnd'), T('nand', 'gnd'), T('r1', 'b'), T('r2', 'b'), T('nand', '2a'), T('nand', '2b')] },
  { id: 'n_y', terminals: [T('nand', '1y'), T('r2', 'a')] },
  { id: 'n_in', terminals: [T('r1', 'a'), T('lm358_1', '2_pos')] },
  { id: 'n_out', terminals: [T('lm358_1', '2_out'), T('lm358_1', '2_neg'), T('nand', '1a'), T('nand', '1b')] },
];

test('11t: wired sections become units; the op-amp supply rides on unit A, a gate chip gets a power unit', () => {
  const s = splitUnits(parts, nets);
  const byId = new Map(s.parts.map(p => [p.id, p]));
  assert.equal(byId.get('lm358_1:A').kind, 'lm358', 'unit A keeps the powered art (opamp_pwr alias)');
  assert.deepEqual([...byId.get('lm358_1:A').terminals].sort(), ['gnd', 'inn', 'inp', 'out', 'vcc']);
  assert.equal(byId.get('nand:A').kind, 'gate_nand');
  // the unused gate 2 (inputs on GND, output open) stays on the rest box
  // with the supply: drawn as a gate its output lead would reach nothing
  assert.deepEqual([...byId.get('nand:P').terminals].sort(), ['2a', '2b', 'gnd', 'vcc']);
  assert.ok(!byId.has('nand:B'));
  assert.ok(!byId.has('lm358_1') && !byId.has('nand'), 'the chips themselves are replaced');
  const out = s.nets.find(n => n.id === 'n_out').terminals;
  assert.deepEqual(out.map(t => `${t.part}.${t.terminal}`),
    ['lm358_1:A.out', 'lm358_1:A.inn', 'nand:A.a', 'nand:A.b']);
});

test('11t: the drawing reads back as the chip: symbols carry part, pins the chip terminal names', () => {
  const p = projectSchematic(parts, nets, { layout: {} });
  const units = p.symbols.filter(s => s.part);
  assert.deepEqual(units.map(s => s.id).sort(), ['lm358_1:A', 'nand:A', 'nand:P']);
  const amp = units.find(s => s.id === 'lm358_1:A');
  assert.deepEqual(amp.pins.map(q => q.name).sort(), ['2_neg', '2_out', '2_pos', 'gnd', 'vcc']);
  for (const s of units) for (const q of s.pins) {
    const net = nets.find(n => n.terminals.some(t => t.part === s.part && t.terminal === q.name));
    assert.equal(q.netId, net.id, `${s.id}.${q.name} on the solver's net`);
  }
  assert.equal(amp.label, 'U1A', 'a unit is named after its chip');
  const boxes = projectSchematic(parts, nets, { layout: {}, noUnits: true });
  assert.ok(boxes.symbols.some(s => s.id === 'lm358_1' && !s.part), 'noUnits keeps the box');
});

test('11t: an unknown wired pin keeps the chip whole; unit labels', () => {
  const odd = [{ ...nets[0] }, { id: 'x', terminals: [T('lm358_1', 'nc'), T('r1', 'a')] }];
  assert.equal(splitUnits(parts.filter(p => p.id !== 'nand'), odd), null);
  assert.equal(unitLabel('U3', 'B'), 'U3B');
  assert.equal(unitLabel('glue', 'A'), 'glue.A');
  assert.equal(typeof restoreUnits, 'function');
});

test('11t: an inverting amplifier is drawn from its template: Rf over the triangle, Rin level with -', async () => {
  const { findIdioms } = await import('../src/model/schematic-idioms.js');
  const ps = [
    { id: 'u1', kind: 'opamp', params: {} },
    { id: 'rin', kind: 'resistor', params: { ohms: 10000 } },
    { id: 'rf', kind: 'resistor', params: { ohms: 100000 } },
    { id: 'gnd', kind: 'gnd', params: {} },
    { id: 'src', kind: 'vsource', params: { volts: 1 } },
  ];
  const ns = [
    { id: 'n_in', terminals: [T('src', 'pos'), T('rin', 'a')] },
    { id: 'n_inn', terminals: [T('rin', 'b'), T('rf', 'a'), T('u1', 'inn')] },
    { id: 'n_out', terminals: [T('rf', 'b'), T('u1', 'out')] },
    { id: 'n_gnd', terminals: [T('gnd', 'pin'), T('u1', 'inp'), T('src', 'neg')] },
  ];
  const supply = (id) => (id === 'n_gnd' ? 'gnd' : null);
  assert.deepEqual(findIdioms(ps, ns, supply).map(f => [f.idiom, f.roles]),
    [['inverting', { u: 'u1', rf: 'rf', rin: 'rin' }]]);
  const p = projectSchematic(ps, ns, { layout: { upright: true, idioms: true } });
  const sym = (id) => p.symbols.find(s => s.id === id);
  const u = sym('u1'), rf = sym('rf'), rin = sym('rin');
  const pin = (s, n) => s.pins.find(q => q.name === n);
  assert.ok(rf.y < u.y, 'Rf above the amplifier');
  assert.deepEqual([pin(rf, 'a').x, pin(rf, 'b').x], [pin(u, 'inn').x, pin(u, 'out').x], 'Rf spans - to OUT');
  assert.equal(pin(rin, 'b').y, pin(u, 'inn').y, 'Rin level with -');
  assert.ok(pin(rin, 'b').x < pin(u, 'inn').x);
});
