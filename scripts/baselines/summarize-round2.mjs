#!/usr/bin/env node
/**
 * Aggregate round-2 sample JSONL + schematizer stage log into JSON and
 * markdown tables for docs/SCHEMATIC-BASELINES.md.
 *
 * Usage: node scripts/baselines/summarize-round2.mjs [--jsonl FILE] [--stages FILE] [--out-dir DIR]
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cliArgs } from './common.mjs';
import { DEFECT_KEYS } from '../schematic-readability.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const STORAGE = process.env.SCHEM_BASELINES_OUT || '/mnt/storage/schem-baselines';
const ORDER = [
  ['ours', 'projection'],
  ['schematizer-fair', 'fair-retry'],
  ['tscircuit-fair', 'default'], ['tscircuit-fair', 'match-adapt'], ['tscircuit-fair', 'grid'],
  ['tscircuit-fair', 'flex'], ['tscircuit-fair', 'relative'],
  ['tscircuit-trace-solver', 'our-placement'],
  ['netlistdraw', 'auto'], ['netlistdraw', 'elk'],
  ['circuitgen', 'plain'], ['circuitgen', 'optimize'],
  ['netlistsvg', 'analog'],
  ['wirewright', 'hola'],
  ['asg', 'xschem'],
];
const METRICS = ['h', 'v', 'copper', 'ports', 'orient'];
const keyOf = r => `${r.engine}\u0000${r.mode || ''}`;
const mean = (xs) => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const r2 = (v) => v == null ? null : Math.round(v * 100) / 100;
const r4 = (v) => v == null ? null : Math.round(v * 10000) / 10000;
const pct = (v) => v == null ? '—' : `${Math.round(v * 100)}%`;

const { opts } = cliArgs();
const jsonl = opts.jsonl || path.join(STORAGE, 'jsonl', 'round2-sample.jsonl');
const stagesFile = opts.stages || path.join(path.dirname(jsonl), 'round2-schematizer-stages.jsonl');
const outDir = opts['out-dir'] || path.dirname(jsonl);
mkdirSync(outDir, { recursive: true });
const rows = readFileSync(jsonl, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse);
const stageRows = existsSync(stagesFile) ? readFileSync(stagesFile, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) : [];
const files = [...new Set(rows.map(r => r.file))];
const goldenFiles = new Set(rows.filter(r => r.matchScore != null).map(r => r.file));

const groups = new Map();
for (const r of rows) {
  const k = keyOf(r);
  if (!groups.has(k)) groups.set(k, { engine: r.engine, mode: r.mode || '', rows: [] });
  groups.get(k).rows.push(r);
}
// Ensure ordered groups present first
const orderedKeys = [];
for (const [e, m] of ORDER) {
  for (const [k, g] of groups) if (g.engine === e && g.mode === m) orderedKeys.push(k);
}
for (const k of groups.keys()) if (!orderedKeys.includes(k)) orderedKeys.push(k);

const summaryGroups = [];
for (const k of orderedKeys) {
  const g = groups.get(k);
  const scored = g.rows.filter(r => !r.error);
  const errs = g.rows.filter(r => r.error);
  const o3rows = scored.filter(r => typeof r.matchScore === 'number');
  const guardRows = g.rows.filter(r => r.guard && typeof r.guard === 'object');
  const guardPass = guardRows.filter(r => r.guard.ok);
  const convertErrs = g.rows.filter(r => r.convertError);
  const defects = scored.map(r => r.defects || 0);
  const struct = scored.map(r => r.structural || 0);
  const conv = scored.map(r => r.convention || 0);
  const ms = scored.map(r => r.ms || 0);
  const classes = {};
  for (const c of ['defects', ...DEFECT_KEYS, 'bends', 'area']) {
    const vals = scored.map(r => Number((c === 'defects' ? r.defects : r[c]) || 0));
    classes[c] = { sum: vals.reduce((a, b) => a + b, 0), mean: r2(mean(vals)), median: r2(median(vals)) };
  }
  const matchFrac = {};
  for (const m of METRICS) {
    const vals = o3rows.map(r => r.match?.[m]).filter(v => typeof v === 'number');
    matchFrac[m] = { n: vals.length, mean: r4(mean(vals)) };
  }
  const retryStages = {};
  for (const r of scored) if (r.retryStage !== undefined) {
    const key = `${r.retryStage}|${r.retryStageLabel || ''}`;
    retryStages[key] = (retryStages[key] || 0) + 1;
  }
  const group = {
    engine: g.engine, mode: g.mode,
    rows: g.rows.length, scored: scored.length, errors: errs.length,
    errorRate: r4(g.rows.length ? errs.length / g.rows.length : null),
    guard: {
      evaluated: guardRows.length, pass: guardPass.length, fail: convertErrs.length,
      passRate: guardRows.length ? r4(guardPass.length / guardRows.length) : null,
    },
    cleanRate: scored.length ? r4(scored.filter(r => (r.defects || 0) === 0).length / scored.length) : null,
    defectFree: scored.filter(r => (r.defects || 0) === 0).length,
    defects: { mean: r2(mean(defects)), median: r2(median(defects)), max: defects.length ? Math.max(...defects) : null },
    structural: { mean: r2(mean(struct)), median: r2(median(struct)), sum: struct.reduce((a, b) => a + b, 0) },
    convention: { mean: r2(mean(conv)), median: r2(median(conv)), sum: conv.reduce((a, b) => a + b, 0) },
    ms: { mean: r2(mean(ms)), median: r2(median(ms)), sum: ms.reduce((a, b) => a + b, 0) },
    goldenScored: new Set(o3rows.map(r => r.file)).size,
    o3: { n: o3rows.length, mean: r4(mean(o3rows.map(r => r.matchScore))), median: r4(median(o3rows.map(r => r.matchScore))), frac: matchFrac },
    classes,
    retrySuccessByStage: retryStages,
    errorsByMessage: [...new Set(errs.map(r => String(r.error).slice(0, 260)))].map(msg => ({
      message: msg, count: errs.filter(r => String(r.error).slice(0, 260) === msg).length,
      files: errs.filter(r => String(r.error).slice(0, 260) === msg).map(r => r.file).slice(0, 6),
    })),
  };
  if (g.engine === 'schematizer-fair' && stageRows.length) {
    const byStage = {};
    for (const a of stageRows) {
      const key = `${a.stage}|${a.stageLabel || ''}`;
      if (!byStage[key]) byStage[key] = { stage: a.stage, label: a.stageLabel || '', attempts: 0, ok: 0, errors: 0, ms: 0 };
      byStage[key].attempts++; if (a.ok) byStage[key].ok++; else byStage[key].errors++;
      byStage[key].ms += a.ms || 0;
    }
    group.schematizerStages = Object.values(byStage).sort((a, b) => a.stage - b.stage);
  }
  summaryGroups.push(group);
}
// Common panel across fully-drawing comparison groups (exclude error-heavy / non-runnable groups).
const compareGroups = summaryGroups.filter(g => !['asg', 'wirewright'].includes(g.engine));
const fileSets = compareGroups.map(g => new Set(groups.get(keyOf(g)).rows.filter(r => !r.error && typeof r.matchScore === 'number').map(r => r.file)));
let commonPanel = [...(fileSets[0] || [])];
for (const s of fileSets.slice(1)) commonPanel = commonPanel.filter(f => s.has(f));
const out = {
  jsonl, circuitCount: files.length, rowCount: rows.length,
  goldenCircuitCount: goldenFiles.size,
  comparisonGroups: compareGroups.map(g => `${g.engine}:${g.mode}`),
  commonPanelFiles: commonPanel.sort(),
  groups: summaryGroups,
};
for (const g of out.groups) {
  if (!commonPanel.length) { g.o3CommonPanel = null; continue; }
  const k = keyOf({ engine: g.engine, mode: g.mode });
  const rowsG = groups.get(k).rows.filter(r => commonPanel.includes(r.file) && !r.error && typeof r.matchScore === 'number');
  g.o3CommonPanel = { n: rowsG.length, mean: r4(mean(rowsG.map(r => r.matchScore))) };
}
writeFileSync(path.join(outDir, 'round2-sample-summary.json'), JSON.stringify(out, null, 1));

// ── markdown: aggregate table ───────────────────────────────────────────
const md = [];
md.push(`### Round 2 aggregate sample table (all ${files.length} circuits)`);
md.push('');
md.push('Defects are `mean (struct/conv)` per scored circuit; `—` means the engine produced no scored row. O3 is the mean `compareGolden` score on the golden circuits the engine actually drew (`n` of 50); components are mean agreeing fraction.');
md.push('');
md.push('| engine | mode | scored/err | guard pass | clean % | mean defects (S/C) | median defects | O3 n | O3 mean | h | v | copper | ports | orient | median ms |');
md.push('|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
for (const g of out.groups) {
  const d = g.scored ? `${g.defects.mean} (${g.structural.mean}/${g.convention.mean})` : '—';
  const med = g.scored ? g.defects.median : '—';
  const o3 = g.o3.n ? pct(g.o3.mean) : '—';
  const f = m => g.o3.n ? pct(g.o3.frac[m].mean) : '—';
  const gp = g.guard.evaluated ? `${pct(g.guard.passRate)} (${g.guard.pass}/${g.guard.evaluated})` : 'n/a';
  const clean = g.scored ? pct(g.cleanRate) : 'n/a';
  md.push(`| ${g.engine} | ${g.mode} | ${g.scored}/${g.errors} | ${gp} | ${clean} | ${d} | ${med} | ${g.o3.n} | ${o3} | ${f('h')} | ${f('v')} | ${f('copper')} | ${f('ports')} | ${f('orient')} | ${g.ms.median == null ? '—' : Math.round(g.ms.median)} |`);
}
md.push('');
if (commonPanel.length) {
  md.push(`Common both-drew panel (goldens where all ${compareGroups.length} comparison engine/modes scored): **${commonPanel.length} circuits**. O3 means on that exact panel:`);
  md.push('');
  md.push('| engine | mode | O3 on common panel |');
  md.push('|---|---|---:|');
  for (const g of out.groups) if (g.o3CommonPanel?.n) md.push(`| ${g.engine} | ${g.mode} | ${pct(g.o3CommonPanel.mean)} (n=${g.o3CommonPanel.n}) |`);
  md.push('');
}
md.push('### Round 2 defect classes (means per scored circuit; sums in parentheses)');
md.push('');
md.push('| engine | mode | defects | islands | lonePower | brokenPairs | railLabels | autoNames | crossings | bends | textOnCopper | leaderEndNear | textOnText | textOnBody | truncated | gndHigh | vccLow | area |');
md.push('|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
for (const g of out.groups) {
  if (!g.scored) { md.push(`| ${g.engine} | ${g.mode} | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |`); continue; }
  const c = (k) => g.classes[k] ? `${g.classes[k].mean} (${g.classes[k].sum})` : '—';
  md.push(`| ${g.engine} | ${g.mode} | ${c('defects')} | ${c('islands')} | ${c('lonePower')} | ${c('brokenPairs')} | ${c('railLabels')} | ${c('autoNames')} | ${c('crossings')} | ${c('bends')} | ${c('textOnCopper')} | ${c('leaderEndNear')} | ${c('textOnText')} | ${c('textOnBody')} | ${c('truncated')} | ${c('gndHigh')} | ${c('vccLow')} | ${c('area')} |`);
}
md.push('');
md.push('### Round 2 errors per engine/mode');
md.push('');
md.push('| engine | mode | errors | distinct messages | example |');
md.push('|---|---|---:|---:|---|');
for (const g of out.groups) {
  if (!g.errors) { md.push(`| ${g.engine} | ${g.mode} | 0 | 0 | — |`); continue; }
  const first = g.errorsByMessage[0];
  md.push(`| ${g.engine} | ${g.mode} | ${g.errors} | ${g.errorsByMessage.length} | ${first.message.replaceAll('|', '\\|').slice(0, 180)} |`);
}
md.push('');
for (const g of out.groups) {
  if (!g.errors) continue;
  md.push(`**${g.engine}:${g.mode} errors (${g.errors})**`);
  md.push('');
  for (const e of g.errorsByMessage) md.push(`- ${e.count}× \`${e.message.replaceAll('`', "'")}\` — e.g. ${e.files.map(f => '`' + f + '`').join(', ')}`);
  md.push('');
}
if (stageRows.length) {
  md.push('### Schematizer fair retry ladder — attempts and errors per stage');
  md.push('');
  md.push('| stage | label | attempts | routed ok | errors | first-success rows |');
  md.push('|---|---|---:|---:|---:|---:|');
  const sg = out.groups.find(g => g.engine === 'schematizer-fair');
  for (const s of sg.schematizerStages || []) {
    const key = `${s.stage}|${s.label}`;
    md.push(`| ${s.stage} | ${s.label} | ${s.attempts} | ${s.ok} | ${s.errors} | ${sg.retrySuccessByStage[key] || 0} |`);
  }
  md.push('');
  const stillErr = sg.errors;
  md.push(`Circuits still erroring after all stages: **${stillErr}** of ${sg.rows}.`);
  md.push('');
}
writeFileSync(path.join(outDir, 'round2-summary.md'), md.join('\n') + '\n');

// ── markdown: per-circuit tables (defects / O3 / ms) ────────────────────
const byFile = new Map();
for (const r of rows) {
  if (!byFile.has(r.file)) byFile.set(r.file, new Map());
  byFile.get(r.file).set(keyOf(r), r);
}
const colLabel = g => `${g.engine}:${g.mode}`;
const headers = summaryGroups.map(colLabel);
const pcs = [];
pcs.push('### Round 2 per-circuit sample tables');
pcs.push('');
pcs.push('Cells are `defects (S/C)`, `O3`, or `ERR`; `—` = no row. Columns are engine:mode.');
pcs.push('');
const table = (title, cellFn) => {
  pcs.push(`#### ${title}`);
  pcs.push('');
  pcs.push('| circuit | ' + headers.join(' | ') + ' |');
  pcs.push('|---|' + headers.map(() => '---:').join('|') + '|');
  for (const file of files) {
    const m = byFile.get(file);
    const cells = summaryGroups.map(g => cellFn(m.get(keyOf({ engine: g.engine, mode: g.mode }))));
    pcs.push('| `' + file + '` | ' + cells.join(' | ') + ' |');
  }
  pcs.push('');
};
table('Defects per circuit (structural/convention)', r => {
  if (!r) return '—';
  if (r.error) return 'ERR';
  return `${r.defects} (${r.structural}/${r.convention})`;
});
table('O3 per circuit', r => {
  if (!r) return '—';
  if (r.error) return 'ERR';
  return typeof r.matchScore === 'number' ? pct(r.matchScore) : '—';
});
table('Wall-clock ms per circuit', r => {
  if (!r) return '—';
  if (r.error) return `ERR ${Math.round(r.ms || 0)}`;
  return String(Math.round(r.ms || 0));
});
writeFileSync(path.join(outDir, 'round2-per-circuit.md'), pcs.join('\n') + '\n');
console.log(`wrote ${path.join(outDir, 'round2-summary.md')} (${out.groups.length} groups, ${rows.length} rows, common panel ${commonPanel.length})`);
