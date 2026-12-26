/**
 * Deterministic LaTeX/circuitikz schematic document exporter.
 *
 * The schematic projection owns placement, routing and the visible terminal
 * set.  This writer only translates that projection: it does not infer a
 * second netlist or invent a second layout.  A small conservative set of
 * two-pin parts uses native circuitikz bipoles; every other projected part is
 * rendered completely as a labelled box with one labelled stub per pin.
 *
 * Multi-unit chips are exported as the app draws them (stage 11t): each
 * op-amp unit is a circuitikz `op amp` node and each gate unit a logic port
 * node, named U1A, U1B (the projection's labels); a gate chip's supply and
 * unused sections are the rest box `U1P`.  A short stub joins every node
 * anchor to the projected pin, so the projection's wires land exactly where
 * they do in the app whatever circuitikz's own anchor geometry is.
 *
 * @module
 */

import { projectSchematic } from '../schematic-projection.js';
import { netsFromWires } from '../schematic-svg.js';
import { portShowsText, ALIASES } from '../schematic-symbols.js';

const SCALE = 30;
const INFRASTRUCTURE = new Set([
  'breadboard', 'breadboard_full', 'breadboard_half', 'breadboard_mini', 'meter',
]);

// Deliberately conservative: these names are stable circuitikz bipoles and
// the projection gives each of these instances exactly two connection points.
const BIPOLES = new Map([
  ['resistor', 'R'], ['ldr', 'R'], ['ntc', 'R'], ['fuse', 'R'],
  ['capacitor', 'C'], ['polarized_cap', 'C'], ['inductor', 'L'],
  ['diode', 'D'], ['zener', 'D'], ['led', 'leD'],
  ['vsource', 'V'], ['battery', 'battery1'], ['battery_aa', 'battery1'],
  ['battery_9v', 'battery1'], ['coin_cell', 'battery1'],
  ['button', 'nos'], ['switch', 'nos'],
]);

/** Escape text for a LaTeX argument without re-processing inserted macros. */
export function escapeTex(value) {
  const map = {
    '\\': '\\textbackslash{}', '{': '\\{', '}': '\\}', '$': '\\$', '&': '\\&',
    '#': '\\#', '%': '\\%', '_': '\\_', '^': '\\textasciicircum{}',
    '~': '\\textasciitilde{}', 'Ω': '\\ensuremath{\\Omega}', 'μ': '\\ensuremath{\\mu}',
    'µ': '\\ensuremath{\\mu}',
  };
  return String(value ?? '').replace(/[\\{}$&#%_^~Ωμµ]/g, ch => map[ch])
    .replace(/[\r\n\t]+/g, ' ');
}

const coord = value => {
  const n = Math.abs(value / SCALE) < 0.0005 ? 0 : value / SCALE;
  return Number(n.toFixed(3)).toString();
};
const point = (x, y) => `(${coord(x)},${coord(-y)})`;

function normalizeParts(parts, nets) {
  return parts.map(part => {
    if (Array.isArray(part.terminals) && part.terminals.length) return part;
    const terminals = [];
    for (const net of nets) for (const terminal of net.terminals || []) {
      if (terminal.part === part.id && !terminals.includes(terminal.terminal)) {
        terminals.push(terminal.terminal);
      }
    }
    return {...part, terminals};
  });
}

function selectedNets(circuit) {
  // A real Circuit has already resolved breadboard strips and seated leads.
  // netsFromWires cannot do that and is only the plain-document fallback.
  const resolved = circuit.resolvedNets;
  if (Array.isArray(resolved)) return resolved;
  if (Array.isArray(circuit.nets)) return circuit.nets;
  return netsFromWires(circuit.wires || []);
}

function partValue(symbol) {
  const p = symbol.params || {};
  for (const [key, suffix] of [
    ['ohms', ' ohm'], ['farads', ' F'], ['henrys', ' H'], ['volts', ' V'],
    ['voltage', ' V'],
  ]) {
    if (p[key] != null) return `${p[key]}${suffix}`;
  }
  return '';
}

function routeSegments(route) {
  if (route.segments) return route.segments;
  return [
    [{x: route.trunk.x, y: route.trunk.y1}, {x: route.trunk.x, y: route.trunk.y2}],
    ...(route.stubs || []),
  ];
}

function emitBox(symbol, out) {
  const perSide = Math.max(1, symbol.pinsPerSide || Math.ceil(symbol.pins.length / 2));
  const halfH = Math.max(20, ((perSide - 1) * 18) / 2 + 16);
  out.push(`\\draw ${point(symbol.x - 26, symbol.y - halfH)} rectangle `
    + `${point(symbol.x + 26, symbol.y + halfH)};`);
  out.push(`\\node[font=\\scriptsize,align=center] at ${point(symbol.x, symbol.y)} `
    + `{\\shortstack{${escapeTex(symbol.label || symbol.id)}\\\\${escapeTex(symbol.kind)}}};`);
  for (const pin of symbol.pins) {
    const edgeX = pin.side === 'left' ? symbol.x - 26 : symbol.x + 26;
    out.push(`\\draw ${point(edgeX, pin.y)} -- ${point(pin.x, pin.y)};`);
    const anchor = pin.side === 'left' ? 'west' : 'east';
    const labelX = pin.side === 'left' ? symbol.x - 22 : symbol.x + 22;
    out.push(`\\node[font=\\tiny,anchor=${anchor}] at ${point(labelX, pin.y)} `
      + `{${escapeTex(pin.name)}};`);
  }
}

// Op-amps and gates drawn as circuitikz nodes: the art each kind resolves to,
// the node, and the pin role (the art's terminal name: a unit pin's
// `display`, else its name) -> node anchor.
const OPAMP_ROLES = {
  inn: '-', inp: '+', out: 'out', '1_neg': '-', '1_pos': '+', '1_out': 'out', vcc: 'up', gnd: 'down',
};
const GATE_ROLES = {a: 'in 1', in0: 'in 1', b: 'in 2', in1: 'in 2', y: 'out', out: 'out'};
const NODES = {
  opamp: {node: 'op amp', roles: OPAMP_ROLES, first: '-'},
  opamp_pwr: {node: 'op amp', roles: OPAMP_ROLES, first: '-'},
  gate_and: {node: 'american and port', roles: GATE_ROLES, first: 'in 1'},
  gate_nand: {node: 'american nand port', roles: GATE_ROLES, first: 'in 1'},
  gate_or: {node: 'american or port', roles: GATE_ROLES, first: 'in 1'},
  gate_nor: {node: 'american nor port', roles: GATE_ROLES, first: 'in 1'},
  gate_xor: {node: 'american xor port', roles: GATE_ROLES, first: 'in 1'},
  gate_not: {node: 'american not port', roles: {a: 'in', in: 'in', y: 'out', out: 'out'}, first: null},
};
// circuitikz's tripoles are wider than the projection's 60 px between leads;
// scaled down, every anchor sits inside the pin span and the stubs run out
const NODE_SCALE = 0.7;

/**
 * The node a symbol is drawn as, with each pin's anchor, or null when it is
 * not an op-amp/gate the art reaches (it stays a labelled box).
 */
export function nativeNode(symbol) {
  if (symbol.generic) return null;
  const spec = NODES[ALIASES[symbol.kind] || symbol.kind];
  if (!spec) return null;
  const pins = (symbol.pins || []).map(pin => ({
    pin, anchor: spec.roles[String(pin.display ?? pin.name).toLowerCase()],
  }));
  if (!pins.length || pins.some(p => !p.anchor)) return null;
  if (new Set(pins.map(p => p.anchor)).size !== pins.length) return null;
  const out = pins.find(p => p.anchor === 'out');
  if (!out) return null;
  return {spec, pins, out};
}

/** TikZ name of a symbol's node: letters and digits only (U1A, u1A). */
function nodeName(symbol, used) {
  const base = String(symbol.label || symbol.id).replace(/[^A-Za-z0-9]/g, '') || 'U';
  let name = `bw${base}`;
  for (let i = 2; used.has(name); i++) name = `bw${base}x${i}`;
  used.add(name);
  return name;
}

/**
 * Draw an op-amp or gate as its circuitikz node, turned so its output faces
 * the projected output pin, mirrored when the first input (inverting / in 1)
 * lies on the other side, plus one orthogonal stub per pin.
 */
function emitNode(symbol, native, out, used) {
  const name = nodeName(symbol, used);
  // directions in TikZ coordinates (y up)
  const dx = native.out.pin.x - symbol.x, dy = -(native.out.pin.y - symbol.y);
  const horizontal = Math.abs(dx) >= Math.abs(dy);
  const angle = horizontal ? (dx >= 0 ? 0 : 180) : (dy >= 0 ? 90 : 270);
  const dir = {0: [1, 0], 90: [0, 1], 180: [-1, 0], 270: [0, -1]}[angle];
  const up = [-dir[1], dir[0]];   // the node's local +y
  const first = native.spec.first && native.pins.find(p => p.anchor === native.spec.first);
  const mirror = first
    && ((first.pin.x - symbol.x) * up[0] - (first.pin.y - symbol.y) * up[1]) < 0;
  const opts = [native.spec.node, `scale=${NODE_SCALE}`];
  if (angle) opts.push(`rotate=${angle}`);
  if (mirror) opts.push('yscale=-1');
  out.push(`\\draw ${point(symbol.x, symbol.y)} node[${opts.join(',')}] (${name}) {};`);
  // a stub leaves the pin across its lead, then runs along it into the anchor
  for (const {pin, anchor} of native.pins) {
    const along = Math.abs(pin.x - symbol.x) >= Math.abs(pin.y - symbol.y) ? '|-' : '-|';
    out.push(`\\draw ${point(pin.x, pin.y)} ${along} (${name}.${anchor});`);
    // a unit's pin carries the chip's terminal name (1a, 2_neg): which
    // section this unit is, as KiCad prints a unit's pin numbers
    if (symbol.part && pin.display != null && pin.display !== pin.name) {
      out.push(`\\node[font=\\tiny,anchor=${along === '|-' ? 'south' : 'west'}] at ${point(pin.x, pin.y)} `
        + `{${escapeTex(pin.name)}};`);
    }
  }
  const dyLabel = symbol.labelAt?.dy ?? -24;
  const dxLabel = symbol.labelAt?.dx ?? 0;
  out.push(`\\node[font=\\scriptsize] at ${point(symbol.x + dxLabel, symbol.y + dyLabel)} `
    + `{${escapeTex(symbol.label || symbol.id)}};`);
}

/**
 * Export a complete, independently compileable LaTeX document.
 *
 * @param {{parts?: Array, wires?: Array, nets?: Array, resolvedNets?: Array}} circuit
 * @param {{title?: string}} [opts]
 * @returns {{text:string, warnings:string[], substituted:string[], unsupported:string[]}}
 */
export function toCircuitikz(circuit, opts = {}) {
  const parts = circuit.parts || [];
  const nets = selectedNets(circuit);
  // the drawing the app shows, multi-unit chips per unit included
  const projection = projectSchematic(normalizeParts(parts, nets), nets);
  const substituted = [];
  const nodes = [];
  const unsupported = [];
  const omitted = parts.filter(p => INFRASTRUCTURE.has(p.kind))
    .map(p => `${p.id} (${p.kind})`).sort();

  const body = [];
  for (const route of projection.wires || []) {
    for (const [a, b] of routeSegments(route)) body.push(`\\draw ${point(a.x, a.y)} -- ${point(b.x, b.y)};`);
  }
  for (const label of projection.netLabels || []) {
    body.push(`\\draw ${point(label.x1, label.y1)} -- ${point(label.x2, label.y2)};`);
    // A power port is circuitikz's own ground/vcc node at the leader's end,
    // the same convention the SVG and panel draw (schematic-symbols portGlyph).
    if (label.port) body.push(`\\draw ${point(label.x2, label.y2)} node[${label.port === 'gnd' ? 'ground' : 'vcc'}]{};`);
    if (!portShowsText(label)) continue;
    const anchor = label.anchor === 'end' ? 'east' : label.anchor === 'start' ? 'west' : 'center';
    body.push(`\\node[font=\\tiny,anchor=${anchor}] at ${point(label.x, label.y)} `
      + `{${escapeTex(label.text)}};`);
  }
  for (const junction of projection.junctions || []) {
    body.push(`\\fill ${point(junction.x, junction.y)} circle[radius=0.07];`);
  }

  const used = new Set();
  for (const symbol of projection.symbols || []) {
    const bipole = BIPOLES.get(symbol.kind);
    const native = !bipole && nativeNode(symbol);
    if (native) {
      nodes.push(`${symbol.id} (${symbol.kind}): ${native.spec.node}`);
      emitNode(symbol, native, body, used);
      continue;
    }
    if (bipole && symbol.pins.length === 2 && !symbol.generic) {
      const label = [symbol.label || symbol.id, partValue(symbol)].filter(Boolean)
        .map(escapeTex).join('\\\\');
      body.push(`\\draw ${point(symbol.pins[0].x, symbol.pins[0].y)} `
        + `to[${bipole},l={\\shortstack{${label}}}] ${point(symbol.pins[1].x, symbol.pins[1].y)};`);
    } else {
      substituted.push(`${symbol.id} (${symbol.kind}): labelled box`);
      emitBox(symbol, body);
    }
  }

  const comments = [
    '% Generated by BrickWright. Readable deterministic projection; not a hand-routed drawing.',
    `% Native bipoles: ${projection.symbols.length - substituted.length - nodes.length}; `
      + `op-amp/gate nodes: ${nodes.length}; labelled boxes: ${substituted.length}.`,
    ...nodes.map(s => `% Node: ${s.replace(/[\r\n%]/g, ' ')}`),
    ...substituted.map(s => `% Substituted: ${s.replace(/[\r\n%]/g, ' ')}`),
    ...omitted.map(s => `% Omitted infrastructure: ${s.replace(/[\r\n%]/g, ' ')}`),
    ...unsupported.map(s => `% Unsupported: ${s.replace(/[\r\n%]/g, ' ')}`),
  ];
  const title = escapeTex(opts.title || 'BrickWright schematic');
  const text = [
    '\\documentclass{article}',
    '\\usepackage{circuitikz}',
    '\\pagestyle{empty}',
    ...comments,
    '\\begin{document}',
    `\\begin{circuitikz}[american] % ${title}`,
    ...body,
    '\\end{circuitikz}',
    '\\end{document}',
    '',
  ].join('\n');
  return {text, warnings: [], substituted, nodes, unsupported, omitted, projection};
}
