#!/usr/bin/env node
/**
 * Our circuit -> SPICE netlist shared by the round-2 SPICE engines
 * (NetlistDraw, wirewright; ASG never reached netlist conversion).
 *
 * Device cards: R/C/L/D/Q/V/I for the standard primitives; every other part
 * (ICs/MCUs, switches, pots, 3-pin parts not in the primitive set) is an X
 * subcircuit instance with a generated .subckt declaring its named pins.
 * Pin order and pin names come from our projection symbols; the returned
 * `mapping` records every SPICE ref -> part id and SPICE node -> our netId so
 * a converter can map their drawing back without guessing.
 */
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSource, sourceMeta, netNames } from './common.mjs';

const safe = (s, fallback = 'x') => {
  let t = String(s).replace(/[^A-Za-z0-9_]/g, '_');
  if (!t) t = fallback;
  if (/^\d/.test(t)) t = 'n_' + t;
  return t;
};
function uniq(base, used) {
  let n = base, i = 2;
  while (used.has(n)) n = `${base}_${i++}`;
  used.add(n);
  return n;
}
function spiceSupplyName(text) {
  const t = String(text ?? '').trim();
  if (/gnd/i.test(t)) return '0';
  const m = t.match(/^([+-])?\s*(\d+(?:\.\d+)?)\s*V$/i);
  if (m) return m[1] === '-' ? `VN${m[2].replace('.', '_')}` : `V${m[2].replace('.', '_')}`;
  if (/^(vcc|vdd|vee|vss)$/i.test(t)) return t.toUpperCase();
  return safe(t, 'VCC');
}

export function buildSpice(src, opts = {}) {
  const meta = sourceMeta(src);
  const allNetIds = new Set();
  for (const s of meta.symbols.values()) for (const p of s.pins) if (p.netId != null) allNetIds.add(p.netId);
  const sortedNets = [...allNetIds].sort();
  const nodeNameByNet = new Map();
  const netByNode = new Map();
  const usedNodes = new Set(['0']);
  let netN = 0;
  for (const netId of sortedNets) {
    const port = meta.portByNet.get(netId);
    let name;
    if (port?.port === 'gnd') name = '0';
    else if (port) name = uniq(spiceSupplyName(port.text), usedNodes);
    else {
      do { name = `N${++netN}`; } while (usedNodes.has(name));
      usedNodes.add(name);
    }
    nodeNameByNet.set(netId, name);
    if (!netByNode.has(name)) netByNode.set(name, netId);
  }
  const refByPart = new Map();
  const partByRef = new Map();
  const usedRefs = new Set();
  const subckts = new Map(); // subcktName -> {pinFormal: ourPinName, ports: [...]}
  const usedSubckts = new Set();
  const lines = ['* bw-circuit-ui circuit'];
  const models = new Set();

  for (const sym of [...meta.symbols.values()].sort((a, b) => a.id.localeCompare(b.id))) {
    const pins = sym.pins;
    const pinNodes = pins.map(p => p.netId != null ? nodeNameByNet.get(p.netId) : '0');
    const pinByName = new Map(pins.map((p, i) => [p.name, pinNodes[i]]));
    const kind = sym.kind;
    let prefix = 'X', model = null, refSuffix = safe(sym.id);
    let done = false;
    const two = pins.length === 2 ? pinNodes : null;

    if (kind === 'resistor' && two) { prefix = 'R'; lines.push(`${prefix}${safe(sym.id)} ${two[0]} ${two[1]} ${opts.defaultR || '1k'}`); done = true; }
    else if ((kind === 'ldr' || kind === 'ntc') && two) { prefix = 'R'; lines.push(`${prefix}${safe(sym.id)} ${two[0]} ${two[1]} ${opts.defaultR || '1k'}`); done = true; }
    else if ((kind === 'capacitor' || kind === 'polarized_cap') && two) { prefix = 'C'; lines.push(`${prefix}${safe(sym.id)} ${two[0]} ${two[1]} ${opts.defaultC || '1u'}`); done = true; }
    else if (kind === 'inductor' && two) { prefix = 'L'; lines.push(`${prefix}${safe(sym.id)} ${two[0]} ${two[1]} ${opts.defaultL || '1u'}`); done = true; }
    else if ((kind === 'diode' || kind === 'zener' || kind === 'led') && two) {
      prefix = 'D';
      const mdl = kind === 'zener' ? 'ZENERMOD' : kind === 'led' ? 'LEDMOD' : 'DMOD';
      models.add(mdl); model = mdl;
      lines.push(`${prefix}${safe(sym.id)} ${two[0]} ${two[1]} ${mdl}`); done = true;
    }
    else if ((kind === 'vsource' || kind === 'battery') && two) {
      prefix = 'V';
      const val = opts.defaultV || '5';
      lines.push(`${prefix}${safe(sym.id)} ${two[0]} ${two[1]} DC ${val}`); done = true;
    }
    else if (kind === 'isource' && two) {
      prefix = 'I';
      lines.push(`${prefix}${safe(sym.id)} ${two[0]} ${two[1]} DC ${opts.defaultI || '1m'}`); done = true;
    }
    else if ((kind === 'npn' || kind === 'pnp') && pinByName.has('collector') && pinByName.has('base') && pinByName.has('emitter')) {
      prefix = 'Q';
      const mdl = kind === 'npn' ? 'QNPN' : 'QPNP';
      models.add(mdl);
      lines.push(`${prefix}${safe(sym.id)} ${pinByName.get('collector')} ${pinByName.get('base')} ${pinByName.get('emitter')} ${mdl}`);
      done = true;
    }
    if (!done) {
      // generic X subcircuit with named pins
      const usedPins = new Set();
      const formal = pins.map((p, i) => uniq(safe(p.name || `pin${i + 1}`, `pin${i + 1}`), usedPins));
      const kindSafe = safe(kind, 'part');
      const pinSig = formal.join('_');
      let subName = safe(`BW_${kindSafe}_${pins.length}_${pinSig}`).slice(0, 80);
      let n = 2; const base = subName;
      while (usedSubckts.has(subName) && subckts.get(subName)?.ports.join(',') !== formal.join(',')) subName = `${base}_${n++}`;
      if (!subckts.has(subName)) {
        usedSubckts.add(subName);
        subckts.set(subName, { ports: formal, ourPins: pins.map(p => p.name) });
      }
      prefix = 'X';
      lines.push(`${prefix}${safe(sym.id)} ${pinNodes.join(' ')} ${subName}`.trim());
    }
    const ref = `${prefix}_${safe(sym.id)}`;
    // SPICE element name is prefix + rest; we build lines with prefix + safe id,
    // which is the same as `ref` except when safe id starts with prefix char.
    const lineRef = lines[lines.length - 1].split(/\s+/)[0];
    refByPart.set(sym.id, lineRef);
    partByRef.set(lineRef, { partId: sym.id, kind, pins: pins.map((p, i) => ({ name: p.name, index: i, node: pinNodes[i] })) });
  }
  for (const mdl of [...models].sort()) {
    if (mdl === 'QNPN') lines.push('.model QNPN NPN');
    else if (mdl === 'QPNP') lines.push('.model QPNP PNP');
    else if (mdl === 'ZENERMOD') lines.push('.model ZENERMOD D(IS=1e-14)');
    else if (mdl === 'LEDMOD') lines.push('.model LEDMOD D(IS=1e-14)');
    else lines.push('.model DMOD D(IS=1e-14)');
  }
  for (const [name, info] of subckts) {
    lines.push(`.subckt ${name} ${info.ports.join(' ')}`);
    lines.push(`.ends ${name}`);
  }
  lines.push('.end');
  return {
    text: lines.join('\n') + '\n',
    mapping: {
      netByNode: Object.fromEntries(netByNode),
      nodeByNet: Object.fromEntries([...nodeNameByNet].map(([k, v]) => [k, v])),
      partByRef: Object.fromEntries([...partByRef].map(([k, v]) => [k, { partId: v.partId, kind: v.kind, pins: v.pins }])),
      subckts: Object.fromEntries(subckts),
    },
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const file = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--out');
  if (!file) throw new Error('usage: node scripts/baselines/to-spice.mjs <circuit.json> [--out FILE]');
  const oi = args.indexOf('--out');
  const out = oi >= 0 ? args[oi + 1] : file.replace(/\.json$/i, '.sp');
  const r = buildSpice(loadSource(file));
  writeFileSync(out, r.text);
  writeFileSync(out + '.mapping.json', JSON.stringify(r.mapping, null, 1));
  console.log(`wrote ${out}`);
}
