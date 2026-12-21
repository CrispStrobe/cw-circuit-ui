#!/usr/bin/env node
/**
 * Our circuit -> SPICE netlist shared by the round-2 SPICE engines
 * (NetlistDraw, wirewright; ASG dropped).
 *
 * Exact component values come from source params (`part-values.mjs`):
 * resistor ohms, capacitor farads, inductor henrys/henries, source volts,
 * transistor/led/diode models. Two-terminal buttons/switches are written as
 * 0-ohm R placeholders (`R... <n1> <n2> 0`) with the original kind kept in
 * the mapping sidecar; two-terminal resistive transducers (ldr, ntc, speaker,
 * earphone, dc_motor) are R with their exact ohms. Three-terminal transistors
 * are Q cards in C B E order (by pin name, whichever order the projection
 * stores); LEDs/diodes are D cards in anode cathode order. Every other part
 * is an X subcircuit instance with explicit named pins and a `.subckt`
 * declaration (empty body for black boxes: ICs/MCUs, potentiometers, DIPs,
 * relays, ...). The returned mapping records every card's ref -> part id,
 * terminal order and node -> our netId.
 */
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSource, sourceMeta } from './common.mjs';
import { paramsOf, valueFor } from './part-values.mjs';

const safe = (s, fallback = 'x') => {
  let t = String(s).replace(/[^A-Za-z0-9_]/g, '_');
  if (!t) t = fallback;
  if (/^\d/.test(t)) t = 'n_' + t;
  return t;
};
const uniq = (base, used) => { let n = base, i = 2; while (used.has(n)) n = `${base}_${i++}`; used.add(n); return n; };
const lower = (s) => String(s || '').toLowerCase();

function findPin(pins, names) {
  for (const n of names) {
    const hit = pins.find(p => lower(p.name) === n);
    if (hit) return hit;
  }
  return null;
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
  const spiceSupply = (text, port) => {
    const t = String(text ?? '').trim();
    if (port === 'gnd' || /gnd/i.test(t)) return '0';
    const m = t.match(/^([+-])?\s*(\d+(?:\.\d+)?)\s*V$/i);
    if (m) return (m[1] === '-' ? `VN${m[2].replace('.', '_')}` : `V${m[2].replace('.', '_')}`);
    if (/^(vcc|vdd|vee|vss)$/i.test(t)) return t.toUpperCase();
    const s = safe(t, 'VCC');
    return /^V/i.test(s) ? s : `V_${s}`;
  };
  for (const netId of sortedNets) {
    const port = meta.portByNet.get(netId);
    let name;
    if (port) {
      const wanted = spiceSupply(port.text, port.port);
      if (wanted === '0' && !netByNode.has('0')) name = '0';
      else if (wanted === '0') name = uniq(`GND_${safe(port.text || 'GND')}`, usedNodes);
      else name = uniq(wanted, usedNodes);
    } else { do { name = `N${++netN}`; } while (usedNodes.has(name) || netByNode.has(name)); }
    if (name !== '0') usedNodes.add(name);
    nodeNameByNet.set(netId, name);
    if (!netByNode.has(name)) netByNode.set(name, netId);
  }
  const lines = ['* bw-circuit-ui circuit (values from source params)'];
  const models = new Set();
  const subckts = new Map(); // subName -> {ports, ourPins}
  const usedSubNames = new Map(); // signature -> name
  const partByRef = {};
  const usedRefs = new Set();
  let ncN = 0;
  let subN = 0;

  const nodeOf = (symId, pin, i) => {
    if (pin.netId != null) return nodeNameByNet.get(pin.netId) ?? '0';
    return `NC_${safe(symId)}_${i}_${++ncN}`;
  };

  for (const sym of [...meta.symbols.values()].sort((a, b) => a.id.localeCompare(b.id))) {
    const pins = sym.pins;
    if (!pins.length) continue; // non-electrical annotation (e.g. light_path beam)
    const params = paramsOf(src, sym.id);
    const kind = sym.kind;
    const vals = valueFor(kind, params);
    const pinNode = new Map(pins.map((p, i) => [p, nodeOf(sym.id, p, i)]));
    let prefix = null, refBase = safe(sym.id), cardPins = pins, extraLine = '';
    let done = false;
    const mkRef = (pref, base = safe(sym.id)) => uniq(`${pref}${base}`, usedRefs);
    const two = pins.length === 2;

    if ((kind === 'resistor' || kind === 'ldr' || kind === 'ntc') && two) {
      prefix = 'R'; refBase = safe(sym.id);
      const ref = mkRef(prefix, refBase);
      const val = opts.defaultR && !vals.spice ? opts.defaultR : (vals.spice ?? '1k');
      lines.push(`${ref} ${pinNode.get(pins[0])} ${pinNode.get(pins[1])} ${val}`);
      done = true;
      partByRef[ref] = { partId: sym.id, kind, pins: pins.map(p => ({ name: p.name, node: pinNode.get(p) })) };
    } else if ((kind === 'speaker' || kind === 'earphone' || kind === 'dc_motor') && two) {
      // Exact ohms/windingR as a two-terminal R placeholder; original kind is kept in mapping.
      const ref = mkRef('R', safe(sym.id));
      const val = vals.spice ?? '1k';
      lines.push(`${ref} ${pinNode.get(pins[0])} ${pinNode.get(pins[1])} ${val}`);
      done = true;
      partByRef[ref] = { partId: sym.id, kind, pins: pins.map(p => ({ name: p.name, node: pinNode.get(p) })) };
    } else if ((kind === 'button' || kind === 'switch') && two) {
      // Two-terminal switch/button placeholder understood by every engine: 0-ohm R.
      const order = [findPin(pins, ['a']) || pins[0], findPin(pins, ['b']) || pins[1]];
      const ref = mkRef('R', safe(sym.id));
      lines.push(`${ref} ${pinNode.get(order[0])} ${pinNode.get(order[1])} 0`);
      done = true;
      partByRef[ref] = { partId: sym.id, kind, pins: order.map(p => ({ name: p.name, node: pinNode.get(p) })) };
    } else if ((kind === 'capacitor' || kind === 'polarized_cap') && two) {
      const ref = mkRef('C', safe(sym.id));
      lines.push(`${ref} ${pinNode.get(pins[0])} ${pinNode.get(pins[1])} ${vals.spice ?? '1u'}`);
      done = true;
      partByRef[ref] = { partId: sym.id, kind, pins: pins.map(p => ({ name: p.name, node: pinNode.get(p) })) };
    } else if (kind === 'inductor' && two) {
      const ref = mkRef('L', safe(sym.id));
      lines.push(`${ref} ${pinNode.get(pins[0])} ${pinNode.get(pins[1])} ${vals.spice ?? '1m'}`);
      done = true;
      partByRef[ref] = { partId: sym.id, kind, pins: pins.map(p => ({ name: p.name, node: pinNode.get(p) })) };
    } else if ((kind === 'diode' || kind === 'zener' || kind === 'led') && two) {
      const an = findPin(pins, ['anode', 'a', '+']) || pins[0];
      const ca = findPin(pins, ['cathode', 'k', 'b', '-']) || pins.find(p => p !== an) || pins[1];
      const order = [an, ca];
      const mdl = vals.spice || (kind === 'led' ? 'LEDMOD' : kind === 'zener' ? 'ZENERMOD' : 'DMOD');
      models.add(mdl);
      const ref = mkRef('D', safe(sym.id));
      lines.push(`${ref} ${pinNode.get(an)} ${pinNode.get(ca)} ${mdl}`);
      done = true;
      partByRef[ref] = { partId: sym.id, kind, pins: order.map(p => ({ name: p.name, node: pinNode.get(p) })) };
    } else if ((kind === 'vsource' || kind === 'battery') && two) {
      const pos = findPin(pins, ['pos', 'plus', '+', 'p']) || pins[0];
      const neg = findPin(pins, ['neg', 'minus', '-', 'n']) || pins.find(p => p !== pos) || pins[1];
      const val = vals.spice ?? '5';
      const ref = mkRef('V', safe(sym.id));
      lines.push(`${ref} ${pinNode.get(pos)} ${pinNode.get(neg)} DC ${val}`);
      done = true;
      partByRef[ref] = { partId: sym.id, kind, pins: [pos, neg].map(p => ({ name: p.name, node: pinNode.get(p) })) };
    } else if (kind === 'isource' && two) {
      const pos = findPin(pins, ['pos', 'plus', '+', 'p']) || pins[0];
      const neg = findPin(pins, ['neg', 'minus', '-', 'n']) || pins.find(p => p !== pos) || pins[1];
      const ref = mkRef('I', safe(sym.id));
      lines.push(`${ref} ${pinNode.get(pos)} ${pinNode.get(neg)} DC ${vals.spice ?? '1m'}`);
      done = true;
      partByRef[ref] = { partId: sym.id, kind, pins: [pos, neg].map(p => ({ name: p.name, node: pinNode.get(p) })) };
    } else if (pins.length === 3) {
      const c = findPin(pins, ['collector', 'c']);
      const b = findPin(pins, ['base', 'b']);
      const e = findPin(pins, ['emitter', 'e']);
      if (c && b && e) {
        const pnp = kind === 'pnp';
        const mdl = pnp ? 'QPNP' : 'QNPN';
        models.add(mdl);
        const ref = mkRef('Q', safe(sym.id));
        lines.push(`${ref} ${pinNode.get(c)} ${pinNode.get(b)} ${pinNode.get(e)} ${mdl}`);
        done = true;
        partByRef[ref] = { partId: sym.id, kind, pins: [c, b, e].map(p => ({ name: p.name, node: pinNode.get(p) })) };
      }
    }
    if (!done) {
      // Generic X subcircuit with named pins; preserve every pin and its order.
      const formalUsed = new Set();
      const formal = pins.map((p, i) => uniq(safe(p.name || `pin${i + 1}`, `pin${i + 1}`), formalUsed));
      const sig = `${kind}|${formal.join('|')}`;
      let subName = usedSubNames.get(sig);
      if (!subName) {
        subName = `BW_${safe(kind, 'part')}_${pins.length}_${formal.join('_')}`;
        if (subName.length > 96) subName = `BW_${safe(kind, 'part')}_${pins.length}_${++subN}`;
        while (subckts.has(subName)) subName = `${subName}_${++subN}`;
        usedSubNames.set(sig, subName);
        subckts.set(subName, { ports: formal, ourPins: pins.map(p => p.name) });
      }
      const ref = mkRef('X', safe(sym.id));
      const nodes = pins.map(p => pinNode.get(p));
      lines.push(`${ref}${nodes.length ? ' ' + nodes.join(' ') : ''} ${subName}`);
      done = true;
      partByRef[ref] = { partId: sym.id, kind, pins: pins.map(p => ({ name: p.name, node: pinNode.get(p) })), subckt: subName };
    }
  }
  for (const mdl of [...models].sort()) {
    if (mdl === 'QNPN') lines.push('.model QNPN NPN');
    else if (mdl === 'QPNP') lines.push('.model QPNP PNP');
    else if (mdl === 'ZENERMOD') lines.push('.model ZENERMOD D(IS=1e-14)');
    else if (mdl === 'LEDMOD') lines.push('.model LEDMOD D(IS=1e-14)');
    else lines.push(`.model ${mdl} D(IS=1e-14)`);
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
      partByRef,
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
