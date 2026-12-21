#!/usr/bin/env node
/** Persistent worker for @tscircuit/schematic-trace-solver alone. */
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
const SOLVER = process.env.TSCHEMATIC_TRACE_SOLVER ||
  '/mnt/volume1/tools/schem-baselines/tscircuit/node_modules/@tscircuit/schematic-trace-solver/dist/index.js';
const out = (o) => process.stdout.write(JSON.stringify(o) + '\n');
console.log = (...a) => console.error(...a);
console.warn = (...a) => console.error(...a);
let mod;
try { mod = await import(pathToFileURL(SOLVER).href); }
catch (e) { out({ ready: false, error: `import: ${e.message}` }); process.exit(1); }
const { SchematicTracePipelineSolver } = mod;
const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
out({ ready: true });
for await (const line of rl) {
  if (!line.trim()) continue;
  let job; try { job = JSON.parse(line); } catch { continue; }
  const t0 = Date.now();
  try {
    const solver = new SchematicTracePipelineSolver(job.input);
    solver.solve();
    if (solver.failed) { out({ id: job.id, ok: false, ms: Date.now() - t0, error: `solver failed: ${solver.error || 'unknown'}` }); continue; }
    if (!solver.solved) { out({ id: job.id, ok: false, ms: Date.now() - t0, error: 'solver did not finish' }); continue; }
    const fin = solver.netLabelToTraceSolver?.getOutput?.() ?? {};
    out({
      id: job.id, ok: true, ms: Date.now() - t0,
      traces: fin.traces || [], netLabelPlacements: fin.netLabelPlacements || [],
      phases: Object.keys(solver.timeSpentOnPhase || {}).length,
      iterations: solver.iterations,
    });
  } catch (e) {
    out({ id: job.id, ok: false, ms: Date.now() - t0, error: String(e && e.message || e).slice(0, 800) });
  }
}
