#!/usr/bin/env node
/** Persistent NetlistDraw worker: JSON jobs on stdin, one result per line. */
import { readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';

const CORE = process.env.NETLISTDRAW_CORE ||
  '/mnt/volume1/tools/schem-baselines/more/NetlistDraw/packages/core/dist/index.js';
const out = (obj) => process.stdout.write(JSON.stringify(obj) + '\n');
console.log = (...a) => console.error(...a);
console.warn = (...a) => console.error(...a);
let core;
try { core = await import(pathToFileURL(CORE).href); }
catch (e) { out({ ready: false, error: `import: ${e.message}` }); process.exit(1); }
const { generateSchematic } = core;
const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
out({ ready: true });
for await (const line of rl) {
  if (!line.trim()) continue;
  let job; try { job = JSON.parse(line); } catch { continue; }
  const t0 = Date.now();
  try {
    const text = readFileSync(job.spice, 'utf8');
    const r = await generateSchematic(text, {
      format: 'spice',
      layout: { engine: job.engine || 'auto', rails: 'auto' },
      output: job.svgFile ? { format: 'svg' } : undefined,
    });
    if (job.svgFile && r.svg) writeFileSync(job.svgFile, r.svg);
    const scene = r.scene;
    const slim = {
      title: scene.title,
      layoutEngine: r.layout?.engine ?? null,
      structures: r.layout?.structures?.length ?? 0,
      stats: r.stats,
      diagnostics: (r.diagnostics || []).map(d => ({ severity: d.severity || d.sev, code: d.code, message: d.message })),
      positions: scene.positions,
      orientations: scene.orientations || {},
      namedNets: [...scene.namedNets.entries()],
      nodes: scene.nodes.map(n => ({
        key: n.key, kind: n.kind, size: n.size,
        device: n.device ? { id: n.device.id, instanceName: n.device.instanceName, kind: n.device.kind, terminals: n.device.terminals } : undefined,
        template: n.template ? { type: n.template.type, pins: n.template.pins } : undefined,
        label: n.label, powerKind: n.powerKind, blockName: n.blockName,
        blockPorts: n.blockPorts, terminals: n.terminals,
      })),
      wires: [...scene.wires.entries()].map(([netId, w]) => ({ netId, polylines: w.polylines, junctions: w.junctions })),
    };
    writeFileSync(job.out, JSON.stringify(slim));
    out({ id: job.id, ok: r.ok, ms: Date.now() - t0, layoutEngine: slim.layoutEngine, diagnostics: slim.diagnostics.filter(d => d.severity === 'error').slice(0, 3) });
  } catch (e) {
    out({ id: job.id, ok: false, ms: Date.now() - t0, error: String(e && e.message || e).slice(0, 800) });
  }
}
