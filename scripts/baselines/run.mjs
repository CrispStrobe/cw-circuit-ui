#!/usr/bin/env node
/**
 * Run our projection + external schematic engines on a list of circuits,
 * convert each engine's drawing to our projection shape, score with the SAME
 * scoreSchematic, and write JSONL rows shaped like schematic-readability --out.
 *
 * Usage:
 *   node scripts/baselines/run.mjs --sample [--out FILE.jsonl] [--engines ours,schematizer,tscircuit]
 *   node scripts/baselines/run.mjs --manifest list.txt [--out FILE.jsonl]
 *   node scripts/baselines/run.mjs rel/circuit.json ... [--out FILE.jsonl]
 *
 * Options:
 *   --examples DIR   corpus root (default: $EXAMPLES_DIR or discovered sb3-creator/examples)
 *   --work DIR       scratch dir for native engine input/output (default /mnt/storage/schem-baselines/work)
 *   --timeout MS     per-engine timeout (default 120000; 0 = none)
 *   --nice N         prefix engine subprocesses with nice -n N (full corpus: 15)
 *   --engines LIST   default ours,schematizer,tscircuit
 *   --no-native      do not keep native output files (still writes JSONL)
 *
 * Rows: {file, engine, ms, symbols, nets, labels, islands, lonePower,
 *        brokenPairs, railLabels, autoNames, crossings, bends, textOnCopper,
 *        leaderEndNear, textOnText, textOnBody, truncated, gndHigh, vccLow,
 *        area, defects, structural, convention, ...}
 * An engine/circuit failure is still a row: {file, engine, error, ms}.
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync, appendFileSync, readdirSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { corpusRoots } from '../../test/corpus-root.mjs';
import { loadSource, cliArgs } from './common.mjs';
import { toSchematizer } from './to-schematizer.mjs';
import { toTscircuitSpec, toTsx } from './to-tscircuit.mjs';
import { fromKicadSch } from './from-kicad-sch.mjs';
import { fromCircuitJson } from './from-circuit-json.mjs';
import { scoreSchematic, DEFECT_KEYS } from '../schematic-readability.mjs';
import { compareGolden } from '../golden-compare.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(here, '..', '..');
const TOOLS = process.env.SCHEM_BASELINES_TOOLS || '/mnt/volume1/tools/schem-baselines';
const SCHEMATIZER = path.join(TOOLS, 'venv', 'bin', 'schematizer');
const STORAGE = process.env.SCHEM_BASELINES_OUT || '/mnt/storage/schem-baselines';
const GOLDEN_DIR = path.join(ROOT, 'docs', 'schematic-goldens');
const MACHINES = ['pc118-eight-bit-machine', 'pc117-microcoded-machine', 'pc110-the-machine'];
const STRUCTURAL = ['islands', 'brokenPairs', 'crossings'];

function findExamples(explicit) {
  if (explicit) {
    if (!existsSync(explicit)) throw new Error(`EXAMPLES_DIR=${explicit} does not exist`);
    return explicit;
  }
  if (process.env.EXAMPLES_DIR) {
    if (!existsSync(process.env.EXAMPLES_DIR)) throw new Error(`EXAMPLES_DIR=${process.env.EXAMPLES_DIR} does not exist`);
    return process.env.EXAMPLES_DIR;
  }
  // Prefer the lite-work overlay corpus the goldens were drawn against.
  let dir = path.resolve(ROOT);
  for (;;) {
    for (const rel of [
      'lego/brickwright-lite/overlay/scratch-gui/examples',
      'lite-work/overlay/scratch-gui/examples',
      'sb3-creator/examples',
    ]) {
      const cand = path.join(dir, rel);
      if (existsSync(cand)) return cand;
    }
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return null;
}

function readGoldens() {
  if (!existsSync(GOLDEN_DIR)) return [];
  return readdirSync(GOLDEN_DIR).filter(f => f.endsWith('.golden.json')).sort()
    .map(f => ({ file: path.join(GOLDEN_DIR, f), golden: JSON.parse(readFileSync(path.join(GOLDEN_DIR, f), 'utf8')), name: f.replace(/\.golden\.json$/, '') }));
}

function addMetrics(row, proj) {
  const m = scoreSchematic(proj);
  row.symbols = m.symbols; row.nets = m.nets; row.labels = m.labels;
  for (const k of [...DEFECT_KEYS, 'bends', 'area']) row[k] = m[k];
  row.defects = DEFECT_KEYS.reduce((a, k) => a + (m[k] || 0), 0);
  row.structural = STRUCTURAL.reduce((a, k) => a + (m[k] || 0), 0);
  row.convention = row.defects - row.structural;
  return row;
}

function addMatch(row, golden, examples, proj) {
  if (!golden) return;
  const r = compareGolden(golden, examples, proj);
  row.matchScore = r.score === null ? null : Math.round(r.score * 10000) / 10000;
  row.match = r.frac;
}

function runProc(cmd, args, opts) {
  const niceN = opts.nice || 0;
  let finalCmd = cmd, finalArgs = args;
  if (niceN > 0) { finalCmd = 'nice'; finalArgs = ['-n', String(niceN), cmd, ...args]; }
  const t0 = Date.now();
  const res = spawnSync(finalCmd, finalArgs, {
    cwd: opts.cwd, encoding: 'utf8', timeout: opts.timeout || undefined,
    maxBuffer: 64 * 1024 * 1024, env: { ...process.env, ...(opts.env || {}) },
  });
  const ms = Date.now() - t0;
  if (res.error) return { ok: false, ms, error: `spawn: ${res.error.message}`, stderr: res.stderr || '' };
  if (res.status !== 0) {
    const tail = ((res.stderr || '') + '\n' + (res.stdout || '')).trim().split('\n').slice(-4).join(' | ');
    return { ok: false, ms, error: `exit ${res.status}: ${tail.slice(0, 600)}`, stderr: res.stderr || '' };
  }
  return { ok: true, ms, stdout: res.stdout || '', stderr: res.stderr || '' };
}

function engineDir(work, slug, engine) {
  const d = path.join(work, slug, engine);
  mkdirSync(d, { recursive: true });
  return d;
}

function runSchematizer(src, file, work, slug, opts) {
  const dir = engineDir(work, slug, 'schematizer');
  const netFile = path.join(dir, 'netlist.json');
  writeFileSync(netFile, JSON.stringify(toSchematizer(src)));
  const outDir = path.join(dir, 'out');
  mkdirSync(outDir, { recursive: true });
  const r = runProc(SCHEMATIZER, [netFile, '-t', 'kicad9', '-f', 'kicad', '-o', outDir,
    '--top-name', 'circuit', '--seed', '1', '--no-progress'], { ...opts, cwd: dir });
  if (!r.ok) return { error: r.error, ms: r.ms };
  const sch = path.join(outDir, 'circuit.kicad_sch');
  if (!existsSync(sch)) return { error: `no output ${sch}`, ms: r.ms };
  const t1 = Date.now();
  try {
    const proj = fromKicadSch(readFileSync(sch, 'utf8'), src);
    const convertMs = Date.now() - t1;
    return { proj, engineMs: r.ms, convertMs, ms: r.ms + convertMs };
  } catch (e) {
    return { error: `convert: ${e.message}`, ms: r.ms + (Date.now() - t1) };
  }
}

function runTscircuit(src, file, work, slug, opts) {
  const dir = engineDir(work, slug, 'tscircuit');
  const spec = toTscircuitSpec(src);
  const specFile = path.join(dir, 'circuit.tscircuit-spec.json');
  writeFileSync(specFile, JSON.stringify(spec));
  writeFileSync(path.join(dir, 'circuit.tsx'), toTsx(spec));
  const outFile = path.join(dir, 'circuit.circuit-json.json');
  const worker = path.join(here, 'tscircuit-worker.mjs');
  const r = runProc(process.execPath, [worker, specFile, outFile], { ...opts, cwd: dir });
  if (!r.ok) return { error: r.error, ms: r.ms };
  if (!existsSync(outFile)) return { error: `no output ${outFile}`, ms: r.ms };
  const t1 = Date.now();
  try {
    const cj = JSON.parse(readFileSync(outFile, 'utf8'));
    const proj = fromCircuitJson(cj, src);
    const convertMs = Date.now() - t1;
    return { proj, engineMs: r.ms, convertMs, ms: r.ms + convertMs };
  } catch (e) {
    return { error: `convert: ${e.message}`, ms: r.ms + (Date.now() - t1) };
  }
}

async function main() {
  const { positional, opts } = cliArgs();
  const examples = findExamples(opts.examples);
  if (!examples) throw new Error('corpus root not found; pass --examples DIR or EXAMPLES_DIR');
  const goldens = readGoldens();
  const byRel = new Map();
  for (const g of goldens) byRel.set(g.golden.source.path, g);

  let files = [];
  if (opts.sample) {
    files = goldens.map(g => g.golden.source.path);
    for (const m of MACHINES) {
      const rel = `${m}/circuit.json`;
      if (existsSync(path.join(examples, rel))) files.push(rel);
      else console.error(`warning: sample machine ${rel} not found under ${examples}`);
    }
  } else if (opts.manifest) {
    files = readFileSync(opts.manifest, 'utf8').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  } else {
    files = positional;
  }
  files = [...new Set(files)];
  if (!files.length) throw new Error('no circuits given; use --sample, --manifest FILE, or positional circuit paths');

  const engines = String(opts.engines || 'ours,schematizer,tscircuit').split(',').map(s => s.trim()).filter(Boolean);
  const out = opts.out || path.join(STORAGE, 'jsonl', opts.sample ? 'sample.jsonl' : 'run.jsonl');
  const work = opts.work || path.join(STORAGE, 'work');
  mkdirSync(path.dirname(out), { recursive: true });
  mkdirSync(work, { recursive: true });
  const timeout = opts.timeout !== undefined ? Number(opts.timeout) : 120000;
  const nice = opts.nice !== undefined ? Number(opts.nice) : 0;
  writeFileSync(out, '');

  let rows = 0;
  for (let idx = 0; idx < files.length; idx++) {
    const f = files[idx];
    const abs = path.isAbsolute(f) ? f : path.join(examples, f);
    const rel = path.relative(examples, abs).replaceAll('\\', '/');
    const goldenEntry = byRel.get(rel) || byRel.get(f);
    const goldenFile = goldenEntry ? path.join(examples, goldenEntry.golden.source.path) : abs;
    const slug = `${String(idx + 1).padStart(4, '0')}_${rel.replace(/\.json$/i, '').replace(/[^A-Za-z0-9._-]+/g, '__')}`;
    let src = null, sourceError = null;
    const t0 = Date.now();
    try {
      src = loadSource(goldenFile);
    } catch (e) {
      sourceError = `source: ${e.message}`;
    }
    const loadMs = Date.now() - t0;

    if (sourceError) {
      for (const engine of engines) {
        const row = { file: rel, engine, error: sourceError, ms: loadMs };
        appendFileSync(out, JSON.stringify(row) + '\n'); rows++;
      }
      console.error(`[${idx + 1}/${files.length}] ${rel}: ${sourceError}`);
      continue;
    }

    for (const engine of engines) {
      let row = { file: rel, engine };
      if (engine === 'ours') {
        const st = Date.now();
        addMetrics(row, src.proj);
        row.scoreMs = Date.now() - st;
        row.ms = loadMs; // our layout phase (loadSource = parse + projectSchematic)
        row.loadMs = loadMs;
        if (goldenEntry) addMatch(row, goldenEntry.golden, examples, src.proj);
        appendFileSync(out, JSON.stringify(row) + '\n'); rows++;
        continue;
      }
      let r;
      if (engine === 'schematizer') r = runSchematizer(src, abs, work, slug, { timeout, nice });
      else if (engine === 'tscircuit') r = runTscircuit(src, abs, work, slug, { timeout, nice });
      else { row.error = `unknown engine ${engine}`; appendFileSync(out, JSON.stringify(row) + '\n'); rows++; continue; }
      if (r.error) {
        row = { file: rel, engine, error: r.error, ms: r.ms };
      } else {
        row.ms = r.ms;
        row.engineMs = r.engineMs;
        row.convertMs = r.convertMs;
        addMetrics(row, r.proj);
        if (goldenEntry) addMatch(row, goldenEntry.golden, examples, r.proj);
        if (!opts['no-native']) {
          // projection kept beside native outputs in work/<slug>/<engine>
          try {
            writeFileSync(path.join(work, slug, engine, 'projection.json'), JSON.stringify(r.proj));
          } catch { /* diagnostic only */ }
        }
      }
      appendFileSync(out, JSON.stringify(row) + '\n'); rows++;
      const status = row.error ? `ERROR ${row.error.split('\n')[0].slice(0, 80)}` : `defects ${row.defects} (S ${row.structural}/C ${row.convention}) ${row.ms}ms`;
      console.log(`[${idx + 1}/${files.length}] ${rel} ${engine}: ${status}`);
    }
    if (opts.cleanWork && existsSync(path.join(work, slug))) rmSync(path.join(work, slug), { recursive: true, force: true });
  }
  console.log(`wrote ${rows} rows to ${out}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
