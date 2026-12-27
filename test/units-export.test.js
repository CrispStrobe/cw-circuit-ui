// Multi-unit chips in the exporters: circuitikz and Circuit JSON export the
// drawing the app shows (stage 11t units: U1A, U1B, the rest box U1P), and
// the exported drawing READ BACK from the export alone is the circuit:
// no merged and no dropped connection.
import './_setup.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { Circuit, resetIds } from '../src/model/circuit.js';
import { toCircuitikz, nativeNode } from '../src/model/exporters/circuitikz.js';
import { toCircuitJson } from '../src/model/exporters/circuit-json.js';
import { extractNetlist } from '../src/model/netlist.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const INFRA = new Set(['breadboard', 'breadboard_full', 'breadboard_half', 'breadboard_mini', 'meter']);

// a quad NAND: gate 1 reads two switches, gate 2 inverts it into an LED,
// gate 3 is unused with its inputs grounded (stays on the rest box U1P)
const NAND = {
  vcc: 5,
  parts: [
    { id: 'vcc', kind: 'vcc', params: {} }, { id: 'gnd', kind: 'gnd', params: {} },
    { id: 'u1', kind: '74hc00', params: {} },
    { id: 'sa', kind: 'switch', params: {} }, { id: 'sb', kind: 'switch', params: {} },
    { id: 'ra', kind: 'resistor', params: { ohms: 10000 } },
    { id: 'rb', kind: 'resistor', params: { ohms: 10000 } },
    { id: 'rl', kind: 'resistor', params: { ohms: 330 } },
    { id: 'led', kind: 'led', params: { color: 'red' } },
  ],
  wires: [
    ['vcc', 'vcc', 'u1', 'vcc'], ['gnd', 'gnd', 'u1', 'gnd'],
    ['vcc', 'vcc', 'sa', 'a'], ['vcc', 'vcc', 'sb', 'a'],
    ['sa', 'b', 'ra', 'a'], ['ra', 'b', 'gnd', 'gnd'],
    ['sb', 'b', 'rb', 'a'], ['rb', 'b', 'gnd', 'gnd'],
    ['sa', 'b', 'u1', '1a'], ['sb', 'b', 'u1', '1b'],
    ['u1', '1y', 'u1', '2a'], ['u1', '1y', 'u1', '2b'],
    ['u1', '2y', 'rl', 'a'], ['rl', 'b', 'led', 'anode'], ['led', 'cathode', 'gnd', 'gnd'],
    ['u1', '3a', 'gnd', 'gnd'], ['u1', '3b', 'gnd', 'gnd'],
  ].map(([from, fromTerminal, to, toTerminal]) => ({ from, fromTerminal, to, toTerminal })),
};

function load(json) {
  resetIds();
  return Circuit.fromJSON(JSON.parse(JSON.stringify(json)));
}
const OPAMP = () => load(JSON.parse(readFileSync(path.join(here, 'fixtures', 'lm324-quad-follower.json'), 'utf8')));
const GATES = () => load(NAND);

class UF {
  constructor() { this.p = new Map(); }
  find(x) { if (!this.p.has(x)) this.p.set(x, x); while (this.p.get(x) !== x) { this.p.set(x, this.p.get(this.p.get(x))); x = this.p.get(x); } return x; }
  union(a, b) { const ra = this.find(a), rb = this.find(b); if (ra !== rb) this.p.set(ra, rb); }
}

/** Join copper: shared ends, and an end on another segment's interior (a T). */
function joinSegments(uf, segs, key) {
  for (const s of segs) uf.union(key(s[0]), key(s[1]));
  const on = (p, s) => {
    const [a, b] = s;
    if (a.x === b.x && p.x === a.x) return p.y > Math.min(a.y, b.y) && p.y < Math.max(a.y, b.y);
    if (a.y === b.y && p.y === a.y) return p.x > Math.min(a.x, b.x) && p.x < Math.max(a.x, b.x);
    return false;
  };
  for (const s of segs) for (const end of s) for (const t of segs) if (t !== s && on(end, t)) uf.union(key(end), key(t[0]));
}

/**
 * Compare the partition the export draws over terminals with the solver's.
 * `drawn` maps terminal key -> point key; returns {merged, split} pairs.
 */
function comparePartition(uf, drawn, circuit) {
  const infra = new Set(circuit.parts.filter(p => INFRA.has(p.kind)).map(p => p.id));
  const netOf = new Map();
  const size = new Map();
  for (const n of circuit.resolvedNets) {
    const ts = n.terminals.filter(t => !infra.has(t.part));
    size.set(n.id, ts.length);
    for (const t of ts) netOf.set(`${t.part}:${String(t.terminal).toLowerCase()}`, n.id);
  }
  const merged = [], split = [];
  const keys = [...drawn.keys()].filter(k => (size.get(netOf.get(k)) ?? 0) >= 2);
  for (let i = 0; i < keys.length; i++) for (let j = i + 1; j < keys.length; j++) {
    const a = keys[i], b = keys[j];
    const same = uf.find(drawn.get(a)) === uf.find(drawn.get(b));
    if (same && netOf.get(a) !== netOf.get(b)) merged.push(`${a}+${b}`);
    if (!same && netOf.get(a) === netOf.get(b)) split.push(`${a}|${b}`);
  }
  return { merged, split, compared: keys.length };
}

// ── circuitikz read-back ─────────────────────────────────────────────────

const NUM = '(-?[\\d.]+)';
const PT = `\\(${NUM},${NUM}\\)`;
const RE = {
  seg: new RegExp(`^\\\\draw ${PT} -- ${PT};$`),
  stub: new RegExp(`^\\\\draw ${PT} (\\|-|-\\|) \\((\\w+)\\.([^)]+)\\);$`),
  node: new RegExp(`^\\\\draw ${PT} node\\[([^\\]]*)\\] \\((\\w+)\\) \\{\\};$`),
  bipole: new RegExp(`^\\\\draw ${PT} to\\[[^\\]]*\\] ${PT};$`),
  text: new RegExp(`^\\\\node\\[[^\\]]*\\] at ${PT} \\{(.*)\\};$`),
};
const tk = (x, y) => `${Number(x)},${Number(y)}`;
const SCALE = 30;
const tex = (v) => Number((Math.abs(v / SCALE) < 0.0005 ? 0 : v / SCALE).toFixed(3));
const texPt = (x, y) => tk(tex(x), tex(-y));

function readTikz(out) {
  const lines = out.text.split('\n');
  const segs = [], stubs = [], nodes = new Map(), texts = [];
  for (const l of lines) {
    let m;
    if ((m = RE.seg.exec(l))) segs.push([{ x: +m[1], y: +m[2] }, { x: +m[3], y: +m[4] }]);
    else if ((m = RE.stub.exec(l))) stubs.push({ at: tk(m[1], m[2]), node: m[4], anchor: m[5] });
    else if ((m = RE.node.exec(l))) nodes.set(m[4], { at: tk(m[1], m[2]), opts: m[3] });
    else if ((m = RE.text.exec(l))) texts.push({ at: tk(m[1], m[2]), text: m[3] });
  }
  return { segs, stubs, nodes, texts };
}

function checkTikz(circuit) {
  const out = toCircuitikz(circuit);
  const { segs, stubs, nodes, texts } = readTikz(out);
  const proj = out.projection;
  const units = proj.symbols.filter(s => s.part);
  assert.ok(units.length >= 2, 'the fixture is drawn per unit');
  const uf = new UF();
  joinSegments(uf, segs, p => tk(p.x, p.y));
  // a node joins nothing by itself: each stub ties one pin to one anchor;
  // two stubs to one anchor would short two pins
  const anchorSeen = new Set();
  for (const s of stubs) {
    const k = `${s.node}.${s.anchor}`;
    assert.ok(!anchorSeen.has(k), `two pins stubbed to ${k}`);
    anchorSeen.add(k);
    assert.ok(nodes.has(s.node), `stub to an undeclared node ${s.node}`);
  }
  // each unit: its node, the designator, every pin stubbed to the anchor of
  // its role and labelled with the chip's terminal name
  for (const s of units) {
    const native = nativeNode(s);
    if (!native) {
      assert.equal(s.unit, 'P', `${s.id}: only the rest box is a labelled box`);
      assert.ok(out.substituted.some(x => x.startsWith(`${s.id} `)), `${s.id} boxed`);
      continue;
    }
    const name = `bw${String(s.label).replace(/[^A-Za-z0-9]/g, '')}`;
    const node = nodes.get(name);
    assert.ok(node, `${s.id}: node ${name} declared`);
    assert.match(node.opts, s.kind.startsWith('gate_') ? /american \w+ port/ : /^op amp/);
    assert.ok(texts.some(t => t.text === s.label), `${s.id}: designator ${s.label} printed`);
    for (const { pin, anchor } of native.pins) {
      const at = texPt(pin.x, pin.y);
      assert.ok(stubs.some(t => t.at === at && t.node === name && t.anchor === anchor),
        `${s.id}.${pin.name}: stub from the pin to ${name}.${anchor}`);
      if (pin.display !== pin.name) {
        assert.ok(texts.some(t => t.at === at && t.text === pin.name.replace(/_/g, '\\_')),
          `${s.id}.${pin.name}: chip terminal name printed at the pin`);
      }
    }
  }
  // labels and ports: same text = one net; each label's leader is copper
  for (const l of proj.netLabels) {
    const a = texPt(l.x1, l.y1), b = texPt(l.x2, l.y2);
    assert.ok(segs.some(s => (tk(s[0].x, s[0].y) === a && tk(s[1].x, s[1].y) === b)), `leader of ${l.text}`);
    uf.union(a, `label:${l.text}`);
  }
  // bipoles: their two ends are the pins themselves
  const drawn = new Map();
  for (const s of proj.symbols) {
    if (INFRA.has(s.kind) || s.id === '__implicit_gnd__') continue;
    for (const pin of s.pins) drawn.set(`${s.part ?? s.id}:${String(pin.name).toLowerCase()}`, texPt(pin.x, pin.y));
  }
  return { out, ...comparePartition(uf, drawn, circuit) };
}

test('circuitikz: an op-amp sheet exports per unit, as op amp nodes, and reads back as the circuit', () => {
  const c = OPAMP();
  const { out, merged, split, compared } = checkTikz(c);
  assert.ok(compared >= 10);
  assert.deepEqual(merged, [], 'no merged connection');
  assert.deepEqual(split, [], 'no dropped connection');
  assert.equal(out.nodes.length, 4, 'four op amp nodes (U1A..U1D)');
  assert.match(out.text, /node\[op amp,scale=0\.7[^\]]*\] \(bwu1A\)/);
  // the supply rides on unit A: its up/down anchors
  assert.match(out.text, /-\| \(bwu1A\.up\);/);
  assert.match(out.text, /-\| \(bwu1A\.down\);/);
});

test('circuitikz: a 74xx sheet exports gates as logic ports, the supply on the rest box', () => {
  const c = GATES();
  const { out, merged, split, compared } = checkTikz(c);
  assert.ok(compared >= 10);
  assert.deepEqual(merged, []);
  assert.deepEqual(split, []);
  assert.deepEqual(out.nodes.map(s => s.split(':')[0] + ':' + s.split(':')[1].split(' ')[0]), ['u1:A', 'u1:B']);
  assert.match(out.text, /node\[american nand port/);
  assert.ok(out.substituted.some(s => s.startsWith('u1:P (74hc00)')), 'supply + unused gate on the rest box');
  for (const pin of ['vcc', 'gnd', '3a', '3b']) assert.ok(out.text.includes(`{${pin.replace(/_/g, '\\_')}};`), `rest box pin ${pin}`);
});

// ── Circuit JSON read-back ───────────────────────────────────────────────

function checkCircuitJson(circuit) {
  const { text, report } = toCircuitJson(circuit);
  const els = JSON.parse(text);
  const of = (t) => els.filter(e => e.type === t);
  const ck = (p) => `${p.x.toFixed(4)},${p.y.toFixed(4)}`;
  const uf = new UF();
  joinSegments(uf, of('schematic_trace').flatMap(t => t.edges.map(e => [e.from, e.to])), ck);
  for (const l of of('schematic_net_label')) uf.union(ck(l.anchor_position), `net:${l.source_net_id}`);
  const comp = new Map(of('source_component').map(c => [c.source_component_id, c]));
  const sport = new Map(of('source_port').map(p => [p.source_port_id, p]));
  // a component's name is the netlist's reference designator: back to the
  // circuit's part id, so the solver's nets can be compared
  const partOfName = new Map(extractNetlist(circuit).parts.map(p => [p.refdes || p.partId, p.partId]));
  const partOfComp = new Map([...comp.values()].map(c => [c.source_component_id, partOfName.get(c.name)]));
  const drawn = new Map();
  const seen = new Set();
  for (const p of of('schematic_port')) {
    assert.ok(!seen.has(p.source_port_id), `source port ${p.source_port_id} drawn twice`);
    seen.add(p.source_port_id);
    const sp = sport.get(p.source_port_id);
    const part = partOfComp.get(sp.source_component_id) ?? comp.get(sp.source_component_id).name;
    drawn.set(`${part}:${String(sp.name).toLowerCase()}`, ck(p.center));
  }
  return { els, report, ...comparePartition(uf, drawn, circuit) };
}

for (const [name, make, chip, units] of [['op-amp', OPAMP, 'U1', 4], ['74xx', GATES, 'U1', 3]]) {
  test(`Circuit JSON: a ${name} sheet exports one schematic component per unit on the chip's source component, and reads back as the circuit`, () => {
    const c = make();
    const { els, report, merged, split, compared } = checkCircuitJson(c);
    assert.ok(compared >= 10);
    assert.deepEqual(merged, []);
    assert.deepEqual(split, []);
    assert.equal(report.schematic.units, units);
    const chipComp = els.find(e => e.type === 'source_component' && e.name === chip);
    assert.ok(chipComp, 'the chip is ONE source component');
    const sch = els.filter(e => e.type === 'schematic_component' && e.source_component_id === chipComp.source_component_id);
    assert.equal(sch.length, units, 'one schematic component per unit');
    // every schematic port of a unit points at the chip's own source ports
    const chipPorts = new Set(els.filter(e => e.type === 'source_port' && e.source_component_id === chipComp.source_component_id).map(p => p.source_port_id));
    const unitIds = new Set(sch.map(s => s.schematic_component_id));
    const unitPorts = els.filter(e => e.type === 'schematic_port' && unitIds.has(e.schematic_component_id));
    assert.ok(unitPorts.length >= 3 * (units - 1));
    for (const p of unitPorts) assert.ok(chipPorts.has(p.source_port_id), `${p.display_pin_label} is a chip port`);
    // designators U1A.. on the units
    const labels = els.filter(e => e.type === 'schematic_text' && unitIds.has(e.schematic_component_id)).map(t => t.text);
    for (const l of ['u1A', 'u1B']) assert.ok(labels.includes(l), `designator ${l}`);
  });
}

// The same read-back on corpus sheets (skipped without the corpus): an
// op-amp summer with grounded followers, and NOT/AND/OR built from NANDs.
import { existsSync } from 'node:fs';
import { corpusRoots } from './corpus-root.mjs';
for (const sheet of ['lab-2bit-dac/circuit.json', 'pc93-nand-is-universal/circuit.json']) {
  test(`corpus ${sheet}: circuitikz and Circuit JSON per unit read back as the circuit`, (t) => {
    const root = corpusRoots(here).find(r => existsSync(path.join(r, sheet)));
    if (!root) { t.skip('corpus absent'); return; }
    const make = () => load(JSON.parse(readFileSync(path.join(root, sheet), 'utf8')));
    const tikz = checkTikz(make());
    assert.deepEqual(tikz.merged, [], 'circuitikz: no merged connection');
    assert.deepEqual(tikz.split, [], 'circuitikz: no dropped connection');
    const cj = checkCircuitJson(make());
    assert.deepEqual(cj.merged, [], 'Circuit JSON: no merged connection');
    assert.deepEqual(cj.split, [], 'Circuit JSON: no dropped connection');
    assert.ok(cj.report.schematic.units >= 2);
  });
}
