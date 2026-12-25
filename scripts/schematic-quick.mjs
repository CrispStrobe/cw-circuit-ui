#!/usr/bin/env node
// Quick readability check: scores a subset of the corpus in parallel and
// compares it with a base run, in minutes instead of a gate's hours. For
// the loop of one stage; the full gate (scripts/schematic-gate.sh) stays
// the judge of a PR head.
//
//   node scripts/schematic-quick.mjs --base <rows.jsonl> [--jobs 2]
//        [--set sentinels|all] [--files a.json,b.json] [--shard i/n]
//        [--max-symbols N] [--out rows.jsonl]
//
// --base       rows from a gate or a full scripts/schematic-readability.mjs
//              --out run (the reference; required unless --files is given)
// --set        sentinels (default): every sheet with defects in the base,
//              the sheets listed in REGRESSED below, and every 20th clean
//              sheet as a canary; all: the whole corpus (with --shard)
// --shard i/n  only the i-th of n slices of the chosen set (1-based), for
//              splitting a full run over several workers
// --max-symbols skip sheets bigger than this in the base (the machines)
// Exit status 1 when a sheet got worse than its base row.
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { fork } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SELF = fileURLToPath(import.meta.url);
// sheets a past change made worse: canaries for the next one
const REGRESSED = [
  'lab-phase-shift/circuit.json', 'ttl-clock-module/circuit.json', 'ttl-clock-module/circuit-flat.json',
  'lab-diff-pair/circuit.json', 'lab-metal-detector/circuit.json', '70-calculator/circuit.json',
  'board-prechin-a2-learning-board/circuit.json', 'pc97-logic-calculator/circuit.json',
  'pc110-the-machine/circuit.json', 'disp-bargraph/circuit.json',
];
const CANARY_STRIDE = 20;

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };

if (args.includes('--worker')) {
  // child: score the files it is sent, one row message per sheet
  const { scoreCorpus } = await import(path.join(ROOT, 'scripts', 'schematic-readability.mjs'));
  await import(path.join(ROOT, 'test', '_setup.js'));
  process.on('message', async ({ dir, files }) => {
    const { failed } = await scoreCorpus(dir, files, row => process.send({ row }));
    process.send({ done: true, failed });
  });
} else {
  const dir = opt('--dir', process.env.EXAMPLES_DIR);
  if (!dir) throw new Error('--dir <examples> or EXAMPLES_DIR is required');
  const basePath = opt('--base', null);
  const base = new Map(basePath ? readFileSync(basePath, 'utf8').split('\n').filter(Boolean)
    .map(l => JSON.parse(l)).map(r => [r.file, r]) : []);
  const maxSym = Number(opt('--max-symbols', Infinity));
  const all = () => {
    const out = [];
    const walk = (d) => { for (const n of readdirSync(d)) { const p = path.join(d, n);
      if (statSync(p).isDirectory()) walk(p); else if (/^circuit(?:[.-][^/]*)?\.json$/i.test(n)) out.push(path.relative(dir, p)); } };
    walk(dir);
    return out.sort();
  };
  let files;
  if (opt('--files', null)) files = opt('--files').split(',');
  else if (opt('--set', 'sentinels') === 'all') files = all();
  else {
    if (!base.size) throw new Error('--set sentinels needs --base');
    const rows = [...base.values()].sort((a, b) => a.file.localeCompare(b.file));
    const clean = rows.filter(r => !r.defects);
    files = [...new Set([...rows.filter(r => r.defects).map(r => r.file), ...REGRESSED.filter(f => base.has(f)),
      ...clean.filter((_, i) => i % CANARY_STRIDE === 0).map(r => r.file)])];
  }
  files = files.filter(f => !(base.get(f)?.symbols > maxSym));
  const shard = opt('--shard', null);
  if (shard) { const [i, n] = shard.split('/').map(Number); files = files.filter((_, k) => k % n === i - 1); }
  // slow sheets first, so one machine does not finish last on its own
  files.sort((a, b) => (base.get(b)?.symbols ?? 0) - (base.get(a)?.symbols ?? 0));

  const jobs = Math.max(1, Math.min(Number(opt('--jobs', 2)), files.length, os.cpus().length));
  const rows = [], failed = [];
  const t0 = Date.now();
  await new Promise((resolve) => {
    let next = 0, live = 0;
    const spawn = () => {
      if (next >= files.length) { if (!live) resolve(); return; }
      const child = fork(SELF, ['--worker'], { execArgv: ['--max-old-space-size=3072'] });
      live++;
      const take = () => {
        if (next >= files.length) { child.kill(); live--; if (!live) resolve(); return; }
        child.send({ dir, files: [files[next++]] });
      };
      child.on('message', (m) => {
        if (m.row) { rows.push(m.row); process.stderr.write(`\r${rows.length}/${files.length}`); }
        if (m.done) { failed.push(...m.failed); take(); }
      });
      take();
    };
    for (let j = 0; j < jobs; j++) spawn();
  });
  process.stderr.write('\n');
  const out = opt('--out', null);
  if (out) writeFileSync(out, rows.map(r => JSON.stringify(r)).join('\n') + '\n');

  const sum = (rs, k) => rs.reduce((a, r) => a + (r?.[k] ?? 0), 0);
  const KEYS = ['defects', 'islands', 'brokenPairs', 'crossings', 'leaderEndNear', 'textOnCopper', 'textOnText', 'textOnBody'];
  console.log(`scored ${rows.length} sheets in ${Math.round((Date.now() - t0) / 1000)} s (${jobs} jobs), failed ${failed.length}`);
  for (const f of failed) console.log(`  FAILED ${f.file}: ${f.error}`);
  if (base.size) {
    const pairs = rows.map(r => [base.get(r.file), r]).filter(([b]) => b);
    console.log(KEYS.map(k => `${k} ${sum(pairs.map(p => p[0]), k)}->${sum(pairs.map(p => p[1]), k)}`).join(', '));
    const worse = pairs.filter(([b, r]) => r.defects > b.defects), better = pairs.filter(([b, r]) => r.defects < b.defects);
    console.log(`worse ${worse.length} better ${better.length}`);
    for (const [b, r] of worse) console.log(`  WORSE  ${r.file} ${b.defects}->${r.defects} ` +
      KEYS.slice(1).filter(k => r[k] !== b[k]).map(k => `${k} ${b[k]}->${r[k]}`).join(' '));
    for (const [b, r] of better) console.log(`  better ${r.file} ${b.defects}->${r.defects}`);
    const slow = [...rows].sort((a, b) => b.ms - a.ms).slice(0, 3);
    console.log('slowest: ' + slow.map(r => `${r.file} ${(r.ms / 1000).toFixed(1)} s`).join(', '));
    process.exitCode = worse.length || failed.length ? 1 : 0;
  } else {
    console.log(`defects ${sum(rows, 'defects')}`);
  }
}
