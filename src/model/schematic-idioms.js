/**
 * Circuit idioms: small subcircuits people always draw the same way.
 *
 * Owner ruling 2026-12-23: a recognised idiom is placed from its template
 * as one more candidate layout, judged by the sheet's cost like every other
 * candidate; how far a drawing keeps each idiom's textbook shape is
 * reported beside the defect classes (scripts/schematic-idioms.mjs).
 *
 * findIdioms(parts, nets, isSupply) -> [{idiom, roles: {role: partId}}]
 *   parts     the circuit's parts ({id, kind})
 *   nets      resolved nets ({id, terminals: [{part, terminal}]})
 *   supply    (netId) -> 'vcc' | 'gnd' | null
 *
 * Each idiom names its parts by role, and IDIOM_SHAPES says where each role
 * sits relative to the others in the textbook drawing (dx, dy signs:
 * -1 left/above, 0 level, +1 right/below). A part is in one idiom at most
 * (a follower's source and load are only referred to, see 'follower');
 * idioms are tried in the order of IDIOMS, larger first.
 */

const BJT = new Set(['npn', 'pnp', 'phototransistor']);
const CAP = new Set(['capacitor', 'polarized_cap']);
const RES = new Set(['resistor', 'potentiometer']);
const OPAMP = new Set(['opamp', 'lm358', 'lm324', 'lm339', 'lm393']);
const METER = new Set(['voltmeter', 'ammeter', 'analog_meter', 'oscilloscope', 'meter']);
const LOAD = new Set(['led', 'light_bulb', 'relay', 'buzzer', 'piezo', 'dc_motor', 'motor', 'speaker', 'resistor']);

function index(parts, nets) {
  const kind = new Map(parts.map(p => [p.id, p.kind]));
  const netOf = new Map();                 // `${part}.${terminal}` -> netId
  const on = new Map();                    // netId -> [{part, terminal}]
  for (const n of nets) {
    const ts = n.terminals.filter(t => kind.has(t.part));
    on.set(n.id, ts);
    for (const t of ts) netOf.set(`${t.part}.${t.terminal}`, n.id);
  }
  const pin = (part, ...names) => {
    for (const nm of names) { const n = netOf.get(`${part}.${nm}`); if (n) return n; }
    return null;
  };
  // the other lead of a two-terminal part
  const other = (part, netId) => {
    const ns = [...netOf.entries()].filter(([k]) => k.startsWith(`${part}.`)).map(([, n]) => n);
    if (ns.length !== 2) return null;
    return ns[0] === netId ? ns[1] : ns[1] === netId ? ns[0] : null;
  };
  return {kind, on, pin, other};
}

const IDIOMS = [
  // Q1, Q2 cross-coupled through C1 (Q1.C -> Q2.B) and C2 (Q2.C -> Q1.B):
  // drawn symmetric, the transistors level, the capacitors crossing over
  // between them, collector resistors above.
  ['astable', (x, used) => {
    const out = [];
    const bjts = [...x.kind].filter(([id, k]) => BJT.has(k) && !used.has(id)).map(([id]) => id);
    for (let i = 0; i < bjts.length; i++) for (let j = i + 1; j < bjts.length; j++) {
      const [a, b] = [bjts[i], bjts[j]];
      const cap = (from, to) => [...x.kind].find(([id, k]) => CAP.has(k) && !used.has(id) &&
        x.other(id, x.pin(from, 'collector')) === x.pin(to, 'base') && x.pin(to, 'base'))?.[0];
      const c1 = cap(a, b), c2 = cap(b, a);
      if (!c1 || !c2 || c1 === c2) continue;
      const roles = {q1: a, q2: b, c1, c2};
      const rc = (q) => x.on.get(x.pin(q, 'collector'))?.find(t => RES.has(x.kind.get(t.part)) || LOAD.has(x.kind.get(t.part)))?.part;
      const rb = (q, not) => x.on.get(x.pin(q, 'base'))?.find(t => RES.has(x.kind.get(t.part)) && t.part !== not)?.part;
      const r1 = rc(a), r2 = rc(b);
      if (r1 && !used.has(r1)) roles.rc1 = r1;
      if (r2 && !used.has(r2) && r2 !== r1) roles.rc2 = r2;
      const b1 = rb(a, roles.rc1), b2 = rb(b, roles.rc2);
      if (b1 && !Object.values(roles).includes(b1)) roles.rb1 = b1;
      if (b2 && !Object.values(roles).includes(b2)) roles.rb2 = b2;
      out.push(roles);
      for (const id of Object.values(roles)) used.add(id);
    }
    return out;
  }],
  // A 555 with threshold and trigger joined: timing resistors above, the
  // timing capacitor below to ground.
  ['555-astable', (x, used) => {
    const out = [];
    for (const [id, k] of x.kind) {
      if ((k !== '555' && k !== 'timer_555') || used.has(id)) continue;
      const th = x.pin(id, 'threshold'), tr = x.pin(id, 'trigger');
      if (!th || th !== tr) continue;
      const roles = {u: id};
      const ct = x.on.get(th).find(t => CAP.has(x.kind.get(t.part)) && !used.has(t.part))?.part;
      if (ct) roles.ct = ct;
      const dis = x.pin(id, 'discharge');
      const rb = x.on.get(th).find(t => RES.has(x.kind.get(t.part)) && x.other(t.part, th) === dis)?.part;
      if (rb) roles.rb = rb;
      const ra = dis && x.on.get(dis).find(t => RES.has(x.kind.get(t.part)) && t.part !== rb)?.part;
      if (ra) roles.ra = ra;
      out.push(roles);
      for (const p of Object.values(roles)) used.add(p);
    }
    return out;
  }],
  // A transistor switch: base resistor in from the left, load above the
  // collector, emitter to ground below.
  ['switch', (x, used, supply) => {
    const out = [];
    for (const [id, k] of x.kind) {
      if (!BJT.has(k) && k !== 'nmos' || used.has(id)) continue;
      const e = x.pin(id, 'emitter', 'source'), c = x.pin(id, 'collector', 'drain'), b = x.pin(id, 'base', 'gate');
      if (!e || !c || !b || supply(e) !== 'gnd') continue;
      const rb = x.on.get(b).find(t => RES.has(x.kind.get(t.part)) && !used.has(t.part) && supply(x.other(t.part, b)) !== 'gnd')?.part;
      const load = x.on.get(c).find(t => t.part !== id && LOAD.has(x.kind.get(t.part)) && !used.has(t.part) && t.part !== rb)?.part;
      if (!rb || !load) continue;
      out.push({q: id, rb, load});
      for (const p of [id, rb, load]) used.add(p);
    }
    return out;
  }],
  // Two resistors in series from VCC to GND: stacked, the tap between.
  // An op-amp with a feedback resistor from OUT to its - input: the
  // feedback resistor lies over the triangle, lead to lead from - to OUT.
  // Inverting: the input resistor comes in level with -, from the left.
  // Non-inverting: the resistor from - to ground continues the feedback row
  // to the left (the input arrives on +).
  ['opamp', (x, used, supply) => {
    const out = [];
    for (const [u, k] of x.kind) {
      if (!OPAMP.has(k) || used.has(u)) continue;
      const nInn = x.pin(u, 'inn'), nOut = x.pin(u, 'out'), nInp = x.pin(u, 'inp');
      if (!nInn || !nOut || !nInp || nInn === nOut) continue;
      const onInn = (x.on.get(nInn) || []).filter(t => t.part !== u && RES.has(x.kind.get(t.part)) &&
        x.kind.get(t.part) !== 'potentiometer' && !used.has(t.part));
      const rf = onInn.find(t => x.other(t.part, nInn) === nOut)?.part;
      if (!rf) continue;
      const rest = onInn.filter(t => t.part !== rf && x.other(t.part, nInn));
      if (rest.length !== 1) continue;
      const rx = rest[0].part;
      const far = x.other(rx, nInn);
      if (far === nOut) continue;
      const idiom = supply(far) === 'gnd' ? 'noninverting' : supply(nInp) === 'gnd' || !supply(far) ? 'inverting' : null;
      if (!idiom) continue;
      out.push(idiom === 'inverting' ? {idiom, u, rf, rin: rx} : {idiom, u, rf, rg: rx});
      used.add(u); used.add(rf); used.add(rx);
    }
    return out;
  }],
  // Stage 11x-idioms: a voltage follower (OUT tied to its own - input, the
  // signal on +): the source comes in from the left, the load leaves on the
  // right, the feedback is a short loop over the triangle. A unit whose +
  // sits on a supply is an unused section, not a follower. The source and
  // the load are shared roles: they may belong to another idiom as well
  // (a buffered divider), so they are not taken.
  ['follower', (x, used, supply) => {
    const out = [];
    for (const [u, k] of x.kind) {
      if (!OPAMP.has(k) || used.has(u)) continue;
      const nInn = x.pin(u, 'inn'), nOut = x.pin(u, 'out'), nInp = x.pin(u, 'inp');
      if (!nInn || nInn !== nOut || !nInp || nInp === nInn || supply(nInp)) continue;
      const pick = (n) => (x.on.get(n) || []).map(t => t.part).find(p => p !== u && !METER.has(x.kind.get(p)));
      const src = pick(nInp);
      if (!src) continue;
      const roles = {u, src};
      const load = pick(nOut);
      if (load && load !== src) roles.load = load;
      out.push(roles);
      used.add(u);
    }
    return out;
  }],
  // Stage 11x-idioms: a comparator against a reference divider (an
  // amplifier without feedback, one input fed by two resistors from VCC
  // and to GND): the divider stands left of the triangle, beside the input
  // it feeds, its tap level with it.
  ['comparator', (x, used, supply) => {
    const out = [];
    for (const [u, k] of x.kind) {
      if (!OPAMP.has(k) || used.has(u)) continue;
      const nInn = x.pin(u, 'inn'), nOut = x.pin(u, 'out'), nInp = x.pin(u, 'inp');
      if (!nInn || !nOut || !nInp || new Set([nInn, nOut, nInp]).size !== 3) continue;
      // no feedback: nothing joins OUT to an input
      const ins = new Set([nInn, nInp]);
      if ((x.on.get(nOut) || []).some(t => t.part !== u && ins.has(x.other(t.part, nOut)))) continue;
      for (const n of [nInn, nInp]) {
        if (supply(n)) continue;
        const res = (x.on.get(n) || []).filter(t => x.kind.get(t.part) === 'resistor' && !used.has(t.part));
        const top = res.find(t => supply(x.other(t.part, n)) === 'vcc')?.part;
        const bot = res.find(t => supply(x.other(t.part, n)) === 'gnd')?.part;
        if (!top || !bot) continue;
        out.push({u, top, bot});
        for (const p of [u, top, bot]) used.add(p);
        break;
      }
    }
    return out;
  }],
  ['divider', (x, used, supply) => {
    const out = [];
    for (const [id, k] of x.kind) {
      if (!RES.has(k) || k === 'potentiometer' || used.has(id)) continue;
      for (const [netId, ts] of x.on) {
        if (supply(netId)) continue;
        const top = id;
        if (supply(x.other(top, netId)) !== 'vcc') continue;
        const bot = ts.find(t => t.part !== top && x.kind.get(t.part) === 'resistor' && !used.has(t.part) &&
          supply(x.other(t.part, netId)) === 'gnd')?.part;
        if (!bot) continue;
        out.push({top, bot});
        used.add(top); used.add(bot);
        break;
      }
    }
    return out;
  }],
];

/** Where each role sits relative to another in the textbook drawing:
 *  [roleA, roleB, dx, dy] -- B is left (-1) / level (0) / right (+1) of A,
 *  above (-1) / level (0) / below (+1). null = either. */
export const IDIOM_SHAPES = {
  astable: [['q1', 'q2', 1, 0], ['rc1', 'q1', null, 1], ['rc2', 'q2', null, 1], ['c1', 'q1', 1, -1], ['c2', 'q2', -1, -1]],
  // the timing column on the discharge side, whichever side that is
  '555-astable': [['ra', 'rb', 0, 1], ['rb', 'ct', 0, 1], ['u', 'ct', null, 1]],
  switch: [['q', 'rb', -1, null], ['q', 'load', null, -1]],
  divider: [['top', 'bot', 0, 1]],
  inverting: [['u', 'rf', 0, -1], ['u', 'rin', -1, 0]],
  noninverting: [['u', 'rf', 0, -1], ['rf', 'rg', -1, 0]],
  follower: [['u', 'src', -1, null], ['u', 'load', 1, null]],
  comparator: [['top', 'bot', 0, 1], ['u', 'top', -1, null]],
};

export function findIdioms(parts, nets, supply) {
  const x = index(parts, nets);
  const used = new Set();
  const found = [];
  for (const [idiom, find] of IDIOMS) {
    // a recogniser may name the variant it found (inverting / noninverting)
    for (const {idiom: named, ...roles} of find(x, used, supply)) found.push({idiom: named ?? idiom, roles});
  }
  return found;
}

/** How many of an idiom's shape relations a drawing keeps.
 *  pos: partId -> {x, y} (symbol centres). Level = within `level` px. */
export function idiomShape(found, pos, level = 12) {
  let agree = 0, n = 0;
  const miss = [];
  for (const {idiom, roles} of found) {
    for (const [ra, rb, dx, dy] of IDIOM_SHAPES[idiom] ?? []) {
      const a = pos.get(roles[ra]), b = pos.get(roles[rb]);
      if (!a || !b) continue;
      const sg = (d) => (Math.abs(d) <= level ? 0 : Math.sign(d));
      const ok = (dx === null || sg(b.x - a.x) === dx) && (dy === null || sg(b.y - a.y) === dy);
      n++; if (ok) agree++; else miss.push(`${idiom}:${ra}/${rb}`);
    }
  }
  return {agree, n, miss};
}
