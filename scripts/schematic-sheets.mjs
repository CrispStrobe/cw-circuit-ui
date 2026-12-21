#!/usr/bin/env node
/**
 * Score named sheets of the example corpus with the readability scorer, one
 * line each: file, defects, the non-zero classes, projection time. The quick
 * loop between edits; the gate (scripts/schematic-gate.sh) is the verdict.
 *
 *   EXAMPLES_DIR=<corpus> node scripts/schematic-sheets.mjs pc118-eight-bit-machine/circuit.json ...
 *   EXAMPLES_DIR=<corpus> node scripts/schematic-sheets.mjs --from rows.jsonl --where 'r.symbols < 60 && r.islands'
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { examplesDir, loadCircuit } from './golden-check.mjs';
import { scoreSchematic, DEFECT_KEYS } from './schematic-readability.mjs';

const args = process.argv.slice(2);
let files = args.filter(a => !a.startsWith('--'));
const from = args.indexOf('--from');
if (from >= 0) {
  const where = args.indexOf('--where') >= 0 ? args[args.indexOf('--where') + 1] : 'r.defects';
  const pick = new Function('r', `return (${where});`);
  files = readFileSync(args[from + 1], 'utf8').trim().split('\n').map(l => JSON.parse(l)).filter(pick).map(r => r.file);
}
const dir = examplesDir();
let total = 0;
for (const f of files) {
  const t = Date.now();
  const { proj } = loadCircuit(path.join(dir, f));
  const m = scoreSchematic(proj);
  const d = DEFECT_KEYS.reduce((a, k) => a + m[k], 0);
  total += d;
  console.log(f, d, DEFECT_KEYS.filter(k => m[k]).map(k => `${k}=${m[k]}`).join(' '), `${Date.now() - t}ms`);
}
if (files.length > 1) console.log('total', total, 'over', files.length, 'sheets');
