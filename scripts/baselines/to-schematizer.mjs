#!/usr/bin/env node
/**
 * Our circuit -> schematizer generic hierarchical netlist JSON
 * (format "skidl-generic-netlist", version 1; the format SKiDL's
 * build_generic_netlist emits and schematizer's loader reads).
 *
 * Symbol choice: ONE generic rectangular box per distinct (kind, pin-name-list)
 * signal, on a 2.54 mm (100 mil) pin grid. Pins are split left/right like our
 * own generic boxes (ceil(n/2) left, rest right, 2.54 mm apart), numbered 1..n
 * in our projection's pin order, and named with our pin names. The box body is
 * 10.16 mm wide, height one 2.54 mm grid step beyond the tallest pin column.
 * Every box carries its own embedded symbol definition (units + draw_cmds) so
 * schematizer needs no KiCad symbol library.
 *
 * Usage: node scripts/baselines/to-schematizer.mjs <circuit.json> [--out FILE]
 */
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSource, sourceMeta, netNames } from './common.mjs';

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

function makeGenericSymbol(kind, pinNames) {
  const suffix = `${kind}_${hashPinNames(kind, pinNames)}`;
  const libId = `bw:${suffix}`;
  const n = pinNames.length;
  const leftN = Math.ceil(n / 2), rightN = n - leftN;
  const rows = Math.max(leftN, rightN, 1);
  const halfH = Math.max(1, Math.ceil((((rows - 1) * MM + MM) / 2) / 1.27)) * 1.27;
  const units = { 1: { pins: [] } };
  const draw = [
    ['rectangle', ['start', -BODY_HALF_W, -halfH], ['end', BODY_HALF_W, halfH],
      ['stroke', ['width', 0.254], ['type', 'default']], ['fill', ['type', 'background']]],
  ];
  const addPin = (num, name, x, y, orient) => {
    units[1].pins.push({ num: String(num), name, x, y, orient });
    draw.push(['pin', 'passive', 'line', ['at', x, y, orient], ['length', PIN_LEN],
      ['name', name, ['effects', ['font', ['size', 1.27, 1.27]]]],
      ['number', String(num), ['effects', ['font', ['size', 1.27, 1.27]]]]]);
  };
  for (let i = 0; i < leftN; i++) {
    addPin(i + 1, pinNames[i], -(BODY_HALF_W + PIN_LEN), ((leftN - 1) / 2 - i) * MM, 0);
  }
  for (let i = 0; i < rightN; i++) {
    addPin(leftN + i + 1, pinNames[leftN + i], BODY_HALF_W + PIN_LEN,
      ((rightN - 1) / 2 - i) * MM, 180);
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

export function toSchematizer(src) {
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
      def = makeGenericSymbol(sym.kind, pinNames);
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
    components.push({
      ref: sym.id,
      lib_id: def.libId,
      value: sym.kind,
      footprint: '',
      fields: {},
      pins: compPins.map(p => ({ num: p.num, name: p.name, ...(p.net != null ? { net: p.net } : {}) })),
    });
  }
  const doc = {
    format: 'skidl-generic-netlist',
    version: 1,
    top_name: 'bw_circuit',
    symbols,
    components,
    nets: [...nets.values()].filter(n => n.nodes.length > 0).map((n, i) => ({ ...n, code: i + 1 })),
  };
  return doc;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const file = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--out');
  if (!file) throw new Error('usage: node scripts/baselines/to-schematizer.mjs <circuit.json> [--out FILE]');
  const oi = args.indexOf('--out');
  const out = oi >= 0 ? args[oi + 1] : file.replace(/\.json$/i, '.schematizer-netlist.json');
  const src = loadSource(file);
  const doc = toSchematizer(src);
  writeFileSync(out, JSON.stringify(doc, null, 1));
  console.log(`wrote ${out}: ${doc.components.length} components, ${doc.nets.length} nets, ${Object.keys(doc.symbols).length} symbols`);
}
