#!/usr/bin/env node
/** Persistent tscircuit worker: one JSON job per stdin line, one result line.
 *  Imports @tscircuit/core once and renders circuits sequentially. */
import { readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';

const CORE = process.env.TSCIRCUIT_CORE ||
  '/mnt/volume1/tools/schem-baselines/tscircuit/node_modules/@tscircuit/core/dist/index.js';
// Keep stdout clean for the protocol.
const out = (obj) => process.stdout.write(JSON.stringify(obj) + '\n');
const logToErr = (...args) => console.error(...args);
console.log = logToErr;
console.warn = logToErr;

let core;
try {
  core = await import(pathToFileURL(CORE).href);
} catch (e) {
  out({ ready: false, error: `import: ${e.message}` });
  process.exit(1);
}
const { Circuit, Board, Chip, Trace } = core;
const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
out({ ready: true });
for await (const line of rl) {
  if (!line.trim()) continue;
  let job;
  try { job = JSON.parse(line); } catch { continue; }
  const t0 = Date.now();
  try {
    const spec = JSON.parse(readFileSync(job.spec, 'utf8'));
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
    writeFileSync(job.out, JSON.stringify(cj));
    out({ id: job.id, ok: true, ms: Date.now() - t0 });
  } catch (e) {
    out({ id: job.id, ok: false, ms: Date.now() - t0, error: String(e && e.message || e).slice(0, 800) });
  }
}
