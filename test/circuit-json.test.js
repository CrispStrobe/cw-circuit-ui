/**
 * tscircuit Circuit JSON bidirectional interchange tests.
 *
 * Hand cases cover a resistive divider, an LED + resistor seated on a
 * breadboard (connectivity must come from resolvedNets, not raw wires), an
 * MCU circuit, lossy-kind identity carry, and the unknown-ftype generic chip.
 * The corpus round-trip ratchet lives in the shared interop oracle
 * (scripts/interop-roundtrip.mjs, pair ['circuit-json', 'circuit-json'] and
 * docs/interop-roundtrip-ratchet.json).
 *
 * @module
 */

import './_setup.js';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { Circuit, resetIds } from '../src/model/circuit.js';
import { extractNetlist } from '../src/model/netlist.js';
import { FOOTPRINTS, computeLeadMap } from '../src/model/footprints.js';
import { toCircuitJson } from '../src/model/exporters/circuit-json.js';
import { CIRCUIT_EXPORTS, runExport } from '../src/model/exporters/registry.js';
import { importCircuitJson, looksLikeCircuitJson } from '../src/importers/circuit-json.js';
import { importCircuit, getSupportedFormats, IMPORT_FORMATS } from '../src/importers/index.js';
import { detectFormat } from '../src/importers/detect.js';

// Optional zod validation: circuit-json is a devDependency candidate, not
// installed in this shared node_modules. Try the normal package name, then an
// explicit module path / the out-of-tree schem-baselines install.
async function loadCircuitJsonModule() {
  const candidates = [];
  candidates.push('circuit-json');
  if (process.env.CIRCUIT_JSON_MODULE) candidates.push(process.env.CIRCUIT_JSON_MODULE);
  candidates.push('/mnt/volume1/tools/schem-baselines/tscircuit/node_modules/circuit-json/dist/index.mjs');
  for (const spec of candidates) {
    try {
      const mod = await import(spec.startsWith('/') ? pathToFileURL(spec).href : spec);
      if (mod.any_circuit_element) return mod;
    } catch { /* try next */ }
  }
  return null;
}
const circuitJsonSchema = await loadCircuitJsonModule();

// ── helpers ──────────────────────────────────────────────────────

function roundTrip(circuit, opts = {}) {
  const { text, report } = toCircuitJson(circuit, opts);
  const elements = JSON.parse(text);
  const imported = importCircuitJson(text);
  const back = Circuit.fromJSON({ parts: imported.parts, wires: imported.wires });
  return { text, elements, report, imported, back };
}

/** Pin-pair partition: sorted `kind.terminal` multisets per multi-pin net. */
function partition(circuit, { withKind = true } = {}) {
  const nl = extractNetlist(circuit);
  const kindByPart = new Map(nl.parts.map(p => [p.partId, p.kind]));
  const nets = [];
  for (const net of nl.nets) {
    const pins = net.nodes.map(n => withKind
      ? `${kindByPart.get(n.partId)}.${n.pin}`
      : `${n.pin}`);
    if (pins.length < 2) continue;
    pins.sort();
    nets.push(pins.join(','));
  }
  nets.sort();
  return nets.join('|');
}

function dividerCircuit() {
  return Circuit.fromJSON({
    vcc: 5,
    parts: [
      { id: 'vcc1', kind: 'vcc', params: {}, x: 0, y: 0 },
      { id: 'gnd1', kind: 'gnd', params: {}, x: 0, y: 100 },
      { id: 'r1', kind: 'resistor', params: { ohms: 1000 }, x: 50, y: 0 },
      { id: 'r2', kind: 'resistor', params: { ohms: 2000 }, x: 150, y: 0 },
      { id: 'led1', kind: 'led', params: { color: 'red' }, x: 250, y: 0 },
    ],
    wires: [
      { from: 'vcc1', fromTerminal: 'vcc', to: 'r1', toTerminal: 'a' },
      { from: 'r1', fromTerminal: 'b', to: 'r2', toTerminal: 'a' },
      { from: 'r2', fromTerminal: 'b', to: 'led1', toTerminal: 'anode' },
      { from: 'led1', fromTerminal: 'cathode', to: 'gnd1', toTerminal: 'gnd' },
    ],
  });
}

function seatedLedCircuit() {
  resetIds();
  const c = new Circuit(5.0);
  const bb = c.addPart('breadboard', {}, 500, 300);
  const bat = c.addPart('vsource', { volts: 5 }, 100, 100);
  const r1 = c.addPart('resistor', { ohms: 1000 }, 0, 0);
  const led = c.addPart('led', { color: 'red' }, 0, 0);
  c.seatPart(r1.id, bb.id, computeLeadMap(FOOTPRINTS.resistor, 'b5'));
  c.seatPart(led.id, bb.id, computeLeadMap(FOOTPRINTS.led, 'c9'));
  c.addTapWire(bat.id, 'pos', bb.id, 'a5');
  c.addTapWire(bat.id, 'neg', bb.id, 'a10');
  return c;
}

function mcuCircuit() {
  return Circuit.fromJSON({
    vcc: 5,
    parts: [
      { id: 'u1', kind: 'mcu', params: { pins: ['P1.0', 'P1.1'] }, x: 0, y: 0 },
      { id: 'r1', kind: 'resistor', params: { ohms: 220 }, x: 100, y: 0 },
      { id: 'led1', kind: 'led', params: { color: 'green' }, x: 200, y: 0 },
      { id: 'btn1', kind: 'button', params: {}, x: 100, y: 100 },
      { id: 'vcc1', kind: 'vcc', params: {}, x: 0, y: -100 },
      { id: 'gnd1', kind: 'gnd', params: {}, x: 0, y: 100 },
    ],
    wires: [
      { from: 'vcc1', fromTerminal: 'vcc', to: 'u1', toTerminal: 'VCC' },
      { from: 'u1', fromTerminal: 'P1.0', to: 'r1', toTerminal: 'a' },
      { from: 'r1', fromTerminal: 'b', to: 'led1', toTerminal: 'anode' },
      { from: 'led1', fromTerminal: 'cathode', to: 'gnd1', toTerminal: 'gnd' },
      { from: 'u1', fromTerminal: 'P1.1', to: 'btn1', toTerminal: 'a' },
      { from: 'btn1', fromTerminal: 'b', to: 'gnd1', toTerminal: 'gnd' },
    ],
  });
}

// ── hand cases ───────────────────────────────────────────────────

describe('Circuit JSON export: source domain', () => {
  it('divider exports components, ports, power/ground nets and traces', () => {
    const { elements, report, imported, back } = roundTrip(dividerCircuit());
    assert.equal(report.components, 3);
    assert.equal(report.ports, 6);
    assert.deepEqual(report.lossy, []);

    const components = elements.filter(e => e.type === 'source_component');
    assert.deepEqual(components.map(c => c.ftype).sort(),
      ['simple_led', 'simple_resistor', 'simple_resistor']);
    const resistors = components.filter(c => c.ftype === 'simple_resistor');
    assert.deepEqual(resistors.map(r => r.resistance).sort((a, b) => a - b), [1000, 2000]);
    const led = components.find(c => c.ftype === 'simple_led');
    assert.equal(led.color, 'red');

    const ports = elements.filter(e => e.type === 'source_port');
    const ledPorts = ports.filter(p => p.source_component_id === led.source_component_id);
    assert.deepEqual(ledPorts.sort((a, b) => a.pin_number - b.pin_number).map(p => p.name),
      ['anode', 'cathode']);
    for (const p of ports) assert.ok(Number.isInteger(p.pin_number) && p.pin_number >= 1);

    const nets = elements.filter(e => e.type === 'source_net');
    assert.ok(nets.some(n => n.name === 'VCC' && n.is_power === true));
    assert.ok(nets.some(n => n.name === 'GND' && n.is_ground === true));
    assert.ok(!components.some(c => c.name === 'vcc1' || c.name === 'gnd1'),
      'VCC/GND parts become source_net elements, not components');

    const traces = elements.filter(e => e.type === 'source_trace');
    assert.equal(traces.length, 4);
    assert.ok(traces.some(t => t.connected_source_port_ids.length === 2));

    assert.deepEqual(imported.warnings, []);
    assert.equal(partition(dividerCircuit()), partition(back));
    assert.equal(back.parts.find(p => p.kind === 'resistor').params.ohms !== undefined, true);
    assert.deepEqual(
      back.parts.filter(p => p.kind === 'resistor').map(p => p.params.ohms).sort((a, b) => a - b),
      [1000, 2000]);
  });

  it('breadboard-seated LED + resistor exports resolved connectivity, not raw wires', () => {
    const c = seatedLedCircuit();
    const { elements, report, imported, back } = roundTrip(c);
    assert.ok(report.skipped.some(s => s.kind === 'breadboard'));
    assert.ok(!elements.some(e => e.type === 'source_component' && /breadboard/i.test(e.name || '')),
      'breadboard is dissolved, not exported as a component');

    const traces = elements.filter(e => e.type === 'source_trace');
    const portName = new Map(elements.filter(e => e.type === 'source_port')
      .map(p => [p.source_port_id, p.name]));
    const componentOf = new Map(elements.filter(e => e.type === 'source_port')
      .map(p => [p.source_port_id, p.source_component_id]));
    const ftypeOf = new Map(elements.filter(e => e.type === 'source_component')
      .map(c => [c.source_component_id, c.ftype]));
    const pairs = traces.flatMap(t => {
      const ps = t.connected_source_port_ids.map(id => ({
        type: ftypeOf.get(componentOf.get(id)), pin: portName.get(id),
      }));
      const out = [];
      for (let i = 1; i < ps.length; i++) out.push([ps[0], ps[i]]);
      return out;
    });
    const hasPair = (a, b) => pairs.some(([x, y]) =>
      (x.type === a.type && x.pin === a.pin && y.type === b.type && y.pin === b.pin)
      || (x.type === b.type && x.pin === b.pin && y.type === a.type && y.pin === a.pin));
    assert.ok(hasPair({ type: 'simple_resistor', pin: 'a' }, { type: 'simple_power_source', pin: 'pos' }));
    assert.ok(hasPair({ type: 'simple_resistor', pin: 'b' }, { type: 'simple_led', pin: 'anode' }));
    assert.ok(hasPair({ type: 'simple_led', pin: 'cathode' }, { type: 'simple_power_source', pin: 'neg' }));

    assert.deepEqual(imported.warnings, []);
    assert.equal(partition(c), partition(back));
  });

  it('MCU circuit exports as simple_chip with its named ports and round-trips', () => {
    const c = mcuCircuit();
    const { elements, report, imported, back } = roundTrip(c);
    const comps = elements.filter(e => e.type === 'source_component');
    const chip = comps.find(cp => cp.ftype === 'simple_chip');
    assert.ok(chip, 'mcu exports with ftype simple_chip');
    assert.ok(report.lossy.every(l => l.kind !== 'mcu'), 'generic chip mcu has an exact simple_chip mapping');
    const ports = elements.filter(e => e.type === 'source_port' && e.source_component_id === chip.source_component_id);
    const names = ports.map(p => p.name);
    assert.ok(names.includes('P1.0') && names.includes('P1.1'));
    assert.ok(names.includes('VCC'));

    assert.deepEqual(imported.warnings, []);
    assert.equal(back.parts.find(p => p.kind === 'mcu').terminals.includes('P1.0'), true);
    assert.equal(partition(c), partition(back));
  });

  it('reports lossy kinds and dropped parameters honestly', () => {
    const c = Circuit.fromJSON({
      parts: [
        { id: 'ldr1', kind: 'ldr', params: { rLight: 100, rDark: 10000 }, x: 0, y: 0 },
        { id: 'u1', kind: 'arduino_uno', params: {}, x: 0, y: 0 },
        { id: 'q1', kind: 'npn', params: { beta: 100 }, x: 0, y: 0 },
      ],
      wires: [],
    });
    const { report } = roundTrip(c, { schematic: false });
    assert.ok(report.lossy.some(l => l.kind === 'ldr' && /simple_resistor/.test(l.reason)));
    assert.ok(report.kindsWithoutEquivalent.includes('arduino_uno'));
    assert.ok(report.droppedParams.beta >= 1);
    assert.ok(report.paramLossy.some(p => p.kind === 'npn' && p.fields.includes('beta')));
  });

  it('carries exact kinds for generic/lossy ftypes and restores them on import', () => {
    const c = Circuit.fromJSON({
      parts: [
        { id: 'u1', kind: 'arduino_uno', params: {}, x: 0, y: 0 },
        { id: 'r1', kind: 'ldr', params: { rLight: 100, rDark: 10000 }, x: 0, y: 0 },
        { id: 'c1', kind: 'polarized_cap', params: { farads: 1e-5 }, x: 0, y: 0 },
        { id: 'd1', kind: 'zener', params: { vz: 5.1 }, x: 0, y: 0 },
        { id: 'led1', kind: 'rgb_led', params: {}, x: 0, y: 0 },
        { id: 'sw1', kind: 'slide_switch', params: {}, x: 0, y: 0 },
        { id: 'u2', kind: 'lm741', params: {}, x: 0, y: 0 },
        { id: 'b1', kind: 'battery_aa', params: { volts: 1.5 }, x: 0, y: 0 },
      ],
      wires: [],
    });
    const { elements, imported } = roundTrip(c, { schematic: false });
    const comps = elements.filter(e => e.type === 'source_component');
    for (const kind of ['arduino_uno', 'ldr', 'polarized_cap', 'zener', 'rgb_led', 'slide_switch', 'lm741', 'battery_aa']) {
      const comp = comps.find(cp => cp.manufacturer_part_number === kind);
      assert.ok(comp, `${kind} carries its identity in manufacturer_part_number`);
      assert.ok(comp.ftype.startsWith('simple_'), `${kind} still declares a spec ftype`);
    }
    assert.deepEqual(imported.unmapped, []);
    const kinds = imported.parts.map(p => p.kind).sort();
    assert.deepEqual(kinds, ['arduino_uno', 'battery_aa', 'ldr', 'lm741', 'polarized_cap', 'rgb_led', 'slide_switch', 'zener']);
    const back = Circuit.fromJSON({ parts: imported.parts, wires: imported.wires });
    assert.equal(back.netlistError, null);
  });
});

describe('Circuit JSON import', () => {
  it('maps source_* elements to our kinds/terminals and ignores pcb_*', () => {
    const json = [
      { type: 'source_component', ftype: 'simple_resistor', source_component_id: 'c1', name: 'R1', resistance: '4k7' },
      { type: 'source_port', source_port_id: 'p1', name: 'a', pin_number: 1, source_component_id: 'c1' },
      { type: 'source_port', source_port_id: 'p2', name: 'b', pin_number: 2, source_component_id: 'c1' },
      { type: 'source_component', ftype: 'simple_led', source_component_id: 'c2', name: 'LED1', color: 'blue' },
      { type: 'source_port', source_port_id: 'p3', name: 'anode', pin_number: 1, source_component_id: 'c2' },
      { type: 'source_port', source_port_id: 'p4', name: 'cathode', pin_number: 2, source_component_id: 'c2' },
      { type: 'source_trace', source_trace_id: 't1', connected_source_port_ids: ['p2', 'p3'], connected_source_net_ids: [] },
      { type: 'pcb_component', pcb_component_id: 'pc1', source_component_id: 'c1', center: { x: 100, y: 200 } },
      { type: 'schematic_component', schematic_component_id: 'sc1', source_component_id: 'c1', center: { x: 1, y: 2 }, size: { width: 1, height: 1 } },
    ];
    const text = JSON.stringify(json);
    assert.equal(looksLikeCircuitJson(text), true);
    assert.equal(detectFormat(text, 'whatever.json'), 'circuit-json');

    const r = importCircuit('circuit-json', text);
    assert.deepEqual(r.warnings, []);
    assert.equal(r.parts.length, 2);
    const r1 = r.parts.find(p => p.kind === 'resistor');
    assert.equal(r1.params.ohms, 4700);
    assert.deepEqual(r1.terminals, ['a', 'b']);
    assert.equal(r1.x, 0);
    assert.equal(r1.y, 0);
    const led = r.parts.find(p => p.kind === 'led');
    assert.equal(led.params.color, 'blue');
    assert.equal(r.wires.length, 1);
    assert.equal(r.wires[0].fromTerminal, 'b');
    assert.equal(r.wires[0].toTerminal, 'anode');
  });

  it('unknown ftypes become a generic chip with all ports + an unmapped warning', () => {
    const text = JSON.stringify([
      { type: 'source_component', ftype: 'mystery_widget', source_component_id: 'c1', name: 'U9' },
      { type: 'source_port', source_port_id: 'p1', name: 'in', pin_number: 1, source_component_id: 'c1' },
      { type: 'source_port', source_port_id: 'p2', name: 'out', pin_number: 2, source_component_id: 'c1' },
      { type: 'source_component', ftype: 'simple_resistor', source_component_id: 'c2', name: 'R1', resistance: 100 },
      { type: 'source_port', source_port_id: 'p3', name: 'a', pin_number: 1, source_component_id: 'c2' },
      { type: 'source_trace', source_trace_id: 't1', connected_source_port_ids: ['p2', 'p3'], connected_source_net_ids: [] },
    ]);
    const r = importCircuitJson(text);
    assert.equal(r.parts.length, 2);
    const chip = r.parts.find(p => p.id === 'u9');
    assert.equal(chip.kind, 'mcu');
    assert.deepEqual(chip.terminals, ['in', 'out']);
    assert.equal(r.unmapped.length, 1);
    assert.equal(r.unmapped[0].ref, 'U9');
    assert.match(r.unmapped[0].value, /mystery_widget/);
    assert.ok(r.warnings.some(w => /mystery_widget/.test(w) && /U9/.test(w)));
    assert.equal(r.wires.length, 1);
    // The generic chip's custom terminals still load and solve.
    const c = Circuit.fromJSON({ parts: r.parts, wires: r.wires });
    assert.equal(c.netlistError, null);
    assert.ok(c.resolvedNets.some(n => n.terminals.some(t => t.part === chip.id && t.terminal === 'out')));
  });

  it('rejects non-Circuit-JSON input with a named warning', () => {
    const r = importCircuitJson('{"parts": []}');
    assert.equal(r.parts.length, 0);
    assert.ok(r.warnings.some(w => /top-level JSON array/i.test(w)));
    assert.equal(looksLikeCircuitJson('{"parts": []}'), false);
    assert.equal(looksLikeCircuitJson('not json'), false);
  });
});

describe('Circuit JSON registration', () => {
  it('is registered both ways with bilingual labels and reachable through detect', () => {
    const exp = CIRCUIT_EXPORTS.find(e => e.id === 'circuit-json');
    assert.ok(exp, 'exporter registered');
    assert.ok(exp.label && exp.labelDe);
    const fmt = IMPORT_FORMATS.find(f => f.id === 'circuit-json');
    assert.ok(fmt, 'importer menu entry exists');
    assert.ok(fmt.label && fmt.labelDe);
    assert.ok(getSupportedFormats().includes('circuit-json'));

    const text = toCircuitJson(dividerCircuit()).text;
    assert.equal(detectFormat(text, 'anything.json'), 'circuit-json');
    assert.equal(detectFormat(JSON.stringify({ parts: [], wires: [] }), 'circuit.json'), null);
  });

  it('runs through the export registry with a report', async () => {
    const exp = CIRCUIT_EXPORTS.find(e => e.id === 'circuit-json');
    const { files, report } = await runExport(exp, { circuit: dividerCircuit() });
    assert.equal(files.length, 1);
    assert.ok(files[0].text.length > 0);
    assert.equal(files[0].mime, 'application/json');
    assert.ok(Array.isArray(report.skipped));
    assert.ok(Array.isArray(report.warnings));
    const parsed = JSON.parse(files[0].text);
    assert.ok(Array.isArray(parsed));
    assert.ok(parsed.some(e => e.type === 'source_component'));
  });
});

describe('Circuit JSON zod validation', () => {
  it('every exported element validates with circuit-json schemas', {
    skip: !circuitJsonSchema && 'circuit-json package not resolvable (optional devDependency)',
  }, () => {
    const mixed = Circuit.fromJSON({
      parts: [
        { id: 'r1', kind: 'resistor', params: { ohms: 4700 }, x: 0, y: 0 },
        { id: 'c1', kind: 'capacitor', params: { farads: 1e-6 }, x: 0, y: 0 },
        { id: 'l1', kind: 'inductor', params: { henrys: 1e-3 }, x: 0, y: 0 },
        { id: 'd1', kind: 'diode', params: {}, x: 0, y: 0 },
        { id: 'led1', kind: 'led', params: { color: 'green' }, x: 0, y: 0 },
        { id: 'q1', kind: 'npn', params: {}, x: 0, y: 0 },
        { id: 'q2', kind: 'pnp', params: {}, x: 0, y: 0 },
        { id: 'm1', kind: 'nmos', params: {}, x: 0, y: 0 },
        { id: 'm2', kind: 'pmos', params: {}, x: 0, y: 0 },
        { id: 'sw1', kind: 'switch', params: {}, x: 0, y: 0 },
        { id: 'sw2', kind: 'slide_switch', params: {}, x: 0, y: 0 },
        { id: 'b1', kind: 'button', params: {}, x: 0, y: 0 },
        { id: 'pot1', kind: 'potentiometer', params: { ohms: 10000 }, x: 0, y: 0 },
        { id: 'v1', kind: 'vsource', params: { volts: 9 }, x: 0, y: 0 },
        { id: 'i1', kind: 'isource', params: { amps: 0.001 }, x: 0, y: 0 },
        { id: 'u1', kind: 'opamp', params: {}, x: 0, y: 0 },
        { id: 'u2', kind: 'mcu', params: { pins: ['P1.0'] }, x: 0, y: 0 },
      ],
      wires: [],
    });
    const cases = [dividerCircuit(), seatedLedCircuit(), mcuCircuit(), mixed];
    for (const circuit of cases) {
      const { elements } = roundTrip(circuit);
      for (const el of elements) {
        const result = circuitJsonSchema.any_circuit_element.safeParse(el);
        assert.equal(result.success, true,
          `${el.type} failed zod validation: ${result.success ? '' : JSON.stringify(result.error.issues.slice(0, 3))}`);
      }
    }
  });
});
