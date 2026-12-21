#!/usr/bin/env node
/** NetlistDraw scene JSON -> our projection shape.
 *  Units: scale 0.9 px/unit (its generic box has 20-unit pin pitch; 20*0.9=18 px). */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSource, sourceMeta, recoverNets, normalizeSheet, cliArgs } from './common.mjs';
import { buildSpice } from './to-spice.mjs';

export const PX_PER_UNIT = 0.9;
const PORT_MAP = {
  resistor: { PLUS: 'A', MINUS: 'B' },
  capacitor: { PLUS: 'A', MINUS: 'B' },
  inductor: { PLUS: 'A', MINUS: 'B' },
  diode: { PLUS: '+', MINUS: '-' },
  zener: { PLUS: '+', MINUS: '-' },
  schottky: { PLUS: '+', MINUS: '-' },
  voltage_source: { PLUS: '+', MINUS: '-' },
  current_source: { PLUS: '+', MINUS: '-' },
};

function transformLocal(x, y, size, orient) {
  if (!orient || ((!orient.rot || orient.rot === 0) && (!orient.flip || orient.flip === 'none'))) return { x, y };
  const cx = size.w / 2, cy = size.h / 2;
  let px = x - cx, py = y - cy;
  const rot = ((orient.rot || 0) % 360 + 360) % 360;
  if (rot) {
    const r = rot * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
    [px, py] = [px * c - py * s, px * s + py * c];
  }
  if (orient.flip === 'h') px = -px;
  else if (orient.flip === 'v') py = -py;
  return { x: px + cx, y: py + cy };
}

export function fromNetlistDraw(scene, src) {
  const meta = sourceMeta(src);
  const sp = buildSpice(src).mapping;
  const scale = PX_PER_UNIT;
  const named = new Map((scene.namedNets || []).map(([id, name]) => [id, name]));
  const nodeToNet = sp.netByNode;
  const symbols = [];
  const netLabels = [];
  const rawPins = [];
  const rawEdges = [];
  const rawLabels = [];
  const subcktForPart = new Map();
  for (const [name, info] of Object.entries(sp.subckts || {})) {
    const key = info.ourPins.join('|');
    if (!subcktForPart.has(key)) subcktForPart.set(key, info);
  }
  for (const node of scene.nodes || []) {
    const pos = scene.positions?.[node.key] || { x: 0, y: 0 };
    const size = node.size || { w: 10, h: 10 };
    const orient = scene.orientations?.[node.key];
    if (node.kind === 'device') {
      const ref = node.key;
      const pm = sp.partByRef[ref];
      if (!pm) continue;
      const orig = meta.symbols.get(pm.partId);
      if (!orig) continue;
      const termToPin = PORT_MAP[node.device?.kind] || {};
      const pins = [];
      const terms = node.device?.terminals || [];
      for (let ti = 0; ti < terms.length; ti++) {
        const t = terms[ti];
        const ourPin = pm.pins[ti]?.name ?? orig.pins.find(p => p.name === t.name)?.name;
        if (!ourPin) continue;
        const pid = termToPin[t.name] || t.name;
        const tp = node.template?.pins?.find(p => p.pid === pid) || node.template?.pins?.[ti];
        if (!tp) continue;
        const lp = transformLocal(tp.dx, tp.dy, size, orient);
        const x = (pos.x + lp.x) * scale, y = (pos.y + lp.y) * scale;
        const netName = named.get(t.netId);
        const netId = nodeToNet[netName] ?? null;
        pins.push({ name: ourPin, x, y, netId, side: tp.position === 'left' ? 'left' : tp.position === 'right' ? 'right' : tp.position === 'top' ? 'top' : 'bottom' });
        rawPins.push({ x, y, netId });
      }
      const order = orig.pins.map(p => p.name);
      pins.sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name));
      const out = {
        id: pm.partId, kind: orig.kind,
        x: (pos.x + size.w / 2) * scale, y: (pos.y + size.h / 2) * scale,
        pins, generic: false, label: pm.partId,
      };
      symbols.push(out);
    } else if (node.kind === 'block') {
      const ref = node.blockName || node.key.replace(/^blk:/, '');
      const pm = sp.partByRef[ref];
      if (!pm) continue;
      const orig = meta.symbols.get(pm.partId);
      if (!orig) continue;
      const sub = (pm.subckt && sp.subckts?.[pm.subckt]) || subcktForPart.get(orig.pins.map(p => p.name).join('|'));
      const formalToOur = new Map((sub?.ports || []).map((p, i) => [p, sub.ourPins[i]]));
      const pins = [];
      for (const t of node.terminals || []) {
        const bp = (node.blockPorts || []).find(p => p.terminal === t.name);
        if (!bp) continue;
        let formal = String(t.name).replace(/^(in|out)_/, '');
        let ourPin = formalToOur.get(formal);
        if (!ourPin && sub) {
          // terminal names can be suffixed by core for duplicate formal names
          const cand = [...formalToOur.keys()].find(k => formal.startsWith(k));
          if (cand) ourPin = formalToOur.get(cand);
        }
        if (!ourPin) ourPin = orig.pins.find(p => p.name === formal)?.name;
        if (!ourPin) continue;
        const lp = transformLocal(bp.dx, bp.dy, size, orient);
        const x = (pos.x + lp.x) * scale, y = (pos.y + lp.y) * scale;
        const netName = named.get(t.netId);
        const netId = nodeToNet[netName] ?? null;
        pins.push({ name: ourPin, x, y, netId, side: bp.isInput ? 'left' : 'right' });
        rawPins.push({ x, y, netId });
      }
      const order = orig.pins.map(p => p.name);
      pins.sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name));
      symbols.push({
        id: pm.partId, kind: orig.kind,
        x: (pos.x + size.w / 2) * scale, y: (pos.y + size.h / 2) * scale,
        pins, generic: false, label: pm.partId,
      });
    } else if (node.kind === 'power') {
      const t = node.device?.terminals?.[0];
      if (!t) continue;
      const netName = named.get(t.netId);
      const netId = nodeToNet[netName] ?? null;
      if (!netId) continue;
      const tp = node.template?.pins?.[0] || { dx: 0, dy: 0 };
      const lp = transformLocal(tp.dx, tp.dy, size, orient);
      const x = (pos.x + lp.x) * scale, y = (pos.y + lp.y) * scale;
      const port = node.powerKind === 'gnd' ? 'gnd' : 'vcc';
      const text = meta.portByNet.get(netId)?.text || (port === 'gnd' ? 'GND' : 'VCC');
      const ty = port === 'gnd' ? y + 16 : y - 16;
      const lab = { netId, text, x1: x, y1: y, x2: x, y2: y, x, y: ty, anchor: 'middle', port };
      rawLabels.push({ ...lab, gx: x, gy: y });
      netLabels.push(lab);
    }
  }
  for (const w of scene.wires || []) {
    const netName = named.get(w.netId);
    const netId = netName != null ? (nodeToNet[netName] ?? null) : null;
    for (const pl of w.polylines || []) {
      for (let i = 0; i + 1 < pl.length; i++) {
        const a = { x: pl[i].x * scale, y: pl[i].y * scale };
        const b = { x: pl[i + 1].x * scale, y: pl[i + 1].y * scale };
        rawEdges.push({ a, b, netId });
      }
    }
  }
  // Engine's scene carries the wire net; only fall back to geometry for an
  // unresolved net name (should not happen with our SPICE mapping).
  let needGeom = rawEdges.some(e => e.netId == null);
  const fallbackText = new Map();
  for (const [netId, p] of meta.portByNet) {
    if (!fallbackText.has(p.text)) fallbackText.set(p.text, netId);
    else if (fallbackText.get(p.text) !== netId) fallbackText.set(p.text, null);
  }
  for (const [k, v] of [...fallbackText]) if (v == null) fallbackText.delete(k);
  if (needGeom) {
    const rec = recoverNets({ pins: rawPins, segments: rawEdges.map(e => ({ a: e.a, b: e.b })), labels: rawLabels, fallbackText });
    rawEdges.forEach((e, i) => { if (e.netId == null) e.netId = rec.segNet[i]; });
  }
  const groups = new Map();
  for (const e of rawEdges) {
    if (e.netId == null) continue;
    if (!groups.has(e.netId)) groups.set(e.netId, []);
    groups.get(e.netId).push([e.a, e.b]);
  }
  const wires = [...groups].map(([netId, segments]) => ({ netId, segments }));
  const labelsOut = rawLabels.map(({ gx, gy, ...l }) => ({ ...l, netId: l.netId }));
  return normalizeSheet({ symbols, wires, netLabels: labelsOut, junctions: [] }, 20);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { positional, opts } = cliArgs();
  const sceneFile = positional[0], circuit = opts.circuit;
  if (!sceneFile || !circuit) throw new Error('usage: node scripts/baselines/from-netlistdraw.mjs <scene.json> --circuit <circuit.json> [--out FILE]');
  const out = opts.out || sceneFile.replace(/\.json$/, '.projection.json');
  const proj = fromNetlistDraw(JSON.parse(readFileSync(sceneFile, 'utf8')), loadSource(circuit));
  writeFileSync(out, JSON.stringify(proj, null, 1));
  console.log(`wrote ${out}: ${proj.symbols.length} symbols, ${proj.wires.length} wires, ${proj.netLabels.length} labels`);
}
