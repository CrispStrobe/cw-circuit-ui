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
 * Usage: node scripts/golden-compare.mjs [--dir EXAMPLES] [--json] [golden.json ...]
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { examplesDir, goldenFiles, loadCircuit } from './golden-check.mjs';

const LEVEL = 12;
const METRICS = ['h', 'v', 'copper', 'ports', 'orient'];

const sgn = (d) => (Math.abs(d) <= LEVEL ? 0 : Math.sign(d));

export function compareGolden(golden, examples) {
  const { proj, netParts, kindOf, implicitGroundNet } = loadCircuit(path.join(examples, golden.source.path));
  const P = new Map(proj.symbols.map(s => [s.id, s]));
  const G = new Map(golden.symbols.map(s => [s.id, s]));
  const both = [...G.keys()].filter(id => P.has(id));

  const supply = new Set();
  for (const p of golden.powerPorts || []) supply.add(p.netId);
  for (const l of proj.netLabels) if (l.port) supply.add(l.netId);
  if (implicitGroundNet) supply.add(implicitGroundNet);
  for (const [netId, ts] of netParts) if (ts.some(t => ['vcc', 'gnd'].includes(kindOf.get(t.part)))) supply.add(netId);

  const tally = Object.fromEntries(METRICS.map(m => [m, {agree: 0, n: 0, miss: []}]));
  const count = (m, ok, what) => { tally[m].n++; if (ok) tally[m].agree++; else tally[m].miss.push(what); };

  // h / v: pairs joined by a signal net
  const pairs = new Set();
  for (const [netId, ts] of netParts) {
    if (supply.has(netId)) continue;
    const ids = [...new Set(ts.map(t => t.part))].filter(id => G.has(id) && P.has(id)).sort();
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) pairs.add(`${ids[i]}|${ids[j]}`);
  }
  for (const key of pairs) {
    const [a, b] = key.split('|');
    const ga = G.get(a), gb = G.get(b), pa = P.get(a), pb = P.get(b);
    count('h', sgn(gb.x - ga.x) === sgn(pb.x - pa.x), key);
    count('v', sgn(gb.y - ga.y) === sgn(pb.y - pa.y), key);
  }

  // copper vs label, per signal net with >= 2 drawn pins
  const gLabelled = new Set((golden.netLabels || []).map(l => l.netId));
  const pLabelled = new Set(proj.netLabels.filter(l => !l.port).map(l => l.netId));
  for (const [netId, ts] of netParts) {
    if (supply.has(netId)) continue;
    const drawn = ts.filter(t => G.has(t.part) && P.has(t.part));
    if (drawn.length < 2) continue;
    count('copper', gLabelled.has(netId) === pLabelled.has(netId), netId);
  }

  // supply nets as ports
  const gPorts = new Set((golden.powerPorts || []).map(p => p.netId));
  const pPorts = new Set(proj.netLabels.filter(l => l.port).map(l => l.netId));
  for (const netId of supply) {
    if (!(netParts.get(netId) || []).some(t => G.has(t.part) && P.has(t.part))) continue;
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

async function main() {
  const args = process.argv.slice(2);
  const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
  const examples = examplesDir(opt('--dir'));
  const files = goldenFiles(args.filter((a, i) => args[i - 1] !== '--dir'));
  const rows = [];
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
