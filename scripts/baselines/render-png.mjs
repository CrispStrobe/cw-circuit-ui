#!/usr/bin/env node
/**
 * Render the 3 big machines + 6 goldens from each engine to PNG for review.
 * Engines: ours (render-schematic projection), schematizer (its SVG output),
 * tscircuit (circuit-json -> circuit-to-svg schematic SVG). Also writes the
 * hand-drawn golden SVG/PNG beside the 6 golden circuits for comparison.
 *
 * Outputs: /mnt/storage/schem-baselines/png/<slug>.<engine>.png (+ svg/native)
 * Usage: node scripts/baselines/render-png.mjs [--out PNG_DIR] [--work WORK_DIR]
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { renderCircuitFile } from '../render-schematic.mjs';
import { renderGolden } from '../golden-render.mjs';
import { toSchematizer } from './to-schematizer.mjs';
import { toTscircuitSpec, toTsx } from './to-tscircuit.mjs';
import { loadSource, cliArgs } from './common.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(here, '..', '..');
const TOOLS = process.env.SCHEM_BASELINES_TOOLS || '/mnt/volume1/tools/schem-baselines';
const STORAGE = process.env.SCHEM_BASELINES_OUT || '/mnt/storage/schem-baselines';
const SCHEMATIZER = path.join(TOOLS, 'venv', 'bin', 'schematizer');
const TSC_ROOT = process.env.TSCIRCUIT_DIR || path.join(TOOLS, 'tscircuit');
const GOLDEN_DIR = path.join(ROOT, 'docs', 'schematic-goldens');

const MACHINES = [
  'pc118-eight-bit-machine/circuit.json',
  'pc117-microcoded-machine/circuit.json',
  'pc110-the-machine/circuit.json',
];
const SIX_GOLDENS = [
  '38-npn-switch.circuit.golden.json',
  '01-blink.circuit.arduino-uno.golden.json',
  'disp-sevenseg.circuit.golden.json',
  '55-oled-hello.circuit.arduino-uno.golden.json',
  'pc28-logic-interlock.circuit.golden.json',
  'z80-bench.circuit.golden.json',
];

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

const { Resvg } = await import(pathToFileURL(path.join(TSC_ROOT, 'node_modules', '@resvg', 'resvg-js', 'index.js')).href);
const { convertCircuitJsonToSchematicSvg } = await import(pathToFileURL(path.join(TSC_ROOT, 'node_modules', 'circuit-to-svg', 'dist', 'index.js')).href)
  .catch(() => import(pathToFileURL(path.join(TSC_ROOT, 'node_modules', 'circuit-to-svg', 'index.js')).href))
  .catch(() => import('circuit-to-svg'));

function svgToPng(svg, outPng, width = 2000) {
  const resvg = new Resvg(svg, {
    fitTo: { mode: 'width', value: width },
    background: '#ffffff',
    font: { loadSystemFonts: true, defaultFontFamily: 'DejaVu Sans' },
  });
  const png = resvg.render().asPng();
  writeFileSync(outPng, png);
}

function run(cmd, args, cwd, timeout = 180000) {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', timeout, maxBuffer: 64 * 1024 * 1024 });
  if (r.error) throw new Error(`${cmd}: ${r.error.message}`);
  if (r.status !== 0) throw new Error(`${cmd} exit ${r.status}: ${((r.stderr || '') + (r.stdout || '')).trim().slice(0, 500)}`);
  return r;
}

const { opts } = cliArgs();
const examples = findExamples(opts.examples);
if (!examples) throw new Error('examples root not found; pass --examples DIR or EXAMPLES_DIR');
const pngDir = opts.out || path.join(STORAGE, 'png');
const workDir = opts.work || path.join(STORAGE, 'native-png');
mkdirSync(pngDir, { recursive: true });
mkdirSync(workDir, { recursive: true });

const goldensByName = new Map();
for (const f of readdirSync(GOLDEN_DIR).filter(f => f.endsWith('.golden.json'))) {
  goldensByName.set(f, JSON.parse(readFileSync(path.join(GOLDEN_DIR, f), 'utf8')));
}

const jobs = [];
for (const rel of MACHINES) jobs.push({ rel, slug: rel.replace(/\/circuit\.json$/, ''), golden: null });
for (const gf of SIX_GOLDENS) {
  const g = goldensByName.get(gf);
  if (!g) throw new Error(`golden ${gf} not found`);
  jobs.push({ rel: g.source.path, slug: gf.replace(/\.golden\.json$/, ''), golden: g });
}

for (const job of jobs) {
  const abs = path.join(examples, job.rel);
  const base = path.join(pngDir, job.slug);
  const wdir = path.join(workDir, job.slug);
  mkdirSync(wdir, { recursive: true });
  console.log(`--- ${job.rel}`);
  // ours
  try {
    const svg = renderCircuitFile(abs);
    writeFileSync(path.join(wdir, 'ours.svg'), svg);
    svgToPng(svg, `${base}.ours.png`);
    console.log(`  ours: ok`);
  } catch (e) { console.log(`  ours: ERROR ${e.message}`); }

  // schematizer
  try {
    const src = loadSource(abs);
    const dir = path.join(wdir, 'schematizer');
    mkdirSync(dir, { recursive: true });
    const netFile = path.join(dir, 'netlist.json');
    writeFileSync(netFile, JSON.stringify(toSchematizer(src)));
    run(SCHEMATIZER, [netFile, '-t', 'kicad9', '-f', 'svg', '-o', dir, '--top-name', 'circuit', '--seed', '1', '--no-progress'], dir);
    const svgFile = path.join(dir, 'circuit.svg');
    if (!existsSync(svgFile)) throw new Error('no circuit.svg produced');
    const svg = readFileSync(svgFile, 'utf8');
    svgToPng(svg, `${base}.schematizer.png`);
    console.log(`  schematizer: ok`);
  } catch (e) { console.log(`  schematizer: ERROR ${e.message}`); }

  // tscircuit
  try {
    const src = loadSource(abs);
    const dir = path.join(wdir, 'tscircuit');
    mkdirSync(dir, { recursive: true });
    const spec = toTscircuitSpec(src);
    const specFile = path.join(dir, 'circuit.tscircuit-spec.json');
    writeFileSync(specFile, JSON.stringify(spec));
    writeFileSync(path.join(dir, 'circuit.tsx'), toTsx(spec));
    const cjFile = path.join(dir, 'circuit.circuit-json.json');
    const worker = path.join(here, 'tscircuit-worker.mjs');
    run(process.execPath, [worker, specFile, cjFile], dir, 240000);
    const cj = JSON.parse(readFileSync(cjFile, 'utf8'));
    const svg = convertCircuitJsonToSchematicSvg(cj);
    writeFileSync(path.join(dir, 'circuit.svg'), svg);
    svgToPng(svg, `${base}.tscircuit.png`);
    console.log(`  tscircuit: ok`);
  } catch (e) { console.log(`  tscircuit: ERROR ${e.message}`); }

  if (job.golden) {
    try {
      const svg = renderGolden(job.golden, examples);
      writeFileSync(path.join(wdir, 'golden.svg'), svg);
      svgToPng(svg, `${base}.golden.png`);
      console.log(`  golden: ok`);
    } catch (e) { console.log(`  golden: ERROR ${e.message}`); }
  }
}
console.log(`wrote PNGs to ${pngDir}`);
