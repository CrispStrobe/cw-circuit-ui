#!/usr/bin/env node
/**
 * Round-2 fair schematizer adapter.
 * Two-pin parts get a KiCad-R-style slender vertical symbol (body 2.032 x
 * 5.08 mm, pins at (0,+/-3.81 mm), pin length 1.27 mm, one top pin and one
 * bottom pin, exactly like KiCad Device:R/C/LED's pin axis). Multi-pin parts
 * keep the generic labelled box of to-schematizer.mjs. Embedded symbol
 * definitions, pin names/numbers and 2.54 mm grid unchanged.
 *
 * Also emits SKiDL's per-component and per-net hint keys (`symtx`,
 * `orientation_locked`, `fields`; `stub`, `stub_explicit`, `netio`,
 * `implicit`, `attrs`) with their SKiDL defaults. For our circuits SKiDL's
 * build_generic_netlist leaves stub=false / netio="" unless the caller set
 * them; power nets are instead named GND/VCC/+NV as in round 1.
 */
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSource, sourceMeta, netNames } from './common.mjs';
import { paramsOf, valueFor } from './part-values.mjs';

const MM = 2.54;
const BODY_HALF_W = 5.08;
const PIN_LEN = 2.54;

function hashPinNames(kind, names) {
  const sig = `${kind}|${names.join('|')}`;
  let h = 2166136261 >>> 0;
  for (let i = 0; i < sig.length; i++) {
    h ^= sig.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h.toString(36);
}

function makeGenericSymbol(kind, pinNames, twoPin = false) {
  const suffix = `${kind}_${hashPinNames(kind, pinNames)}`;
  const libId = `bw:${suffix}`;
  const n = pinNames.length;
  const units = { 1: { pins: [] } };
  const draw = [];
  const addPin = (num, name, x, y, orient, length = PIN_LEN) => {
    units[1].pins.push({ num: String(num), name, x, y, orient });
    draw.push(['pin', 'passive', 'line', ['at', x, y, orient], ['length', length],
      ['name', name, ['effects', ['font', ['size', 1.27, 1.27]]]],
      ['number', String(num), ['effects', ['font', ['size', 1.27, 1.27]]]]]);
  };
  if (twoPin) {
    // KiCad Device:R-style geometry (short-axis pins, default vertical)
    const hw = 1.016, hh = 2.54, lead = 1.27, tip = hh + lead; // 3.81 mm
    draw.push(['rectangle', ['start', -hw, -hh], ['end', hw, hh],
      ['stroke', ['width', 0.254], ['type', 'default']], ['fill', ['type', 'background']]]);
    addPin(1, pinNames[0], 0, tip, 270, lead);
    addPin(2, pinNames[1], 0, -tip, 90, lead);
  } else {
    const leftN = Math.ceil(n / 2), rightN = n - leftN;
    const rows = Math.max(leftN, rightN, 1);
    const halfH = Math.max(1, Math.ceil((((rows - 1) * MM + MM) / 2) / 1.27)) * 1.27;
    draw.push(['rectangle', ['start', -BODY_HALF_W, -halfH], ['end', BODY_HALF_W, halfH],
      ['stroke', ['width', 0.254], ['type', 'default']], ['fill', ['type', 'background']]]);
    for (let i = 0; i < leftN; i++) {
      addPin(i + 1, pinNames[i], -(BODY_HALF_W + PIN_LEN), ((leftN - 1) / 2 - i) * MM, 0);
    }
    for (let i = 0; i < rightN; i++) {
      addPin(leftN + i + 1, pinNames[leftN + i], BODY_HALF_W + PIN_LEN,
        ((rightN - 1) / 2 - i) * MM, 180);
    }
  }
  return {
    libId,
    symbol: {
      name: suffix,
      ref_prefix: 'U',
      description: `bw generic box for ${kind}`,
      units,
      pin_names: { offset: 0.508 },
      draw_cmds: { 1: draw },
    },
  };
}

export function toSchematizerFair(src) {
  const meta = sourceMeta(src);
  const names = netNames(meta);
  const symbols = {};
  const components = [];
  const nets = new Map();
  const symCache = new Map();
  for (const sym of [...meta.symbols.values()].sort((a, b) => a.id.localeCompare(b.id))) {
    const pinNames = sym.pins.map(p => p.name);
    const sig = `${sym.kind}|${pinNames.join('|')}`;
    let def = symCache.get(sig);
    if (!def) {
      def = makeGenericSymbol(sym.kind, pinNames, pinNames.length === 2);
      symCache.set(sig, def);
      symbols[def.libId] = def.symbol;
    }
    const compPins = [];
    sym.pins.forEach((p, i) => {
      const num = String(i + 1);
      const item = { num, name: p.name };
      if (p.netId != null) item.net = names.get(p.netId);
      compPins.push(item);
      if (p.netId != null) {
        const netName = names.get(p.netId);
        if (!nets.has(netName)) nets.set(netName, { name: netName, code: nets.size + 1, nodes: [] });
        nets.get(netName).nodes.push({ ref: sym.id, pin: num, pintype: 'PASSIVE' });
      }
    });
    const vals = valueFor(sym.kind, paramsOf(src, sym.id));
    components.push({
      ref: sym.id,
      lib_id: def.libId,
      value: vals.display || sym.kind,
      footprint: '',
      hiertuple: [''],
      symtx: '',
      orientation_locked: false,
      fields: {},
      pins: compPins.map(p => ({ num: p.num, unit: 1, name: p.name, ...(p.net != null ? { net: p.net } : {}) })),
    });
  }
  const doc = {
    format: 'skidl-generic-netlist',
    version: 1,
    top_name: 'bw_circuit',
    symbols,
    components,
    nets: [...nets.values()].filter(n => n.nodes.length > 0).map((n, i) => ({
      ...n, code: i + 1, stub: false, stub_explicit: false, netio: '', implicit: false, attrs: {},
    })),
  };
  return doc;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const file = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--out');
  if (!file) throw new Error('usage: node scripts/baselines/to-schematizer-fair.mjs <circuit.json> [--out FILE]');
  const oi = args.indexOf('--out');
  const out = oi >= 0 ? args[oi + 1] : file.replace(/\.json$/i, '.schematizer-fair-netlist.json');
  const src = loadSource(file);
  const doc = toSchematizerFair(src);
  writeFileSync(out, JSON.stringify(doc, null, 1));
  console.log(`wrote ${out}: ${doc.components.length} components, ${doc.nets.length} nets, ${Object.keys(doc.symbols).length} symbols`);
}
