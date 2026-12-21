#!/usr/bin/env node
/**
 * Round-2 baseline runner.
 *
 * Fair inputs for every engine/mode, converted back into OUR projection shape
 * and scored by the SAME scorer (scripts/schematic-readability.mjs). O3 is
 * compareGolden on the golden circuits each engine actually drew.
 *
 * Engines:
 *   ours                      our current projection (reference)
 *   schematizer-fair          KiCad-style 2-pin symbols + SKiDL hints, retry ladder
 *   tscircuit-fair            real components/named pins/supply nets; 5 layout modes
 *   tscircuit-trace-solver    @tscircuit/schematic-trace-solver alone on OUR placement
 *   netlistdraw               SPICE -> semantic/auto and elk modes
 *   circuitgen                offline netlist -> SVG, plain and optimize=True
 *   netlistsvg                yosys JSON -> analog.svg skin (ELK)
 *   wirewright                SPICE -> LTspice .asc via HOLA (incomplete => error row)
 *   asg                       1.1.0 installed; import fails (missing bentley_ottmann) => error rows
 *
 * Usage:
 *   node scripts/baselines/run-round2.mjs --sample [--out FILE] [--engines LIST]
 *   node scripts/baselines/run-round2.mjs --manifest list.txt [--out FILE]
 *   node scripts/baselines/run-round2.mjs rel/circuit.json ...
 *
 * Engine list tokens: ours,schematizer-fair,tscircuit-fair,trace-solver,netlistdraw,
 *   circuitgen,netlistsvg,wirewright,asg
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync, appendFileSync, readdirSync, rmSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { createInterface } from 'node:readline';
import { pathToFileURL, fileURLToPath } from 'node:url';
import path from 'node:path';
import { corpusRoots } from '../../test/corpus-root.mjs';
import { loadSource, cliArgs } from './common.mjs';
import { toSchematizerFair } from './to-schematizer-fair.mjs';
import { fromKicadSch } from './from-kicad-sch.mjs';
import { toTscircuitFairSpec } from './to-tscircuit-fair.mjs';
import { fromCircuitJsonFair } from './from-tscircuit-fair.mjs';
import { buildTraceInput, fromTraceOutput } from './trace-solver-adapter.mjs';
import { buildSpice } from './to-spice.mjs';
import { fromNetlistDraw } from './from-netlistdraw.mjs';
import { buildCircuitgenInput } from './to-circuitgen.mjs';
import { fromCircuitgenSvg } from './from-circuitgen.mjs';
import { buildNetlistSvgInput } from './to-netlistsvg.mjs';
import { fromNetlistSvg } from './from-netlistsvg.mjs';
import { fromWirewrightAsc } from './from-wirewright.mjs';
import { runGuard } from './guard.mjs';
import { scoreSchematic, DEFECT_KEYS } from '../schematic-readability.mjs';
import { compareGolden } from '../golden-compare.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(here, '..', '..');
const TOOLS = process.env.SCHEM_BASELINES_TOOLS || '/mnt/volume1/tools/schem-baselines';
const SCHEMATIZER = path.join(TOOLS, 'venv', 'bin', 'schematizer');
const NETLISTDRAW_CORE = path.join(TOOLS, 'more', 'NetlistDraw', 'packages', 'core', 'dist', 'index.js');
const CIRCUITGEN_PY = path.join(TOOLS, 'more', 'circuitgen-venv', 'bin', 'python');
const WIREWRIGHT = path.join(TOOLS, 'more', 'wirewright-venv', 'bin', 'wirewright');
const NETLISTSVG_DIR = path.join(TOOLS, 'netlistsvg');
const STORAGE = process.env.SCHEM_BASELINES_OUT || '/mnt/storage/schem-baselines';
const GOLDEN_DIR = path.join(ROOT, 'docs', 'schematic-goldens');
const MACHINES = ['pc118-eight-bit-machine', 'pc117-microcoded-machine', 'pc110-the-machine'];
const STRUCTURAL = ['islands', 'brokenPairs', 'crossings'];
const TSC_MODES = ['default', 'match-adapt', 'grid', 'flex', 'relative'];
const ALL_ENGINES = ['ours', 'schematizer-fair', 'tscircuit-fair', 'trace-solver', 'netlistdraw', 'circuitgen', 'netlistsvg', 'wirewright', 'asg'];

function findExamples(explicit) {
  if (explicit) {
    if (!existsSync(explicit)) throw new Error(`EXAMPLES_DIR=${explicit} does not exist`);
    return explicit;
  }
  if (process.env.EXAMPLES_DIR) return process.env.EXAMPLES_DIR;
  let dir = path.resolve(ROOT);
  for (;;) {
    for (const rel of ['lego/brickwright-lite/overlay/scratch-gui/examples', 'lite-work/overlay/scratch-gui/examples', 'sb3-creator/examples']) {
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
  return readdirSync(GOLDEN_DIR).filter(f => f.endsWith('.golden.json')).sort().map(f => ({
    file: path.join(GOLDEN_DIR, f),
    golden: JSON.parse(readFileSync(path.join(GOLDEN_DIR, f), 'utf8')),
    name: f.replace(/\.golden\.json$/, ''),
  }));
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
  try {
    const r = compareGolden(golden, examples, proj);
    row.matchScore = r.score === null ? null : Math.round(r.score * 10000) / 10000;
    row.match = r.frac;
    row.matchTally = Object.fromEntries(Object.entries(r.tally).map(([k, v]) => [k, v.n]));
  } catch (e) { row.matchError = String(e.message || e); }
}
function runProc(cmd, args, opts = {}) {
  const niceN = opts.nice || 0;
  let finalCmd = cmd, finalArgs = args;
  if (niceN > 0) { finalCmd = 'nice'; finalArgs = ['-n', String(niceN), cmd, ...args]; }
  const t0 = Date.now();
  const res = spawnSync(finalCmd, finalArgs, {
    cwd: opts.cwd, encoding: 'utf8', timeout: opts.timeout || undefined,
    maxBuffer: 64 * 1024 * 1024, env: { ...process.env, ...(opts.env || {}) },
  });
  const ms = Date.now() - t0;
  if (res.error) return { ok: false, ms, error: `${res.error.code || 'spawn'}: ${res.error.message}`, stderr: res.stderr || '' };
  if (res.status !== 0) {
    const tail = ((res.stderr || '') + '\n' + (res.stdout || '')).trim().split('\n').slice(-4).join(' | ');
    return { ok: false, ms, error: `exit ${res.status}: ${tail.slice(0, 700)}`, stderr: res.stderr || '' };
  }
  return { ok: true, ms, stdout: res.stdout || '', stderr: res.stderr || '' };
}

// ── persistent worker client ────────────────────────────────────────────
class WorkerClient {
  constructor(label, cmd, args, env = {}) {
    this.label = label; this.cmd = cmd; this.args = args; this.env = env;
    this.proc = null; this.pending = new Map(); this.stderr = '';
    this.seq = 0;
  }
  start() {
    const proc = spawn(this.cmd, this.args, { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, ...this.env } });
    this.proc = proc;
    this.stderr = '';
    proc.stderr.on('data', (d) => { this.stderr = (this.stderr + d.toString()).slice(-4000); });
    const rl = createInterface({ input: proc.stdout, crlfDelay: Infinity });
    rl.on('line', (line) => {
      let msg; try { msg = JSON.parse(line); } catch { return; }
      if (msg.ready !== undefined) {
        if (msg.ready === false) { this.failAll(new Error(`${this.label} import failed: ${msg.error}`)); proc.kill(); }
        return;
      }
      const id = msg.id;
      if (id != null && this.pending.has(id)) {
        const p = this.pending.get(id); this.pending.delete(id);
        clearTimeout(p.timer);
        p.resolve(msg);
      }
    });
    proc.on('exit', (code, sig) => {
      if (this.proc !== proc) return; // stale process after timeout/restart
      this.proc = null;
      this.failAll(new Error(`${this.label} worker exited (${code ?? sig}) ${this.stderr.trim().slice(-300)}`));
    });
    proc.on('error', (e) => this.failAll(e));
  }
  failAll(err) {
    for (const [, p] of this.pending) { clearTimeout(p.timer); p.reject(err); }
    this.pending.clear();
  }
  request(job, timeoutMs = 120000) {
    if (!this.proc) {
      try { this.start(); } catch (e) { return Promise.reject(e); }
    }
    const id = job.id ?? `job${++this.seq}`;
    const line = JSON.stringify({ ...job, id }) + '\n';
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!this.pending.has(id)) return;
        this.pending.delete(id);
        try { this.proc?.kill('SIGKILL'); } catch { /* ignore */ }
        this.proc = null;
        reject(new Error(`${this.label} timeout after ${timeoutMs}ms`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try { this.proc.stdin.write(line); } catch (e) { clearTimeout(timer); this.pending.delete(id); reject(e); }
    });
  }
  stop() { try { this.proc?.stdin.end(); this.proc?.kill(); } catch { /* ignore */ } this.proc = null; }
}

let workers = {};
let netlistSvgNs = null, netlistSvgSkin = null, tscSvgMod = null;
async function ensureTscSvg() {
  if (tscSvgMod) return tscSvgMod;
  const base = path.join(TOOLS, 'tscircuit', 'node_modules', 'circuit-to-svg');
  tscSvgMod = await import(pathToFileURL(path.join(base, 'dist', 'index.js')).href)
    .catch(() => import(pathToFileURL(path.join(base, 'index.js')).href));
  return tscSvgMod;
}
async function ensureNetlistSvg() {
  if (netlistSvgNs) return;
  const require = createRequire(NETLISTSVG_DIR.endsWith('/') ? NETLISTSVG_DIR : NETLISTSVG_DIR + '/');
  netlistSvgNs = require(path.join(NETLISTSVG_DIR, 'node_modules', 'netlistsvg'));
  netlistSvgSkin = readFileSync(path.join(NETLISTSVG_DIR, 'node_modules', 'netlistsvg', 'lib', 'analog.svg'), 'utf8');
}
function getWorkers(timeout) {
  const env = { ...process.env };
  return {
    tsc: () => workers.tsc ??= new WorkerClient('tscircuit-fair', process.execPath, [path.join(here, 'tscircuit-fair-worker.mjs')]),
    trace: () => workers.trace ??= new WorkerClient('trace-solver', process.execPath, [path.join(here, 'trace-solver-worker.mjs')]),
    nd: () => workers.nd ??= new WorkerClient('netlistdraw', process.execPath, [path.join(here, 'netlistdraw-worker.mjs')], { NETLISTDRAW_CORE }),
    cg: () => workers.cg ??= new WorkerClient('circuitgen', CIRCUITGEN_PY, [path.join(here, 'circuitgen-worker.py')]),
  };
}

// ── schematizer fair retry ladder ───────────────────────────────────────
const SCHEM_STAGES = [
  { stage: 0, label: 'seed=1 tries=1', seeds: [1], tries: 1, autoStub: false },
  { stage: 1, label: 'seed=1 tries=8', seeds: [1], tries: 8, autoStub: false },
  { stage: 2, label: 'seeds=2..5 tries=1', seeds: [2, 3, 4, 5], tries: 1, autoStub: false },
  { stage: 3, label: 'auto-stub seed=1 tries=1', seeds: [1], tries: 1, autoStub: true },
  { stage: 4, label: 'auto-stub seed=1 tries=4', seeds: [1], tries: 4, autoStub: true },
];
function runSchematizerFair(src, work, slug, opts, stageLog) {
  const dir = path.join(work, slug, 'schematizer-fair');
  mkdirSync(dir, { recursive: true });
  const netFile = path.join(dir, 'netlist.json');
  writeFileSync(netFile, JSON.stringify(toSchematizerFair(src)));
  const t0 = Date.now();
  const attempts = [];
  let lastErr = 'no attempts';
  for (const st of SCHEM_STAGES) {
    for (const seed of st.seeds) {
      const outDir = path.join(dir, `out-s${st.stage}-seed${seed}`);
      rmSync(outDir, { recursive: true, force: true }); mkdirSync(outDir, { recursive: true });
      const args = [netFile, '-t', 'kicad9', '-f', 'kicad', '-o', outDir, '--top-name', 'circuit', '--no-progress',
        '--seed', String(seed), '--tries', String(st.tries), ...(st.autoStub ? ['--auto-stub'] : [])];
      const r = runProc(SCHEMATIZER, args, { cwd: dir, timeout: opts.timeout, nice: opts.nice });
      const sch = path.join(outDir, 'circuit.kicad_sch');
      let ok = r.ok && existsSync(sch), convErr = null;
      let proj = null;
      if (ok) {
        try { proj = fromKicadSch(readFileSync(sch, 'utf8'), src); }
        catch (e) { ok = false; convErr = `convert: ${e.message}`; }
      }
      const err = ok ? null : (convErr || r.error || `no output ${sch}`);
      const att = { file: stageLog?.file, stage: st.stage, stageLabel: st.label, seed, tries: st.tries, autoStub: st.autoStub, ok, ms: r.ms, ...(err ? { error: err.slice(0, 400) } : {}) };
      attempts.push(att);
      if (stageLog?.onAttempt) stageLog.onAttempt(att);
      if (ok) {
        // Keep winner file for inspection/render.
        try { writeFileSync(path.join(dir, 'circuit.kicad_sch'), readFileSync(sch, 'utf8')); } catch { /* ignore */ }
        const drawMs = Date.now() - t0;
        // Independent engine SVG for the conversion guard (same options/seed).
        const svgOut = path.join(dir, 'svg-out');
        rmSync(svgOut, { recursive: true, force: true }); mkdirSync(svgOut, { recursive: true });
        const svgArgs = [netFile, '-t', 'kicad9', '-f', 'svg', '-o', svgOut, '--top-name', 'circuit', '--no-progress',
          '--seed', String(seed), '--tries', String(st.tries), ...(st.autoStub ? ['--auto-stub'] : [])];
        const rsvg = runProc(SCHEMATIZER, svgArgs, { cwd: dir, timeout: opts.timeout, nice: opts.nice });
        const svgFile = path.join(svgOut, 'circuit.svg');
        let nativeSvg = null;
        if (rsvg.ok && existsSync(svgFile)) {
          nativeSvg = readFileSync(svgFile, 'utf8');
          writeFileSync(path.join(dir, 'circuit.svg'), nativeSvg);
        }
        return {
          proj, ms: drawMs, guardMs: rsvg.ms, nativeSvg,
          retryStage: st.stage, retryStageLabel: st.label, retrySeed: seed, retryTries: st.tries, retryAutoStub: st.autoStub,
          retryAttempts: attempts.length,
          retryStages: attempts.map(a => ({ stage: a.stage, seed: a.seed, tries: a.tries, autoStub: a.autoStub, ok: a.ok, ms: a.ms })),
        };
      }
      lastErr = err;
      try { rmSync(outDir, { recursive: true, force: true }); } catch { /* ignore */ }
    }
  }
  return { error: `all retry stages failed (${attempts.length} attempts); last: ${lastErr}`, ms: Date.now() - t0, retryAttempts: attempts.length, retryStages: attempts.map(a => ({ stage: a.stage, seed: a.seed, tries: a.tries, autoStub: a.autoStub, ok: false, ms: a.ms })) };
}

// ── per-engine runs: each returns rows (or one row on error) ─────────────
function rowBase(file, engine, mode) { return { file, engine, mode }; }
function errorRow(file, engine, mode, error, ms, extra = {}) {
  return { ...rowBase(file, engine, mode), error: String(error).slice(0, 900), ms, ...extra };
}
function finalizeRow({ file, engine, mode, proj, artifacts, ms, engineMs, convertMs, extra = {}, golden, examples }) {
  const guard = runGuard(engine, proj, artifacts || {});
  if (!guard.ok) {
    const msg = `guard: ${guard.reason || 'wire geometry mismatch'}`;
    return {
      ...rowBase(file, engine, mode), ms, ...(engineMs != null ? { engineMs } : {}), ...(convertMs != null ? { convertMs } : {}),
      guard, convertError: msg, error: `convertError: ${msg}`, ...extra,
    };
  }
  const row = {
    ...rowBase(file, engine, mode), ms, ...(engineMs != null ? { engineMs } : {}), ...(convertMs != null ? { convertMs } : {}),
    guard, guardPass: true, ...extra,
  };
  addMetrics(row, proj);
  addMatch(row, golden, examples, proj);
  return row;
}
async function runTscFair(src, golden, examples, work, slug, opts) {
  const rows = [];
  const dir = path.join(work, slug, 'tscircuit-fair');
  mkdirSync(dir, { recursive: true });
  const spec = toTscircuitFairSpec(src);
  const specFile = path.join(dir, 'spec.json');
  writeFileSync(specFile, JSON.stringify(spec));
  const w = getWorkers().tsc();
  for (const mode of TSC_MODES) {
    const modeDir = path.join(dir, mode); mkdirSync(modeDir, { recursive: true });
    const outCj = path.join(modeDir, 'circuit-json.json');
    const t0 = Date.now();
    try {
      const res = await w.request({ id: `${slug}:${mode}`, mode, spec: specFile, out: outCj }, opts.timeout);
      if (!res.ok) { rows.push(errorRow(relFile(slug), 'tscircuit-fair', mode, res.error || 'worker error', res.ms)); continue; }
      const t1 = Date.now();
      let cj; try { cj = JSON.parse(readFileSync(outCj, 'utf8')); } catch (e) { rows.push(errorRow(relFile(slug), 'tscircuit-fair', mode, `read circuit-json: ${e.message}`, Date.now() - t0)); continue; }
      const proj = fromCircuitJsonFair(cj, src);
      const convertMs = Date.now() - t1;
      writeFileSync(path.join(modeDir, 'projection.json'), JSON.stringify(proj));
      const svgMod = await ensureTscSvg();
      const nativeSvg = svgMod.convertCircuitJsonToSchematicSvg(cj);
      writeFileSync(path.join(modeDir, 'native.svg'), nativeSvg);
      const row = finalizeRow({
        file: currentRel, engine: 'tscircuit-fair', mode, proj, artifacts: { svg: nativeSvg },
        ms: Date.now() - t0, engineMs: res.ms, convertMs, golden, examples,
      });
      rows.push(row);
    } catch (e) { rows.push(errorRow(relFile(slug), 'tscircuit-fair', mode, e.message, Date.now() - t0)); }
  }
  return rows;
}
// slug already begins with index_file; recover rel file separately in main via closure variable
let currentRel = '';
const relFile = () => currentRel;

async function runTrace(src, golden, examples, work, slug, opts) {
  const dir = path.join(work, slug, 'trace-solver'); mkdirSync(dir, { recursive: true });
  const t0 = Date.now();
  try {
    const { input, ctx } = buildTraceInput(src.proj);
    const w = getWorkers().trace();
    const res = await w.request({ id: slug, input }, opts.timeout);
    if (!res.ok) return [errorRow(currentRel, 'tscircuit-trace-solver', 'our-placement', res.error || 'solver error', res.ms)];
    const out = { traces: res.traces || [], netLabelPlacements: res.netLabelPlacements || [] };
    const proj = fromTraceOutput(out, src.proj, ctx);
    writeFileSync(path.join(dir, 'solver-output.json'), JSON.stringify({ traces: out.traces, netLabelPlacements: out.netLabelPlacements }));
    writeFileSync(path.join(dir, 'projection.json'), JSON.stringify(proj));
    const row = finalizeRow({
      file: currentRel, engine: 'tscircuit-trace-solver', mode: 'our-placement', proj,
      artifacts: { traceOutput: out }, ms: Date.now() - t0, engineMs: res.ms, golden, examples,
      extra: {
        directConnections: input.directConnections.length, netConnections: input.netConnections.length,
        solverPhases: res.phases ?? null, solverIterations: res.iterations ?? null,
      },
    });
    return [row];
  } catch (e) { return [errorRow(currentRel, 'tscircuit-trace-solver', 'our-placement', e.message, Date.now() - t0)]; }
}

async function runSpiceEngines(src, golden, examples, work, slug, opts, which) {
  const rows = [];
  const dir = path.join(work, slug, which); mkdirSync(dir, { recursive: true });
  const sp = buildSpice(src);
  const spFile = path.join(dir, 'circuit.sp');
  writeFileSync(spFile, sp.text);
  if (which === 'netlistdraw') {
    const w = getWorkers().nd();
    for (const engine of ['auto', 'elk']) {
      const t0 = Date.now();
      const outFile = path.join(dir, `${engine}.scene.json`);
      const svgFile = path.join(dir, `${engine}.svg`);
      try {
        const res = await w.request({ id: `${slug}:${engine}`, spice: spFile, engine, out: outFile, svgFile }, opts.timeout);
        if (!res.ok) { rows.push(errorRow(currentRel, 'netlistdraw', engine, res.error || 'worker error', res.ms || Date.now() - t0)); continue; }
        const errs = res.diagnostics || [];
        if (errs.length > 0) {
          rows.push(errorRow(currentRel, 'netlistdraw', engine, `NetlistDraw diagnostics: ${errs.map(d => `${d.code}: ${d.message}`).join('; ')}`, Date.now() - t0, { layoutEngine: res.layoutEngine }));
          continue;
        }
        const scene = JSON.parse(readFileSync(outFile, 'utf8'));
        const proj = fromNetlistDraw(scene, src);
        writeFileSync(path.join(dir, `${engine}.projection.json`), JSON.stringify(proj));
        const nativeSvg = existsSync(svgFile) ? readFileSync(svgFile, 'utf8') : null;
        const row = finalizeRow({
          file: currentRel, engine: 'netlistdraw', mode: engine, proj,
          artifacts: { svg: nativeSvg }, ms: Date.now() - t0, engineMs: res.ms, golden, examples,
          extra: { layoutEngine: res.layoutEngine },
        });
        rows.push(row);
      } catch (e) { rows.push(errorRow(currentRel, 'netlistdraw', engine, e.message, Date.now() - t0)); }
    }
  } else if (which === 'circuitgen') {
    const w = getWorkers().cg();
    const { raw, plan } = buildCircuitgenInput(src);
    const rawFile = path.join(dir, 'raw.json');
    writeFileSync(rawFile, JSON.stringify(raw));
    for (const optimize of [false, true]) {
      const mode = optimize ? 'optimize' : 'plain';
      const t0 = Date.now();
      const svgFile = path.join(dir, `${mode}.svg`);
      try {
        const res = await w.request({ id: `${slug}:${mode}`, raw: rawFile, optimize, svgFile }, opts.cgTimeout ?? opts.timeout);
        if (!res.ok) { rows.push(errorRow(currentRel, 'circuitgen', mode, res.error || 'worker error', res.ms || Date.now() - t0)); continue; }
        const svg = readFileSync(svgFile, 'utf8');
        const proj = fromCircuitgenSvg(svg, plan, src);
        writeFileSync(path.join(dir, `${mode}.projection.json`), JSON.stringify(proj));
        const row = finalizeRow({
          file: currentRel, engine: 'circuitgen', mode, proj, artifacts: { svg },
          ms: Date.now() - t0, engineMs: res.ms, golden, examples, extra: { optimize },
        });
        rows.push(row);
      } catch (e) { rows.push(errorRow(currentRel, 'circuitgen', mode, e.message, Date.now() - t0)); }
    }
  } else if (which === 'wirewright') {
    const t0 = Date.now();
    const ascFile = path.join(dir, 'circuit.asc');
    const r = runProc(WIREWRIGHT, ['render', spFile, '-o', ascFile, '--placer', 'hola'], { cwd: dir, timeout: opts.wwTimeout ?? opts.timeout, nice: opts.nice });
    if (!r.ok) { rows.push(errorRow(currentRel, 'wirewright', 'hola', r.error, r.ms)); return rows; }
    if (!existsSync(ascFile)) { rows.push(errorRow(currentRel, 'wirewright', 'hola', `no .asc written`, Date.now() - t0)); return rows; }
    try {
      const asc = readFileSync(ascFile, 'utf8');
      const { proj, renderedInsts } = fromWirewrightAsc(asc, src);
      const allParts = src.proj.symbols.filter(s => (s.pins || []).length > 0).map(s => s.id);
      const missing = allParts.filter(id => !renderedInsts.has(id));
      if (missing.length > 0) {
        rows.push(errorRow(currentRel, 'wirewright', 'hola',
          `unsupported-kind: rendered ${allParts.filter(id => renderedInsts.has(id)).length}/${allParts.length} electrical symbols; dropped ${missing.length} part(s) (${missing.slice(0, 5).join(', ')}${missing.length > 5 ? ', ...' : ''})`,
          Date.now() - t0, { renderedParts: renderedInsts.size, sourceParts: allParts.length, missingParts: missing.length, missing }));
      } else {
        writeFileSync(path.join(dir, 'projection.json'), JSON.stringify(proj));
        const row = finalizeRow({
          file: currentRel, engine: 'wirewright', mode: 'hola', proj, artifacts: { asc },
          ms: Date.now() - t0, engineMs: r.ms, golden, examples,
          extra: { renderedParts: allParts.filter(id => renderedInsts.has(id)).length, sourceParts: allParts.length },
        });
        rows.push(row);
      }
    } catch (e) { rows.push(errorRow(currentRel, 'wirewright', 'hola', `convert: ${e.message}`, Date.now() - t0)); }
  }
  return rows;
}

async function runNetlistSvg(src, golden, examples, work, slug, opts) {
  const dir = path.join(work, slug, 'netlistsvg'); mkdirSync(dir, { recursive: true });
  const t0 = Date.now();
  try {
    await ensureNetlistSvg();
    const { json, plan } = buildNetlistSvgInput(src);
    writeFileSync(path.join(dir, 'yosys.json'), JSON.stringify(json));
    const svg = await netlistSvgNs.render(netlistSvgSkin, json);
    if (!svg || typeof svg !== 'string') return [errorRow(currentRel, 'netlistsvg', 'analog', 'no SVG output', Date.now() - t0)];
    writeFileSync(path.join(dir, 'out.svg'), svg);
    const proj = fromNetlistSvg(svg, plan, src);
    writeFileSync(path.join(dir, 'projection.json'), JSON.stringify(proj));
    const row = finalizeRow({
      file: currentRel, engine: 'netlistsvg', mode: 'analog', proj, artifacts: { svg },
      ms: Date.now() - t0, engineMs: Date.now() - t0, golden, examples,
    });
    return [row];
  } catch (e) { return [errorRow(currentRel, 'netlistsvg', 'analog', e.message, Date.now() - t0)]; }
}

async function main() {
  const { positional, opts } = cliArgs();
  const examples = findExamples(opts.examples);
  if (!examples) throw new Error('corpus root not found; pass --examples DIR or EXAMPLES_DIR');
  const goldens = readGoldens();
  const byRel = new Map(goldens.map(g => [g.golden.source.path, g]));
  let files = [];
  if (opts.sample) {
    files = goldens.map(g => g.golden.source.path);
    for (const m of MACHINES) {
      const rel = `${m}/circuit.json`;
      if (existsSync(path.join(examples, rel))) files.push(rel);
    }
  } else if (opts.manifest) {
    files = readFileSync(opts.manifest, 'utf8').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  } else files = positional;
  files = [...new Set(files)];
  if (!files.length) throw new Error('no circuits given; use --sample, --manifest FILE, or positional circuit paths');

  const engines = String(opts.engines || ALL_ENGINES.join(',')).split(',').map(s => s.trim()).filter(Boolean);
  const out = opts.out || path.join(STORAGE, 'jsonl', opts.sample ? 'round2-sample.jsonl' : 'round2-run.jsonl');
  const work = opts.work || path.join(STORAGE, 'work-r2');
  const timeout = opts.timeout !== undefined ? Number(opts.timeout) : 120000;
  const cgTimeout = opts['cg-timeout'] !== undefined ? Number(opts['cg-timeout']) : Math.min(timeout, 45000);
  const wwTimeout = opts['ww-timeout'] !== undefined ? Number(opts['ww-timeout']) : Math.min(timeout, 45000);
  const nice = opts.nice !== undefined ? Number(opts.nice) : 0;
  const stageLogFile = opts['stage-log'] || path.join(path.dirname(out), 'round2-schematizer-stages.jsonl');
  mkdirSync(path.dirname(out), { recursive: true });
  mkdirSync(work, { recursive: true });
  if (engines.includes('schematizer-fair')) writeFileSync(stageLogFile, '');
  writeFileSync(out, '');
  const append = (r) => { appendFileSync(out, JSON.stringify(r) + '\n'); };
  const stageLog = engines.includes('schematizer-fair') ? {
    file: null,
    onAttempt: (att) => appendFileSync(stageLogFile, JSON.stringify({ ...att, file: currentRel }) + '\n'),
  } : null;

  for (let idx = 0; idx < files.length; idx++) {
    const f = files[idx];
    const abs = path.isAbsolute(f) ? f : path.join(examples, f);
    currentRel = path.relative(examples, abs).replaceAll('\\', '/');
    const goldenEntry = byRel.get(currentRel) || byRel.get(f);
    const goldenFile = goldenEntry ? path.join(examples, goldenEntry.golden.source.path) : abs;
    const slug = `${String(idx + 1).padStart(4, '0')}_${currentRel.replace(/\.json$/i, '').replace(/[^A-Za-z0-9._-]+/g, '__')}`;
    let src = null, loadMs = 0, sourceError = null;
    const tl = Date.now();
    try { src = loadSource(goldenFile); } catch (e) { sourceError = `source: ${e.message}`; }
    loadMs = Date.now() - tl;
    if (sourceError) {
      for (const eng of engines) {
        const defs = eng === 'tscircuit-fair' ? TSC_MODES.map(m => ['tscircuit-fair', m]) : eng === 'netlistdraw' ? [['netlistdraw', 'auto'], ['netlistdraw', 'elk']] : eng === 'circuitgen' ? [['circuitgen', 'plain'], ['circuitgen', 'optimize']] : [[eng, 'default']];
        for (const [name, mode] of defs) append(errorRow(currentRel, name, mode, sourceError, loadMs));
      }
      console.error(`[${idx + 1}/${files.length}] ${currentRel}: ${sourceError}`);
      continue;
    }
    const golden = goldenEntry?.golden;
    let nRows = 0;
    const emit = (rows) => {
      for (const r of rows) {
        append(r); nRows++;
        if (r.error) console.error(`[${idx + 1}/${files.length}] ${currentRel} ${r.engine}:${r.mode} ERROR ${String(r.error).split('\n')[0].slice(0, 110)}`);
      }
    };
    for (const eng of engines) {
      if (eng === 'ours') {
        const row = { ...rowBase(currentRel, 'ours', 'projection'), ms: loadMs, loadMs, guardPass: null, guardNote: 'reference projection (no conversion)' };
        addMetrics(row, src.proj);
        addMatch(row, golden, examples, src.proj);
        emit([row]);
      } else if (eng === 'schematizer-fair') {
        const r = runSchematizerFair(src, work, slug, { timeout, nice }, stageLog);
        if (r.error) emit([errorRow(currentRel, 'schematizer-fair', 'fair-retry', r.error, r.ms, { retryAttempts: r.retryAttempts, retryStages: r.retryStages })]);
        else {
          writeFileSync(path.join(work, slug, 'schematizer-fair', 'projection.json'), JSON.stringify(r.proj));
          const row = finalizeRow({
            file: currentRel, engine: 'schematizer-fair', mode: 'fair-retry', proj: r.proj,
            artifacts: { svg: r.nativeSvg }, ms: r.ms, engineMs: r.ms, golden, examples,
            extra: {
              guardMs: r.guardMs,
              retryStage: r.retryStage, retryStageLabel: r.retryStageLabel, retrySeed: r.retrySeed, retryTries: r.retryTries, retryAutoStub: r.retryAutoStub,
              retryAttempts: r.retryAttempts, retryStages: r.retryStages,
            },
          });
          emit([row]);
        }
      } else if (eng === 'tscircuit-fair') {
        emit(await runTscFair(src, golden, examples, work, slug, { timeout }));
      } else if (eng === 'trace-solver') {
        emit(await runTrace(src, golden, examples, work, slug, { timeout }));
      } else if (eng === 'netlistdraw' || eng === 'circuitgen' || eng === 'wirewright') {
        const rows = await runSpiceEngines(src, golden, examples, work, slug, { timeout, nice, cgTimeout, wwTimeout }, eng);
        emit(rows);
      } else if (eng === 'netlistsvg') {
        emit(await runNetlistSvg(src, golden, examples, work, slug, { timeout }));
      } else if (eng === 'asg') {
        emit([errorRow(currentRel, 'asg', 'xschem',
          'ASG 1.1.0 dropped: installed bentley-ottmann 2.3.0 + numpy + lark (metadata declared no deps); CLI starts but fails on a minimal .spc with ValueError: too many values to unpack (asg.generation.constraint_asg), and its SPICE grammar lacks .model/V/I/switch used by our netlists; not patched.', 0)]);
      } else {
        emit([errorRow(currentRel, eng, 'default', `unknown engine ${eng}`, 0)]);
      }
    }
    const summaryBits = [];
    console.log(`[${idx + 1}/${files.length}] ${currentRel}: ${nRows} rows`);
  }
  for (const w of Object.values(workers)) w.stop();
  console.log(`wrote ${files.length} circuits to ${out}`);
}
main().catch(e => { console.error(e.stack || e); process.exit(1); });
