/**
 * Shared helpers for the schematic baselines (schematizer, tscircuit).
 *
 * The baseline engines are scored by the SAME scorer as our projection
 * (scripts/schematic-readability.mjs). Each adapter turns an engine's native
 * output into that scorer's projection shape:
 *
 *   { symbols:[{id, kind, x, y, pins:[{name,x,y,netId,side}]}],
 *     wires:[{netId, segments:[[{x,y},{x,y}], ...]}],
 *     netLabels:[{netId, text, x1, y1, x2, y2, x, y, anchor, port?}],
 *     junctions:[{x,y,netId?}], width, height }
 *
 * Geometry is converted to our sheet pixels with one convention: adjacent
 * pins on a symbol side are 18 px apart (our PIN_PITCH). The source nets are
 * recovered from geometry (which pin a wire touches); labels and power
 * symbols inherit the net of the copper/pin they sit on.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { loadCircuit } from '../golden-check.mjs';

/** Load a circuit and its current projection, with the same loader the scorer uses. */
export function loadSource(file) {
  return loadCircuit(path.resolve(file));
}

/** Everything the converters need to map engine pins back to our nets. */
export function sourceMeta(src) {
  const { proj } = src;
  const symbols = new Map();
  for (const s of proj.symbols) {
    const pins = (s.pins || []).map((p, i) => ({
      index: i, name: p.name, netId: p.netId ?? null, side: p.side ?? null,
    }));
    symbols.set(s.id, { id: s.id, kind: s.kind, label: s.label || s.id, pins,
      byName: new Map(pins.map(p => [p.name, p])),
      byIndex: new Map(pins.map(p => [p.index, p])),
    });
  }
  const portByNet = new Map();
  for (const l of proj.netLabels || []) {
    if (l.port && !portByNet.has(l.netId)) portByNet.set(l.netId, { text: l.text, port: l.port });
  }
  // Stub/visual net labels also name a net; useful as a text fallback.
  const textByNet = new Map();
  for (const [netId, p] of portByNet) textByNet.set(netId, p.text);
  return { symbols, portByNet, textByNet, proj };
}

/** Stable engine-independent net names used as KiCad/tscircuit net labels. */
export function netNames(meta) {
  const names = new Map();
  const used = new Set();
  let n = 0;
  const supplyIds = [...meta.portByNet.keys()].sort();
  for (const netId of supplyIds) {
    let name = meta.portByNet.get(netId).text || `NET_${++n}`;
    if (used.has(name)) name = `${name}_${++n}`;
    used.add(name);
    names.set(netId, name);
  }
  const all = new Set();
  for (const s of meta.symbols.values()) for (const p of s.pins) if (p.netId) all.add(p.netId);
  for (const netId of [...all].sort()) {
    if (names.has(netId)) continue;
    let name;
    do { name = `NET_${++n}`; } while (used.has(name));
    used.add(name);
    names.set(netId, name);
  }
  return names;
}

// ── geometric net recovery ─────────────────────────────────────────────

class DSU {
  constructor(n) { this.p = Array.from({ length: n }, (_, i) => i); }
  find(i) { while (this.p[i] !== i) { this.p[i] = this.p[this.p[i]]; i = this.p[i]; } return i; }
  union(a, b) { a = this.find(a); b = this.find(b); if (a !== b) this.p[b] = a; }
}

const TOL = 0.35; // sheet px; matches scorer's 0.5 px copper tolerance with margin

export function pointOnSeg(p, a, b, tol = TOL) {
  const minX = Math.min(a.x, b.x) - tol, maxX = Math.max(a.x, b.x) + tol;
  const minY = Math.min(a.y, b.y) - tol, maxY = Math.max(a.y, b.y) + tol;
  if (p.x < minX || p.x > maxX || p.y < minY || p.y > maxY) return false;
  const dx = b.x - a.x, dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-12) return Math.hypot(p.x - a.x, p.y - a.y) <= tol;
  const t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2;
  if (t < -tol / Math.sqrt(len2) || t > 1 + tol / Math.sqrt(len2)) return false;
  const cx = a.x + t * dx, cy = a.y + t * dy;
  return Math.hypot(p.x - cx, p.y - cy) <= tol;
}

/**
 * Assign a netId to every wire segment from geometry alone.
 *
 * pins:        [{x,y,netId}] at absolute sheet px
 * segments:    [{a:{x,y}, b:{x,y}}]
 * extraPoints: [{x,y,netId?}] (e.g. power-symbol pins / label anchors that
 *              may not have a wire because they sit directly on a pin)
 * fallbackText: optional Map text -> netId for labels/ports that touch no
 *               copper and no pin (last resort; geometry first).
 *
 * Returns { segNet: string[], labelNetFor(x,y,text), groups } where every
 * component carries the net of the pins it touches. A wire component that
 * touches no pin gets a unique UNSET_* netId so it never silently merges.
 */
export function recoverNets({ pins, segments, points = [], labels = [], fallbackText = new Map() }) {
  const nSeg = segments.length;
  const dsu = new DSU(nSeg + 1); // last node = unconnected point bucket? keep per-group
  const segOf = (pt) => {
    const out = [];
    for (let i = 0; i < nSeg; i++) {
      const s = segments[i];
      if (pointOnSeg(pt, s.a, s.b)) out.push(i);
    }
    return out;
  };
  // Wire-to-wire connectivity: shared endpoints, T-junctions (an endpoint on
  // another wire), and collinear overlapping endpoints.
  for (let i = 0; i < nSeg; i++) {
    const s = segments[i];
    for (let j = i + 1; j < nSeg; j++) {
      const t = segments[j];
      if (pointOnSeg(s.a, t.a, t.b) || pointOnSeg(s.b, t.a, t.b) ||
          pointOnSeg(t.a, s.a, s.b) || pointOnSeg(t.b, s.a, s.b)) dsu.union(i, j);
    }
  }
  // Net contributions from pins, points (e.g. power symbols), and labels.
  const netContribution = new Map(); // seg root -> Map(netId -> count)
  const note = (segIds, netId, weight = 1) => {
    if (!netId) return;
    for (const i of segIds) {
      const r = dsu.find(i);
      if (!netContribution.has(r)) netContribution.set(r, new Map());
      const m = netContribution.get(r);
      m.set(netId, (m.get(netId) || 0) + weight);
    }
  };
  for (const p of pins) note(segOf(p), p.netId, 1);
  for (const p of points) note(segOf(p), p.netId, 0.5);
  for (const l of labels) {
    let net = l.netId || null;
    const lx = l.gx ?? l.x, ly = l.gy ?? l.y;
    if (!net) {
      const hitPins = pins.filter(p => Math.hypot(p.x - lx, p.y - ly) <= TOL && p.netId);
      if (hitPins.length) {
        // A label at a pin (or exactly at the junction of pins) inherits that pin.
        const netIds = [...new Set(hitPins.map(p => p.netId))];
        if (netIds.length === 1) net = netIds[0];
      }
    }
    if (!net) {
      const hit = segOf({ x: lx, y: ly });
      if (hit.length) {
        const r = dsu.find(hit[0]);
        const m = netContribution.get(r);
        if (m && m.size) net = [...m.entries()].sort((a, b) => b[1] - a[1])[0][0];
      }
    }
    if (!net && l.text && fallbackText.has(l.text)) net = fallbackText.get(l.text);
    l.resolvedNetId = net || null;
    if (net) note(segOf({ x: lx, y: ly }), net, 1);
  }
  // Also allow labels/points to connect wire components that meet at a label
  // point (already handled by endpoint geometry normally).

  // Recompute component -> net after label contributions.
  const segNet = new Array(nSeg);
  const rootNet = new Map();
  for (let i = 0; i < nSeg; i++) {
    const r = dsu.find(i);
    if (!rootNet.has(r)) {
      const m = netContribution.get(r);
      let best = null;
      if (m && m.size) {
        best = [...m.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])))[0][0];
      }
      rootNet.set(r, best);
    }
  }
  // Components with a label resolved after roots: patch by scanning labels.
  // (Labels were processed before rootNet was built, so rootNet already has
  // their contribution; this is just the null fallback.)
  const un = new Map();
  let unN = 0;
  for (let i = 0; i < nSeg; i++) {
    const r = dsu.find(i);
    let net = rootNet.get(r);
    if (!net) {
      if (!un.has(r)) un.set(r, `UNSET_${++unN}`);
      net = un.get(r);
    }
    segNet[i] = net;
  }
  return { segNet, labelNetFor: (l) => l.resolvedNetId || null };
}

/** Scale, shift to a positive sheet with margin, and compute width/height. */
export function normalizeSheet({ symbols, wires, netLabels = [], junctions = [] }, margin = 20) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const add = (x, y) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
  };
  for (const s of symbols) {
    add(s.x, s.y);
    for (const p of s.pins || []) add(p.x, p.y);
  }
  for (const w of wires) for (const poly of w.segments || []) for (const p of poly) add(p.x, p.y);
  for (const l of netLabels) {
    add(l.x1, l.y1); add(l.x2, l.y2); add(l.x, l.y);
  }
  for (const j of junctions) add(j.x, j.y);
  if (!Number.isFinite(minX)) { minX = minY = 0; maxX = maxY = 1; }
  const dx = margin - minX, dy = margin - minY;
  const rnd = (v) => Math.round(v * 1000) / 1000;
  const move = (p) => ({ x: rnd(p.x + dx), y: rnd(p.y + dy) });
  const out = {
    symbols: symbols.map(s => ({
      ...s,
      x: rnd(s.x + dx), y: rnd(s.y + dy),
      pins: (s.pins || []).map(p => ({ ...p, ...move(p) })),
    })),
    wires: wires.map(w => ({
      netId: w.netId,
      segments: (w.segments || []).map(poly => poly.map(move)),
    })),
    netLabels: netLabels.map(l => ({
      ...l,
      ...move(l),
      x1: Number.isFinite(l.x1) ? rnd(l.x1 + dx) : undefined,
      y1: Number.isFinite(l.y1) ? rnd(l.y1 + dy) : undefined,
      x2: Number.isFinite(l.x2) ? rnd(l.x2 + dx) : undefined,
      y2: Number.isFinite(l.y2) ? rnd(l.y2 + dy) : undefined,
    })),
    junctions: junctions.map(j => ({ ...j, ...move(j) })),
    width: rnd((maxX - minX) + 2 * margin),
    height: rnd((maxY - minY) + 2 * margin),
  };
  return out;
}

/** Group raw polyline/trace edges into our wires:[{netId, segments:[[a,b],...]}]. */
export function groupWiresByNet(edges) {
  const by = new Map();
  for (const e of edges) {
    if (!e.netId) continue;
    if (!by.has(e.netId)) by.set(e.netId, []);
    by.get(e.netId).push([e.a, e.b]);
  }
  const out = [];
  for (const [netId, segs] of by) out.push({ netId, segments: segs });
  return out;
}

/** Standard CLI arg parsing helper for the baseline scripts. */
export function cliArgs(argv = process.argv.slice(2)) {
  const positional = [];
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const v = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
      opts[k] = v;
    } else positional.push(a);
  }
  return { positional, opts };
}

/** Compact serializable metadata cache (avoids re-running projectSchematic in the second engine pass). */
export function serializeMeta(meta) {
  return {
    symbols: [...meta.symbols.values()].map(s => ({
      id: s.id, kind: s.kind, label: s.label,
      pins: s.pins.map(p => ({ name: p.name, netId: p.netId, side: p.side })),
    })),
    ports: [...meta.portByNet.entries()].map(([netId, p]) => ({ netId, ...p })),
  };
}

export function srcFromSerializedMeta(data) {
  const proj = {
    symbols: data.symbols.map(s => ({
      id: s.id, kind: s.kind, label: s.label,
      pins: s.pins.map(p => ({ name: p.name, netId: p.netId, side: p.side })),
    })),
    netLabels: (data.ports || []).map(p => ({ netId: p.netId, text: p.text, port: p.port })),
  };
  return { proj };
}
