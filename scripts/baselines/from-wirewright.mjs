#!/usr/bin/env node
/**
 * wirewright LTspice .asc -> our projection shape.
 * Parses SYMBOL/SYMATTR InstName/WIRE/FLAG. Symbol pin offsets are the
 * wirewright built-in .asy table, rotated/mirrored per orientation, scaled
 * by 18/16 px per LTspice grid unit so one grid step matches our 18 px pin
 * pitch. Signal FLAGs become net labels (text = flag name); flags on our
 * supply-port nets become port labels. Parts missing from the .asc (e.g.
 * dropped subcircuit instances) are simply not present in the projection;
 * the runner reports an error row unless every source part was rendered.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSource, sourceMeta, normalizeSheet, recoverNets, groupWiresByNet, cliArgs } from './common.mjs';
import { buildSpice } from './to-spice.mjs';
export const LT_SCALE = 18 / 16;

const GEOM = {
  res: { pins: { '1': [16, 16], '2': [16, 96] }, map: { '1': 0, '2': 1 } },
  ind: { pins: { '1': [16, 16], '2': [16, 96] }, map: { '1': 0, '2': 1 } },
  cap: { pins: { '1': [16, 0], '2': [16, 64] }, map: { '1': 0, '2': 1 } },
  polcap: { pins: { '1': [16, 0], '2': [16, 64] }, map: { '1': 0, '2': 1 } },
  diode: { pins: { A: [16, 0], K: [16, 64] }, map: { A: 0, K: 1 } },
  voltage: { pins: { '+': [0, 16], '-': [0, 96] }, map: { '+': 0, '-': 1 } },
  current: { pins: { '+': [0, 0], '-': [0, 80] }, map: { '+': 0, '-': 1 } },
  bv: { pins: { '+': [0, 16], '-': [0, 96] }, map: { '+': 0, '-': 1 } },
  bi: { pins: { '+': [0, 0], '-': [0, 80] }, map: { '+': 0, '-': 1 } },
  npn: { pins: { C: [64, 0], B: [0, 48], E: [64, 96] }, map: { C: 0, B: 1, E: 2 }, generic: true },
  pnp: { pins: { C: [64, 0], B: [0, 48], E: [64, 96] }, map: { C: 0, B: 1, E: 2 }, generic: true },
  nmos: { pins: { D: [48, 0], G: [0, 80], S: [48, 96] }, map: { D: 0, G: 1, S: 2 }, generic: true },
  pmos: { pins: { D: [48, 0], G: [0, 80], S: [48, 96] }, map: { D: 0, G: 1, S: 2 }, generic: true },
  opamp: { pins: { invin: [-32, 48], noninvin: [-32, 80], out: [32, 64] }, map: { invin: 0, noninvin: 1, out: 2 }, generic: true },
  'OpAmps/opamp2': { pins: { 'In+': [-32, 80], 'In-': [-32, 48], 'V+': [0, 32], 'V-': [0, 96], OUT: [32, 64] }, map: { 'In+': 0, 'In-': 1, 'V+': 2, 'V-': 3, OUT: 4 }, generic: true },
  sw: { pins: { A: [0, 16], B: [0, 96], 'NC+': [-48, 80], 'NC-': [-48, 32] }, map: { A: 0, B: 1, 'NC+': 2, 'NC-': 3 }, generic: true },
};
function rotateOffset(dx, dy, ori) {
  switch (ori) {
    case 'R0': return [dx, dy];
    case 'R90': return [-dy, dx];
    case 'R180': return [-dx, -dy];
    case 'R270': return [dy, -dx];
    case 'M0': return [-dx, dy];
    case 'M90': return [-dy, -dx];
    case 'M180': return [dx, -dy];
    case 'M270': return [dy, dx];
    default: return [dx, dy];
  }
}
const unquote = (s) => s.replace(/^"(.*)"$/, '$1');

export function fromWirewrightAsc(asc, src) {
  const meta = sourceMeta(src);
  const sp = buildSpice(src).mapping;
  const nodeToNet = sp.netByNode;
  const symbols = [];
  const rawPins = [];
  const rawLabels = [];
  const rawEdges = [];
  const lines = asc.split(/\r?\n/);
  let i = 0;
  let renderedInsts = new Set();
  while (i < lines.length) {
    const line = lines[i].trim();
    i++;
    if (!line) continue;
    const tok = line.split(/\s+/);
    if (tok[0] === 'SYMBOL') {
      const symType = tok[1], x = Number(tok[2]), y = Number(tok[3]), ori = tok[4] || 'R0';
      let instName = null, value = null;
      while (i < lines.length) {
        const l = lines[i].trim();
        if (!/^SYMATTR\b/.test(l)) break;
        const m = l.match(/^SYMATTR\s+(\S+)\s+(.*)$/);
        if (m) {
          if (m[1] === 'InstName') instName = unquote(m[2].trim());
          else if (m[1] === 'Value') value = unquote(m[2].trim());
        }
        i++;
      }
      const geom = GEOM[symType];
      const pm = instName ? sp.partByRef[instName] : null;
      if (!geom || !pm) continue;
      renderedInsts.add(pm.partId);
      const orig = meta.symbols.get(pm.partId);
      if (!orig) continue;
      const pins = [];
      for (const [pname, [dx, dy]] of Object.entries(geom.pins)) {
        const [rx, ry] = rotateOffset(dx, dy, ori);
        const idx = geom.map[pname];
        const pmPin = pm.pins[idx];
        if (!pmPin) continue;
        const px = (x + rx) * LT_SCALE, py = (y + ry) * LT_SCALE;
        const netId = nodeToNet[pmPin.node] ?? null;
        const ourName = orig.pins[idx]?.name ?? pmPin.name;
        pins.push({ name: ourName, x: px, y: py, netId, side: ry < 0 ? 'top' : ry > 0 ? 'bottom' : (rx < 0 ? 'left' : 'right') });
        rawPins.push({ x: px, y: py, netId });
      }
      const xs = pins.map(p => p.x), ys = pins.map(p => p.y);
      const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
      const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
      symbols.push({
        id: pm.partId, kind: orig.kind, x: cx, y: cy, pins,
        generic: !!geom.generic,
        ...(geom.generic ? { pinsPerSide: Math.max(1, Math.ceil(pins.length / 2)) } : {}),
        label: pm.partId,
      });
    } else if (tok[0] === 'WIRE') {
      const [x1, y1, x2, y2] = tok.slice(1, 5).map(Number);
      if ([x1, y1, x2, y2].every(Number.isFinite)) {
        rawEdges.push({ a: { x: x1 * LT_SCALE, y: y1 * LT_SCALE }, b: { x: x2 * LT_SCALE, y: y2 * LT_SCALE } });
      }
    } else if (tok[0] === 'FLAG') {
      const x = Number(tok[1]) * LT_SCALE, y = Number(tok[2]) * LT_SCALE;
      const netName = unquote(tok.slice(3).join(' '));
      const netId = nodeToNet[netName] ?? null;
      const port = netId != null ? meta.portByNet.get(netId) : null;
      const text = port ? port.text : netName;
      const lab = {
        netId, text, gx: x, gy: y, x1: x, y1: y, x2: x, y2: y, x, y, anchor: 'middle',
        ...(port ? { port: port.port } : {}),
      };
      rawLabels.push(lab);
      rawPins.push({ x, y, netId });
    }
  }
  const rec = recoverNets({ pins: rawPins, segments: rawEdges, labels: rawLabels });
  const edges = rawEdges.map((e, i) => ({ ...e, netId: rec.segNet[i] }));
  const wires = groupWiresByNet(edges);
  const netLabels = rawLabels.map(l => {
    const { gx, gy, ...rest } = l;
    return { ...rest, netId: l.resolvedNetId || l.netId };
  });
  return { proj: normalizeSheet({ symbols, wires, netLabels, junctions: [] }, 20), renderedInsts };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { positional, opts } = cliArgs();
  const ascFile = positional[0], circuit = opts.circuit;
  if (!ascFile || !circuit) throw new Error('usage: node scripts/baselines/from-wirewright.mjs <out.asc> --circuit <circuit.json> [--out FILE]');
  const src = loadSource(circuit);
  const out = opts.out || ascFile.replace(/\.asc$/i, '.projection.json');
  const { proj } = fromWirewrightAsc(readFileSync(ascFile, 'utf8'), src);
  writeFileSync(out, JSON.stringify(proj, null, 1));
  console.log(`wrote ${out}: ${proj.symbols.length} symbols, ${proj.wires.length} wire nets, ${proj.netLabels.length} labels`);
}
