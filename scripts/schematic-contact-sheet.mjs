#!/usr/bin/env node
/**
 * Visual check: render sheets side by side, the current projection against
 * the same projection with other options (a switch turned off), into one
 * HTML page, and PNG pairs when rsvg-convert is installed (no browser).
 * The defect counts cannot see orientation, balance or textbook shape; a
 * person or a vision-capable reviewer looks at these. Sampling, not a gate.
 *
 * Usage:
 *   node scripts/schematic-contact-sheet.mjs --files a.json,b.json --out DIR
 *        [--compare '{"noIdioms":true}'] [--dir EXAMPLES]
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const dir = opt('--dir', process.env.EXAMPLES_DIR);
const out = opt('--out', null);
const files = opt('--files', '').split(',').filter(Boolean);
if (!dir || !out || !files.length) {
  console.error('usage: --files a.json,b.json --out DIR [--compare JSON] [--dir EXAMPLES]');
  process.exit(2);
}
const compare = opt('--compare', null);
mkdirSync(out, { recursive: true });

await import(path.join(ROOT, 'test', '_setup.js'));
const { Circuit, resetIds } = await import(path.join(ROOT, 'src', 'model', 'circuit.js'));
const { renderSchematicSvg } = await import(path.join(ROOT, 'src', 'model', 'schematic-svg.js'));
const { projectSchematic } = await import(path.join(ROOT, 'src', 'model', 'schematic-projection.js'));
const { scoreSchematic, DEFECT_KEYS } = await import(path.join(ROOT, 'src', 'model', 'schematic-score.js'));

let rsvg = true;
try { execFileSync('rsvg-convert', ['--version'], { stdio: 'ignore' }); } catch { rsvg = false; }

const draw = (file, projection) => {
  resetIds();
  const c = Circuit.fromJSON(JSON.parse(readFileSync(path.join(dir, file), 'utf8')));
  const m = scoreSchematic(projectSchematic(c.parts, c.resolvedNets, projection));
  const defects = DEFECT_KEYS.reduce((a, k) => a + (m[k] || 0), 0);
  return { svg: renderSchematicSvg({ parts: c.parts, nets: c.resolvedNets }, { projection }).svg, defects };
};

const cols = [['current', {}], ...(compare ? [[`with ${compare}`, JSON.parse(compare)]] : [])];
const rows = [];
for (const file of files) {
  const slug = file.replace(/[/.]/g, '_');
  const cells = cols.map(([name, projection], i) => {
    const { svg, defects } = draw(file, projection);
    const svgFile = `${slug}.${i}.svg`;
    writeFileSync(path.join(out, svgFile), svg);
    if (rsvg) execFileSync('rsvg-convert', ['-b', 'white', '-z', '1.2', path.join(out, svgFile), '-o', path.join(out, `${slug}.${i}.png`)]);
    return { name, svgFile, defects };
  });
  rows.push({ file, cells });
  console.log(`${file}  ${cells.map(c => `${c.name}: ${c.defects}`).join('  ')}`);
}
const esc = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);
writeFileSync(path.join(out, 'index.html'), `<!DOCTYPE html><meta charset="utf-8"><title>schematic contact sheet</title>
<style>body{font:13px system-ui;margin:16px}td{vertical-align:top;padding:6px;border-top:1px solid #ccc}img{max-width:46vw;background:#fff}</style>
<table>${rows.map(r => `<tr><td colspan="${cols.length}"><b>${esc(r.file)}</b></td></tr><tr>${r.cells.map(c =>
  `<td>${esc(c.name)}: ${c.defects} defects<br><img src="${esc(c.svgFile)}"></td>`).join('')}</tr>`).join('')}</table>`);
console.log(`wrote ${path.join(out, 'index.html')}${rsvg ? ' and PNGs' : ''}`);
