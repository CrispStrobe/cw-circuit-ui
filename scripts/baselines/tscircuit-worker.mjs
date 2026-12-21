#!/usr/bin/env node
/**
 * Child-process worker: read a tscircuit spec JSON, run @tscircuit/core
 * (installed out of tree under /mnt/volume1/tools/schem-baselines/tscircuit),
 * and write the raw circuit-json array. One process per circuit so failures
 * and memory cannot leak between rows.
 *
 * Usage: node scripts/baselines/tscircuit-worker.mjs <spec.json> <out-circuit-json>
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const CORE = process.env.TSCIRCUIT_CORE ||
  '/mnt/volume1/tools/schem-baselines/tscircuit/node_modules/@tscircuit/core/dist/index.js';

const [specFile, outFile] = process.argv.slice(2);
if (!specFile || !outFile) {
  console.error('usage: tscircuit-worker.mjs <spec.json> <out.json>');
  process.exit(2);
}
const spec = JSON.parse(readFileSync(specFile, 'utf8'));
const { Circuit, Board, Chip, Trace } = await import(pathToFileURL(CORE).href);
const circuit = new Circuit();
const board = new Board({ width: '120mm', height: '100mm' });
circuit.add(board);
for (const c of spec.components) {
  const pinLabels = Object.fromEntries(c.pins.map((p, i) => [i + 1, p.name]));
  board.add(new Chip({ name: c.name, pinLabels }));
}
for (const t of spec.traces) {
  board.add(new Trace({
    from: `${t.from.component}.pin${t.from.pin}`,
    to: `${t.to.component}.pin${t.to.pin}`,
  }));
}
await circuit.renderUntilSettled();
const cj = circuit.getCircuitJson();
writeFileSync(outFile, JSON.stringify(cj));
process.exit(0);
