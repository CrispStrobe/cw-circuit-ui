#!/usr/bin/env node
/**
 * Our circuit -> circuitgen offline netlist JSON (components + nets),
 * deterministic plan shared with from-circuitgen.mjs.
 */
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSource, sourceMeta } from './common.mjs';
import { paramsOf, valueFor } from './part-values.mjs';

const safe = (s, fb = 'x') => {
  let t = String(s).replace(/[^A-Za-z0-9_]/g, '_');
  if (!t) t = fb;
  if (/^\d/.test(t)) t = 'n_' + t;
  return t.slice(0, 32);
};
const uniq = (base, used) => { let n = base, i = 2; while (used.has(n)) n = base.slice(0, 28) + '_' + i++; used.add(n); return n; };

// Builtin kinds supported by circuitgen and their exact pin names/shapes.
const BUILTIN = {
  resistor: { type: 'resistor', pins: ['a', 'b'], shape: 'two', map: { a: 'a', b: 'b' } },
  capacitor: { type: 'capacitor', pins: ['a', 'b'], shape: 'two', map: { a: 'a', b: 'b' } },
  polarized_cap: { type: 'capacitor', pins: ['a', 'b'], shape: 'two', map: { pos: 'a', neg: 'b' } },
  inductor: { type: 'inductor', pins: ['a', 'b'], shape: 'two', map: { a: 'a', b: 'b' } },
  diode: { type: 'diode', pins: ['a', 'b'], shape: 'two', map: { anode: 'a', cathode: 'b' } },
  zener: { type: 'diode', pins: ['a', 'b'], shape: 'two', map: { anode: 'a', cathode: 'b' } },
  led: { type: 'led', pins: ['a', 'b'], shape: 'two', map: { anode: 'a', cathode: 'b' } },
  switch: { type: 'switch', pins: ['a', 'b'], shape: 'two', map: { a: 'a', b: 'b' } },
  button: { type: 'switch', pins: ['a', 'b'], shape: 'two', map: { a: 'a', b: 'b' } },
  battery: { type: 'battery', pins: ['p', 'n'], shape: 'source', map: { pos: 'p', neg: 'n' } },
  vsource: { type: 'battery', pins: ['p', 'n'], shape: 'source', map: { pos: 'p', neg: 'n' } },
  isource: { type: 'dc_source', pins: ['p', 'n'], shape: 'source', map: { pos: 'p', neg: 'n' } },
  npn: { type: 'npn', pins: ['C', 'B', 'E'], shape: 'bjt', map: { collector: 'C', base: 'B', emitter: 'E' } },
  tip120: { type: 'npn', pins: ['C', 'B', 'E'], shape: 'bjt', map: { collector: 'C', base: 'B', emitter: 'E' } },
  pnp: { type: 'pnp', pins: ['C', 'B', 'E'], shape: 'bjt', map: { collector: 'C', base: 'B', emitter: 'E' } },
};
const VALUE_DEFAULT = { resistor: '1k', capacitor: '1u', polarized_cap: '10u', inductor: '1u', diode: 'D', led: 'LED', battery: '5', vsource: '5', isource: '1m' };

function shapePins(shape, cgPins) {
  // local pin coords in circuitgen grid units (GRID_PX=23 px)
  if (shape === 'two') return { a: { x: -2, y: 0 }, b: { x: 2, y: 0 } };
  if (shape === 'source') return { p: { x: 0, y: -2 }, n: { x: 0, y: 2 } };
  if (shape === 'bjt') return { C: { x: 1, y: -2 }, B: { x: -2, y: 0 }, E: { x: 1, y: 2 } };
  // _ic generated symbol: left ceil(n/2), right rest
  const n = cgPins.length;
  const left = cgPins.slice(0, Math.ceil(n / 2));
  const right = cgPins.slice(Math.ceil(n / 2));
  const out = {};
  left.forEach((p, i) => { out[p] = { x: -3.2, y: (i - (left.length - 1) / 2) * 1.0 }; });
  right.forEach((p, i) => { out[p] = { x: 3.2, y: (i - (right.length - 1) / 2) * 1.0 }; });
  return out;
}

export function buildCircuitgenInput(src) {
  const meta = sourceMeta(src);
  const components = [];
  const usedCids = new Set();
  const plan = { parts: {}, nets: {} };
  const netNames = new Map();
  const usedNets = new Set();
  let netN = 0;
  const netNameOf = (netId) => {
    if (netNames.has(netId)) return netNames.get(netId);
    let name;
    do { name = 'n' + (++netN); } while (usedNets.has(name));
    usedNets.add(name); netNames.set(netId, name); plan.nets[name] = netId;
    return name;
  };
  const sorted = [...meta.symbols.values()].sort((a, b) => a.id.localeCompare(b.id));
  const pinToNet = new Map();
  for (const sym of sorted) {
    const cid = uniq(safe(sym.id), usedCids);
    const ourPins = sym.pins;
    if (!ourPins.length) continue; // non-electrical annotation (e.g. light_path beam)
    const def = BUILTIN[sym.kind];
    let type, cgPins, ourToCg, shape;
    if (def && ourPins.length <= def.pins.length && ourPins.every(p => def.map[p.name])) {
      type = def.type; cgPins = def.pins.slice(); shape = def.shape;
      ourToCg = new Map(ourPins.map(p => [p.name, def.map[p.name]]));
    } else {
      // custom box symbol
      type = uniq(safe('bw_' + sym.kind), new Set()); // not a builtin
      const usedCp = new Set();
      ourToCg = new Map();
      cgPins = ourPins.map((p, i) => {
        const cp = uniq(safe(p.name || `pin${i + 1}`, `pin${i + 1}`).slice(0, 24), usedCp);
        ourToCg.set(p.name, cp); return cp;
      });
      shape = 'ic';
    }
    const local = shapePins(shape, cgPins);
    const vals = valueFor(sym.kind, paramsOf(src, sym.id));
    const canOmitPins = !!(def && cgPins.length === def.pins.length && cgPins.every(x => def.pins.includes(x)));
    components.push({
      id: cid, type,
      value: vals.cg ?? sym.kind,
      // Built-in types with their default pins omit the optional pins key so
      // circuitgen's classic two-terminal path accepts the netlist too.
      ...(canOmitPins ? {} : { pins: cgPins }),
    });
    const cgPinNet = {};
    for (const p of ourPins) if (p.netId != null) cgPinNet[ourToCg.get(p.name)] = p.netId;
    plan.parts[cid] = {
      partId: sym.id, kind: sym.kind, type, shape,
      value: vals.cg ?? sym.kind,
      cgPins, ourToCg: Object.fromEntries(ourToCg),
      localPins: Object.fromEntries(cgPins.map(p => [p, local[p]])),
      cgPinNet,
    };
    for (const p of ourPins) if (p.netId != null) pinToNet.set(`${cid}.${ourToCg.get(p.name)}`, netNameOf(p.netId));
  }
  const netsMap = new Map();
  for (const [ref, net] of pinToNet) {
    if (!netsMap.has(net)) netsMap.set(net, []);
    netsMap.get(net).push(ref);
  }
  const nets = [...netsMap.entries()].map(([name, pins]) => ({ name, pins }));
  return { raw: { components, nets }, plan };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const file = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--out');
  if (!file) throw new Error('usage: node scripts/baselines/to-circuitgen.mjs <circuit.json> [--out FILE]');
  const oi = args.indexOf('--out');
  const out = oi >= 0 ? args[oi + 1] : file.replace(/\.json$/i, '.circuitgen.json');
  const { raw, plan } = buildCircuitgenInput(loadSource(file));
  writeFileSync(out, JSON.stringify({ raw, plan }, null, 1));
  console.log(`wrote ${out}: ${raw.components.length} components, ${raw.nets.length} nets`);
}
