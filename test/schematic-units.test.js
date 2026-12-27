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

// Stage 11x-idioms: op-amp idioms seated during placement (PLAN task 5)
// The lab-opamp-gain bench: one LM358, an inverting stage on section 1 and
// a non-inverting stage on section 2, fed from one potentiometer between
// two resistors. The plain 11t template draws the textbook shape only at
// the price of a crossing (its second stage found no free offset and made
// room by pushing the divider down); seated as clusters in the grid both
// stages keep the shape and the drawing stays clean.
const gainParts = [
  ['gnd', 'gnd', {}], ['bat_pos', 'vsource', { volts: 9 }], ['bat_neg', 'vsource', { volts: 9 }], ['u1', 'lm358', {}],
  ['r_top', 'resistor', { ohms: 8200 }], ['input', 'potentiometer', { ohms: 1000, position: 0.75 }], ['r_bot', 'resistor', { ohms: 8200 }],
  ['r_in1', 'resistor', { ohms: 100000 }], ['r_f1', 'resistor', { ohms: 470000 }], ['r_g2', 'resistor', { ohms: 10000 }],
  ['r_f2', 'resistor', { ohms: 47000 }], ['vm_in', 'voltmeter', {}], ['vm_inv', 'voltmeter', {}], ['vm_non', 'voltmeter', {}],
].map(([id, kind, params]) => ({ id, kind, params }));
const gainNets = [
  ['n12', 'bat_neg.neg r_bot.b u1.gnd'], ['n14', 'input.wiper r_in1.a u1.2_pos vm_in.a'], ['n18', 'r_f1.a r_in1.b u1.1_neg'],
  ['n20', 'r_f2.a r_g2.a u1.2_neg'], ['n3', 'r_f1.b u1.1_out vm_inv.a'], ['n6', 'r_f2.b u1.2_out vm_non.a'],
  ['n8', 'input.b r_bot.a'], ['nt12', 'input.a r_top.b'],
  ['gnd', 'bat_neg.pos bat_pos.neg gnd.gnd r_g2.b u1.1_pos vm_in.b vm_inv.b vm_non.b'], ['vcc', 'bat_pos.pos r_top.a u1.vcc'],
].map(([id, ts]) => ({ id, terminals: ts.split(' ').map(s => { const [part, terminal] = s.split('.'); return T(part, terminal); }) }));

test('11x-idioms: both op-amp stages of a crowded sheet keep the textbook shape when seated as clusters', async () => {
  const { findIdioms, idiomShape } = await import('../src/model/schematic-idioms.js');
  const { scoreSchematic, DEFECT_KEYS } = await import('../src/model/schematic-score.js');
  const split = splitUnits(gainParts, gainNets);
  const supply = (id) => (id === 'gnd' ? 'gnd' : id === 'vcc' ? 'vcc' : null);
  const found = findIdioms(split.parts, split.nets, supply);
  assert.deepEqual(found.map(f => f.idiom).sort(), ['inverting', 'noninverting']);
  // the options the sheet's drawing wins with
  const opts = { above: true, pendant: true, multiPendant: true, noFlow: true, upright: true, idioms: true };
  const shapeOf = (layout) => {
    const p = projectSchematic(gainParts, gainNets, { layout });
    const pos = new Map(p.symbols.map(s => [s.id, { x: s.x, y: s.y }]));
    const m = scoreSchematic(p);
    return { ...idiomShape(found, pos), defects: DEFECT_KEYS.reduce((a, k) => a + m[k], 0) };
  };
  const plain = shapeOf(opts), seated = shapeOf({ ...opts, idiomCluster: true });
  assert.ok(plain.defects > 0, 'the plain template pays a defect on this sheet');
  assert.equal(seated.agree, seated.n, `seated: ${seated.miss}`);
  assert.equal(seated.defects, 0);
});

test('11x-idioms: a voltage follower and a comparator against a reference divider are recognised', async () => {
  const { findIdioms } = await import('../src/model/schematic-idioms.js');
  const ps = [
    { id: 'buf', kind: 'opamp', params: {} }, { id: 'cmp', kind: 'opamp', params: {} },
    { id: 'pot', kind: 'potentiometer', params: {} }, { id: 'load', kind: 'resistor', params: {} },
    { id: 'rt', kind: 'resistor', params: {} }, { id: 'rb', kind: 'resistor', params: {} }, { id: 'rl', kind: 'resistor', params: {} },
    { id: 'vcc', kind: 'vcc', params: {} }, { id: 'gnd', kind: 'gnd', params: {} },
  ];
  const ns = [
    { id: 'n_vcc', terminals: [T('vcc', 'pin'), T('pot', 'a'), T('rt', 'a')] },
    { id: 'n_gnd', terminals: [T('gnd', 'pin'), T('pot', 'b'), T('load', 'b'), T('rb', 'b'), T('rl', 'b')] },
    { id: 'n_w', terminals: [T('pot', 'wiper'), T('buf', 'inp')] },
    { id: 'n_buf', terminals: [T('buf', 'out'), T('buf', 'inn'), T('load', 'a'), T('cmp', 'inp')] },
    { id: 'n_ref', terminals: [T('rt', 'b'), T('rb', 'a'), T('cmp', 'inn')] },
    { id: 'n_cmp', terminals: [T('cmp', 'out'), T('rl', 'a')] },
  ];
  const supply = (id) => (id === 'n_gnd' ? 'gnd' : id === 'n_vcc' ? 'vcc' : null);
  assert.deepEqual(findIdioms(ps, ns, supply).map(f => [f.idiom, f.roles]), [
    ['follower', { u: 'buf', src: 'pot', load: 'load' }],
    ['comparator', { u: 'cmp', top: 'rt', bot: 'rb' }],
  ]);
  // an unused section (+ on ground, OUT tied to -) is no follower
  const unused = [{ id: 'n_g', terminals: [T('gnd', 'pin'), T('buf', 'inp')] }, { id: 'n_o', terminals: [T('buf', 'out'), T('buf', 'inn')] }];
  assert.deepEqual(findIdioms(ps.filter(p => ['buf', 'gnd'].includes(p.id)), unused, (id) => (id === 'n_g' ? 'gnd' : null)), []);
});
