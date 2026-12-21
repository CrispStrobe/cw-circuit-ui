#!/usr/bin/env node
/** Persistent batch worker for fair tscircuit circuits: JSON lines on stdin,
 *  one JSON result per line. Imports @tscircuit/core once. */
import { readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';

const CORE = process.env.TSCIRCUIT_CORE ||
  '/mnt/volume1/tools/schem-baselines/tscircuit/node_modules/@tscircuit/core/dist/index.js';
const out = (obj) => process.stdout.write(JSON.stringify(obj) + '\n');
console.log = (...a) => console.error(...a);
console.warn = (...a) => console.error(...a);
let core;
try { core = await import(pathToFileURL(CORE).href); }
catch (e) { out({ ready: false, error: `import: ${e.message}` }); process.exit(1); }
const { Circuit, Board, Resistor, Capacitor, Led, Diode, Transistor, PushButton, Switch,
  Potentiometer, Battery, VoltageSource, Inductor, Chip, Trace } = core;

const MODE_PROPS = {
  default: {},
  'match-adapt': { schLayout: { matchAdapt: true } },
  grid: { schLayout: { grid: true } },
  flex: { schLayout: { flex: true } },
  relative: { schLayout: { layoutMode: 'relative' } },
};
const CTOR = { resistor: Resistor, capacitor: Capacitor, led: Led, diode: Diode,
  transistor: Transistor, pushbutton: PushButton, switch: Switch,
  potentiometer: Potentiometer, battery: Battery, voltagesource: VoltageSource,
  inductor: Inductor, chip: Chip };

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
out({ ready: true });
for await (const line of rl) {
  if (!line.trim()) continue;
  let job;
  try { job = JSON.parse(line); } catch { continue; }
  const t0 = Date.now();
  try {
    const spec = JSON.parse(readFileSync(job.spec, 'utf8'));
    const boardProps = { width: '120mm', height: '100mm', ...(MODE_PROPS[job.mode] || {}) };
    const circuit = new Circuit();
    const board = new Board(boardProps);
    circuit.add(board);
    for (const c of spec.components) {
      const Ctor = CTOR[c.type];
      if (!Ctor) throw new Error(`unknown tscircuit component type ${c.type} for ${c.id}`);
      const props = { name: c.name, ...c.props };
      if (c.pinLabels) props.pinLabels = c.pinLabels;
      board.add(new Ctor(props));
    }
    for (const t of spec.traces) board.add(new Trace({ from: t.from, to: t.to }));
    await circuit.renderUntilSettled();
    const cj = circuit.getCircuitJson();
    writeFileSync(job.out, JSON.stringify(cj));
    out({ id: job.id, ok: true, ms: Date.now() - t0 });
  } catch (e) {
    out({ id: job.id, ok: false, ms: Date.now() - t0, error: String(e && e.message || e).slice(0, 800) });
  }
}
