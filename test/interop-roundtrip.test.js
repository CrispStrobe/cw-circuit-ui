/**
 * IO-EXPORT-TRUTH: what we write must be the circuit the user built.
 *
 * Two kinds of check. The SEATED case is self-contained: a resistor and an
 * LED joined only by a breadboard strip, no wire between them. Every exporter
 * used to rebuild nets from wires and dropped exactly that join (the panel,
 * reading resolvedNets, drew it; the exported SVG did not). The CORPUS case
 * round-trips a sample through every format we both write and read and holds
 * the ratchet in docs/interop-roundtrip-ratchet.json: no format may get worse.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import './_setup.js';
import { Circuit } from '../src/model/circuit.js';
import { CIRCUIT_EXPORTS, runExport } from '../src/model/exporters/registry.js';
import { importCircuit } from '../src/importers/index.js';
import { exportNets } from '../src/model/exporters/circuit-nets.js';
import { corpusRoots } from './corpus-root.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));

function seated() {
  return Circuit.fromJSON({ vcc: 5, parts: [
    { id: 'bb1', kind: 'breadboard', params: {}, terminals: [], x: 0, y: 0 },
    { id: 'VCC', kind: 'vcc', params: {}, terminals: ['vcc'], x: 0, y: 0 },
    { id: 'GND', kind: 'gnd', params: {}, terminals: ['gnd'], x: 0, y: 0 },
    { id: 'R1', kind: 'resistor', params: { ohms: 330 }, terminals: ['a', 'b'], x: 0, y: 0,
      seat: { boardId: 'bb1', leadMap: { a: 'a3', b: 'a7' } } },
    { id: 'D1', kind: 'led', params: { vf: 2, color: 'red' }, terminals: ['anode', 'cathode'], x: 0, y: 0,
      seat: { boardId: 'bb1', leadMap: { anode: 'b7', cathode: 'b10' } } },
  ], wires: [
    { from: 'VCC', fromTerminal: 'vcc', to: 'R1', toTerminal: 'a' },
    { from: 'D1', fromTerminal: 'cathode', to: 'GND', toTerminal: 'gnd' },
  ] });
}

const joined = (nets, a, b) => nets.some((n) => {
  const k = n.terminals.map((t) => `${t.part}.${t.terminal}`.toLowerCase());
  return k.includes(a.toLowerCase()) && k.includes(b.toLowerCase());
});

test('the seated join is real in the model (premise)', () => {
  assert.ok(joined(seated().resolvedNets, 'R1.b', 'D1.anode'));
});

test('exportNets carries the breadboard join and no breadboard terminal', () => {
  const nets = exportNets(seated());
  assert.ok(joined(nets, 'R1.b', 'D1.anode'));
  assert.ok(nets.every((n) => n.terminals.every((t) => t.part !== 'bb1')));
});

for (const [exp, imp] of [['kicad-sch', 'kicad-sch'], ['kicad-net', 'kicad-netlist'],
  ['easyeda-native', 'easyeda'], ['eagle', 'eagle'], ['wokwi', 'wokwi']]) {
  test(`${exp}: the breadboard-only join survives export and re-import`, async () => {
    const entry = CIRCUIT_EXPORTS.find((e) => e.id === exp);
    const { files } = await runExport(entry, { circuit: seated() });
    const back = importCircuit(imp, files[0].text, {});
    const c = Circuit.fromJSON({ parts: back.parts, wires: back.wires });
    const ids = new Map(c.parts.map((p) => [p.kind, p.id]));
    assert.ok(joined(c.resolvedNets, `${ids.get('resistor')}.b`, `${ids.get('led')}.anode`),
      `${exp} lost the strip join R1.b-D1.anode`);
  });
}

test('schematic SVG export renders from the resolved nets, not the wire list', async () => {
  const { files } = await runExport(CIRCUIT_EXPORTS.find((e) => e.id === 'schematic-svg'), { circuit: seated() });
  const { renderSchematicSvg } = await import('../src/model/schematic-svg.js');
  const c = seated();
  // Computed here, independently of exportNets: the model's own nets minus
  // the breadboard. The wire list alone has no R1.b-D1.anode join at all.
  const nets = c.resolvedNets.map((n) => ({ id: n.id,
    terminals: n.terminals.filter((t) => t.part !== 'bb1') })).filter((n) => n.terminals.length);
  assert.ok(joined(nets, 'R1.b', 'D1.anode'));
  const truth = renderSchematicSvg({ parts: c.parts, wires: c.wires, nets }).svg;
  const wiresOnly = renderSchematicSvg({ parts: c.parts, wires: c.wires }).svg;
  assert.notEqual(truth, wiresOnly, 'premise: the wire list draws a different circuit');
  assert.equal(files[0].text, truth, 'the export must render the resolved nets');
});

test('an MCU board survives KiCad and EAGLE as a generic box with its nets', async () => {
  const c = Circuit.fromJSON({ vcc: 5, parts: [
    { id: 'uno1', kind: 'arduino_uno', params: {}, terminals: ['d13', 'gnd2'], x: 0, y: 0 },
    { id: 'R1', kind: 'resistor', params: { ohms: 220 }, terminals: ['a', 'b'], x: 0, y: 0 },
    { id: 'D1', kind: 'led', params: {}, terminals: ['anode', 'cathode'], x: 0, y: 0 },
  ], wires: [
    { from: 'uno1', fromTerminal: 'd13', to: 'R1', toTerminal: 'a' },
    { from: 'R1', fromTerminal: 'b', to: 'D1', toTerminal: 'anode' },
    { from: 'D1', fromTerminal: 'cathode', to: 'uno1', toTerminal: 'gnd2' },
  ] });
  for (const [exp, imp] of [['kicad-sch', 'kicad-sch'], ['kicad-net', 'kicad-netlist'], ['eagle', 'eagle']]) {
    const { files } = await runExport(CIRCUIT_EXPORTS.find((e) => e.id === exp), { circuit: c });
    const back = importCircuit(imp, files[0].text, {});
    const uno = back.parts.find((p) => p.kind === 'arduino_uno');
    assert.ok(uno, `${exp}: the arduino_uno came back`);
    const b = Circuit.fromJSON({ parts: back.parts, wires: back.wires });
    const r = back.parts.find((p) => p.kind === 'resistor');
    assert.ok(joined(b.resolvedNets, `${uno.id}.d13`, `${r.id}.a`), `${exp}: d13 still drives the resistor`);
  }
});

test('interop round-trip ratchet: no format gets worse on the corpus sample', async (t) => {
  const root = process.env.EXAMPLES_DIR || corpusRoots(here)[0];
  if (!root) { t.skip('no example corpus (set EXAMPLES_DIR)'); return; }
  const ratchet = JSON.parse(readFileSync(path.join(here, '..', 'docs', 'interop-roundtrip-ratchet.json'), 'utf8'));
  const { measure } = await import('../scripts/interop-roundtrip.mjs');
  const res = await measure(root, ratchet.step);
  for (const [fmt, floor] of Object.entries(ratchet.floors)) {
    const got = res.formats[fmt];
    assert.ok(got.exact >= floor.exact && got.classed >= floor.classed,
      `${fmt} round trip got worse: ${JSON.stringify(got)} vs floor ${JSON.stringify(floor)}`);
    if (floor.bareClassed !== undefined) {
      assert.ok(got.bare.classed >= floor.bareClassed,
        `${fmt} without its sidecar got worse: ${JSON.stringify(got.bare)} vs ${floor.bareClassed}`);
    }
  }
});

// ── identity sidecar (src/model/exporters/identity-sidecar.js) ──────────

// An STC controller with its VCC rail symbol: none of SPICE, LTspice or
// Wokwi has an element for either.
const blink = () => Circuit.fromJSON({ vcc: 5, parts: [
  { id: 'U1', kind: 'stc15_mcu', params: {}, terminals: ['p1.0', 'vcc', 'gnd'], x: 0, y: 0 },
  { id: 'VCC', kind: 'vcc', params: {}, terminals: ['vcc'], x: 0, y: 0 },
  { id: 'R1', kind: 'resistor', params: { ohms: 220 }, terminals: ['a', 'b'], x: 0, y: 0 },
  { id: 'D1', kind: 'led', params: {}, terminals: ['anode', 'cathode'], x: 0, y: 0 },
], wires: [
  { from: 'U1', fromTerminal: 'p1.0', to: 'R1', toTerminal: 'a' },
  { from: 'R1', fromTerminal: 'b', to: 'D1', toTerminal: 'anode' },
  { from: 'D1', fromTerminal: 'cathode', to: 'U1', toTerminal: 'gnd' },
  { from: 'VCC', fromTerminal: 'vcc', to: 'U1', toTerminal: 'vcc' },
] });

test('lossy formats bring the controller home through the sidecar', async () => {
  for (const [exp, imp] of [['spice', 'spice'], ['ltspice-asc', 'ltspice-asc'], ['wokwi', 'wokwi']]) {
    const c = blink();
    const { files } = await runExport(CIRCUIT_EXPORTS.find((e) => e.id === exp), { circuit: c });
    const back = importCircuit(imp, files[0].text, {});
    assert.ok(back.sidecar, `${exp}: the sidecar was read`);
    const b = Circuit.fromJSON({ parts: back.parts, wires: back.wires });
    const u = b.parts.find((p) => p.kind === 'stc15_mcu');
    const r = b.parts.find((p) => p.kind === 'resistor');
    assert.ok(u && b.parts.some((p) => p.kind === 'vcc'), `${exp}: controller and rail restored`);
    assert.ok(joined(b.resolvedNets, `${u.id}.p1.0`, `${r.id}.a`), `${exp}: p1.0 still drives R1`);
    const bare = importCircuit(imp, files[0].text, { ignoreSidecar: true });
    assert.ok(!bare.parts.some((p) => p.kind === 'stc15_mcu'),
      `${exp}: the format itself cannot hold the controller (else this test proves nothing)`);
  }
});

test('an edited deck wins over its sidecar, and says so', async () => {
  const c = blink();
  const { files } = await runExport(CIRCUIT_EXPORTS.find((e) => e.id === 'spice'), { circuit: c });
  const edited = files[0].text.replace(/^(R\S*\s+\S+\s+\S+\s+)\S+/m, '$12k');
  assert.notEqual(edited, files[0].text, 'the resistor card was edited');
  const back = importCircuit('spice', edited, {});
  assert.ok(!back.sidecar, 'sidecar ignored');
  assert.equal(back.parts.find((p) => p.kind === 'resistor').params.ohms, 2000, 'the edit is kept');
  assert.ok(back.warnings.some((w) => /edited after BrickWright exported it/.test(w)));
});

test('the sidecar is invisible to simulators and position-blind in Wokwi', async () => {
  const c = blink();
  const deck = (await runExport(CIRCUIT_EXPORTS.find((e) => e.id === 'spice'), { circuit: c })).files[0].text;
  const bare = (await runExport(CIRCUIT_EXPORTS.find((e) => e.id === 'spice'), { circuit: c, noSidecar: true })).files[0].text;
  const cards = (t) => t.split('\n').filter((l) => l.trim() && !l.trim().startsWith('*'));
  assert.deepEqual(cards(deck), cards(bare), 'only comment lines were added');
  const asc = (await runExport(CIRCUIT_EXPORTS.find((e) => e.id === 'ltspice-asc'), { circuit: c })).files[0].text;
  assert.ok(asc.split('\n').filter((l) => l.includes('bw-circuit')).every((l) => /^TEXT .* ;bw-circuit /.test(l)),
    'LTspice: comment TEXT only');
  const doc = JSON.parse((await runExport(CIRCUIT_EXPORTS.find((e) => e.id === 'wokwi'), { circuit: c })).files[0].text);
  doc.parts.forEach((p) => { p.top += 40; p.left -= 12; });
  assert.ok(importCircuit('wokwi', JSON.stringify(doc), {}).sidecar, 'moving parts in Wokwi keeps the sidecar');
});

test('two instances of one symbol keep their own pins in KiCad', async () => {
  // i8086-blink: two 74hc138s, the second using y3b. The library symbol was
  // generated from the FIRST instance's pins, so y3b came back as y0b.
  const all = ['a', 'b', 'c', 'g1', 'g2ab', 'g2bb', 'y0b', 'y1b', 'y2b', 'y3b', 'y4b', 'y5b', 'y6b', 'y7b', 'vcc', 'gnd'];
  const c = Circuit.fromJSON({ vcc: 5, parts: [
    { id: 'U1', kind: '74hc138', params: {}, terminals: all, x: 0, y: 0 },
    { id: 'U2', kind: '74hc138', params: {}, terminals: all, x: 0, y: 0 },
    { id: 'R1', kind: 'resistor', params: { ohms: 1e3 }, terminals: ['a', 'b'], x: 0, y: 0 },
    { id: 'R2', kind: 'resistor', params: { ohms: 1e3 }, terminals: ['a', 'b'], x: 0, y: 0 },
  ], wires: [
    { from: 'U1', fromTerminal: 'y0b', to: 'R1', toTerminal: 'a' },
    { from: 'U2', fromTerminal: 'y3b', to: 'R2', toTerminal: 'a' },
    { from: 'R1', fromTerminal: 'b', to: 'R2', toTerminal: 'b' },
  ] });
  for (const [exp, imp] of [['kicad-sch', 'kicad-sch'], ['kicad-net', 'kicad-netlist']]) {
    const { files } = await runExport(CIRCUIT_EXPORTS.find((e) => e.id === exp), { circuit: c });
    const back = importCircuit(imp, files[0].text, {});
    const b = Circuit.fromJSON({ parts: back.parts, wires: back.wires });
    const sig = (cc) => cc.resolvedNets.map((n) => n.terminals.map((t) => `${cc.parts.find((p) => p.id === t.part).kind}.${t.terminal}`).sort().join(',')).sort();
    assert.deepEqual(sig(b), sig(c), `${exp}: same nets`);
  }
});

test('the sidecar survives an .asc handed over as UTF-16LE bytes', async () => {
  const asc = (await runExport(CIRCUIT_EXPORTS.find((e) => e.id === 'ltspice-asc'), { circuit: blink() })).files[0].text;
  const bytes = new Uint8Array(asc.length * 2 + 2); bytes[0] = 0xff; bytes[1] = 0xfe;
  for (let i = 0; i < asc.length; i++) { const c = asc.charCodeAt(i); bytes[2 + 2 * i] = c & 0xff; bytes[3 + 2 * i] = c >> 8; }
  const back = importCircuit('ltspice-asc', bytes, {});
  assert.ok(back.sidecar && back.parts.some((p) => p.kind === 'stc15_mcu'));
});
