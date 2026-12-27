#!/usr/bin/env node
/**
 * Where does the projection disagree with a panel of reference drawings?
 * golden-compare.mjs gives the fractions; this gives the TABLES behind them,
 * so a finding can be checked for spread before anything is built on it.
 *
 *   node scripts/golden-panel-stats.mjs --dir <examples> [--max-net 8] golden.json ...
 *
 * - vertical: for pairs of parts on one signal net (nets with more than
 *   --max-net drawn parts skipped: one 32-part bus once supplied two thirds of
 *   all pairs), the sign of (B.y - A.y) in the reference against ours; within
 *   12 px is level (0). A diagonal-heavy table is agreement, a flat one is
 *   none.
 * - orientation: per kind of two-lead part, upright (V) or flat (H) in the
 *   reference against ours, split by how many leads sit on a power port.
 * - sheets: how many sheets each orientation row comes from, and the largest
 *   share one sheet holds (one sheet supplying a row is not a convention).
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { loadCircuit } from './golden-check.mjs';

const args = process.argv.slice(2);
const opt = (k, d) => (args.indexOf(k) >= 0 ? args[args.indexOf(k) + 1] : d);
const dir = opt('--dir', process.env.EXAMPLES_DIR);
const maxNet = Number(opt('--max-net', 8));
const files = args.filter((a, i) => a.endsWith('.json') && args[i - 1] !== '--dir');
const sgn = d => (Math.abs(d) <= 12 ? 0 : Math.sign(d));
const vert = ps => Math.abs(ps[0].y - ps[1].y) > Math.abs(ps[0].x - ps[1].x);
const vTab = new Map(), oTab = new Map();
const bump = (m, k, sheet) => { const e = m.get(k) ?? { n: 0, sheets: new Map() }; e.n++; e.sheets.set(sheet, (e.sheets.get(sheet) ?? 0) + 1); m.set(k, e); };
for (const f of files) {
  const g = JSON.parse(readFileSync(f, 'utf8'));
  const sheet = path.basename(f);
  const { proj, netParts, kindOf, implicitGroundNet } = loadCircuit(path.join(dir, g.source.path), { app: true });
  const P = new Map(proj.symbols.map(s => [s.id, s])), G = new Map(g.symbols.map(s => [s.id, s]));
  const ports = new Set(proj.netLabels.filter(l => l.port).map(l => l.netId));
  const supply = new Set([...ports, ...(g.powerPorts || []).map(p => p.netId)]);
  if (implicitGroundNet) supply.add(implicitGroundNet);
  for (const [id, ts] of netParts) if (ts.some(t => ['vcc', 'gnd'].includes(kindOf.get(t.part)))) supply.add(id);
  for (const [id, ts] of netParts) {
    if (supply.has(id)) continue;
    const ids = [...new Set(ts.map(t => t.part))].filter(i => G.has(i) && P.has(i)).sort();
    if (ids.length > maxNet) continue;
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
      const a = ids[i], b = ids[j];
      bump(vTab, `ref ${sgn(G.get(b).y - G.get(a).y)} ours ${sgn(P.get(b).y - P.get(a).y)}`, sheet);
    }
  }
  for (const gs of g.symbols) {
    const p = P.get(gs.id);
    if (!p || (gs.pins || []).length !== 2 || (p.pins || []).length !== 2) continue;
    const ends = p.pins.filter(q => ports.has(q.netId)).length;
    bump(oTab, `${kindOf.get(gs.id)} ref ${vert(gs.pins) ? 'V' : 'H'} ours ${vert(p.pins) ? 'V' : 'H'} supplyEnds=${ends}`, sheet);
  }
}
const show = (title, m) => {
  console.log(title);
  for (const [k, e] of [...m.entries()].sort((a, b) => b[1].n - a[1].n)) {
    const top = Math.max(...e.sheets.values());
    console.log(`  ${k.padEnd(48)} ${String(e.n).padStart(5)}  sheets ${String(e.sheets.size).padStart(3)}  max/sheet ${top}`);
  }
};
show(`vertical sign, pairs on signal nets of <= ${maxNet} parts`, vTab);
show('orientation of two-lead parts', oTab);
