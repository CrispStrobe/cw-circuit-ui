#!/usr/bin/env node
/**
 * netlistsvg analog-skin SVG -> our projection shape.
 * Scales 0.9 px per SVG unit (generic box port pitch 20 units -> 18 px).
 * Cell groups supply symbol center/pins; `net_<bit>` lines are copper for
 * plan.bitToNetId[bit]; vcc/gnd cells become our port net labels.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSource, normalizeSheet, cliArgs } from './common.mjs';
import { buildNetlistSvgInput } from './to-netlistsvg.mjs';
export const SVG_SCALE = 0.9;
const attr = (s, name) => {
  const esc = name.replace(/[:]/g, '\\:');
  const m = s.match(new RegExp(`(?:^|\\s)${esc}\\s*=\\s*"([^"]*)"`));
  return m ? m[1] : null;
};
const decodeXml = (s) => String(s ?? '').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
function translateOf(s) {
  const m = s.match(/translate\(\s*([-0-9.eE]+)[ ,]+([-0-9.eE]+)\s*\)/);
  return m ? { x: Number(m[1]), y: Number(m[2]) } : { x: 0, y: 0 };
}
export function fromNetlistSvg(svg, plan, src) {
  const scale = SVG_SCALE;
  const symbols = [];
  const rawPins = [];
  const netLabels = [];
  const junctions = [];
  const rawEdges = [];
  // Tokenize top-level cell groups with a <g>/</g> depth scanner.
  const tagRe = /<\s*(\/?)\s*([A-Za-z_:][\w:.-]*)([^>]*)>/g;
  const tokens = [];
  let m;
  while ((m = tagRe.exec(svg))) {
    const selfClose = /\/\s*$/.test(m[3]);
    tokens.push({ close: m[1] === '/', name: m[2], attrs: m[3], selfClose, start: m.index, end: tagRe.lastIndex });
    if (m[2].toLowerCase() === 'line') {
      const a = m[3];
      const x1 = Number(attr(a, 'x1')), y1 = Number(attr(a, 'y1')), x2 = Number(attr(a, 'x2')), y2 = Number(attr(a, 'y2'));
      const cls = attr(a, 'class') || '';
      const cm = cls.match(/\bnet_(\d+)\b/);
      if ([x1, y1, x2, y2].every(Number.isFinite)) {
        rawEdges.push({ a: { x: x1 * scale, y: y1 * scale }, b: { x: x2 * scale, y: y2 * scale }, bit: cm ? Number(cm[1]) : null });
      }
    } else if (m[2].toLowerCase() === 'circle') {
      const cx = Number(attr(m[3], 'cx')), cy = Number(attr(m[3], 'cy'));
      if (Number.isFinite(cx) && Number.isFinite(cy)) junctions.push({ x: cx * scale, y: cy * scale });
    }
  }
  // Walk cell groups.
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.close || t.name !== 'g') continue;
    const id = attr(t.attrs, 'id');
    if (!id || !id.startsWith('cell_')) continue;
    const cellName = id.slice('cell_'.length);
    const origin = translateOf(t.attrs);
    // Find matching close token.
    let depth = 1, j = i + 1;
    for (; j < tokens.length; j++) {
      const u = tokens[j];
      if (u.name === 'g' && !u.selfClose) depth += u.close ? -1 : 1;
      if (depth === 0) break;
    }
    const innerStart = t.end, innerEnd = j < tokens.length ? tokens[j].start : svg.length;
    const inner = svg.slice(innerStart, innerEnd);
    const pw = plan.power?.[cellName];
    const pcell = plan.cells?.[cellName];
    if (!pw && !pcell) { i = j; continue; }
    // Port groups inside cell.
    const ports = [];
    const gRe = /<g\b([^>]*)>/g;
    let gm;
    while ((gm = gRe.exec(inner))) {
      const pa = gm[1];
      const pos = attr(pa, 's:position');
      if (!pos) continue;
      const portId = attr(pa, 'id');
      const tpid = attr(pa, 's:pid');
      let pname;
      const isGenericPort = !!(portId && portId.startsWith('port_'));
      if (isGenericPort) pname = portId.slice(5).replace(/^[^~]*~/, '');
      else pname = tpid;
      if (pname == null) continue;
      const tr = translateOf(pa);
      const sx = Number(attr(pa, 's:x')), sy = Number(attr(pa, 's:y'));
      // Generic ports carry transform translate; fixed-template ports use s:x/s:y.
      const hasTr = /translate\(/.test(pa);
      let lx = hasTr ? tr.x : (Number.isFinite(sx) ? sx : 0);
      let ly = hasTr ? tr.y : (Number.isFinite(sy) ? sy : 0);
      // ELK's generic-node edge endpoints sit at the 1x1 port box: +0.5 y,
      // and +1 x on the right side relative to the drawn port glyph.
      if (isGenericPort) { ly += 0.5; if (pos === 'right') lx += 1; }
      ports.push({ pname, px: (origin.x + lx) * scale, py: (origin.y + ly) * scale, side: ['left','right','top','bottom'].includes(pos) ? pos : null });
    }
    if (pw) {
      // Power symbol: its single port is the net connection; text position from text attr.
      const p = ports[0];
      if (!p) { i = j; continue; }
      const textM = inner.match(/<text\b([^>]*)>([\s\S]*?)<\/text>/);
      let tx = p.px, ty = p.py;
      if (textM) {
        const x = Number(attr(textM[1], 'x')), y = Number(attr(textM[1], 'y'));
        if (Number.isFinite(x) && Number.isFinite(y)) { tx = (origin.x + x) * scale; ty = (origin.y + y) * scale; }
      }
      const lab = { netId: pw.netId, text: pw.text, x1: p.px, y1: p.py, x2: p.px, y2: p.py, x: tx, y: ty, anchor: 'middle', port: pw.port };
      netLabels.push(lab);
      rawPins.push({ x: p.px, y: p.py, netId: pw.netId });
      i = j; continue;
    }
    // Ordinary cell
    const kind = pcell.kind;
    const isBox = pcell.type === 'generic';
    const rectM = inner.match(/<rect\b([^>]*)s:generic="body"/);
    let w = Number(attr(t.attrs, 's:width')) || 30;
    let h = Number(attr(t.attrs, 's:height')) || 40;
    if (isBox && rectM) {
      const rw = Number(attr(rectM[1], 'width')), rh = Number(attr(rectM[1], 'height'));
      if (Number.isFinite(rw) && rw > 0) w = rw;
      if (Number.isFinite(rh) && rh > 0) h = rh;
    }
    const cx = (origin.x + w / 2) * scale;
    const cy = (origin.y + h / 2) * scale;
    const pins = [];
    for (const p of ports) {
      const pm = pcell.portMap?.[p.pname] || pcell.portMap?.[p.pname.replace(/^.*~/, '')];
      if (!pm) continue;
      pins.push({ name: pm.pinName, x: p.px, y: p.py, netId: pm.netId, side: p.side || (p.py < cy ? 'top' : 'bottom') });
      rawPins.push({ x: p.px, y: p.py, netId: pm.netId });
    }
    // Keep original pin order when possible.
    const order = Object.values(pcell.portMap || {}).map(p => p.pinName);
    pins.sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name));
    // Reference text position.
    let labelAt = undefined;
    const textM = inner.match(/<text\b([^>]*s:attribute="ref"[^>]*)>([\s\S]*?)<\/text>/);
    if (textM) {
      const x = Number(attr(textM[1], 'x')), y = Number(attr(textM[1], 'y'));
      if (Number.isFinite(x) && Number.isFinite(y)) labelAt = { dx: (origin.x + x) * scale - cx, dy: (origin.y + y) * scale - cy };
    }
    symbols.push({
      id: pcell.partId, kind,
      x: cx, y: cy, pins, generic: isBox,
      ...(isBox ? { pinsPerSide: Math.max(1, ... [0].map(() => Math.ceil(pins.length / 2))) } : {}),
      label: pcell.partId,
      ...(labelAt ? { labelAt } : {}),
    });
    i = j;
  }
  // Recover wire nets: prefer class net_<bit> via plan.bitToNetId, geometry fallback.
  const netByBit = new Map();
  for (const [bit, netId] of Object.entries(plan.bitToNetId || {})) netByBit.set(Number(bit), netId);
  const groups = new Map();
  for (const e of rawEdges) {
    const netId = e.bit != null ? (netByBit.get(e.bit) ?? null) : null;
    if (netId == null) continue;
    if (!groups.has(netId)) groups.set(netId, []);
    groups.get(netId).push([e.a, e.b]);
  }
  const wires = [...groups].map(([netId, segments]) => ({ netId, segments }));
  return normalizeSheet({ symbols, wires, netLabels, junctions }, 20);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { positional, opts } = cliArgs();
  const svgFile = positional[0], circuit = opts.circuit;
  if (!svgFile || !circuit) throw new Error('usage: node scripts/baselines/from-netlistsvg.mjs <out.svg> --circuit <circuit.json> [--out FILE]');
  const src = loadSource(circuit);
  const { plan } = buildNetlistSvgInput(src);
  const out = opts.out || svgFile.replace(/\.svg$/i, '.projection.json');
  const proj = fromNetlistSvg(readFileSync(svgFile, 'utf8'), plan, src);
  writeFileSync(out, JSON.stringify(proj, null, 1));
  console.log(`wrote ${out}: ${proj.symbols.length} symbols, ${proj.wires.length} wire nets, ${proj.netLabels.length} labels`);
}
