#!/usr/bin/env node
/**
 * WHERE are a sheet's readability defects? Score it with the readability
 * scorer's detail records and print one line per defect, instead of writing a
 * throwaway probe for each question.
 *
 *   node scripts/schematic-probe.mjs [--layout '<json opts>'] [--only islands,crossings,...] [--json] <circuit.json ...>
 *
 * Paths are relative to $EXAMPLES_DIR (or absolute). A sheet prints one score
 * line (the non-zero defect classes), then one block per class with one line
 * per counted defect: island pins, broken-pair pin sides/positions, crossing
 * nets and pins, text boxes and what they hit. `--layout` probes another
 * layout candidate's option set; `--only` restricts the blocks; `--json`
 * prints the per-sheet records as JSON.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import '../test/_setup.js';
import { Circuit, resetIds } from '../src/model/circuit.js';
import { projectSchematic } from '../src/model/schematic-projection.js';
import { scoreSchematic, DEFECT_KEYS } from '../src/model/schematic-score.js';
import { examplesDir } from './golden-check.mjs';

const args = process.argv.slice(2);
let layout = null;
let only = null;
let asJson = false;
const files = [];
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--layout') layout = JSON.parse(args[++i]);
  else if (a === '--only') only = new Set(String(args[++i]).split(',').map(s => s.trim()).filter(Boolean));
  else if (a === '--json') asJson = true;
  else if (a.startsWith('--')) { console.error(`unknown option ${a}`); process.exit(2); }
  else files.push(a);
}
if (!files.length) {
  console.error('usage: node scripts/schematic-probe.mjs [--layout <json>] [--only a,b] [--json] <circuit.json ...>');
  process.exit(2);
}

const dir = examplesDir();
const resolve = (f) => path.isAbsolute(f) ? f : path.join(dir, f);
const label = (f) => {
  const full = resolve(f);
  const rel = path.relative(dir, full);
  return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel : f;
};
const fmtPt = (p) => `${Math.round(p.x * 10) / 10},${Math.round(p.y * 10) / 10}`;
const fmtBox = (b) => `${fmtPt({ x: b.x1, y: b.y1 })}..${fmtPt({ x: b.x2, y: b.y2 })}`;
const fmtHit = (h) => {
  if (!h) return '';
  const who = h.net != null ? `net ${h.net}` : `symbol ${h.symbol}`;
  return `${who} ${fmtPt(h.a)}..${fmtPt(h.b)}`;
};
function fmtRecord(cls, r) {
  if (cls === 'islands' || cls === 'lonePower') {
    const pins = r.pins.map(p => `${p.name}=${p.net}(${p.netSize})`).join(' ');
    return `${r.symbol} (${r.kind}) pins ${pins}`;
  }
  if (cls === 'brokenPairs') {
    const e = (q) => `${q.symbol}.${q.pin} ${q.side} (${fmtPt(q)})`;
    return `${r.net}: ${e(r.a)} <-> ${e(r.b)}`;
  }
  if (cls === 'crossings') {
    const side = (q) => `${q.net} [${q.pins.join(', ')}]`;
    return `(${fmtPt(r)}) h ${side(r.h)} x v ${side(r.v)}`;
  }
  if (cls === 'railLabels') {
    return `"${r.text}" net ${r.net} box ${fmtBox(r.box)}`;
  }
  return `${r.kind} "${r.text}" owner ${r.owner ?? '-'} net ${r.net ?? '-'} box ${fmtBox(r.box)} hit ${fmtHit(r.hit)}`;
}

const results = [];
for (const f of files) {
  const full = resolve(f);
  resetIds();
  const c = Circuit.fromJSON(JSON.parse(readFileSync(full, 'utf8')));
  const proj = projectSchematic(c.parts, c.resolvedNets, layout ? { layout } : {});
  const m = scoreSchematic(proj, { details: true });
  const defects = DEFECT_KEYS.reduce((a, k) => a + m[k], 0);
  const name = label(f);
  results.push({ file: name, defects, score: Object.fromEntries(DEFECT_KEYS.map(k => [k, m[k]])), details: m.details });
  if (asJson) continue;
  const scoreParts = DEFECT_KEYS.filter(k => m[k]).map(k => `${k}=${m[k]}`);
  console.log(`${name}  defects ${defects}${scoreParts.length ? '  ' + scoreParts.join(' ') : ''}`);
  for (const [cls, recs] of Object.entries(m.details)) {
    if (only && !only.has(cls)) continue;
    if (!recs.length) continue;
    console.log(`  ${cls} (${recs.length})`);
    for (const r of recs) console.log(`    ${fmtRecord(cls, r)}`);
  }
}
if (asJson) console.log(JSON.stringify(results, null, 2));
