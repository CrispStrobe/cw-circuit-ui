#!/usr/bin/env node
/**
 * Full-corpus batch runner for the schematic baselines.
 *
 * Runs engines ONE AT A TIME over a manifest of circuit paths (relative to
 * --examples), reusing one persistent worker per engine so the heavy Python /
 * Node import cost is paid once instead of per circuit.  Intended to be run
 * under `nice -n 15` (the worker subprocesses get nice too).
 *
 * Rows are appended to --out JSONL in the same shape as run.mjs.  Existing
 * (file, engine) rows are skipped, so an interrupted run resumes where it
 * stopped.  A circuit/engine failure is always a row with `error`.
 *
 * Usage:
 *   node scripts/baselines/batch-run.mjs --manifest manifest.txt --examples DIR \
 *     --out full.jsonl --engines ours,schematizer,tscircuit --nice 15
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync, appendFileSync, rmSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cliArgs, loadSource, sourceMeta, serializeMeta, srcFromSerializedMeta } from './common.mjs';
import { toSchematizer } from './to-schematizer.mjs';
import { toTscircuitSpec } from './to-tscircuit.mjs';
import { fromKicadSch } from './from-kicad-sch.mjs';
import { fromCircuitJson } from './from-circuit-json.mjs';
import { scoreSchematic, DEFECT_KEYS } from '../schematic-readability.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(here, '..', '..');
const TOOLS = process.env.SCHEM_BASELINES_TOOLS || '/mnt/volume1/tools/schem-baselines';
const PYTHON = path.join(TOOLS, 'venv', 'bin', 'python');
const STORAGE = process.env.SCHEM_BASELINES_OUT || '/mnt/storage/schem-baselines';
const STRUCTURAL = ['islands', 'brokenPairs', 'crossings'];

function findExamples(explicit) {
  if (explicit) return explicit;
  if (process.env.EXAMPLES_DIR) return process.env.EXAMPLES_DIR;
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

function slugOf(rel) {
  const base = rel.replace(/\.json$/i, '').replace(/[^A-Za-z0-9._-]+/g, '__').slice(0, 120);
  const h = createHash('sha1').update(rel).digest('hex').slice(0, 8);
  return `${base}_${h}`;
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

class BatchWorker {
  constructor(cmd, args, opts = {}) {
    this.cmd = cmd; this.args = args; this.opts = opts;
    this.proc = null; this.rl = null; this.pending = null; this.alive = false;
    this.stderr = '';
  }
  async start() {
    const readyTimeout = this.opts.readyTimeout || 240000;
    await new Promise((resolve, reject) => {
      let started = false;
      const timer = setTimeout(() => {
        try { this.proc?.kill('SIGKILL'); } catch {}
        reject(new Error(`worker start timeout (${readyTimeout}ms)`));
      }, readyTimeout);
      this.proc = spawn(this.cmd, this.args, {
        cwd: this.opts.cwd || process.cwd(),
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, ...(this.opts.env || {}) },
      });
      this.proc.stderr.on('data', d => { this.stderr = (this.stderr + d.toString()).slice(-8000); });
      this.rl = createInterface({ input: this.proc.stdout });
      this.rl.on('line', line => {
        let msg;
        try { msg = JSON.parse(line); } catch { return; }
        if (!started && msg.ready === true) {
          started = true; this.alive = true;
          clearTimeout(timer); resolve(); return;
        }
        if (!started && msg.ready === false) {
          clearTimeout(timer); reject(new Error(msg.error || 'worker failed to start')); return;
        }
        if (this.pending && msg.id === this.pending.id) {
          const p = this.pending; this.pending = null;
          clearTimeout(p.timer); p.resolve(msg);
        }
      });
      this.proc.on('exit', (code, signal) => {
        this.alive = false;
        const tail = this.stderr.trim().slice(-800);
        if (!started) { clearTimeout(timer); reject(new Error(`worker exited ${code}/${signal}: ${tail}`)); return; }
        if (this.pending) {
          const p = this.pending; this.pending = null;
          clearTimeout(p.timer);
          p.reject(new Error(`worker exited ${code}/${signal}: ${tail}`));
        }
      });
      this.proc.on('error', err => {
        this.alive = false;
        if (!started) { clearTimeout(timer); reject(err); return; }
        if (this.pending) {
          const p = this.pending; this.pending = null;
          clearTimeout(p.timer); p.reject(err);
        }
      });
    });
  }
  async run(job, timeoutMs) {
    if (!this.alive) await this.start();
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending && this.pending.id === job.id) {
          const p = this.pending; this.pending = null;
          const err = new Error(`timeout after ${timeoutMs} ms`);
          err.code = 'TIMEOUT';
          p.reject(err);
          this.kill();
        }
      }, timeoutMs || this.opts.timeout || 120000);
      this.pending = { id: job.id, resolve, reject, timer };
      this.proc.stdin.write(JSON.stringify(job) + '\n', err => {
        if (err) {
          if (this.pending && this.pending.id === job.id) {
            const p = this.pending; this.pending = null;
            clearTimeout(p.timer); p.reject(err);
          }
        }
      });
    });
  }
  kill() {
    this.alive = false;
    try { this.rl?.close(); } catch {}
    try { this.proc?.stdin?.end(); } catch {}
    try { this.proc?.kill('SIGKILL'); } catch {}
  }
}

async function main() {
  const { opts } = cliArgs();
  if (!opts.manifest) throw new Error('--manifest FILE is required');
  const examples = findExamples(opts.examples);
  if (!examples) throw new Error('examples root not found; pass --examples DIR');
  const files = readFileSync(opts.manifest, 'utf8').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  const engines = String(opts.engines || 'ours,schematizer,tscircuit').split(',').map(s => s.trim()).filter(Boolean);
  const out = opts.out || path.join(STORAGE, 'jsonl', 'full.jsonl');
  const work = opts.work || path.join(STORAGE, 'full-work');
  const metaDir = path.join(work, 'meta');
  mkdirSync(path.dirname(out), { recursive: true });
  mkdirSync(metaDir, { recursive: true });
  mkdirSync(work, { recursive: true });
  const timeout = opts.timeout !== undefined ? Number(opts.timeout) : 120000;
  const nice = opts.nice !== undefined ? Number(opts.nice) : 15;
  const restartEvery = Number(opts['restart-every'] || 150);
  const limit = opts.limit ? Number(opts.limit) : null;
  const runFiles = limit ? files.slice(0, limit) : files;
  if (opts.fresh && existsSync(out)) writeFileSync(out, '');
  if (!existsSync(out)) writeFileSync(out, '');

  // Resume support: skip rows already present for (file, engine), unless error and --retry-errors.
  const done = new Set();
  for (const line of readFileSync(out, 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const r = JSON.parse(line);
      if (r.error && opts['retry-errors']) continue;
      done.add(`${r.file}|${r.engine}`);
    } catch {}
  }
  const metaFile = (rel) => path.join(metaDir, slugOf(rel) + '.json');
  const getMeta = (rel) => {
    const mf = metaFile(rel);
    if (existsSync(mf)) return JSON.parse(readFileSync(mf, 'utf8'));
    return null;
  };
  const saveMeta = (rel, meta) => writeFileSync(metaFile(rel), JSON.stringify(serializeMeta(meta)));
  const makeSrc = (rel, abs) => {
    const cached = getMeta(rel);
    if (cached) return { src: srcFromSerializedMeta(cached), cached: true };
    const src = loadSource(abs);
    saveMeta(rel, sourceMeta(src));
    return { src, cached: false };
  };

  const summarizeCtx = { total: runFiles.length };
  for (const engine of engines) {
    const todo = runFiles.filter(rel => !done.has(`${rel}|${engine}`));
    console.log(`\n=== engine ${engine}: ${todo.length} / ${runFiles.length} circuits to run ===`);
    if (!todo.length) continue;
    let worker = null;
    let jobsOnWorker = 0;
    const startWorker = async () => {
      if (engine === 'schematizer') {
        const py = path.join(here, 'schematizer-batch-worker.py');
        worker = new BatchWorker('nice', ['-n', String(nice), PYTHON, py], { cwd: work, timeout });
      } else if (engine === 'tscircuit') {
        const js = path.join(here, 'tscircuit-batch-worker.mjs');
        worker = new BatchWorker('nice', ['-n', String(nice), process.execPath, js], { cwd: work, timeout });
      } else {
        throw new Error(`no batch worker for ${engine}`);
      }
      await worker.start();
      jobsOnWorker = 0;
    };
    if (engine === 'schematizer' || engine === 'tscircuit') {
      try { await startWorker(); } catch (e) {
        console.error(`worker start failed for ${engine}: ${e.message}`);
        worker = null;
      }
    }
    let i = 0;
    for (const rel of todo) {
      i++;
      const abs = path.join(examples, rel);
      let row = { file: rel, engine };
      try {
        if (engine === 'ours') {
          const t0 = Date.now();
          const src = loadSource(abs);
          const loadMs = Date.now() - t0;
          saveMeta(rel, sourceMeta(src));
          const st = Date.now();
          addMetrics(row, src.proj);
          row.scoreMs = Date.now() - st;
          row.ms = loadMs;
          row.loadMs = loadMs;
        } else {
          const { src } = makeSrc(rel, abs);
          const slug = slugOf(rel);
          if (!worker) throw new Error(`worker unavailable: ${engine}`);
          if (jobsOnWorker >= restartEvery) {
            worker.kill();
            await startWorker();
          }
          let job, outFile;
          if (engine === 'schematizer') {
            const dir = path.join(work, 'native', 'schematizer', slug);
            mkdirSync(dir, { recursive: true });
            const netFile = path.join(dir, 'netlist.json');
            writeFileSync(netFile, JSON.stringify(toSchematizer(src)));
            outFile = path.join(dir, 'circuit.kicad_sch');
            job = { id: `${slug}`, netlist: netFile, out_dir: dir };
          } else {
            const dir = path.join(work, 'native', 'tscircuit', slug);
            mkdirSync(dir, { recursive: true });
            const specFile = path.join(dir, 'spec.json');
            writeFileSync(specFile, JSON.stringify(toTscircuitSpec(src)));
            outFile = path.join(dir, 'circuit.circuit-json.json');
            job = { id: `${slug}`, spec: specFile, out: outFile };
          }
          let res;
          let timedOut = false;
          try {
            res = await worker.run(job, timeout);
            jobsOnWorker++;
          } catch (e) {
            timedOut = e.code === 'TIMEOUT';
            worker.kill(); worker = null;
            try { await startWorker(); } catch (e2) { worker = null; }
            throw e;
          }
          if (!res.ok) {
            row = { file: rel, engine, error: `${engine}: ${res.error || 'unknown error'}`, ms: res.ms || 0 };
          } else {
            const t1 = Date.now();
            const proj = engine === 'schematizer'
              ? fromKicadSch(readFileSync(outFile, 'utf8'), src)
              : fromCircuitJson(JSON.parse(readFileSync(outFile, 'utf8')), src);
            const convertMs = Date.now() - t1;
            row.ms = (res.ms || 0) + convertMs;
            row.engineMs = res.ms || 0;
            row.convertMs = convertMs;
            addMetrics(row, proj);
          }
          if (opts['discard-native']) {
            try { rmSync(path.dirname(outFile), { recursive: true, force: true }); } catch {}
          }
        }
      } catch (e) {
        // Make sure a failed worker is restarted for the next circuit.
        if (worker && !worker.alive) { worker = null; }
        if ((engine === 'schematizer' || engine === 'tscircuit') && !worker) {
          try { await startWorker(); } catch {}
        }
        row = { file: rel, engine, error: String(e && e.message || e).slice(0, 800), ms: row.ms || 0 };
      }
      appendFileSync(out, JSON.stringify(row) + '\n');
      done.add(`${rel}|${engine}`);
      if (i % 25 === 0 || i === todo.length || row.error) {
        const status = row.error ? `ERR ${row.error.slice(0, 90)}` : `defects ${row.defects} (S ${row.structural}/C ${row.convention}) ${row.ms}ms`;
        console.log(`[${engine} ${i}/${todo.length}] ${rel}: ${status}`);
      }
    }
    if (worker) worker.kill();
  }
  console.log(`done; rows appended to ${out}`);
}

main().catch(e => { console.error(e); process.exit(1); });
