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
  }
});
