#!/usr/bin/env node
/**
 * Round-2 conversion guard.
 *
 * Re-render the converted projection.json with OUR schematic SVG renderer
 * (`renderProjectionSvg`, src/model/schematic-svg.js), extract its wire
 * segments, extract the wire segments from the engine's OWN SVG (or native
 * wire file where the engine has no SVG), and require segment-set coverage
 * >= 0.90 in BOTH directions after an axis-aligned scale/translate transform
 * (sign flips allowed because some SVG viewports render y-up circuit coords in
 * a y-down screen). Any conversion that fails is a convertError, never scored.
 */
import { renderProjectionSvg } from '../../src/model/schematic-svg.js';

export const GUARD_SCALE = {
  'schematizer-fair': 18 / 2.54,
  'tscircuit-fair': 90,
  'tscircuit-trace-solver': 90,
  'netlistdraw': 0.9,
  'circuitgen': 1,
  'netlistsvg': 0.9,
  'wirewright': 18 / 16,
};
export const GUARD_TOL_PX = 1.5;
export const GUARD_MIN_COVERAGE = 0.9;

const num = (s) => Number(s);
const attr = (s, name) => {
  const m = s.match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*"([^"]*)"`));
  return m ? m[1] : null;
};
const unesc = (s) => String(s ?? '').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

export function parsePathToPolylines(d) {
  const toks = String(d || '').match(/[A-Za-z]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g) || [];
  let i = 0, cmd = null, cx = 0, cy = 0, sx = 0, sy = 0, lax = 0, lay = 0;
  const polys = [];
  let cur = null;
  const next = () => Number(toks[i++]);
  const begin = (x, y) => { cur = [{ x, y }]; polys.push(cur); cx = sx = x; cy = sy = y; };
  const pushPt = (x, y) => { if (!cur) begin(x, y); else { cur.push({ x, y }); cx = x; cy = y; } };
  const cubic = (x1, y1, x2, y2, x3, y3) => {
    if (!cur) begin(cx, cy);
    const x0 = cx, y0 = cy;
    for (let k = 1; k <= 6; k++) {
      const u = k / 6, v = 1 - u;
      cur.push({
        x: v ** 3 * x0 + 3 * v * v * u * x1 + 3 * v * u * u * x2 + u ** 3 * x3,
        y: v ** 3 * y0 + 3 * v * v * u * y1 + 3 * v * u * u * y2 + u ** 3 * y3,
      });
    }
    lax = x2; lay = y2; cx = x3; cy = y3;
  };
  const quad = (x1, y1, x2, y2) => {
    if (!cur) begin(cx, cy);
    const x0 = cx, y0 = cy;
    for (let k = 1; k <= 5; k++) {
      const u = k / 5, v = 1 - u;
      cur.push({ x: v * v * x0 + 2 * v * u * x1 + u * u * x2, y: v * v * y0 + 2 * v * u * y1 + u * u * y2 });
    }
    lax = x1; lay = y1; cx = x2; cy = y2;
  };
  while (i < toks.length) {
    if (/^[A-Za-z]$/.test(toks[i])) cmd = toks[i++];
    if (!cmd) break;
    const rel = cmd === cmd.toLowerCase();
    const C = cmd.toUpperCase();
    const ox = rel ? cx : 0, oy = rel ? cy : 0;
    if (C === 'M') {
      begin(next() + ox, next() + oy);
      cmd = rel ? 'l' : 'L';
    } else if (C === 'L') {
      pushPt(next() + ox, next() + oy);
    } else if (C === 'H') {
      pushPt(next() + (rel ? cx : 0), cy);
    } else if (C === 'V') {
      pushPt(cx, next() + (rel ? cy : 0));
    } else if (C === 'C') {
      const x1 = next() + ox, y1 = next() + oy, x2 = next() + ox, y2 = next() + oy, x3 = next() + ox, y3 = next() + oy;
      cubic(x1, y1, x2, y2, x3, y3);
    } else if (C === 'S') {
      const x2 = next() + ox, y2 = next() + oy, x3 = next() + ox, y3 = next() + oy;
      cubic(2 * cx - lax, 2 * cy - lay, x2, y2, x3, y3);
    } else if (C === 'Q') {
      const x1 = next() + ox, y1 = next() + oy, x2 = next() + ox, y2 = next() + oy;
      quad(x1, y1, x2, y2);
    } else if (C === 'T') {
      const x2 = next() + ox, y2 = next() + oy;
      quad(2 * cx - lax, 2 * cy - lay, x2, y2);
    } else if (C === 'Z') {
      if (cur) pushPt(sx, sy);
      cur = null; cmd = null;
    } else if (C === 'A') {
      // not used by our engines' orthogonal wires; consume 7 numbers as a line endpoint
      next(); next(); next(); next(); next();
      pushPt(next() + ox, next() + oy);
    } else {
      throw new Error(`guard: unsupported path command ${cmd}`);
    }
  }
  return polys.map(p => p.filter((pt, k) => k === 0 || Math.hypot(pt.x - p[k - 1].x, pt.y - p[k - 1].y) > 1e-7));
}

function polyEdges(polys, out) {
  for (const poly of polys) for (let i = 0; i + 1 < poly.length; i++) {
    const a = poly[i], b = poly[i + 1];
    if (Math.hypot(a.x - b.x, a.y - b.y) > 1e-6) out.push({ a, b });
  }
}

export function extractOurRenderedWires(proj) {
  const rendered = renderProjectionSvg(proj);
  const svg = rendered.svg;
  const segs = [];
  for (const m of svg.matchAll(/<g fill="none" stroke="[^"]*" stroke-width="1\.2">([\s\S]*?)<\/g>/g)) {
    for (const lm of m[1].matchAll(/<line\b([^>]*?)\/?>/g)) {
      const x1 = num(attr(lm[1], 'x1')), y1 = num(attr(lm[1], 'y1')), x2 = num(attr(lm[1], 'x2')), y2 = num(attr(lm[1], 'y2'));
      if ([x1, y1, x2, y2].every(Number.isFinite) && Math.hypot(x2 - x1, y2 - y1) > 1e-6) segs.push({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 } });
    }
  }
  return { svg, segments: segs };
}

function linesFromSvg(svg, filter) {
  const out = [];
  for (const lm of svg.matchAll(/<line\b([^>]*?)\/?>/g)) {
    if (!filter(lm[1])) continue;
    const x1 = num(attr(lm[1], 'x1')), y1 = num(attr(lm[1], 'y1')), x2 = num(attr(lm[1], 'x2')), y2 = num(attr(lm[1], 'y2'));
    if ([x1, y1, x2, y2].every(Number.isFinite) && Math.hypot(x2 - x1, y2 - y1) > 1e-6) out.push({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 } });
  }
  return out;
}

/** Wire segments in the engine's own native geometry / SVG. */
export function extractNativeWires(engine, artifacts) {
  const segs = [];
  if (engine === 'schematizer-fair') {
    if (!artifacts.svg) return { segments: [], note: 'no schematizer SVG' };
    const svg = artifacts.svg;
    for (const lm of svg.matchAll(/<line\b([^>]*?)\/?>/g)) {
      const a = lm[1];
      if (!/stroke:\s*#008484|stroke="#008484"/i.test(a)) continue;
      const x1 = num(attr(a, 'x1')), y1 = num(attr(a, 'y1')), x2 = num(attr(a, 'x2')), y2 = num(attr(a, 'y2'));
      if ([x1, y1, x2, y2].every(Number.isFinite) && Math.hypot(x2 - x1, y2 - y1) > 1e-6) segs.push({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 } });
    }
  } else if (engine === 'tscircuit-fair') {
    if (!artifacts.svg) return { segments: [], note: 'no tscircuit SVG' };
    for (const pm of artifacts.svg.matchAll(/<path\b([^>]*?)>/g)) {
      const a = pm[1];
      const cls = attr(a, 'class') || '';
      if (!/\bsch-trace-path\b/.test(cls)) continue;
      const d = unesc(attr(a, 'd') || '');
      polyEdges(parsePathToPolylines(d), segs);
    }
  } else if (engine === 'tscircuit-trace-solver') {
    const out = artifacts.traceOutput;
    if (!out) return { segments: [], note: 'no trace solver output' };
    for (const tr of out.traces || []) {
      const path = (tr.tracePath || []).map(p => ({ x: p.x, y: p.y }));
      for (let i = 0; i + 1 < path.length; i++) {
        const a = path[i], b = path[i + 1];
        if (Math.hypot(a.x - b.x, a.y - b.y) > 1e-9) segs.push({ a, b });
      }
    }
  } else if (engine === 'netlistdraw') {
    if (!artifacts.svg) return { segments: [], note: 'no NetlistDraw SVG' };
    for (const pm of artifacts.svg.matchAll(/<polyline\b([^>]*?)\/?>/g)) {
      const a = pm[1];
      // wires use stroke-width 1.3; symbol glyphs are filled paths / other widths
      if (!/stroke-width="1\.3"/.test(a)) continue;
      const pts = (attr(a, 'points') || '').trim().split(/\s+/).map(pair => {
        const [x, y] = pair.split(',').map(Number);
        return { x, y };
      }).filter(p => Number.isFinite(p.x) && Number.isFinite(p.y));
      for (let i = 0; i + 1 < pts.length; i++) if (Math.hypot(pts[i].x - pts[i + 1].x, pts[i].y - pts[i + 1].y) > 1e-6) segs.push({ a: pts[i], b: pts[i + 1] });
    }
  } else if (engine === 'circuitgen') {
    if (!artifacts.svg) return { segments: [], note: 'no circuitgen SVG' };
    let found = 0;
    for (const pm of artifacts.svg.matchAll(/<path\b([^>]*?)>/g)) {
      const a = pm[1];
      if (!/\bclass="wire"/.test(a) && !/\bclass="wire\b/.test(a)) continue;
      const d = unesc(attr(a, 'd') || '');
      if (!d) continue;
      found++;
      polyEdges(parsePathToPolylines(d), segs);
    }
    if (found === 0) {
      for (const lm of artifacts.svg.matchAll(/<line\b([^>]*?)\/?>/g)) {
        const a = lm[1];
        if (!/\bclass="wire"/.test(a)) continue;
        const x1 = num(attr(a, 'x1')), y1 = num(attr(a, 'y1')), x2 = num(attr(a, 'x2')), y2 = num(attr(a, 'y2'));
        if ([x1, y1, x2, y2].every(Number.isFinite) && Math.hypot(x2 - x1, y2 - y1) > 1e-6) segs.push({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 } });
      }
    }
  } else if (engine === 'netlistsvg') {
    if (!artifacts.svg) return { segments: [], note: 'no netlistsvg SVG' };
    for (const lm of artifacts.svg.matchAll(/<line\b([^>]*?)\/?>/g)) {
      if (!/\bclass="net_\d+"/.test(lm[1])) continue;
      const x1 = num(attr(lm[1], 'x1')), y1 = num(attr(lm[1], 'y1')), x2 = num(attr(lm[1], 'x2')), y2 = num(attr(lm[1], 'y2'));
      if ([x1, y1, x2, y2].every(Number.isFinite) && Math.hypot(x2 - x1, y2 - y1) > 1e-6) segs.push({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 } });
    }
  } else if (engine === 'wirewright') {
    if (!artifacts.asc) return { segments: [], note: 'no wirewright .asc' };
    for (const line of artifacts.asc.split(/\r?\n/)) {
      const t = line.trim().split(/\s+/);
      if (t[0] !== 'WIRE') continue;
      const [x1, y1, x2, y2] = t.slice(1, 5).map(Number);
      if ([x1, y1, x2, y2].every(Number.isFinite) && Math.hypot(x2 - x1, y2 - y1) > 1e-6) segs.push({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 } });
    }
  }
  return { segments: segs };
}

function buildGrid(segs, tol) {
  const cell = 40;
  const grid = new Map();
  for (let idx = 0; idx < segs.length; idx++) {
    const s = segs[idx];
    const x0 = Math.floor((Math.min(s.a.x, s.b.x) - tol) / cell), x1 = Math.floor((Math.max(s.a.x, s.b.x) + tol) / cell);
    const y0 = Math.floor((Math.min(s.a.y, s.b.y) - tol) / cell), y1 = Math.floor((Math.max(s.a.y, s.b.y) + tol) / cell);
    for (let gx = x0; gx <= x1; gx++) for (let gy = y0; gy <= y1; gy++) {
      const k = gx + ',' + gy;
      let arr = grid.get(k);
      if (!arr) grid.set(k, arr = []);
      arr.push(idx);
    }
  }
  const cellAt = (x, y) => grid.get(Math.floor(x / cell) + ',' + Math.floor(y / cell)) || [];
  return { cellAt };
}
function pointSegDist(p, s) {
  const dx = s.b.x - s.a.x, dy = s.b.y - s.a.y;
  const l2 = dx * dx + dy * dy;
  if (l2 < 1e-18) return Math.hypot(p.x - s.a.x, p.y - s.a.y);
  let t = ((p.x - s.a.x) * dx + (p.y - s.a.y) * dy) / l2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (s.a.x + t * dx), p.y - (s.a.y + t * dy));
}
function coverage(A, B, tol) {
  if (!A.length) return B.length ? 0 : 1;
  if (!B.length) return 0;
  const grid = buildGrid(B, tol);
  let total = 0, covered = 0;
  for (const s of A) {
    const len = Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y);
    const n = Math.max(2, Math.ceil(len / 2));
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const p = { x: s.a.x + (s.b.x - s.a.x) * t, y: s.a.y + (s.b.y - s.a.y) * t };
      total++;
      const cand = grid.cellAt(p.x, p.y);
      let hit = false;
      for (const idx of cand) {
        if (pointSegDist(p, B[idx]) <= tol) { hit = true; break; }
        // Quick reject only after distance; candidate list in containing cell is small.
      }
      if (hit) covered++;
    }
  }
  return total ? covered / total : 1;
}

/**
 * Compare a converted projection against the engine's own native wire
 * geometry. Returns ok + both coverage fractions and chosen transform.
 */
export function runGuard(engine, proj, artifacts) {
  const scale = GUARD_SCALE[engine];
  if (!scale) throw new Error(`guard: unknown engine ${engine}`);
  const ours = extractOurRenderedWires(proj);
  const nat = extractNativeWires(engine, artifacts);
  if (!nat.segments.length && !ours.segments.length) return { ok: true, forward: 1, reverse: 1, min: 1, transform: null, nProjection: 0, nNative: 0, tol: GUARD_TOL_PX, scale, note: 'no wires' };
  if (!nat.segments.length) return { ok: false, reason: `no native wire segments (${nat.note || 'extract empty'})`, forward: 0, reverse: 0, min: 0, nProjection: ours.segments.length, nNative: 0, tol: GUARD_TOL_PX, scale, svg: ours.svg };
  if (!ours.segments.length) return { ok: false, reason: 'projection renders no wire segments', forward: 0, reverse: 0, min: 0, nProjection: 0, nNative: nat.segments.length, tol: GUARD_TOL_PX, scale, svg: ours.svg };
  const nativeMin = { x: Infinity, y: Infinity }, oursMin = { x: Infinity, y: Infinity };
  for (const s of nat.segments) for (const p of [s.a, s.b]) { if (p.x < nativeMin.x) nativeMin.x = p.x; if (p.y < nativeMin.y) nativeMin.y = p.y; }
  for (const s of ours.segments) for (const p of [s.a, s.b]) { if (p.x < oursMin.x) oursMin.x = p.x; if (p.y < oursMin.y) oursMin.y = p.y; }
  // Native SVG can carry its own fit-to-viewport transform (tscircuit's
  // circuit-to-svg emits data-real-to-screen-transform). Convert native SVG
  // units to our projection's 90-px circuit-json units before comparing.
  let usedScale = scale;
  if (engine === 'tscircuit-fair' && artifacts.svg) {
    const mm = artifacts.svg.match(/data-real-to-screen-transform="matrix\(\s*([-0-9.eE]+)/);
    const fit = mm ? Math.abs(Number(mm[1])) : NaN;
    if (Number.isFinite(fit) && fit > 0) usedScale = scale / fit;
  }
  // Try the four sign combinations for an axis-aligned scale (x/y flips).
  let best = null;
  for (const sx of [usedScale, -usedScale]) for (const sy of [usedScale, -usedScale]) {
    const mapped = nat.segments.map(s => {
      const a = { x: sx * s.a.x, y: sy * s.a.y }, b = { x: sx * s.b.x, y: sy * s.b.y };
      return { a, b };
    });
    let mnx = Infinity, mny = Infinity;
    for (const s of mapped) for (const p of [s.a, s.b]) { if (p.x < mnx) mnx = p.x; if (p.y < mny) mny = p.y; }
    const dx = oursMin.x - mnx, dy = oursMin.y - mny;
    const translated = mapped.map(s => ({ a: { x: s.a.x + dx, y: s.a.y + dy }, b: { x: s.b.x + dx, y: s.b.y + dy } }));
    const forward = coverage(translated, ours.segments, GUARD_TOL_PX);
    if (best && forward <= best.forward + 1e-9) continue;
    const reverse = coverage(ours.segments, translated, GUARD_TOL_PX);
    best = { sx, sy, dx, dy, forward, reverse, min: Math.min(forward, reverse) };
  }
  const ok = best.min >= GUARD_MIN_COVERAGE;
  return {
    ok, forward: Math.round(best.forward * 10000) / 10000, reverse: Math.round(best.reverse * 10000) / 10000,
    min: Math.round(best.min * 10000) / 10000,
    transform: { sx: best.sx, sy: best.sy, dx: Math.round(best.dx * 100) / 100, dy: Math.round(best.dy * 100) / 100 },
    nProjection: ours.segments.length, nNative: nat.segments.length, tol: GUARD_TOL_PX, scale,
    ...(ok ? {} : { reason: `wire segment coverage ${best.forward.toFixed(3)}/${best.reverse.toFixed(3)} < ${GUARD_MIN_COVERAGE}` }),
  };
}
