/**
 * CircuitJS1 / Falstad importer tests.
 *
 * Every fixture below is hand-written for this file with coordinates chosen
 * so the geometric connectivity can be checked by hand. No upstream example
 * file is copied.
 */

import './_setup.js';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { importCircuitJs, looksLikeCircuitJs } from '../src/importers/circuitjs.js';
import { detectFormat } from '../src/importers/detect.js';
import { importCircuit, IMPORT_FORMATS } from '../src/importers/index.js';

/** Connected components over wire endpoints -- the electrical partition. */
function partition(wires) {
  const parent = new Map();
  const find = (x) => {
    if (!parent.has(x)) parent.set(x, x);
    let r = x;
    while (parent.get(r) !== r) r = parent.get(r);
    while (parent.get(x) !== r) {
      const n = parent.get(x);
      parent.set(x, r);
      x = n;
    }
    return r;
  };
  for (const w of wires) {
    const a = find(`${w.from}:${w.fromTerminal}`);
    const b = find(`${w.to}:${w.toTerminal}`);
    if (a !== b) parent.set(a, b);
  }
  const groups = new Map();
  for (const k of parent.keys()) {
    const r = find(k);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r).push(k);
  }
  return [...groups.values()].map(g => g.sort().join('|')).sort();
}

function netsOf(text) {
  const r = importCircuitJs(text);
  return { r, nets: partition(r.wires) };
}

/** Does one net contain every given part:terminal endpoint? */
function netHas(nets, ...terms) {
  return nets.some(g => {
    const members = g.split('|');
    return terms.every(t => members.includes(t));
  });
}

const RC = `$ 1 5.0E-6 10 50 5.0
v 80 240 80 160 0 0 40 5 0 0 0.5
g 80 240 80 256 0
w 80 160 96 160 0
r 96 160 176 160 0 1000
c 176 160 176 240 0 1e-6 0 0
g 176 240 176 256 0
`;

const DIVIDER = `$ 1 5.0E-6 10 50 5.0
v 80 320 80 160 0 0 40 10 0 0 0.5
g 80 320 80 336 0
r 80 160 80 240 0 10000
r 80 240 80 320 0 10000
`;

const LED_RESISTOR = `$ 1 5.0E-6 10 50 5.0
v 80 240 80 160 0 0 40 5 0 0 0.5
g 80 240 80 256 0
w 80 160 96 160 0
r 96 160 176 160 0 330
w 176 160 192 160 0
162 192 160 256 160 0 1 0 0 0.01
w 256 160 256 240 0
g 256 240 256 256 0
`;

const NPN_SWITCH = `$ 1 5.0E-6 10 50 5.0
v 64 240 64 160 0 0 40 5 0 0 0.5
g 64 240 64 256 0
r 64 160 368 160 0 1000
w 368 160 368 192 0
t 320 208 368 208 0 1 0 0 100
w 368 224 368 256 0
g 368 256 368 272 0
r 240 208 320 208 0 10000
v 240 256 240 208 0 0 40 2 0 0 0.5
g 240 256 240 272 0
`;

const OPAMP_INVERTING = `$ 1 5.0E-6 10 50 5.0
v 96 224 96 144 0 0 40 1 0 0 0.5
g 96 224 96 240 0
r 96 144 192 144 0 10000
a 192 160 320 160 0 15 -15 1000000 0 0 100000
r 192 144 320 144 0 10000
w 320 144 320 160 0
w 192 176 160 176 0
g 160 176 160 192 0
`;

const NAND_LATCH = `$ 1 5.0E-6 10 50 5.0
151 160 160 224 160 0 2 5 5
151 320 240 384 240 0 2 5 5
w 224 160 272 160 0
w 272 160 272 256 0
w 272 256 320 256 0
w 384 240 416 240 0
w 416 240 416 112 0
w 416 112 160 112 0
w 160 112 160 144 0
v 96 272 96 176 0 0 40 5 0 0 0.5
g 96 272 96 288 0
w 96 176 160 176 0
v 448 320 448 224 0 0 40 5 0 0 0.5
g 448 320 448 336 0
w 448 224 320 224 0
`;

describe('CircuitJS importer: RC low-pass', () => {
  it('maps R and C with values and joins through the wire and shared points', () => {
    const { r, nets } = netsOf(RC);
    assert.equal(r.unmapped.length, 0);
    const res = r.parts.find(p => p.kind === 'resistor');
    const cap = r.parts.find(p => p.kind === 'capacitor');
    const src = r.parts.find(p => p.kind === 'vsource');
    assert.equal(res.params.ohms, 1000);
    assert.equal(cap.params.farads, 1e-6);
    assert.equal(src.params.volts, 5);
    assert.equal(nets.length, 3);
    assert.ok(netHas(nets, `${src.id}:pos`, `${res.id}:a`));
    assert.ok(netHas(nets, `${res.id}:b`, `${cap.id}:a`));
    // all ground symbols are CircuitJS's global ground node
    assert.ok(netHas(nets, `${cap.id}:b`, `${src.id}:neg`,
      ...r.parts.filter(p => p.kind === 'gnd').map(p => `${p.id}:gnd`)));
  });
});

describe('CircuitJS importer: resistive divider', () => {
  it('shares the midpoint by exact coordinate', () => {
    const { r, nets } = netsOf(DIVIDER);
    const [r1, r2] = r.parts.filter(p => p.kind === 'resistor');
    const src = r.parts.find(p => p.kind === 'vsource');
    assert.equal(r1.params.ohms, 10000);
    assert.equal(r2.params.ohms, 10000);
    assert.ok(netHas(nets, `${r1.id}:b`, `${r2.id}:a`), 'midpoint is one net');
    assert.ok(netHas(nets, `${src.id}:pos`, `${r1.id}:a`));
  });
});

describe('CircuitJS importer: LED + resistor', () => {
  it('orients anode/cathode and keeps the series path', () => {
    const { r, nets } = netsOf(LED_RESISTOR);
    const res = r.parts.find(p => p.kind === 'resistor');
    const led = r.parts.find(p => p.kind === 'led');
    const src = r.parts.find(p => p.kind === 'vsource');
    assert.equal(led.params.color, 'red');
    assert.ok(netHas(nets, `${res.id}:b`, `${led.id}:anode`));
    assert.ok(netHas(nets, `${led.id}:cathode`, `${src.id}:neg`));
    assert.ok(netHas(nets, `${src.id}:pos`, `${res.id}:a`));
  });
});

describe('CircuitJS importer: NPN switch', () => {
  it('computes the collector/emitter posts from transistor geometry', () => {
    const { r, nets } = netsOf(NPN_SWITCH);
    const q = r.parts.find(p => p.kind === 'npn');
    const load = r.parts.find(p => p.kind === 'resistor' && p.params.ohms === 1000);
    const baseR = r.parts.find(p => p.kind === 'resistor' && p.params.ohms === 10000);
    assert.equal(q.params.beta, 100);
    assert.ok(netHas(nets, `${load.id}:b`, `${q.id}:collector`),
      `collector post is 16px above point2: ${JSON.stringify(nets)}`);
    assert.ok(netHas(nets, `${baseR.id}:b`, `${q.id}:base`));
    assert.ok(netHas(nets, `${q.id}:emitter`, 'v1:neg'),
      'emitter reaches the global ground net');
  });
});

describe('CircuitJS importer: op-amp inverting amplifier', () => {
  it('puts the inverting input above the non-inverting input when not swapped', () => {
    const { r, nets } = netsOf(OPAMP_INVERTING);
    const op = r.parts.find(p => p.kind === 'opamp');
    const rs = r.parts.filter(p => p.kind === 'resistor');
    assert.equal(rs.length, 2);
    assert.ok(netHas(nets, `${op.id}:inn`, `${rs[0].id}:b`, `${rs[1].id}:a`),
      'inverting node joins input resistor and feedback resistor');
    assert.ok(netHas(nets, `${op.id}:out`, `${rs[1].id}:b`),
      'feedback returns to the output');
    assert.ok(netHas(nets, `${op.id}:inp`, 'v1:neg'),
      'non-inverting input is grounded');
  });

  it('FLAG_SWAP exchanges the two inputs', () => {
    const swapped = OPAMP_INVERTING.replace(
      'a 192 160 320 160 0 15 -15',
      'a 192 160 320 160 1 15 -15');
    const r = importCircuitJs(swapped);
    const op = r.parts.find(p => p.kind === 'opamp');
    const rs = r.parts.filter(p => p.kind === 'resistor');
    // With swap, post 0 (inn) is now below point1 at y=176, where the
    // grounded wire lands; the feedback/input junction at y=144 is inp.
    const nets = partition(r.wires);
    assert.ok(netHas(nets, `${op.id}:inp`, `${rs[0].id}:b`, `${rs[1].id}:a`));
    assert.ok(netHas(nets, `${op.id}:inn`, 'v1:neg'));
  });
});

describe('CircuitJS importer: NAND latch', () => {
  it('maps 2-input gates and cross-couples the outputs to the opposite inputs', () => {
    const { r, nets } = netsOf(NAND_LATCH);
    const gates = r.parts.filter(p => p.kind === 'gate_nand');
    assert.equal(gates.length, 2);
    assert.ok(netHas(nets, `${gates[0].id}:out`, `${gates[1].id}:in0`),
      'gate 1 output drives gate 2 input');
    assert.ok(netHas(nets, `${gates[1].id}:out`, `${gates[0].id}:in1`),
      'gate 2 output drives gate 1 input');
  });
});

describe('CircuitJS importer: mapping, reporting and detection', () => {
  it('maps potentiometer wiper geometry and SPDT switch throws', () => {
    const text = `$ 1 5.0E-6 10 50 5.0
174 64 64 192 64 0 10000 0.25 Wiper
g 128 48 128 64 0
S 320 64 384 64 0 0 false 0 2
v 320 128 320 64 0 0 40 5 0 0 0.5
g 320 128 320 144 0
r 384 48 448 48 0 1000
`;
    const r = importCircuitJs(text);
    const pot = r.parts.find(p => p.kind === 'potentiometer');
    const sw = r.parts.find(p => p.kind === 'slide_switch');
    const res = r.parts.find(p => p.kind === 'resistor');
    assert.equal(pot.params.ohms, 10000);
    assert.equal(pot.params.position, 0.25);
    assert.equal(sw.params.position, 0);
    assert.ok(r.wires.some(w => w.from === pot.id && w.fromTerminal === 'wiper'),
      'wiper post (midpoint offset above the body) connects at (128,48)');
    assert.ok(r.wires.some(w => w.from === sw.id && w.fromTerminal === 'com'
      && w.to === 'v1' && w.toTerminal === 'pos'));
    assert.ok(r.wires.some(w => w.from === sw.id && w.fromTerminal === 'a'
      && w.to === res.id && w.toTerminal === 'a'),
      'throw 0 is 16px above point2');
  });

  it('reports unknown elements in warnings and unmapped, never silently', () => {
    const text = `$ 1 5.0E-6 10 50 5.0
f 16 16 64 16 0 1.5
L 16 64 64 64 0 false false 5 0
`;
    const r = importCircuitJs(text);
    assert.equal(r.parts.length, 0);
    assert.equal(r.unmapped.length, 2);
    assert.ok(r.unmapped.every(u => /^line \d+$/.test(u.ref)));
    assert.ok(r.warnings.some(w => /"f"/.test(w)) && r.warnings.some(w => /"L"/.test(w)));
  });

  it('reports annotations separately and probes as meters', () => {
    const text = `$ 1 5.0E-6 10 50 5.0
r 0 0 32 0 0 100
O 16 0 48 0 0
p 0 0 0 32 0 0
x 8 8 24 8 4 12 hello
o 0 64 0 34 5 1e-5 0 -1
`;
    const r = importCircuitJs(text);
    assert.equal(r.parts.filter(p => p.kind === 'resistor').length, 1);
    assert.equal(r.parts.filter(p => p.kind === 'meter').length, 1);
    assert.equal(r.ignored.length, 3);
    assert.ok(r.warnings.some(w => /annotation\/directive/.test(w)));
  });

  it('detects CircuitJS content before SPICE and by .circuitjs filename', () => {
    assert.equal(looksLikeCircuitJs(RC), true);
    assert.equal(looksLikeCircuitJs('R1 a b 1k\nR2 b 0 2k\n.end\n'), false);
    assert.equal(detectFormat(RC, 'anything.txt'), 'circuitjs');
    assert.equal(detectFormat(RC, 'anything.circuitjs'), 'circuitjs');
    assert.equal(detectFormat('not a circuit', 'draft.circuitjs'), 'circuitjs');
    assert.equal(importCircuit('circuitjs', RC).parts.length, 5);
  });

  it('is offered in the import menu with EN + DE labels and both extensions', () => {
    const fmt = IMPORT_FORMATS.find(f => f.id === 'circuitjs');
    assert.ok(fmt);
    assert.match(fmt.label, /CircuitJS|Falstad/i);
    assert.match(fmt.labelDe, /CircuitJS|Falstad/i);
    assert.match(fmt.accept, /\.txt/);
    assert.match(fmt.accept, /\.circuitjs/);
  });
});
