#!/usr/bin/env node
/**
 * Idiom survey: which textbook subcircuits (src/model/schematic-idioms.js)
 * the corpus holds, and with --shape how many of their textbook relations
 * the current projection keeps (left/right, above/below between roles).
 * Report-only; the readability gate stays the judge of a change.
 *
 * Usage:
 *   node scripts/schematic-idioms.mjs [--dir EXAMPLES] [--shape] [--max-symbols N]
 *        [--files a.json,b.json] [--out rows.jsonl] [--show N] [--projection JSON]
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const dir = opt('--dir', process.env.EXAMPLES_DIR);
if (!dir) { console.error('--dir <examples> or EXAMPLES_DIR is required'); process.exit(2); }
const shape = args.includes('--shape');
const maxSymbols = Number(opt('--max-symbols', Infinity));
const show = Number(opt('--show', 10));
const projection = JSON.parse(opt('--projection', '{}'));

await import(path.join(ROOT, 'test', '_setup.js'));
const { Circuit, resetIds } = await import(path.join(ROOT, 'src', 'model', 'circuit.js'));
const { projectSchematic } = await import(path.join(ROOT, 'src', 'model', 'schematic-projection.js'));
const { findIdioms, idiomShape } = await import(path.join(ROOT, 'src', 'model', 'schematic-idioms.js'));
const { splitUnits } = await import(path.join(ROOT, 'src', 'model', 'schematic-units.js'));

function* circuitFiles(d) {
  for (const name of readdirSync(d)) {
    const p = path.join(d, name);
    if (statSync(p).isDirectory()) yield* circuitFiles(p);
    else if (/^circuit(?:[.-][^/]*)?\.json$/i.test(name)) yield p;
  }
}

export function supplyOf(parts, nets) {
  const kind = new Map(parts.map(p => [p.id, p.kind]));
  const out = new Map();
  for (const n of nets) {
    for (const t of n.terminals) {
      const k = kind.get(t.part);
      if (k === 'vcc' || ((k === 'vsource' || k === 'battery') && /^(pos|plus|\+)$/i.test(t.terminal))) out.set(n.id, 'vcc');
      if (k === 'gnd' || k === 'earth' || ((k === 'vsource' || k === 'battery') && /^(neg|minus|-)$/i.test(t.terminal))) out.set(n.id, 'gnd');
    }
  }
  return (id) => out.get(id) ?? null;
}

const files = opt('--files', null)?.split(',').map(f => path.join(dir, f)) ?? [...circuitFiles(dir)];
const rows = [];
const byIdiom = {};
let agree = 0, n = 0;
for (const file of files) {
  try {
    resetIds?.();
    const c = Circuit.fromJSON(JSON.parse(readFileSync(file, 'utf8')));
    const parts = c.parts.filter(p => p.kind !== 'breadboard' && p.kind !== 'meter');
    if (parts.length > maxSymbols) continue;
    // op-amp stages are recognised on the units (stage 11t), as the
    // projection sees them
    const split = splitUnits(parts, c.resolvedNets);
    const [ps, ns] = split ? [split.parts, split.nets] : [parts, c.resolvedNets];
    const found = findIdioms(ps, ns, supplyOf(ps, ns));
    if (!found.length) continue;
    const row = {file: path.relative(dir, file), idioms: found.map(f => f.idiom)};
    for (const f of found) byIdiom[f.idiom] = (byIdiom[f.idiom] ?? 0) + 1;
    if (shape) {
      const proj = projectSchematic(c.parts, c.resolvedNets, projection);
      const pos = new Map(proj.symbols.map(s => [s.id, {x: s.x, y: s.y}]));
      // a chip the cost kept whole stands where its units would
      for (const f of found) for (const id of Object.values(f.roles)) {
        if (!pos.has(id) && String(id).includes(':')) { const chip = pos.get(String(id).split(':')[0]); if (chip) pos.set(id, chip); }
      }
      const s = idiomShape(found, pos);
      Object.assign(row, s);
      agree += s.agree; n += s.n;
    }
    rows.push(row);
  } catch (e) {
    console.error(`${path.relative(dir, file)}: ${String(e?.message ?? e).slice(0, 100)}`);
  }
}
const out = opt('--out', null);
if (out) writeFileSync(out, rows.map(r => JSON.stringify(r)).join('\n') + '\n');
console.log(`sheets with idioms: ${rows.length} of ${files.length}`);
console.log(Object.entries(byIdiom).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', '));
if (shape) {
  console.log(`idiom shape kept: ${agree}/${n} (${n ? (100 * agree / n).toFixed(1) : '-'}%)`);
  for (const r of rows.filter(r => r.n && r.agree < r.n).sort((a, b) => (a.agree / a.n) - (b.agree / b.n)).slice(0, show)) {
    console.log(`  ${r.agree}/${r.n} ${r.file}  ${r.miss.join(' ')}`);
  }
}
