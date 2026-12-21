#!/usr/bin/env node
/**
 * Render an 8-circuit contact sheet PNG (ours | each round-2 engine) from the
 * native engine SVGs / projections saved by run-round2.mjs.
 * Output: /mnt/storage/schem-baselines/round2-contact-sheet.png
 */
import { readFileSync, writeFileSync, existsSync, readdirSync, mkdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
const STORAGE = process.env.SCHEM_BASELINES_OUT || '/mnt/storage/schem-baselines';
const TOOLS = process.env.SCHEM_BASELINES_TOOLS || '/mnt/volume1/tools/schem-baselines';
const EXAMPLES = process.env.EXAMPLES_DIR || '/mnt/volume1/code/lego/brickwright-lite/overlay/scratch-gui/examples';
const ROOT = '/mnt/volume1/code/wt/schem-baselines';
const { Resvg } = await import(pathToFileURL(path.join(TOOLS, 'tscircuit/node_modules/@resvg/resvg-js/index.js')).href);
const { renderProjectionSvg } = await import(pathToFileURL(path.join(ROOT, 'src/model/schematic-svg.js')).href);
const { renderCircuitFile } = await import(pathToFileURL(path.join(ROOT, 'scripts/render-schematic.mjs')).href);

const CIRCUITS = [
  ['38-npn-switch/circuit.json', '38-npn-switch'],
  ['arduino-05-arrays/circuit.json', 'arduino-05-arrays'],
  ['47-battery-led/circuit.json', '47-battery-led'],
  ['49-lcd-hello/circuit-flat.arduino-mega.json', '49-lcd-hello (MCU)'],
  ['pc90-74hc08-and-gate/circuit.json', 'pc90 74HC08 (74xx)'],
  ['60-retro-console/circuit-flat.json', '60-retro-console'],
  ['lab-battery-threshold/circuit.json', 'lab-battery-threshold'],
  ['lab-applause-meter/circuit.json', 'lab-applause-meter'],
];
const COLUMNS = [
  ['ours', null, 'ours'],
  ['schematizer-fair', null, 'schematizer-fair'],
  ['tscircuit-fair', 'default', 'tscircuit-fair:default'],
  ['tscircuit-trace-solver', 'our-placement', 'trace solver'],
  ['netlistdraw', 'auto', 'netlistdraw:auto'],
  ['netlistdraw', 'elk', 'netlistdraw:elk'],
  ['circuitgen', 'plain', 'circuitgen:plain'],
  ['netlistsvg', 'analog', 'netlistsvg:analog'],
  ['wirewright', 'hola', 'wirewright:hola'],
];
const OUT = path.join(STORAGE, 'round2-contact-sheet.png');
const ART = path.join(STORAGE, 'round2-contact-art');
mkdirSync(ART, { recursive: true });
const jsonl = path.join(STORAGE, 'jsonl', 'round2-sample.jsonl');
const rows = readFileSync(jsonl, 'utf8').trim().split('\n').map(JSON.parse);
const work = path.join(STORAGE, 'work-r2');
const workDirs = existsSync(work) ? readdirSync(work) : [];
function slugFor(rel) {
  const suffix = '_' + rel.replace(/\.json$/i, '').replace(/[^A-Za-z0-9._-]+/g, '__');
  return workDirs.find(d => d.endsWith(suffix));
}
function svgSize(svg) {
  let m = svg.match(/<svg\b[^>]*\bviewBox="\s*[-0-9.]+\s+[-0-9.]+\s+([0-9.]+)\s+([0-9.]+)"/);
  if (m) return { w: Number(m[1]), h: Number(m[2]) };
  m = svg.match(/<svg\b[^>]*\bwidth="([0-9.]+)(?:px|mm)?"[^>]*\bheight="([0-9.]+)/);
  if (m) return { w: Number(m[1]), h: Number(m[2]) };
  return { w: 600, h: 400 };
}
function tilePng(svg, maxW = 1100, maxH = 760) {
  const { w, h } = svgSize(svg);
  const fit = w / Math.max(h, 1) > maxW / maxH ? { mode: 'width', value: maxW } : { mode: 'height', value: maxH };
  const resvg = new Resvg(svg, { fitTo: fit, background: '#ffffff', font: { loadSystemFonts: true, defaultFontFamily: 'DejaVu Sans' } });
  return resvg.render().asPng();
}
function errorTile(text) {
  const esc = String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const words = esc.match(/.{1,36}(?:\s|$)/g) || [esc];
  const lines = words.slice(0, 9).map((l, i) => `<text x="24" y="${54 + i * 24}" font-family="DejaVu Sans, sans-serif" font-size="17" fill="#9f1d1d">${l.trim()}</text>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="260"><rect width="800" height="260" fill="#fff4f4"/>${lines}</svg>`;
}
function svgFor(cell, rel, abs, slug, row) {
  if (!row) return { error: `no JSONL row` };
  if (row.error) return { error: row.error };
  try {
    if (cell[0] === 'ours') return { svg: renderCircuitFile(abs) };
    if (cell[0] === 'schematizer-fair') {
      const f = path.join(work, slug, 'schematizer-fair', 'circuit.svg');
      return existsSync(f) ? { svg: readFileSync(f, 'utf8') } : { error: 'no schematizer native SVG' };
    }
    if (cell[0] === 'tscircuit-fair') {
      const f = path.join(work, slug, 'tscircuit-fair', cell[1], 'native.svg');
      return existsSync(f) ? { svg: readFileSync(f, 'utf8') } : { error: 'no tscircuit native SVG' };
    }
    if (cell[0] === 'tscircuit-trace-solver') {
      const f = path.join(work, slug, 'trace-solver', 'projection.json');
      return existsSync(f) ? { svg: renderProjectionSvg(JSON.parse(readFileSync(f, 'utf8'))).svg } : { error: 'no trace-solver projection' };
    }
    if (cell[0] === 'netlistdraw') {
      const f = path.join(work, slug, 'netlistdraw', `${cell[1]}.svg`);
      return existsSync(f) ? { svg: readFileSync(f, 'utf8') } : { error: 'no NetlistDraw native SVG' };
    }
    if (cell[0] === 'circuitgen') {
      const f = path.join(work, slug, 'circuitgen', `${cell[1]}.svg`);
      return existsSync(f) ? { svg: readFileSync(f, 'utf8') } : { error: 'no circuitgen native SVG' };
    }
    if (cell[0] === 'netlistsvg') {
      const f = path.join(work, slug, 'netlistsvg', 'out.svg');
      return existsSync(f) ? { svg: readFileSync(f, 'utf8') } : { error: 'no netlistsvg native SVG' };
    }
    if (cell[0] === 'wirewright') {
      const f = path.join(work, slug, 'wirewright', 'projection.json');
      return existsSync(f) ? { svg: renderProjectionSvg(JSON.parse(readFileSync(f, 'utf8'))).svg } : { error: 'unsupported-kind (wirewright did not render all parts)' };
    }
    return { error: 'no source' };
  } catch (e) { return { error: `render: ${e.message}` }; }
}

const PAD = 16, ROW_LABEL_W = 190, HEADER_H = 44, CELL_W = 470, CELL_H = 330;
const cols = COLUMNS.length;
const W = PAD + ROW_LABEL_W + cols * (CELL_W + PAD) + PAD;
const H = HEADER_H + CIRCUITS.length * (CELL_H + PAD) + PAD;
const parts = [`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><rect width="${W}" height="${H}" fill="#f5f1ed"/>`];
parts.push(`<text x="${PAD}" y="28" font-family="DejaVu Sans, sans-serif" font-size="20" font-weight="700" fill="#1e293b">Round-2 sample contact sheet — ours | each engine/mode (native SVGs; wirewright/trace-solver from their converted projection where no full SVG exists)</text>`);
for (let c = 0; c < cols; c++) {
  const x = PAD + ROW_LABEL_W + c * (CELL_W + PAD);
  parts.push(`<text x="${x + 8}" y="${HEADER_H + 22}" font-family="DejaVu Sans, sans-serif" font-size="17" font-weight="700" fill="#334155">${COLUMNS[c][2]}</text>`);
}
for (let r = 0; r < CIRCUITS.length; r++) {
  const [rel, label] = CIRCUITS[r];
  const abs = path.join(EXAMPLES, rel);
  const slug = slugFor(rel);
  const y = HEADER_H + 8 + r * (CELL_H + PAD);
  parts.push(`<text x="${PAD}" y="${y + 26}" font-family="DejaVu Sans, sans-serif" font-size="16" font-weight="700" fill="#0f172a">${label}</text>`);
  for (let c = 0; c < cols; c++) {
    const cell = COLUMNS[c];
    const row = rows.find(x => x.file === rel && x.engine === cell[0] && (cell[1] == null || x.mode === cell[1]));
    const src = svgFor(cell, rel, abs, slug, row);
    const svg = src.svg || errorTile(src.error || 'no image');
    let png;
    try { png = tilePng(svg); } catch (e) { png = tilePng(errorTile(`rasterise: ${e.message}`)); }
    const x = PAD + ROW_LABEL_W + c * (CELL_W + PAD);
    const b64 = png.toString('base64');
    parts.push(`<rect x="${x}" y="${y}" width="${CELL_W}" height="${CELL_H}" fill="#ffffff" stroke="#cbd5e1"/>`);
    parts.push(`<image x="${x + 4}" y="${y + 4}" width="${CELL_W - 8}" height="${CELL_H - 8}" preserveAspectRatio="xMidYMid meet" href="data:image/png;base64,${b64}"/>`);
  }
}
parts.push('</svg>');
const master = parts.join('\n');
const resvg = new Resvg(master, { background: '#f5f1ed', font: { loadSystemFonts: true, defaultFontFamily: 'DejaVu Sans' } });
writeFileSync(OUT, resvg.render().asPng());
writeFileSync(path.join(ART, 'contact-sheet.svg'), master);
console.log('wrote', OUT);
