#!/usr/bin/env node
/**
 * Our circuit -> yosys JSON for netlistsvg with its analog.svg skin.
 * Two-terminal primitives map to the skin's vertical symbols (r_v, c_v, l_v,
 * v, i, d_v, d_led_v), npn/pnp to q_npn/q_pnp; every multi-pin part/MCU is the
 * skin's `generic` box (left pins input, right pins output; ELK stacks the
 * generic template's ports). Supply-port labels become vcc/gnd cells.
 * `plan` maps Yosys cell/port/bit names back to our part/pin/net ids.
 */
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSource, sourceMeta, cliArgs } from './common.mjs';
import { paramsOf, valueFor } from './part-values.mjs';

const safe = (s, fb = 'x') => {
  let t = String(s).replace(/[^A-Za-z0-9_]/g, '_');
  if (!t) t = fb;
  if (/^\d/.test(t)) t = 'n_' + t;
  return t;
};

const TWO = {
  resistor: { type: 'r_v', pids: ['A', 'B'], map: { a: 'A', b: 'B' }, def: ['A', 'B'] },
  ldr: { type: 'r_v', pids: ['A', 'B'], map: { a: 'A', b: 'B' }, def: ['A', 'B'] },
  ntc: { type: 'r_v', pids: ['A', 'B'], map: { a: 'A', b: 'B' }, def: ['A', 'B'] },
  capacitor: { type: 'c_v', pids: ['A', 'B'], map: { a: 'A', b: 'B' }, def: ['A', 'B'] },
  polarized_cap: { type: 'c_v', pids: ['A', 'B'], map: { pos: 'A', neg: 'B' }, def: ['A', 'B'] },
  inductor: { type: 'l_v', pids: ['A', 'B'], map: { a: 'A', b: 'B' }, def: ['A', 'B'] },
  diode: { type: 'd_v', pids: ['+', '-'], map: { anode: '+', cathode: '-' }, def: ['+', '-'] },
  led: { type: 'd_led_v', pids: ['+', '-'], map: { anode: '+', cathode: '-' }, def: ['+', '-'] },
  zener: { type: 'd_v', pids: ['+', '-'], map: { anode: '+', cathode: '-' }, def: ['+', '-'] },
  vsource: { type: 'v', pids: ['+', '-'], map: { pos: '+', neg: '-' }, def: ['+', '-'] },
  battery: { type: 'v', pids: ['+', '-'], map: { pos: '+', neg: '-' }, def: ['+', '-'] },
  isource: { type: 'i', pids: ['+', '-'], map: { pos: '+', neg: '-' }, def: ['+', '-'] },
  npn: { type: 'q_npn', pids: ['C', 'B', 'E'], map: { collector: 'C', base: 'B', emitter: 'E' }, def: ['C', 'B', 'E'] },
  pnp: { type: 'q_pnp', pids: ['C', 'B', 'E'], map: { collector: 'C', base: 'B', emitter: 'E' }, def: ['C', 'B', 'E'] },
};

export function buildNetlistSvgInput(src) {
  const meta = sourceMeta(src);
  const netIds = new Set();
  for (const sym of meta.symbols.values()) for (const p of sym.pins) if (p.netId != null) netIds.add(p.netId);
  const sortedNets = [...netIds].sort();
  const bitByNet = new Map();
  const bitToNetId = {};
  sortedNets.forEach((netId, i) => {
    const bit = i + 1;
    bitByNet.set(netId, bit);
    bitToNetId[bit] = netId;
  });
  const cells = {};
  const plan = { cells: {}, power: {}, bitByNet: {}, bitToNetId, kindOf: {} };
  for (const [n, b] of bitByNet) plan.bitByNet[n] = b;
  let ci = 0;
  const partIds = [...meta.symbols.keys()].sort();
  for (const partId of partIds) {
    const sym = meta.symbols.get(partId);
    const pins = sym.pins;
    const def = TWO[sym.kind];
    let type = 'generic', portKeyFor = null, pidToOur = {};
    let useDef = def && pins.length === def.pids.length && pins.every(p => def.map[p.name]);
    if (useDef) {
      type = def.type;
      portKeyFor = (p) => def.map[p.name];
      for (const p of pins) pidToOur[portKeyFor(p)] = p;
    } else {
      // generic box: assign p0.. in pin order; input on left/top, output on right/bottom
      portKeyFor = (p, i) => `p${i}`;
      pins.forEach((p, i) => { pidToOur[`p${i}`] = p; });
    }
    const cellName = `c${ci++}_${safe(partId)}`;
    const connections = {};
    const port_directions = {};
    const portMap = {};
    pins.forEach((p, i) => {
      if (p.netId == null) return;
      const bit = bitByNet.get(p.netId);
      if (bit == null) return;
      const key = useDef ? portKeyFor(p) : `p${i}`;
      connections[key] = [bit];
      if (useDef) {
        // vertical analog skin: top pins are inputs, bottom/left/right handled below
        port_directions[key] = (key === 'B' || key === '-') ? 'output' : (key === 'E' ? 'output' : (key === 'C' || key === '+' || key === 'A') ? 'input' : (p.side === 'bottom' ? 'output' : 'input'));
      } else {
        const sd = p.side || (i < Math.ceil(pins.length / 2) ? 'left' : 'right');
        port_directions[key] = (sd === 'left' || sd === 'top') ? 'input' : 'output';
      }
      portMap[key] = { pinName: p.name, netId: p.netId };
    });
    if (Object.keys(connections).length === 0) continue;
    const vals = valueFor(sym.kind, paramsOf(src, partId));
    cells[cellName] = {
      type,
      port_directions,
      connections,
      attributes: { ref: partId, value: vals.display || sym.kind },
    };
    plan.cells[cellName] = { partId, kind: sym.kind, type, useDef, portMap };
    plan.kindOf[partId] = sym.kind;
  }
  // Supply port labels -> vcc / gnd cells.
  let pi = 0;
  const seenPortInstances = {};
  for (const l of src.proj.netLabels || []) {
    if (!l.port || l.netId == null) continue;
    const bit = bitByNet.get(l.netId);
    if (bit == null) continue;
    const type = l.port === 'gnd' ? 'gnd' : 'vcc';
    const cellName = `pw${pi++}_${type}`;
    cells[cellName] = {
      type,
      port_directions: { A: type === 'vcc' ? 'output' : 'input' },
      connections: { A: [bit] },
      attributes: { name: l.text || type.toUpperCase(), value: l.text || type.toUpperCase(), ref: l.text || type.toUpperCase() },
    };
    plan.power[cellName] = { netId: l.netId, port: l.port, text: l.text || type.toUpperCase() };
  }
  const json = { modules: { top: { ports: {}, cells, netNames: {} } } };
  return { json, plan };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { positional, opts } = cliArgs();
  const file = positional[0];
  if (!file) throw new Error('usage: node scripts/baselines/to-netlistsvg.mjs <circuit.json> [--out FILE]');
  const out = opts.out || file.replace(/\.json$/i, '.yosys.json');
  const { json, plan } = buildNetlistSvgInput(loadSource(file));
  writeFileSync(out, JSON.stringify(json, null, 1));
  writeFileSync(out + '.plan.json', JSON.stringify(plan, null, 1));
  console.log(`wrote ${out}: ${Object.keys(json.modules.top.cells).length} cells`);
}
