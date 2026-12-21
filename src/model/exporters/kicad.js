/**
 * KiCad netlist serializer (.net).
 *
 * Produces S-expression format that KiCad 5/6/7 and EasyEDA can import.
 * This is the MVP path to getting bw circuits into a real PCB tool.
 *
 * @module
 */

/**
 * Escape a string for S-expression output.
 * Wraps in quotes if it contains spaces or special chars.
 */
import { kicadSymbolFor, genericFor } from './kicad-sch.js';
import { netlistMapping, netlistTerminalOf } from '../../importers/kicad-netlist.js';

function netlistReadsBack(spec, part, terms) {
  const [lib, sym] = spec.lib.includes(':') ? spec.lib.split(':') : ['Device', spec.lib];
  const m = netlistMapping(lib, sym, String(part.value || part.kind), part.refdes);
  if (!m || m.kind !== part.kind) return false;
  return terms.every((t) => {
    const num = spec.pins[t];
    if (num === undefined) return false;
    const fn = (spec.pinNames || {})[num] ?? t;
    const got = netlistTerminalOf(m, String(num), String(fn));
    return !!got && String(got).toLowerCase() === String(t).toLowerCase();
  });
}

function sexp(str) {
  if (!str) return '""';
  if (/^[A-Za-z0-9_.+\-*/]+$/.test(str)) return str;
  return `"${str.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/**
 * Serialize a netlist to KiCad .net S-expression format.
 *
 * @param {import('../netlist.js').Netlist} netlist
 * @returns {string}
 */
export function toKicadNet(netlist) {
  const lines = [];

  // The symbol each part is written as, shared with the schematic writer so
  // the pin NUMBERS here are the ones KiCad's libraries (and our importer)
  // expect. Pin names ride along as `pinfunction`.
  const used = new Map();
  for (const net of netlist.nets) {
    for (const node of net.nodes) {
      if (!used.has(node.refdes)) used.set(node.refdes, []);
      if (!used.get(node.refdes).includes(node.pin)) used.get(node.refdes).push(node.pin);
    }
  }
  const specOf = new Map();
  for (const part of netlist.parts) {
    const terms = used.get(part.refdes) || [];
    const shape = { kind: part.kind, params: part.params || {}, terminals: terms };
    let spec = kicadSymbolFor(shape, terms);
    // The netlist importer has its own table (74-series by datasheet pin
    // number, a D? refdes read as a diode): keep the symbol only if THAT
    // reader gets this kind and every terminal back, else the exact box.
    if (spec && !netlistReadsBack(spec, part, terms)) spec = genericFor(shape, null, terms);
    if (spec) specOf.set(part.refdes, spec);
  }
  const indent = (n) => '  '.repeat(n);

  lines.push('(export (version "E")');

  // ── Design block ──────────────────────────────────────────────
  lines.push(`${indent(1)}(design`);
  lines.push(`${indent(2)}(source "brickwright-circuit.kicad_sch")`);
  lines.push(`${indent(2)}(date "${new Date().toISOString().slice(0, 10)}")`);
  lines.push(`${indent(2)}(tool "BrickWright Circuit Designer"))`);

  // ── Components block ──────────────────────────────────────────
  lines.push(`${indent(1)}(components`);
  for (const part of netlist.parts) {
    const spec = specOf.get(part.refdes);
    const full = spec ? spec.lib : part.symbol;
    const lib = full ? full.split(':')[0] || 'Device' : 'Device';
    const sym = full ? full.split(':')[1] || part.kind : part.kind;

    lines.push(`${indent(2)}(comp (ref ${sexp(part.refdes)})`);
    lines.push(`${indent(3)}(value ${sexp(part.value || part.kind)})`);
    lines.push(`${indent(3)}(footprint ${sexp(part.footprint || '')})`);
    lines.push(`${indent(3)}(datasheet "~")`);
    lines.push(`${indent(3)}(libsource (lib ${sexp(lib)}) (part ${sexp(sym)}) (description ""))`);
    lines.push(`${indent(3)}(sheetpath (names "/") (tstamps "/"))`);
    lines.push(`${indent(3)}(tstamps ${sexp(part.partId)}))`);
  }
  lines.push(`${indent(1)})`); // close components

  // ── Nets block ────────────────────────────────────────────────
  lines.push(`${indent(1)}(nets`);
  for (let i = 0; i < netlist.nets.length; i++) {
    const net = netlist.nets[i];
    const code = i + 1;
    lines.push(`${indent(2)}(net (code ${sexp(String(code))}) (name ${sexp(net.name)})`);
    for (const node of net.nodes) {
      const spec = specOf.get(node.refdes);
      const num = spec && spec.pins[node.pin] !== undefined ? String(spec.pins[node.pin]) : node.pin;
      const fn = spec && spec.pinNames && spec.pinNames[num] !== undefined
        ? spec.pinNames[num] : node.pin;
      lines.push(`${indent(3)}(node (ref ${sexp(node.refdes)}) (pin ${sexp(num)}) (pinfunction ${sexp(String(fn))}) (pintype "passive"))`);
    }
    lines.push(`${indent(2)})`);
  }
  lines.push(`${indent(1)})`); // close nets

  lines.push(')'); // close export
  return lines.join('\n');
}
