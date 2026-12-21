#!/usr/bin/env node
/**
 * circuitgen SVG -> our projection shape.
 * Component `<g data-component="cid">` translate is the symbol center in SVG
 * px; pin local = plan.localPins[cgPin] * GRID_PX(24), transformed by the
 * inner group's translate/rotate/scale. Wires are `<path class="wire"
 * data-net="...">` mapped through plan.nets. No net labels/power glyphs are
 * drawn by circuitgen's routed output; those are not invented here.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSource, normalizeSheet, groupWiresByNet, recoverNets, cliArgs } from './common.mjs';
import { buildCircuitgenInput } from './to-circuitgen.mjs';
export const CG_GRID_PX = 24;
export const CG_LEGACY_GRID_PX = 23; // engine.py legacy two-terminal layout

const attr = (s, name) => {
  const m = s.match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*"([^"]*)"`));
  return m ? m[1] : null;
};
const decodeXml = (s) => String(s ?? '').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

function parseTransforms(str) {
  // returns 2x3 matrix [a,b,c,d,e,f] applied left-to-right as SVG transform list
  let M = [1, 0, 0, 1, 0, 0];
  const mul = (A, B) => [
    A[0] * B[0] + A[2] * B[1], A[1] * B[0] + A[3] * B[1],
    A[0] * B[2] + A[2] * B[3], A[1] * B[2] + A[3] * B[3],
    A[0] * B[4] + A[2] * B[5] + A[4], A[1] * B[4] + A[3] * B[5] + A[5],
  ];
  const re = /(translate|rotate|scale|matrix|skewX|skewY)\s*\(([^)]*)\)/g;
  let m;
  while ((m = re.exec(str))) {
    const args = m[2].trim().split(/[\s,]+/).map(Number);
    let T = [1, 0, 0, 1, 0, 0];
    if (m[1] === 'translate') T = [1, 0, 0, 1, args[0] || 0, args[1] || 0];
    else if (m[1] === 'scale') T = [args[0] ?? 1, 0, 0, args[1] ?? args[0] ?? 1, 0, 0];
    else if (m[1] === 'rotate') {
      const r = (args[0] || 0) * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
      T = [c, s, -s, c, 0, 0];
      if (args.length >= 3) {
        const [cx, cy] = [args[1], args[2]];
        T = mul([1, 0, 0, 1, cx, cy], mul(T, [1, 0, 0, 1, -cx, -cy]));
      }
    } else if (m[1] === 'matrix' && args.length === 6) T = args;
    else if (m[1] === 'skewX') T = [1, 0, Math.tan((args[0] || 0) * Math.PI / 180), 1, 0, 0];
    else if (m[1] === 'skewY') T = [1, Math.tan((args[0] || 0) * Math.PI / 180), 0, 1, 0, 0];
    M = mul(M, T);
  }
  return M;
}
const applyM = (M, x, y) => ({ x: M[0] * x + M[2] * y + M[4], y: M[1] * x + M[3] * y + M[5] });

function parsePath(d) {
  // Returns polylines [[{x,y},...], ...]. Supports M/m L/l H/h V/v C/c Q/q S/s T/t Z/z.
  const toks = d.match(/[A-Za-z]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g) || [];
  let i = 0, cmd = null;
  let cx = 0, cy = 0, sx = 0, sy = 0;
  const polys = [];
  let cur = null;
  const num = () => Number(toks[i++]);
  const begin = (x, y) => { cur = [{ x, y }]; polys.push(cur); cx = x; cy = y; sx = x; sy = y; };
  const line = (x, y) => { if (!cur) begin(x, y); else { cur.push({ x, y }); cx = x; cy = y; } };
  const cubic = (x1, y1, x2, y2, x3, y3) => {
    const x0 = cx, y0 = cy;
    for (let t = 1; t <= 6; t++) {
      const u = t / 6, v = 1 - u;
      const x = v*v*v*x0 + 3*v*v*u*x1 + 3*v*u*u*x2 + u*u*u*x3;
      const y = v*v*v*y0 + 3*v*v*u*y1 + 3*v*u*u*y2 + u*u*u*y3;
      cur.push({ x, y });
    }
    cx = x3; cy = y3;
  };
  const quad = (x1, y1, x2, y2) => {
    const x0 = cx, y0 = cy;
    for (let t = 1; t <= 5; t++) {
      const u = t / 5, v = 1 - u;
      const x = v*v*x0 + 2*v*u*x1 + u*u*x2;
      const y = v*v*y0 + 2*v*u*y1 + u*u*y2;
      cur.push({ x, y });
    }
    cx = x2; cy = y2;
  };
  while (i < toks.length) {
    if (/^[A-Za-z]$/.test(toks[i])) cmd = toks[i++];
    if (!cmd) break;
    const rel = cmd === cmd.toLowerCase();
    const C = cmd.toUpperCase();
    if (C === 'M') {
      const x = num() + (rel ? cx : 0), y = num() + (rel ? cy : 0);
      begin(x, y);
      cmd = rel ? 'l' : 'L';
    } else if (C === 'L') {
      line(num() + (rel ? cx : 0), num() + (rel ? cy : 0));
    } else if (C === 'H') {
      line(num() + (rel ? cx : 0), cy);
    } else if (C === 'V') {
      line(cx, num() + (rel ? cy : 0));
    } else if (C === 'C') {
      const x1 = num() + (rel ? cx : 0), y1 = num() + (rel ? cy : 0);
      const x2 = num() + (rel ? cx : 0), y2 = num() + (rel ? cy : 0);
      const x3 = num() + (rel ? cx : 0), y3 = num() + (rel ? cy : 0);
      cubic(x1, y1, x2, y2, x3, y3);
    } else if (C === 'Q') {
      const x1 = num() + (rel ? cx : 0), y1 = num() + (rel ? cy : 0);
      const x2 = num() + (rel ? cx : 0), y2 = num() + (rel ? cy : 0);
      quad(x1, y1, x2, y2);
    } else if (C === 'Z') {
      if (cur) { line(sx, sy); cur = null; }
      cmd = null;
    } else { // unsupported S/T/A: skip their numbers conservatively
      const skip = C === 'A' ? 7 : C === 'S' ? 4 : C === 'T' ? 2 : 0;
      for (let k = 0; k < skip && i < toks.length; k++) i++;
    }
  }
  return polys.map(p => p.filter((pt, idx) => idx === 0 || Math.hypot(pt.x - p[idx - 1].x, pt.y - p[idx - 1].y) > 1e-6));
}

export function fromCircuitgenSvg(svg, plan, src) {
  const symbols = [];
  const rawEdges = [];
  let m;
  const legacy = !/<path\b[^>]*class="wire"[^>]*data-net=/.test(svg);
  // General routed SVG wires: <path class="wire" data-net="...">
  if (!legacy) {
    const wireRe = /<path\b([^>]*)>/g;
    let m;
    while ((m = wireRe.exec(svg))) {
      const a = m[1];
      const cls = attr(a, 'class') || '';
      if (!/\bwire\b/.test(cls)) continue;
      const netName = decodeXml(attr(a, 'data-net') || '');
      const netId = plan.nets[netName];
      if (netId == null) continue;
      const d = decodeXml(attr(a, 'd') || '');
      for (const poly of parsePath(d)) {
        for (let i = 0; i + 1 < poly.length; i++) rawEdges.push({ a: poly[i], b: poly[i + 1], netId });
      }
    }
  }
  // Legacy two-terminal SVG wires: <line class="wire" x1 y1 x2 y2/> (net from geometry)
  if (legacy) {
    const lineRe = /<line\b([^>]*)>/g;
    let lm;
    while ((lm = lineRe.exec(svg))) {
      const a = lm[1];
      const cls = attr(a, 'class') || '';
      if (!/\bwire\b/.test(cls)) continue;
      const x1 = Number(attr(a, 'x1')), y1 = Number(attr(a, 'y1')), x2 = Number(attr(a, 'x2')), y2 = Number(attr(a, 'y2'));
      if ([x1, y1, x2, y2].every(Number.isFinite)) rawEdges.push({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 }, netId: null });
    }
  }
  // Components
  const compRe = /<g\b([^>]*\bdata-component="[^"]*"[^>]*)>([\s\S]*?)<\/g>\s*(?=<g\b|<text\b|<\/svg>)/g;
  // More robust: find all data-component opening tags and matching close depth.
  const tagRe = /<\/?g\b[^>]*>/g;
  const tags = [];
  while ((m = tagRe.exec(svg))) {
    const open = !/^<\s*\//.test(m[0]);
    const selfClose = /\/\s*>$/.test(m[0]);
    tags.push({ open, selfClose, tag: m[0], start: m.index, end: tagRe.lastIndex });
  }
  for (let ti = 0; ti < tags.length; ti++) {
    const t = tags[ti];
    if (!t.open || t.selfClose) continue;
    const cidAttr = t.tag.match(/\bdata-component="([^"]*)"/);
    if (!cidAttr) continue;
    const cid = decodeXml(cidAttr[1]);
    let depth = 1, tj = ti + 1;
    for (; tj < tags.length; tj++) {
      if (tags[tj].selfClose) continue;
      depth += tags[tj].open ? 1 : -1;
      if (depth === 0) break;
    }
    const innerStart = t.end, innerEnd = tj < tags.length ? tags[tj].start : svg.length;
    const inner = svg.slice(innerStart, innerEnd);
    const part = plan.parts[cid];
    if (!part) { ti = tj; continue; }
    // inner symbol transform group (first transform in inner)
    const trM = inner.match(/<g\b[^>]*\btransform="([^"]+)"/);
    const isSource = part.type === 'battery' || part.type === 'dc_source';
    const M = parseTransforms(trM ? decodeXml(trM[1]) : '');
    let center = { x: M[4], y: M[5] };
    const unitPx = legacy ? CG_LEGACY_GRID_PX : CG_GRID_PX;
    if (legacy && isSource && !trM) {
      // engine.py legacy source art: label is drawn at (x-36, y-6), no inner transform.
      const labM = inner.match(/<text\b([^>]*\bclass="label"[^>]*)>/);
      if (labM) {
        const lx = Number(attr(labM[1], 'x')), ly = Number(attr(labM[1], 'y'));
        if (Number.isFinite(lx) && Number.isFinite(ly)) center = { x: lx + 36, y: ly + 6 };
      }
    }
    const pins = [];
    for (const cgPin of part.cgPins) {
      const local = part.localPins?.[cgPin];
      const netId = part.cgPinNet?.[cgPin] ?? null;
      if (!local) continue;
      const p = (legacy && isSource && !trM)
        ? { x: center.x + local.x * unitPx, y: center.y + local.y * unitPx }
        : applyM(M, local.x * unitPx, local.y * unitPx);
      const dx = p.x - center.x, dy = p.y - center.y;
      const side = Math.abs(dx) >= Math.abs(dy) ? (dx < 0 ? 'left' : 'right') : (dy < 0 ? 'top' : 'bottom');
      pins.push({ name: cgPin, x: p.x, y: p.y, netId, side });
    }
    // name text: class="name" (absolute coordinates)
    let labelAt;
    const nameM = inner.match(/<text\b([^>]*\bclass="(?:name|label)"[^>]*)>/);
    if (nameM) {
      const x = Number(attr(nameM[1], 'x')), y = Number(attr(nameM[1], 'y'));
      if (Number.isFinite(x) && Number.isFinite(y)) labelAt = { dx: x - center.x, dy: y - center.y };
    }
    // Pins must be our original pin order/names where possible.
    const pinOrder = Object.keys(part.ourToCg || {});
    // ourToCg maps ourPinName -> cgPin; reverse
    const cgToOur = new Map(Object.entries(part.ourToCg || {}).map(([our, cg]) => [cg, our]));
    const ordered = pins.map(p => ({ ...p, name: cgToOur.get(p.name) || p.name }));
    ordered.sort((a, b) => pinOrder.indexOf(a.name) - pinOrder.indexOf(b.name));
    symbols.push({
      id: part.partId, kind: part.kind,
      x: center.x, y: center.y, pins: ordered,
      // Round-1 baseline convention: engine-drawn boxes are not our app's
      // generic caption box, so score them with the plain body geometry.
      generic: false,
      label: part.partId,
      ...(labelAt ? { labelAt } : {}),
    });
    ti = tj;
  }
  let wires;
  if (legacy) {
    const pins = [];
    for (const s of symbols) for (const p of s.pins) if (p.netId != null) pins.push({ x: p.x, y: p.y, netId: p.netId });
    const segs = rawEdges.map(e => ({ a: e.a, b: e.b }));
    const rec = recoverNets({ pins, segments: segs, labels: [] });
    const edges = rawEdges.map((e, i) => ({ a: e.a, b: e.b, netId: rec.segNet[i] }));
    wires = groupWiresByNet(edges);
  } else {
    wires = groupWiresByNet(rawEdges);
  }
  return normalizeSheet({ symbols, wires, netLabels: [], junctions: [] }, 20);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { positional, opts } = cliArgs();
  const svgFile = positional[0], circuit = opts.circuit;
  if (!svgFile || !circuit) throw new Error('usage: node scripts/baselines/from-circuitgen.mjs <out.svg> --circuit <circuit.json> [--out FILE]');
  const src = loadSource(circuit);
  const { plan } = buildCircuitgenInput(src);
  const out = opts.out || svgFile.replace(/\.svg$/i, '.projection.json');
  const proj = fromCircuitgenSvg(readFileSync(svgFile, 'utf8'), plan, src);
  writeFileSync(out, JSON.stringify(proj, null, 1));
  console.log(`wrote ${out}: ${proj.symbols.length} symbols, ${proj.wires.length} wire nets, ${proj.netLabels.length} labels`);
}
