#!/usr/bin/env node
/**
 * Round-2 fair tscircuit adapter: real tscircuit component types + named pins,
 * supply nets as tscircuit nets (`net.GND` / `net.V5` ...), one layout mode at
 * a time. Round-1's all-generic `<chip>` input is kept in to-tscircuit.mjs and
 * is marked invalid in the doc.
 */
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSource, sourceMeta } from './common.mjs';
import { paramsOf, valueFor } from './part-values.mjs';

export function safeSelectorName(id) {
  let s = String(id).replace(/[^A-Za-z0-9_]/g, '_');
  if (!/^[A-Za-z_]/.test(s)) s = 'p_' + s;
  return s;
}

/**
 * Kind -> real tscircuit component. `pins` maps OUR projection pin name to
 * tscircuit's port number (selector `.pinN`). Extra props are plausible
 * non-semantic display values; the components' own validators require them.
 */
export const REAL_COMPONENTS = {
  resistor: { type: 'resistor', props: { resistance: '1k' }, pins: { a: 1, b: 2 } },
  capacitor: { type: 'capacitor', props: { capacitance: '100n' }, pins: { a: 1, b: 2 } },
  polarized_cap: { type: 'capacitor', props: { capacitance: '10u', polarized: true }, pins: { pos: 1, neg: 2 } },
  led: { type: 'led', props: {}, pins: { anode: 1, cathode: 2 } },
  diode: { type: 'diode', props: {}, pins: { anode: 1, cathode: 2 } },
  zener: { type: 'diode', props: { variant: 'zener' }, pins: { anode: 1, cathode: 2 } },
  npn: { type: 'transistor', props: { type: 'npn' }, pins: { collector: 1, base: 2, emitter: 3 } },
  tip120: { type: 'transistor', props: { type: 'npn' }, pins: { collector: 1, base: 2, emitter: 3 } },
  pnp: { type: 'transistor', props: { type: 'pnp' }, pins: { collector: 1, base: 2, emitter: 3 } },
  button: { type: 'pushbutton', props: {}, pins: { a: 1, b: 2 } },
  switch: { type: 'switch', props: {}, pins: { a: 1, b: 2 } },
  potentiometer: { type: 'potentiometer', props: { maxResistance: '10k', pinVariant: 'three_pin' }, pins: { a: 1, wiper: 2, b: 3 } },
  battery: { type: 'battery', props: { voltage: '5' }, pins: { pos: 1, neg: 2 } },
  vsource: { type: 'voltagesource', props: { voltage: '5' }, pins: { pos: 1, neg: 2 } },
  inductor: { type: 'inductor', props: { inductance: '1m' }, pins: { a: 1, b: 2 } },
};

/**
 * Build the per-part plan deterministically from (kind, pin names) so the
 * converter can invert it without any sidecar.
 * Returns { type, props, pinToSelector: Map(ourName -> 'pinN'), selectorToPin: Map('pinN' -> ourName),
 *           chipPinLabels?: {num -> ourName} }.
 */
export function planForPart(kind, pinNames) {
  const def = REAL_COMPONENTS[kind];
  if (def) {
    const allMapped = pinNames.length > 0 && pinNames.every(n => def.pins[n] != null);
    if (allMapped) {
      const pinToSelector = new Map(pinNames.map(n => [n, `pin${def.pins[n]}`]));
      const selectorToPin = new Map(pinNames.map(n => [`pin${def.pins[n]}`, n]));
      return { type: def.type, props: def.props, pinToSelector, selectorToPin, usedReal: true };
    }
  }
  const pinToSelector = new Map(pinNames.map((n, i) => [n, `pin${i + 1}`]));
  const selectorToPin = new Map(pinNames.map((n, i) => [`pin${i + 1}`, n]));
  return {
    type: 'chip', props: {}, pinToSelector, selectorToPin, usedReal: false,
    pinLabels: Object.fromEntries(pinNames.map((n, i) => [i + 1, n])),
  };
}

/** Map our supply port text to a tscircuit net name its power/ground regex recognizes. */
export function tscSupplyNetName(text, port) {
  const t = String(text ?? '').trim();
  if (port === 'gnd' || /gnd/i.test(t)) return 'GND';
  const m = t.match(/^([+-])?\s*(\d+(?:\.\d+)?)\s*V$/i);
  if (m) {
    const num = m[2].replace('.', '_');
    return m[1] === '-' ? `VN${num}` : `V${num}`;
  }
  if (/^(vcc|vdd|vee|vss)$/i.test(t)) return t.toUpperCase();
  let s = t.replace(/[^A-Za-z0-9_]/g, '_').replace(/^_+|_+$/g, '');
  if (!s) s = port === 'gnd' ? 'GND' : 'VCC';
  if (!/^V/i.test(s)) s = 'V_' + s;
  return s;
}

export const FAIR_LAYOUT_MODES = {
  default: {}, // core 0.0.2548 selects match-adapt (matchpack) when no child has schX/schY
  'match-adapt': { schLayout: { matchAdapt: true } },
  grid: { schLayout: { grid: true } },
  flex: { schLayout: { flex: true } },
  relative: { schLayout: { layoutMode: 'relative' } },
};

export function toTscircuitFairSpec(src) {
  const meta = sourceMeta(src);
  const ids = [...meta.symbols.keys()].sort();
  const usedNames = new Map();
  const components = [];
  for (const id of ids) {
    const sym = meta.symbols.get(id);
    let name = safeSelectorName(id);
    const base = name; let n = 2;
    while ([...usedNames.values()].includes(name)) name = `${base}_${n++}`;
    usedNames.set(id, name);
    const pinNames = sym.pins.map(p => p.name);
    const plan = planForPart(sym.kind, pinNames);
    const vals = valueFor(sym.kind, paramsOf(src, id));
    components.push({
      id, name, kind: sym.kind,
      type: plan.type, props: { ...plan.props, ...(vals.tsc || {}) },
      ...(plan.pinLabels ? { pinLabels: plan.pinLabels } : {}),
      pins: sym.pins.map(p => ({
        name: p.name, netId: p.netId,
        selector: `${name}.${plan.pinToSelector.get(p.name)}`,
      })),
    });
  }
  // Group pins by net.
  const netPins = new Map();
  for (const c of components) for (const p of c.pins) {
    if (p.netId == null) continue;
    if (!netPins.has(p.netId)) netPins.set(p.netId, []);
    netPins.get(p.netId).push({ component: c.name, pinName: p.name, selector: p.selector });
  }
  const traces = [];
  const netNaming = [];
  for (const [netId, pins] of [...netPins.entries()].sort((a, b) => String(a[0]).localeCompare(String(b[0])))) {
    const port = meta.portByNet.get(netId);
    if (port) {
      const netName = tscSupplyNetName(port.text, port.port);
      netNaming.push({ netId, port: port.port, portText: port.text, tscNet: netName, pins: pins.length });
      for (const p of pins) traces.push({ from: p.selector, to: `net.${netName}`, netId, supply: true });
      continue;
    }
    if (pins.length < 2) continue;
    // span chain through pins, avoiding same-component self-traces
    const ordered = [...pins].sort((a, b) => a.component.localeCompare(b.component) || a.pinName.localeCompare(b.pinName));
    let anchor = ordered[0];
    for (let i = 1; i < ordered.length; i++) {
      let next = ordered[i];
      if (next.component === anchor.component) continue;
      traces.push({ from: anchor.selector, to: next.selector, netId, supply: false });
      anchor = next;
    }
  }
  return { components, traces, netNaming };
}

export function toTsx(spec, mode = 'default') {
  const lines = [
    '// Generated by scripts/baselines/to-tscircuit-fair.mjs',
    'import { Circuit, Board, Resistor, Capacitor, Led, Diode, Transistor, PushButton, Switch, Potentiometer, Battery, VoltageSource, Inductor, Chip, Trace } from "@tscircuit/core"',
    '',
    'export default async function render() {',
    '  const circuit = new Circuit()',
    `  const board = new Board({ width: "120mm", height: "100mm", ...${JSON.stringify(FAIR_LAYOUT_MODES[mode] || {})} })`,
    '  circuit.add(board)',
  ];
  const ctor = {
    resistor: 'Resistor', capacitor: 'Capacitor', led: 'Led', diode: 'Diode',
    transistor: 'Transistor', pushbutton: 'PushButton', switch: 'Switch',
    potentiometer: 'Potentiometer', battery: 'Battery', voltagesource: 'VoltageSource',
    inductor: 'Inductor', chip: 'Chip',
  };
  for (const c of spec.components) {
    const extra = c.pinLabels ? `, pinLabels: ${JSON.stringify(c.pinLabels)}` : '';
    lines.push(`  board.add(new ${ctor[c.type]}({ name: ${JSON.stringify(c.name)}, ...${JSON.stringify(c.props)}${extra} }))`);
  }
  for (const t of spec.traces) lines.push(`  board.add(new Trace({ from: ${JSON.stringify(t.from)}, to: ${JSON.stringify(t.to)} }))`);
  lines.push('  await circuit.renderUntilSettled()', '  return circuit.getCircuitJson()', '}', '');
  return lines.join('\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const file = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--out-base' && args[i - 1] !== '--mode');
  if (!file) throw new Error('usage: node scripts/baselines/to-tscircuit-fair.mjs <circuit.json> [--out-base PATH] [--mode MODE]');
  const bi = args.indexOf('--out-base');
  const base = bi >= 0 ? args[bi + 1] : file.replace(/\.json$/i, '.tscircuit-fair');
  const mi = args.indexOf('--mode'); const mode = mi >= 0 ? args[mi + 1] : 'default';
  const spec = toTscircuitFairSpec(loadSource(file));
  writeFileSync(base + '.tsx', toTsx(spec, mode));
  writeFileSync(base + '.spec.json', JSON.stringify({ mode, ...spec }, null, 1));
  console.log(`wrote ${base}.tsx / .spec.json: ${spec.components.length} parts, ${spec.traces.length} traces, mode=${mode}`);
}
