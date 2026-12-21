#!/usr/bin/env node
/**
 * Summarise baseline JSONL rows into markdown: per-circuit table, totals, and
 * the list of circuits where another engine beats ours by >= 3 defects.
 *
 * Usage: node scripts/baselines/summarize.mjs <row.jsonl ...> [--out FILE.md]
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFECT_KEYS } from '../schematic-readability.mjs';

const STRUCTURAL = ['islands', 'brokenPairs', 'crossings'];
const ENGINES = ['ours', 'schematizer', 'tscircuit'];

export function summarize(jsonlFiles, title = 'Schematic baselines — sample') {
  const byFile = new Map();
  for (const f of jsonlFiles) {
    for (const line of readFileSync(f, 'utf8').split(/\r?\n/)) {
      if (!line.trim()) continue;
      const r = JSON.parse(line);
      if (!byFile.has(r.file)) byFile.set(r.file, {});
      byFile.get(r.file)[r.engine] = r;
    }
  }
  const files = [...byFile.keys()].sort();
  const out = [];
  const P = (...xs) => out.push(...xs);
  const fmtD = (r) => r ? (r.error ? 'ERR' : `${r.defects} (${r.structural}/${r.convention})`) : '—';
  const fmtMs = (r) => r ? (r.error ? '—' : `${Math.round(r.engine === 'ours' ? (r.loadMs ?? r.ms) : r.ms)}`) : '—';
  const fmtO3 = (r) => r && Number.isFinite(r.matchScore) ? `${(r.matchScore * 100).toFixed(0)}%` : '—';

  P(`# ${title}`, '');
  P('Defect column is `total (structural/convention)`; structural = islands + brokenPairs + crossings. O3 is the golden structural match score (mean of agreeing h/v/copper/ports/orient). Time is wall-clock ms of the engine phase.', '');
  P('| circuit | stratum | ours defects | ours ms | schematizer defects | schematizer ms | tscircuit defects | tscircuit ms | O3 ours | O3 schem | O3 tsc |');
  P('|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
  const goldStratum = new Map();
  try {
    const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../docs/schematic-goldens');
    for (const f of (awaitReadDir(dir))) {
      if (!f.endsWith('.golden.json')) continue;
      const g = JSON.parse(readFileSync(path.join(dir, f), 'utf8'));
      goldStratum.set(g.source.path, g.stratum);
    }
  } catch { /* optional */ }
  for (const file of files) {
    const e = byFile.get(file);
    P(`| \`${file}\` | ${goldStratum.get(file) ?? ''} | ${fmtD(e.ours)} | ${fmtMs(e.ours)} | ${fmtD(e.schematizer)} | ${fmtMs(e.schematizer)} | ${fmtD(e.tscircuit)} | ${fmtMs(e.tscircuit)} | ${fmtO3(e.ours)} | ${fmtO3(e.schematizer)} | ${fmtO3(e.tscircuit)} |`);
  }
  P('');

  // Totals
  P('## Totals', '');
  P('| engine | rows | errors | defect-free | defects | structural | convention | ms total | ' + DEFECT_KEYS.join(' | ') + ' |');
  P('|---|---:|---:|---:|---:|---:|---:|---:|' + DEFECT_KEYS.map(() => '---:').join('|') + '|');
  for (const eng of ENGINES) {
    const rows = files.map(f => byFile.get(f)[eng]).filter(Boolean);
    const ok = rows.filter(r => !r.error);
    const errs = rows.length - ok.length;
    const sum = (k) => ok.reduce((a, r) => a + (r[k] || 0), 0);
    P(`| ${eng} | ${rows.length} | ${errs} | ${ok.filter(r => r.defects === 0).length} | ${sum('defects')} | ${sum('structural')} | ${sum('convention')} | ${Math.round(ok.reduce((a, r) => a + (r.engine === 'ours' ? (r.loadMs ?? r.ms) : (r.ms || 0)), 0))} | ${DEFECT_KEYS.map(sum).join(' | ')} |`);
  }
  P('');

  // Errors
  const errors = [];
  for (const file of files) for (const eng of ENGINES) {
    const r = byFile.get(file)[eng];
    if (r?.error) errors.push({ file, eng, error: r.error, ms: r.ms });
  }
  P('## Engine failures (rows with `error`, never skipped)', '');
  if (!errors.length) P('None.', '');
  else {
    P('| circuit | engine | ms | error (first line) |');
    P('|---|---|---:|---|');
    for (const e of errors) {
      const msg = String(e.error).split('\n')[0].replace(/\|/g, '\\|').slice(0, 220);
      P(`| \`${e.file}\` | ${e.eng} | ${Math.round(e.ms || 0)} | ${msg} |`);
    }
    P('');
  }

  // Beats by >= 3 total defects
  P('## Circuits where another engine beats ours by 3 or more defects', '');
  P('Sorted by total-defect gap (ours − baseline). `S gap` / `C gap` split the gap into structural (islands, brokenPairs, crossings) and convention classes.', '');
  const beats = [];
  for (const file of files) {
    const e = byFile.get(file);
    const ours = e.ours;
    if (!ours || ours.error) continue;
    for (const eng of ['schematizer', 'tscircuit']) {
      const r = e[eng];
      if (!r || r.error) continue;
      const gap = ours.defects - r.defects;
      if (gap >= 3) {
        beats.push({
          file, eng, gap,
          ours: ours.defects, base: r.defects,
          sGap: ours.structural - r.structural,
          cGap: ours.convention - r.convention,
          oursS: ours.structural, oursC: ours.convention,
          baseS: r.structural, baseC: r.convention,
        });
      }
    }
  }
  beats.sort((a, b) => b.gap - a.gap || a.file.localeCompare(b.file) || a.eng.localeCompare(b.eng));
  if (!beats.length) P('None.', '');
  else {
    P('| circuit | engine | gap | ours total (S/C) | engine total (S/C) | S gap | C gap |');
    P('|---|---|---:|---:|---:|---:|---:|');
    for (const b of beats) {
      P(`| \`${b.file}\` | ${b.eng} | ${b.gap} | ${b.ours} (${b.oursS}/${b.oursC}) | ${b.base} (${b.baseS}/${b.baseC}) | ${b.sGap} | ${b.cGap} |`);
    }
    P('');
    const structural = beats.filter(b => b.sGap >= 3);
    P(`### Structural wins (baseline at least 3 fewer islands + brokenPairs + crossings) — ${structural.length}`, '');
    if (!structural.length) P('None.', '');
    else {
      P('| circuit | engine | ours S | engine S | S gap | total gap |');
      P('|---|---|---:|---:|---:|---:|');
      for (const b of structural.sort((a, b) => b.sGap - a.sGap || a.file.localeCompare(b.file))) {
        P(`| \`${b.file}\` | ${b.eng} | ${b.oursS} | ${b.baseS} | ${b.sGap} | ${b.gap} |`);
      }
      P('');
    }
  }
  return out.join('\n');
}

function awaitReadDir(dir) {
  // tiny sync readdir wrapper so the function above stays synchronous
  return readDirSync(dir);
}
import { readdirSync as readDirSync } from 'node:fs';

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const oi = args.indexOf('--out');
  const out = oi >= 0 ? args[oi + 1] : null;
  const ti = args.indexOf('--title');
  const title = ti >= 0 ? args[ti + 1] : 'Schematic baselines — sample';
  const files = args.filter((a, i) => !a.startsWith('--') && !['--out', '--title'].includes(args[i - 1]));
  const md = summarize(files, title);
  if (out) writeFileSync(out, md + '\n');
  else console.log(md);
}
