/**
 * Multi-unit chips drawn per unit (stage 11t). A dual op-amp (lm358) or a
 * quad gate (74hc00) is one part with sections `1_pos/1_neg/1_out` or
 * `1a/1b/1y`; people draw one triangle or gate per used section and the
 * supply once, and the drawing as one labelled box hid what the circuit is.
 *
 * splitUnits(parts, nets) -> {parts, nets, units} or null when nothing
 * splits. Each wired section becomes a part `<id>:<A..>` with the art's own
 * terminal names (inn/inp/out, a/b/y); the supply goes on unit A of an
 * op-amp (its triangle carries V+ / V-) and on a power unit `<id>:P` of a
 * gate chip, as KiCad draws it. Nets are rewritten to the unit parts.
 *
 * restoreUnits(projection, units) marks each unit symbol with `part` (the
 * chip's id) and `unit` (its letter) and gives its pins back the chip's
 * terminal names, so every consumer that reads a drawing back as the
 * circuit (the audit, the read-back gates) maps `s.part ?? s.id` and the
 * pin name onto the solver's terminals unchanged.
 */

const OPAMP_KINDS = new Set(['lm358', 'lm324', 'lm339', 'lm393']);
const GATE_KINDS = {
  '74hc00': 'gate_nand', '74ls00': 'gate_nand', '74hc132': 'gate_nand',
  '74hc08': 'gate_and', '74ls08': 'gate_and',
  '74hc32': 'gate_or', '74ls32': 'gate_or',
  '74hc86': 'gate_xor',
  '74hc02': 'gate_nor',
  '74hc04': 'gate_not', '74ls04': 'gate_not', '74hc14': 'gate_not',
};
// a quad/hex gate chip or one of its units (stage 11z: glue logic)
export const isGateKind = (kind) => !!GATE_KINDS[kind] || /^gate_/.test(String(kind));
const SUPPLY = /^(vcc|gnd|vdd|vss|v\+|v-)$/i;
const LETTERS = 'ABCDEFGH';

function sectionOf(kind, terminal) {
  const t = String(terminal).toLowerCase();
  if (OPAMP_KINDS.has(kind)) {
    const m = /^(\d)_(pos|neg|out)$/.exec(t);
    return m ? {n: Number(m[1]), name: {pos: 'inp', neg: 'inn', out: 'out'}[m[2]]} : null;
  }
  if (GATE_KINDS[kind]) {
    const m = /^(\d)(a|b|y)$/.exec(t);
    return m ? {n: Number(m[1]), name: m[2]} : null;
  }
  return null;
}

export function splitUnits(parts, nets) {
  const wired = new Map(); // partId -> Set(terminal)
  // a terminal alone on its net is not drawn as a pin, so it is not wired
  for (const n of nets) if ((n.terminals || []).length >= 2) for (const t of n.terminals) {
    if (!wired.has(t.part)) wired.set(t.part, new Set());
    wired.get(t.part).add(t.terminal);
  }
  const units = new Map();   // unit id -> {part, letter, names: Map(unitTerminal -> chipTerminal)}
  const route = new Map();   // `${part}\u0000${terminal}` -> {id, terminal}
  const out = [];
  let any = false;
  for (const p of parts) {
    const unitKind = OPAMP_KINDS.has(p.kind) ? 'opamp' : GATE_KINDS[p.kind];
    const ts = [...(wired.get(p.id) ?? [])];
    // every wired terminal must be a section pin or the supply; anything
    // else (an unknown pin) keeps the chip as one box
    if (!unitKind || !ts.length || ts.some(t => !sectionOf(p.kind, t) && !SUPPLY.test(t))) { out.push(p); continue; }
    // a section is a unit only when every lead of its art is wired: an
    // unused gate (inputs tied to a rail, output open) drawn as a gate would
    // show a lead reaching nothing. Those pins stay on the chip's rest box.
    const need = unitKind === 'opamp' ? ['inp', 'inn', 'out'] : unitKind === 'gate_not' ? ['a', 'y'] : ['a', 'b', 'y'];
    const bySection = new Map();
    for (const t of ts) {
      const sec = sectionOf(p.kind, t);
      if (!sec) continue;
      if (!bySection.has(sec.n)) bySection.set(sec.n, new Map());
      bySection.get(sec.n).set(sec.name, t);
    }
    const whole = [...bySection.keys()].sort((a, b) => a - b).filter(n => need.every(k => bySection.get(n).has(k)));
    if (!whole.length) { out.push(p); continue; }
    any = true;
    const supply = ts.filter(t => SUPPLY.test(t));
    const rest = ts.filter(t => { const sec = sectionOf(p.kind, t); return sec && !whole.includes(sec.n); });
    whole.forEach((n, k) => {
      const letter = LETTERS[k];
      const id = `${p.id}:${letter}`;
      const names = new Map(bySection.get(n));
      // the op-amp's supply rides on unit A's triangle (opamp_pwr)
      const withSupply = unitKind === 'opamp' && k === 0 && supply.length;
      if (withSupply) for (const t of supply) names.set(String(t).toLowerCase(), t);
      const kind = withSupply ? p.kind : unitKind;
      out.push({...p, id, kind, declName: undefined, terminals: [...names.keys()], unitOf: p.id});
      units.set(id, {part: p.id, letter, names});
      for (const [u, t] of names) route.set(`${p.id}\u0000${t}`, {id, terminal: u});
    });
    // the rest box: a gate chip's supply, and any section not drawn as a unit
    // (keeps the chip's terminal names, so the art reaches none of them and
    // it is drawn as a labelled box)
    const boxed = [...rest, ...(unitKind === 'opamp' ? [] : supply)];
    if (boxed.length) {
      const id = `${p.id}:P`;
      const names = new Map(boxed.map(t => [t, t]));
      out.push({...p, id, kind: p.kind, declName: undefined, terminals: boxed, unitOf: p.id, powerUnit: true});
      units.set(id, {part: p.id, letter: 'P', names});
      for (const t of boxed) route.set(`${p.id}\u0000${t}`, {id, terminal: t});
    }
  }
  if (!any) return null;
  const newNets = nets.map(n => ({...n, terminals: (n.terminals || []).map(t => {
    const r = route.get(`${t.part}\u0000${t.terminal}`);
    return r ? {...t, part: r.id, terminal: r.terminal} : t;
  })}));
  return {parts: out, nets: newNets, units};
}

export function restoreUnits(projection, units) {
  for (const s of projection.symbols) {
    const u = units.get(s.id);
    if (!u) continue;
    s.part = u.part;
    s.unit = u.letter;
    for (const pin of s.pins || []) {
      const chip = u.names.get(pin.name) ?? u.names.get(String(pin.name).toLowerCase());
      if (chip != null) { pin.display = pin.display ?? pin.name; pin.name = chip; }
    }
  }
  return projection;
}

/** The label of a unit: the chip's shown name plus its letter (U1A; amp.A). */
export function unitLabel(chipName, letter) {
  return /\d$/.test(chipName) ? `${chipName}${letter}` : `${chipName}.${letter}`;
}
