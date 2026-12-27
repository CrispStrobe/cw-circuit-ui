#!/usr/bin/env node
/**
 * Golden comparator (oracle O3): how close is the auto-layout to what a
 * person drew for the same netlist? Structure, not pixels.
 *
 * golden-check.mjs proves a golden TRUE; this measures the projection
 * against it. For each golden (docs/schematic-goldens), with the circuit's
 * current projectSchematic output:
 *
 *   h, v     for every pair of drawn parts joined by a signal net (not a
 *            supply), does the projection put B left/right of A (h), and
 *            above/below A (v), as the golden does? Within 12 px = level.
 *   copper   per signal net with >= 2 drawn pins: drawn as copper (no text
 *            label) in both, or labelled in both?
 *   ports    per supply net: drawn as power ports in both?
 *   orient   per two-terminal part: vertical in both, or horizontal in both?
 *            (People draw a pull-up or an LED between rail and node upright.)
 *
 * Each is a fraction of agreeing items; `score` is their mean over the
 * metrics that have items. Report-only: a ratchet waits for a panel large
 * enough that one golden cannot hold the projection hostage.
 *
 * --floor scores each golden itself with the readability scorer (the
 * font-independent classes), beside the projection: the hand drawing is the
 * realistic floor for the defect count.
 *
 * Usage: node scripts/golden-compare.mjs [--dir EXAMPLES] [--json | --floor] [golden.json ...]
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { examplesDir, goldenFiles, loadCircuit } from './golden-check.mjs';
import { scoreSchematic } from './schematic-readability.mjs';

const LEVEL = 12;
const METRICS = ['h', 'v', 'copper', 'ports', 'orient'];

const sgn = (d) => (Math.abs(d) <= LEVEL ? 0 : Math.sign(d));

export function compareGolden(golden, examples) {
  // the app's own drawing: a multi-unit chip per unit or as one box,
  // whichever its cost picked on this sheet
  const { proj, netParts, kindOf, implicitGroundNet } = loadCircuit(path.join(examples, golden.source.path), { app: true });
  const P = new Map(proj.symbols.map(s => [s.id, s]));
  const G = new Map(golden.symbols.map(s => [s.id, s]));
  const both = [...G.keys()].filter(id => P.has(id));
  // a terminal -> the symbol drawing it, on either side: a unit (U1A) draws
  // some of its chip's terminals, under the chip's terminal names
  const byTerm = (syms) => {
    const m = new Map();
    for (const s of syms) for (const p of s.pins || []) m.set(`${s.part ?? s.id}|${String(p.name).toLowerCase()}`, s.id);
    return (t) => m.get(`${t.part}|${String(t.terminal).toLowerCase()}`) ?? (syms === golden.symbols ? (G.has(t.part) ? t.part : undefined) : (P.has(t.part) ? t.part : undefined));
  };
  const gOf = byTerm(golden.symbols), pOf = byTerm(proj.symbols);
  const drawnBoth = (t) => gOf(t) !== undefined && pOf(t) !== undefined;

  const supply = new Set();
  for (const p of golden.powerPorts || []) supply.add(p.netId);
  for (const l of proj.netLabels) if (l.port) supply.add(l.netId);
  if (implicitGroundNet) supply.add(implicitGroundNet);
  for (const [netId, ts] of netParts) if (ts.some(t => ['vcc', 'gnd'].includes(kindOf.get(t.part)))) supply.add(netId);

  const tally = Object.fromEntries(METRICS.map(m => [m, {agree: 0, n: 0, miss: []}]));
  const count = (m, ok, what) => { tally[m].n++; if (ok) tally[m].agree++; else tally[m].miss.push(what); };

  // h / v: pairs of drawn golden symbols joined by a signal net, each
  // against the app's symbol drawing the same terminal (a golden unit
  // against the app's chip box when the app keeps the box; two units of
  // one box are no pair there)
  const pairs = new Map();
  for (const [netId, ts] of netParts) {
    if (supply.has(netId)) continue;
    const at = new Map(); // golden symbol -> app symbol
    for (const t of ts) if (drawnBoth(t) && !at.has(gOf(t))) at.set(gOf(t), pOf(t));
    const ids = [...at.keys()].sort();
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
      const key = `${ids[i]}|${ids[j]}`;
      if (!pairs.has(key)) pairs.set(key, [at.get(ids[i]), at.get(ids[j])]);
    }
  }
  for (const [key, [pa_, pb_]] of pairs) {
    // two golden units the app draws as one chip box: no relative position
    if (pa_ === pb_) continue;
    const [a, b] = key.split('|');
    const ga = G.get(a), gb = G.get(b), pa = P.get(pa_), pb = P.get(pb_);
    count('h', sgn(gb.x - ga.x) === sgn(pb.x - pa.x), key);
    count('v', sgn(gb.y - ga.y) === sgn(pb.y - pa.y), key);
  }

  // copper vs label, per signal net with >= 2 drawn pins
  const gLabelled = new Set((golden.netLabels || []).map(l => l.netId));
  const pLabelled = new Set(proj.netLabels.filter(l => !l.port).map(l => l.netId));
  for (const [netId, ts] of netParts) {
    if (supply.has(netId)) continue;
    const drawn = ts.filter(drawnBoth);
    if (drawn.length < 2) continue;
    count('copper', gLabelled.has(netId) === pLabelled.has(netId), netId);
  }

  // supply nets as ports
  const gPorts = new Set((golden.powerPorts || []).map(p => p.netId));
  const pPorts = new Set(proj.netLabels.filter(l => l.port).map(l => l.netId));
  for (const netId of supply) {
    if (!(netParts.get(netId) || []).some(drawnBoth)) continue;
    count('ports', gPorts.has(netId) === pPorts.has(netId), netId);
  }

  // orientation of two-terminal parts
  for (const id of both) {
    const g = G.get(id), p = P.get(id);
    if ((p.pins || []).length !== 2 || (g.pins || []).length !== 2) continue;
    const vert = (pins) => Math.abs(pins[0].y - pins[1].y) > Math.abs(pins[0].x - pins[1].x);
    count('orient', vert(g.pins) === vert(p.pins), id);
  }

  const frac = Object.fromEntries(METRICS.map(m => [m, tally[m].n ? tally[m].agree / tally[m].n : null]));
  const have = METRICS.filter(m => frac[m] !== null);
  const score = have.length ? have.reduce((s, m) => s + frac[m], 0) / have.length : null;
  return { frac, tally, score };
}

/** Defect classes that do not depend on font metrics: comparable between a
 *  hand drawing and the projection. */
export const FLOOR_KEYS = ['islands', 'lonePower', 'brokenPairs', 'railLabels', 'crossings'];

/**
 * The golden as a projection-shaped object, so the readability scorer can
 * score the hand drawing too: what a person accepts is the realistic floor.
 * Pins get their nets from the circuit (part id + terminal name); wires,
 * net labels and power ports come from the golden.
 */
export function goldenAsProjection(golden, c) {
  const netOf = new Map();
  for (const n of c.resolvedNets) for (const t of n.terminals) netOf.set(`${t.part}|${t.terminal}`, n.id);
  const symbols = golden.symbols.map(s => ({
    id: s.id, kind: s.kind, x: s.x, y: s.y,
    pins: (s.pins || []).map(p => ({ name: p.name, x: p.x, y: p.y, netId: netOf.get(`${s.part ?? s.id}|${p.name}`) ?? null })),
  }));
  const wires = (golden.wires || []).map(w => ({ netId: w.netId, segments: [w.points.map(([x, y]) => ({ x, y }))] }));
  const lab = (l, port) => ({ netId: l.netId, text: l.text ?? l.name, x: l.x, y: l.y, x1: l.x, y1: l.y, x2: l.x, y2: l.y, anchor: 'middle', port });
  const netLabels = [...(golden.netLabels || []).map(l => lab(l, undefined)), ...(golden.powerPorts || []).map(p => lab(p, p.kind))];
  return { symbols, wires, netLabels, width: golden.sheet?.width ?? 0, height: golden.sheet?.height ?? 0 };
}

/**
 * Reach, stricter than the scorer's copper test (which is satisfied by a
 * label on a stub): `apart` counts drawn parts none of whose signal pins
 * shares a copper component with another part's pin; `split` counts
 * two-pin signal nets whose two pins are not joined by copper.
 */
export function reachOf(proj) {
  const supply = new Set(proj.netLabels.filter(l => l.port).map(l => l.netId));
  for (const s of proj.symbols) if (['vcc', 'gnd', 'vsource'].includes(s.kind)) for (const p of s.pins || []) supply.add(p.netId);
  const segs = [];
  for (const w of proj.wires) {
    const polys = w.segments ? w.segments : [[{ x: w.trunk.x, y: w.trunk.y1 }, { x: w.trunk.x, y: w.trunk.y2 }], ...(w.stubs || [])];
    for (const poly of polys) for (let i = 0; i + 1 < poly.length; i++) segs.push({ net: w.netId, a: poly[i], b: poly[i + 1] });
  }
  const on = (p, s) => p.x >= Math.min(s.a.x, s.b.x) - 0.5 && p.x <= Math.max(s.a.x, s.b.x) + 0.5 &&
    p.y >= Math.min(s.a.y, s.b.y) - 0.5 && p.y <= Math.max(s.a.y, s.b.y) + 0.5;
  const up = segs.map((_, i) => i);
  const find = (i) => (up[i] === i ? i : (up[i] = find(up[i])));
  for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) {
    const s = segs[i], t = segs[j];
    if (s.net === t.net && (on(s.a, t) || on(s.b, t) || on(t.a, s) || on(t.b, s))) up[find(i)] = find(j);
  }
  const compOf = (p) => { const i = segs.findIndex(s => s.net === p.netId && on(p, s)); return i < 0 ? null : find(i); };
  const pinsByNet = new Map();
  for (const s of proj.symbols) for (const p of s.pins || []) {
    if (!p.netId || supply.has(p.netId)) continue;
    if (!pinsByNet.has(p.netId)) pinsByNet.set(p.netId, []);
    pinsByNet.get(p.netId).push({ sym: s.id, comp: compOf(p) });
  }
  let apart = 0, split = 0;
  for (const s of proj.symbols) {
    if (['vcc', 'gnd', 'vsource'].includes(s.kind)) continue;
    const live = (s.pins || []).filter(p => p.netId && (pinsByNet.get(p.netId) || []).length >= 2);
    if (!live.length) continue;
    const joined = live.some(p => { const c = compOf(p); return c !== null && pinsByNet.get(p.netId).some(q => q.sym !== s.id && q.comp === c); });
    if (!joined) apart++;
  }
  for (const pins of pinsByNet.values()) if (pins.length === 2 && (pins[0].comp === null || pins[0].comp !== pins[1].comp)) split++;
  return { apart, split };
}

/** Floor defects of the golden and of the projection, same scorer. */
export function floorOf(golden, examples) {
  const { c, proj } = loadCircuit(path.join(examples, golden.source.path), { app: true });
  const pick = (p) => { const m = scoreSchematic(p); return { ...Object.fromEntries(FLOOR_KEYS.map(k => [k, m[k]])), ...reachOf(p) }; };
  return { golden: pick(goldenAsProjection(golden, c)), proj: pick(proj) };
}

async function main() {
  const args = process.argv.slice(2);
  const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
  const examples = examplesDir(opt('--dir'));
  const files = goldenFiles(args.filter((a, i) => args[i - 1] !== '--dir'));
  const rows = [];
  if (args.includes('--floor')) {
    const sum = (m) => FLOOR_KEYS.reduce((a, k) => a + m[k], 0);
    const KEYS = [...FLOOR_KEYS, 'apart', 'split'];
    const tot = { golden: Object.fromEntries(KEYS.map(k => [k, 0])), proj: Object.fromEntries(KEYS.map(k => [k, 0])) };
    console.log(`${'golden'.padEnd(40)} ${'hand'.padStart(5)} ${'auto'.padStart(5)}   hand / auto per class (${KEYS.join(' ')})`);
    for (const f of files) {
      const golden = JSON.parse(readFileSync(f, 'utf8'));
      const r = floorOf(golden, examples);
      for (const w of ['golden', 'proj']) for (const k of KEYS) tot[w][k] += r[w][k];
      console.log(`${path.basename(f).replace(/\.golden\.json$/, '').padEnd(40)} ${String(sum(r.golden)).padStart(5)} ${String(sum(r.proj)).padStart(5)}   ${KEYS.map(k => `${r.golden[k]}/${r.proj[k]}`).join(' ')}`);
    }
    console.log(`${'total'.padEnd(40)} ${String(sum(tot.golden)).padStart(5)} ${String(sum(tot.proj)).padStart(5)}   ${KEYS.map(k => `${tot.golden[k]}/${tot.proj[k]}`).join(' ')}`);
    return;
  }
  for (const f of files) {
    const golden = JSON.parse(readFileSync(f, 'utf8'));
    const name = path.basename(f).replace(/\.golden\.json$/, '');
    const r = compareGolden(golden, examples);
    rows.push({ name, stratum: golden.stratum, score: r.score, ...r.frac,
      n: Object.fromEntries(METRICS.map(m => [m, r.tally[m].n])),
      miss: Object.fromEntries(METRICS.map(m => [m, r.tally[m].miss])) });
  }
  if (args.includes('--json')) { console.log(JSON.stringify(rows, null, 1)); return; }
  const pct = (x) => (x === null || x === undefined ? '   -' : `${Math.round(x * 100)}`.padStart(4));
  console.log(`${'golden'.padEnd(40)} st score ${METRICS.map(m => m.padStart(6)).join('')}`);
  for (const r of rows) console.log(`${r.name.padEnd(40)} ${String(r.stratum).padStart(2)} ${pct(r.score)}  ${METRICS.map(m => `  ${pct(r[m])}`).join('')}`);
  const mean = (k) => { const xs = rows.map(r => r[k]).filter(x => x !== null); return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null; };
  console.log(`${'mean'.padEnd(40)}    ${pct(mean('score'))}  ${METRICS.map(m => `  ${pct(mean(m))}`).join('')}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
