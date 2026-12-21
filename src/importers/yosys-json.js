/**
 * Yosys JSON netlist importer.
 *
 * Input: the JSON written by
 *   yosys -p "read_verilog x.v; synth -top top; write_json out.json"
 * (also the variants after `abc -g AND,NAND,OR,NOR,XOR,XNOR,MUX` or
 * `techmap`, whose cells are the same internal $_*_ vocabulary).
 *
 * Mapping:
 *   module inputs  -> `switch` + 10 kΩ pull-down resistor (one per bit)
 *   module outputs -> `led` + 330 Ω series resistor (one per bit)
 *   $_AND_/$_OR_/$_NAND_/$_NOR_/$_XOR_ -> 74hc08/32/00/02/86 (4 gates/package)
 *   $_NOT_                              -> 74hc04 (6 inverters/package)
 *   $_DFF_P_/$_DFF_N_                   -> 74hc74 (2 DFFs/package)
 *   $_XNOR_        -> XOR + inverter (74hc86 + 74hc04)
 *   $_ANDNOT_/$_ORNOT_ -> inverter + AND/OR
 *   $_MUX_         -> 4 NAND gates (74hc00)
 *   $_SR_NN_/NP_/PN_/PP_ -> cross-coupled NAND latch (74hc00) + input inverters
 *   $_SDFF_PP0_/PP1_/NP0_/NP1_ -> DFF + AND/OR reset logic (+ inverter on N)
 *   constant bits "0"/"1" -> gnd/vcc
 *
 * Every package gets vcc/gnd wired; unused gate inputs are tied low and
 * unused DFF preset/clear are tied high so no CMOS input floats.
 * Unknown cells are NEVER dropped silently: they are reported in `unmapped`
 * and in `warnings`.
 *
 * The importer also returns `io` (port/bit -> switch/LED part ids) and
 * `packing` stats for callers/tests; the circuit contract stays
 * `{parts, wires, warnings, unmapped}`.
 *
 * @module
 */

const GATE_SPECS = {
  and:  { kind: '74hc08', slots: 4, inputs: ['a', 'b'], output: 'y' },
  or:   { kind: '74hc32', slots: 4, inputs: ['a', 'b'], output: 'y' },
  nand: { kind: '74hc00', slots: 4, inputs: ['a', 'b'], output: 'y' },
  nor:  { kind: '74hc02', slots: 4, inputs: ['a', 'b'], output: 'y' },
  xor:  { kind: '74hc86', slots: 4, inputs: ['a', 'b'], output: 'y' },
  not:  { kind: '74hc04', slots: 6, inputs: ['a'], output: 'y' },
  dff:  { kind: '74hc74', slots: 2, inputs: ['d', 'clk'], output: 'q' },
};

/** Content sniff for auto-detect: a Yosys JSON object with `modules` + `cells`. */
export function looksLikeYosysJson(text) {
  const trimmed = String(text ?? '').trimStart();
  if (!trimmed.startsWith('{')) return false;
  let json;
  try { json = JSON.parse(trimmed); }
  catch { return false; }
  if (!json || typeof json !== 'object' || Array.isArray(json)) return false;
  if (!json.modules || typeof json.modules !== 'object' || Array.isArray(json.modules)) return false;
  return Object.values(json.modules).some(m =>
    m && typeof m === 'object' && !Array.isArray(m)
    && Object.prototype.hasOwnProperty.call(m, 'cells'));
}

function sanitize(raw) {
  return String(raw ?? 'p').replace(/[^A-Za-z0-9_]+/g, '_').replace(/^_+|_+$/g, '') || 'p';
}

function pickTopModule(modules, requested, warnings) {
  const names = Object.keys(modules);
  if (names.length === 0) return null;
  if (requested && modules[requested]) return requested;
  if (requested) warnings.push(`Requested Yosys top module "${requested}" not found; picking a root module`);
  if (names.length === 1) return names[0];
  const instantiated = new Set();
  for (const mod of Object.values(modules)) {
    for (const cell of Object.values(mod?.cells || {})) {
      if (cell && typeof cell.type === 'string' && modules[cell.type]) instantiated.add(cell.type);
    }
  }
  const roots = names.filter(n => !instantiated.has(n));
  const top = roots[0] || names[0];
  warnings.push(`Multiple Yosys modules (${names.join(', ')}); importing top "${top}"`);
  return top;
}

/**
 * Import a Yosys JSON netlist.
 *
 * @param {string} text
 * @param {{ top?: string }} [opts]
 * @returns {{ parts: Array, wires: Array, warnings: string[], unmapped: Array,
 *             io: object, packing: object }}
 */
export function importYosysJson(text, opts = {}) {
  const warnings = [];
  const unmapped = [];
  const parts = [];
  const wires = [];

  let json;
  try { json = JSON.parse(text); }
  catch (e) {
    return { parts, wires, warnings: [`Invalid JSON: ${e.message}`], unmapped,
      io: { inputs: [], outputs: [] }, packing: { packages: {}, cells: {} } };
  }
  if (!json || typeof json !== 'object' || Array.isArray(json)
      || !json.modules || typeof json.modules !== 'object') {
    return { parts, wires, warnings: ['Not Yosys JSON: missing "modules" object'], unmapped,
      io: { inputs: [], outputs: [] }, packing: { packages: {}, cells: {} } };
  }
  const topName = pickTopModule(json.modules, opts.top, warnings);
  const module = topName ? json.modules[topName] : null;
  if (!module || typeof module !== 'object') {
    return { parts, wires, warnings: [...warnings, 'Yosys JSON has no modules to import'], unmapped,
      io: { inputs: [], outputs: [] }, packing: { packages: {}, cells: {} } };
  }

  // ── parts + net collection ─────────────────────────────────────
  const usedIds = new Set();
  const uniqueId = (base) => {
    let id = sanitize(base);
    if (!usedIds.has(id)) { usedIds.add(id); return id; }
    let n = 2;
    while (usedIds.has(`${id}_${n}`)) n++;
    id = `${id}_${n}`;
    usedIds.add(id);
    return id;
  };
  const addPart = (id, kind, params = {}) => {
    parts.push({ id, kind, params, x: 0, y: 0 });
    return id;
  };

  const vccId = uniqueId('vcc1');
  const gndId = uniqueId('gnd1');
  addPart(vccId, 'vcc');
  addPart(gndId, 'gnd');

  const NET_VCC = '__vcc__';
  const NET_GND = '__gnd__';
  const netTerms = new Map();
  const addTerm = (key, part, terminal) => {
    if (!netTerms.has(key)) netTerms.set(key, []);
    netTerms.get(key).push({ part, terminal });
  };
  addTerm(NET_VCC, vccId, 'vcc');
  addTerm(NET_GND, gndId, 'gnd');

  let synthCounter = 0;
  const synthKey = () => `syn:${synthCounter++}`;
  const netKeyOf = (bit) => {
    if (typeof bit === 'string' && bit.startsWith('syn:')) return bit;
    if (bit === '0') return NET_GND;
    if (bit === '1') return NET_VCC;
    if (bit === 'x' || bit === 'z') {
      warnings.push(`Yosys constant "${bit}" treated as 0 (no logic value in our engine)`);
      return NET_GND;
    }
    return `bit:${bit}`;
  };
  const connect = (bit, part, terminal) => addTerm(netKeyOf(bit), part, terminal);

  const io = { inputs: [], outputs: [] };
  const packing = { packages: {}, cells: {} };
  const packageStats = packing.packages;
  const cellStats = packing.cells;

  // ── module ports -> input switches + pull-downs / output LEDs ──
  const ports = module.ports && typeof module.ports === 'object' ? module.ports : {};
  for (const [portName, port] of Object.entries(ports)) {
    if (!port || typeof port !== 'object') continue;
    const bits = Array.isArray(port.bits) ? port.bits : [];
    const direction = port.direction;
    if (direction === 'input') {
      bits.forEach((bit, index) => {
        const suffix = bits.length > 1 ? `_${index}` : '';
        const switchId = uniqueId(`in_${portName}${suffix}`);
        const pullId = uniqueId(`rp_${portName}${suffix}`);
        addPart(switchId, 'switch', { closed: 0 });
        addPart(pullId, 'resistor', { ohms: 10000 });
        connect('1', switchId, 'a');
        connect(bit, switchId, 'b');
        connect(bit, pullId, 'a');
        connect('0', pullId, 'b');
        io.inputs.push({ port: portName, bit: index, switchId, pullDownId: pullId });
      });
    } else if (direction === 'output') {
      bits.forEach((bit, index) => {
        const suffix = bits.length > 1 ? `_${index}` : '';
        const ledId = uniqueId(`out_${portName}${suffix}`);
        const seriesId = uniqueId(`rs_${portName}${suffix}`);
        addPart(ledId, 'led', { vf: 2, color: 'red' });
        addPart(seriesId, 'resistor', { ohms: 330 });
        connect(bit, ledId, 'anode');
        const mid = `led:${ledId}`;
        addTerm(mid, ledId, 'cathode');
        addTerm(mid, seriesId, 'a');
        connect('0', seriesId, 'b');
        io.outputs.push({ port: portName, bit: index, ledId, resistorId: seriesId });
      });
    } else {
      warnings.push(`Unsupported Yosys port direction "${direction}" on port "${portName}" — skipped`);
    }
  }

  // ── package allocator: pack gates/DFFs into 74-series packages ──
  const packages = [];
  const allocSlot = (specKey) => {
    const spec = GATE_SPECS[specKey];
    let pkg = packages.find(p => p.specKey === specKey && p.usedSlots.size < spec.slots);
    if (!pkg) {
      const count = packages.filter(p => p.specKey === specKey).length + 1;
      const id = uniqueId(`u_${spec.kind}_${count}`);
      pkg = { id, specKey, kind: spec.kind, usedSlots: new Set() };
      packages.push(pkg);
      addPart(id, spec.kind, {});
      connect('1', id, 'vcc');
      connect('0', id, 'gnd');
      packageStats[spec.kind] = (packageStats[spec.kind] || 0) + 1;
    }
    const slot = pkg.usedSlots.size + 1;
    pkg.usedSlots.add(slot);
    return { partId: pkg.id, slot };
  };

  const allocGate = (specKey, inputBits) => {
    const spec = GATE_SPECS[specKey];
    const { partId, slot } = allocSlot(specKey);
    spec.inputs.forEach((pin, i) => connect(inputBits[i], partId, `${slot}${pin}`));
    return { partId, outTerminal: `${slot}${spec.output}` };
  };
  const gateToBit = (specKey, inputBits, outBit) => {
    const { partId, outTerminal } = allocGate(specKey, inputBits);
    connect(outBit, partId, outTerminal);
  };
  const gateToSynth = (specKey, inputBits) => {
    const key = synthKey();
    const { partId, outTerminal } = allocGate(specKey, inputBits);
    addTerm(key, partId, outTerminal);
    return key;
  };

  const dffSlot = (dataBit, clockBit, qBit, { negativeEdge = false } = {}) => {
    const { partId, slot } = allocSlot('dff');
    const clk = negativeEdge ? gateToSynth('not', [clockBit]) : clockBit;
    connect(dataBit, partId, `${slot}d`);
    connect(clk, partId, `${slot}clk`);
    connect(qBit, partId, `${slot}q`);
  };

  const cellBit = (cell, pin) => {
    const conn = cell.connections?.[pin];
    return Array.isArray(conn) && conn.length === 1 ? conn[0] : undefined;
  };
  const rejectCell = (name, cell) => {
    const type = typeof cell.type === 'string' ? cell.type : '(none)';
    unmapped.push({ ref: name, value: type, libsource: `yosys:${type}` });
    warnings.push(`Unsupported Yosys cell ${type} (${name}) — skipped`);
  };

  // ── cells ──────────────────────────────────────────────────────
  const cells = module.cells && typeof module.cells === 'object' ? module.cells : {};
  for (const [name, cell] of Object.entries(cells)) {
    if (!cell || typeof cell !== 'object') continue;
    const type = cell.type;
    if (typeof type !== 'string') { rejectCell(name, cell); continue; }
    cellStats[type] = (cellStats[type] || 0) + 1;

    if (type === '$_AND_' || type === '$_OR_' || type === '$_NAND_'
        || type === '$_NOR_' || type === '$_XOR_' || type === '$_NOT_') {
      const map = {
        '$_AND_': 'and', '$_OR_': 'or', '$_NAND_': 'nand',
        '$_NOR_': 'nor', '$_XOR_': 'xor', '$_NOT_': 'not',
      };
      const specKey = map[type];
      const spec = GATE_SPECS[specKey];
      const inputs = spec.inputs.map(pin => cellBit(cell, pin.toUpperCase()));
      const out = cellBit(cell, 'Y');
      if (inputs.some(b => b === undefined) || out === undefined) { rejectCell(name, cell); continue; }
      gateToBit(specKey, inputs, out);
      continue;
    }

    if (type === '$_XNOR_') {
      const a = cellBit(cell, 'A'), b = cellBit(cell, 'B'), y = cellBit(cell, 'Y');
      if (a === undefined || b === undefined || y === undefined) { rejectCell(name, cell); continue; }
      const x = gateToSynth('xor', [a, b]);
      gateToBit('not', [x], y);
      continue;
    }

    if (type === '$_ANDNOT_' || type === '$_ORNOT_') {
      const a = cellBit(cell, 'A'), b = cellBit(cell, 'B'), y = cellBit(cell, 'Y');
      if (a === undefined || b === undefined || y === undefined) { rejectCell(name, cell); continue; }
      const nb = gateToSynth('not', [b]);
      gateToBit(type === '$_ANDNOT_' ? 'and' : 'or', [a, nb], y);
      continue;
    }

    if (type === '$_MUX_') {
      const a = cellBit(cell, 'A'), b = cellBit(cell, 'B');
      const s = cellBit(cell, 'S'), y = cellBit(cell, 'Y');
      if (a === undefined || b === undefined || s === undefined || y === undefined) {
        rejectCell(name, cell); continue;
      }
      // Yosys $_MUX_: Y = S ? B : A, using four NAND gates.
      const ns = gateToSynth('not', [s]);
      const ta = gateToSynth('nand', [a, ns]);
      const tb = gateToSynth('nand', [b, s]);
      gateToBit('nand', [ta, tb], y);
      continue;
    }

    if (type === '$_DFF_P_' || type === '$_DFF_N_') {
      const d = cellBit(cell, 'D'), c = cellBit(cell, 'C'), q = cellBit(cell, 'Q');
      if (d === undefined || c === undefined || q === undefined) { rejectCell(name, cell); continue; }
      dffSlot(d, c, q, { negativeEdge: type === '$_DFF_N_' });
      continue;
    }

    if (type === '$_SDFF_PP0_' || type === '$_SDFF_PP1_'
        || type === '$_SDFF_NP0_' || type === '$_SDFF_NP1_') {
      const d = cellBit(cell, 'D'), c = cellBit(cell, 'C');
      const r = cellBit(cell, 'R'), q = cellBit(cell, 'Q');
      if (d === undefined || c === undefined || r === undefined || q === undefined) {
        rejectCell(name, cell); continue;
      }
      const resetToOne = type.endsWith('1_');
      let dEff;
      if (resetToOne) {
        // R ? 1 : D  ==  D | R
        dEff = gateToSynth('or', [d, r]);
      } else {
        // R ? 0 : D  ==  D & ~R
        const nr = gateToSynth('not', [r]);
        dEff = gateToSynth('and', [d, nr]);
      }
      dffSlot(dEff, c, q, { negativeEdge: type.startsWith('$_SDFF_N') });
      continue;
    }

    if (type === '$_SR_NN_' || type === '$_SR_NP_'
        || type === '$_SR_PN_' || type === '$_SR_PP_') {
      let s = cellBit(cell, 'S');
      let r = cellBit(cell, 'R');
      const q = cellBit(cell, 'Q');
      if (s === undefined || r === undefined || q === undefined) { rejectCell(name, cell); continue; }
      // Convert positive-polarity inputs to active-low for the NAND latch.
      if (type === '$_SR_NP_' || type === '$_SR_PP_') r = gateToSynth('not', [r]);
      if (type === '$_SR_PN_' || type === '$_SR_PP_') s = gateToSynth('not', [s]);
      // Cross-coupled NAND latch: Q = NAND(Sn, Qbar); Qbar = NAND(Rn, Q).
      const qbar = synthKey();
      gateToBit('nand', [s, qbar], q);
      const { partId, outTerminal } = allocGate('nand', [r, q]);
      addTerm(qbar, partId, outTerminal);
      continue;
    }

    rejectCell(name, cell);
  }

  // ── tie unused package inputs so nothing floats ────────────────
  for (const pkg of packages) {
    const spec = GATE_SPECS[pkg.specKey];
    for (let slot = 1; slot <= spec.slots; slot++) {
      const used = pkg.usedSlots.has(slot);
      if (pkg.specKey === 'dff') {
        // 74HC74 preset/clear are active-low; inactive is vcc.
        connect('1', pkg.id, `${slot}pre`);
        connect('1', pkg.id, `${slot}clr`);
        if (!used) {
          connect('0', pkg.id, `${slot}d`);
          connect('0', pkg.id, `${slot}clk`);
        }
      } else if (!used) {
        for (const pin of spec.inputs) connect('0', pkg.id, `${slot}${pin}`);
      }
    }
  }

  // ── nets -> wires (star from the first terminal) ───────────────
  for (const terms of netTerms.values()) {
    const seen = new Set();
    const unique = [];
    for (const t of terms) {
      const key = `${t.part}\u0000${t.terminal}`;
      if (seen.has(key)) continue;
      seen.add(key);
      unique.push(t);
    }
    if (unique.length < 2) continue;
    const first = unique[0];
    for (let i = 1; i < unique.length; i++) {
      const other = unique[i];
      if (first.part === other.part && first.terminal === other.terminal) continue;
      wires.push({
        from: first.part, fromTerminal: first.terminal,
        to: other.part, toTerminal: other.terminal,
      });
    }
  }

  return { parts, wires, warnings, unmapped, io, packing };
}
