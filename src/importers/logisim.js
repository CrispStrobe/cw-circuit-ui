/**
 * Logisim / Logisim-evolution circuit importer (`.circ`, XML).
 *
 * A `.circ` file is a `<project>` holding `<lib desc="#Gates" name="1"/>`
 * declarations and one or more `<circuit name="...">` layouts. A layout is
 * components and wires on a 10 px grid:
 *
 *   <comp lib="1" loc="(200,160)" name="AND Gate"><a name="inputs" val="3"/></comp>
 *   <wire from="(150,140)" to="(200,140)"/>
 *
 * `lib` indexes the `<lib>` list; a `<comp>` without `lib` is an instance of
 * another circuit in the same file. Only attributes that differ from the
 * component's default are written.
 *
 * CONNECTIVITY IS GEOMETRIC, as in CircuitJS. Two points join when they are
 * the same grid point; a wire joins its two ends; a wire end or a component
 * port lying on the INTERIOR of another wire joins it (a T needs no split),
 * while two wires that merely cross do not. Tunnels with the same label join.
 *
 * PORT GEOMETRY. A component stores only its `loc`; where its ports are is a
 * property of the component type and its attributes. The rules below were
 * derived by observing the published Logisim-evolution 5.1.0 program run
 * headless (`-tty table`, and `-tty halt` for edge-triggered parts): pins
 * placed at candidate points, the truth table read back, and a point counted
 * as a port when the output depends on it. Offsets are relative to `loc`.
 *
 *   Gates (AND/OR/NAND/NOR/XOR/XNOR, Odd/Even Parity), facing east: the
 *   output is `loc`. The inputs lie a distance B behind it, where
 *     B = size (30/50/70; default 50)
 *         + 10 for a bubble (NAND, NOR, XNOR) + 10 for an XOR-family back
 *         + 10 on an input whose `negateN` is true.
 *   Lateral offsets of n inputs, input 0 first:
 *     n=2: ±10 (size 30), ±20 (50, 70)
 *     n=3: -10,0,10 (30); -20,0,20 (50); -30,0,30 (70)
 *     n=4: -20,-10,10,20 (30, 50); -30,-10,10,30 (70)
 *     n≥5: a 10 px pitch, the centre skipped when n is even.
 *   Facing west puts the inputs at +B with the same lateral order; north
 *   and south put them at +B / -B below / above, lateral along x, input 0
 *   leftmost. NOT is `loc` out, `loc`-size in (size 30 default, or 20);
 *   Buffer is `loc`-20.
 *
 *   Unconnected gate inputs are IGNORED by Logisim (its documentation: "you
 *   can insert a 5-input gate but only attach two inputs"), so the imported
 *   gate has exactly the inputs that something touches. Logisim 2.x wrote no
 *   `inputs` attribute for its default of 5 and Logisim-evolution's default
 *   is 2; the 5-input point set contains the 2-input one in every size, so
 *   a file whose `source` is below 3 is read with 5.
 *
 *   XOR with more than two inputs is "exactly one" unless `xor="odd"`; only
 *   parity is imported, the other is reported unmapped.
 *
 *   Flip-flops (D, T, J-K, S-R; evolution appearance, the default whenever no
 *   `appearance` attribute is written, including for `source="2.7.1"` files
 *   loaded by Logisim-evolution): first input (D/T/J/S) (-10,10), second
 *   (K/R) (-10,30), clock (-10,50), Q (50,10), Q' (50,50), asynchronous set
 *   (20,0), reset (20,60). `appearance="classic"` is not imported.
 *
 *   One-port components (Pin, Constant, Tunnel, Clock, Probe, Power, Ground,
 *   Pull Resistor, LED, Button): the port is `loc`.
 *
 *   Sub-circuit instances, classic appearance with every pin on the west or
 *   east side: east side at x=0, west side at x=-30, ports at a 10 px pitch
 *   in the order of the pins' y in the layout, the shorter side moved down
 *   by floor((N-n)/2)·10 where N is the longer side's count. A custom
 *   `<appear>` gives each port explicitly. Any other instance (the
 *   evolution appearance sizes its box from the label text) has its ports
 *   INFERRED from the loose wire ends around it, with a warning.
 *
 * MAPPING. Inputs and outputs follow the Yosys importer: an input Pin is a
 * `switch` from vcc with a 10 kΩ pull-down, an output Pin or LED is an `led`
 * with a 330 Ω resistor to ground. Gates become the engine's 2-input
 * `gate_*` parts (the canvas draws two inputs), chained for more inputs:
 * AND/OR/XOR exactly; NAND/NOR as an AND/OR chain closed by one NAND/NOR;
 * XNOR as XOR + NOT; a negated input gets a NOT. D -> `dff`; J-K, and T with
 * J=K=T, -> `jkff`; S-R -> `jkff` (S=R=1 toggles where Logisim holds: said
 * in a warning). A falling-edge trigger gets a NOT on the clock; a level
 * trigger (a latch) is reported unmapped. Logisim gives reset priority over
 * set; our `dff`/`jkff` give set priority: they differ only when both are 1.
 * Constant and Power/Ground become vcc/gnd; a Clock becomes a 0-5 V pulse
 * source at one tick = 500 ms (Logisim stores no tick rate in the circuit);
 * Probe -> `logic_probe`.
 *
 * Everything else becomes a schematic-only `generic_ic` with its ports
 * (AGENTS.md §5.4); a recognised component whose attributes we cannot
 * honour (multi-bit widths, a latch trigger, exactly-one XOR) is reported in
 * `unmapped` with the reason. Annotations (Text, Label) are listed in
 * `ignored`. Nothing is dropped silently.
 *
 * CLEAN ROOM. Logisim and Logisim-evolution are GPL. This importer was
 * written from the file format as it appears in saved files, the program's
 * published user documentation and the behaviour of the released program
 * observed as described above. No Logisim source code was read, copied or
 * paraphrased; this parser and its tables are ours.
 *
 * @module
 */

import { genericChipFor } from './kicad-common.js';

// ── a small XML reader (elements, attributes, entities) ──────────────

const ENTITIES = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

function decode(s) {
  return String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** Parse XML into {tag, attrs, children}. Tolerant: unclosed tags close at their parent's end. */
function parseXml(text) {
  const root = { tag: '#root', attrs: {}, children: [] };
  const stack = [root];
  const re = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<\/\s*([\w:.-]+)\s*>|<([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
  let m;
  while ((m = re.exec(text))) {
    if (m[1]) {
      const i = stack.map(n => n.tag).lastIndexOf(m[1]);
      if (i > 0) stack.length = i;
      continue;
    }
    if (!m[2]) continue;
    const attrs = {};
    for (const a of (m[3] || '').matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
      attrs[a[1]] = decode(a[2] ?? a[3] ?? '');
    }
    const node = { tag: m[2], attrs, children: [] };
    stack[stack.length - 1].children.push(node);
    if (!m[4]) stack.push(node);
  }
  return root;
}

const kids = (node, tag) => (node?.children || []).filter(c => c.tag === tag);

/** `<a name=... val=...>` children as a plain object. */
function attrMap(comp) {
  const out = {};
  for (const a of kids(comp, 'a')) if (a.attrs.name) out[a.attrs.name] = a.attrs.val ?? '';
  return out;
}

/** Content sniff: an XML `<project>` with `<circuit name=...>` and a Logisim library or version marker. */
export function looksLikeLogisim(text) {
  const head = String(text ?? '').slice(0, 20000);
  if (!/<project\b/.test(head) || !/<circuit\s+name\s*=/.test(head)) return false;
  return /<lib\s[^>]*desc\s*=\s*"#(?:Wiring|Gates|Base|Memory|I\/O|Plexers|Arithmetic)"/.test(head)
    || /<project\b[^>]*\bsource\s*=\s*"[\d.]+"/.test(head);
}

// ── geometry ──────────────────────────────────────────────────────────

const pointKey = (x, y) => `${x},${y}`;

function parsePoint(s) {
  const m = /^\s*\(\s*(-?\d+)\s*,\s*(-?\d+)\s*\)\s*$/.exec(String(s ?? ''));
  return m ? { x: Number(m[1]), y: Number(m[2]) } : null;
}

/**
 * A point B behind the output and `lat` to the side, for a part facing
 * `facing`: the input frame described in the header.
 */
function behind(loc, facing, b, lat) {
  switch (facing) {
    case 'west': return { x: loc.x + b, y: loc.y + lat };
    case 'north': return { x: loc.x + lat, y: loc.y + b };
    case 'south': return { x: loc.x + lat, y: loc.y - b };
    default: return { x: loc.x - b, y: loc.y + lat };
  }
}

/** Lateral input offsets, input 0 first (observed rule, see the header). */
export function gateInputOffsets(n, size) {
  if (n <= 1) return [0];
  if (n === 2) return size < 40 ? [-10, 10] : [-20, 20];
  if (n === 3) return size < 40 ? [-10, 0, 10] : size < 60 ? [-20, 0, 20] : [-30, 0, 30];
  if (n === 4) return size < 60 ? [-20, -10, 10, 20] : [-30, -10, 10, 30];
  const half = Math.floor(n / 2);
  const out = [];
  for (let k = half; k >= 1; k--) out.push(-10 * k);
  if (n % 2) out.push(0);
  for (let k = 1; k <= half; k++) out.push(10 * k);
  return out;
}

function gateSize(v) {
  const s = String(v ?? '').toLowerCase();
  if (s === 'narrow' || s === '30') return 30;
  if (s === 'wide' || s === '70') return 70;
  return 50;
}

// Gate families: base 2-input engine kind, the closing kind, extra back offset.
const GATES = {
  'AND Gate': { chain: 'gate_and', last: 'gate_and', back: 0 },
  'OR Gate': { chain: 'gate_or', last: 'gate_or', back: 0 },
  'NAND Gate': { chain: 'gate_and', last: 'gate_nand', back: 10 },
  'NOR Gate': { chain: 'gate_or', last: 'gate_nor', back: 10 },
  'XOR Gate': { chain: 'gate_xor', last: 'gate_xor', back: 10, xor: true },
  'XNOR Gate': { chain: 'gate_xor', last: 'gate_xor', back: 20, xor: true, invert: true },
  'Odd Parity': { chain: 'gate_xor', last: 'gate_xor', back: 10, parity: true },
  'Even Parity': { chain: 'gate_xor', last: 'gate_xor', back: 20, parity: true, invert: true },
};

// Flip-flops, evolution appearance: terminal -> offset from loc.
const FF_PORTS = {
  'D Flip-Flop': { in1: [-10, 10], clk: [-10, 50] },
  'T Flip-Flop': { in1: [-10, 10], clk: [-10, 50] },
  'J-K Flip-Flop': { in1: [-10, 10], in2: [-10, 30], clk: [-10, 50] },
  'S-R Flip-Flop': { in1: [-10, 10], in2: [-10, 30], clk: [-10, 50] },
};
const FF_COMMON = { q: [50, 10], q_bar: [50, 50], set: [20, 0], rst: [20, 60] };

const ANNOTATIONS = new Set(['Text', 'Label']);
// Libraries whose components are annotations or tools, never circuit parts.
const width1 = (a) => !a.width || Number(a.width) === 1;

// ── the importer ──────────────────────────────────────────────────────

/**
 * Import a Logisim `.circ` file.
 *
 * @param {string} text
 * @param {{ circuit?: string }} [opts]  `circuit` picks a layout by name
 * @returns {{ parts: Array, wires: Array, warnings: string[], unmapped: Array,
 *             ignored: Array, generic: Array, io: object, circuit: string|null }}
 */
export function importLogisim(text, opts = {}) {
  const parts = [];
  const warnings = [];
  const unmapped = [];
  const ignored = [];
  const generic = [];
  const io = { inputs: [], outputs: [] };
  const empty = (msg) => ({ parts, wires: [], warnings: [...warnings, msg], unmapped, ignored,
    generic, io, circuit: null });

  const doc = parseXml(String(text ?? ''));
  const project = kids(doc, 'project')[0];
  if (!project) return empty('Not a Logisim file: no <project> element');

  const libs = new Map();
  for (const l of kids(project, 'lib')) libs.set(String(l.attrs.name), String(l.attrs.desc || ''));
  const circuits = kids(project, 'circuit');
  if (!circuits.length) return empty('Logisim file has no <circuit>');
  const byName = new Map(circuits.map(c => [c.attrs.name, c]));
  const source = String(project.attrs.source || '');
  const legacy = /^[12]\./.test(source);
  const defaultInputs = legacy ? 5 : 2;

  const mainName = kids(project, 'main')[0]?.attrs.name;
  let circuit = null;
  if (opts.circuit) {
    circuit = byName.get(opts.circuit) || null;
    if (!circuit) warnings.push(`Requested Logisim circuit "${opts.circuit}" not found; using the main circuit`);
  }
  if (!circuit) circuit = (mainName && byName.get(mainName)) || circuits[0];
  if (circuits.length > 1) {
    warnings.push(`Logisim file has ${circuits.length} circuits (${circuits.map(c => c.attrs.name).join(', ')}); `
      + `importing "${circuit.attrs.name}"`);
  }

  // ── ids ────────────────────────────────────────────────────────────
  const used = new Set();
  const uniqueId = (base) => {
    let id = String(base).replace(/[^A-Za-z0-9_]+/g, '_').replace(/^_+|_+$/g, '') || 'p';
    if (/^\d/.test(id)) id = `p${id}`;
    if (!used.has(id)) { used.add(id); return id; }
    let n = 2;
    while (used.has(`${id}_${n}`)) n++;
    used.add(`${id}_${n}`);
    return `${id}_${n}`;
  };
  const counters = new Map();
  const autoId = (prefix) => {
    let n = (counters.get(prefix) || 0) + 1;
    while (used.has(`${prefix}${n}`)) n++;
    counters.set(prefix, n);
    return uniqueId(`${prefix}${n}`);
  };
  // A fallback NAME for an unlabelled part: not reserved, so the uniqueId()
  // that takes it keeps it as it is (ff1, not ff1_2).
  const freshName = (prefix) => {
    let n = (counters.get(prefix) || 0) + 1;
    while (used.has(`${prefix}${n}`)) n++;
    counters.set(prefix, n);
    return `${prefix}${n}`;
  };
  const addPart = (id, kind, params = {}) => { parts.push({ id, kind, params, x: 0, y: 0 }); return id; };

  // ── terminals on keys (grid points, tunnel names, synthetic nets) ──
  const attach = []; // { key, part, terminal }
  const term = (key, part, terminal) => attach.push({ key, part, terminal });
  let synth = 0;
  const synthKey = () => `syn:${synth++}`;

  let vccId = null; let gndId = null;
  const VCC = 'rail:vcc'; const GND = 'rail:gnd';
  const vcc = () => { if (!vccId) { vccId = uniqueId('vcc1'); addPart(vccId, 'vcc'); term(VCC, vccId, 'vcc'); } return VCC; };
  const gnd = () => { if (!gndId) { gndId = uniqueId('gnd1'); addPart(gndId, 'gnd'); term(GND, gndId, 'gnd'); } return GND; };

  // ── wires and the point index ───────────────────────────────────────
  const wires = [];
  for (const w of kids(circuit, 'wire')) {
    const a = parsePoint(w.attrs.from); const b = parsePoint(w.attrs.to);
    if (!a || !b) { warnings.push(`Logisim wire with an unreadable end (${w.attrs.from} -> ${w.attrs.to}) skipped`); continue; }
    wires.push({ a, b });
  }
  const onInterior = (p, w) => {
    if (w.a.x === w.b.x && p.x === w.a.x) {
      const lo = Math.min(w.a.y, w.b.y); const hi = Math.max(w.a.y, w.b.y);
      return p.y > lo && p.y < hi;
    }
    if (w.a.y === w.b.y && p.y === w.a.y) {
      const lo = Math.min(w.a.x, w.b.x); const hi = Math.max(w.a.x, w.b.x);
      return p.x > lo && p.x < hi;
    }
    return false;
  };
  // How many wire ends land exactly on each point.
  const wireEnds = new Map();
  for (const w of wires) for (const p of [w.a, w.b]) {
    const k = pointKey(p.x, p.y); wireEnds.set(k, (wireEnds.get(k) || 0) + 1);
  }
  const touchesWire = (p) => wireEnds.has(pointKey(p.x, p.y)) || wires.some(w => onInterior(p, w));

  // ── components, pass 1: every port point we can place ──────────────
  const comps = kids(circuit, 'comp').map((c, index) => {
    const libDesc = c.attrs.lib !== undefined ? (libs.get(String(c.attrs.lib)) ?? `lib ${c.attrs.lib}`) : null;
    return { index, name: String(c.attrs.name || ''), lib: libDesc, loc: parsePoint(c.attrs.loc), a: attrMap(c), node: c };
  });
  // Port points of every component whose geometry is known, for the
  // "is this gate input connected" test and for inferring unknown ports.
  const portUse = new Map(); // pointKey -> count of component ports on it
  const notePort = (p) => { const k = pointKey(p.x, p.y); portUse.set(k, (portUse.get(k) || 0) + 1); };

  const gateGeom = (c) => {
    const g = GATES[c.name];
    const size = gateSize(c.a.size);
    const n = Math.max(1, Number(c.a.inputs) || defaultInputs);
    const facing = c.a.facing || 'east';
    const lats = gateInputOffsets(n, size);
    const inputs = lats.map((lat, i) => {
      const neg = c.a[`negate${i}`] === 'true';
      return { p: behind(c.loc, facing, size + g.back + (neg ? 10 : 0), lat), neg };
    });
    return { out: c.loc, inputs };
  };
  const notGeom = (c) => {
    const size = c.name === 'Buffer' ? 20 : (String(c.a.size) === '20' || String(c.a.size).toLowerCase() === 'narrow' ? 20 : 30);
    return { out: c.loc, inputs: [{ p: behind(c.loc, c.a.facing || 'east', size, 0), neg: false }] };
  };
  const ffGeom = (c) => {
    const ports = { ...FF_PORTS[c.name], ...FF_COMMON };
    const out = {};
    for (const [t, [dx, dy]] of Object.entries(ports)) out[t] = { x: c.loc.x + dx, y: c.loc.y + dy };
    return out;
  };

  const ONE_PORT = new Set(['Pin', 'Constant', 'Tunnel', 'Clock', 'Probe', 'Power', 'Ground',
    'Pull Resistor', 'LED', 'Button']);

  for (const c of comps) {
    if (!c.loc) continue;
    if (GATES[c.name]) { const g = gateGeom(c); notePort(g.out); g.inputs.forEach(i => notePort(i.p)); }
    else if (c.name === 'NOT Gate' || c.name === 'Buffer') { const g = notGeom(c); notePort(g.out); notePort(g.inputs[0].p); }
    else if (FF_PORTS[c.name] && c.a.appearance !== 'classic') Object.values(ffGeom(c)).forEach(notePort);
    else if (ONE_PORT.has(c.name)) notePort(c.loc);
    else if (c.lib === null && byName.has(c.name)) {
      c.subPorts = exactSubPorts(c, byName.get(c.name));
      (c.subPorts || []).forEach(sp => notePort(sp.p));
    }
  }
  // A gate input counts as connected when a wire reaches it or another
  // component's port sits on it (its own port counts once).
  const connected = (p) => touchesWire(p) || (portUse.get(pointKey(p.x, p.y)) || 0) > 1;

  // ── components, pass 2: parts ───────────────────────────────────────
  const reject = (c, reason) => {
    const ref = c.a.label || `${c.name}@${c.loc ? `${c.loc.x},${c.loc.y}` : '?'}`;
    unmapped.push({ ref, value: c.name, libsource: `logisim:${c.lib ?? 'circuit'}/${c.name}`, reason });
    warnings.push(`Logisim ${c.name} (${ref}) not imported: ${reason}`);
  };
  const labelOf = (c, fallback) => (c.a.label && String(c.a.label).trim()) || fallback;

  // A 2-input engine gate between two keys, its output on `out` (or a new key).
  const gate2 = (kind, a, b, out) => {
    const id = autoId(kind.replace('gate_', ''));
    addPart(id, kind);
    term(a, id, 'in0'); term(b, id, 'in1');
    const o = out ?? synthKey();
    term(o, id, 'out');
    return o;
  };
  const not1 = (a, out) => {
    const id = autoId('not');
    addPart(id, 'gate_not');
    term(a, id, 'in0');
    const o = out ?? synthKey();
    term(o, id, 'out');
    return o;
  };

  const pendingGeneric = []; // components whose ports are inferred after the loop

  for (const c of comps) {
    if (!c.loc) { reject(c, `unreadable loc "${c.node.attrs.loc}"`); continue; }
    const at = pointKey(c.loc.x, c.loc.y);

    if (ANNOTATIONS.has(c.name) && (c.lib === '#Base' || c.lib === '#Wiring' || c.lib === null)) {
      ignored.push({ ref: c.name, value: c.a.text ?? '', reason: 'annotation' });
      continue;
    }

    if (c.lib === null) { // an instance of another circuit in this file
      pendingGeneric.push({ c, sub: byName.get(c.name) || null });
      continue;
    }

    if (GATES[c.name] || c.name === 'NOT Gate' || c.name === 'Buffer') {
      if (!width1(c.a)) { reject(c, `${c.a.width}-bit gate (only 1-bit logic is imported)`); continue; }
      if (c.a.out && c.a.out !== '01') { reject(c, `output value "${c.a.out}" (open-drain/tri-state output) has no engine gate`); continue; }
      const g = GATES[c.name] ? gateGeom(c) : notGeom(c);
      const ins = g.inputs.filter(i => connected(i.p));
      if (!ins.length) { reject(c, 'no input is connected (Logisim drives the error value)'); continue; }
      const keys = ins.map(i => (i.neg ? not1(pointKey(i.p.x, i.p.y)) : pointKey(i.p.x, i.p.y)));
      if (c.name === 'NOT Gate') { not1(keys[0], at); continue; }
      if (c.name === 'Buffer') { gate2('gate_and', keys[0], keys[0], at); continue; }
      const spec = GATES[c.name];
      if (spec.xor && !spec.parity && keys.length > 2 && c.a.xor !== 'odd') {
        reject(c, `${keys.length}-input ${c.name} in Logisim's default "exactly one" mode (only odd parity is imported)`);
        continue;
      }
      if (keys.length === 1) {
        // One connected input: AND/OR/XOR pass it, the inverting ones invert it.
        const inverting = spec.invert || spec.last === 'gate_nand' || spec.last === 'gate_nor';
        if (inverting) not1(keys[0], at); else gate2('gate_and', keys[0], keys[0], at);
        continue;
      }
      let acc = keys[0];
      for (let i = 1; i < keys.length - 1; i++) acc = gate2(spec.chain, acc, keys[i]);
      if (spec.invert) not1(gate2(spec.last, acc, keys[keys.length - 1]), at);
      else gate2(spec.last, acc, keys[keys.length - 1], at);
      continue;
    }

    if (FF_PORTS[c.name]) {
      if (c.a.appearance === 'classic') { reject(c, 'classic flip-flop appearance (its pin geometry is not established)'); continue; }
      const trigger = c.a.trigger || 'rising';
      if (trigger === 'high' || trigger === 'low') { reject(c, `${trigger}-level trigger is a latch; no engine part`); continue; }
      const p = ffGeom(c);
      const k = (t) => pointKey(p[t].x, p[t].y);
      const id = uniqueId(labelOf(c, freshName('ff')));
      const kind = c.name === 'D Flip-Flop' ? 'dff' : 'jkff';
      addPart(id, kind);
      let clk = k('clk');
      if (trigger === 'falling') clk = not1(clk);
      term(clk, id, 'clk');
      if (kind === 'dff') term(k('in1'), id, 'd');
      else if (c.name === 'T Flip-Flop') { term(k('in1'), id, 'j'); term(k('in1'), id, 'k'); }
      else { term(k('in1'), id, 'j'); term(k('in2'), id, 'k'); }
      if (c.name === 'S-R Flip-Flop') {
        warnings.push(`Logisim S-R flip-flop ${id} imported as a J-K flip-flop: with S=R=1 it toggles, where Logisim holds`);
      }
      term(k('q'), id, 'q'); term(k('q_bar'), id, 'q_bar');
      for (const t of ['set', 'rst']) term(connected(p[t]) ? k(t) : gnd(), id, t);
      continue;
    }

    if (c.name === 'Pin') {
      if (!width1(c.a)) { reject(c, `${c.a.width}-bit pin (only 1-bit logic is imported)`); continue; }
      const isOut = c.a.output === 'true' || c.a.type === 'output';
      const label = labelOf(c, isOut ? freshName('out') : freshName('in'));
      if (isOut) {
        const led = uniqueId(`led_${label}`); const rs = uniqueId(`rs_${label}`);
        addPart(led, 'led', { vf: 2, color: 'red' }); addPart(rs, 'resistor', { ohms: 330 });
        term(at, led, 'anode'); const mid = synthKey(); term(mid, led, 'cathode'); term(mid, rs, 'a'); term(gnd(), rs, 'b');
        io.outputs.push({ label, ledId: led, resistorId: rs });
      } else {
        const sw = uniqueId(`sw_${label}`); const rp = uniqueId(`rp_${label}`);
        addPart(sw, 'switch', { closed: 0 }); addPart(rp, 'resistor', { ohms: 10000 });
        term(vcc(), sw, 'a'); term(at, sw, 'b'); term(at, rp, 'a'); term(gnd(), rp, 'b');
        io.inputs.push({ label, switchId: sw, pullDownId: rp });
      }
      continue;
    }

    if (c.name === 'Button') {
      const label = labelOf(c, freshName('btn'));
      const b = uniqueId(`btn_${label}`); const rp = uniqueId(`rp_${label}`);
      addPart(b, 'button'); addPart(rp, 'resistor', { ohms: 10000 });
      term(vcc(), b, 'a'); term(at, b, 'b'); term(at, rp, 'a'); term(gnd(), rp, 'b');
      io.inputs.push({ label, switchId: b, pullDownId: rp, button: true });
      continue;
    }

    if (c.name === 'LED') {
      const label = labelOf(c, freshName('led'));
      const led = uniqueId(`led_${label}`); const rs = uniqueId(`rs_${label}`);
      addPart(led, 'led', { vf: 2, color: 'red' }); addPart(rs, 'resistor', { ohms: 330 });
      const mid = synthKey();
      if (c.a.active === 'false') { // lit when the input is 0: from vcc into the node
        term(vcc(), rs, 'a'); term(mid, rs, 'b'); term(mid, led, 'anode'); term(at, led, 'cathode');
      } else {
        term(at, led, 'anode'); term(mid, led, 'cathode'); term(mid, rs, 'a'); term(gnd(), rs, 'b');
      }
      io.outputs.push({ label, ledId: led, resistorId: rs, activeLow: c.a.active === 'false' });
      continue;
    }

    if (c.name === 'Probe') {
      const id = uniqueId(labelOf(c, freshName('probe')));
      addPart(id, 'logic_probe');
      term(vcc(), id, 'vcc'); term(gnd(), id, 'gnd'); term(at, id, 'tip');
      continue;
    }

    if (c.name === 'Constant') {
      if (!width1(c.a)) { reject(c, `${c.a.width}-bit constant (only 1-bit logic is imported)`); continue; }
      const raw = String(c.a.value ?? '0x1');
      const v = /^0x/i.test(raw) ? parseInt(raw, 16) : Number(raw);
      if (v !== 0 && v !== 1) { reject(c, `constant value "${raw}"`); continue; }
      attach.push({ key: at, join: v ? vcc() : gnd() });
      continue;
    }
    if (c.name === 'Power') { attach.push({ key: at, join: vcc() }); continue; }
    if (c.name === 'Ground') { attach.push({ key: at, join: gnd() }); continue; }

    if (c.name === 'Pull Resistor') {
      const dir = String(c.a.pull ?? '0');
      if (dir !== '0' && dir !== '1') { reject(c, `pull direction "${dir}"`); continue; }
      const id = uniqueId(labelOf(c, freshName('rpull')));
      addPart(id, 'resistor', { ohms: 10000 });
      term(at, id, 'a'); term(dir === '1' ? vcc() : gnd(), id, 'b');
      continue;
    }

    if (c.name === 'Clock') {
      const hi = Number(c.a.highDuration) || 1; const lo = Number(c.a.lowDuration) || 1;
      const TICK = 0.5;
      const id = uniqueId(labelOf(c, freshName('clk')));
      addPart(id, 'vsource', { volts: 0, wave: 'spice-pulse', v1: 0, v2: 5, td: 0,
        tr: 1e-6, tf: 1e-6, pw: hi * TICK, per: (hi + lo) * TICK });
      term(at, id, 'pos'); term(gnd(), id, 'neg');
      warnings.push(`Logisim clock ${id} imported as a ${1 / ((hi + lo) * TICK)} Hz 0-5 V pulse `
        + '(Logisim stores no tick rate; one tick is taken as 500 ms)');
      continue;
    }

    if (c.name === 'Tunnel') {
      const label = String(c.a.label ?? '');
      if (!label) { warnings.push(`Logisim tunnel at (${c.loc.x},${c.loc.y}) has no label; it joins nothing`); continue; }
      attach.push({ key: at, join: `tunnel:${label}` });
      continue;
    }

    pendingGeneric.push({ c, sub: null });
  }

  // ── generic chips: sub-circuit instances and unknown components ────
  // Loose wire ends: an end no other wire end, wire interior or known port touches.
  const looseEnds = [];
  for (const [k, n] of wireEnds) {
    if (n !== 1 || portUse.has(k)) continue;
    const [x, y] = k.split(',').map(Number);
    if (wires.some(w => onInterior({ x, y }, w))) continue;
    looseEnds.push({ x, y });
  }
  const inferredOwner = new Map(); // generic index -> points
  if (pendingGeneric.length) {
    for (const p of looseEnds) {
      let best = -1; let bestD = Infinity;
      pendingGeneric.forEach((g, i) => {
        if (g.c.subPorts) return; // exact ports, does not compete
        const d = Math.hypot(p.x - g.c.loc.x, p.y - g.c.loc.y);
        if (d < bestD) { bestD = d; best = i; }
      });
      if (best >= 0 && bestD <= 200) {
        if (!inferredOwner.has(best)) inferredOwner.set(best, []);
        inferredOwner.get(best).push(p);
      }
    }
  }

  pendingGeneric.forEach((g, i) => {
    const { c } = g;
    let ports = c.subPorts || null;
    let how = 'its ports from the sub-circuit\'s pins';
    if (!ports) {
      const pts = (inferredOwner.get(i) || []).slice().sort((p, q) => p.x - q.x || p.y - q.y);
      ports = pts.map((p, n) => ({ name: `p${n + 1}`, p }));
      how = `${ports.length} port(s) inferred from the loose wire ends around it`;
    }
    const kindText = g.sub ? `sub-circuit "${c.name}"` : (c.lib ? `${c.lib.replace(/^#/, '')} ${c.name}` : `circuit "${c.name}" (not in this file)`);
    if (!ports.length) {
      unmapped.push({ ref: labelOf(c, c.name), value: c.name, libsource: `logisim:${c.lib ?? 'circuit'}/${c.name}`,
        reason: 'no ports could be placed or inferred' });
      warnings.push(`Logisim ${kindText} at (${c.loc.x},${c.loc.y}) not imported: no ports could be placed or inferred`);
      return;
    }
    const chip = genericChipFor(ports.map((p, n) => ({ num: String(n + 1), name: p.name })));
    const id = uniqueId(labelOf(c, g.sub ? c.name : freshName('U')));
    addPart(id, chip.kind, { ...chip.params, symbol: `logisim:${c.lib ?? 'circuit'}/${c.name}`, _value: c.name });
    ports.forEach((p, n) => term(pointKey(p.p.x, p.p.y), id, chip.terminalOf.get(String(n + 1))));
    generic.push({ ref: id, value: c.name, libsource: `logisim:${c.lib ?? 'circuit'}/${c.name}` });
    warnings.push(`Logisim ${kindText} (${id}) imported as a generic chip with ${how} -- drawn and exported, not simulated`);
  });

  function exactSubPorts(c, sub) {
    if (c.a.facing && c.a.facing !== 'east') return null;
    const pins = kids(sub, 'comp').filter(p => p.attrs.name === 'Pin' && (p.attrs.lib === undefined
      || libs.get(String(p.attrs.lib)) === '#Wiring' || libs.get(String(p.attrs.lib)) === '#Base'))
      .map(p => ({ loc: parsePoint(p.attrs.loc), a: attrMap(p) })).filter(p => p.loc);
    if (!pins.length) return null;
    const nameOf = (p, i) => (p.a.label && String(p.a.label).trim()) || `pin${i + 1}`;
    const appear = kids(sub, 'appear')[0];
    if (appear) {
      const anchor = kids(appear, 'circ-anchor')[0];
      if (!anchor) return null;
      const centre = (n) => ({ x: Number(n.attrs.x) + Number(n.attrs.width || 0) / 2, y: Number(n.attrs.y) + Number(n.attrs.height || 0) / 2 });
      const ac = centre(anchor);
      const out = [];
      for (const cp of kids(appear, 'circ-port')) {
        const [px, py] = String(cp.attrs.pin || '').split(',').map(Number);
        const pin = pins.find(p => p.loc.x === px && p.loc.y === py);
        if (!pin) continue;
        const pc = centre(cp);
        out.push({ name: nameOf(pin, pins.indexOf(pin)), p: { x: c.loc.x + Math.round(pc.x - ac.x), y: c.loc.y + Math.round(pc.y - ac.y) } });
      }
      return out.length ? out : null;
    }
    const subAttrs = attrMap(sub);
    if (subAttrs.appearance && subAttrs.appearance !== 'classic') return null;
    const west = []; const east = [];
    pins.forEach((p, i) => {
      const f = p.a.facing || 'east';
      if (f === 'east') west.push({ ...p, i });
      else if (f === 'west') east.push({ ...p, i });
    });
    if (west.length + east.length !== pins.length) return null; // pins on the top/bottom: not derived
    const N = Math.max(west.length, east.length);
    const side = (list, x) => list.sort((p, q) => p.loc.y - q.loc.y || p.loc.x - q.loc.x)
      .map((p, k) => ({ name: nameOf(p, p.i), p: { x: c.loc.x + x, y: c.loc.y + (Math.floor((N - list.length) / 2) + k) * 10 } }));
    return [...side(west, -30), ...side(east, 0)];
  }

  // ── union-find over keys, then nets -> wires ───────────────────────
  const parent = new Map();
  const find = (k) => {
    if (!parent.has(k)) parent.set(k, k);
    let r = k;
    while (parent.get(r) !== r) r = parent.get(r);
    while (parent.get(k) !== r) { const n = parent.get(k); parent.set(k, r); k = n; }
    return r;
  };
  const union = (a, b) => { const ra = find(a); const rb = find(b); if (ra !== rb) parent.set(ra, rb); };

  for (const w of wires) union(pointKey(w.a.x, w.a.y), pointKey(w.b.x, w.b.y));
  // A point on a wire's interior joins it: every wire end, and every key
  // that is a grid point (component ports).
  const gridKeys = new Set([...wireEnds.keys()]);
  for (const t of attach) if (/^-?\d+,-?\d+$/.test(t.key)) gridKeys.add(t.key);
  for (const k of gridKeys) {
    const [x, y] = k.split(',').map(Number);
    for (const w of wires) if (onInterior({ x, y }, w)) union(k, pointKey(w.a.x, w.a.y));
  }
  for (const t of attach) if (t.join) union(t.key, t.join);

  const byNet = new Map();
  for (const t of attach) {
    if (!t.part) continue;
    const r = find(t.key);
    if (!byNet.has(r)) byNet.set(r, []);
    byNet.get(r).push({ part: t.part, terminal: t.terminal });
  }
  const outWires = [];
  for (const refs of byNet.values()) {
    const seen = new Set(); const uniq = [];
    for (const r of refs) {
      const k = `${r.part} ${r.terminal}`;
      if (seen.has(k)) continue;
      seen.add(k); uniq.push(r);
    }
    for (let i = 1; i < uniq.length; i++) {
      outWires.push({ from: uniq[0].part, fromTerminal: uniq[0].terminal, to: uniq[i].part, toTerminal: uniq[i].terminal });
    }
  }

  if (ignored.length) warnings.push(`${ignored.length} Logisim annotation(s) skipped (text labels)`);
  if (!parts.length && !unmapped.length) warnings.push('No Logisim components found');
  return { parts, wires: outWires, warnings, unmapped, ignored, generic, io, circuit: circuit.attrs.name ?? null };
}
