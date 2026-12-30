// The schematic is a PROJECTION: every part becomes a symbol, every engine
// net becomes a routed wire touching exactly its pins, deterministically.
import './_setup.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Circuit, resetIds, terminalsForKind } from '../src/model/circuit.js';
import { projectSchematic, layoutCount, routeCount, mirrorProjection } from '../src/model/schematic-projection.js';
import { FOOTPRINTS, computeLeadMap } from '../src/model/footprints.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync, readFileSync } from 'node:fs';

test('dense candidates share routing work without pruning the search or reusing an old drawing', () => {
  const parts = [0, 1, 2].map(i => ({
    id: 'U' + i, kind: 'generic_ic', params: {},
    terminals: [...Array.from({ length: 24 }, (_, j) => 'p' + j), 'gnd'],
  }));
  const nets = [0, 1, 2].map(j => ({
    id: 'bus' + j, terminals: parts.map((p, i) => ({ part: p.id, terminal: 'p' + (j * (i + 1) + i) })),
  }));
  nets.push({ id: 'G', terminals: parts.flatMap(p =>
    p.terminals.slice(9).map(terminal => ({ part: p.id, terminal }))) });

  function run(noRouteReuse) {
    const layouts = layoutCount, routes = routeCount;
    const previews = [];
    const result = projectSchematic(parts, nets, {
      noRouteReuse, onFirstLayout: p => previews.push(structuredClone(p)),
    });
    assert.equal(previews.length, 1);
    assert.equal(previews[0].symbols.flatMap(s => s.pins).length, 57);
    return { result, previews, layouts: layoutCount - layouts, routes: routeCount - routes };
  }
  const plain = run(true), shared = run(false);
  assert.ok(shared.routes * 2 < plain.routes, JSON.stringify([shared.routes, plain.routes]));
  assert.equal(shared.layouts, plain.layouts);
  assert.deepEqual(shared.result, plain.result);
  assert.deepEqual(shared.result._flags, plain.result._flags);
  assert.deepEqual(shared.result._layoutOpts, plain.result._layoutOpts);
  assert.deepEqual(shared.previews, plain.previews);
  parts[0].declName = 'NewSocket';
  const next = run(false);
  assert.equal(next.result.symbols[0].label, 'NewSocket');
  assert.equal(next.routes, shared.routes);
});

const buildSeated = () => {
  resetIds();
  const c = new Circuit(5.0);
  const bb = c.addPart('breadboard', {}, 500, 300);
  const bat = c.addPart('vsource', { volts: 5 }, 100, 100);
  const r1 = c.addPart('resistor', { ohms: 1000 }, 0, 0);
  const led = c.addPart('led', { color: 'red' }, 0, 0);
  c.seatPart(r1.id, bb.id, computeLeadMap(FOOTPRINTS.resistor, 'b5'));
  c.seatPart(led.id, bb.id, computeLeadMap(FOOTPRINTS.led, 'c9'));
  c.addTapWire(bat.id, 'pos', bb.id, 'a5');
  c.addTapWire(bat.id, 'neg', bb.id, 'a10');
  return c;
};

test('projection: symbols for electrical parts, breadboard excluded', () => {
  const c = buildSeated();
  const proj = projectSchematic(c.parts, c.board.getNets());
  const kinds = proj.symbols.map(s => s.kind).sort();
  // With no explicit GND part, the source's negative terminal is still the
  // reference node, and the drawing must say so: as a ground PORT on that
  // net, not as a separate symbol (docs/SCHEMATIC-READABILITY-PLAN.md).
  assert.deepEqual(kinds, ['led', 'resistor', 'vsource']);
  const negNet = proj.symbols.find(s => s.kind === 'vsource').pins.find(p => p.name === 'neg').netId;
  assert.ok(proj.netLabels.some(l => l.port === 'gnd' && l.netId === negNet),
    'the reference node carries a ground port');
  assert.ok(!proj.symbols.some(s => s.kind === 'breadboard'));
  // The source anchors the left.
  const src = proj.symbols.find(s => s.kind === 'vsource');
  for (const s of proj.symbols) assert.ok(src.col <= s.col, `${s.kind} right of source`);
});

test('projection: every multi-pin net routes and touches its pins', () => {
  const c = buildSeated();
  const nets = c.board.getNets();
  const proj = projectSchematic(c.parts, nets);
  // The seated chain: bat.pos—R.a and R.b—LED.anode and LED.cathode—bat.neg
  // = 3 electrical nets. A route that would cross a component is represented
  // by repeated net-label stubs rather than a misleading line through it.
  const routedIds = new Set([
    ...proj.wires.map(w => w.netId), ...proj.netLabels.map(l => l.netId),
  ]);
  assert.equal(routedIds.size, 3, JSON.stringify([...routedIds]));
  for (const w of proj.wires) {
    const pinPts = proj.symbols.flatMap(s => s.pins).filter(p => p.netId === w.netId);
    assert.ok(pinPts.length >= 2);
    for (const p of pinPts) {
      const touched = (w.segments || w.stubs).some(seg =>
        (seg[0].x === p.x && seg[0].y === p.y) || (seg[1].x === p.x && seg[1].y === p.y));
      assert.ok(touched, `wire ${w.netId} touches pin at ${p.x},${p.y}`);
    }
  }
  for (const netId of routedIds) {
    const pinPts = proj.symbols.flatMap(s => s.pins).filter(p => p.netId === netId);
    for (const p of pinPts) {
      const directlyTouched = proj.wires.filter(w => w.netId === netId)
        .some(w => (w.segments || w.stubs).some(seg =>
          (seg[0].x === p.x && seg[0].y === p.y) || (seg[1].x === p.x && seg[1].y === p.y)));
      const labelTouched = proj.netLabels.filter(l => l.netId === netId)
        .some(l => l.x1 === p.x && l.y1 === p.y);
      assert.ok(directlyTouched || labelTouched, `net ${netId} touches pin at ${p.x},${p.y}`);
    }
  }
});

test('projection is deterministic and pure', () => {
  const c = buildSeated();
  const nets = c.board.getNets();
  const a = JSON.stringify(projectSchematic(c.parts, nets));
  const b = JSON.stringify(projectSchematic(c.parts, nets));
  assert.equal(a, b);
  // And calling it twice mutated nothing: the circuit still solves the same.
  c.board.advanceTo(25_000_000n);
  const led = c.parts.find(p => p.kind === 'led');
  assert.ok(c.board.ledBrightness(led.id) > 0.1, 'projection did not disturb the model');
});

test('many-pin parts split pins across both sides', () => {
  resetIds();
  const c = new Circuit(5.0);
  c.addPart('shift_register', {}, 200, 200);
  const proj = projectSchematic(c.parts, c.board.getNets());
  const sr = proj.symbols[0];
  const left = sr.pins.filter(p => p.side === 'left').length;
  const right = sr.pins.filter(p => p.side === 'right').length;
  assert.ok(left >= 1 && right >= 1);
  assert.equal(left + right, sr.pins.length);
});

test('projection produces non-zero width and height', () => {
  // The SVG was height="100%" with no definite parent → zero pixels.
  // This test asserts the property that would have caught it: the
  // projection dimensions are positive, so an SVG with viewBox set
  // to them has intrinsic aspect ratio and renders at non-zero size.
  const c = buildSeated();
  const proj = projectSchematic(c.parts, c.board.getNets());
  assert.ok(proj.width > 0, `projection width must be > 0, got ${proj.width}`);
  assert.ok(proj.height > 0, `projection height must be > 0, got ${proj.height}`);
  // A two-part circuit should not be absurdly small
  assert.ok(proj.width >= 100, `width ${proj.width} too small for a real schematic`);
  assert.ok(proj.height >= 50, `height ${proj.height} too small for a real schematic`);
});

test('connected circuit must project at least one net (the LED chaser defect)', () => {
  // A 20-symbol LED chaser rendered every part and drew ZERO wire nets.
  // The parts floated disconnected. Root cause: wire terminals referenced
  // friendly names (data/clock/latch/Q0) but sidecar-derived terminals
  // used DIP datasheet names (ser/srclk/rclk/qa). _syncNetlist silently
  // produced 0 nets and the schematic faithfully rendered nothing wrong.
  //
  // This test pins the property: a circuit with connected parts must
  // produce at least one net, and a projection with symbols but zero
  // wires is a failure regardless of how it looks.
  resetIds();
  const c = new Circuit(5.0);
  const vcc = c.addPart('vcc', {}, 0, 0);
  const gnd = c.addPart('gnd', {}, 0, 0);
  const sr = c.addPart('shift_register', {}, 0, 0);
  const r1 = c.addPart('resistor', { ohms: 220 }, 0, 0);
  const led1 = c.addPart('led', { vf: 2.0 }, 0, 0);
  const mcu = c.addPart('mcu', { pins: ['P1.0', 'P1.1', 'P1.2'] }, 0, 0);

  c.addWire(vcc.id, 'vcc', r1.id, 'a');
  c.addWire(r1.id, 'b', led1.id, 'anode');
  c.addWire(led1.id, 'cathode', gnd.id, 'gnd');
  c.addWire(mcu.id, 'P1.0', sr.id, 'data');
  c.addWire(mcu.id, 'P1.1', sr.id, 'clock');
  c.addWire(mcu.id, 'P1.2', sr.id, 'latch');

  const nets = c.board.getNets();
  assert.ok(nets.length >= 3, `connected circuit must have nets, got ${nets.length}`);

  const proj = projectSchematic(c.parts, nets);
  assert.ok(proj.symbols.length >= 4, `expected >=4 symbols, got ${proj.symbols.length}`);
  assert.ok(proj.wires.length >= 3,
    `a projection with ${proj.symbols.length} symbols must have wires, got ${proj.wires.length} — ` +
    'parts floating disconnected is the LED chaser defect');
});

test('dense parallel ranks wrap into readable column bands', () => {
  const parts = [{ id: 'VCC', kind: 'vcc', terminals: ['vcc'] }];
  const nets = [];
  for (let i = 0; i < 32; i++) {
    parts.push({ id: `led${i}`, kind: 'led', terminals: ['anode', 'cathode'] });
    nets.push({ id: `n${i}`, terminals: [
      { part: 'VCC', terminal: 'vcc' }, { part: `led${i}`, terminal: 'anode' },
    ] });
  }
  const projected = projectSchematic(parts, nets);
  assert.ok(projected.height < 1200, `dense projection is ${projected.height} units tall`);
  assert.ok(projected.width > 500, 'parallel parts use more than one visual column');
});

test('dense digital circuits use labelled stubs instead of a trunk thicket', () => {
  const sourceTerms = Array.from({length: 20}, (_, i) => `s${i}`);
  const parts = [{id: 'src', kind: 'mcu', terminals: sourceTerms}];
  const nets = [];
  for (let i = 0; i < 20; i++) {
    parts.push({id: `chip${i}`, kind: 'mcu', terminals: ['a', 'b']});
    nets.push({id: `bus${i}`, terminals: [
      {part: 'src', terminal: `s${i}`}, {part: `chip${i}`, terminal: 'a'}
    ]});
  }
  const p = projectSchematic(parts, nets);
  // Stage 4: the 20-pin part is a hub, each chip hangs at its pin, and a
  // dense hub sheet keeps a wire only where it crosses nothing (no thicket);
  // anything else is labelled. Every net is drawn one way, never both.
  assert.equal(p.labelledRouting, false);
  const segs = p.wires.flatMap(w => (w.segments ?? [[{x: w.trunk.x, y: w.trunk.y1}, {x: w.trunk.x, y: w.trunk.y2}], ...w.stubs])
    .map(([a, b]) => ({net: w.netId, a, b})));
  const crosses = (s, t) => {
    const h = s.a.y === s.b.y ? s : t, v = s.a.y === s.b.y ? t : s;
    if (h.a.y !== h.b.y || v.a.x !== v.b.x) return false;
    return v.a.x > Math.min(h.a.x, h.b.x) && v.a.x < Math.max(h.a.x, h.b.x) &&
      h.a.y > Math.min(v.a.y, v.b.y) && h.a.y < Math.max(v.a.y, v.b.y);
  };
  // A trunk crosses nothing; a blocked two-pin detour may cross ONE wire
  // rather than become two labels (STRICT_PAIR_CROSSINGS, stage 4e).
  const crossed = new Map();
  for (const s of segs) for (const t of segs) {
    if (s.net !== t.net && crosses(s, t)) crossed.set(s.net, (crossed.get(s.net) || 0) + 1);
  }
  const trunkNets = new Set(p.wires.filter(w => w.trunk).map(w => w.netId));
  for (const [net, n] of crossed) {
    assert.ok(n <= 2, `${net} crosses ${n} wires`);
    // a crossing always involves at least one detour, never two trunks
  }
  for (const s of segs) for (const t of segs) {
    if (s.net !== t.net && crosses(s, t)) {
      assert.ok(!(trunkNets.has(s.net) && trunkNets.has(t.net)), `trunks ${s.net} and ${t.net} cross`);
    }
  }
  const copper = new Set(p.wires.map(w => w.netId));
  const labelled = new Set(p.netLabels.map(l => l.netId));
  for (let i = 0; i < 20; i++) {
    const id = `bus${i}`;
    assert.ok(copper.has(id) !== labelled.has(id), `${id} drawn exactly one way`);
  }
});

test('tall multi-pin packages never overlap vertically in a column', () => {
  const parts = [];
  const nets = [];
  for (let i = 0; i < 3; i++) {
    const terminals = Array.from({length: 20}, (_, n) => `p${n}`);
    parts.push({id: `ic${i}`, kind: 'mcu', terminals});
    for (const terminal of terminals) nets.push({id: `${i}-${terminal}`, terminals: [
      {part: `ic${i}`, terminal}, {part: 'sink', terminal: `${i}-${terminal}`}
    ]});
  }
  parts.push({id: 'sink', kind: 'mcu', terminals: nets.map(n => n.id)});
  const p = projectSchematic(parts, nets);
  // `sink` is a hub (stage 4), so the chips may sit on either side of it;
  // the rule is about chips sharing a column.
  const chips = p.symbols.filter(s => s.id.startsWith('ic')).sort((a, b) => a.y - b.y);
  const columns = Map.groupBy(chips, s => s.x);
  assert.ok([...columns.values()].some(c => c.length > 1), 'the fixture stacks chips in one column');
  for (const col of columns.values()) {
    for (let i = 1; i < col.length; i++) {
      const a = col[i - 1], b = col[i];
      assert.ok(b.y - a.y >= 190, `${a.id} and ${b.id} are vertically separated`);
    }
  }
});

test('transistors and potentiometers use the terminals drawn by their symbols', () => {
  const parts = [
    {id: 'q', kind: 'npn', terminals: ['base', 'collector', 'emitter']},
    {id: 'pot', kind: 'potentiometer', terminals: ['a', 'b', 'wiper']},
  ];
  const p = projectSchematic(parts, [
    {id: 'n1', terminals: [{part: 'q', terminal: 'base'}, {part: 'pot', terminal: 'a'}]},
    {id: 'n2', terminals: [{part: 'q', terminal: 'collector'}, {part: 'pot', terminal: 'b'}]},
    {id: 'n3', terminals: [{part: 'q', terminal: 'emitter'}, {part: 'pot', terminal: 'wiper'}]},
  ]);
  const q = p.symbols.find(s => s.id === 'q');
  const pot = p.symbols.find(s => s.id === 'pot');
  // In the symbol's own frame: a part on the hub's left is drawn mirrored
  // (stage 4h), which flips x and the side, never which lead is which.
  const MIRROR = {left: 'right', right: 'left', top: 'top', bottom: 'bottom'};
  const local = (s, name) => {
    const pin = s.pins.find(x => x.name === name);
    const x = pin.x - s.x;
    return s.flipped ? {x: -x, y: pin.y - s.y, side: MIRROR[pin.side]} : {x, y: pin.y - s.y, side: pin.side};
  };
  assert.deepEqual(local(q, 'base'), {x: -30, y: 0, side: 'left'});
  assert.deepEqual(local(q, 'collector'), {x: 30, y: -12, side: 'right'});
  assert.deepEqual(local(q, 'emitter'), {x: 30, y: 12, side: 'right'});
  assert.deepEqual(local(pot, 'wiper'), {x: 0, y: -30, side: 'top'});
});

test('a route through a foreign symbol is replaced by net labels', () => {
  const parts = [
    {id: 'src', kind: 'vcc', terminals: ['vcc']},
    {id: 'middle', kind: 'resistor', terminals: ['a', 'b']},
    {id: 'sink', kind: 'led', terminals: ['anode', 'cathode']},
  ];
  const nets = [
    {id: 'crossing', terminals: [
      {part: 'src', terminal: 'vcc'}, {part: 'sink', terminal: 'anode'},
    ]},
    {id: 'places-middle', terminals: [
      {part: 'src', terminal: 'vcc'}, {part: 'middle', terminal: 'a'},
    ]},
  ];
  const p = projectSchematic(parts, nets);
  for (const collision of p.collisionRoutedNets) {
    assert.ok(!p.wires.some(w => w.netId === collision.netId));
    assert.ok(p.netLabels.some(l => l.netId === collision.netId));
  }
});

test('two-pin teaching nets detour around symbols before falling back to labels', () => {
  resetIds();
  const c = Circuit.fromJSON({
    vcc: 5,
    parts: [
      {id: 'bat', kind: 'battery', params: {volts: 9}},
      {id: 'r', kind: 'resistor', params: {ohms: 1000}},
      {id: 'led', kind: 'led', params: {}},
    ],
    wires: [
      {from: 'bat', fromTerminal: 'pos', to: 'r', toTerminal: 'a'},
      {from: 'r', fromTerminal: 'b', to: 'led', toTerminal: 'anode'},
      {from: 'led', fromTerminal: 'cathode', to: 'bat', toTerminal: 'neg'},
    ],
  });
  const p = projectSchematic(c.parts, c.board.getNets());
  // Since stage 10 the battery stands (+ up) and the loop closes with a U and
  // a chain, so no detour may be needed at all. The point stands either way:
  // a signal net of this loop is drawn as copper, never as labels.
  const nonGround = p.netLabels.filter(l => l.text !== 'GND');
  assert.deepEqual(nonGround.map(l => l.netId), [], 'only the ground symbols are labels; every signal net is copper');
  assert.ok(p.wires.length >= 2, 'the loop is drawn as copper');
  for (const netId of p.detouredRoutingNets) {
    const wire = p.wires.find(w => w.netId === netId);
    assert.ok(wire?.segments?.length >= 2, `${netId} has an orthogonal detour`);
    assert.ok(!p.netLabels.some(label => label.netId === netId), `${netId} is not replaced by labels`);
  }
});

// ── stage 10: upright supply parts (docs/SCHEMATIC-READABILITY-PLAN.md) ──

const loop = () => {
  resetIds();
  return Circuit.fromJSON({ vcc: 5, parts: [
    { id: 'bat', kind: 'battery', params: { volts: 9 } },
    { id: 'r', kind: 'resistor', params: { ohms: 1000 } },
    { id: 'led', kind: 'led', params: {} },
  ], wires: [
    { from: 'bat', fromTerminal: 'pos', to: 'r', toTerminal: 'a' },
    { from: 'r', fromTerminal: 'b', to: 'led', toTerminal: 'anode' },
    { from: 'led', fromTerminal: 'cathode', to: 'bat', toTerminal: 'neg' },
  ] });
};

test('stage 10: a source-resistor-LED loop draws like the textbook', async () => {
  const c = loop();
  const p = projectSchematic(c.parts, c.board.getNets());
  const sym = (id) => p.symbols.find((s) => s.id === id);
  const pin = (id, name) => sym(id).pins.find((q) => q.name === name);
  // The source stands with + up.
  assert.equal(pin('bat', 'pos').x, pin('bat', 'neg').x, 'battery stands upright');
  assert.ok(pin('bat', 'pos').y < pin('bat', 'neg').y, '+ is on top');
  // The resistor and the LED hang in one column, current flowing down.
  assert.equal(pin('r', 'a').x, pin('led', 'anode').x, 'R and LED share a column');
  assert.ok(pin('r', 'b').y <= pin('led', 'anode').y, 'LED below the resistor');
  assert.ok(pin('led', 'anode').y < pin('led', 'cathode').y, 'LED points down');
  // + reaches R over the top, as one wire, not as labels.
  const top = Math.min(pin('bat', 'pos').y, pin('r', 'a').y);
  const plus = p.wires.find((w) => w.netId === pin('bat', 'pos').netId);
  assert.ok(plus, 'the + net is a drawn wire');
  const runs = plus.segments.filter(([u, v]) => u.y === v.y && u.x !== v.x);
  assert.ok(runs.length >= 1 && runs.every(([u]) => u.y <= top), 'the U runs above both parts');
  assert.deepEqual([...new Set(p.netLabels.map((l) => l.text ?? l.name))], ['GND'], 'only ground symbols');
  const { scoreSchematic } = await import('../scripts/schematic-readability.mjs');
  const d = scoreSchematic(p);
  for (const k of ['textOnCopper', 'crossings', 'islands', 'brokenPairs']) assert.equal(d[k] ?? 0, 0, k);
});

test('stage 10: an upright shunt puts its supply end up and ground end down', () => {
  resetIds();
  const c = Circuit.fromJSON({ vcc: 5, parts: [
    { id: 'VCC', kind: 'vcc', params: {} }, { id: 'GND', kind: 'gnd', params: {} },
    { id: 'u', kind: 'attiny85', params: {} },
    { id: 'c1', kind: 'capacitor', params: { farads: 1e-7 } },
  ], wires: [
    { from: 'VCC', fromTerminal: 'vcc', to: 'u', toTerminal: 'vcc' },
    { from: 'u', fromTerminal: 'gnd', to: 'GND', toTerminal: 'gnd' },
    { from: 'VCC', fromTerminal: 'vcc', to: 'c1', toTerminal: 'a' },
    { from: 'c1', fromTerminal: 'b', to: 'GND', toTerminal: 'gnd' },
  ] });
  const p = projectSchematic(c.parts, c.board.getNets());
  const cap = p.symbols.find((s) => s.id === 'c1');
  const [a, b] = ['a', 'b'].map((n) => cap.pins.find((q) => q.name === n));
  assert.equal(a.x, b.x, 'the decoupling cap stands upright');
  assert.ok(a.y < b.y, 'its supply end is on top');
});

test('stage 10: a pull-up and its button hang from one point, pull-up above', () => {
  resetIds();
  const c = Circuit.fromJSON({ vcc: 5, parts: [
    { id: 'VCC', kind: 'vcc', params: {} }, { id: 'GND', kind: 'gnd', params: {} },
    { id: 'u', kind: 'attiny85', params: {} },
    { id: 'rpu', kind: 'resistor', params: { ohms: 1e4 } },
    { id: 'btn', kind: 'button', params: {} },
  ], wires: [
    { from: 'VCC', fromTerminal: 'vcc', to: 'u', toTerminal: 'vcc' },
    { from: 'u', fromTerminal: 'gnd', to: 'GND', toTerminal: 'gnd' },
    { from: 'VCC', fromTerminal: 'vcc', to: 'rpu', toTerminal: 'a' },
    { from: 'rpu', fromTerminal: 'b', to: 'u', toTerminal: 'pb3' },
    { from: 'btn', fromTerminal: 'a', to: 'u', toTerminal: 'pb3' },
    { from: 'btn', fromTerminal: 'b', to: 'GND', toTerminal: 'gnd' },
  ] });
  const p = projectSchematic(c.parts, c.board.getNets());
  const r = p.symbols.find((s) => s.id === 'rpu'); const b = p.symbols.find((s) => s.id === 'btn');
  const [ra, rb] = ['a', 'b'].map((n) => r.pins.find((q) => q.name === n));
  const [ba, bb] = ['a', 'b'].map((n) => b.pins.find((q) => q.name === n));
  assert.ok(ra.x === rb.x && ba.x === bb.x, 'both stand');
  assert.ok(ra.y < rb.y, 'pull-up: VCC end on top');
  assert.ok(ba.y < bb.y, 'button: GND end at the bottom');
  assert.ok(r.y < b.y, 'pull-up above the button');
});

// ── stage 11b: maze fallback for obstacle routes ──────────────────────────

test('stage 11b: the maze router wires a pair the shape search left as labels', async (t) => {
  const { findCorpus } = await import('./corpus-root.mjs');
  const root = findCorpus(path.dirname(fileURLToPath(import.meta.url)));
  const file = root && path.join(root, '60-retro-console', 'circuit.arduino-mega.json');
  if (!file || !existsSync(file)) { t.skip('no example corpus'); return; }
  const { scoreSchematic } = await import('../scripts/schematic-readability.mjs');
  const score = (opts) => {
    resetIds();
    const c = Circuit.fromJSON(JSON.parse(readFileSync(file, 'utf8')));
    return scoreSchematic(projectSchematic(c.parts, c.resolvedNets, opts));
  };
  // the layout the search chooses here; pinned, because without the maze
  // the search now finds a layout with no label pair at all (pairFirst, 11v)
  const layout = { noSource: true, shapeNoFace: true, noFlow: true, upright: true };
  const without = score({ layout, noMaze: true });
  const withMaze = score({ layout });
  assert.ok(without.brokenPairs > 0, 'without the maze a pair is labels (else this proves nothing)');
  assert.ok(withMaze.brokenPairs < without.brokenPairs, 'the maze wires it');
  assert.ok(withMaze.crossings <= without.crossings, 'without adding a crossing');
});
// ── stage 11c: decoupling banks (docs/SCHEMATIC-READABILITY-PLAN.md) ──
test('decoupling caps across the rails stand upright in a row, VCC up', () => {
  const parts = [
    { id: 'v1', kind: 'vcc', params: { volts: 5 } }, { id: 'g1', kind: 'gnd', params: {} },
    { id: 'u1', kind: '74hc00', params: {} },
    { id: 'r1', kind: 'resistor', params: { ohms: 1000 } },
    { id: 'c1', kind: 'capacitor', params: { farads: 1e-7 } },
    { id: 'c2', kind: 'capacitor', params: { farads: 1e-7 } },
    { id: 'c3', kind: 'capacitor', params: { farads: 1e-6 } },
  ].map(p => ({ ...p, x: 0, y: 0, terminals: terminalsForKind(p.kind, p.params) }));
  const nets = [
    { id: 'vcc', terminals: [{ part: 'v1', terminal: 'vcc' }, { part: 'u1', terminal: 'vcc' },
      { part: 'c1', terminal: 'a' }, { part: 'c2', terminal: 'a' }, { part: 'c3', terminal: 'a' }] },
    { id: 'gnd', terminals: [{ part: 'g1', terminal: 'gnd' }, { part: 'u1', terminal: 'gnd' },
      { part: 'c1', terminal: 'b' }, { part: 'c2', terminal: 'b' }, { part: 'c3', terminal: 'b' }] },
    { id: 'in', terminals: [{ part: 'u1', terminal: '1a' }, { part: 'r1', terminal: 'a' }] },
    { id: 'pull', terminals: [{ part: 'r1', terminal: 'b' }, { part: 'v1', terminal: 'vcc' }] },
  ];
  const p = projectSchematic(parts, nets);
  const caps = ['c1', 'c2', 'c3'].map(id => p.symbols.find(s => s.id === id));
  for (const c of caps) {
    const [a, b] = c.pins;
    assert.equal(a.x, b.x, `${c.id} stands upright`);
    const vcc = c.pins.find(q => q.netId === 'vcc'), gnd = c.pins.find(q => q.netId === 'gnd');
    assert.ok(vcc.y < gnd.y, `${c.id}: VCC lead above the GND lead`);
  }
  assert.equal(new Set(caps.map(c => c.y)).size, 1, 'one row');
  assert.equal(new Set(caps.map(c => c.x)).size, 3, 'side by side');
});

// ── stages 11d/11e: shunts on 3+-pin nets, dividers (docs/SCHEMATIC-READABILITY-PLAN.md) ──
const shuntSheet = (withDivider) => {
  const parts = [
    { id: 'v1', kind: 'vcc', params: { volts: 5 } }, { id: 'g1', kind: 'gnd', params: {} },
    { id: 'u1', kind: '74hc00', params: {} },
    { id: 'u2', kind: '74hc00', params: {} },
    { id: 'rpd', kind: 'resistor', params: { ohms: 10000 } },
    ...(withDivider ? [{ id: 'ntc', kind: 'ntc', params: {} }, { id: 'rdiv', kind: 'resistor', params: { ohms: 10000 } }] : []),
  ].map(p => ({ ...p, x: 0, y: 0, terminals: terminalsForKind(p.kind, p.params) }));
  const nets = [
    { id: 'vcc', terminals: [{ part: 'v1', terminal: 'vcc' }, { part: 'u1', terminal: 'vcc' }, { part: 'u2', terminal: 'vcc' },
      ...(withDivider ? [{ part: 'ntc', terminal: 'a' }] : [])] },
    { id: 'gnd', terminals: [{ part: 'g1', terminal: 'gnd' }, { part: 'u1', terminal: 'gnd' }, { part: 'u2', terminal: 'gnd' }, { part: 'rpd', terminal: 'b' },
      ...(withDivider ? [{ part: 'rdiv', terminal: 'b' }] : [])] },
    // one gate's output into another's input, with a pull-down (3 pins)
    { id: 'line', terminals: [{ part: 'u2', terminal: '1y' }, { part: 'rpd', terminal: 'a' }, { part: 'u1', terminal: '1a' }] },
    ...(withDivider ? [{ id: 'node', terminals: [{ part: 'ntc', terminal: 'b' }, { part: 'rdiv', terminal: 'a' }, { part: 'u1', terminal: '2a' }] }] : []),
  ];
  return { parts, nets };
};
// a pin touches its net's copper (both wire forms: segments, or trunk + stubs)
const touches = (p, pin) => p.wires.some(w => w.netId === pin.netId &&
  (w.segments || [[{x: w.trunk.x, y: w.trunk.y1}, {x: w.trunk.x, y: w.trunk.y2}], ...(w.stubs || [])])
    .some(seg => seg.slice(1).some((b, i) => { const a = seg[i];
      return Math.min(a.x, b.x) - 0.5 <= pin.x && pin.x <= Math.max(a.x, b.x) + 0.5 && Math.min(a.y, b.y) - 0.5 <= pin.y && pin.y <= Math.max(a.y, b.y) + 0.5; })));

test('a pull-down on a 3-pin line sits beside a pin of its net, joined by copper (11d)', () => {
  const { parts, nets } = shuntSheet(false);
  const p = projectSchematic(parts, nets, { layout: { pendant: true, multiPendant: true, noFlow: true } });
  const r = p.symbols.find(s => s.id === 'rpd');
  const sig = r.pins.find(q => q.netId === 'line');
  assert.ok(r.pendant, 'the pull-down is placed as a pendant');
  assert.ok(touches(p, sig), 'and its line pin touches copper (not an island)');
  const off = projectSchematic(parts, nets, { layout: { pendant: true, noFlow: true } }).symbols.find(s => s.id === 'rpd');
  assert.ok(!off.pendant, 'without multiPendant a 3-pin net keeps the old placement');
});

test('a divider stands beside its pin: VCC part over GND part, node level with the pin (11e)', () => {
  const { parts, nets } = shuntSheet(true);
  const p = projectSchematic(parts, nets, { noUnits: true, layout: { pendant: true, multiPendant: true, noFlow: true } });
  const up = p.symbols.find(s => s.id === 'ntc'), down = p.symbols.find(s => s.id === 'rdiv');
  const pin = p.symbols.find(s => s.id === 'u1').pins.find(q => q.netId === 'node');
  assert.equal(up.x, down.x, 'one vertical stack');
  for (const s of [up, down]) assert.equal(s.pins[0].x, s.pins[1].x, `${s.id} stands upright`);
  const nodeUp = up.pins.find(q => q.netId === 'node'), nodeDown = down.pins.find(q => q.netId === 'node');
  assert.ok(up.pins.find(q => q.netId === 'vcc').y < nodeUp.y, 'VCC on top');
  assert.ok(down.pins.find(q => q.netId === 'gnd').y > nodeDown.y, 'GND at the bottom');
  assert.equal(nodeUp.y, pin.y, 'the node is level with the chip pin');
  assert.ok(touches(p, nodeUp) && touches(p, pin), 'one wire joins node and pin');
});

test('a chip fed through a bank of series resistors stands beyond the bank (11f)', () => {
  const parts = [
    { id: 'v1', kind: 'vcc', params: { volts: 5 } }, { id: 'g1', kind: 'gnd', params: {} },
    { id: 'sr', kind: '74hc595', params: {} }, { id: 'gate', kind: '74hc00', params: {} },
    ...['ra', 'rb', 'rc'].map(id => ({ id, kind: 'resistor', params: { ohms: 220 } })),
  ].map(p => ({ ...p, x: 0, y: 0, terminals: terminalsForKind(p.kind, p.params) }));
  const nets = [
    { id: 'vcc', terminals: [{ part: 'v1', terminal: 'vcc' }, { part: 'sr', terminal: 'vcc' }, { part: 'gate', terminal: 'vcc' }] },
    { id: 'gnd', terminals: [{ part: 'g1', terminal: 'gnd' }, { part: 'sr', terminal: 'gnd' }, { part: 'gate', terminal: 'gnd' }] },
    ...[['qa', 'ra', '1a'], ['qb', 'rb', '1b'], ['qc', 'rc', '2a']].flatMap(([q, r, g]) => [
      { id: `o_${q}`, terminals: [{ part: 'sr', terminal: q }, { part: r, terminal: 'a' }] },
      { id: `i_${g}`, terminals: [{ part: r, terminal: 'b' }, { part: 'gate', terminal: g }] },
    ]),
    // and one line straight back to the hub (a digit common, a feedback)
    { id: 'back', terminals: [{ part: 'gate', terminal: '1y' }, { part: 'sr', terminal: 'ser' }] },
  ];
  const at = (opts) => {
    const p = projectSchematic(parts, nets, { noUnits: true, layout: opts });
    const x = id => p.symbols.find(s => s.id === id).x;
    return { gate: x('gate'), rs: ['ra', 'rb', 'rc'].map(x) };
  };
  const on = at({});
  assert.ok(on.rs.every(x => Math.abs(on.gate - x) > 60), 'the chip is not stacked in the resistors\' column');
  const hub = projectSchematic(parts, nets, { noUnits: true, layout: {} }).symbols.find(s => s.id === 'sr').x;
  assert.ok(on.rs.every(x => Math.sign(x - hub) === Math.sign(on.gate - hub) && Math.abs(on.gate - hub) > Math.abs(x - hub)),
    'hub, then the resistors, then the chip');
  const off = at({ noBehind: true });
  assert.ok(off.rs.some(x => Math.abs(off.gate - x) <= 60), 'without the rule it shares their column');
});

// ── stage 11i: overflow pins of two-pin nets face their partner ──────────

test('stage 11i: on an overflowing box, two-pin-net pins keep the side facing their partner', async (t) => {
  const { findCorpus } = await import('./corpus-root.mjs');
  const root = findCorpus(path.dirname(fileURLToPath(import.meta.url)));
  const file = root && path.join(root, 'pc117-microcoded-machine', 'circuit.json');
  if (!file || !existsSync(file)) { t.skip('no example corpus'); return; }
  // Every two-pin net between two boxes in different columns: does each pin
  // sit on the side toward its partner?
  const away = (pairFirst) => {
    resetIds();
    const c = Circuit.fromJSON(JSON.parse(readFileSync(file, 'utf8')));
    const p = projectSchematic(c.parts, c.resolvedNets, { noUnits: true, layout: { noFlow: true, machineSweep: true, pairFirst } });
    const byNet = new Map();
    for (const s of p.symbols) for (const q of s.pins) if (q.netId) {
      if (!byNet.has(q.netId)) byNet.set(q.netId, []);
      byNet.get(q.netId).push({ s, q });
    }
    let n = 0;
    for (const ends of byNet.values()) {
      if (ends.length !== 2 || ends[0].s === ends[1].s || !ends[0].s.generic || !ends[1].s.generic) continue;
      for (const [a, b] of [[ends[0], ends[1]], [ends[1], ends[0]]]) {
        if (Math.abs(a.s.x - b.s.x) < 1) continue;
        if (a.q.side !== (b.s.x > a.s.x ? 'right' : 'left')) n++;
      }
    }
    return n;
  };
  const before = away(false), after = away(true);
  assert.ok(before >= 10, `without pairFirst bus pins push pair pins to the far side (${before}; else this proves nothing)`);
  assert.ok(after <= before / 3, `with pairFirst they face their partner (${before} -> ${after})`);
});

// ── stage 11j: machine sheets get the maze and shunts beside their pin ────

test('stage 11j: machine sheets route with the maze and seat shunts beside their pin', async (t) => {
  const { findCorpus } = await import('./corpus-root.mjs');
  const root = findCorpus(path.dirname(fileURLToPath(import.meta.url)));
  const at = (name) => root && path.join(root, name, 'circuit.json');
  if (!root || !existsSync(at('pc117-microcoded-machine')) || !existsSync(at('pc110-the-machine'))) { t.skip('no example corpus'); return; }
  const { scoreSchematic } = await import('../scripts/schematic-readability.mjs');
  const score = (name, opts) => {
    resetIds();
    const c = Circuit.fromJSON(JSON.parse(readFileSync(at(name), 'utf8')));
    return scoreSchematic(projectSchematic(c.parts, c.resolvedNets, { noUnits: true, noMachineGrid: true, ...opts }));
  };
  // Isolate the hub router. A clean grid now finishes before this search.
  // pc117 (81 symbols): bus pull-downs were islands until 11d's shunt
  // placement ran on machines too
  const pendants = score('pc117-microcoded-machine', {});
  const plain = score('pc117-microcoded-machine', { layout: { noFlow: true, machineSweep: true, pairFirst: true } });
  assert.ok(pendants.islands < plain.islands, `shunts beside their pin: islands ${plain.islands} -> ${pendants.islands}`);
  // pc110 (89 symbols): the maze wires pairs the shape search left as labels
  const maze = score('pc110-the-machine', {});
  const noMaze = score('pc110-the-machine', { noMaze: true });
  assert.ok(maze.brokenPairs < noMaze.brokenPairs, `the maze on a machine: label pairs ${noMaze.brokenPairs} -> ${maze.brokenPairs}`);
});

// ── stages 11k-11m: same-package nets, span ends, banks, exact cost ──────

const corpusSheet = async (t, name) => {
  const { findCorpus } = await import('./corpus-root.mjs');
  const root = findCorpus(path.dirname(fileURLToPath(import.meta.url)));
  const file = root && path.join(root, name);
  if (!file || !existsSync(file)) { t.skip('no example corpus'); return null; }
  const { scoreSchematic } = await import('../src/model/schematic-score.js');
  return (opts, evaluate = scoreSchematic) => {
    resetIds();
    const c = Circuit.fromJSON(JSON.parse(readFileSync(file, 'utf8')));
    return evaluate(projectSchematic(c.parts, c.resolvedNets, { noUnits: true, ...opts }));
  };
};

test('stage 11k: a net inside one package keeps its pins together (selfGroup)', async (t) => {
  const score = await corpusSheet(t, 'pc93-nand-is-universal/circuit.json');
  if (!score) return;
  // 3y drives 4a and 4b of the same 74HC00: as separate groups 4y sat between
  // them and its wire crossed the comb twice
  const off = score({ layout: { noFlow: true } }), on = score({ layout: { noFlow: true, selfGroup: true } });
  assert.ok(off.crossings >= 2, `apart: ${off.crossings} crossings (else this proves nothing)`);
  assert.equal(on.crossings, 0, 'together: none');
});

test('stage 11k: gate outputs to gates of the same chip sit on one side (6502 bench)', async (t) => {
  const score = await corpusSheet(t, 'eater6502-bench/circuit.json');
  if (!score) return;
  const off = score({ layout: { noFlow: true, noSelfPair: true } }), on = score({ layout: { noFlow: true } });
  assert.ok(off.brokenPairs > 0, `opposite sides: ${off.brokenPairs} label pairs`);
  assert.equal(on.brokenPairs + on.islands, 0, 'one side: one short wire each');
});

test('stage 11k: the gap order sees a pin on the row where another trunk ends', async (t) => {
  const score = await corpusSheet(t, 'disp-bargraph/circuit.json');
  if (!score) return;
  // P2.6 -> k6 and P2.7 -> k7, each one row lower: a bus shifted by one row
  const off = score({ layout: { noFlow: true, noSpanEnds: true } }), on = score({ layout: { noFlow: true } });
  assert.ok(off.crossings >= 2, `blind to span ends: ${off.crossings} crossings`);
  assert.equal(on.crossings, 0, 'trunks staggered the right way');
});

test('stage 11l: pull-downs step out along their row when the spot beside the pin is taken', async (t) => {
  const score = await corpusSheet(t, 'pc103-accumulator/circuit.json');
  if (!score) return;
  const base = { pendant: true, multiPendant: true, noFlow: true };
  const off = score({ layout: base }), on = score({ layout: { ...base, stagger: true } });
  assert.ok(off.islands > 0, `beside the pin only: ${off.islands} islands`);
  assert.equal(on.islands, 0, 'stepped out: every pull-down on copper');
});

test('a change of breadboard holes cannot strand the carry between the two adders', async t => {
  const {findCorpus} = await import('./corpus-root.mjs');
  const root = findCorpus(path.dirname(fileURLToPath(import.meta.url)));
  const file = root && path.join(root, 'pc114-alu-flags/circuit.json');
  if (!file || !existsSync(file)) { t.skip('no example corpus'); return; }
  const {scoreSchematic, DEFECT_KEYS, WATCH_KEYS} = await import('../src/model/schematic-score.js');
  const doc = JSON.parse(readFileSync(file, 'utf8'));
  const load = () => { resetIds(); return Circuit.fromJSON(doc); };
  const membership = c => c.resolvedNets.map(n => JSON.stringify(n.terminals.map(t => [t.part, t.terminal]).sort())).sort();
  const original = membership(load());
  // The app example seats these packages across rows f/a instead of
  // e/f. The same terminal groups acquire different column IDs.
  for (const id of ['add_lo', 'add_hi', 'xor_lo', 'xor_hi', 'zero']) {
    const leads = doc.parts.find(p => p.id === id).seat.leadMap;
    for (const [pin, hole] of Object.entries(leads)) leads[pin] = (hole[0] === 'e' ? 'f' : 'a') + hole.slice(1);
  }
  const c = load();
  assert.deepEqual(membership(c), original);
  const layout = {noFlow: true, machineSweep: true, pairFirst: true, multiPendant: true, bank: true,
    stagger: true, stackSide: true, channelOrder: true, moveNear: [['led_zero', 'zero', 'pqb', 60]]};
  const run = noTerminalOrder => projectSchematic(c.parts, c.resolvedNets, {layout, noUnits: true, noCache: true, noTerminalOrder});
  const off = run(true), on = run(false);
  const before = scoreSchematic(off, {details: true}), after = scoreSchematic(on);
  assert.equal(before.brokenPairs, 1);
  const [{net, a, b}] = before.details.brokenPairs;
  assert.deepEqual([a.pin, b.pin].sort(), ['cin', 'cout']);
  assert.ok(DEFECT_KEYS.every(k => after[k] === 0));
  assert.ok(WATCH_KEYS.every(k => after[k] <= before[k]));
  assert.ok(on.wires.some(w => w.netId === net));
  assert.ok(!on.netLabels.some(l => l.netId === net));
  const split = p => new Set(p.netLabels.filter(l => !l.port).map(l => l.netId)).size;
  assert.ok(split(on) < split(off) && on.netLabels.length < off.netLabels.length);
});

test('stage 11n: a switch bank spreads to 36 px and every pull-down sits in its line', async (t) => {
  const { findCorpus } = await import('./corpus-root.mjs');
  const root = findCorpus(path.dirname(fileURLToPath(import.meta.url)));
  const file = root && path.join(root, 'pc114-alu-flags/circuit.json');
  if (!file || !existsSync(file)) { t.skip('no example corpus'); return; }
  const { scoreSchematic } = await import('../src/model/schematic-score.js');
  const run = (layout) => {
    resetIds();
    const c = Circuit.fromJSON(JSON.parse(readFileSync(file, 'utf8')));
    const proj = projectSchematic(c.parts, c.resolvedNets, { layout });
    return { proj, score: scoreSchematic(proj) };
  };
  const off = run({ multiPendant: true, noFlow: true }), on = run({ multiPendant: true, noFlow: true, bank: true });
  assert.ok(off.score.islands >= 5, `18 px banks: ${off.score.islands} pull-downs adrift`);
  assert.equal(on.score.islands, 0, 'every pull-down on copper');
  const bLo = on.proj.symbols.find(s => s.id === 'b_lo');
  assert.ok(bLo.bank, 'b_lo is a bank');
  const ys = bLo.pins.filter(p => p.side === 'right').map(p => p.y).sort((a, b) => a - b);
  for (let i = 1; i < ys.length; i++) assert.equal(ys[i] - ys[i - 1], 36, 'bank pins 36 px apart');
  // where the line above is clear the name and value share it; elsewhere
  // they fall back to the usual spots
  const oneLine = on.proj.symbols.filter(s => s.bankText && s.valueAt && s.labelAt?.dy === s.valueAt.dy);
  assert.ok(oneLine.length >= 4, `${oneLine.length} pull-downs with name and value on one line`);
});

test('the board-free Z80 switch bank clears all four pull-down bodies', async (t) => {
  const { findCorpus } = await import('./corpus-root.mjs');
  const root = findCorpus(path.dirname(fileURLToPath(import.meta.url)));
  const file = root && path.join(root, 'z80-pd-bench/circuit-flat.json');
  if (!file || !existsSync(file)) { t.skip('no example corpus'); return; }
  const { renderSchematicSvgFromProjection } = await import('../src/model/schematic-svg.js');
  resetIds();
  const c = Circuit.fromJSON(JSON.parse(readFileSync(file, 'utf8')));
  const proj = projectSchematic(c.parts, c.resolvedNets);
  const svg = renderSchematicSvgFromProjection(proj);
  assert.deepEqual(svg.symbolOverlaps, []);
  assert.deepEqual(svg.wireSymbolCrossings, []);
  for (const id of ['pd0', 'pd1', 'pd2', 'pd3']) {
    const resistor = proj.symbols.find(s => s.id === id);
    assert.ok(resistor, id);
    const pin = resistor.pins.find(p => p.name === 'a');
    assert.ok(proj.wires.some(w => w.netId === pin.netId &&
      w.segments?.some(seg => seg.some(q => q.x === pin.x && q.y === pin.y))), id + ' is wired');
  }
});

test('stage 11o: no trunk runs between a pull-down and its pin; a failed net keeps its legs', async (t) => {
  const { findCorpus } = await import('./corpus-root.mjs');
  const root = findCorpus(path.dirname(fileURLToPath(import.meta.url)));
  const file = root && path.join(root, 'z80-pd-bench/circuit.json');
  if (!file || !existsSync(file)) { t.skip('no example corpus'); return; }
  const { scoreSchematic } = await import('../src/model/schematic-score.js');
  const run = (layout) => {
    resetIds();
    const c = Circuit.fromJSON(JSON.parse(readFileSync(file, 'utf8')));
    const proj = projectSchematic(c.parts, c.resolvedNets, { layout, noUnits: true });
    return { proj, score: scoreSchematic(proj) };
  };
  const base = { multiPendant: true, noFlow: true, bank: true };
  const off = run({ ...base, noPendGap: true }), on = run(base);
  assert.ok(off.score.islands >= 5, `a trunk through the gap: ${off.score.islands} islands`);
  assert.equal(on.score.islands, 0, 'dip1 and pd0..pd3 on copper');
  // each pull-down is joined to its switch by one straight leg
  for (const id of ['pd0', 'pd1', 'pd2', 'pd3']) {
    const a = on.proj.symbols.find(s => s.id === id).pins.find(p => p.name === 'a');
    const leg = on.proj.wires.find(w => w.netId === a.netId && (w.segments || []).some(seg => seg.some(q => q.x === a.x && q.y === a.y)));
    assert.ok(leg, `${id} has a leg`);
  }
});

test('stage 11o: a tree leg that crosses tries the other pins first', async (t) => {
  const { findCorpus } = await import('./corpus-root.mjs');
  const root = findCorpus(path.dirname(fileURLToPath(import.meta.url)));
  const file = root && path.join(root, 'lab-delay-off-timer/circuit.json');
  if (!file || !existsSync(file)) { t.skip('no example corpus'); return; }
  const { scoreSchematic } = await import('../src/model/schematic-score.js');
  const run = (layout) => {
    resetIds();
    const c = Circuit.fromJSON(JSON.parse(readFileSync(file, 'utf8')));
    return scoreSchematic(projectSchematic(c.parts, c.resolvedNets, { layout }));
  };
  // the LED cathode joins the Darlington's collectors: from npn_7 its leg
  // crosses the emitter wire, from npn_8 it crosses nothing
  assert.equal(run({ upright: true, noTreeRetry: true }).crossings, 1);
  assert.equal(run({ upright: true }).crossings, 0);
});

test('stage 11p: no wire stops just short of another net\'s pin on its row', async (t) => {
  const { findCorpus } = await import('./corpus-root.mjs');
  const root = findCorpus(path.dirname(fileURLToPath(import.meta.url)));
  const file = root && path.join(root, 'pc108-memory-walker/circuit.json');
  if (!file || !existsSync(file)) { t.skip('no example corpus'); return; }
  const { scoreSchematic } = await import('../src/model/schematic-score.js');
  const run = (layout) => {
    resetIds();
    const c = Circuit.fromJSON(JSON.parse(readFileSync(file, 'utf8')));
    return scoreSchematic(projectSchematic(c.parts, c.resolvedNets, { noUnits: true, layout }));
  };
  // b17's detour ran along mar.d1's row and turned 6 px before it; the
  // d1 label then had nowhere to end clear of copper
  const base = { multiPendant: true, noFlow: true, bank: true };
  assert.equal(run({ ...base, noPinRow: true }).leaderEndNear, 2);
  const on = run(base);
  assert.equal(on.leaderEndNear, 0);
  assert.equal(on.islands + on.brokenPairs + on.crossings, 0);
});

test('stage 11q: like pull-ups stacked in interleaving order swap places', async (t) => {
  const { findCorpus } = await import('./corpus-root.mjs');
  const root = findCorpus(path.dirname(fileURLToPath(import.meta.url)));
  const file = root && path.join(root, '70-calculator/circuit.attiny88.json');
  if (!file || !existsSync(file)) { t.skip('no example corpus'); return; }
  const { scoreSchematic } = await import('../src/model/schematic-score.js');
  const run = (layout) => {
    resetIds();
    const c = Circuit.fromJSON(JSON.parse(readFileSync(file, 'utf8')));
    const proj = projectSchematic(c.parts, c.resolvedNets, { layout });
    return { proj, score: scoreSchematic(proj) };
  };
  // the OLED's SDA pull-up stacked above its SCL one: SCL's net spans
  // SDA's lower pin, so SCL became labels and rpu_scl an island
  const off = run({ upright: true }), on = run({ upright: true, shuntSwap: true });
  assert.equal(off.score.islands, 1);
  assert.equal(on.score.islands, 0);
  const y = (p, id) => p.symbols.find(s => s.id === id).y;
  assert.ok(y(off.proj, 'rpu_sda') < y(off.proj, 'rpu_scl'));
  assert.ok(y(on.proj, 'rpu_scl') < y(on.proj, 'rpu_sda'), 'SCL pull-up now nearest the OLED');
});

test('stage 11q: failed nets retried compact first where that is cheaper', async (t) => {
  const { findCorpus } = await import('./corpus-root.mjs');
  const root = findCorpus(path.dirname(fileURLToPath(import.meta.url)));
  if (!root || !existsSync(path.join(root, 'lab-solar-cell/circuit.json'))) { t.skip('no example corpus'); return; }
  const { scoreSchematic, DEFECT_KEYS } = await import('../src/model/schematic-score.js');
  // both had one crossing: a long pair detour, retried first in net order,
  // took the only path of a compact net
  for (const name of ['lab-solar-cell', 'lab-2bit-adc']) {
    resetIds();
    const c = Circuit.fromJSON(JSON.parse(readFileSync(path.join(root, name, 'circuit.json'), 'utf8')));
    const sc = scoreSchematic(projectSchematic(c.parts, c.resolvedNets));
    const total = DEFECT_KEYS.reduce((n, k) => n + (sc[k] || 0), 0);
    assert.equal(total, 0, `${name}: ${total} defects`);
  }
});

test('stage 11r: a 555 astable and a divider drawn from their textbook templates', async (t) => {
  const { findCorpus } = await import('./corpus-root.mjs');
  const root = findCorpus(path.dirname(fileURLToPath(import.meta.url)));
  if (!root || !existsSync(path.join(root, '51-555-astable/circuit.json'))) { t.skip('no example corpus'); return; }
  const { scoreSchematic, DEFECT_KEYS } = await import('../src/model/schematic-score.js');
  const draw = (name, opts) => {
    resetIds();
    const c = Circuit.fromJSON(JSON.parse(readFileSync(path.join(root, name, 'circuit.json'), 'utf8')));
    const p = projectSchematic(c.parts, c.resolvedNets, opts);
    return {at: (id) => p.symbols.find(s => s.id === id), defects: DEFECT_KEYS.reduce((n, k) => n + (scoreSchematic(p)[k] || 0), 0)};
  };
  // r1 (Ra, VCC -> discharge), r2 (Rb, discharge -> threshold), c1 (Ct):
  // one column, top to bottom, beside the chip; no defect for it
  const column = (d) => d.at('r1').x === d.at('r2').x && d.at('r2').x === d.at('c1').x &&
    d.at('r1').y < d.at('r2').y && d.at('r2').y < d.at('c1').y;
  const on = draw('51-555-astable', {});
  assert.ok(column(on), '555 timing parts in one column, Ra Rb Ct');
  assert.equal(on.defects, 0);
  assert.ok(!column(draw('51-555-astable', {noIdioms: true})), 'without templates the column is not drawn');
  // a divider: both resistors in one column, r1 (to VCC) above r2
  const stacked = (d) => d.at('r1').x === d.at('r2').x && d.at('r1').y < d.at('r2').y;
  assert.ok(stacked(draw('37-voltage-divider-basic', {})));
  assert.ok(!stacked(draw('37-voltage-divider-basic', {noIdioms: true})));
});

// ── stage 11x: lane variants and crossing repair on the final drawing ────

test('stage 11x: trunks in a gap ordered by their rows (channelOrder)', async (t) => {
  const score = await corpusSheet(t, 'pc97-logic-calculator/circuit.json');
  if (!score) return;
  // cd4511 qd -> rs_d runs between qb's and qf's trunks: by net id it had
  // no track and became two labels
  const base = { above: true, pendant: true, multiPendant: true, noFlow: true };
  const off = score({ layout: base }), on = score({ layout: { ...base, channelOrder: true } });
  assert.ok(off.brokenPairs > 0, `net-id order: ${off.brokenPairs} label pairs`);
  assert.equal(on.brokenPairs + on.crossings, 0, 'row order: every pair on copper');
});

test('stage 11x: a display\'s common lines lead the MCU run, jogs in the lanes between wires', async (t) => {
  const score = await corpusSheet(t, '76-multimeter/circuit.json');
  if (!score) return;
  const base = { pendant: true, multiPendant: true, stagger: true, upright: true, idioms: true };
  const off = score({ layout: base }), far = score({ layout: { ...base, farFirst: true } });
  const all = score({ layout: { ...base, farFirst: true, fineGrid: true } });
  assert.ok(off.brokenPairs >= 3, `com0..com2 behind the resistor column: ${off.brokenPairs} label pairs`);
  assert.ok(far.brokenPairs < off.brokenPairs, `com lines first: ${far.brokenPairs}`);
  assert.equal(all.brokenPairs + all.crossings, 0, 'and the last one through the lane between two jogs');
});

test('stage 11x: one part mirrored removes a crossing (toggleFlip)', async (t) => {
  const score = await corpusSheet(t, 'lab-hum-finder/circuit.json');
  if (!score) return;
  const base = { noForest: true, upright: true };
  const off = score({ layout: base }), on = score({ layout: { ...base, toggleFlip: ['resistor_7'] } });
  assert.ok(off.crossings > 0, `R1 as placed: ${off.crossings} crossing`);
  assert.equal(on.crossings, 0, 'R1 mirrored: none');
});

// ── stage 11x: machine sheets: level pairs first, crossed bus nets as labels ──

test('stage 11x: pc118 lays level pairs before trunks, and labels the multi-pin nets they still cross', async (t) => {
  const { findCorpus } = await import('./corpus-root.mjs');
  const root = findCorpus(path.dirname(fileURLToPath(import.meta.url)));
  const file = root && path.join(root, 'pc118-eight-bit-machine', 'circuit.json');
  if (!file || !existsSync(file)) { t.skip('no example corpus'); return; }
  const { scoreSchematic } = await import('../scripts/schematic-readability.mjs');
  const base = { noFlow: true, machineSweep: true, pairFirst: true, multiPendant: true, stagger: true, deferSort: true };
  const draw = (extra) => {
    resetIds();
    const c = Circuit.fromJSON(JSON.parse(readFileSync(file, 'utf8')));
    return scoreSchematic(projectSchematic(c.parts, c.resolvedNets, { noUnits: true, layout: { ...base, ...extra } }));
  };
  // net order: mar.q0's address trunk took the gap first, ram_l's o0..o3
  // then crossed it once each on their way to inv3
  const plain = draw({}), level = draw({ levelFirst: true });
  assert.ok(level.crossings < plain.crossings, `levelFirst: crossings ${plain.crossings} -> ${level.crossings}`);
  // the nets crossed after levelFirst (a ROM address line, the RAM data
  // pull-down bank) drawn as labels: no defect for a 3+-pin net
  const unwired = draw({ levelFirst: true, unwire: ['bb11:n-col-t31', 'bb12:n-col-t41', 'bb12:n-col-t43'] });
  const total = (s) => s.islands + s.brokenPairs + s.crossings;
  assert.ok(total(unwired) < total(level), `unwire: ${total(level)} -> ${total(unwired)}`);
});

// ── stage 11x-machines-2: final-drawing variants on the machine sheets ──

test('stage 11x-machines-2: pc118 routes the two-pin nets of its crossings before any trunk (pairsFirst)', async (t) => {
  const { findCorpus } = await import('./corpus-root.mjs');
  const root = findCorpus(path.dirname(fileURLToPath(import.meta.url)));
  const file = root && path.join(root, 'pc118-eight-bit-machine', 'circuit.json');
  if (!file || !existsSync(file)) { t.skip('no example corpus'); return; }
  const { scoreSchematic } = await import('../scripts/schematic-readability.mjs');
  const base = { noFlow: true, machineSweep: true, pairFirst: true, multiPendant: true, stagger: true, deferSort: true,
    levelFirst: true, unwire: ['bb11:n-col-t31', 'bb12:n-col-t41', 'bb12:n-col-t43'] };
  const draw = (extra) => {
    resetIds();
    const c = Circuit.fromJSON(JSON.parse(readFileSync(file, 'utf8')));
    return scoreSchematic(projectSchematic(c.parts, c.resolvedNets, { noUnits: true, layout: { ...base, ...extra } }));
  };
  // rom_hi.d2 -> inv2.4a and rom_hi.d3 -> and4.2a each crossed the ROM
  // address line beside them (a 3-pin trunk laid first); laid before it,
  // they cross nothing and the address line goes to labels
  const total = (s) => s.islands + s.brokenPairs + s.crossings + s.leaderEndNear + s.textOnCopper;
  const plain = draw({}), first = draw({ pairsFirst: ['bb12:n-col-b59', 'bb12:n-col-t60'] });
  assert.ok(first.crossings < plain.crossings, `pairsFirst: crossings ${plain.crossings} -> ${first.crossings}`);
  assert.ok(total(first) < total(plain), `pairsFirst: ${total(plain)} -> ${total(first)}`);
});

// ── stage 11x-small-2: a glue part moved beside the pin it serves ────────

test('stage 11x-small-2: a glue gate beside the chip select it drives (moveNear)', async (t) => {
  const score = await corpusSheet(t, 'z80-bench/circuit.json');
  if (!score) return;
  // glue1D (ram.csb) sat below the ROM; its wire up to ram.csb crossed
  // glue1C's to rom.ceb. Mirrored and moved beside ram.csb: no crossing.
  const base = { above: true, nearEdge: true, noFlow: true, deferSort: true, upright: true };
  // drawn per unit (the glue gates are units of 74hc00 chips)
  const off = score({ noUnits: false, layout: base });
  const on = score({ noUnits: false, layout: { ...base, toggleFlip: ['glue1:D'], moveNear: [['glue1:D', 'ram', 'csb', 60]] } });
  assert.ok(off.crossings > 0, `glue1D as placed: ${off.crossings} crossing`);
  assert.equal(on.crossings, 0, 'beside ram.csb: none');
  assert.ok(on.islands + on.brokenPairs + on.crossings < off.islands + off.brokenPairs + off.crossings);
});

test('stage 11x-small-2: a carry out sent to the side of the gate it drives (pinSide)', async (t) => {
  const score = await corpusSheet(t, 'pc99-bcd-two-digit-calculator/circuit.json');
  if (!score) return;
  // u1.cout faced left, its OR gate (u4B) a column away: the wire crossed
  // s2's trunk. cout on the right, u4B beside it: no crossing.
  const base = { multiPendant: true, noFlow: true, bank: true, deferSort: true, upright: true };
  const off = score({ noUnits: false, layout: base });
  const on = score({ noUnits: false, layout: { ...base, moveNear: [['u4:B', 'u1', 'cout', 60]], pinSide: [['u1', 'cout', 'right']] } });
  assert.ok(off.crossings > 0, `cout facing left: ${off.crossings} crossing`);
  assert.equal(on.crossings, 0, 'cout facing u4B: none');
});

// ── stage 11x-small-3: boxes trade places, strict trees, stacked faces ───

test('stage 11x-small-3: two chip boxes of one height trade places (swapPos)', async (t) => {
  const score = await corpusSheet(t, 'i8086-blink/circuit.json');
  if (!score) return;
  // the two 74HC138s, then the RAM and the ROM: the select lines nest
  const base = { deferSort: true, upright: true, fineGrid: true };
  const sum = (s) => s.islands + s.brokenPairs + s.crossings;
  const off = score({ noUnits: false, layout: base });
  const on = score({ noUnits: false, layout: { ...base, swapPos: [['deci', 'decm'], ['rom86', 'ram86']] } });
  assert.equal(on.crossings, 0, 'the decoders and memories swapped: no crossing');
  assert.ok(sum(on) < sum(off), `${sum(off)} -> ${sum(on)}`);
});

async function compareSmallRouteRescue(run, options) {
  const { scoreSchematic, DEFECT_KEYS, WATCH_KEYS } = await import('../src/model/schematic-score.js');
  const evaluate = proj => ({proj, score: scoreSchematic(proj, {details: true})});
  const off = run({...options, noSmallRouteRescue: true}, evaluate);
  const on = run({...options, noSmallRouteRescue: false}, evaluate);
  assert.equal(DEFECT_KEYS.reduce((sum, k) => sum + off.score[k], 0), 1);
  assert.ok(DEFECT_KEYS.every(k => on.score[k] === 0));
  assert.ok(WATCH_KEYS.every(k => on.score[k] <= off.score[k]));
  const labelsOn = (drawing, net) => drawing.netLabels.filter(l => l.netId === net).length;
  assert.ok(on.proj.netLabels.every(l => labelsOn(on.proj, l.netId) <= labelsOn(off.proj, l.netId)));
  return {off, on};
}

test('small route rescue: seat a port-fed upright part on its crossing pair', async (t) => {
  const run = await corpusSheet(t, 'lab-astable-tone/circuit.json');
  if (!run) return;
  const layout = {above: true, nearEdge: true, noFlow: true, deferSort: true, upright: true};
  const {off, on} = await compareSmallRouteRescue(run, {layout});
  assert.equal(off.score.crossings, 1);
  const {net} = off.score.details.crossings[0].h;
  const pair = on.proj.wires.find(w => w.netId === net);
  assert.ok(pair?.segments, 'the two-pin net stays wired');
  const length = segs => segs.reduce((sum, [a, b]) => sum + Math.abs(b.x - a.x) + Math.abs(b.y - a.y), 0);
  assert.ok(length(pair.segments) < length(off.proj.wires.find(w => w.netId === net).segments));
});

const smallBoxPairs = [
  {
    files: ['z80-bench/circuit.json', 'z80-bench/circuit-flat.json'],
    layout: {above: true, nearEdge: true, noFlow: true, deferSort: true, upright: true,
      toggleFlip: ['glue1:D'], moveNear: [['glue1:D', 'ram', 'csb', 60]], unitsNear: true, unitsNearCol: true},
  },
  {
    files: ['i8086-blink/circuit.json'],
    layout: {deferSort: true, upright: true, fineGrid: true, swapPos: [['deci', 'decm'], ['rom86', 'ram86']],
      unitsNear: true, unitsNearCol: true},
  },
];

for (const {files, layout} of smallBoxPairs) for (const file of files) {
  test(`small route rescue: facing box rows recover both ends of a labelled pair (${file})`, async (t) => {
    const run = await corpusSheet(t, file);
    if (!run) return;
    const {off, on} = await compareSmallRouteRescue(run, {layout, noUnits: false});
    assert.equal(off.score.brokenPairs, 1);
    const {net} = off.score.details.brokenPairs[0];
    const pins = on.proj.symbols.flatMap(s => s.pins.filter(p => p.netId === net));
    const tips = on.proj.wires.filter(w => w.netId === net).flatMap(w => (w.segments ?? w.stubs).flat());
    assert.equal(pins.length, 2);
    assert.ok(pins.every(p => tips.some(q => q.x === p.x && q.y === p.y)), 'wire reaches both projected pins');
    assert.ok(on.proj.netLabels.every(l => l.netId !== net));
  });
}

test('a recovered address bus flows to the right with its logic and terminals intact', async t => {
  const run = await corpusSheet(t, 'z80-bench/circuit.json');
  if (!run) return;
  const opts = {layout: smallBoxPairs[0].layout, noUnits: false, noSmallRouteRescue: false};
  const before = run({...opts, noAddressFlow: true}, r => r);
  const after = run(opts, r => r);
  const at = (r, id) => r.symbols.find(s => s.id === id);
  assert.ok(at(before, 'cpu').x > at(before, 'ram').x);
  assert.ok(at(after, 'cpu').x < at(after, 'ram').x);
  assert.equal(after.width, before.width);
  const {localPins} = await import('../scripts/golden-check.mjs');
  for (const s of before.symbols) {
    const peer = at(after, s.id);
    assert.deepEqual(localPins(peer, {}), localPins(s, {}), s.id + ' keeps its local pin coordinates');
    for (const p of s.pins) {
      const q = peer.pins.find(pin => pin.name === p.name);
      assert.equal(q.netId, p.netId);
      assert.equal(q.x, after.width - p.x);
      assert.equal(q.y, p.y);
    }
  }
  const {symbolContactOf, orphanPinsOf, wireThroughForeignPinOf} = await import('../scripts/schematic-audit.mjs');
  for (const check of [symbolContactOf, orphanPinsOf, wireThroughForeignPinOf]) assert.deepEqual(check(after), []);
});

test('stage 11x-small-3: trees take no crossing (treeStrict)', async (t) => {
  const score = await corpusSheet(t, 'z80-pd-bench/circuit.json');
  if (!score) return;
  // a12, then a3, then d0 crossed d2 on the memory chips' right side
  const base = { multiPendant: true, noFlow: true, bank: true };
  const off = score({ layout: base });
  const on = score({ layout: { ...base, treeStrict: true } });
  assert.ok(off.crossings > 0, `trees as before: ${off.crossings} crossing`);
  assert.equal(on.crossings, 0, 'strict trees: none');
});

test('stage 11x-small-3: stacked boxes face each other (stackFace)', async (t) => {
  const score = await corpusSheet(t, 'board-prechin-a2-learning-board/circuit.json');
  if (!score) return;
  // sr1's q outputs split over both sides: two label pairs and a loop
  // round the box; all on the matrix rows' side, nested
  const base = { pendant: true, multiPendant: true, noDivider: true, noFlow: true, stagger: true };
  const off = score({ layout: base });
  const on = score({ layout: { ...base, stackFace: true } });
  assert.ok(off.brokenPairs > 0, `q outputs split: ${off.brokenPairs} pairs`);
  assert.equal(on.brokenPairs, 0, 'facing the matrix: none');
  assert.ok(on.islands + on.brokenPairs + on.crossings < off.islands + off.brokenPairs + off.crossings);
});

test('stage 11x-small-3: a far pin at the end nearer its partner (farEnd)', async (t) => {
  const score = await corpusSheet(t, 'board-prechin-a2-learning-board/circuit.json');
  if (!score) return;
  // with sr1's q pins facing the matrix, oe went to the right side and its
  // wire to j24 crossed ser's; at the top of that side it wraps over the box
  const base = { pendant: true, multiPendant: true, noDivider: true, noFlow: true, stagger: true, stackFace: true };
  const off = score({ layout: base });
  const on = score({ layout: { ...base, farEnd: true } });
  assert.ok(off.crossings > 0, `oe among the right pins: ${off.crossings} crossing`);
  assert.equal(on.crossings, 0, 'oe at the top: none');
});

test('stage 11x-small-3: a pair between two chip boxes sent to their other sides', async (t) => {
  const score = await corpusSheet(t, 'z80-pd-bench/circuit.json');
  if (!score) return;
  // ior1.1y -> latch1.clk faced the LED lines on the boxes' left: labels
  const base = { multiPendant: true, noFlow: true, bank: true, treeStrict: true };
  const off = score({ layout: base });
  const on = score({ layout: { ...base, pinSide: [['latch1', 'clk', 'right'], ['ior1', '1y', 'right']] } });
  assert.ok(off.brokenPairs > 0, `facing left: ${off.brokenPairs} pair`);
  assert.equal(on.brokenPairs, 0, 'facing right: wired');
});

test('stage 11x-small-3: all lane variants with pairFirst (60-retro-console mega)', async (t) => {
  const score = await corpusSheet(t, '60-retro-console/circuit-flat.arduino-mega.json');
  if (!score) return;
  // dis1's com1/com2 wrapped round the display and crossed; with pairFirst
  // they face the MCU, and channelOrder keeps their trunks clear of its labels
  const base = { upright: true, farFirst: true, fineGrid: true };
  const sum = (s) => s.islands + s.brokenPairs + s.crossings + s.leaderEndNear;
  const off = score({ layout: base });
  const on = score({ layout: { ...base, channelOrder: true, pairFirst: true } });
  assert.ok(off.crossings > 0, `coms round the display: ${off.crossings} crossing`);
  assert.equal(sum(on), 0, 'coms on the MCU side: clean');
});

// ── stage 11x-machines-3: a moved part brings its LED and resistor along ────────────

test('stage 11x-machines-3: a gate moved beside its driver brings its LED and the upright resistor (moveNear chain)', async (t) => {
  const score = await corpusSheet(t, 'pc106-control-matrix/circuit.json');
  if (!score) return;
  // and1:B.2y -> or2:B.2b ran 550 px down the sheet as a label pair; or2:B
  // beside and1:B alone moves the pair to its LED (or2:B.2y -> led_ce), the
  // LED alone leaves its upright series resistor behind (a crossing)
  const base = { multiPendant: true, noFlow: true, bank: true, stackSide: true, upright: true, farFirst: true };
  const total = (s) => s.islands + s.brokenPairs + s.crossings;
  const gate = [['or2:B', 'and1:B', 'y', 60]];
  const off = score({ noUnits: false, layout: { ...base, moveNear: gate } });
  const on = score({ noUnits: false, layout: { ...base, moveNear: [...gate, ['led_ce', 'or2:B', 'y', 90], ['rl_ce', 'led_ce', 'cathode', 30, 'hang']] } });
  assert.ok(total(off) > 0, `gate alone: ${total(off)}`);
  assert.equal(total(on), 0, 'with its LED and resistor: none');
});

test('stage 11x-machines-3: two crossing pairs between the same two boxes trade rows on one box (pinSwap)', async (t) => {
  const score = await corpusSheet(t, 'pc118-eight-bit-machine/circuit.json');
  if (!score) return;
  // rom_hi.d0 -> inv2.5a crossed rom_hi.d2 -> inv2.4a: inv2's two pins in
  // the other order than the ROM's; swapped, the two wires nest
  const base = { noFlow: true, machineSweep: true, pairFirst: true, multiPendant: true, stagger: true, deferSort: true,
    levelFirst: true, unwire: ['bb11:n-col-t31', 'bb12:n-col-t41', 'bb12:n-col-t43'], pairsFirst: ['bb12:n-col-b59', 'bb12:n-col-t60'] };
  const off = score({ layout: base });
  const on = score({ layout: { ...base, pinSwap: [['inv2', '4a', '5a']] } });
  assert.ok(off.crossings > 0, `as sorted: ${off.crossings} crossing`);
  assert.ok(on.crossings < off.crossings, `swapped: ${off.crossings} -> ${on.crossings}`);
});

// Exercise only the winning base options, avoiding another full machine search.
test('machine pins: seat the overflow pair with its bundle after shunts move', async (t) => {
  const score = await corpusSheet(t, 'pc110-the-machine/circuit.json');
  if (!score) return;
  const layout = {noFlow: true, machineSweep: true, pairFirst: true, multiPendant: true, chipWeight: 4,
    noTreeRetry: true, stagger: true, stackSide: true, unwire: ['bb1:n-col-b13'], channelOrder: true};
  const off = score({layout, noMachinePins: true}), on = score({layout, noMachinePins: false});
  assert.equal(off.brokenPairs, 3, 'two pins of the fourth inverter overflow to the back');
  assert.equal(on.brokenPairs, 2, 'the fourth RAM line now reaches its inverter');
  assert.equal(on.crossings, off.crossings);
  assert.equal(on.backtracks, 0);
  assert.equal(on.longPairs, off.longPairs);
});

test('machine pins: a clock in a stack uses the power port’s corner', async (t) => {
  const score = await corpusSheet(t, 'pc117-microcoded-machine/circuit.json');
  if (!score) return;
  const layout = {noFlow: true, machineSweep: true, pairFirst: true, multiPendant: true, chipWeight: 4,
    noTreeRetry: true, stagger: true, stackSide: true, unwire: ['bb1:n-col-b34'], channelOrder: true,
    swapPos: [['ir', 'oreg']], pinSwap: [['rom_hi', 'd2', 'd0']]};
  const off = score({layout, noMachinePins: true}), on = score({layout, noMachinePins: false});
  assert.equal(off.brokenPairs, 5);
  assert.equal(on.brokenPairs, 4, 'and4.2y and oreg.clk face the same side');
  assert.equal(on.crossings, 0);
  assert.equal(on.backtracks, off.backtracks);
  assert.equal(on.longPairs, off.longPairs);
});

async function compareMachineRoutes(project, layout) {
  const {scoreSchematic, DEFECT_KEYS, WATCH_KEYS} = await import('../src/model/schematic-score.js');
  const before = project({layout, noMachineRoutes: true}, r => r);
  const after = project({layout, noMachineRoutes: false}, r => r);
  const off = scoreSchematic(before), on = scoreSchematic(after);
  for (const k of [...DEFECT_KEYS, ...WATCH_KEYS]) assert.ok(on[k] <= off[k], k);
  const labels = (r, id) => r.netLabels.filter(l => l.netId === id).length;
  for (const id of new Set(after.netLabels.map(l => l.netId))) {
    assert.ok(labels(after, id) <= labels(before, id), 'no extra labelled pieces on ' + id);
  }
  return {off, on, removedLabels: before.netLabels.length - after.netLabels.length};
}

// Reuse the pre-pass winners to isolate the single extra routing attempt.
test('machine routes: slide a parallel bus by one port after packing', async (t) => {
  const score = await corpusSheet(t, 'pc110-the-machine/circuit.json');
  if (!score) return;
  const layout = {noFlow: true, machineSweep: true, pairFirst: true, multiPendant: true, chipWeight: 4,
    noTreeRetry: true, stagger: true, stackSide: true, unwire: ['bb1:n-col-b13'], channelOrder: true,
    alignBundle: ['inv3', 'left']};
  const {off, on} = await compareMachineRoutes(score, layout);
  assert.equal(off.brokenPairs, 2);
  assert.equal(on.brokenPairs, 1, 'four RAM buffer inputs now reach their inverter');
  assert.equal(on.crossings, off.crossings);
  assert.equal(on.backtracks, 0);
  assert.equal(on.longPairs, off.longPairs);
});

test('machine routes: nest stacked pairs and fit an overflow bundle from its last row', async (t) => {
  const score = await corpusSheet(t, 'pc117-microcoded-machine/circuit.json');
  if (!score) return;
  const layout = {noFlow: true, machineSweep: true, pairFirst: true, multiPendant: true, chipWeight: 4,
    noTreeRetry: true, stagger: true, stackSide: true, unwire: ['bb1:n-col-b34'], channelOrder: true,
    swapPos: [['ir', 'oreg']], pinSwap: [['rom_hi', 'd2', 'd0'], ['and4', '2y', 'gnd']]};
  const {off, on} = await compareMachineRoutes(score, layout);
  assert.equal(off.brokenPairs, 4);
  assert.equal(on.brokenPairs, 3, 'both ROMs reach the gate package');
  assert.equal(off.backtracks, 2);
  assert.equal(on.backtracks, 0, 'clock and XOR input no longer loop');
  assert.equal(on.crossings, 0);
  assert.equal(on.longPairs, off.longPairs);
});

test('machine routes: seat both halves of a split bus and join local control pins', async (t) => {
  const score = await corpusSheet(t, 'pc118-eight-bit-machine/circuit.json');
  if (!score) return;
  const layout = {noFlow: true, machineSweep: true, pairFirst: true, chipWeight: 3, multiPendant: true,
    deferSort: true, pairsFirst: ['bb12:n-col-t4'], channelOrder: true, pinSwap: [['rom_hi', 'd2', 'd0']],
    alignBundle: ['xorb_h', 'left']};
  const {off, on, removedLabels} = await compareMachineRoutes(score, layout);
  assert.equal(off.brokenPairs, 4);
  assert.equal(on.brokenPairs, 4);
  assert.ok(removedLabels >= 8);
  assert.equal(off.backtracks, 2);
  assert.equal(on.backtracks, 1);
  assert.equal(on.crossings, 0);
  assert.equal(on.longPairs, 0);
});

// Compare with the last hub winners. Disabling the grid must expose the
// actual missing wires, not just choose a different, equally clean layout.
const machineWinners = [
  ['pc110-the-machine', 1, 1, {
    multiPendant: true, chipWeight: 4, stagger: true, stackSide: true,
    unwire: ['bb1:n-col-b13'], alignBundle: ['inv3', 'left'], shortLegs: true,
    finalPinSwaps: [0, 1, 2, 3].map(i => ['buf_ram', '2oeb', '1a' + i]),
  }],
  ['pc117-microcoded-machine', 3, 0, {
    multiPendant: true, chipWeight: 4, stagger: true, stackSide: true,
    unwire: ['bb1:n-col-b34'], swapPos: [['ir', 'oreg']],
    pinSwap: [['rom_hi', 'd2', 'd0'], ['and4', '2y', 'gnd']],
    finalPinSwaps: [['rom_lo', 'd7', 'ceb'], ['and4', '1a', '3a'], ['ir', 'clk', 'g1b']],
    alignLastBundle: ['xorb', 'left'], shortLegs: true,
  }],
  ['pc118-eight-bit-machine', 4, 0, {
    chipWeight: 3, multiPendant: true, deferSort: true, pairsFirst: ['bb12:n-col-t4'],
    pinSwap: [['rom_hi', 'd2', 'd0']], alignBundle: ['xorb_h', 'left'],
    finalPinSwaps: [], alignLastBundle: ['xorb_l', 'left'], shortLegs: true,
  }],
];

for (const [name, missing, crossings, patch] of machineWinners) {
  test('machine grid restores each missing pair in one layout on ' + name, async t => {
    const run = await corpusSheet(t, name + '/circuit.json');
    if (!run) return;
    const {scoreSchematic, DEFECT_KEYS, WATCH_KEYS} = await import('../src/model/schematic-score.js');
    const layout = {noFlow: true, machineSweep: true, pairFirst: true, noTreeRetry: true, channelOrder: true, ...patch};
    const hub = run({layout, noMachineGrid: true}, r => r);
    const before = scoreSchematic(hub, {details: true});
    assert.equal(before.brokenPairs, missing);
    assert.equal(before.crossings, crossings);
    const previews = [], count = layoutCount;
    const result = run({onFirstLayout: r => previews.push(r)}, r => r);
    assert.equal(layoutCount - count, 1);
    assert.deepEqual(previews, [result]);
    const after = scoreSchematic(result);
    for (const k of [...DEFECT_KEYS, ...WATCH_KEYS]) assert.equal(after[k], 0, k);
    for (const k of ['labels', 'bends', 'area']) assert.ok(after[k] < before[k], k);
    // The seven-terminal control must not be split to buy another pair.
    const control = hub.symbols.find(s => s.id === 'inv1').pins.find(p => p.name === '1y').netId;
    const labels = r => r.netLabels.filter(l => l.netId === control).length;
    assert.equal(result.symbols.flatMap(s => s.pins).filter(p => p.netId === control).length, 7);
    assert.ok(labels(result) <= labels(hub));
    if (name === 'pc110-the-machine') {
      const enable = result.symbols.find(s => s.id === 'inv1').pins.find(p => p.name === '4y').netId;
      assert.ok(!result.netLabels.some(l => l.netId === enable));
    }
    for (const {net, a, b} of before.details.brokenPairs) {
      const pin = end => result.symbols.find(s => s.id === end.symbol).pins.find(q => q.name === end.pin);
      assert.ok(!result.netLabels.some(l => l.netId === net));
      const wires = result.wires.filter(w => w.netId === net);
      assert.equal(wires.length, 1);
      const points = wires[0].segments.flat();
      for (const p of [pin(a), pin(b)]) {
        assert.equal(p.netId, net);
        assert.ok(points.some(q => q.x === p.x && q.y === p.y), net);
      }
    }
  });
}

// Stage 11z-watch: a potentiometer whose wiper points up at a pin below it
// (the wire looped over the part, a `backtracks` watch count) is mirrored
// top to bottom (`faceTurn`), kept because the defect cost does not rise
// and the watch count falls; the art's wiper lead goes with the pin.
test('faceTurn: a wiper pointing away from its partner is turned to face it', async () => {
  const { scoreSchematic } = await import('../src/model/schematic-score.js');
  const { placedShape } = await import('../src/model/schematic-symbols.js');
  const parts = [{id: 'VCC', kind: 'vcc', terminals: ['vcc']}, {id: 'GND', kind: 'gnd', terminals: ['gnd']},
    {id: 'mcu', kind: 'mcu', terminals: ['a0', 'a1', 'd2', 'vcc', 'gnd']},
    {id: 'pot1', kind: 'potentiometer', terminals: ['a', 'b', 'wiper']}, {id: 'pot2', kind: 'potentiometer', terminals: ['a', 'b', 'wiper']},
    {id: 'btn', kind: 'button', terminals: ['a', 'b']}, {id: 'r1', kind: 'resistor', terminals: ['a', 'b']}];
  const t = (part, terminal) => ({part, terminal});
  const nets = [
    {id: 'vcc', terminals: [t('VCC', 'vcc'), t('pot1', 'a'), t('pot2', 'a'), t('mcu', 'vcc'), t('btn', 'a')]},
    {id: 'gnd', terminals: [t('GND', 'gnd'), t('pot1', 'b'), t('pot2', 'b'), t('mcu', 'gnd'), t('r1', 'b')]},
    {id: 'w1', terminals: [t('pot1', 'wiper'), t('mcu', 'a0')]},
    {id: 'w2', terminals: [t('pot2', 'wiper'), t('mcu', 'a1')]},
    {id: 'd2', terminals: [t('mcu', 'd2'), t('btn', 'b'), t('r1', 'a')]}];
  const p = projectSchematic(parts, nets);
  const plain = projectSchematic(parts, nets, {layout: {...p._layoutOpts, faceTurn: undefined}});
  assert.equal(scoreSchematic(plain).backtracks, 1, 'the plain drawing loops a wiper wire');
  assert.equal(scoreSchematic(p).backtracks, 0);
  const pot = p.symbols.find(s => s.vflipped);
  assert.ok(pot, 'a potentiometer is mirrored top to bottom');
  const w = pot.pins.find(q => q.name === 'wiper');
  const an = placedShape(pot).anchors.wiper;
  assert.equal(w.side, 'bottom');
  assert.deepEqual([pot.x + an.x, pot.y + an.y, an.side], [w.x, w.y, w.side], 'the art meets the pin');
});

test('stage 12a: a sheet drawn backwards is mirrored whole; the mirror is exact', async () => {
  const { scoreSchematic } = await import('../src/model/schematic-score.js');
  const { placedShape } = await import('../src/model/schematic-symbols.js');
  // battery -> switch -> resistor -> LED -> ground: the switch (an input) is
  // drawn left of the LED (a sink), whatever the placement chose
  const parts = [{id: 'b1', kind: 'vsource', terminals: ['pos', 'neg']}, {id: 'sw', kind: 'switch', terminals: ['a', 'b']},
    {id: 'r1', kind: 'resistor', terminals: ['a', 'b']}, {id: 'd1', kind: 'led', terminals: ['anode', 'cathode']},
    {id: 'q1', kind: 'npn', terminals: ['c', 'b', 'e']}, {id: 'r2', kind: 'resistor', terminals: ['a', 'b']}];
  const t = (part, terminal) => ({part, terminal});
  const nets = [
    {id: 'p', terminals: [t('b1', 'pos'), t('sw', 'a'), t('d1', 'anode')]},
    {id: 's', terminals: [t('sw', 'b'), t('r2', 'a')]},
    {id: 'base', terminals: [t('r2', 'b'), t('q1', 'b')]},
    {id: 'k', terminals: [t('d1', 'cathode'), t('r1', 'a')]},
    {id: 'c', terminals: [t('r1', 'b'), t('q1', 'c')]},
    {id: 'g', terminals: [t('b1', 'neg'), t('q1', 'e')]}];
  const p = projectSchematic(parts, nets);
  const x = (id) => p.symbols.find(s => s.id === id).x;
  assert.ok(x('d1') >= x('sw') - 20, `the LED is not left of the switch (${x('d1')} vs ${x('sw')})`);
  // the mirror itself: twice is the same drawing, once scores the same and
  // every part's art still meets its pins
  const m = mirrorProjection(p);
  assert.deepEqual(JSON.parse(JSON.stringify(mirrorProjection(m))), JSON.parse(JSON.stringify(p)));
  const a = scoreSchematic(p), b = scoreSchematic(m);
  for (const k of ['islands', 'brokenPairs', 'crossings', 'backtracks', 'longPairs']) assert.equal(b[k], a[k], k);
  for (const s of m.symbols) {
    if (s.generic) continue;
    const art = placedShape(s);
    for (const pin of s.pins) {
      const an = art?.anchors?.[String(pin.name).toLowerCase()];
      if (an) assert.deepEqual([s.x + an.x, s.y + an.y], [pin.x, pin.y], `${s.id}.${pin.name} meets its art`);
    }
  }
});

test('stage 12c: a rail chain stands as one column over the pin it feeds', async () => {
  const { scoreSchematic, DEFECT_KEYS } = await import('../src/model/schematic-score.js');
  const { placedShape } = await import('../src/model/schematic-symbols.js');
  // VCC -> r1 -> LED -> the transistor's collector (lab-touch-darlington's
  // first stage); the base resistor and switch are a second chain
  const parts = [{id: 'v', kind: 'vcc', terminals: ['vcc']}, {id: 'g', kind: 'gnd', terminals: ['gnd']},
    {id: 'r1', kind: 'resistor', terminals: ['a', 'b']}, {id: 'd1', kind: 'led', terminals: ['anode', 'cathode']},
    {id: 'q1', kind: 'npn', terminals: ['collector', 'base', 'emitter']}, {id: 'rb', kind: 'resistor', terminals: ['a', 'b']},
    {id: 'sw', kind: 'button', terminals: ['a', 'b']}];
  const t = (part, terminal) => ({part, terminal});
  const nets = [
    {id: 'vcc', terminals: [t('v', 'vcc'), t('r1', 'a'), t('sw', 'a')]},
    {id: 'k', terminals: [t('r1', 'b'), t('d1', 'anode')]},
    {id: 'c', terminals: [t('d1', 'cathode'), t('q1', 'collector')]},
    {id: 's', terminals: [t('sw', 'b'), t('rb', 'a')]},
    {id: 'b', terminals: [t('rb', 'b'), t('q1', 'base')]},
    {id: 'gnd', terminals: [t('g', 'gnd'), t('q1', 'emitter')]}];
  const cost = (p) => { const m = scoreSchematic(p); return DEFECT_KEYS.reduce((a, k) => a + m[k], 0); };
  const p = projectSchematic(parts, nets, {noCache: true});
  const off = projectSchematic(parts, nets, {noCache: true, noRailChains: true});
  assert.ok(cost(p) <= cost(off), `the column costs no defect (${cost(p)} vs ${cost(off)})`);
  const sym = (id) => p.symbols.find(s => s.id === id);
  const pin = (id, name) => sym(id).pins.find(q => q.name === name);
  const r1 = sym('r1'), d1 = sym('d1');
  assert.ok([90, 270].includes(r1.rot) && [90, 270].includes(d1.rot), 'both stand');
  assert.equal(r1.x, d1.x, 'in one column');
  assert.ok(pin('r1', 'a').y < pin('r1', 'b').y && pin('r1', 'b').y < pin('d1', 'anode').y && pin('d1', 'anode').y < pin('d1', 'cathode').y,
    'VCC on top, then r1, then the LED, anode up');
  const c = pin('q1', 'collector');
  assert.ok(pin('d1', 'cathode').y < c.y && Math.abs(d1.x - c.x) <= 3 * 18 + 6, 'directly above the collector');
  for (const s of [r1, d1]) {
    const art = placedShape(s);
    for (const q of s.pins) {
      const an = art?.anchors?.[String(q.name).toLowerCase()];
      if (an) assert.deepEqual([s.x + an.x, s.y + an.y], [q.x, q.y], `${s.id}.${q.name} meets its art`);
    }
  }
  // the option off: the chain is not seated as a column
  const o1 = off.symbols.find(s => s.id === 'r1'), o2 = off.symbols.find(s => s.id === 'd1');
  assert.ok(o1.x !== o2.x || !o1.rot || !o2.rot, 'noRailChains leaves the chain to the other stages');
});

test('stage 12d: a pipeline sheet is drawn in stage columns', async () => {
  const { scoreSchematic, DEFECT_KEYS } = await import('../src/model/schematic-score.js');
  // two switches with pull-downs | an XOR | an adder | a compare chip | its
  // LED (pc114-alu-flags in small): the adder touches the switches too, but
  // it drives the compare chip, so it stands a stage further
  const t = (part, terminal) => ({part, terminal});
  const parts = [{id: 'v', kind: 'vcc', terminals: ['vcc']}, {id: 'g', kind: 'gnd', terminals: ['gnd']},
    {id: 'sa', kind: 'switch', terminals: ['a', 'b']}, {id: 'sb', kind: 'switch', terminals: ['a', 'b']},
    {id: 'ra', kind: 'resistor', terminals: ['a', 'b']}, {id: 'rb', kind: 'resistor', terminals: ['a', 'b']},
    {id: 'x', kind: '74hc86', terminals: ['1a', '1b', '1y', 'vcc', 'gnd']},
    {id: 'add', kind: '74hc283', terminals: ['a0', 'b0', 's0', 'vcc', 'gnd']},
    {id: 'cmp', kind: '74hc688', terminals: ['p0', 'q0', 'pqb', 'vcc', 'gnd']},
    {id: 'led', kind: 'led', terminals: ['anode', 'cathode']}, {id: 'rl', kind: 'resistor', terminals: ['a', 'b']}];
  const nets = [
    {id: 'vcc', terminals: [t('v', 'vcc'), t('sa', 'a'), t('sb', 'a'), t('x', 'vcc'), t('add', 'vcc'), t('cmp', 'vcc'), t('rl', 'a')]},
    {id: 'gnd', terminals: [t('g', 'gnd'), t('ra', 'b'), t('rb', 'b'), t('x', 'gnd'), t('add', 'gnd'), t('cmp', 'gnd'), t('cmp', 'q0')]},
    {id: 'A', terminals: [t('sa', 'b'), t('ra', 'a'), t('add', 'a0')]},
    {id: 'B', terminals: [t('sb', 'b'), t('rb', 'a'), t('x', '1a')]},
    {id: 'M', terminals: [t('sa', 'b'), t('x', '1b')]},
    {id: 'Y', terminals: [t('x', '1y'), t('add', 'b0')]},
    {id: 'S', terminals: [t('add', 's0'), t('cmp', 'p0')]},
    {id: 'Z', terminals: [t('cmp', 'pqb'), t('led', 'cathode')]},
    {id: 'L', terminals: [t('led', 'anode'), t('rl', 'b')]}];
  // (A and M are one net: sa.b feeds the adder and the XOR)
  nets[2].terminals.push(...nets[4].terminals.slice(1)); nets.splice(4, 1);
  const p = projectSchematic(parts, nets, {noCache: true, noUnits: true, layout: {pipeline: true, multiPendant: true}});
  assert.ok(p._flags?.pipeline, 'the sheet is flagged a pipeline');
  const x = (id) => p.symbols.find(s => s.id === id).x;
  assert.ok(x('sa') < x('x') && x('sb') < x('x'), 'the switches first');
  assert.ok(x('x') < x('add'), 'the XOR before the adder it feeds');
  assert.ok(x('add') < x('cmp'), 'the adder before the compare chip');
  assert.ok(x('cmp') < x('led'), 'the LED last');
  const led = p.symbols.find(s => s.id === 'led');
  const pin = (name) => led.pins.find(q => q.name === name);
  assert.ok(pin('cathode').x < pin('anode').x, 'the LED turns its cathode toward the compare chip');
  const cost = (r) => { const m = scoreSchematic(r); return DEFECT_KEYS.reduce((a, k) => a + m[k], 0); };
  assert.equal(cost(p), 0, 'the columns draw clean');
  // without the option the sheet keeps its hub drawing
  const h = projectSchematic(parts, nets, {noCache: true, noUnits: true, layout: {multiPendant: true}});
  assert.ok(h._flags?.pipeline && !h._layoutOpts?.pipeline, 'the flag alone moves nothing');
});

test('stage 12e: transistor stages in series stand left to right in chain order', async () => {
  const { scoreSchematic, DEFECT_KEYS } = await import('../src/model/schematic-score.js');
  // three common-emitter stages (lab-motorboat's shape): a collector
  // resistor to VCC, a collector-base bias resistor, a coupling cap to the
  // next base; the last drives a speaker. Ids out of chain order on purpose.
  const t = (part, terminal) => ({part, terminal});
  const ids = ['qz', 'qa', 'qm']; // chain order: qz -> qa -> qm
  const parts = [{id: 'v', kind: 'vcc', terminals: ['vcc']}, {id: 'g', kind: 'gnd', terminals: ['gnd']},
    {id: 'ls', kind: 'speaker', terminals: ['a', 'b']}];
  const nets = [{id: 'vcc', terminals: [t('v', 'vcc'), t('ls', 'a')]}, {id: 'gnd', terminals: [t('g', 'gnd')]}];
  ids.forEach((q, i) => {
    parts.push({id: q, kind: 'npn', terminals: ['base', 'collector', 'emitter']},
      {id: `rb${i}`, kind: 'resistor', terminals: ['a', 'b']});
    if (i < 2) parts.push({id: `rc${i}`, kind: 'resistor', terminals: ['a', 'b']}, {id: `c${i}`, kind: 'capacitor', terminals: ['a', 'b']});
    nets[0].terminals.push(...(i < 2 ? [t(`rc${i}`, 'a')] : []));
    nets[1].terminals.push(t(q, 'emitter'));
    nets.push({id: `b${i}`, terminals: [t(q, 'base'), t(`rb${i}`, 'a'), ...(i > 0 ? [t(`c${i - 1}`, 'b')] : [])]});
    nets.push({id: `k${i}`, terminals: [t(q, 'collector'), t(`rb${i}`, 'b'), ...(i < 2 ? [t(`rc${i}`, 'b'), t(`c${i}`, 'a')] : [t('ls', 'b')])]});
  });
  const p = projectSchematic(parts, nets, {noCache: true, layout: {stageChain: true}});
  assert.deepEqual(p._flags?.stageChainIds, ids, 'the chain is found in signal order');
  const x = (id) => p.symbols.find(s => s.id === id).x;
  assert.ok(x('qz') < x('c0') && x('c0') < x('qa') && x('qa') < x('c1') && x('c1') < x('qm'), 'stages and coupling caps left to right');
  const rb = p.symbols.find(s => s.id === 'rb1');
  const pin = (name) => rb.pins.find(q => q.name === name);
  assert.ok(pin('a').x < pin('b').x, 'the bias resistor has its base lead left');
  for (const s of p.symbols) assert.ok(Number.isInteger(s.x) && Number.isInteger(s.y), `${s.id} on whole coordinates`);
  const cost = (r) => { const m = scoreSchematic(r); return DEFECT_KEYS.reduce((a, k) => a + m[k], 0); };
  const full = projectSchematic(parts, nets, {noCache: true});
  const off = projectSchematic(parts, nets, {noCache: true, noStageChains: true});
  assert.ok(cost(full) <= cost(off), `the candidate costs no defect (${cost(full)} vs ${cost(off)})`);
});

test('supply feed: a switched 555 rail reaches the timing resistor, VCC and RESET in copper', async t => {
  const draw = await corpusSheet(t, 'pc75-alarmgeber/circuit.json');
  if (!draw) return;
  const off = draw({noSupplyFeed: true}, p => p);
  assert.ok(off.symbols.find(s => s.kind === 'button').pins.every(pin => !touches(off, pin)));
  const on = draw({}, p => p);
  const pin = (kind, name) => on.symbols.find(s => s.kind === kind).pins.find(q => q.name === name);
  const input = pin('button', 'a'), out = pin('button', 'b');
  assert.notEqual(input.netId, out.netId);
  assert.ok(on.netLabels.some(l => l.netId === input.netId && l.port === 'vcc' && l.text === 'VCC'));
  assert.ok(!on.netLabels.some(l => l.netId === out.netId));
  const driven = on.symbols.flatMap(s => s.pins.filter(q => q.netId === out.netId));
  assert.equal(driven.length, 4);
  assert.ok(driven.includes(pin('555', 'vcc')) && driven.includes(pin('555', 'reset')));
  assert.ok(driven.every(q => touches(on, q)));
});

test('supply feed: a distributed keypad rail carries the switch to its load without losing SCL', async t => {
  const draw = await corpusSheet(t, '70-calculator/circuit.json');
  if (!draw) return;
  const on = draw({}, p => p);
  const sw = on.symbols.find(s => s.id === 'pwr');
  assert.deepEqual(sw.pins.map(p => p.name).sort(), ['a', 'com'], 'the spare SPDT throw stays unused');
  const input = sw.pins.find(p => p.name === 'a'), out = sw.pins.find(p => p.name === 'com');
  const oled = on.symbols.find(s => s.id === 'oled1');
  const vcc = oled.pins.find(p => p.name === 'vcc');
  assert.notEqual(input.netId, out.netId);
  assert.equal(out.netId, vcc.netId);
  assert.ok(touches(on, out) && touches(on, vcc));
  for (const [pin, text] of [[input, 'VCC'], [out, 'VSW']]) {
    const labels = on.netLabels.filter(l => l.netId === pin.netId);
    assert.ok(labels.length && labels.every(l => l.port === 'vcc' && l.text === text));
  }
  for (const pin of oled.pins.filter(p => p.name === 'scl' || p.name === 'sda')) assert.ok(touches(on, pin));
});

test('supply feed: wire the relay common and coil switch to the positive source terminal', async t => {
  const draw = await corpusSheet(t, 'pc38-relay-changeover/circuit.json');
  if (!draw) return;
  const on = draw({}, p => p);
  const src = on.symbols.find(s => s.id === 'src').pins.find(p => p.name === 'pos');
  const rail = on.symbols.flatMap(s => s.pins.filter(p => p.netId === src.netId));
  assert.equal(rail.length, 3);
  assert.ok(rail.every(pin => touches(on, pin)));
  assert.ok(!on.netLabels.some(l => l.text === 'VSW'), 'the DC source itself is unswitched');
});

test('independent LED outputs stay together without losing direct wires or moving the tilt input', async (t) => {
  const { findCorpus } = await import('./corpus-root.mjs');
  const root = findCorpus(path.dirname(fileURLToPath(import.meta.url)));
  if (!root) return t.skip('no example corpus');
  const { scoreSchematic, DEFECT_KEYS, WATCH_KEYS } = await import('../src/model/schematic-score.js');
  const { renderSchematicSvgFromProjection } = await import('../src/model/schematic-svg.js');
  for (const file of ['arduino-05-arrays/circuit.json', 'arduino-05-for-loop/circuit-flat.pico.json',
    'arduino-05-switch-case-2/circuit.pico.json', 'arduino-sk-p08-hourglass/circuit.json']) {
    resetIds();
    const c = Circuit.fromJSON(JSON.parse(readFileSync(path.join(root, file), 'utf8')));
    const p = projectSchematic(c.parts, c.resolvedNets);
    const leds = p.symbols.filter(s => s.kind === 'led');
    assert.equal(leds.length, 6, file);
    assert.equal(new Set(leds.map(s => s.x)).size, 1, file);
    assert.equal(new Set(leds.map(s => s.y)).size, 6, file);
    assert.ok(p.netLabels.every(l => l.port), file + ' signal wires stay direct');
    const score = scoreSchematic(p);
    for (const k of [...DEFECT_KEYS, ...WATCH_KEYS]) assert.equal(score[k], 0, file + ' ' + k);
    const svg = renderSchematicSvgFromProjection(p);
    assert.deepEqual(svg.symbolOverlaps, [], file);
    assert.deepEqual(svg.wireSymbolCrossings, [], file);
    if (file.includes('hourglass')) {
      const mcu = p.symbols.find(s => s.id === 'MCU');
      assert.ok(p.symbols.find(s => s.id === 'TILT_tilt').x < mcu.x && mcu.x < leds[0].x);
    }
  }
});

test('pipeline shunts sharing a driver keep distinct rows even without room beside the pin', async () => {
  // Reduced from R6 and C6 in lab-vhf-tracking-superhet. The two parallel
  // branches must stay distinct even before the pendant pass seats them.
  const { renderSchematicSvgFromProjection } = await import('../src/model/schematic-svg.js');
  const { checkSchematicSvg } = await import('../scripts/schematic-svg-readback.mjs');
  const { schematicSvgKey } = await import('../scripts/schematic-svg-key.mjs');
  const parts = [
    {id: 'sw', kind: 'button', terminals: ['a', 'b']},
    ...['A', 'B', 'C'].map(id => ({id, kind: 'generic_ic', terminals: ['in', 'out', 'vcc', 'gnd']})),
    {id: 'R', kind: 'resistor', terminals: ['a', 'b']},
    {id: 'C1', kind: 'capacitor', terminals: ['a', 'b']},
    {id: 'LED', kind: 'led', terminals: ['anode', 'cathode']},
    {id: 'g', kind: 'gnd', terminals: ['gnd']},
    {id: 'v', kind: 'vcc', terminals: ['vcc']},
  ].map(p => ({...p, params: {}}));
  const nets = Object.entries({
    supply: 'v.vcc sw.a A.vcc B.vcc C.vcc', ground: 'g.gnd A.gnd B.gnd C.gnd LED.cathode R.b C1.b',
    input: 'sw.b A.in', filtered: 'A.out B.in R.a C1.a', next: 'B.out C.in', output: 'C.out LED.anode',
  }).map(([id, line]) => ({id, terminals: line.split(' ').map(item => {
    const [part, terminal] = item.split('.');
    return {part, terminal};
  })}));
  for (const pendant of [false, true]) {
    const p = projectSchematic(parts, nets, {noUnits: true, layout: {pipeline: true, pendant, multiPendant: true}});
    assert.ok(p._flags.pipeline);
    const rendered = renderSchematicSvgFromProjection(p);
    assert.deepEqual(rendered.symbolOverlaps, []);
    assert.deepEqual(rendered.wireSymbolCrossings, []);
    const readback = checkSchematicSvg(rendered.svg, schematicSvgKey({parts, resolvedNets: nets}, p));
    assert.deepEqual(readback.errors, []);
    assert.equal(readback.connected, 20);
  }
});

test('clear overlapping detector and split op-amp symbols without losing wires', async t => {
  const { findCorpus } = await import('./corpus-root.mjs');
  const root = findCorpus(path.dirname(fileURLToPath(import.meta.url)));
  if (!root) return t.skip('no example corpus');
  const { renderSchematicSvgFromProjection } = await import('../src/model/schematic-svg.js');
  const { checkSchematicSvg } = await import('../scripts/schematic-svg-readback.mjs');
  const { schematicSvgKey } = await import('../scripts/schematic-svg-key.mjs');
  const { scoreSchematic, DEFECT_KEYS, WATCH_KEYS } = await import('../src/model/schematic-score.js');
  for (const id of ['lab-am-detector', 'lab-opamp-gain', 'lab-2bit-dac']) {
    resetIds();
    const c = Circuit.fromJSON(JSON.parse(readFileSync(path.join(root, id, 'circuit.json'), 'utf8')));
    const p = projectSchematic(c.parts, c.resolvedNets);
    const svg = renderSchematicSvgFromProjection(p);
    assert.deepEqual(svg.symbolOverlaps, [], id);
    assert.deepEqual(svg.wireSymbolCrossings, [], id);
    const ink = checkSchematicSvg(svg.svg, schematicSvgKey(c, p));
    assert.deepEqual(ink.errors, [], id);
    assert.ok(ink.connected > 0, id);
    const score = scoreSchematic(p);
    for (const k of [...DEFECT_KEYS, ...WATCH_KEYS]) {
      const limit = id === 'lab-2bit-dac' && k === 'backtracks' ? 2 : 0;
      assert.ok(score[k] <= limit, id + ' ' + k);
    }
    if (id === 'lab-2bit-dac') assert.ok(p.netLabels.every(l => l.port), 'keep signal wires direct');
  }
});

test('split supply ports move beside a gate without disturbing the 6502 bus', async t => {
  const run = await corpusSheet(t, 'eater6502-bench/circuit.json');
  if (!run) return;
  const {scoreSchematic, DEFECT_KEYS, WATCH_KEYS} = await import('../src/model/schematic-score.js');
  const layout = {noFace: true, noFlow: true, deferSort: true, upright: true,
    toggleFlip: ['glue1:B', 'glue2:A'],
    moveNear: [['glue2:A', 'glue2:C', 'a', 60], ['glue1:B', 'glue1:C', 'b', 60]],
    unitsNear: true, unitsNearCol: true};
  const before = run({noUnits: false, layout}, r => r);
  const after = run({noUnits: false, layout: {...layout, seatSupplyPorts: true}}, r => r);
  const a = scoreSchematic(before), b = scoreSchematic(after);
  assert.equal(a.unitsApart, 1);
  assert.equal(b.unitsApart, 0);
  for (const k of [...DEFECT_KEYS, ...WATCH_KEYS]) assert.ok(b[k] <= a[k], k);
  assert.deepEqual(after.wires, before.wires);
  assert.deepEqual(after.junctions, before.junctions);
  assert.equal(after.netLabels.length, before.netLabels.length);
  const power = after.symbols.find(s => s.id === 'glue1:P');
  for (const pin of power.pins) {
    assert.ok(after.netLabels.some(l => l.port && l.netId === pin.netId &&
      l.x1 === pin.x && l.y1 === pin.y), pin.name);
  }
});

for (const [kind, data, clock, latch, bits] of [
  ['shift_register', 'data', 'clock', 'latch', '01234567'],
  ['74hc595', 'ser', 'srclk', 'rclk', 'abcdefgh'],
]) test(`LED chaser with ${kind} keeps the bus upstream and the LEDs in bit order`, () => {
  resetIds();
  const c = new Circuit(5);
  const ground = c.addPart('gnd', {}, 0, 0);
  const controller = c.addPart('mcu', { pins: ['gp5', 'gp4', 'gp14'] }, 0, 0);
  const shift = c.addPart(kind, {}, 0, 0);
  c.addWire(controller.id, 'gp5', shift.id, data);
  c.addWire(controller.id, 'gp4', shift.id, clock);
  c.addWire(controller.id, 'gp14', shift.id, latch);
  c.addWire(shift.id, 'oe', ground.id, 'gnd');
  const ids = [];
  for (let i = 0; i < 8; i++) {
    const resistor = c.addPart('resistor', { ohms: 330 }, 0, 0);
    const led = c.addPart('led', {}, 0, 0);
    ids.push(led.id);
    c.addWire(shift.id, 'q' + bits[i], resistor.id, 'a');
    c.addWire(resistor.id, 'b', led.id, 'anode');
    c.addWire(led.id, 'cathode', ground.id, 'gnd');
  }
  const p = projectSchematic(c.parts, c.resolvedNets);
  const mcu = p.symbols.find(s => s.id === controller.id);
  const driver = p.symbols.find(s => s.id === shift.id);
  const leds = p.symbols.filter(s => s.kind === 'led').sort((a, b) => a.y - b.y);
  assert.ok(mcu.x < driver.x);
  assert.deepEqual(leds.map(s => s.id), ids);
  assert.ok(leds.every(s => s.x === leds[0].x && s.x > driver.x));
  const pitch = leds[1].y - leds[0].y;
  assert.ok(pitch > 0 && leds.every((s, i) => s.y === leds[0].y + i * pitch));
  assert.ok(p.netLabels.every(l => l.port));
  assert.equal(p.wires.length, 19, 'three control lines and two wires per output');
});

test('switch banks can space adjacent pull-downs by three pin rows', async t => {
  const run = await corpusSheet(t, 'pc96-four-bit-adder-74hc283/circuit.json');
  if (!run) return;
  const {renderSchematicSvgFromProjection} = await import('../src/model/schematic-svg.js');
  const layout = {pendant: true, multiPendant: true, bank: true, noFlow: true};
  const p = run({layout: {...layout, wideBank: true}}, result => result);
  const resistors = p.symbols.filter(s => /^r[ab][0-3]$/.test(s.id));
  assert.equal(resistors.length, 8);
  for (const prefix of ['ra', 'rb']) {
    const row = resistors.filter(s => s.id.startsWith(prefix)).sort((a, b) => a.y - b.y);
    assert.ok(row.every((s, i) => s.x === row[0].x && s.y === row[0].y + 54 * i));
  }
  const svg = renderSchematicSvgFromProjection(p);
  assert.deepEqual(svg.symbolOverlaps, []);
  assert.deepEqual(svg.wireSymbolCrossings, []);
});

test('IR beam alarm connects a switchless 9V supply directly to a load', async () => {
  const {renderSchematicSvgFromProjection} = await import('../src/model/schematic-svg.js');
  const {checkSchematicSvg} = await import('../scripts/schematic-svg-readback.mjs');
  const {schematicSvgKey} = await import('../scripts/schematic-svg-key.mjs');
  const parts = [], byNet = new Map();
  function add(id, kind, pins, params = {}) {
    parts.push({id, kind, params, terminals: Object.keys(pins)});
    for (const [terminal, net] of Object.entries(pins)) {
      if (!byNet.has(net)) byNet.set(net, {id: net, terminals: []});
      byNet.get(net).terminals.push({part: id, terminal});
    }
  }
  add('bat', 'vsource', {pos:'rail', neg:'return'}, {volts:9});
  add('r1', 'resistor', {a:'rail', b:'ir'}, {ohms:220});
  add('tx', 'ir_transmitter', {anode:'ir', cathode:'return'});
  add('rx', 'phototransistor', {collector:'rail', emitter:'sense'});
  add('r2', 'resistor', {a:'sense', b:'return'}, {ohms:10000});
  add('amp', 'lm386', {inn:'sense', inp:'feedback', gnd:'return', vout:'out', vs:'rail'});
  add('c1', 'capacitor', {a:'out', b:'feedback'}, {farads:47e-9});
  add('r3', 'resistor', {a:'feedback', b:'return'}, {ohms:22000});
  add('c2', 'polarized_cap', {pos:'out', neg:'audio'}, {farads:100e-6});
  add('speaker', 'speaker', {a:'audio', b:'return'}, {ohms:8});
  add('beam', 'light_path', {}, {from:'tx', to:'rx', medium:'air'});
  const resolvedNets = [...byNet.values()];
  const p = projectSchematic(parts, resolvedNets);
  const rail = p.symbols.flatMap(s => s.pins.filter(q => q.netId === 'rail'));
  assert.equal(rail.length, 4);
  assert.ok(touches(p, p.symbols.find(s => s.id === 'bat').pins.find(q => q.name === 'pos')));
  assert.ok(rail.filter(q => touches(p, q)).length >= 2);
  assert.ok(p.netLabels.filter(l => l.netId === 'rail').every(l => l.text === '+9V'));
  const svg = renderSchematicSvgFromProjection(p);
  assert.deepEqual(svg.symbolOverlaps, []);
  assert.deepEqual(svg.wireSymbolCrossings, []);
  assert.deepEqual(checkSchematicSvg(svg.svg, schematicSvgKey({parts, resolvedNets}, p)), {connected:23, errors:[]});

  // Exercise the fixed-layout fallback separately. Repeating the move
  // must leave an already attached source and its old wire intact.
  const base = projectSchematic(parts, resolvedNets, {noSupplyFeed: true, noCache: true});
  const fixed = projectSchematic(parts, resolvedNets, {
    layout: {...base._layoutOpts, extendSupplies: ['bat', 'bat']}, noCache: true,
  });
  assert.ok(fixed.symbols.find(s => s.id === 'bat').pins.some(q => touches(fixed, q)));
  const saved = renderSchematicSvgFromProjection(fixed);
  assert.deepEqual(saved.symbolOverlaps, []);
  assert.deepEqual(saved.wireSymbolCrossings, []);
  assert.deepEqual(checkSchematicSvg(saved.svg, schematicSvgKey({parts, resolvedNets}, fixed)), {connected:23, errors:[]});
});

test('both batteries of a split supply reach loads instead of only one another', async t => {
  const run = await corpusSheet(t, 'lab-opamp-gain/circuit.json');
  if (!run) return;
  const p = run({noUnits: false}, result => result);
  const batteries = p.symbols.filter(s => s.kind === 'vsource');
  assert.equal(batteries.length, 2);
  for (const source of batteries) {
    assert.ok(source.pins.some(q => touches(p, q) && p.symbols.some(s =>
      !batteries.includes(s) && s.pins.some(pin => pin.netId === q.netId && touches(p, pin)))), source.id);
  }
});

test('supply feed: a large switched keypad gets a visible lead even when the nearest load is crowded', () => {
  const parts = [], byNet = new Map();
  function add(id, kind, pins) {
    parts.push({id, kind, params: {}, terminals: Object.keys(pins)});
    for (const [terminal, net] of Object.entries(pins)) {
      if (!byNet.has(net)) byNet.set(net, {id: net, terminals: []});
      byNet.get(net).terminals.push({part: id, terminal});
    }
  }
  add('post', 'vcc', {vcc: 'input'});
  add('ground', 'gnd', {gnd: 'return'});
  add('pwr', 'slide_switch', {a: 'input', com: 'switched'});
  const pins = {'5v':'switched', gnd:'return', d20:'sda', d21:'scl'};
  for (let i = 0; i < 17; i++) pins['d' + (22 + i)] = 'key' + i;
  add('mega', 'arduino_mega', pins);
  add('screen', 'ssd1306', {vcc:'switched', gnd:'return', sda:'sda', scl:'scl'});
  for (const line of ['sda', 'scl']) add('pull_' + line, 'resistor', {a:'switched', b:line});
  for (let i = 0; i < 17; i++) add('button' + i, 'button', {a:'key' + i, b:'switched'});
  for (let i = 0; i < 17; i++) add('pd' + i, 'resistor', {a:'key' + i, b:'return'});
  const p = projectSchematic(parts, [...byNet.values()]);
  const sw = p.symbols.find(s => s.id === 'pwr');
  assert.ok(touches(p, sw.pins.find(q => q.name === 'com')));
  assert.ok(p.symbols.some(s => s !== sw && s.pins.some(q => q.netId === 'switched' && touches(p, q))));
});
