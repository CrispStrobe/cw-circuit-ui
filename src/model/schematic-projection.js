/**
 * Schematic projection — the circuit, redrawn as a schematic. A PROJECTION:
 * pure function of (parts, nets), no state of its own, no interaction world.
 * The canvas stays the single editable model; this view renders beside it,
 * regenerated on every change, exactly like the reference simulators'
 * auto-generated schematic.
 *
 * Layout: hub and spokes. The most-connected part sits in the middle; each
 * part hangs on the side and at the height of the hub pin it reaches, deeper
 * parts continue outward in line with their parent. Circuits with no hub
 * fall back to ranks by net-graph distance from a source. Parts become
 * columns of standard symbols; nets route as orthogonal trunk-and-stub wires
 * with junction dots, detours where a trunk is blocked, labels last. It will not win beauty contests against a hand-drawn
 * schematic — neither does any auto-generated one — but every connection is
 * faithful and every part is identifiable.
 *
 * @module
 */

import { machineGrid, CELL_WIDTH, CELL_HEIGHT } from './schematic-grid.js';
import { PIN_PITCH, symbolBodyBounds, shapeFor, artReachesPins, artCopper, portGlyph, mirrorShape, placedShape } from './schematic-symbols.js';
import { copperOf, scoreSchematic, watchNets, DEFECT_KEYS, WATCH_KEYS } from './schematic-score.js';
import { dist } from './exact-hypot.js';
import { findIdioms } from './schematic-idioms.js';
import { splitUnits, restoreUnits, unitLabel } from './schematic-units.js';

const COL_W = 150;
const ROW_H = 110;
const MARGIN_X = 70;
const MARGIN_Y = 55;
const PIN_HALF = 30; // horizontal reach of a symbol's pins

// stage 11n: how far above its row a bank shunt's one-line text reaches
const BANK_TEXT_UP = 20;
const BANK_TEXT_DY = -11;
// name (9 px) then value (8 px) on one line above a flat part, centred
function bankTextAt(sym) {
  const w = 0.6 * 9 * String(sym.label || '').length, vw = 0.6 * 8 * 6;
  const x0 = -(w + 4 + vw) / 2, dy = BANK_TEXT_DY;
  return {
    labelAt: {dx: x0 + w / 2, dy},
    valueAt: {dx: x0 + w + 4, dy, anchor: 'start'},
    boxes: [{x1: sym.x + x0, x2: sym.x + x0 + w, y1: sym.y + dy - 7, y2: sym.y + dy + 2},
      {x1: sym.x + x0 + w + 4, x2: sym.x + x0 + w + 4 + vw, y1: sym.y + dy - 6, y2: sym.y + dy + 2}],
  };
}
const SYMBOL_GAP_Y = 30;
const BAND_MAX = 2 * ROW_H; // 8c: a blank strip taller than this is closed
const BAND_KEEP = ROW_H / 2; // ...down to this
const CROSS_COST = 400; // a detour may run this much longer to avoid one crossing
const PAIR_MAX_CROSSINGS = 0;
const TREE_MAX_PINS = 6; // collided nets this small are joined by detours, not labels
const LEADER_END_CLEARANCE = 6;
// The hub is the most-connected part. Thresholds measured at 6/3, 4/2, 4/1,
// 3/1 and 2/1: every step down improved the corpus, so any part with a
// neighbour can anchor the layout and the rank grid is only the fallback.
const HUB_MIN_PINS = 2;
const HUB_MIN_NEIGHBOURS = 1;
// Two-terminal kinds the placement may turn end for end. Polar ones are drawn
// MIRRORED (placedShape), so the bar stays on the cathode lead.
const FLIPPABLE = new Set(['resistor', 'ldr', 'ntc', 'capacitor', 'inductor', 'fuse', 'button', 'switch', 'crystal',
  'led', 'diode', 'zener', 'polarized_cap', 'buzzer', 'piezo', 'dc_motor']);
const TREE_MAX_CROSSINGS = 1; // one crossing reads better than a net of labels (measured, stage 4e)
// A collided net whose full tree fails is joined as far as clean legs reach;
// only the pieces left over get a label, one each (stage 7a). Up to this many
// pins: the pairwise search is quadratic in obstacle routes.
const FOREST_MAX_PINS = 12;
const FOREST_NEAR = 3; // candidate partners per pin
const SHORT_LEG_DIST = 90; // `shortLegs`: forest legs this short are free
const MAZE_MAX_SYMBOLS = 60; // stage 11b: maze fallback for obstacle routes on sheets up to this size
const MAZE_BUDGET = 60000; // A* node expansions per layout
const FOREST_ROUTE_BUDGET = 120; // obstacle routes per layout (pc118: 3 s -> 12 s unbounded)
const FOREST_DIRECT_SYMBOLS = 60; // above: forests without a plain twin
const FOREST_TRIES = 3;
const FOREST_ALL_SYMBOLS = 20; // up to this size, every candidate gets a forest version // candidate layouts that also get a forest version
// In a dense hub sheet a blocked two-pin net may cross one wire rather than
// become two labels. Trunks stay crossing-free there: allowing them one cost
// 78 crossings and a label over a body for 50 fewer islands (stage 4e).
const STRICT_PAIR_CROSSINGS = 1;
const PENDANT_LINK = 24;
const UPRIGHT_TEXT_DX = 10;
// Channel routing: a trunk may take any track across its gap, TRACK_PITCH
// apart, keeping TRACK_EDGE clear of the pin tips on both sides.
const TRACK_PITCH = 4;
const TRACK_EDGE = 8; // 4: trunks took label lanes; 12: 5 fewer clean drawings
const GAP_WIDEN_PER_NET = 24; // px of extra gap per starved net (12: 3 fewer clean drawings)
const GAP_WIDEN_MAX = 240;
const CANDIDATE_LAYOUTS = true;
const CANDIDATE_MAX_SYMBOLS = 30;
const UPRIGHT_PARTS = true;
const UPRIGHT_MAX_SYMBOLS = 60;
const SHORT_FIRST_MAX_SYMBOLS = 100;
// Stage 9 (draft): dense machine sheets get column balancing, barycentric
// row packing and pin-row alignment (option `machineSweep`).
const MACHINE_MIN_SYMBOLS = 70;
const MACHINE_GAP_Y = 45;
const PAIR_REACH = 2 * COL_W;
const TWIN_TRIES = 4; // stage 11q: candidates that get variant twins
const PIN_ROW_CLEARANCE = 12; // stage 11o: stub end to a foreign pin on its row // dense sheets: two-pin nets this close stay copper

const SOURCE_KINDS = new Set(['vsource', 'isource', 'vcc']);
// Supply and ground posts are drawn the conventional way: as a power PORT at
// every pin on their net, never as one isolated symbol wired to everything
// through labels. Measured before this (docs/SCHEMATIC-READABILITY-PLAN.md):
// 4,011 lone VCC/GND symbols and 19,983 rail labels over 2,547 circuits, with
// ground drawn in the upper half of 1,862 sheets.
const PORT_KINDS = new Set(['vcc', 'gnd']);
// Stage 7b: which way a sub-circuit faces a hub, by what it holds.
const OUTPUT_KINDS = new Set(['led', 'rgb_led', 'buzzer', 'piezo', 'speaker', 'earphone', 'dc_motor', 'servo', 'relay',
  'seven_segment', 'seven_seg_3', 'matrix8x8', 'ssd1306', 'char_lcd_i2c', 'ili9341', 'max7219', 'ir_transmitter', 'h_bridge']);
const INPUT_KINDS = new Set(['button', 'switch', 'slide_switch', 'potentiometer', 'ldr', 'ntc', 'tilt_sensor', 'pir',
  'sound_module', 'ultrasonic', 'phototransistor', 'dip_switch_spst', 'ds18b20', 'microphone']);
const MCU_KIND = /^(arduino_|mcu$|pi_pico|attiny|atmega|stm32|stc1|stc8|esp32|esp8266|microbit|calliope|rp2040)/;
const FLOW_SLACK = 4;
const LIGHT_KINDS = new Set(['led', 'rgb_led', 'diode', 'zener']); // stage 10: lie in rows on a pair
const RAIL_CHAIN_MAX = 4;
// stage 12c: sources stand on their own (stage 10), never in a rail chain
const RAIL_CHAIN_SKIP = new Set(['vsource', 'battery', 'isource', 'signal_generator', 'function_generator']);
const RAIL_BANK_MIN = 3;
// stage 12c: where all chains at once lose, each group alone, up to this many
const RAIL_SINGLE_TRIES = 3; // stage 12c: two-lead parts in one rail chain at most
const DROP_GAP = 10; // stage 7c: lead-to-lead gap in a chain dropped to ground // pins one side may run ahead of the other for flow
// Lead names of two-terminal and discrete parts: they say which END of a
// part a pin is, not what signal the net carries.
const GENERIC_TERMINAL = /^(a|b|k|pos|neg|plus|minus|anode|cathode|collector|base|emitter|gate|drain|source|wiper|common|com|in|out|p|n|t?[12]|pin\d*|\d+|vcc|vdd|gnd|vss|v\+|v-)$/i;
// Names that state a signal's function, preferred over an MCU port name.
const FUNCTION_NAME = /^(sda|scl|sck|sclk|mosi|miso|copi|cipo|cs|ss|ce|csn|nss|tx|rx|txd|rxd|rst|reset|nreset|en|int|irq|clk|clock|data|latch|dout|din|ser|srclk|rclk|oe|we|rd|wr|ale|trigger|threshold|discharge|q\d+|d\d+|ad\d+|io\d+|db\d+|pwm|dir|step)$/i;

/**
 * @param {Array<object>} parts - circuit parts (breadboards/meters are skipped)
 * @param {Array<{id: string, terminals: Array<{part: string, terminal: string}>}>} nets
 *   Circuit.resolvedNets after merging wires and strips, before simulation
 *   removes schematic-only pins.
 */
// A projection is a pure function of (parts, nets, options): a host may
// install a cache ({get(key), set(key, result)}; key = the inputs as JSON).
// The test harness does (test/_setup.js) so that the five test files that
// draw the corpus share each drawing instead of making it five times.
let projectionCache = null;
export function setProjectionCache(cache) { projectionCache = cache; }

export function projectSchematic(parts, nets, options = {}) {
  if (!projectionCache || options.noCache || options.onFirstLayout) return projectSchematicUncached(parts, nets, options);
  let key = null;
  try { key = JSON.stringify([parts, nets, options]); } catch { /* cyclic input: no cache */ }
  if (key == null) return projectSchematicUncached(parts, nets, options);
  const hit = projectionCache.get(key);
  if (hit) return hit;
  const r = projectSchematicUncached(parts, nets, options);
  projectionCache.set(key, r);
  return r;
}

// Stage 11x-machines-3: a machine (MACHINE_MIN_SYMBOLS+) whose drawing keeps a defect
// is drawn again from other machine-sweep bases, the whole search each time
// (candidates, units, final variants): chip-to-chip two-pin nets pulled
// harder in the column balance and the row order (`chipWeight`: a carry,
// a ROM line to a glue chip, a glue output to a buffer's /OE), so a chip
// sits beside the chip its single wires go to. The cheapest final drawing
// wins; the plain search wins ties. Judged on the final drawing, because a
// base that is cheaper before the final variants need not be after them.
// (pc117 7 -> 5 and pc110 5 -> 4 with 4, pc118 9 -> 5 with 3; each base is
// a full search: `noMachineAlts` turns them off)
const MACHINE_ALTS = [{chipWeight: 4}, {chipWeight: 3}];
let machineBase = null;
// A successful channel layout reaches both lower bounds in one drawing.
// Otherwise leave the existing search (including split packages) intact.
const GRID_MAX_SYMBOLS = 128;
const GRID_FOREST_BUDGET = 420;
function projectSchematicUncached(parts, nets, options = {}) {
  let r = projectSchematicCore(parts, nets, options);
  // Preserve the selected routing on already-clear sheets. Staggering
  // every switch bank can break direct connections on dense adders.
  if (!options.layout && !options.noBankClearance && r._layoutOpts?.bank && crowdedBank(r)) {
    const candidate = projectFromBase(parts, nets, {...options, noUnits: !r.symbols.some(s => s.unit),
      layout: {...r._layoutOpts, bankClearance: true}}, null);
    const before = scoreSchematic(r), after = scoreSchematic(candidate);
    if (!crowdedBank(candidate) && [...DEFECT_KEYS, ...WATCH_KEYS].every(k => after[k] <= before[k]) &&
        textLabels(candidate) <= textLabels(r)) r = candidate;
  }
  if (!options.layout && !options.noIndicatorBank && r._flags?.splitIndicators && r._layoutOpts) {
    const candidate = projectFromBase(parts, nets, {...options, noUnits: !r.symbols.some(s => s.unit),
      layout: {...r._layoutOpts, indicatorBank: true}}, null);
    const before = scoreSchematic(r), after = scoreSchematic(candidate);
    if (candidate._flags?.groupedIndicators && [...DEFECT_KEYS, ...WATCH_KEYS].every(k => after[k] <= before[k]) &&
        textLabels(candidate) <= textLabels(r)) r = candidate;
  }
  if (!options.layout && !options.noBodyClearance && r._layoutOpts &&
      r.symbols.length <= GRID_MAX_SYMBOLS && bodyConflict(r.symbols)) {
    const before = scoreSchematic(r);
    for (const clearance of ['band', 'low', 'high']) {
      const candidate = projectFromBase(parts, nets, {...options, noUnits: !r.symbols.some(s => s.unit),
        layout: {...r._layoutOpts, clearBodies: clearance}}, null);
      const after = scoreSchematic(candidate);
      if (!bodyConflict(candidate.symbols) && [...DEFECT_KEYS, ...WATCH_KEYS].every(k => after[k] <= before[k]) &&
          textLabels(candidate) <= textLabels(r)) {
        r = candidate;
        break;
      }
    }
  }
  // If staggering or moving the row would break other connections, give
  // each switch three pin slots (54 px). The old swaps and forced label
  // pairs solved the narrower routing problem, so let the router retry them.
  if (!options.layout && !options.noBankClearance && r._layoutOpts?.bank &&
      r.symbols.length <= GRID_MAX_SYMBOLS && crowdedBank(r)) {
    const layout = {...r._layoutOpts, wideBank: true};
    delete layout.swapPos;
    delete layout.unwire;
    const candidate = projectFromBase(parts, nets, {...options, noUnits: !r.symbols.some(s => s.unit), layout}, null);
    const before = scoreSchematic(r), after = scoreSchematic(candidate);
    if (!bodyConflict(candidate.symbols) && [...DEFECT_KEYS, ...WATCH_KEYS].every(k => after[k] <= before[k]) &&
        textLabels(candidate) <= textLabels(r)) r = candidate;
  }
  for (const id of options.layout?.extendSupplies ?? []) extendSupply(r, r.symbols.find(s => s.id === id));
  if (options.layout && !options.layout.seatSupplyPorts) return r;
  if (!options.layout && !options.noSupplyFeed) r = connectSource(r, parts, nets, options);
  const final = options.layout || options.noFlowMirror ? r : flowMirrored(r);
  return options.noSeatSupplyPorts ? final : seatSupplyPorts(final);
}

// Port-only batteries look detached. Prefer the whole positive rail, then
// a branch to one actual load. A split supply can have a second battery
// whose positive end is the common return. Keep both rail identities.
function connectSource(r, parts, nets, options) {
  if (!r._layoutOpts) return r;
  const drivers = r.symbols.filter(s => (s.kind === 'vsource' || s.kind === 'battery') &&
    s.pins.length === 2 && (!s.params?.wave || ['dc', 'spice-pwl'].includes(s.params.wave)));
  for (const {id} of drivers) {
    const source = r.symbols.find(s => s.id === id);
    if (!source || !source.pins.every(p => r.netLabels.some(l => l.port &&
        l.netId === p.netId && l.x1 === p.x && l.y1 === p.y))) continue;
    const pos = source.pins.find(p => /^(pos|plus|\+|p)$/i.test(p.name));
    if (!pos) continue;
    const terminal = r.netLabels.some(l => l.port === 'vcc' && l.netId === pos.netId)
      ? pos : source.pins.find(p => p !== pos);
    if (!terminal || terminal.netId === r._layoutOpts.feed?.id) continue;
    const next = trySourceBranch(r, parts, nets, options, source, terminal);
    // If the positive pin is enclosed, try a visible return to the load.
    r = next === r ? trySourceBranch(r, parts, nets, options, source,
      source.pins.find(p => p !== terminal)) : next;
  }
  // A large switched rail can exhaust the normal routing budget.
  // Never imply a working switch when its contacts are shorted.
  const switches = r.symbols.filter(s => FEED_SWITCHES.has(s.kind) && s.pins.length === 2 &&
    s.pins[0].netId !== s.pins[1].netId && s.pins.every(p =>
      r.netLabels.some(l => l.netId === p.netId && l.port === 'vcc' && l.x1 === p.x && l.y1 === p.y)));
  for (const {id} of [...drivers, ...switches]) {
    if (extendSupply(r, r.symbols.find(s => s.id === id))) {
      Object.defineProperty(r, '_layoutOpts', {configurable: true,
        value: {...r._layoutOpts, extendSupplies: [...(r._layoutOpts.extendSupplies ?? []), id]}});
    }
  }
  return r;
}

// When moving the supply before routing would disturb a feedback loop,
// extend a free load pin into empty space after routing. Keep both rail
// glyphs at the battery and meet its lead at right angles.
function extendSupply(r, source) {
  if (!source) return false;
  const port = p => r.netLabels.find(l => l.port && l.netId === p.netId && l.x1 === p.x && l.y1 === p.y);
  const own = source.pins.map(port);
  // A tapped rail has a glyph AND copper at its driver. Moving it
  // would leave the original wire behind.
  const lines = copperOf(r);
  const wired = p => lines.some(({a, b}) => [a, b].some(t => p.x === t.x && p.y === t.y));
  if (!own.every(Boolean) || source.pins.some(wired)) return false;
  const before = scoreSchematic(r);
  const rect = (x, y, u = x, v = y, pad = 0) => ({
    left: Math.min(x, u) - pad, right: Math.max(x, u) + pad,
    top: Math.min(y, v) - pad, bottom: Math.max(y, v) + pad,
  });
  const copper = lines.map(({a, b}) => rect(a.x, a.y, b.x, b.y, 4));
  const others = r.symbols.filter(s => s !== source);
  const bodies = others.map(symbolBodyBounds);
  const pins = others.flatMap(s => s.pins);
  for (const q of source.pins) {
    const vertical = q.side === 'top' || q.side === 'bottom';
    for (const s of others) {
      if (s.kind === 'vsource' || s.kind === 'battery') continue;
      for (const p of s.pins) {
        if (p.netId !== q.netId) continue;
        const load = port(p);
        if (!load || wired(p)) continue;
        const obstacles = [...bodies, ...copper];
        for (const t of pins) if (t !== p) obstacles.push(rect(t.x, t.y, t.x, t.y, 5));
        for (const l of r.netLabels) if (l !== load && !own.includes(l)) {
          obstacles.push(rect(l.x1, l.y1, l.x2, l.y2, 8), rect(l.x, l.y, l.x, l.y, 5 * l.text.length));
        }
        const blocked = b => obstacles.some(o => o.left <= b.right && o.right >= b.left && o.top <= b.bottom && o.bottom >= b.top);
        const start = {x: p.x, y: p.y};
        const vx = Number(p.side === 'right') - Number(p.side === 'left');
        const vy = Number(p.side === 'bottom') - Number(p.side === 'top');
        for (const d of [36, 60, 90, 120]) {
          const bend = {x: p.x + vx * d, y: p.y + vy * d};
          if (blocked(rect(p.x, p.y, bend.x, bend.y))) continue;
          for (const offset of (vertical ? vx : vy) ? [0] : [42, -42, 72, -72, 108, -108]) {
            const end = {x: bend.x + (vertical ? offset : 0), y: bend.y + (vertical ? 0 : offset)};
            const dx = end.x - q.x, dy = end.y - q.y;
            const move = t => ({...t, x: t.x + dx, y: t.y + dy});
            const box = move(source);
            const area = rect(box.x - (vertical ? 36 : 65), box.y - (vertical ? 65 : 36),
              box.x + (vertical ? 36 : 65), box.y + (vertical ? 65 : 36));
            if (area.left < 0 || area.top < 0 || blocked(area) || blocked(rect(bend.x, bend.y, end.x, end.y))) continue;
            const symbols = r.symbols.map(t => t === source ? {...box, pins: source.pins.map(move)} : t);
            const netLabels = r.netLabels.filter(l => l !== load).map(l => own.includes(l) ? {...move(l),
              x1: l.x1 + dx, y1: l.y1 + dy, x2: l.x2 + dx, y2: l.y2 + dy} : l);
            const wires = [...r.wires, {netId: p.netId, segments: offset ? [[start, bend], [{...bend}, end]] : [[start, end]]}];
            const junctions = [...r.junctions, {...end, netId: p.netId}];
            const after = scoreSchematic({...r, symbols, netLabels, wires, junctions});
            if (![...DEFECT_KEYS, ...WATCH_KEYS].every(k => after[k] <= before[k])) continue;
            Object.assign(r, {symbols, netLabels, wires, junctions,
              width: Math.max(r.width, area.right + 20), height: Math.max(r.height, area.bottom + 20)});
            return true;
          }
        }
      }
    }
  }
  return false;
}

function trySourceBranch(r, parts, nets, options, source, terminal) {
  const id = terminal.netId;
  const loads = r.symbols.filter(s => s !== source).flatMap(s =>
    s.pins.filter(p => p.netId === id).map(p => ({s, p, d: Math.abs(p.x - terminal.x) + Math.abs(p.y - terminal.y)})));
  if (!loads.length || r._layoutOpts.feed?.id === id || r._layoutOpts.branches?.some(b => b.id === id)) return r;
  // Unit pins carry package names after projection and local names while routing.
  // Joining just the two batteries of a split supply leaves the pair
  // stranded. A partial branch must reach a non-source terminal.
  const taps = loads.filter(({s}) => s.kind !== 'vsource' && s.kind !== 'battery')
    .sort((a, b) => a.d - b.d).slice(0, 5)
    .map(({s, p}) => ({tap: [s.id, s.unit ? (p.display ?? p.name) : p.name], pin: p}));
  const posted = parts.some(p => ['vcc', 'gnd'].includes(p.kind) &&
    nets.some(n => n.id === id && n.terminals.some(t => t.part === p.id)));
  const tries = [...taps];
  if (!posted && loads.length < TREE_MAX_PINS && r.netLabels.some(l => l.netId === id && l.port === 'vcc')) tries.unshift({tap: null});
  for (const target of taps.slice(0, 3)) tries.push({...target, move: true});
  const before = scoreSchematic(r);
  for (const {tap, pin, move} of tries) {
    const branch = {id, driver: source.id, tap};
    const layout = {...r._layoutOpts, branches: [...(r._layoutOpts.branches ?? []), branch]};
    if (move) {
      const stack = pin.side === 'top' || pin.side === 'bottom';
      if (!stack && terminal.side === pin.side) {
        const flips = new Set(layout.toggleFlip);
        if (!flips.delete(source.id)) flips.add(source.id);
        layout.toggleFlip = [...flips];
      }
      layout.moveNear = [...(layout.moveNear ?? []), [source.id, ...tap, 36, stack ? 'stack' : 'hang']];
    }
    const next = projectFromBase(parts, nets, {...options, noUnits: !r.symbols.some(s => s.unit), layout}, null);
    if (layout.branches.some(b => !next.wires.some(w => w.netId === b.id)) ||
        textLabels(next) > textLabels(r) || bodyConflict(next.symbols)) continue;
    const after = scoreSchematic(next);
    if ([...DEFECT_KEYS, ...WATCH_KEYS].every(k => after[k] <= before[k])) return next;
  }
  return r;
}

// Some split packages have a separate supply section with only power
// ports. Move that whole island after routing, keeping every wire fixed.
// Searching near every gate also covers a crowded first gate.
function seatSupplyPorts(r) {
  if (!r.symbols.some(s => s.unit === 'P') || r.opticalLinks?.length) return r;
  const apart = new Set(watchNets(r).unitsApart);
  if (!apart.size) return r;
  const rect = (x, y, x2 = x, y2 = y, pad = 0) => ({
    left: Math.min(x, x2) - pad, right: Math.max(x, x2) + pad,
    top: Math.min(y, y2) - pad, bottom: Math.max(y, y2) + pad,
  });
  const copper = copperOf(r).map(({a, b}) => rect(a.x, a.y, b.x, b.y));
  for (const box of r.symbols.filter(s => s.unit === 'P' && apart.has(s.part))) {
    const ports = box.pins.map(p => r.netLabels.find(l =>
      l.port && l.netId === p.netId && l.x1 === p.x && l.y1 === p.y));
    if (!ports.length || ports.some(l => !l) || r.wires.some(w => ports.some(l => l.netId === w.netId))) continue;
    const obstacles = [...copper];
    for (const s of r.symbols) if (s !== box) {
      obstacles.push(symbolBodyBounds(s));
      for (const p of s.pins) obstacles.push(rect(p.x, p.y));
    }
    for (const l of r.netLabels) if (!ports.includes(l)) {
      obstacles.push(rect(l.x1, l.y1, l.x2, l.y2, 10), rect(l.x, l.y, l.x, l.y, 6 * l.text.length));
    }
    const body = symbolBodyBounds(box);
    const halfW = Math.max(box.x - body.left, body.right - box.x,
      ...ports.map(l => Math.abs(l.x - box.x) + 6 * l.text.length)) + 12;
    const halfH = Math.max(box.y - body.top + 16, body.bottom - box.y,
      ...ports.map(l => Math.abs(l.y2 - box.y) + 12)) + 8;
    const gates = r.symbols.filter(s => s.part === box.part && s !== box);
    const spots = [];
    for (const gate of gates) {
      for (let dx = -300; dx <= 300; dx += COL_W / 2) {
        for (let dy = -360; dy <= 360; dy += 36) {
          const d = Math.abs(dx) + Math.abs(dy);
          if (d && d <= UNIT_NEAR_PX) spots.push({x: gate.x + dx, y: gate.y + dy, d});
        }
      }
    }
    spots.sort((a, b) => a.d - b.d);
    const before = scoreSchematic(r);
    for (const {x, y} of spots) {
      if (x < halfW || y < halfH || x + halfW > r.width || y + halfH > r.height) continue;
      if (obstacles.some(o => o.left <= x + halfW && o.right >= x - halfW &&
          o.top <= y + halfH && o.bottom >= y - halfH)) continue;
      const dx = x - box.x, dy = y - box.y;
      const move = p => ({...p, x: p.x + dx, y: p.y + dy});
      const symbols = r.symbols.map(s => s === box ? {...move(s), pins: s.pins.map(move)} : s);
      const netLabels = r.netLabels.map(l => ports.includes(l) ? {...move(l),
        x1: l.x1 + dx, y1: l.y1 + dy, x2: l.x2 + dx, y2: l.y2 + dy} : l);
      const after = scoreSchematic({...r, symbols, netLabels});
      if (after.unitsApart < before.unitsApart && [...DEFECT_KEYS, ...WATCH_KEYS].every(k => after[k] <= before[k])) {
        r.symbols = symbols;
        r.netLabels = netLabels;
        if (r._layoutOpts) Object.defineProperty(r, '_layoutOpts', {
          value: {...r._layoutOpts, seatSupplyPorts: true}, configurable: true,
        });
      }
      break;
    }
  }
  return r;
}

// Use the same body boxes as the SVG export. The readability scorer
// counts text and routing defects but does not detect overlapping bodies.
function bodyConflict(symbols) {
  const boxes = symbols.map(symbolBodyBounds);
  for (let i = 0; i < boxes.length; i++) {
    const a = boxes[i];
    for (let j = i + 1; j < boxes.length; j++) {
      const b = boxes[j];
      const dx = Math.min(a.right - b.left, b.right - a.left);
      const dy = Math.min(a.bottom - b.top, b.bottom - a.top);
      if (dx > 0 && dy > 0) return {a: symbols[i], b: symbols[j], dx, dy};
    }
  }
}

function crowdedBank(r) {
  return !!bodyConflict(r.symbols.filter(s => s.bankText));
}

// Open a strip before routing. If shifting the whole band adds labels
// (lab-2bit-dac), try just one of the two rows or columns instead.
// Cap the retries so a crowded row cannot bounce between neighbours.
function clearBodies(symbols, mode) {
  for (let i = 0; i < symbols.length; i++) {
    const hit = bodyConflict(symbols);
    if (!hit) break;
    const {a, b, dx, dy} = hit;
    const axis = (dx < dy && a.x !== b.x) || a.y === b.y ? 'x' : 'y';
    if (a[axis] === b[axis]) break;
    const pivot = Math.max(a[axis], b[axis]);
    const distance = Math.ceil(axis === 'x' ? dx : dy) + 2;
    const edge = mode === 'low' ? Math.min(a[axis], b[axis]) : pivot;
    const delta = mode === 'low' ? -distance : distance;
    for (const s of symbols) {
      if (mode === 'band' ? s[axis] < pivot : s[axis] !== edge) continue;
      s[axis] += delta;
      for (const pin of s.pins) pin[axis] += delta;
    }
  }
}

// Stage 12a, signal flow on the whole sheet: people draw inputs and sources
// on the left and what they drive on the right (34 of the 35 goldens with
// both: lab-meter-shunt's supply and r_feed left of its meters,
// lab-touch-paper's probe left of its LED). A drawing whose sinks stand
// left of its sources is the same drawing read backwards: it is mirrored
// as a whole (every x reflected, each part's art mirrored), which keeps
// every wire, crossing and junction, and kept unless the cost rises (text
// can land elsewhere). Stage 7b's flow rule leans a hub's pins the same way;
// this one covers sheets with no hub.
const FLOW_SOURCES = new Set([...INPUT_KINDS, 'vsource', 'battery', 'field_probe', 'signal_generator', 'function_generator']);
const FLOW_SINKS = new Set([...OUTPUT_KINDS, 'voltmeter', 'ammeter', 'analog_meter', 'oscilloscope', 'dc_motor_encoder', 'lamp']);
const FLOW_MIRROR_MIN_PX = 20;
function flowBackwards(r) {
  const mean = (set) => {
    const xs = r.symbols.filter(s => set.has(s.kind)).map(s => s.x);
    return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
  };
  const src = mean(FLOW_SOURCES), snk = mean(FLOW_SINKS);
  return src !== null && snk !== null && snk < src - FLOW_MIRROR_MIN_PX;
}
// the upright part of the convention alone (stage 12c compares candidates
// before stage 12a mirrors the winner, so the flow term would mislead)
function uprightOf(r) {
  const port = new Map();
  for (const l of r.netLabels) if (l.port) port.set(l.netId, /gnd/i.test(l.port) ? 'gnd' : 'vcc');
  let n = 0;
  // stage 12c: the rest of a rail chain (two-lead parts in series from that
  // part through two-pin nets) stands too, in the goldens in one column
  const on = new Map();
  for (const s of r.symbols) for (const p of s.pins || []) if (p.netId) {
    if (!on.has(p.netId)) on.set(p.netId, []);
    on.get(p.netId).push(s);
  }
  const vert = (s) => Math.abs(s.pins[0].y - s.pins[1].y) > Math.abs(s.pins[0].x - s.pins[1].x);
  for (const s of r.symbols) {
    if ((s.pins || []).length !== 2) continue;
    const [a, b] = s.pins;
    if (port.has(a.netId) === port.has(b.netId)) continue;
    const sp = port.has(a.netId) ? a : b, op = sp === a ? b : a;
    let cur = s, net = op.netId;
    for (let k = 0; k < 4; k++) {
      const nx = (on.get(net) ?? []).filter(o => o !== cur);
      if (nx.length !== 1 || (nx[0].pins || []).length !== 2) break;
      const o = nx[0].pins.find(p => p.netId !== net);
      if (!o || port.has(o.netId)) break;
      cur = nx[0]; net = o.netId;
      if (vert(cur) && Math.abs(cur.x - s.x) < 1) n++;
    }
    if (!vert(s)) continue;
    n += (port.get(sp.netId) === 'gnd' ? sp.y > op.y : sp.y < op.y) ? 1 : -1;
  }
  return n;
}
function flowMirrored(r) {
  if (r._noMirror || !flowBackwards(r)) return r;
  const m = mirrorProjection(r);
  // never at a defect's or a watch count's price (owner ruling)
  if (layoutCost(m) > layoutCost(r) || watchOf(m) > watchOf(r)) return r;
  if (r._flags) Object.defineProperty(m, '_flags', {value: {...r._flags, flowMirrored: true}, enumerable: false});
  return m;
}
const SIDE_MIRROR = {left: 'right', right: 'left'};
const ANCHOR_MIRROR = {start: 'end', end: 'start'};
/** The projection reflected left to right about its own extent: geometry
 *  only, the same wires, junctions and labels. */
export function mirrorProjection(r) {
  const xs = [];
  for (const s of r.symbols) { xs.push(s.x); for (const p of s.pins || []) xs.push(p.x); }
  for (const w of r.wires) for (const seg of w.segments || []) for (const q of seg) xs.push(q.x);
  for (const l of r.netLabels) xs.push(l.x, l.x1, l.x2);
  const pivot = Math.min(...xs) + Math.max(...xs);
  const X = (x) => pivot - x;
  const pt = (q) => ({...q, x: X(q.x)});
  // (about the columns in use: a sheet whose column 0 emptied, stage 12c's
  // chains seated in their pin's column, mirrors back onto itself)
  const cols = r.symbols.filter(s => s.col !== undefined).map(s => s.col);
  const colPivot = cols.length ? Math.min(...cols) + Math.max(...cols) : 0;
  const symbols = r.symbols.map(s => {
    const o = {...s, x: X(s.x), pins: (s.pins || []).map(p => ({...p, x: X(p.x), side: SIDE_MIRROR[p.side] ?? p.side}))};
    if (s.col !== undefined) o.col = colPivot - s.col;
    // an upright part (rot 90 / 270) mirrored on the page is mirrored top
    // to bottom in its own frame
    if (s.rot === 90 || s.rot === 270) { if (s.vflipped) delete o.vflipped; else o.vflipped = true; }
    else if (s.flipped) delete o.flipped; else o.flipped = true;
    if (s.labelAt) o.labelAt = {...s.labelAt, dx: -s.labelAt.dx};
    if (s.valueAt) o.valueAt = {...s.valueAt, dx: -s.valueAt.dx, anchor: ANCHOR_MIRROR[s.valueAt.anchor] ?? s.valueAt.anchor};
    return o;
  });
  const wires = r.wires.map(w => {
    const o = {...w};
    if (w.segments) o.segments = w.segments.map(seg => seg.map(pt));
    if (w.stubs) o.stubs = w.stubs.map(seg => seg.map(pt));
    if (w.trunk) o.trunk = {...w.trunk, x: X(w.trunk.x)};
    return o;
  });
  const netLabels = r.netLabels.map(l => ({...l, x: X(l.x), x1: X(l.x1), x2: X(l.x2), anchor: ANCHOR_MIRROR[l.anchor] ?? l.anchor}));
  const out = {...r, symbols, wires, junctions: r.junctions.map(pt), netLabels};
  for (const k of ['_flags', '_layoutOpts']) if (r[k] !== undefined) Object.defineProperty(out, k, {value: r[k], enumerable: false, configurable: true});
  return out;
}

function projectSchematicCore(parts, nets, options = {}) {
  const size = nSymbols(parts);
  if (!(options.noMachineGrid ?? !!options.layout) && size >= MACHINE_MIN_SYMBOLS && size <= GRID_MAX_SYMBOLS) {
    const grid = projectFromBase(parts, nets, {...options, noUnits: true, layout: {
      machineSweep: true, pairFirst: true, machineGrid: true, levelFirst: true,
      treeStrict: true, shortLegs: true, noMaze: true, noTreeRetry: true,
    }}, null);
    if (grid._flags?.machineGrid) {
      const score = scoreSchematic(grid);
      if (DEFECT_KEYS.every(k => !score[k]) && WATCH_KEYS.every(k => !score[k])) {
        // never mirrored by stage 12a: rows of indicator LEDs span the whole
        // machine, so the mean of the outputs says nothing about the flow
        // (pc117 read backwards mirrored), and the preview stays final
        Object.defineProperty(grid, '_noMirror', {value: true, enumerable: false});
        options.onFirstLayout?.(grid);
        return grid;
      }
    }
  }
  const r = projectFromBase(parts, nets, options, null);
  if (size < MACHINE_MIN_SYMBOLS) {
    if (size > CANDIDATE_MAX_SYMBOLS && !(options.noTerminalOrder ?? !!options.layout)) {
      return retryTerminalOrder(r, parts, nets, options);
    }
    return r;
  }
  if (layoutCost(r) === 0) return r;
  let best = r;
  if (!options.layout && !options.noMachineAlts) {
    for (const alt of MACHINE_ALTS) {
      const a = projectFromBase(parts, nets, options, alt);
      if (layoutCost(a) < layoutCost(best)) best = a;
      if (layoutCost(best) === 0) break;
    }
  }
  // An explicit layout stays a single drawing unless a probe asks to try
  // the pin pass on it. Run this once on the final winner, not per base.
  if (!(options.noMachinePins ?? !!options.layout)) best = machinePins(best, parts, nets, options);
  if (options.noMachineRoutes ?? !!options.layout) return best;
  return machineRoutes(best, parts, nets, options);
}

// A two-pin net left as labels may have its pin on the wrong side of
// the package. Across columns, try seating the whole bundle on one face.
// In a stack, both pins should face the same way: a power port on the
// adjacent corner can trade places with a signal without moving its rail.
const MACHINE_PIN_TRIES = 2;
function machinePins(r, parts, nets, options) {
  const o = r._layoutOpts;
  if (!o || !o.machineSweep || layoutCost(r) === 0 || r.symbols.some(s => s.unit)) return r;
  const before = scoreSchematic(r, {details: true});
  const byId = new Map(r.symbols.map(s => [s.id, s]));
  const rails = new Set(r.netLabels.filter(l => l.port).map(l => l.netId));
  const bundles = new Map(), swaps = [];
  for (const {a, b} of before.details.brokenPairs) {
    for (const [end, mate] of [[a, b], [b, a]]) {
      const s = byId.get(end.symbol), t = byId.get(mate.symbol);
      if (s === t || !s.generic || !t.generic || !s.pinLayout || s.bank) continue;
      if (s.x !== t.x) {
        const side = t.x < s.x ? 'left' : 'right';
        if (end.side !== side) bundles.set(s.id, {alignBundle: [s.id, side]});
      } else if (end.side !== mate.side) {
        const edge = s.pins.find(q => q.side === mate.side && rails.has(q.netId) &&
          q.y === s.y + Math.sign(t.y - s.y) * (s.pinsPerSide - 1) * PIN_PITCH / 2);
        if (edge) swaps.push({dy: Math.abs(end.y - edge.y), pins: [s.id, end.pin, edge.name]});
      }
    }
  }
  // Spend the remaining tries on the shortest changes of pin row.
  const tries = [...bundles.values()];
  for (const {pins} of swaps.sort((a, b) => a.dy - b.dy)) tries.push({pinSwap: [...(o.pinSwap ?? []), pins]});
  let best = r;
  for (const patch of tries.slice(0, MACHINE_PIN_TRIES)) {
    const a = projectFromBase(parts, nets, {...options, noUnits: true, layout: {...o, ...patch}}, null);
    if (layoutCost(a) >= layoutCost(best)) continue;
    const m = scoreSchematic(a);
    if (m.backtracks > before.backtracks || m.longPairs > before.longPairs || DEFECT_KEYS.some(k => m[k] > before[k])) continue;
    best = a;
  }
  return best;
}

// Plan edits on the actual rows after packing. Separate problems may
// share a package, so reserve each package at most once, giving missing
// wires priority over detours.
function machineRowPlan(r, broken) {
  const ends = new Map(), used = new Set(), finalPinSwaps = [];
  for (const s of r.symbols) for (const p of s.pins) if (p.netId) {
    if (!ends.has(p.netId)) ends.set(p.netId, []);
    ends.get(p.netId).push({s, p});
  }
  const rails = new Set(r.netLabels.filter(l => l.port).map(l => l.netId));
  const port = p => rails.has(p.netId);
  const peer = p => {
    const pair = ends.get(p.netId);
    if (pair?.length === 2 && !port(p)) return pair[0].p === p ? pair[1] : pair[0];
  };

  // Nest a U between two stacked packages. Use the same face on both,
  // looking first on the side with more spare supply ports.
  const stack = (pair) => {
    const [a, b] = pair;
    if (a.p.side === b.p.side) return;
    const room = side => pair.reduce((n, {s}) => n + s.pins.filter(p => p.side === side && port(p)).length, 0);
    for (const side of ['left', 'right'].sort((x, y) => room(y) - room(x))) {
      const trades = [];
      for (const {s, p} of pair) {
        const toward = Math.sign((s === a.s ? b.s : a.s).y - s.y);
        const edge = s.pins.find(q => q.side === side && port(q) &&
          q.y === s.y + toward * (s.pinsPerSide - 1) * PIN_PITCH / 2);
        if (edge) trades.push([s.id, p.name, edge.name]);
        else if (p.side !== side) { trades.length = 0; break; }
      }
      if (!trades.length) continue;
      finalPinSwaps.push(...trades);
      used.add(a.s); used.add(b.s);
      break;
    }
  };

  const patch = {finalPinSwaps};
  for (const net of [...broken, ...watchNets(r).backtracks]) {
    const pair = ends.get(net);
    if (pair?.length !== 2 || pair.some(({s}) => !s.generic || s.bank || !s.pinLayout || used.has(s))) continue;
    const [a, b] = pair;
    if (a.s === b.s) continue;
    if (a.s.x === b.s.x) { stack(pair); continue; }
    for (const [{s, p}, {s: t, p: q}] of [[a, b], [b, a]]) {
      const side = t.x < s.x ? 'left' : 'right';
      if (p.side !== side) {
        // If the top-aligned bundle would collide, try the last row.
        if (patch.alignLastBundle) continue;
        const facing = s.pins.filter(x => {
          const other = peer(x);
          return other && (side === 'left' ? other.s.x < s.x : other.s.x > s.x);
        });
        if (facing.length <= s.pinsPerSide) continue;
        patch.alignLastBundle = [s.id, side];
      } else {
        // Slide parallel lines one row toward their peers. Only the
        // neighbouring supply port changes its order relative to the bus.
        const dir = Math.sign(q.y - p.y);
        if (!dir || q.side === p.side) continue;
        const row = s.pins.filter(x => x.side === side).sort((x, y) => dir * (x.y - y.y));
        const start = row.indexOf(p);
        let i = start;
        while (i < row.length) {
          const other = peer(row[i]);
          if (other?.s !== t || dir * (other.p.y - row[i].y) < PIN_PITCH) break;
          i++;
        }
        if (i - start < 2 || i === row.length || !port(row[i])) continue;
        for (let k = i - 1; k >= start; k--) finalPinSwaps.push([s.id, row[i].name, row[k].name]);
      }
      used.add(s);
      break;
    }
  }
  if (!finalPinSwaps.length && !patch.alignLastBundle) return null;
  if (r._flags?.forestStarved) patch.shortLegs = true;
  return patch;
}

// A breadboard net's ID can change when chips move to different holes
// even if every connected terminal stays the same. Equal-cost tracks
// go to the first net routed. Give a mid-size, unsplit package layout
// with an open pair one more pass ordered by its actual terminals.
function retryTerminalOrder(r, parts, nets, options) {
  const o = r._layoutOpts;
  if (!o?.machineSweep || o.terminalOrder || r.symbols.some(s => s.unit) || !layoutCost(r)) return r;
  const before = scoreSchematic(r);
  if (!before.brokenPairs) return r;
  const a = projectFromBase(parts, nets, {...options, noUnits: true, layout: {...o, terminalOrder: true}}, null);
  const after = scoreSchematic(a);
  if (after.brokenPairs >= before.brokenPairs || DEFECT_KEYS.some(k => after[k] > before[k]) ||
      WATCH_KEYS.some(k => after[k] > before[k])) return r;
  // Rerouting the whole channel can trade which shared lines use
  // labels. Require fewer labelled signals and fewer pieces in total.
  const signals = p => p.netLabels.filter(l => !l.port).map(l => l.netId);
  const old = signals(r), next = signals(a);
  return next.length < old.length && new Set(next).size < new Set(old).size ? a : r;
}

// One extra routing attempt on the final machine winner. Keep a watch
// improvement on a tie, but never split a previously wired net into
// more labelled pieces to buy another wire.
function machineRoutes(r, parts, nets, options) {
  const o = r._layoutOpts;
  if (!o?.machineSweep || layoutCost(r) === 0 || r.symbols.some(s => s.unit)) return r;
  const before = scoreSchematic(r, {details: true});
  const patch = machineRowPlan(r, before.details.brokenPairs.map(b => b.net));
  if (!patch) return r;
  const a = projectFromBase(parts, nets, {...options, noUnits: true, layout: {...o, ...patch}}, null);
  const m = scoreSchematic(a);
  if (m.backtracks > before.backtracks || m.longPairs > before.longPairs || m.unitsApart > before.unitsApart ||
      DEFECT_KEYS.some(k => m[k] > before[k])) return r;
  if (m.backtracks === before.backtracks && !DEFECT_KEYS.some(k => m[k] < before[k])) return r;
  const labels = new Map();
  for (const l of r.netLabels) labels.set(l.netId, (labels.get(l.netId) || 0) + 1);
  for (const l of a.netLabels) {
    if (!labels.get(l.netId)) return r;
    labels.set(l.netId, labels.get(l.netId) - 1);
  }
  return a;
}

function projectFromBase(parts, nets, options, base) {
  const baseWas = machineBase;
  machineBase = base;
  try { return projectSchematicOnce(parts, nets, options); } finally { machineBase = baseWas; }
}
function projectSchematicOnce(parts, nets, options = {}) {
  // options.noMaze: the stage 11b maze fallback off (tests compare both)
  const mazeWas = mazeEnabled;
  mazeEnabled = !options.noMaze;
  // options.approxCost: candidates judged by the pre-11m restatement
  const costWas = exactCost;
  exactCost = !options.approxCost;
  // options.noIdioms: no stage 11r idiom templates (tests compare both)
  const idiomsWas = idiomTemplates;
  idiomTemplates = !options.noIdioms;
  // options.noRailChains: no stage 12c rail-chain candidate
  const chainsWas = railChainsOn;
  railChainsOn = !options.noRailChains;
  // options.noPipeline: no stage 12d pipeline candidate
  const pipeWas = pipelineOn;
  pipelineOn = !options.noPipeline;
  // options.noStageChains: no stage 12e stage-chain candidate
  const stageWas = stageChainsOn;
  stageChainsOn = !options.noStageChains;
  // options.noBigVariants: no final-drawing variants on big sheets (11x-machines-2)
  const bigVarWas = bigVariants;
  bigVariants = !options.noBigVariants;
  // options.layout: lay out exactly these candidate options, no choosing
  // (experiments and tests that need one candidate's drawing)
  // options.noUnits: multi-unit chips stay one box (stage 11t off)
  const desWas = designatorOverride;
  const run = (ps, ns) => options.layout ? layoutWithWidening(ps, ns, options.layout) : projectChosen(ps, ns, options);
  try {
    const split = options.noUnits ? null : splitUnits(parts, nets);
    if (!split) return smallRouteRescue(run(parts, nets), parts, nets, options);
    // designators of the CHIPS, so a chip is U1 and its units U1A, U1B
    const chips = designatorsFor(parts.filter(p => p.kind !== 'breadboard' && p.kind !== 'meter' && p.kind !== 'light_path'));
    const des = new Map(chips);
    for (const [id, u] of split.units) des.set(id, unitLabel(chips.get(u.part) ?? u.part, u.letter));
    if (options.layout) {
      designatorOverride = des;
      const units = restoreUnits(run(split.parts, split.nets), split.units);
      return smallRouteRescue(units, split.parts, split.nets, options, split.units);
    }
    // a candidate, like the idiom templates, on a budget: the chip boxes get
    // the full candidate search; the units are drawn with the options the
    // boxes won with (and with the idiom templates on top), and win ties.
    // A full search of their own cost 30x the layouts (lab-opamp-gain 2 ->
    // 64) and ran CI past its six hours. Machines keep their boxes (their
    // glue gates scatter: pc118 15 -> 28 forced).
    const boxes = run(parts, nets);
    if (nSymbols(parts) > UNITS_MAX_SYMBOLS || (nSymbols(parts) > UNITS_PLAIN_SYMBOLS && options.noMachineUnits)) return boxes;
    // a small sheet (cheap layouts) gives the units a full search of their
    // own: the textbook op-amp drawing is often another candidate's
    // (lab-log-amp, 76-multimeter); the budget below is for the big ones
    if (nSymbols(parts) <= CANDIDATE_MAX_SYMBOLS) {
      designatorOverride = des;
      const units = restoreUnits(run(split.parts, split.nets), split.units);
      return layoutCost(units) <= layoutCost(boxes)
        ? smallRouteRescue(units, split.parts, split.nets, options, split.units)
        : smallRouteRescue(boxes, parts, nets, options);
    }
    designatorOverride = des;
    // (a machine's boxes may have won with final variants that name a box's
    // parts: the units start from the boxes' options before them)
    const o = boxes._preFinal ?? boxes._layoutOpts ?? {};
    let best = boxes;
    // op-amp stages are recognised on the units only: their templates get
    // the boxes' options and two plain bases (as projectChosen's 11r tries)
    // Stage 11x: a machine (past UNITS_PLAIN_SYMBOLS) gets one units layout,
    // the boxes' own options, no templates (pc110 10 -> 6)
    const tpl = idiomTemplates && nSymbols(parts) <= UNITS_PLAIN_SYMBOLS ? [{...o, upright: true, idioms: true}, {upright: true, idioms: true},
      {pendant: true, multiPendant: true, noFlow: true, upright: true, idioms: true}] : [];
    const seen = new Set();
    for (const lo of [o, ...(boxes._prePipe ? [boxes._prePipe] : []), ...tpl].filter(x => { const k = JSON.stringify(x, Object.keys(x).sort()); return !seen.has(k) && seen.add(k); })) {
      let u = layoutWithWidening(split.parts, split.nets, lo);
      // a big sheet's units layout on the boxes' options gets the final
      // variants as well, unless it is far behind the boxes (pc117: 22 vs 7)
      if (lo === o && isBig(parts) && layoutCost(u) <= layoutCost(best) + UNITS_VARIANT_MARGIN) u = finalVariants(u, split.parts, split.nets);
      u = restoreUnits(u, split.units);
      if (layoutCost(u) <= layoutCost(best) && (best === boxes || layoutCost(u) < layoutCost(best))) best = u;
      if (best !== boxes && layoutCost(best) === 0) break;
    }
    // Stage 11x-small-2: the units drawing of a mid sheet gets the final
    // tries a small sheet's gets inside projectChosen (pc99: a glue gate
    // beside the pin it drives)
    if (best !== boxes && (!isBig(parts) || nSymbols(parts) < MACHINE_MIN_SYMBOLS) && layoutCost(best) > 0) {
      const f = restoreUnits(smallVariants(nearMoved(unwired(crossFlipped(best, split.parts, split.nets), split.parts, split.nets, true), split.parts, split.nets), split.parts, split.nets), split.units);
      if (layoutCost(f) < layoutCost(best)) best = f;
    }
    // stage 11z-watch: the watch tries on a mid sheet's units drawing too
    // (a small sheet's ran inside projectChosen)
    if (best !== boxes) { const w = watchVariants(best, split.parts, split.nets); if (w !== best) best = restoreUnits(w, split.units); }
    return best;
  } finally { mazeEnabled = mazeWas; exactCost = costWas; idiomTemplates = idiomsWas; railChainsOn = chainsWas; pipelineOn = pipeWas; stageChainsOn = stageWas; designatorOverride = desWas; bigVariants = bigVarWas; }
}
let railChainsOn = true;
let designatorOverride = null;
// pc109 (61) gains from units. Stage 11x: past UNITS_PLAIN_SYMBOLS a sheet
// gets ONE units layout with the boxes' options (pc110 10 -> 6; pc117 and
// pc118 draw 22 with units and keep their boxes); pc118 (117) is past the cap.
const UNITS_MAX_SYMBOLS = 100;
const UNITS_PLAIN_SYMBOLS = 70;
const UNITS_VARIANT_MARGIN = 3;
// past FOREST_DIRECT_SYMBOLS every layout has its forests (pc109: 15 s each)
const isBig = (parts) => nSymbols(parts) > FOREST_DIRECT_SYMBOLS;
const nSymbols = (parts) => parts.filter(p => !['breadboard', 'meter', ...PORT_KINDS].includes(p.kind)).length;
let mazeEnabled = true;

function projectChosen(parts, nets, options) {
  // Many placement variants put a bank of large connectors in exactly
  // the same place. Keep their order, scores and individual flags, but
  // only run the expensive router once for equal inputs. A units search
  // gets its own table, as does each new projection.
  const reuse = !options.noRouteReuse && nSymbols(parts) <= CANDIDATE_MAX_SYMBOLS;
  const routes = reuse ? {table: new Map(), remaining: ROUTE_KEY_CHARS} : null;
  const draw = opts => layoutWithWidening(parts, nets, opts, routes);
  // Only the first full-package search may publish a preview. Machine
  // alternatives and split units run later and can still win the search.
  const onBase = !machineBase && !designatorOverride ? options.onFirstLayout : null;
  let {layout, opts, runnersUp = []} = bestFlatLayout(parts, draw, onBase);
  // Stage 11k: nets inside one package grouped on one side (selfGroup),
  // tried on the chosen layout like the upright variant below, and kept only
  // if the sheet's cost falls: it wins in combination with whichever
  // candidate won (eater6502-vdp-hello 2 -> 0), and lost as a default
  // (ttl-clock-module 0 -> 1).
  // Stage 11l's stepped-out pendants (`stagger`) the same way: as a default
  // they helped nine small sheets inside whichever candidate won
  // (school-intercom 1 -> 0) and cost four others (lab-metal-detector).
  if (CANDIDATE_LAYOUTS) {
    const f = layout._flags ?? {};
    for (const [v, can] of [[{selfGroup: true}, f.selfHub], [{stagger: true}, f.staggerable], [{noSelfPair: true}, f.selfPaired], [{shuntSwap: true}, f.shuntSwappable], [{deferSort: true}, f.deferSortable], [{stackSide: true}, f.stackable], [{levelFirst: true}, f.levelCrossed && isBig(parts)]]) {
      if (layoutCost(layout) === 0) break;
      if (!can) continue;
      // (stage 11u tried the chosen layout only on big sheets: pc110 6 -> 10,
      // for a few layouts; a machine draws only 6-13 in all)
      // (stage 11x's levelFirst on a big sheet: the chosen layout only)
      for (const base of v.levelFirst ? [opts] : [opts, ...runnersUp]) {
        if (Object.keys(v).every(k => base[k])) continue;
        const o = {...base, ...v}, g = draw(o);
        if (layoutCost(g) < layoutCost(layout)) { layout = g; opts = o; }
        if (layoutCost(layout) === 0) break;
      }
    }
  }
  // Stage 6b: upright two-lead parts, tried LAST on the chosen layout and
  // kept unless the sheet's own cost rises. Folded into every candidate it
  // could not win where a flat variant (noSource, ...) was the clean one.
  // Not on the four 60+ symbol machines: one more full layout there costs
  // seconds (pc118 6 -> 10 s) for a part or two.
  layout = unwired(layout, parts, nets);
  // Stage 11x-machines-2: a big sheet tries the final-drawing variants too
  // (lane orders, a part mirrored, two like parts swapped), each kept only
  // if the cost falls (pc117 9 -> 7, pc110 6 -> 5)
  if (!UPRIGHT_PARTS || layout.symbols.length > UPRIGHT_MAX_SYMBOLS) return finalVariants(layout, parts, nets);
  let up = draw({...opts, upright: true});
  // stage 11q: standing pull-ups may interleave only once they stand
  if (layoutCost(up) > 0 && !opts.shuntSwap && (up._flags?.shuntSwappable || layout._flags?.shuntSwappable)) {
    const sw = draw({...opts, upright: true, shuntSwap: true});
    if (layoutCost(sw) < layoutCost(up)) { up = sw; Object.defineProperty(up, '_opts', {value: {...opts, upright: true, shuntSwap: true}, enumerable: false}); }
  }
  let upOpts = {...opts, upright: true};
  if (up !== layout && up._opts) upOpts = up._opts;
  const chosen = layoutCost(up) <= layoutCost(layout) ? up : layout;
  // Stage 11r: idiom templates last; a template wins a tie
  // on the chosen candidate, then the plain upright one and the runners-up:
  // the winner's options can leave no room for a template that ties or wins
  // from another base (lab-counter-timer 4 -> 1, pc82-mini-roulette 3 -> 0)
  let best = chosen;
  const bases = isBig(parts) ? [upOpts] : [upOpts, {upright: true}, ...runnersUp.slice(0, IDIOM_TRIES).map(o => ({...o, upright: true}))];
  if (idiomTemplates && (chosen._flags?.idioms || up._flags?.idioms)) {
    let bestT = null;
    const seen = new Set();
    for (const base of bases) {
      const key = JSON.stringify(base, Object.keys(base).sort());
      if (seen.has(key)) continue;
      seen.add(key);
      const t = draw({...base, idioms: true});
      if (layoutCost(t) < layoutCost(best) || (!bestT && layoutCost(t) <= layoutCost(best))) { best = t; bestT = t; }
      if (bestT && layoutCost(best) === 0) break;
    }
  }
  // Stage 11x-idioms: op-amp idioms seated as clusters in the grid
  // (`idiomCluster`), on the same bases. It wins a tie on the cost only
  // where the watch count does not rise (owner ruling 2026-12-25: a
  // template wins ties, and never at a defect's or a watch count's price).
  if (idiomTemplates && (chosen._flags?.opampIdiom || up._flags?.opampIdiom)) {
    const seen = new Set();
    for (const base of bases) {
      const key = JSON.stringify(base, Object.keys(base).sort());
      if (seen.has(key)) continue;
      seen.add(key);
      const t = draw({...base, idioms: true, idiomCluster: true});
      if (layoutCost(t) < layoutCost(best) || (layoutCost(t) === layoutCost(best) && watchOf(t) <= watchOf(best))) {
        best = t;
        if (layoutCost(best) === 0) break;
      }
    }
  }
  // Stage 12c: rail chains stood as columns over the pin they feed
  // (`railChains`), on the chosen drawing's options. Kept where the cost
  // falls, or ties with no watch count rising and the column reading more
  // conventionally (owner ruling: never a defect or a watch count's price).
  let finished = null; // (the finished drawing, where stage 12c judged one)
  if (railChainsOn && best._flags?.railChains) {
    const seen = new Set();
    // (the chosen options first, then the plain upright base and the first
    // runner-up: a column needs room the winner's options can leave none of,
    // lab-schmitt-clap 52 -> 75 % O3)
    const bases = [best._layoutOpts ?? (best === layout ? opts : upOpts), upOpts, {upright: true},
      ...runnersUp.slice(0, 1).map(o => ({...o, upright: true}))].filter(b => !b.railChains);
    const ids = best._flags.railChainIds ?? [];
    const tries = [...bases.map(b => ({...b, railChains: true})), ...(ids.length > 1 ? ids.slice(0, RAIL_SINGLE_TRIES).map(id => ({...bases[0], railChains: [id]})) : [])];
    const was = best;
    for (const o of tries) {
      const key = JSON.stringify(o, Object.keys(o).sort());
      if (seen.has(key)) continue;
      seen.add(key);
      // (the single groups only where no all-chains drawing won)
      if (Array.isArray(o.railChains) && best !== was) break;
      const t = draw(o);
      const ct = layoutCost(t), cb = layoutCost(best);
      if (watchOf(t) > watchOf(best) || unitsApart(t) > unitsApart(best) || textLabels(t) > textLabels(best)) continue;
      if (ct < cb || (ct === cb && uprightOf(t) > uprightOf(best))) best = t;
    }
    // judged again finished: the final tries can lower the old winner's
    // watch counts and not the column's (pc111-diode-keypad: toggleFlip and
    // moveNear took its backtrack off, the column kept one)
    if (best !== was) {
      const fw = finalTries(was, parts, nets), fb = finalTries(best, parts, nets);
      const cw = layoutCost(fw), cb = layoutCost(fb);
      const worse = cb > cw || watchOf(fb) > watchOf(fw) || unitsApart(fb) > unitsApart(fw) || textLabels(fb) > textLabels(fw);
      finished = worse || (cb === cw && uprightOf(fb) <= uprightOf(fw)) ? fw : fb;
    }
  }
  // Stage 12d: a pipeline sheet (flag `pipeline`, see pipelineLayers) is
  // drawn in stage columns too, each try with its own final tries. Kept
  // where the final cost falls, or ties with no watch count, unitsApart or
  // count of text-labelled nets rising and fewer wires running against the
  // flow (flowReversals). Restricted to the flagged sheets.
  // (the pipeline tries are judged finished against the finished winner)
  const fin = finished ?? finalTries(best, parts, nets);
  let won = fin;
  if (pipelineOn && (best._flags?.pipeline || layout._flags?.pipeline) && !(layoutCost(fin) === 0 && flowReversals(fin) === 0)) {
  const bank = best._flags?.bank || layout._flags?.bank;
  const pipeBase = {pipeline: true, pendant: true, multiPendant: true, ...(bank ? {bank: true} : {})};
  const pipeTries = [pipeBase, {...pipeBase, above: true}];
  for (const o of pipeTries) {
    const t = draw(o);
    // (pendants stepped out along their row where one found its spot taken)
    if (o === pipeBase && t._flags?.staggerable) pipeTries.push({...pipeBase, stagger: true});
    if (layoutCost(t) > layoutCost(won)) continue;
    const f = finalTries(t, parts, nets);
    const cf = layoutCost(f), cw = layoutCost(won);
    if (watchOf(f) > watchOf(won) || unitsApart(f) > unitsApart(won) || textLabels(f) > textLabels(won)) continue;
    if (cf < cw || (cf === cw && flowReversals(f) < flowReversals(won))) won = f;
  }
  // (a mid sheet draws its units with the boxes' options: the options the
  // boxes had before the pipeline won stay a base for them, pc99)
  if (won !== fin) Object.defineProperty(won, '_prePipe', {value: fin._preFinal ?? fin._layoutOpts, enumerable: false, configurable: true});
  }
  // Stage 12e: a chain of transistor stages (flag `stageChain`, see
  // stageColumns) drawn left to right in chain order, judged finished the
  // same way; a tie wins with fewer stage pairs drawn out of chain order.
  const chainIds = best._flags?.stageChainIds ?? layout._flags?.stageChainIds;
  if (stageChainsOn && chainIds && stageReversals(won, chainIds) > 0) {
    const was = won;
    for (const o of [{stageChain: true, pendant: true, multiPendant: true}, {stageChain: true, upright: true, railChains: true}, {stageChain: true}]) {
      const t = draw(o);
      if (layoutCost(t) > layoutCost(won)) continue;
      const f = finalTries(t, parts, nets);
      const cf = layoutCost(f), cw = layoutCost(won);
      if (watchOf(f) > watchOf(won) || unitsApart(f) > unitsApart(won) || textLabels(f) > textLabels(won)) continue;
      // (a tie never stands fewer rail parts upright: lab-touch-darlington's
      // LED columns, stage 12c)
      if (cf < cw || (cf === cw && stageReversals(f, chainIds) < stageReversals(won, chainIds) && uprightOf(f) >= uprightOf(won))) won = f;
    }
    if (won !== was) Object.defineProperty(won, '_prePipe', {value: was._prePipe ?? was._preFinal ?? was._layoutOpts, enumerable: false, configurable: true});
  }
  return options.noSupplyFeed ? won : supplyFeed(won, parts, nets);
}

// A switch between two positive rails has no signal pin. Repeating port
// glyphs on both sides leaves it detached, even on a seven-symbol sheet.
// Try copper on the load side only, keeping the incoming supply distinct.
// A source feeding both a switch and its load has the same problem.
const FEED_SWITCHES = new Set(['button', 'switch', 'slide_switch']);
function supplyFeed(r, parts, nets) {
  if (!r._layoutOpts || r.symbols.length > CANDIDATE_MAX_SYMBOLS) return r;
  const switches = r.symbols.filter(s => FEED_SWITCHES.has(s.kind) && s.pins.length === 2);
  if (!switches.length) return r;
  const positive = new Set(r.netLabels.filter(l => l.port === 'vcc').map(l => l.netId));
  const sources = new Set(parts.filter(p => p.kind === 'vcc').map(p => p.id));
  const posted = new Set(nets.filter(n => n.terminals.some(t => sources.has(t.part))).map(n => n.id));
  const source = r.symbols.find(s => ['vsource', 'battery'].includes(s.kind) &&
    s.pins.every(p => r.netLabels.some(l => l.port && l.netId === p.netId)) &&
    s.pins.some(p => positive.has(p.netId) && switches.some(sw => sw.pins.some(q => q.netId === p.netId))));
  const sw = switches.find(s => s.pins.every(p => positive.has(p.netId)) &&
    s.pins.some(p => posted.has(p.netId)) && s.pins.some(p => !posted.has(p.netId)));
  const driver = sw ?? source;
  const output = driver?.pins.find(p => positive.has(p.netId) && !posted.has(p.netId));
  if (!output) return r;
  const id = output.netId;
  const loads = r.symbols.filter(s => s !== driver).flatMap(s =>
    s.pins.filter(p => p.netId === id).map(p => ({s, p, d: Math.abs(p.x - output.x) + Math.abs(p.y - output.y)})));
  if (!loads.length) return r;
  // Only a switch's output gets a switched name. Never rename another
  // source or expose an unused throw, and leave shared power buses alone.
  if (sw && loads.some(({s}) => ['vsource', 'battery'].includes(s.kind))) return r;
  if (!sw && loads.length !== 2) return r;
  const opts = {...r._layoutOpts, feed: {id, driver: driver.id, switched: !!sw}};
  const nearest = loads.sort((a, b) => a.d - b.d)[0];
  if (sw && !sw.rot && (nearest.p.x - output.x) * (output.x - sw.x) < 0) {
    const flips = new Set(opts.toggleFlip);
    if (!flips.delete(sw.id)) flips.add(sw.id);
    opts.toggleFlip = [...flips];
  }
  if (loads.length >= TREE_MAX_PINS) {
    if (!sw || nearest.d > PAIR_REACH) return r;
    opts.feed.tap = [nearest.s.id, nearest.p.name];
    opts.moveNear = [...(opts.moveNear ?? []), [sw.id, nearest.s.id, nearest.p.name, 54]];
  }
  const attempt = layoutWithWidening(parts, nets, opts);
  if (!attempt.wires.some(w => w.netId === id) || textLabels(attempt) > textLabels(r)) return r;
  const labels = new Map();
  for (const l of attempt.netLabels) {
    if (labels.has(l.text) && labels.get(l.text) !== l.netId) return r;
    labels.set(l.text, l.netId);
  }
  const before = scoreSchematic(r), after = scoreSchematic(attempt);
  return [...DEFECT_KEYS, ...WATCH_KEYS].some(k => after[k] > before[k]) ? r : attempt;
}
let stageChainsOn = true;
// Stage 12e: consecutive stages of the chain drawn right to left (12 px slack)
function stageReversals(r, ids) {
  const x = new Map(r.symbols.map(s => [s.id, s.x]));
  let n = 0;
  for (let i = 0; i + 1 < ids.length; i++) if (x.has(ids[i]) && x.has(ids[i + 1]) && x.get(ids[i + 1]) < x.get(ids[i]) - 12) n++;
  return n;
}
let pipelineOn = true;
// Stage 12d: signal pairs drawn against the flow. Distance from the flow
// sources over signal nets on the drawing; a pair on one net whose farther
// part stands left of the nearer one (beyond 12 px) is reversed.
function flowReversals(r) {
  const port = new Set(r.netLabels.filter(l => l.port).map(l => l.netId));
  const on = new Map();
  for (const s of r.symbols) for (const p of s.pins || []) if (p.netId && !port.has(p.netId)) {
    if (!on.has(p.netId)) on.set(p.netId, new Set());
    on.get(p.netId).add(s);
  }
  const d = new Map();
  const q = r.symbols.filter(s => FLOW_SOURCES.has(s.kind));
  for (const s of q) d.set(s, 0);
  while (q.length) {
    const s = q.shift();
    for (const p of s.pins || []) for (const o of on.get(p.netId) ?? []) if (!d.has(o)) { d.set(o, d.get(s) + 1); q.push(o); }
  }
  let n = 0;
  for (const ss of on.values()) {
    const xs = [...ss].filter(s => d.has(s));
    for (const a of xs) for (const b of xs) if (d.get(a) < d.get(b) && b.x < a.x - 12) n++;
  }
  return n;
}
// signal nets drawn with text labels instead of copper (O3 `copper`)
const textLabels = (r) => r.netLabels.filter(l => !l.port).length;
function finalTries(r, parts, nets) {
  r = crossFlipped(laneVariants(facedChains(alignedParallel(r, parts, nets), parts, nets), parts, nets), parts, nets);
  r = unwired(r, parts, nets, true);
  r = nearMoved(r, parts, nets);
  return watchVariants(smallVariants(r, parts, nets), parts, nets);
}
// Stage 11z-watch: the watch counts (backtracks, longPairs; schematic-score
// WATCH_KEYS) are no defects and never in the cost. Tries that lower them
// run last, on the final drawing, and a try is kept only if the defect cost
// does not rise AND the watch count falls (a tie-break, not a cost).
const watchOf = (r) => { const m = scoreSchematic(r); return (m.backtracks ?? 0) + (m.longPairs ?? 0); };
function watchVariants(r, parts, nets) {
  if (!r._layoutOpts || r.symbols.length > CROSS_FLIP_MAX_SYMBOLS) return r;
  return nearWatched(nearUnits(facedTurns(r, parts, nets), parts, nets), parts, nets);
}
// `unitsNear`: a split chip's supply box beside its first unit (see the pass
// before "Close empty bands"), kept if the cost does not rise and fewer
// boxes stand apart
// (all boxes, then where that costs a defect each alone, up to
// UNITS_NEAR_TRIES, and the ones that cost nothing together: lab-2bit-adc's
// four boxes moved at once put one across two wires)
const UNITS_NEAR_TRIES = 4;
function nearUnits(r, parts, nets) {
  if (!r._flags?.unitsNear || r._layoutOpts.unitsNear) return r;
  const cost = layoutCost(r);
  const keeps = (a, than) => layoutCost(a) <= cost && unitsApart(a) < unitsApart(than);
  // in the unit's column first (lab-2bit-adc: all four boxes, where the
  // nearest spot anywhere put one across two wires)
  for (const v of [{unitsNear: true, unitsNearCol: true}, {unitsNear: true}]) {
    const a = layoutWithWidening(parts, nets, {...r._layoutOpts, ...v});
    if (keeps(a, r)) return a;
  }
  const ids = (r._flags.unitsNearIds ?? []).slice(0, UNITS_NEAR_TRIES);
  if (ids.length < 2) return r;
  const ok = [];
  let best = r;
  for (const id of ids) {
    const b = layoutWithWidening(parts, nets, {...r._layoutOpts, unitsNear: [id]});
    if (keeps(b, r)) { ok.push(id); if (ok.length === 1) best = b; }
  }
  if (ok.length > 1) {
    const b = layoutWithWidening(parts, nets, {...r._layoutOpts, unitsNear: ok});
    if (keeps(b, best)) best = b;
  }
  return best;
}
// schematic-score's unitsApart on a drawing before restoreUnits (the units
// are known by their ids there: <chip>:<letter>, the supply box <chip>:P)
function unitsApart(r) {
  const chip = (s) => { const i = s.id.lastIndexOf(':'); return i > 0 && /^[A-Z]$/.test(s.id.slice(i + 1)) ? s.id.slice(0, i) : null; };
  let n = 0;
  for (const pw of r.symbols) {
    if (!pw.id.endsWith(':P') || !chip(pw)) continue;
    const us = r.symbols.filter(s => s !== pw && chip(s) === chip(pw));
    if (us.length && Math.min(...us.map(s => Math.abs(s.x - pw.x) + Math.abs(s.y - pw.y))) > UNIT_NEAR_PX) n++;
  }
  return n;
}
// `moveNear` for a watched net: a small part (a flat two-lead part, a gate
// unit) at one end of a backtracking or long two-pin wire is moved beside
// its partner's pin, facing it (the LED's series resistor a column away,
// lab-battery-threshold). Two rounds, a few tries each.
const WATCH_NEAR_TRIES = 8;
const STACK_DIST = 30;
const UNIT_NEAR_PX = 400;
function nearWatched(r, parts, nets) {
  for (let round = 0; round < NEAR_ROUNDS; round++) {
    const o = r._layoutOpts;
    const w = watchNets(r);
    const watched = [...new Set([...w.backtracks, ...w.longPairs])];
    if (!watched.length) break;
    const netPins = new Map();
    for (const s of r.symbols) for (const q of s.pins || []) if (q.netId) {
      if (!netPins.has(q.netId)) netPins.set(q.netId, []);
      netPins.get(q.netId).push({s, q});
    }
    const small = (s) => !PORT_KINDS.has(s.kind) && !s.pendant && (s.pins.length === 2 ? !s.generic && !s.rot : /^gate_/.test(s.kind) && s.pins.length <= 3);
    const sideways = (q) => q.side === 'left' || q.side === 'right';
    const done = new Set(o.moveNear?.map(([id]) => id) ?? []);
    const tries = [];
    const pinName = (s, q) => s.unit ? (q.display ?? q.name) : q.name;
    // (not through a supply: two parts on one rail port are no chain)
    const ports = new Set(r.netLabels.filter(l => l.port).map(l => l.netId));
    const follow = (s, via, depth, seen, out) => {
      if (depth <= 0) return;
      for (const p of s.pins) {
        if (!p.netId || p.netId === via || ports.has(p.netId)) continue;
        const ps = netPins.get(p.netId);
        const f = ps?.length === 2 ? ps.find(x => x.s !== s)?.s : null;
        if (!f || seen.has(f.id) || PORT_KINDS.has(f.kind) || f.generic || f.pins.length > 3 || (f.pins.length === 3 && !/^gate_/.test(f.kind))) continue;
        const fp = f.pins.find(x => x.netId === p.netId);
        seen.add(f.id);
        out.push([f.id, s.id, pinName(s, p), ...(fp.side === 'top' || fp.side === 'bottom' ? [NEAR_DIST / 2, 'hang'] : [NEAR_DIST + 30])]);
        follow(f, p.netId, depth - 1, seen, out);
      }
    };
    for (const net of watched) {
      const ps = netPins.get(net);
      if (ps?.length !== 2) continue;
      for (const [u, v] of [[ps[0], ps[1]], [ps[1], ps[0]]]) {
        if (done.has(u.s.id)) continue;
        // an upright two-lead part in line with a pin facing up or down
        if (!sideways(v.q) && !u.s.generic && u.s.pins.length === 2 && (u.s.rot === 90 || u.s.rot === 270) && !PORT_KINDS.has(u.s.kind)) {
          const name = v.s.unit ? (v.q.display ?? v.q.name) : v.q.name;
          tries.push({id: u.s.id, near: [u.s.id, v.s.id, name, STACK_DIST, 'stack']});
          continue;
        }
        if (!small(u.s) || !sideways(u.q) || !sideways(v.q)) continue;
        const name = v.s.unit ? (v.q.display ?? v.q.name) : v.q.name;
        tries.push({id: u.s.id, flip: u.q.side === v.q.side, near: [u.s.id, v.s.id, name, NEAR_DIST]});
        // with the small parts hanging off its other pins (the LED's series
        // resistor follows the LED to the transistor's collector)
        const chain = [];
        follow(u.s, net, NEAR_FOLLOW_DEPTH, new Set([u.s.id, v.s.id]), chain);
        if (chain.length) tries.push({id: u.s.id, flip: u.q.side === v.q.side, near: [u.s.id, v.s.id, name, NEAR_DIST], chain});
      }
    }
    if (!tries.length) break;
    const cost = layoutCost(r);
    let best = r, bestW = watchOf(r);
    for (const t of tries.slice(0, WATCH_NEAR_TRIES)) {
      const flips = new Set(o.toggleFlip ?? []);
      if (t.flip) { if (flips.has(t.id)) flips.delete(t.id); else flips.add(t.id); }
      const a = layoutWithWidening(parts, nets, {...o, toggleFlip: flips.size ? [...flips].sort() : undefined, moveNear: [...(o.moveNear ?? []), t.near, ...(t.chain ?? [])]});
      if (layoutCost(a) > cost) continue;
      const wa = watchOf(a);
      if (wa < bestW) { best = a; bestW = wa; }
    }
    if (best === r) break;
    r = best;
  }
  return r;
}
// `faceTurn`: the flagged parts mirrored (see the pass after faceChain),
// all together, then one at a time
const TURN_TRIES = 4;
function facedTurns(r, parts, nets) {
  const ids = r._flags?.faceTurnIds;
  // (a drawing with no watch count left cannot win: no layouts there)
  if (!ids?.length || r._layoutOpts.faceTurn || !watchOf(r)) return r;
  const cost = layoutCost(r);
  let best = r, bestW = watchOf(r);
  const tries = [ids, ...(ids.length > 1 ? ids.slice(0, TURN_TRIES).map(t => [t]) : [])];
  for (const t of tries) {
    const a = layoutWithWidening(parts, nets, {...r._layoutOpts, faceTurn: t});
    if (layoutCost(a) > cost) continue;
    const w = watchOf(a);
    if (w < bestW) { best = a; bestW = w; }
  }
  return best;
}
// Stage 11x-small-3: the tries below run last, on the drawing the passes
// above chose, so a sheet they cannot improve keeps its drawing
function smallVariants(r, parts, nets) {
  return pairSided(strictTrees(boxSwapped(stackFaced(r, parts, nets), parts, nets), parts, nets), parts, nets);
}

const SMALL_CROSS_RESCUE_TRIES = 4;
const SMALL_PAIR_RESCUE_TRIES = 18;
const SMALL_PAIR_ROWS = 6;

function smallRouteRescue(r, parts, nets, options, units) {
  const o = r._layoutOpts;
  if (!o || (options.noSmallRouteRescue ?? !!options.layout) || r.symbols.length > CANDIDATE_MAX_SYMBOLS || layoutCost(r) === 0) return r;
  const before = scoreSchematic(r, {details: true});
  const ends = new Map();
  for (const s of r.symbols) for (const p of s.pins) {
    if (!p.netId) continue;
    if (!ends.has(p.netId)) ends.set(p.netId, []);
    ends.get(p.netId).push({s, p});
  }
  const tries = [
    ...seatCrossingPairs(r, before.details.crossings, ends).slice(0, SMALL_CROSS_RESCUE_TRIES),
    ...seatBrokenPairs(r, before.details.brokenPairs, ends).slice(0, SMALL_PAIR_RESCUE_TRIES),
  ];
  for (const patch of tries) {
    const flow = !options.noAddressFlow && patch.finalPinSwaps && addressBusOnLeft(r) ? {addressFlow: true} : {};
    let a = layoutWithWidening(parts, nets, {...o, ...patch, ...flow});
    if (units) a = restoreUnits(a, units);
    const after = scoreSchematic(a);
    if (DEFECT_KEYS.some(k => after[k] > before[k]) || WATCH_KEYS.some(k => after[k] > before[k])) continue;
    if (DEFECT_KEYS.some(k => after[k] < before[k]) && keepsLabelPieces(r, a)) return a;
  }
  return r;
}

// A processor previously forced against the right edge by a crowded
// address bus can drive it left to right once its pair routes are fixed.
// Limit this to flat logic sheets with an unambiguous bus master.
function addressBusOnLeft({symbols, opticalLinks}) {
  if (opticalLinks.length || symbols.some(s => s.rot || s.valueAt || (!s.generic && !s.kind.startsWith('gate_')))) return false;
  const masters = symbols.filter(s => s.generic && s.pins.some(p => /^rd[b#]?$/i.test(p.name)) &&
    s.pins.some(p => /^wr[b#]?$/i.test(p.name)) && s.pins.filter(p => /^a\d+$/i.test(p.name) && p.netId).length >= 8);
  return masters.length === 1 && symbols.every(s => s === masters[0] || s.x < masters[0].x);
}

// Seat a standing two-lead part beside the pin it feeds when their wire
// crosses the rest of the circuit. Its other lead already has a port and
// can move with it. Give the short pair the first route and require its
// neighbours to find clear paths on this drawing.
function seatCrossingPairs(r, crossings, ends) {
  const crossed = new Set(crossings.flatMap(x => [x.h.net, x.v.net]));
  const ports = new Set(r.netLabels.filter(l => l.port).map(l => l.netId));
  const o = r._layoutOpts;
  const moved = new Set(o.moveNear?.map(([id]) => id) ?? []);
  const tries = [];
  for (const net of crossed) {
    const pair = ends.get(net);
    if (pair?.length !== 2) continue;
    for (const [{s, p}, {s: t, p: q}] of [pair, [...pair].reverse()]) {
      if (s.generic || s.pins.length !== 2 || s.pendant || moved.has(s.id) || s === t) continue;
      if ((p.side !== 'top' && p.side !== 'bottom') || (q.side !== 'left' && q.side !== 'right')) continue;
      if (!s.pins.some(other => other !== p && ports.has(other.netId))) continue;
      tries.push({
        moveNear: [...(o.moveNear ?? []), [s.id, t.id, q.display ?? q.name, PENDANT_LINK + PIN_PITCH, 'hang']],
        earlyClearPairs: [net],
        treeStrict: true,
      });
    }
  }
  return tries;
}

function seatBrokenPairs(r, broken, ends) {
  if (!broken.length) return [];
  const atPin = (pt, netId) => JSON.stringify([pt.x, pt.y, netId]);
  const labelPins = new Set(r.netLabels.filter(l => !l.port).map(l => atPin({x: l.x1, y: l.y1}, l.netId)));
  const copperPins = new Set(r.wires.flatMap(w => (w.segments ?? w.stubs).flat().map(pt => atPin(pt, w.netId))));
  const spare = p => !p.netId || (labelPins.has(atPin(p, p.netId)) && !copperPins.has(atPin(p, p.netId)));
  const boxes = s => s.generic && s.pinLayout && !s.bank && !s.unit;
  const backtracks = new Set(watchNets(r).backtracks);
  const baseSwaps = r._layoutOpts.finalPinSwaps ?? [];
  const tries = [];
  for (const {net} of broken.slice(0, PAIR_SIDE_PAIRS)) {
    const pair = ends.get(net);
    if (pair?.length !== 2 || pair[0].s === pair[1].s || pair.some(({s}) => !boxes(s))) continue;
    const [a, b] = pair;
    if (a.s.x === b.s.x) {
      // Stacked packages need a common face. If that face is full and a
      // displaced pair already loops round the package, grow the face and
      // seat both pins at the near edge in the order of their peers.
      for (const [{s, p}, {s: t, p: q}] of [pair, [...pair].reverse()]) {
        const side = q.side;
        if (p.side === side || s.pins.filter(pin => pin.side === side).length < s.pinsPerSide) continue;
        const overflow = s.pins.find(pin => pin.side !== side && backtracks.has(pin.netId) &&
          ends.get(pin.netId).some(e => e.s !== s && (side === 'right' ? e.s.x > s.x : e.s.x < s.x)));
        if (!overflow) continue;
        const peer = ends.get(overflow.netId).find(e => e.s !== s);
        const toward = Math.sign(t.y - s.y);
        if (!toward) continue;
        const names = toward * (peer.p.y - q.y) < 0 ? [overflow.name, p.name] : [p.name, overflow.name];
        tries.push({extraFaceRows: [[s.id, side, names, toward]]});
      }
      continue;
    }
    // Across columns, borrow rows facing the gap from pins with labels
    // and no copper at their old tips. Try the shortest spans first.
    const rows = ({s, p}, t, q) => {
      const side = t.x < s.x ? 'left' : 'right';
      return s.pins.filter(pin => pin.side === side && (pin === p || spare(pin)))
        .sort((u, v) => Math.abs(u.y - q.y) - Math.abs(v.y - q.y)).slice(0, SMALL_PAIR_ROWS);
    };
    const rightRows = rows(b, a.s, a.p);
    const combinations = rows(a, b.s, b.p).flatMap(u => rightRows.map(v => [u, v]));
    combinations.sort(([u, v], [w, x]) => Math.abs(u.y - v.y) - Math.abs(w.y - x.y));
    for (const [u, v] of combinations) {
      const swaps = [];
      if (u !== a.p) swaps.push([a.s.id, a.p.name, u.name]);
      if (v !== b.p) swaps.push([b.s.id, b.p.name, v.name]);
      if (swaps.length) tries.push({finalPinSwaps: [...baseSwaps, ...swaps]});
    }
  }
  return tries;
}

function keepsLabelPieces(before, after) {
  const labels = new Map();
  for (const l of before.netLabels) labels.set(l.netId, (labels.get(l.netId) ?? 0) + 1);
  for (const l of after.netLabels) {
    if (!labels.get(l.netId)) return false;
    labels.set(l.netId, labels.get(l.netId) - 1);
  }
  return true;
}
// Stage 11x-small-2: a small part (a gate unit, a two-lead part) at one end
// of a label pair, a crossing's two-pin net or an island is moved beside
// its partner's pin, facing it (`moveNear`, mirrored first where its pin
// faces away). The glue gate driving a chip select sits beside that pin,
// as people draw it, not a column away (z80-bench: glue1D beside ram.csb).
// Tried on the final drawing, kept if the cost falls; a second round on the
// kept drawing.
const NEAR_TRIES = 6;
const NEAR_ROUNDS = 2;
const NEAR_DIST = 60;
// Stage 11x-machines-3: a big sheet short of a machine (61-69 symbols) gets them too,
// and there a moved part brings the small parts hanging off its other pins
// along (`chain`: pc106's or2:B beside and1:B.y, its LED beside or2:B.y and
// the LED's resistor under the LED's cathode).
const NEAR_FOLLOW_DEPTH = 2;
function nearMoved(r, parts, nets) {
  const mid = isBig(parts) && nSymbols(parts) < MACHINE_MIN_SYMBOLS;
  if (!r._layoutOpts || (!mid && (r.symbols.length > CROSS_FLIP_MAX_SYMBOLS || isBig(parts)))) return r;
  for (let round = 0; round < NEAR_ROUNDS && layoutCost(r) > 0; round++) {
    const o = r._layoutOpts;
    const m = scoreSchematic(r, {details: true});
    const byId = new Map(r.symbols.map(s => [s.id, s]));
    const netPins = new Map();
    for (const s of r.symbols) for (const q of s.pins || []) if (q.netId) {
      if (!netPins.has(q.netId)) netPins.set(q.netId, []);
      netPins.get(q.netId).push({s, q});
    }
    const small = (s) => s && !PORT_KINDS.has(s.kind) && !s.pendant && (s.pins.length === 2 ? !s.generic && !s.rot : /^gate_/.test(s.kind) && s.pins.length <= 3);
    const sideways = (q) => q.side === 'left' || q.side === 'right';
    const done = new Set(o.moveNear?.map(([id]) => id) ?? []);
    const tries = [];
    const want = (s, q) => {
      if (!small(s) || done.has(s.id)) return;
      const own = s.pins.find(x => x.netId === q.netId);
      if (!own || !sideways(own) || !sideways(q)) return;
      const t = q.sym;
      // a restored unit's pins carry the chip's names; the layout knows them by the unit's
      const name = t.unit ? (q.display ?? q.name) : q.name;
      const key = `${s.id}|${t.id}|${name}`;
      if (tries.some(x => x.key === key)) return;
      tries.push({key, id: s.id, flip: own.side === q.side, near: [s.id, t.id, name, NEAR_DIST]});
      if (mid) {
        const chain = [];
        follow(s, q.netId, NEAR_FOLLOW_DEPTH, new Set([s.id, t.id]), chain);
        if (chain.length) tries.push({key: key + '|chain', id: s.id, flip: own.side === q.side, near: [s.id, t.id, name, NEAR_DIST], chain});
      }
      // the partner's pin sent to its box's other side, the part beside it there
      if (t.generic && t.pins.length > 3) {
        const other = q.side === 'left' ? 'right' : 'left';
        sided.push({key: key + '|side', id: s.id, flip: own.side === other, near: [s.id, t.id, name, NEAR_DIST], side: [t.id, name, other]});
      }
    };
    const sided = [];
    const pinName = (s, q) => s.unit ? (q.display ?? q.name) : q.name;
    const follow = (s, via, depth, seen, out) => {
      if (depth <= 0) return;
      for (const p of s.pins) {
        if (!p.netId || p.netId === via) continue;
        const ps = twoPin(p.netId);
        const f = ps?.find(x => x.s !== s)?.s;
        if (!f || seen.has(f.id) || PORT_KINDS.has(f.kind) || f.generic || f.pins.length > 3 || (f.pins.length === 3 && !/^gate_/.test(f.kind))) continue;
        const fp = f.pins.find(x => x.netId === p.netId);
        seen.add(f.id);
        out.push([f.id, s.id, pinName(s, p), ...(fp.side === 'top' || fp.side === 'bottom' ? [NEAR_DIST / 2, 'hang'] : [NEAR_DIST + 30])]);
        follow(f, p.netId, depth - 1, seen, out);
      }
    };
    const twoPin = (net) => { const ps = netPins.get(net) ?? []; return ps.length === 2 ? ps : null; };
    const pairEnds = (net) => {
      const ps = twoPin(net);
      if (!ps) return;
      const [a, b] = ps;
      want(a.s, {...b.q, sym: b.s});
      want(b.s, {...a.q, sym: a.s});
    };
    for (const bp of m.details?.brokenPairs ?? []) pairEnds(bp.net);
    for (const c of m.details?.crossings ?? []) { pairEnds(c.h.net); pairEnds(c.v.net); }
    for (const isl of m.details?.islands ?? []) {
      const s = byId.get(isl.symbol);
      for (const ip of isl.pins) {
        const own = s?.pins.find(x => x.name === ip.name);
        if (!own) continue;
        const others = (netPins.get(ip.net) ?? []).filter(x => x.s !== s && sideways(x.q))
          .sort((u, v) => (Math.abs(u.q.x - own.x) + Math.abs(u.q.y - own.y)) - (Math.abs(v.q.x - own.x) + Math.abs(v.q.y - own.y)));
        if (others[0]) want(s, {...others[0].q, sym: others[0].s});
      }
    }
    tries.push(...sided);
    if (!tries.length) break;
    let best = r;
    for (const t of tries.slice(0, NEAR_TRIES)) {
      const flips = new Set(o.toggleFlip ?? []);
      if (t.flip) { if (flips.has(t.id)) flips.delete(t.id); else flips.add(t.id); }
      const to = {...o, toggleFlip: flips.size ? [...flips].sort() : undefined, moveNear: [...(o.moveNear ?? []), t.near, ...(t.chain ?? [])],
        ...(t.side ? {pinSide: [...(o.pinSide ?? []), t.side]} : {})};
      let a = layoutWithWidening(parts, nets, to);
      // the part beside its partner, but the forest budget was spent before
      // its net came: once more with short legs free (stage 11x-small-3)
      if (layoutCost(a) >= layoutCost(best) && a._flags?.forestStarved && !o.shortLegs) {
        const b = layoutWithWidening(parts, nets, {...to, shortLegs: true});
        if (layoutCost(b) < layoutCost(a)) a = b;
      }
      if (layoutCost(a) < layoutCost(best)) best = a;
      if (layoutCost(best) === 0) break;
    }
    if (best === r) break;
    r = best;
  }
  return r;
}
// Stage 11x: routing variants tried on the final drawing, where the sheet
// still has a defect and its flags say they change something: trunks in a
// gap ordered by their rows (channelOrder), a display's common lines first
// on the MCU (farFirst), jogs in the lanes between wires (fineGrid); each
// alone, with two-pin nets first on their box (pairFirst), then together.
// Kept if the cost falls. (In the variant loop before the upright pass
// they won less: what they fix is in the final drawing.)
function laneVariants(r, parts, nets, big = false) {
  const o = r._layoutOpts, f = r._flags ?? {};
  if (!o || o.toggleFlip || o.swapPos || layoutCost(r) === 0 || (!big && r.symbols.length > CROSS_FLIP_MAX_SYMBOLS)) return r;
  const vs = [[{channelOrder: true}, f.channelOrder], [{farFirst: true}, f.farFirst], [{fineGrid: true}, f.routeTight]]
    .filter(([v, can]) => can && !Object.keys(v).every(k => o[k])).map(([v]) => v);
  if (!vs.length) return r;
  const pairs = vs.flatMap((a, i) => vs.slice(i + 1).map(b => ({...a, ...b})));
  const tries = [...vs, ...(o.pairFirst ? [] : vs.map(v => ({...v, pairFirst: true}))), ...pairs,
    ...(vs.length > 2 ? [Object.assign({}, ...vs)] : []),
    // stage 11x-small-3: and all of them with pairFirst, last (60-retro-
    // console mega: dis1's com lines on the MCU's side, in row order, 1 -> 0)
    ...(!big && vs.length > 1 && !o.pairFirst ? [Object.assign({}, ...vs, {pairFirst: true})] : [])];
  let best = r;
  for (const v of tries) {
    const a = layoutWithWidening(parts, nets, {...o, ...v});
    if (layoutCost(a) < layoutCost(best)) best = a;
    if (layoutCost(best) === 0) break;
  }
  return best;
}
// Stage 11x: a crossing left on the final drawing is often one part drawn
// the wrong way round (a switch's common lead away from its partner, a
// transistor's base facing off). Each part with a pin on a crossing's nets
// is tried mirrored, alone; the cheapest drawing is kept if the cost falls.
// Only on drawings with a crossing, so a clean sheet draws no more layouts.
const CROSS_FLIP_TRIES = 6;
function crossFlipped(r, parts, nets, big = false) {
  if (!r._layoutOpts || r._layoutOpts.toggleFlip || r._layoutOpts.swapPos || (!big && r.symbols.length > CROSS_FLIP_MAX_SYMBOLS)) return r;
  const m = scoreSchematic(r, {details: true});
  const xs = m.details?.crossings ?? [];
  if (!xs.length) return r;
  const crossNets = new Set(xs.flatMap(c => [c.h.net, c.v.net]));
  const ids = r.symbols.filter(s => !PORT_KINDS.has(s.kind) && (!s.generic || s.pins.length <= 2)
    && s.pins.some(q => crossNets.has(q.netId))).map(s => s.id).slice(0, CROSS_FLIP_TRIES);
  // two like parts (same kind, same pins), one on each net of a crossing,
  // also trade places
  const like = (a, b) => a.kind === b.kind && a.pins.length === b.pins.length && !!a.generic === !!b.generic;
  const swaps = [];
  for (const c of xs) {
    const on = (net) => r.symbols.filter(s => !PORT_KINDS.has(s.kind) && s.pins.some(q => q.netId === net));
    for (const a of on(c.h.net)) for (const b of on(c.v.net)) {
      if (a === b || !like(a, b) || swaps.some(([x, y]) => (x === a.id && y === b.id) || (x === b.id && y === a.id))) continue;
      if (a.pins.some(q => q.netId === c.v.net) || b.pins.some(q => q.netId === c.h.net)) continue;
      swaps.push([a.id, b.id]);
    }
  }
  const tries = [...ids.map(id => ({toggleFlip: [id]})), ...swaps.slice(0, CROSS_SWAP_TRIES).map(p => ({swapPos: [p]}))];
  let best = r;
  for (const t of tries) {
    const a = layoutWithWidening(parts, nets, {...r._layoutOpts, ...t});
    if (layoutCost(a) < layoutCost(best)) best = a;
    if (layoutCost(best) === 0) break;
  }
  return best;
}
const CROSS_SWAP_TRIES = 4;
const CROSS_FLIP_MAX_SYMBOLS = 60;
// Stage 11x-small-3 (`stackFace`): two boxes stacked in one column, wired
// pin to pin (a shift register over the LED matrix it drives), had those
// pins split over both sides by the side balance, and the ones on the far
// side went to labels or round the box. With stackFace they face the side
// the partner's pins are on (opposite its other partners), the lower box
// in the reverse of the upper one's order, so the U wires nest
// (board-prechin: sr1 -> matrix rows 4 -> 1). Tried on the final drawing
// where some box has such pins; kept if the cost falls.
// Then `farEnd` (a pin pushed to the side facing away from its partner at
// the end of that side nearer the partner: board-prechin's sr1.oe, its wire
// over the box to j24, 1 -> 0) the same way.
function stackFaced(r, parts, nets) {
  for (const [k, flag] of [['stackFace', 'stackFaceable'], ['farEnd', 'farPins']]) {
    const o = r._layoutOpts;
    if (!o || o[k] || !r._flags?.[flag] || layoutCost(r) === 0 || r.symbols.length > CROSS_FLIP_MAX_SYMBOLS || isBig(parts)) continue;
    const a = layoutWithWidening(parts, nets, {...o, [k]: true});
    if (layoutCost(a) < layoutCost(r)) r = a;
  }
  return r;
}
// Stage 11x-small-3 (`treeStrict`): a 3+-pin net's tree may take one
// crossing (stage 4e: it read better than labels), but the cost counts the
// crossing and not the labels. Where a tree crossed, the drawing is tried
// with crossing-free trees (the net falls back to a forest or labels): unlike
// `unwire`, the next bus line cannot take the crossing over (z80-pd-bench:
// a12, then a3, then d0 crossed d2 on the memory chips' right side).
// Small sheets only; kept if the cost falls.
function strictTrees(r, parts, nets) {
  const o = r._layoutOpts;
  if (!o || o.treeStrict || !r._flags?.treeCrossed || layoutCost(r) === 0 || r.symbols.length > CROSS_FLIP_MAX_SYMBOLS || isBig(parts)) return r;
  const a = layoutWithWidening(parts, nets, {...o, treeStrict: true});
  return layoutCost(a) < layoutCost(r) ? a : r;
}
// Stage 11x-small-3: two chip boxes of one height (or two flat two-lead
// parts), one on each net of a crossing, trade places, whatever their kind
// or pin count, the nearest pair first (school-miniorgan: R1 and C2, so
// R1's wire to the wipers passes above C2's trunk; i8086-blink: the
// two 74HC138s, then the RAM and the ROM, so the two select lines nest;
// eater6502-full-build: the RAM below the ROM, its select under the last
// address stub).
// crossFlipped's swaps need the same kind and pins and stop after one;
// this one composes with the drawing's own swaps and flips, and runs a
// second round on a win. Small sheets only; kept if the cost falls.
// Stage 11x-small-3: a label pair between two chip boxes (both pins facing
// the bus between them) is tried with both pins, then each alone, sent to
// their boxes' other sides (`pinSide`), up to two pairs; kept if the cost
// falls (z80-pd-bench: ior1.1y -> latch1.clk beside the boxes, clear of the
// LED lines on their left).
const PAIR_SIDE_PAIRS = 2;
function pairSided(r, parts, nets) {
  const o = r._layoutOpts;
  if (!o || layoutCost(r) === 0 || r.symbols.length > CROSS_FLIP_MAX_SYMBOLS || isBig(parts)) return r;
  const byId = new Map(r.symbols.map(s => [s.id, s]));
  const box = (id) => { const s = byId.get(id); return s && s.generic && !s.unit && s.pins.length > 3; };
  const other = (side) => side === 'left' ? 'right' : side === 'right' ? 'left' : null;
  const have = new Set((o.pinSide ?? []).map(([id, pin]) => `${id}|${pin}`));
  const tries = [];
  for (const bp of (scoreSchematic(r, {details: true}).details?.brokenPairs ?? []).slice(0, PAIR_SIDE_PAIRS)) {
    const ends = [bp.a, bp.b].filter(e => box(e.symbol) && other(e.side) && !have.has(`${e.symbol}|${e.pin}`)).map(e => [e.symbol, e.pin, other(e.side)]);
    if (ends.length === 2) tries.push(ends);
    for (const e of ends) tries.push([e]);
  }
  let best = r;
  for (const t of tries) {
    const a = layoutWithWidening(parts, nets, {...o, pinSide: [...(o.pinSide ?? []), ...t]});
    if (layoutCost(a) < layoutCost(best)) best = a;
    if (layoutCost(best) === 0) break;
  }
  return best;
}
const BOX_SWAP_TRIES = 4;
const BOX_SWAP_ROUNDS = 2;
function boxSwapped(r, parts, nets) {
  if (!r._layoutOpts || r.symbols.length > CROSS_FLIP_MAX_SYMBOLS || isBig(parts)) return r;
  for (let round = 0; round < BOX_SWAP_ROUNDS && layoutCost(r) > 0; round++) {
    const o = r._layoutOpts;
    const xs = scoreSchematic(r, {details: true}).details?.crossings ?? [];
    const box = (s) => s.generic && s.pins.length > 2;
    const lead2 = (s) => !s.generic && s.pins.length === 2 && !s.pendant;
    const fits = (a, b) => box(a) ? box(b) && a.pinsPerSide === b.pinsPerSide : lead2(a) && lead2(b) && !!a.rot === !!b.rot;
    const done = new Set((o.swapPos ?? []).map(p => [...p].sort().join('|')));
    const swaps = [];
    for (const c of xs) {
      const on = (net) => r.symbols.filter(s => !PORT_KINDS.has(s.kind) && (box(s) || lead2(s)) && s.pins.some(q => q.netId === net));
      for (const a of on(c.h.net)) for (const b of on(c.v.net)) {
        const key = [a.id, b.id].sort().join('|');
        if (a === b || !fits(a, b) || done.has(key)) continue;
        // (one of them may be on both nets: the RAM whose select crosses
        // its own address trunk trades places with the ROM, eater6502)
        if (a.pins.some(q => q.netId === c.v.net) && b.pins.some(q => q.netId === c.h.net)) continue;
        done.add(key);
        swaps.push({p: [a.id, b.id], d: Math.abs(a.x - b.x) + Math.abs(a.y - b.y)});
      }
    }
    // the nearest first: a short swap moves the least
    swaps.sort((u, v) => u.d - v.d);
    let best = r;
    for (const {p} of swaps.slice(0, BOX_SWAP_TRIES)) {
      const a = layoutWithWidening(parts, nets, {...o, swapPos: [...(o.swapPos ?? []), p]});
      if (layoutCost(a) < layoutCost(best)) best = a;
      if (layoutCost(best) === 0) break;
    }
    if (best === r) break;
    r = best;
  }
  return r;
}
// the same two passes on a sheet past CROSS_FLIP_MAX_SYMBOLS (its own
// entry, so the small-sheet path is unchanged)
let bigVariants = true;
function finalVariants(r, parts, nets) {
  if (!bigVariants || !isBig(parts)) return r;
  const out = crossSwapped(crossFlipped(laneVariants(crossPairsFirst(r, parts, nets), parts, nets, true), parts, nets, true), parts, nets);
  // the options before these variants: a machine's units layout starts
  // from them (the variants name the boxes' parts and nets, and what helped
  // the boxes need not help the units: pc109 1 -> 2)
  if (out !== r && r._layoutOpts) Object.defineProperty(out, '_preFinal', {value: r._layoutOpts, enumerable: false, configurable: true});
  return out;
}
// Stage 11x-machines-3: two two-pin nets that join the same two boxes and cross each
// other (rom_hi.d0 -> inv2.5a against rom_hi.d2 -> inv2.4a: the box's pin
// order disagrees with its partner's) are tried with the two pins of either
// box trading rows (`pinSwap`); kept if the cost falls.
const PIN_SWAP_TRIES = 4;
function crossSwapped(r, parts, nets) {
  if (!r._layoutOpts || layoutCost(r) === 0) return r;
  const xs = scoreSchematic(r, {details: true}).details?.crossings ?? [];
  const ends = new Map();
  for (const sym of r.symbols) for (const q of sym.pins || []) if (q.netId) {
    if (!ends.has(q.netId)) ends.set(q.netId, []);
    ends.get(q.netId).push({sym, q});
  }
  const tries = [];
  for (const c of xs) {
    const h = ends.get(c.h.net), v = ends.get(c.v.net);
    if (h?.length !== 2 || v?.length !== 2) continue;
    for (const a of h) {
      const b = v.find(e => e.sym === a.sym);
      if (!b || !a.sym.generic || a.sym.unit || a.q.side !== b.q.side) continue;
      const key = [a.sym.id, ...[a.q.name, b.q.name].sort()].join('|');
      if (tries.some(t => t.key === key)) continue;
      tries.push({key, swap: [a.sym.id, a.q.name, b.q.name]});
    }
  }
  let best = r;
  for (const t of tries.slice(0, PIN_SWAP_TRIES)) {
    const a = layoutWithWidening(parts, nets, {...r._layoutOpts, pinSwap: [...(r._layoutOpts.pinSwap ?? []), t.swap]});
    if (layoutCost(a) < layoutCost(best)) best = a;
    if (layoutCost(best) === 0) break;
  }
  return best;
}
// Stage 11x-machines-2 (`pairsFirst`): the two-pin nets of a crossing on a
// big sheet's chosen drawing are routed before any trunk, crossing-free or
// not at all; the trunk they crossed then finds another track, a tree, or
// labels (a 3+-pin net in labels is no defect). All of them, then each
// alone; then one more round with the pairs of the new drawing's crossings.
const PAIRS_FIRST_TRIES = 4;
function crossPairsFirst(r, parts, nets) {
  if (!r._layoutOpts || r._layoutOpts.pairsFirst) return r;
  const base = r._layoutOpts;
  let best = r, chosen = [];
  for (let round = 0; round < 2 && layoutCost(best) > 0; round++) {
    const xs = scoreSchematic(best, {details: true}).details?.crossings ?? [];
    const size = new Map();
    for (const sym of best.symbols) for (const p of sym.pins || []) if (p.netId) size.set(p.netId, (size.get(p.netId) ?? 0) + 1);
    const ports = new Set(best.netLabels.filter(l => l.port).map(l => l.netId));
    const pairs = [...new Set(xs.flatMap(c => [c.h.net, c.v.net]))].filter(n => size.get(n) === 2 && !ports.has(n) && !chosen.includes(n));
    if (!pairs.length) break;
    const tries = [pairs, ...(pairs.length > 1 ? pairs.slice(0, PAIRS_FIRST_TRIES).map(n => [n]) : [])];
    let won = null;
    for (const t of tries) {
      const a = layoutWithWidening(parts, nets, {...base, pairsFirst: [...chosen, ...t].sort()});
      if (layoutCost(a) < layoutCost(best)) { best = a; won = t; }
      if (layoutCost(best) === 0) break;
    }
    if (!won) break;
    chosen = [...chosen, ...won];
  }
  return best;
}
// Stage 11t: two-lead parts in parallel (the same two nets), stacked in
// one column, drawn facing the same way, so their leads meet at the same
// sides without crossing (lab-hum-finder's R1 beside SW1). Tried on the
// final drawing; kept only if the sheet's cost falls.
function alignedParallel(r, parts, nets) {
  if (layoutCost(r) === 0 || !r._flags?.parallel || !r._layoutOpts || r._layoutOpts.alignParallel) return r;
  const a = layoutWithWidening(parts, nets, {...r._layoutOpts, alignParallel: true});
  return layoutCost(a) < layoutCost(r) ? a : r;
}
// Stage 11w: two-lead parts turned to face their partners (see the pass
// before "Close empty bands"). The cost does not see a wire looping round a
// part, so the turned drawing is kept unless the cost rises.
function facedChains(r, parts, nets) {
  if (!r._flags?.chain || !r._layoutOpts || r._layoutOpts.faceChain) return r;
  const cost = layoutCost(r);
  // stage 11x: at equal cost a turn must not add labels or bends (pc114
  // traded a loop for a label pair: led_carry faced its resistor, sw0 lost
  // its wire to r_sw0)
  const m0 = scoreSchematic(r);
  const keeps = (x) => layoutCost(x) < cost || (layoutCost(x) === cost && (() => {
    const m = scoreSchematic(x);
    return (m.labels ?? 0) <= (m0.labels ?? 0) && (m.bends ?? 0) <= (m0.bends ?? 0);
  })());
  const a = layoutWithWidening(parts, nets, {...r._layoutOpts, faceChain: true});
  if (keeps(a)) return a;
  // all of them cost a defect (pc98: one turned pull-down crosses another):
  // each alone, then the ones that cost nothing together
  const groups = (r._flags.chainGroups ?? []).slice(0, CHAIN_TRIES);
  if (groups.length < 2) return r;
  const ok = [];
  let best = r;
  for (const g of groups) {
    const b = layoutWithWidening(parts, nets, {...r._layoutOpts, faceChain: [...g].sort()});
    if (keeps(b)) { if (!ok.length) best = b; ok.push(...g); }
  }
  if (ok.length > (groups.find(g => ok.includes(g[0]))?.length ?? 0)) {
    const b = layoutWithWidening(parts, nets, {...r._layoutOpts, faceChain: [...ok].sort()});
    if (keeps(b)) best = b;
  }
  return best;
}
const CHAIN_TRIES = 4;
// Stage 11x: on a big sheet, the multi-pin nets that another net's wire
// crosses are drawn as labels instead (one more layout, kept if the cost
// falls). A 3+-pin net in labels is no defect; each crossing is one.
function unwired(r, parts, nets, small = false) {
  if (small ? (isBig(parts) || r.symbols.length > CROSS_FLIP_MAX_SYMBOLS) : !isBig(parts)) return r;
  if (!r._layoutOpts || r._layoutOpts.unwire || layoutCost(r) === 0) return r;
  const base = r._layoutOpts;
  const ids = new Set();
  const multi = (r) => {
    const size = new Map();
    for (const sym of r.symbols) for (const p of sym.pins || []) if (p.netId) size.set(p.netId, (size.get(p.netId) ?? 0) + 1);
    const ports = new Set(r.netLabels.filter(l => l.port).map(l => l.netId));
    return (n) => (size.get(n) ?? 0) > 2 && !ports.has(n);
  };
  const tryIds = () => {
    const a = layoutWithWidening(parts, nets, {...base, unwire: [...ids].sort()});
    return layoutCost(a) < layoutCost(r) ? a : null;
  };
  // a second round where the first one helped and another net's trunk took
  // the crossings over (pc118: the next address line)
  for (let round = 0; round < UNWIRE_ROUNDS && layoutCost(r) > 0; round++) {
    const s = scoreSchematic(r, {details: true}), isMulti = multi(r);
    const before = ids.size;
    for (const c of s.details?.crossings ?? []) for (const n of [c.h.net, c.v.net]) if (isMulti(n)) ids.add(n);
    if (ids.size === before) break;
    const a = tryIds();
    if (!a) { for (const n of [...ids].slice(before)) ids.delete(n); break; }
    r = a;
  }
  // then the multi-pin nets with copper inside the box spanned by a label
  // pair's two pins: the space a pair route would need (pc117 12 -> 9)
  if (layoutCost(r) > 0) {
    const s = scoreSchematic(r, {details: true}), isMulti = multi(r);
    const before = ids.size;
    for (const bp of s.details?.brokenPairs ?? []) {
      const x1 = Math.min(bp.a.x, bp.b.x), x2 = Math.max(bp.a.x, bp.b.x), y1 = Math.min(bp.a.y, bp.b.y), y2 = Math.max(bp.a.y, bp.b.y);
      for (const w of r.wires) {
        if (ids.has(w.netId) || !isMulti(w.netId)) continue;
        const segs = w.segments || [[{x: w.trunk.x, y: w.trunk.y1}, {x: w.trunk.x, y: w.trunk.y2}], ...(w.stubs || [])];
        if (segs.some(sg => sg.some(q => q.x > x1 && q.x < x2 && q.y > y1 && q.y < y2))) ids.add(w.netId);
      }
    }
    if (ids.size > before) r = tryIds() ?? r;
  }
  return r;
}
const UNWIRE_ROUNDS = 2;
let idiomTemplates = true;
const IDIOM_TRIES = 2; // runners-up a template is also tried on

// Would a forest change this layout? Only if some net of 3+ pins was left
// to labels (forests touch nothing else), so the forest layout is skipped
// where it would be the same drawing.
const forestCould = (r) => r.collisionRoutedNets.some(c =>
  (r.symbols.flatMap(s => s.pins || []).filter(p => p.netId === c.netId).length) > 2);

function bestFlatLayout(parts, draw, onBase) {
  // Stage 7a: every candidate is first laid out without forests (cheap: a
  // forest layout costs ~3x), then the FOREST_TRIES cheapest get theirs;
  // a forest version wins ties against its own plain version.
  // Above FOREST_DIRECT_SYMBOLS every layout simply has its forests: there a
  // second layout is seconds (pc118 3 -> 7.5 s), and in the corpus no sheet
  // that size drew worse for them.
  const big = parts.filter(p => !['breadboard', 'meter', ...PORT_KINDS].includes(p.kind)).length > FOREST_DIRECT_SYMBOLS;
  const machine = parts.filter(p => !['breadboard', 'meter', ...PORT_KINDS].includes(p.kind)).length >= MACHINE_MIN_SYMBOLS;
  const plain = (opts) => (big ? opts : {...opts, noForest: true});
  const tried = [];
  const tryOne = (opts) => { const layout = draw(plain(opts)); tried.push({layout, opts}); return layout; };
  // flow (7b) only up to CANDIDATE_MAX_SYMBOLS for now: bigger sheets keep
  // their 7a layout; where flow ties the plain layout, flow is kept
  const small = parts.filter(p => !['breadboard', 'meter', ...PORT_KINDS].includes(p.kind)).length <= CANDIDATE_MAX_SYMBOLS;
  // Stage 11j: a machine up to SHORT_FIRST_MAX_SYMBOLS also puts shunts on
  // 3+-pin nets beside their pin (11d): bus pull-downs were islands (pc117
  // 19 -> 16). Above it (pc118) the placement only reshuffles them.
  const nSym = parts.filter(p => !['breadboard', 'meter', ...PORT_KINDS].includes(p.kind)).length;
  const baseOpts = machine ? {noFlow: true, machineSweep: true, pairFirst: true, ...(nSym <= SHORT_FIRST_MAX_SYMBOLS ? {multiPendant: true} : {})}
    : small ? {} : {noFlow: true};
  if (machine && machineBase) Object.assign(baseOpts, machineBase);
  const base = tryOne(baseOpts);
  onBase?.(base);
  if (!CANDIDATE_LAYOUTS || layoutCost(base) === 0) return {layout: base, opts: plain(baseOpts)};
  // Each candidate is a full layout. Every drawing the candidates made clean
  // has at most 20 symbols, while a 100-symbol computer sheet took 14x its
  // (already long) layout time for a few defects (ledger, stage 5b).
  // Above the cap, one alternative only: bundles routed first (6c), and
  // not on a sheet past SHORT_FIRST_MAX_SYMBOLS (pc118: 6 s a layout).
  // Candidate layouts: placement decisions that are better for SOME sheets
  // and worse for others are tried per sheet and judged by the sheet's own
  // drawing, instead of being switched on or off for the whole corpus.
  // `above`: a part may sit above the hub row. A pull-up on the upper of two
  // bus lines then hangs above the bus instead of reaching down across the
  // lower line (55-oled-hello: SDA crossing SCL). For all sheets at once it
  // cost clean drawings (ledger, stage 4g); judged per sheet it cannot.
  const n = base.symbols.length;
  // Stage 11q: a machine past SHORT_FIRST_MAX_SYMBOLS gets the 11j layout
  // as its one alternative, judged by cost (pc118: islands 11 -> 7 after
  // 11n-11p; at 11j it only reshuffled them)
  const list = machine && !baseOpts.multiPendant ? [{...baseOpts, multiPendant: true}]
    : machine || n > SHORT_FIRST_MAX_SYMBOLS ? [] : n > CANDIDATE_MAX_SYMBOLS
    ? [{shortFirst: true, noFlow: true}, {shortFirst: true, baryPins: true, noFlow: true},
      // stage 11d: shunts beside a pin of their 3+-pin net, judged per sheet
      {multiPendant: true, noFlow: true}, {shortFirst: true, multiPendant: true, noFlow: true},
      {multiPendant: true, noDivider: true, noFlow: true},
      {pairFirst: true, noFlow: true}, {shortFirst: true, pairFirst: true, noFlow: true},
      // stage 11j: the machine sweep (stage 9) with shunts beside their pin,
      // judged per sheet (pc114: 15 -> 7)
      {noFlow: true, machineSweep: true, pairFirst: true, multiPendant: true, stagger: true},
      {selfGroup: true, noFlow: true},
      // stage 11n: switch banks at 36 px, a pull-down in every line's row
      {multiPendant: true, noFlow: true, bank: true},
      {noFlow: true, machineSweep: true, pairFirst: true, multiPendant: true, bank: true}]
    : [{noFlow: true}, ...FLOW_CANDIDATES, ...CANDIDATES,
      {pendant: true, multiPendant: true, noFlow: true}, {above: true, pendant: true, multiPendant: true, noFlow: true},
      {pendant: true, multiPendant: true}, {pendant: true, multiPendant: true, noDivider: true, noFlow: true},
      {growShift: true},
      // stage 11l: pendants stepped out along their row (pull-down banks)
      {pendant: true, multiPendant: true, stagger: true, noFlow: true}, {pendant: true, multiPendant: true, stagger: true},
      // stage 11n: switch banks
      {pendant: true, multiPendant: true, bank: true, noFlow: true}, {pendant: true, multiPendant: true, bank: true},
      // stage 11v: two-pin nets keep their side first (11i) on small sheets
      // too: a display's common lines pushed off the side facing their MCU
      // by its segment lines (60-retro-console 3 -> 2)
      {pairFirst: true}, {pairFirst: true, pendant: true, multiPendant: true, noFlow: true}];
  // Stage 11l: every candidate that seats shunts on 3+-pin nets also runs
  // with them stepped out along their row (`stagger`). As a default it
  // helped nine small sheets and cost four; as twins neither set is lost.
  // Only where a shunt found its row taken: elsewhere the twin is the same
  // layout. Stage 11n's bank candidates only on sheets that have a bank.
  for (const o of list) {
    if (o.bank && !base._flags?.bank) continue;
    const l = tryOne(o);
    const twin = {...o, stagger: true};
    if (o.multiPendant && !o.stagger && l._flags?.staggerable && !list.some(p => sameOpts(p, twin))) tryOne(twin);
  }
  // Stage 11o: a tree leg moved to another pin to save a crossing can cost
  // a later net more (lab-phase-shift 0 -> 1), so every candidate whose
  // trees moved a leg also runs without the move.
  // Twins of the TWIN_TRIES cheapest candidates only: of every candidate
  // they tripled board-prechin's layouts (72 -> 229).
  const cheapest = () => [...tried].sort((a, b) => layoutCost(a.layout) - layoutCost(b.layout)).slice(0, TWIN_TRIES);
  for (const t of cheapest()) if (t.layout._flags?.treeRetried && !t.opts.noTreeRetry) tryOne({...t.opts, noTreeRetry: true});
  // Stage 11q: and with like shunts swapped where their nets interleave
  // (a twin: the span test misjudges some layouts, 70-calculator 1 -> 2)
  for (const t of cheapest()) if (t.layout._flags?.shuntSwappable && !t.opts.shuntSwap) tryOne({...t.opts, shuntSwap: true});
  let best = tried[0];
  for (const t of tried.slice(1)) if (layoutCost(t.layout) < layoutCost(best.layout)) best = t;
  // small sheets are cheap to lay out: every candidate gets its forest there
  const tries = n <= FOREST_ALL_SYMBOLS ? tried.length : FOREST_TRIES;
  // Stage 11d candidates (multiPendant) get forest slots of their own, so
  // they never push an older candidate out of the forest tries: the layouts
  // tried are then a superset of before, and no sheet can get worse.
  const byCost = [...tried].sort((a, b) => layoutCost(a.layout) - layoutCost(b.layout));
  const ranked = n <= FOREST_ALL_SYMBOLS ? byCost
    : [...byCost.filter(t => !t.opts.multiPendant).slice(0, tries), ...byCost.filter(t => t.opts.multiPendant && !t.opts.stagger).slice(0, 2),
      ...byCost.filter(t => t.opts.stagger).slice(0, 2)];
  for (const t of ranked) {
    if (big || !forestCould(t.layout)) continue;
    const f = draw(t.opts);
    const fc = layoutCost(f), bc = layoutCost(best.layout);
    if (fc < bc || (fc === bc && best === t)) best = {layout: f, opts: t.opts, forest: true};
  }
  // the runners-up too: a variant tried on the chosen layout can lose there
  // and win on the next one (ttl-clock-module: noSelfPair only with `above`)
  // (small sheets: all of them, a layout there costs milliseconds; candidates
  // often tie, so the "next" one is arbitrary)
  const runnersUp = byCost.filter(t => t !== best && t.opts !== best.opts).slice(0, small ? Infinity : 2).map(t => t.opts);
  return {layout: best.layout, opts: best.forest ? best.opts : plain(best.opts), runnersUp};
}

// A layout's cost is the readability scorer's own defect count
// (scripts/schematic-readability.mjs), restricted to what a placement
// changes: crossings, parts whose every live pin is a label (islands),
// two-pin nets drawn only as labels (brokenPairs) and auto-named labels.
// A weighted proxy (labelled nets x3 + crossings) still made 7 drawings
// worse by the scorer's count; the same definitions cannot.
// Measured (ledger, stage 5b): defect-free 2249 -> 2327, total defects
// 1976 -> 1614, and no drawing worse by the scorer's count.
const CANDIDATES = [{above: true}, {noSource: true}, {noFace: true}, {noFlip: true},
  {above: true, noSource: true}, {above: true, noFace: true}, {above: true, nearEdge: true}]
  // every placement variant also with the box-facing rule of before stage 5e
  .flatMap(o => [o, {...o, shapeNoFace: true}]).concat([{shapeNoFace: true}, {pendant: true}, {above: true, pendant: true}, {shortFirst: true},
    {selfGroup: true}, {selfGroup: true, pendant: true}]) // stage 11k
  // Stage 7b: the candidates above are the layouts as they were (no flow);
  // flow is a variant of the plain and `above` layouts, preferred on a tie.
  .map(o => ({...o, noFlow: true}));
const FLOW_CANDIDATES = [{above: true}];
// Stage 11m: the cost IS the scorer's defect total (src/model/schematic-score.js),
// every class the corpus ratchet counts, text included. The hand-kept
// restatement below (layoutCostApprox) missed label text on copper, text on
// text, on bodies and on leaders, so a candidate the scorer rated better
// could lose (pc106: 4 against the chosen 5).
let exactCost = true;
function sameOpts(a, b) {
  const ka = Object.keys(a).filter(k => a[k]), kb = Object.keys(b).filter(k => b[k]);
  return ka.length === kb.length && ka.every(k => b[k] === a[k]);
}
function layoutCost(r) {
  if (r._cost != null) return r._cost;
  if (!exactCost) return layoutCostApprox(r);
  const m = scoreSchematic(r);
  const n = DEFECT_KEYS.reduce((a, k) => a + (m[k] || 0), 0);
  Object.defineProperty(r, '_cost', {value: n, enumerable: false});
  return n;
}
function layoutCostApprox(r) {
  const wireSegs = [];
  for (const w of r.wires) {
    const segs = w.segments || [[{x: w.trunk.x, y: w.trunk.y1}, {x: w.trunk.x, y: w.trunk.y2}], ...(w.stubs || [])];
    for (const seg of segs) for (let i = 0; i + 1 < seg.length; i++) wireSegs.push({net: w.netId, a: seg[i], b: seg[i + 1]});
  }
  const byNet = new Map();
  for (const sg of wireSegs) {
    if (!byNet.has(sg.net)) byNet.set(sg.net, []);
    byNet.get(sg.net).push(sg);
  }
  const onSeg = (p, sg) => {
    const t = 0.5;
    if (p.x < Math.min(sg.a.x, sg.b.x) - t || p.x > Math.max(sg.a.x, sg.b.x) + t) return false;
    if (p.y < Math.min(sg.a.y, sg.b.y) - t || p.y > Math.max(sg.a.y, sg.b.y) + t) return false;
    return Math.abs(sg.a.y - sg.b.y) < t || Math.abs(sg.a.x - sg.b.x) < t;
  };
  const hasCopper = (p) => (byNet.get(p.netId) || []).some(sg => onSeg(p, sg));
  const pinsByNet = new Map();
  for (const sym of r.symbols) for (const p of sym.pins || []) {
    if (!p.netId) continue;
    if (!pinsByNet.has(p.netId)) pinsByNet.set(p.netId, []);
    pinsByNet.get(p.netId).push(p);
  }
  const portNets = new Set(r.netLabels.filter(l => l.port).map(l => l.netId));
  const labelled = new Set(r.netLabels.map(l => l.netId));
  let n = drawnCrossings(r, wireSegs);
  for (const sym of r.symbols) {
    const live = (sym.pins || []).filter(p => p.netId && !portNets.has(p.netId) && (pinsByNet.get(p.netId) || []).length >= 2);
    if (live.length && !live.some(hasCopper)) n++;
  }
  // supply nets, as the scorer has them: a power part's pin (a vsource's
  // too, even a signal source's), or drawn as ports somewhere
  const powerNets = new Set(portNets);
  for (const sym of r.symbols) if (['vcc', 'gnd', 'vsource'].includes(sym.kind)) for (const p of sym.pins || []) if (p.netId) powerNets.add(p.netId);
  for (const [net, pins] of pinsByNet) {
    if (powerNets.has(net)) continue;
    if (pins.length === 2 && labelled.has(net) && !(byNet.get(net) || []).length) n++;
  }
  for (const l of r.netLabels) if (/^N\d+$/.test(l.text)) n++;
  // a part name with no clear spot sits on a wire (the scorer's textOnCopper)
  for (const sym of r.symbols) if (sym._nameStuck) n++;
  // rail labels: a supply net labelled as text instead of a port glyph
  for (const l of r.netLabels) if (powerNets.has(l.netId) && !l.port) n++;
  // a leader ending beside another net's wire reads as running into it
  // (the scorer's leaderEndNear; forest labels made it a placement matter)
  for (const l of r.netLabels) {
    const near = (sg) => l.x2 >= Math.min(sg.a.x, sg.b.x) - 6 && l.x2 <= Math.max(sg.a.x, sg.b.x) + 6 &&
      l.y2 >= Math.min(sg.a.y, sg.b.y) - 6 && l.y2 <= Math.max(sg.a.y, sg.b.y) + 6;
    if (wireSegs.some(sg => sg.net !== l.netId && near(sg))) n++;
  }
  Object.defineProperty(r, '_cost', {value: n, enumerable: false});
  return n;
}

// Proper X crossings between different nets' wires, as the scorer counts
// them: a horizontal and a vertical segment meeting strictly inside both.
function drawnCrossings(r, wireSegs) {
  if (!wireSegs) {
    wireSegs = [];
    for (const w of r.wires) {
      const segs = w.segments || [[{x: w.trunk.x, y: w.trunk.y1}, {x: w.trunk.x, y: w.trunk.y2}], ...(w.stubs || [])];
      for (const seg of segs) for (let i = 0; i + 1 < seg.length; i++) wireSegs.push({net: w.netId, a: seg[i], b: seg[i + 1]});
    }
  }
  const h = wireSegs.filter(sg => sg.a.y === sg.b.y && sg.a.x !== sg.b.x);
  const v = wireSegs.filter(sg => sg.a.x === sg.b.x && sg.a.y !== sg.b.y);
  let n = 0;
  for (const a of h) for (const b of v) {
    if (a.net === b.net) continue;
    const x = b.a.x, y = a.a.y;
    if (x > Math.min(a.a.x, a.b.x) && x < Math.max(a.a.x, a.b.x) &&
        y > Math.min(b.a.y, b.b.y) && y < Math.max(b.a.y, b.b.y)) n++;
  }
  return n;
}

// Channel routing, second half: a gap whose nets found no free track is
// WIDENED and the sheet laid out again. Every column right of it moves; the
// layout is otherwise unchanged. The second layout is kept only if fewer
// nets fall back to labels.
// layouts drawn so far (a load-independent measure of a projection's work)
export let layoutCount = 0;
export let routeCount = 0;
function layoutWithWidening(parts, nets, opts, routes) {
  // the options a drawing was laid out with, for probes (not enumerable)
  const tag = (r) => (Object.defineProperty(r, '_layoutOpts', {value: opts, enumerable: false, configurable: true}), r);
  layoutCount++;
  return tag(layoutWithWideningOnce(parts, nets, opts, routes));
}
function layoutWithWideningOnce(parts, nets, opts, routes) {
  const first = projectOnce(parts, nets, new Map(), opts, routes);
  const starved = first.starvedGaps;
  delete first.starvedGaps;
  // Cells have fixed channels. Widening the original hub columns would
  // repeat the same placement with unrelated trunk positions.
  if (!starved.size || opts.machineGrid) return first;
  const extra = new Map([...starved].map(([g, n]) => [g, Math.min(GAP_WIDEN_MAX, n * GAP_WIDEN_PER_NET)]));
  const second = projectOnce(parts, nets, extra, opts, routes);
  delete second.starvedGaps;
  return second.collisionRoutedNets.length < first.collisionRoutedNets.length ? second : first;
}

// Reference designators for parts whose id is only `<kind>_<n>`
// (resistor_11, npn_5): the schematic shows R2, Q1 as people draw them;
// an authored id (rpu_scl, osc) or declared name stays. Owner ruling
// 2026-12-23. Numbered per prefix in the order of the id's number, so a
// part keeps its designator when others move; a designator some part
// already uses as its name is skipped. The data model keeps the ids.
const DESIGNATOR_PREFIX = [
  [/^(varicap|diode|led|rgb_led|zener|schottky|photodiode|laser_diode)/, 'D'],
  [/^(resistor|potentiometer|trimpot|ldr|ntc|ptc|thermistor|varistor|rheostat)/, 'R'],
  [/(^|_)cap(acitor)?$|^capacitor/, 'C'], [/(^|_)(inductor|coil|choke)$|^inductor/, 'L'],
  [/^(npn|pnp|nmos|pmos|nfet|pfet|mosfet|jfet|igbt|darlington|phototransistor)/, 'Q'],
  [/^(button|switch|slide_switch|dip_switch|toggle|reed|tilt|pushbutton)/, 'SW'],
  [/^(vsource|voltage_source|dc_source|ac_source)$/, 'V'], [/^(isource|current_source)$/, 'I'],
  [/^(battery|cell|solar_cell)$/, 'BT'], [/^(piezo|buzzer|speaker|earphone)$/, 'LS'], [/^relay/, 'K'],
  [/^(crystal|resonator)/, 'Y'], [/^fuse/, 'F'], [/motor$/, 'M'], [/^transformer/, 'T'],
  [/^(microphone|mic)$/, 'MK'], [/^antenna$/, 'AE'],
  [/^(\d|timer|gate_|decade|counter|lm\d|ne\d|cd4|opamp|op_amp|comparator|regulator|ic_|mcu|dff)/, 'U'],
];
// instruments and ports are not parts of the circuit's bill of materials
const NO_DESIGNATOR = /^(voltmeter|ammeter|analog_meter|oscilloscope|function_gen|field_probe|light_path|gnd|vcc|earth|breadboard|meter)$/;
const prefixOf = (p) => DESIGNATOR_PREFIX.find(([re]) => re.test(p.kind))?.[1] ??
  ((p.terminals?.length ?? 0) >= 3 && !NO_DESIGNATOR.test(p.kind) ? 'U' : null);
const PIN_SHORT = {
  555: {trigger: 'TRIG', threshold: 'THR', discharge: 'DIS', control: 'CV', output: 'OUT', reset: 'RESET', vcc: 'VCC', gnd: 'GND'},
};
export function designatorsFor(parts) {
  const shown = new Map();
  const taken = new Set();
  const generic = [];
  for (const p of parts) {
    // generic: `<kind>_<n>`, the kind as the file names it (timer_555 is
    // the engine's 555, battery its vsource)
    const m = !p.declName && !NO_DESIGNATOR.test(p.kind) && String(p.id).match(/^(.*)_(\d+)$/);
    if (m && (m[1] === p.kind || prefixOf({kind: m[1]}))) generic.push({p, n: Number(m[2])});
    else { shown.set(p.id, p.declName || p.id); taken.add(String(p.declName || p.id).toUpperCase()); }
  }
  const next = new Map();
  for (const {p} of generic.sort((a, b) => a.n - b.n || String(a.p.id).localeCompare(String(b.p.id)))) {
    const pre = prefixOf(p);
    if (!pre) { shown.set(p.id, p.id); continue; }
    let k = next.get(pre) ?? 1;
    while (taken.has(`${pre}${k}`)) k++;
    shown.set(p.id, `${pre}${k}`); taken.add(`${pre}${k}`); next.set(pre, k + 1);
  }
  return shown;
}

// These options act only before routing. Any other option (including
// a new option) distinguishes routes until it has been checked here.
const PLACEMENT_ONLY = new Set([
  'above', 'noSource', 'noFace', 'noFlip', 'nearEdge', 'shapeNoFace', 'noFlow',
  'pendant', 'multiPendant', 'stagger', 'bank', 'growShift', 'pairFirst',
  'noDivider', 'selfGroup', 'noSelfPair', 'shuntSwap', 'stackSide', 'upright',
  'idioms', 'idiomCluster', 'railChains', 'pipeline', 'stageChain',
]);
// Bound both the number of retained drawings and the total size of
// their keys. Small sheets do not pay to serialize every candidate.
const ROUTE_LIMIT = 192;
const ROUTE_KEY_CHARS = 4 * 1024 * 1024;
export const denseDrawing = symbols => symbols.reduce((n, s) => n + s.pins.length, 0) > 52;

function projectOnce(parts, nets, gapExtra, opts = {}, routes) {
  // What a variant could change on this sheet, so bestFlatLayout tries only
  // those (stage 11n: each extra layout costs a second on a 50-part sheet).
  const flags = {bank: false, staggerable: false, selfPaired: false, selfHub: false, treeRetried: false, shuntSwappable: false, deferSortable: false, idioms: false, stackable: false, levelCrossed: false};
  // x of column c on the grid, plus every widening at or before it.
  const colX = (c) => {
    let x = MARGIN_X + c * COL_W;
    for (const [g, w] of gapExtra) if (g <= c) x += w;
    return x;
  };
  const gapWidth = (g) => COL_W + (gapExtra.get(g) ?? 0);
  const gapCenterOf = (g) => colX(g) - gapWidth(g) / 2;
  // stage 11s: an optical path names its emitter and receiver and has no
  // leads; it is drawn as an arrow between them (opticalLinks), not a box
  const partIds = new Set(parts.map(p => p.id));
  const opticalLinks = parts.filter(p => p.kind === 'light_path' && partIds.has(p.params?.from) && partIds.has(p.params?.to))
    .map(p => ({id: p.id, from: p.params.from, to: p.params.to, medium: p.params.medium ?? null}));
  const linkIds = new Set(opticalLinks.map(l => l.id));
  const electrical = parts.filter(p => p.kind !== 'breadboard' && p.kind !== 'meter' && !linkIds.has(p.id));
  const partById = new Map(electrical.map(p => [p.id, p]));
  const designators = designatorOverride ?? designatorsFor(electrical);
  const shownName = (p) => designators.get(p.id) ?? p.declName ?? p.id;

  // part → its nets, net → its member pins (only for known parts)
  const partNets = new Map(electrical.map(p => [p.id, new Set()]));
  const netPins = new Map();
  for (const net of nets) {
    const pins = net.terminals.filter(t => partById.has(t.part));
    if (pins.length === 0) continue;
    netPins.set(net.id, pins);
    for (const t of pins) partNets.get(t.part).add(net.id);
  }

  // Rank by BFS from sources through shared nets.
  const rank = new Map();
  const queue = [];
  for (const p of electrical) {
    if (SOURCE_KINDS.has(p.kind)) { rank.set(p.id, 0); queue.push(p.id); }
  }
  while (queue.length > 0) {
    const id = queue.shift();
    for (const netId of partNets.get(id) ?? []) {
      for (const t of netPins.get(netId) ?? []) {
        if (!rank.has(t.part)) {
          rank.set(t.part, (rank.get(id) ?? 0) + 1);
          queue.push(t.part);
        }
      }
    }
  }
  let maxRank = 0;
  for (const r of rank.values()) maxRank = Math.max(maxRank, r);
  for (const p of electrical) {
    if (!rank.has(p.id)) rank.set(p.id, maxRank + 1); // disconnected: far right
  }

  // Columns, rows within column ordered by (barycenter of neighbours, id).
  const cols = new Map();
  for (const p of electrical) {
    if (PORT_KINDS.has(p.kind)) continue;
    const c = rank.get(p.id);
    if (!cols.has(c)) cols.set(c, []);
    cols.get(c).push(p);
  }

  // A part's DECLARED terminal list and the RESOLVED NETS are two different
  // truths about the same part, and in the shipped corpus they disagree. A
  // seated MCU ships `terminals: ["pb0"]` — only the terminal an explicit wire
  // names — while its `seat.leadMap` drops 28 leads into breadboard holes, so
  // the strips resolve nets that attribute `vcc`, `avcc` and `gnd` to that same
  // part. Drawing the declared list alone renders an ATtiny88 as a one-pin
  // symbol with no supply and no ground, which is a teaching falsehood: the
  // chip is powered, and the drawing says it is not.
  //
  // Measured before this union existed: 763 connected terminals across 365 of
  // 2,098 shipped circuits had no drawn pin. The correspondence gate could not
  // see it, because it restricts the SOLVER side of the comparison to terminals
  // the projection chose to draw — so a terminal the projection omits leaves
  // both sides of the equation at once and the gate stays green. That is the
  // same shape of blind spot as the two already recorded in the audit.
  const netTerms = new Map(electrical.map(p => [p.id, new Map()]));
  for (const pins of netPins.values()) {
    for (const t of pins) {
      const m = netTerms.get(t.part);
      const lc = String(t.terminal).toLowerCase();
      if (m && !m.has(lc)) m.set(lc, t.terminal);
    }
  }
  const declaredAndWired = p => {
    // A part may declare one terminal in two spellings (STC12/15 port pins
    // as P0.0 and p0.0, board-sidecar case); nets match them case-blind
    // (findPinNet), so both drew as pins of the same net and the MCU box
    // stood twice its height (60-retro-console: every port pin doubled).
    // Keep the first spelling of each.
    const all = [];
    const seen = new Set();
    for (const n of p.terminals ?? []) {
      const lc = String(n).toLowerCase();
      if (!seen.has(lc)) { seen.add(lc); all.push(n); }
    }
    for (const [lc, name] of netTerms.get(p.id) ?? []) {
      if (!seen.has(lc)) { seen.add(lc); all.push(name); }
    }
    return all;
  };
  const connectedTerms = p => {
    const all = declaredAndWired(p);
    const used = all.filter(name => {
      const netId = findPinNet(nets, p.id, name);
      return netId && (netPins.get(netId) ?? []).length >= 2;
    });
    return used.length ? used : all.slice(0, 2);
  };
  // Proximity to a stroke cannot tell a relay winding from a contact.
  // Show the unused throw when the other four pins are wired. Fully
  // wired relays retain the labelled five-pin layout used in reference
  // drawings. Coil-only and nonstandard connections keep their boxes.
  const partShape = p => {
    const art = shapeFor(p.kind, p.params ?? {});
    if (p.kind !== 'relay') return art;
    const pins = connectedTerms(p).map(t => String(t).toLowerCase());
    return !opts.noRelayArt && pins.length === 4 && pins.includes('coil_a') && pins.includes('coil_b')
      && pins.includes('com') && (pins.includes('no') || pins.includes('nc')) ? art : null;
  };
  // art anchors bind only where they cover every connected terminal: a
  // dual op-amp with both sections wired keeps the labelled box, and must
  // keep the box's pin-side planning too (lab-2bit-adc 0 -> 2 crossings)
  const boundAnchors = (p) => {
    const a = partShape(p)?.anchors;
    return a && connectedTerms(p).every(t => a[String(t).toLowerCase()]) ? a : null;
  };

  // A generic box splits its pins in terminal order, first half left. The
  // hub may instead get an explicit side and row per pin (pinSides), chosen
  // so each pin faces the parts it connects to.
  const pinSides = new Map(); // partId -> Map(terminal -> {side, index}), plus .perSide
  const boxPerSide = (p, terms = connectedTerms(p)) => pinSides.get(p.id)?.perSide ?? Math.ceil(terms.length / 2);
  const boxSlot = (p, name, i, terms) => {
    const own = pinSides.get(p.id);
    const perSide = boxPerSide(p, terms);
    if (own?.has(name)) { const {side, index} = own.get(name); return {side, offset: index - (perSide - 1) / 2}; }
    return {side: i < perSide ? 'left' : 'right', offset: (i % perSide) - (perSide - 1) / 2};
  };
  const isSupplyLike = (netId) => (netPins.get(netId) ?? []).some(t =>
    ['gnd', 'vcc'].includes(partById.get(t.part)?.kind) || /^(gnd|vcc|5v|3v3|vdd|vss)$/i.test(t.terminal));
  // nets that carry a shunt: a two-lead part with its other lead on a supply
  // (built on first use: isSupplyLike is defined further down)
  let shuntSet = null, bankSet = null;
  const shuntNets = {has: (n) => (shuntSet ??= (() => {
    const out = new Set();
    for (const p of electrical) {
      if (PORT_KINDS.has(p.kind)) continue;
      const ts = connectedTerms(p);
      if (ts.length !== 2) continue;
      const ns = ts.map(t => findPinNet(nets, p.id, t));
      const sup = ns.filter(x => x && isSupplyLike(x));
      if (sup.length === 1) { const sig = ns.find(x => x && !isSupplyLike(x)); if (sig) out.add(sig); }
    }
    return out;
  })()).has(n)};
  // Stage 11n: a bank (every signal pin of the part carries a shunt: a DIP
  // switch whose other side is all VCC) is planned at twice its height, so
  // the column leaves it room to put its pins 36 px apart.
  const bankParts = () => (bankSet ??= (() => {
    const out = new Set();
    for (const p of electrical) {
      if (PORT_KINDS.has(p.kind) || boundAnchors(p)) continue;
      const ts = connectedTerms(p);
      if (ts.length < 3) continue;
      const sig = ts.map(t => findPinNet(nets, p.id, t)).filter(x => x && !isSupplyLike(x));
      if (sig.length >= 2 && sig.every(x => shuntNets.has(x))) out.add(p.id);
    }
    return out;
  })());
  const bankStep = opts.wideBank ? 3 : 2;
  const bankPre = {has: (id) => !!opts.bank && bankParts().has(id)};
  const halfHeight = p => {
    const perSide = Math.max(1, bankPre.has(p.id) && !pinSides.has(p.id) ? bankStep * (boxPerSide(p) - 1) + 1 : boxPerSide(p));
    return Math.max(20, ((perSide - 1) * PIN_PITCH) / 2 + 16);
  };
  const rowOf = new Map();
  const layoutCol = new Map();
  const flipped = new Set(); // two-terminal parts drawn right-to-left
  let hubPlaced = false;
  const hubPinY = new Map(); // netId -> {y, hub}: the hub's pin row on that net
  // A graph rank can contain dozens of parallel LEDs, bus devices or display
  // segments. One unbounded rank column produced 390×3356 schematics which
  // looked empty at fit scale and were impractical to pan. Preserve rank
  // order, but wrap large ranks into adjacent visual columns.
  // Eight also matches common 8-bit buses/LED banks, keeping one logical
  // bank in one column instead of splitting it 6+2 and making unrelated
  // horizontal nets appear as a daisy chain.
  const maxRows = Math.max(8, Math.ceil(Math.sqrt(Math.max(1, electrical.length) * 1.5)));
  let nextLayoutCol = 0;
  for (const c of [...cols.keys()].sort((a, b) => a - b)) {
    const members = cols.get(c);
    const bary = (p) => {
      let sum = 0, n = 0;
      for (const netId of partNets.get(p.id)) {
        for (const t of netPins.get(netId)) {
          if (t.part !== p.id && rowOf.has(t.part)) { sum += rowOf.get(t.part); n++; }
        }
      }
      return n > 0 ? sum / n : Number.POSITIVE_INFINITY;
    };
    members.sort((a, b) => (bary(a) - bary(b)) || a.id.localeCompare(b.id));
    let subcol = 0;
    let rowsInSubcol = 0;
    let subcolHeight = 0;
    for (const p of members) {
      const itemHeight = halfHeight(p) * 2 + SYMBOL_GAP_Y;
      if (rowsInSubcol > 0 && (rowsInSubcol >= maxRows || subcolHeight + itemHeight > 820)) {
        subcol++;
        rowsInSubcol = 0;
        subcolHeight = 0;
      }
      layoutCol.set(p.id, nextLayoutCol + subcol);
      rowOf.set(p.id, rowsInSubcol++);
      subcolHeight += itemHeight;
    }
    nextLayoutCol += subcol + 1;
  }

  // A fixed 110px row only works for two-pin parts. A DIP with twenty
  // connected pins is roughly 180px tall, so neighbouring packages used to
  // overlap before routing even began. Pack each visual column using the
  // actual connected-pin height instead.
  const yOf = new Map();
  const visualCols = new Map();
  for (const p of electrical) {
    const col = layoutCol.get(p.id);
    if (!visualCols.has(col)) visualCols.set(col, []);
    visualCols.get(col).push(p);
  }
  for (const members of visualCols.values()) {
    members.sort((a, b) => rowOf.get(a.id) - rowOf.get(b.id));
    let cursor = MARGIN_Y;
    for (const p of members) {
      const half = halfHeight(p);
      yOf.set(p.id, cursor + half);
      cursor += half * 2 + SYMBOL_GAP_Y;
    }
  }

  // The hub's pins face their parts. Sub-circuits hanging off the hub (parts
  // joined to each other by signal nets, not through the hub) keep all their
  // hub pins on ONE side, largest first onto the emptier side; a supply pin
  // goes top (VCC) or bottom (GND) of the emptier side, where its port glyph
  // points away from the box. Within a side, original terminal order.
  const assignHubSides = (h, terms) => {
    const supplyOf = (netId) => {
      const pins = netPins.get(netId) ?? [];
      if (pins.some(t => partById.get(t.part)?.kind === 'gnd' || /^(gnd\d*|vss)$/i.test(t.terminal))) return 'gnd';
      if (pins.some(t => partById.get(t.part)?.kind === 'vcc' || /^(vcc|vdd|5v|3v3)$/i.test(t.terminal))) return 'vcc';
      // A battery's + rail is the supply too: its pin belongs on top, with
      // the source hanging off it, not inside a signal group.
      const src = (t) => SOURCE_KINDS.has(partById.get(t.part)?.kind) || partById.get(t.part)?.kind === 'battery';
      if (pins.some(t => src(t) && /^(pos|plus|\+|p)$/i.test(t.terminal))) return 'vcc';
      if (pins.some(t => src(t) && /^(neg|minus|-|n)$/i.test(t.terminal))) return 'gnd';
      return null;
    };
    const comp = new Map();
    const signalNeighbours = (id) => {
      const out = [];
      for (const netId of partNets.get(id) ?? []) {
        if (supplyOf(netId)) continue;
        for (const t of netPins.get(netId) ?? []) if (t.part !== id && t.part !== h.id) out.push(t.part);
      }
      return out;
    };
    for (const p of electrical) {
      if (p.id === h.id || comp.has(p.id) || PORT_KINDS.has(p.kind)) continue;
      const stack = [p.id]; comp.set(p.id, p.id);
      while (stack.length) for (const n of signalNeighbours(stack.pop())) {
        if (!comp.has(n) && !PORT_KINDS.has(partById.get(n)?.kind)) { comp.set(n, p.id); stack.push(n); }
      }
    }
    const groups = new Map(); // key -> terms
    const vcc = [], gnd = [];
    // Which parts each pin leads to: inside one group (one connected
    // sub-circuit) a pin's partners decide its run, so two displays sharing
    // their row nets still get their own column pins side by side
    // (60-retro-console: dis2's col0..2 sat at the box's bottom, dis2 at the
    // top, in MCU terminal order).
    const partnersOf = new Map(), signatureRank = new Map();
    terms.forEach(name => {
      const netId = findPinNet(nets, h.id, name);
      const sig = [...new Set((netPins.get(netId) ?? []).filter(t => t.part !== h.id).map(t => t.part))].sort().join('+');
      partnersOf.set(name, sig);
      if (!signatureRank.has(sig)) signatureRank.set(sig, signatureRank.size);
    });
    terms.forEach(name => {
      const netId = findPinNet(nets, h.id, name);
      const sup = netId ? supplyOf(netId) : null;
      if (sup === 'vcc') { vcc.push(name); return; }
      if (sup === 'gnd') { gnd.push(name); return; }
      const other = (netPins.get(netId) ?? []).find(t => t.part !== h.id && comp.has(t.part));
      // Stage 11k candidate `selfGroup`: a net inside the package (3y driving
      // 4a and 4b) is one group, so its pins sit together on one side: one
      // short comb beside the box instead of a wire across the gate between
      // them (pc93 2 -> 0). As a default it cost lab-nand-code-lock 2
      // crossings, so it is judged per sheet.
      const ownNet = !other && (netPins.get(netId) ?? []).length >= 2
        && (netPins.get(netId) ?? []).every(t => t.part === h.id);
      if (ownNet) flags.selfHub = true;
      const own = ownNet && opts.selfGroup;
      const key = other ? comp.get(other.part) : own ? `self:${netId}` : `pin:${name}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(name);
    });
    // A row of independent resistor/LED outputs belongs together. The
    // normal balance rule can push the last one across the controller.
    // Leave shared data lines, multiplexed displays and inputs alone.
    const indicators = [];
    if (!opts.noFlow && groups.size > FLOW_SLACK + 1) {
      const kinds = new Map();
      for (const [id, root] of comp) {
        if (!kinds.has(root)) kinds.set(root, []);
        kinds.get(root).push(partById.get(id)?.kind);
      }
      for (const [root, names] of groups) {
        const branch = kinds.get(root);
        if (names.length === 1 && branch?.length === 2 && branch.includes('led') &&
            branch.includes('resistor')) indicators.push(names);
      }
    }
    const bank = indicators.length > FLOW_SLACK + 1 && indicators.length <= 8;
    const left = [], right = [];
    const order = [...groups.values()].sort((a, b) => b.length - a.length || terms.indexOf(a[0]) - terms.indexOf(b[0]));
    // Stage 7b, signal flow: inputs come in on the left, outputs leave on
    // the right, as people draw an MCU (01-blink: LED and resistor to the
    // right of D13, supply pins on the left). A group leans by the parts it
    // reaches; an even or unknown group takes the emptier side, the right
    // on a tie. A side may run at most FLOW_SLACK pins ahead of the other.
    const lean = (g) => {
      const roots = new Set();
      for (const name of g) {
        for (const t of netPins.get(findPinNet(nets, h.id, name)) ?? []) if (t.part !== h.id && comp.has(t.part)) roots.add(comp.get(t.part));
      }
      let n = 0;
      for (const [id, root] of comp) {
        if (!roots.has(root)) continue;
        const k = partById.get(id)?.kind;
        if (OUTPUT_KINDS.has(k)) n++;
        else if (INPUT_KINDS.has(k)) n--;
      }
      return Math.sign(n);
    };
    // With one control bus and a bank of indicators, the unclassified
    // bus otherwise wins the first tie on the right, between two outputs.
    const singleBus = bank && opts.indicatorBank && groups.size === indicators.length + 1;
    for (const g of order) {
      const want = opts.noFlow ? 0 : lean(g);
      const emptier = left.length < right.length ? left : right;
      let side = want > 0 ? right : want < 0 ? left : emptier;
      const other = side === left ? right : left;
      if (bank && opts.indicatorBank && indicators.includes(g)) side = right;
      else if (singleBus && g.length > 1 && want === 0) side = left;
      else if (side.length > other.length + FLOW_SLACK) side = other;
      if (opts.noFlow) side = left.length <= right.length ? left : right;
      side.push(...g);
    }
    if (bank) {
      const n = indicators.filter(g => right.includes(g[0])).length;
      if (n > 0 && n < indicators.length) flags.splitIndicators = true;
      if (n === indicators.length) flags.groupedIndicators = true;
    }
    const byTerm = (a, b) => terms.indexOf(a) - terms.indexOf(b);
    // keep each side in original order, groups contiguous by first terminal
    // Stage 11x candidate `farFirst`: inside a group, pins whose partner is
    // also reached through many of the group's other partners (a display's
    // common lines, wired straight to the MCU while its segment lines go
    // through a column of resistors) lead the run: their wires pass over
    // the resistor column instead of crossing its trunks (76-multimeter's
    // com0..com2 were labels). `touch` counts those other partners.
    const touch = new Map();
    for (const g of groups.values()) {
      const direct = new Set(g.flatMap(name => partnersOf.get(name).split('+')).filter(Boolean));
      for (const name of g) {
        const mine = partnersOf.get(name).split('+').filter(Boolean);
        const via = new Set();
        for (const id of mine) for (const n of signalNeighbours(id)) if (direct.has(n) && !mine.includes(n)) via.add(n);
        touch.set(name, via.size);
      }
    }
    if ([...groups.values()].some(g => new Set(g.map(name => touch.get(name))).size > 1 && g.some(name => touch.get(name) > 1))) flags.farFirst = true;
    const far = (a, b) => opts.farFirst ? touch.get(b) - touch.get(a) : 0;
    const sortSide = (side) => {
      const gs = order.filter(g => side.includes(g[0])).sort((a, b) => byTerm(a[0], b[0]));
      const byPartner = (a, b) => far(a, b) || signatureRank.get(partnersOf.get(a)) - signatureRank.get(partnersOf.get(b)) || byTerm(a, b);
      return gs.map(g => [...g].sort(byPartner)).flat();
    };
    const L = sortSide(left), R = sortSide(right);
    // A complete parallel display reads in bit order. The 595 package
    // starts at QB and wraps round to QA on the opposite edge.
    if (singleBus && R.length === 8 && R.every(name => /^q[a-h]$/.test(name))) R.sort();
    for (const name of vcc) (L.length <= R.length ? L : R).unshift(name);
    for (const name of gnd) (L.length <= R.length ? L : R).push(name);
    // Facing pin names share one row of the box: at the smallest pin-name
    // size a row holds 16 characters (see pinNameSize). A pair longer than
    // that (555: threshold + discharge) moves the right one down a row.
    for (let i = 0; i < Math.min(L.length, R.length); i++) {
      if (L[i] != null && R[i] != null && String(L[i]).length + String(R[i]).length > 16) R.splice(i, 0, null);
    }
    const m = new Map();
    L.forEach((name, index) => { if (name != null) m.set(name, {side: 'left', index}); });
    R.forEach((name, index) => { if (name != null) m.set(name, {side: 'right', index}); });
    m.perSide = Math.max(1, L.length, R.length);
    pinSides.set(h.id, m);
  };

  // Implicit ground: if there is no explicit GND post, the negative terminal
  // of the first voltage source is the reference node. The schematic must show
  // that fact instead of silently dropping the ground symbol.
  const hasExplicitGround = electrical.some(p => p.kind === 'gnd');
  let implicitGroundNetId = null;
  if (!hasExplicitGround) {
    for (const net of nets) {
      if (net.terminals.some(t => t.terminal === 'neg' &&
          electrical.some(p => p.id === t.part && p.kind === 'vsource'))) {
        implicitGroundNetId = net.id;
        break;
      }
    }
  }

  // A DC source's + terminal is a supply rail, drawn as ports named for its
  // voltage (+9V), as its - terminal already is ground. A battery-powered
  // bench without a VCC post drew its rail as N08 labels: 25 sheets, 407
  // defects (lab-astable-blinker). Not an AC or signal source: its +
  // terminal is a signal.
  const sourceRailName = (netId) => {
    // A + net joining the source to ONE part is a wire, not a rail: a
    // battery-LED loop is drawn as a loop (golden 47-battery-led).
    if ((netPins.get(netId) ?? []).length < 3) return null;
    for (const t of netPins.get(netId) ?? []) {
      const part = partById.get(t.part);
      if (!part || !['vsource', 'battery'].includes(part.kind)) continue;
      if (!/^(pos|plus|\+|p)$/i.test(t.terminal)) continue;
      const wave = part.params?.wave;
      let v = Number(part.params?.volts);
      // A piecewise-linear source that rises and holds its peak is a power-on
      // ramp, i.e. a supply (school-miniorgan: 0 -> 9 V in 10 us); one that
      // falls back is a signal (lab-phase-shift).
      if (wave === 'spice-pwl') {
        const pts = part.params?.points ?? [];
        const last = Number(pts.at(-1)?.[1]);
        if (!(last > 0) || pts.some(q => Number(q[1]) > last)) continue;
        v = last;
      } else if (wave && wave !== 'dc') continue;
      return Number.isFinite(v) && v > 0 ? `+${v}V` : 'VCC';
    }
    return null;
  };
  const supplyKindOf = (netId) => {
    if (netId === implicitGroundNetId) return 'gnd';
    const terms = netPins.get(netId) || [];
    if (terms.some(t => partById.get(t.part)?.kind === 'gnd' || /^gnd$/i.test(t.terminal))) return 'gnd';
    if (terms.some(t => partById.get(t.part)?.kind === 'vcc' || /^(vcc|5v|3v3)$/i.test(t.terminal))) return 'vcc';
    if (sourceRailName(netId)) return 'vcc';
    return null;
  };
  const isSupplyNet = (netId) => supplyKindOf(netId) !== null;

  // Stage 11x-idioms (PLAN task 5): with the idiom templates on, an op-amp
  // stage (the unit, its feedback resistor, its input or ground resistor)
  // is seated in the grid as ONE cluster: the unit's slot reaches up over
  // the feedback row, and the two resistors take their template places
  // beside it instead of slots of their own. The stage 11t template below
  // then finds its room on a crowded sheet too (lab-opamp-gain: u1A had
  // it, u1B collided at every offset). A candidate of its own
  // (`idiomCluster`, tried in projectChosen after the plain templates).
  const clusterOf = new Map(); // member id -> {u, members: Map(id -> {dx, dy})}
  const idiomUnits = new Set(); // op-amp units of any idiom (see the hub's pin sides)
  if (opts.idioms && opts.idiomCluster && !opts.machineSweep) {
    for (const {idiom, roles} of findIdioms(electrical, nets, supplyKindOf)) {
      if (['inverting', 'noninverting', 'follower', 'comparator'].includes(idiom)) idiomUnits.add(roles.u);
      if (idiom === 'comparator') {
        // the reference divider stands beside the input it feeds (the
        // template's first spot, see 'divider' below), the tap level with it
        const u = partById.get(roles.u), t = partById.get(roles.top), b = partById.get(roles.bot);
        const a = u && boundAnchors(u);
        if (!a || !t || !b || [u, t, b].some(p => clusterOf.has(p.id))) continue;
        if (connectedTerms(t).length !== 2 || connectedTerms(b).length !== 2) continue;
        const tap = findPinNet(nets, t.id, connectedTerms(t).find(n => !isSupplyLike(findPinNet(nets, t.id, n))) ?? '');
        const fed = connectedTerms(u).find(n => findPinNet(nets, u.id, n) === tap);
        const q = fed && a[String(fed).toLowerCase()];
        if (!q || q.side !== 'left') continue;
        // (a mirrored unit has its inputs on the right: the divider follows)
        const c = {u: u.id, top: 0, mirror: true, members: new Map([[t.id, {dx: q.x - 40, dy: q.y - PIN_HALF}], [b.id, {dx: q.x - 40, dy: q.y + PIN_HALF}]])};
        for (const id of [u.id, t.id, b.id]) clusterOf.set(id, c);
        continue;
      }
      if (idiom !== 'inverting' && idiom !== 'noninverting') continue;
      const u = partById.get(roles.u), rf = partById.get(roles.rf), rx = partById.get(roles.rin ?? roles.rg);
      if (!u || !rf || !rx || [u, rf, rx].some(p => clusterOf.has(p.id))) continue;
      const a = boundAnchors(u);
      if (!a?.inn || !a?.out || connectedTerms(rf).length !== 2 || connectedTerms(rx).length !== 2) continue;
      // the template's own offsets (see 'inverting' below): the feedback
      // resistor over the triangle, the input resistor level with -, the
      // ground resistor continuing the feedback row
      const hasTop = connectedTerms(u).some(t => a[String(t).toLowerCase()]?.side === 'top');
      const fy = -(hasTop ? 60 : 40);
      const c = {u: u.id, top: -fy + 30, members: new Map([[rf.id, {dx: (a.inn.x + a.out.x) / 2, dy: fy}],
        [rx.id, idiom === 'inverting' ? {dx: a.inn.x - 20 - PIN_HALF, dy: a.inn.y} : {dx: a.inn.x - PIN_HALF, dy: fy}]])};
      for (const id of [u.id, rf.id, rx.id]) clusterOf.set(id, c);
    }
  }
  const xShift = new Map(); // id -> dx from its column (a cluster member)

  // Stage 12d, pipeline columns (candidate `pipeline`, see pipelineLayers):
  // columns by signal depth from the inputs replace the hub and spokes;
  // each column starts in its partners' order and the sweep below (stage
  // 9's row packing, without its column balance) lines the pins up.
  let piped = false;
  const pipeShunt = new Map(); // shunt -> its driver's terminal on its net
  {
    const placeable = electrical.filter(p => !PORT_KINDS.has(p.kind));
    const nT = (p) => connectedTerms(p).length;
    // stage 12e: a chain of transistor stages lays its columns the same way
    const chain = !opts.pipeline ? stageColumns(placeable, partNets, netPins, isSupplyLike, nT) : null;
    if (chain) { flags.stageChain = true; flags.stageChainIds = chain.chain; }
    const layers = opts.stageChain ? chain : pipelineLayers(placeable, partNets, netPins, isSupplyLike, nT);
    if (layers && !opts.stageChain) flags.pipeline = true;
    if (layers && (opts.pipeline || opts.stageChain)) {
      piped = true;
      for (const [id, q] of layers.driver) {
        const n = [...(partNets.get(id) ?? [])].find(x => !isSupplyLike(x));
        const t = (netPins.get(n) ?? []).find(x => x.part === q);
        if (t) pipeShunt.set(id, t);
      }
      // Two shunts on one driver pin would start at the same coordinates.
      // If neither can move beside the pin, both need a real packed row.
      const drivers = new Set(), shared = new Set();
      for (const pin of pipeShunt.values()) {
        if (drivers.has(pin)) shared.add(pin);
        drivers.add(pin);
      }
      for (const [id, pin] of pipeShunt) if (shared.has(pin)) pipeShunt.delete(id);
      const maxL = Math.max(...layers.values());
      for (const p of placeable) if (!layers.has(p.id)) layers.set(p.id, maxL + 1); // unreached: right of everything
      const byCol = new Map();
      for (const p of placeable) {
        const c = layers.get(p.id);
        if (!byCol.has(c)) byCol.set(c, []);
        byCol.get(c).push(p);
      }
      // a two-lead part turns its lead toward the earlier stage to the left
      // (led_zero's cathode toward the compare chip, as pc114's golden)
      for (const p of placeable) {
        const ts = connectedTerms(p);
        if (ts.length !== 2 || pipeShunt.has(p.id)) continue;
        const sideOf = (name, i) => boundAnchors(p)?.[String(name).toLowerCase()]?.side ?? (i === 0 ? 'left' : 'right');
        const reach = ts.map(name => {
          const n = findPinNet(nets, p.id, name);
          if (!n || isSupplyLike(n)) return null;
          const ls = (netPins.get(n) ?? []).filter(t => t.part !== p.id && layers.has(t.part) && !pipeShunt.has(t.part)).map(t => layers.get(t.part) - layers.get(p.id));
          return ls.length ? Math.min(...ls) : null;
        });
        const back = reach.findIndex(r => r !== null && r < 0);
        const fwd = reach.findIndex(r => r !== null && r > 0);
        const sides = ts.map(sideOf);
        // (stage 12e: a part across one stage, a feedback resistor from
        // collector to base, has its base lead left as the stage reads)
        const stagePin = (name, re) => (netPins.get(findPinNet(nets, p.id, name)) ?? []).some(t => STAGE_KINDS.has(partById.get(t.part)?.kind) && re.test(String(t.terminal)));
        const inLead = opts.stageChain && back < 0 && fwd < 0 ? ts.findIndex((name, i) => stagePin(name, STAGE_IN) && !stagePin(ts[1 - i], STAGE_IN) && stagePin(ts[1 - i], STAGE_OUT)) : -1;
        if ((back >= 0 && sides[back] === 'right') || (back < 0 && fwd >= 0 && sides[fwd] === 'left') || (inLead >= 0 && sides[inLead] === 'right')) flipped.add(p.id);
      }
      layoutCol.clear(); yOf.clear();
      for (const c of [...byCol.keys()].sort((a, b) => a - b)) {
        const bary = (p) => {
          let sum = 0, n = 0;
          for (const netId of partNets.get(p.id) ?? []) {
            if (isSupplyLike(netId)) continue;
            for (const t of netPins.get(netId) ?? []) if (t.part !== p.id && yOf.has(t.part)) { sum += yOf.get(t.part); n++; }
          }
          return n ? sum / n : Infinity;
        };
        const members = byCol.get(c).map(p => ({p, k: bary(p)})).sort((a, b) => (a.k - b.k) || a.p.id.localeCompare(b.p.id)).map(x => x.p);
        let cursor = MARGIN_Y;
        for (const p of members) {
          const h = halfHeight(p);
          layoutCol.set(p.id, c); yOf.set(p.id, cursor + h);
          cursor += 2 * h + SYMBOL_GAP_Y;
        }
      }
    }
  }

  // ── Placement by topology: hub and spokes ────────────────────────────────
  // Most shipped circuits are one MCU (or one big IC) with peripherals hung
  // off its pins. The rank grid above cannot spread that star: every
  // peripheral is one hop from the source, so they all land in one or two
  // columns and their wires cross the sheet. Here the hub sits in the
  // middle; each peripheral branch goes on the side of the hub pin it
  // connects to, at that pin's height, and a branch's deeper parts continue
  // outward in line with their parent, so a chain reads straight.
  // Supply nets do not join a branch (they are drawn as ports).
  {
    const placeable = electrical.filter(p => !PORT_KINDS.has(p.kind));
    const neighbours = (id) => {
      const out = new Set();
      for (const netId of partNets.get(id) ?? []) {
        if (isSupplyLike(netId)) continue;
        for (const t of netPins.get(netId) ?? []) {
          if (t.part !== id && !PORT_KINDS.has(partById.get(t.part)?.kind)) out.add(t.part);
        }
      }
      return out;
    };
    let hub = null;
    for (const p of placeable) {
      const n = connectedTerms(p).length;
      if (n < HUB_MIN_PINS || neighbours(p.id).size < HUB_MIN_NEIGHBOURS) continue;
      // Ties go to a source, then to the lower id: a battery loop is drawn
      // the textbook way, source on the left and the chain to its right.
      const src = SOURCE_KINDS.has(p.kind) || p.kind === 'battery';
      // Next tie-break: the part that declares more terminals (an Arduino
      // over a 4-pin I2C display wired to the same four nets).
      const decl = declaredAndWired(p).length;
      // Stage 7b: then a microcontroller -- the part a sheet is drawn
      // around and flows out of (55-oled-hello: a 4-pin OLED tied an Uno
      // on wired pins and won on its id, "OLED" < "uno1").
      const mcu = !opts.noFlow && MCU_KIND.test(p.kind);
      const better = !hub || n > hub.n || (n === hub.n && (src !== hub.src ? src
        : mcu !== hub.mcu ? mcu
        : decl !== hub.decl ? decl > hub.decl : p.id < hub.p.id));
      if (better) hub = {p, n, src, decl, mcu};
    }
    if (hub && !piped) {
      hubPlaced = true;
      const h = hub.p;
      const terms = connectedTerms(h);
      if (!hub.src && terms.length > 2 && !shapeFor(h.kind, h.params ?? {})) assignHubSides(h, terms);
      // a cluster whose resistor is the hub is drawn the old way
      if (clusterOf.has(h.id) && clusterOf.get(h.id).u !== h.id) {
        const c = clusterOf.get(h.id);
        for (const id of [c.u, ...c.members.keys()]) clusterOf.delete(id);
      }
      // a cluster's unit reaches up over its feedback row
      const topOf = (p) => (clusterOf.get(p.id)?.u === p.id ? Math.max(halfHeight(p), clusterOf.get(p.id).top) : halfHeight(p));
      const hubY = MARGIN_Y + topOf(h);
      const pinOf = new Map(); // net -> {side, y} of the hub's first pin on it
      // Stage 11x-idioms (cluster candidate): an op-amp idiom's unit as the
      // hub hangs its parts off the sides its art puts the pins on, OUT's
      // first (a follower's OUT and - share a net: its load goes right),
      // not off the generic box's halves (lab-led-threshold: the follower's
      // four loads stood left of it)
      const unitArt = opts.idiomCluster && idiomUnits.has(h.id) ? boundAnchors(h) : null;
      const artSide = (name) => { const a = unitArt?.[String(name).toLowerCase()]; return a && (a.side === 'left' || a.side === 'right') ? a : null; };
      const termOrder = terms.map((name, i) => [name, i]);
      if (unitArt) termOrder.sort((a, b) => (artSide(b[0])?.side === 'right') - (artSide(a[0])?.side === 'right'));
      termOrder.forEach(([name, i]) => {
        const netId = findPinNet(nets, h.id, name);
        if (!netId || pinOf.has(netId)) return;
        const slot = artSide(name) ? {side: artSide(name).side, offset: artSide(name).y / PIN_PITCH}
          : terms.length <= 2 ? {side: i === 0 ? 'left' : 'right', offset: 0} : boxSlot(h, name, i, terms);
        const {side, offset} = slot;
        // A source hub keeps the textbook convention: source on the left,
        // everything to its right. Measured cost against no source rule:
        // 8 fewer defect-free drawings, 14 more crossings (ledger, stage 4).
        pinOf.set(netId, {side: hub.src && !opts.noSource ? 'right' : side, y: hubY + offset * PIN_PITCH});
        hubPinY.set(netId, {y: hubY + offset * PIN_PITCH, hub: h.id});
      });
      // Depth from the hub, and for each part the hub pin it hangs from and
      // the parent it continues.
      const depth = new Map([[h.id, 0]]);
      const attach = new Map();
      const parent = new Map();
      const queue = [];
      // Stage 11f: a part fed through a bank of series parts (a display
      // behind its segment resistors) stands BEYOND the bank, even when a
      // few of its pins (the digit commons) run to the hub directly. Seeded
      // at depth 1 it shared the resistors' column, stacked under them, and
      // every segment net became a pair of labels (76-multimeter: 6).
      const behind = new Set();
      if (!opts.noBehind) {
        const hubNets = new Set([...pinOf.keys()].filter(n => !isSupplyLike(n)));
        const fed = new Map();
        for (const r of placeable) {
          if (r.id === h.id || connectedTerms(r).length !== 2) continue;
          const rn = [...(partNets.get(r.id) ?? [])];
          if (rn.length !== 2 || rn.some(isSupplyLike)) continue;
          const [a, b] = rn;
          const far = hubNets.has(a) && !hubNets.has(b) ? b : hubNets.has(b) && !hubNets.has(a) ? a : null;
          if (!far) continue;
          for (const t of netPins.get(far) ?? []) {
            const q = partById.get(t.part);
            if (!q || q.id === r.id || PORT_KINDS.has(q.kind) || connectedTerms(q).length <= 2) continue;
            if (!fed.has(q.id)) fed.set(q.id, new Set());
            fed.get(q.id).add(r.id);
          }
        }
        for (const [q, rs] of fed) if (rs.size >= 3) behind.add(q);
      }
      for (const [netId, pin] of [...pinOf.entries()].sort((a, b) => a[1].y - b[1].y)) {
        if (isSupplyLike(netId)) continue;
        for (const t of netPins.get(netId) ?? []) {
          const q = partById.get(t.part);
          if (!q || q.id === h.id || PORT_KINDS.has(q.kind) || depth.has(q.id) || behind.has(q.id)) continue;
          depth.set(q.id, 1); attach.set(q.id, pin); queue.push(q.id);
        }
      }
      while (queue.length) {
        const id = queue.shift();
        for (const n of [...neighbours(id)].sort()) {
          if (depth.has(n)) continue;
          depth.set(n, depth.get(id) + 1); attach.set(n, attach.get(id)); parent.set(n, id);
          queue.push(n);
        }
      }
      const reached = placeable.filter(p => depth.has(p.id) && p.id !== h.id);
      const maxDepth = side => Math.max(0, ...reached.filter(p => attach.get(p.id).side === side).map(p => depth.get(p.id)));
      const hubCol = maxDepth('left');
      const colOf = (p) => hubCol + (attach.get(p.id).side === 'left' ? -1 : 1) * depth.get(p.id);
      const newCol = new Map([[h.id, hubCol]]);
      const newY = new Map([[h.id, hubY]]);
      // Each column keeps its occupied spans. A part goes to the free spot
      // CLOSEST to its target height, above or below, not merely under the
      // last part placed: with a top-down cursor, a resistor whose LED sat
      // half-way down a busy sheet landed a screen below it and the pair
      // became two labels (pc109: led_addr0 / rla0).
      const used = new Map(); // column -> [[top, bottom]] incl. the gap
      const occupy = (col, top, bottom) => {
        if (!used.has(col)) used.set(col, []);
        used.get(col).push([top, bottom]);
      };
      occupy(hubCol, hubY - topOf(h) - SYMBOL_GAP_Y / 2, hubY + halfHeight(h) + SYMBOL_GAP_Y / 2);
      // `top`: the reach above the centre (a cluster's unit), else `half`
      const freeAt = (col, y, half, top = half) => (used.get(col) ?? []).every(([t, b]) =>
        y + half + SYMBOL_GAP_Y / 2 <= t || y - top - SYMBOL_GAP_Y / 2 >= b);
      const place = (p, col, target) => {
        const half = halfHeight(p), top = topOf(p);
        const lo = opts.above ? -Infinity : MARGIN_Y + top;
        const want = Math.max(lo, target);
        let y = want;
        if (!freeAt(col, y, half, top)) {
          // candidates: just above or just below each occupied span
          const cands = [];
          for (const [t, b] of used.get(col) ?? []) {
            cands.push(t - SYMBOL_GAP_Y / 2 - half, b + SYMBOL_GAP_Y / 2 + top);
          }
          y = cands.filter(c => c >= lo && freeAt(col, c, half, top))
            .sort((a, b) => Math.abs(a - want) - Math.abs(b - want) || a - b)[0];
          if (opts.nearEdge) {
            // candidate layout: leave the span that blocks `want` by its
            // edge nearer `want` (a pull-up on a box's top pin row goes
            // above the box, one on its bottom row below), when free.
            const span = (used.get(col) ?? []).find(([t, b]) => want + half + SYMBOL_GAP_Y / 2 > t && want - top - SYMBOL_GAP_Y / 2 < b);
            if (span) {
              const [t, b] = span;
              const edge = want - t < b - want ? t - SYMBOL_GAP_Y / 2 - half : b + SYMBOL_GAP_Y / 2 + top;
              if (edge >= lo && freeAt(col, edge, half, top)) y = edge;
            }
          }
        }
        newCol.set(p.id, col); newY.set(p.id, y);
        occupy(col, y - top - SYMBOL_GAP_Y / 2, y + half + SYMBOL_GAP_Y / 2);
        // a cluster's resistors go where its template puts them
        if (clusterOf.get(p.id)?.u === p.id) {
          for (const [id, {dx, dy}] of clusterOf.get(p.id).members) {
            newCol.set(id, col); newY.set(id, y + dy); xShift.set(id, dx);
          }
        }
      };
      const order = [...reached].sort((a, b) => depth.get(a.id) - depth.get(b.id) ||
        attach.get(a.id).y - attach.get(b.id).y || a.id.localeCompare(b.id));
      // a cluster the hub does not reach (or reaches only in part) is
      // drawn the old way; the hub's own cluster is seated with it
      for (const c of new Set(clusterOf.values())) {
        if ([c.u, ...c.members.keys()].every(id => id === h.id || reached.some(p => p.id === id))) continue;
        for (const id of [c.u, ...c.members.keys()]) clusterOf.delete(id);
      }
      if (clusterOf.get(h.id)?.u === h.id) {
        for (const [id, {dx, dy}] of clusterOf.get(h.id).members) { newCol.set(id, hubCol); newY.set(id, hubY + dy); xShift.set(id, dx); }
      }
      const seat = (p) => {
        // a cluster is seated when its first part comes up: the unit first
        const c = clusterOf.get(p.id);
        if (c && newCol.has(p.id)) return;
        if (c && c.u !== p.id) { seat(partById.get(c.u)); return; }
        // the unit's parent may be one of its own resistors, not seated yet
        let from = parent.get(p.id);
        while (from != null && c && !newY.has(from)) from = parent.get(from);
        let target = from != null ? newY.get(from) : attach.get(p.id).y;
        if (opts.bary) {
          // SCHEM-BIG: the mean height of every signal neighbour already
          // placed, not the search tree's one parent -- a bus chip between
          // two placed chips sits between them, so its bus runs straight.
          const ys = [...neighbours(p.id)].filter(n => newY.has(n)).map(n => newY.get(n));
          if (ys.length > 1) target = ys.reduce((a, b) => a + b, 0) / ys.length;
        }
        if (opts.baryPins) {
          // the row that lines this part's two-pin nets up with the pins
          // already placed: a pin's row is its box slot offset from centre
          const pinOff = (q, name) => {
            const ts = connectedTerms(q);
            const i = ts.indexOf(name);
            return i < 0 || ts.length <= 2 ? 0 : boxSlot(q, name, i, ts).offset * PIN_PITCH;
          };
          const wants = [];
          for (const name of connectedTerms(p)) {
            const netId = findPinNet(nets, p.id, name);
            const ts = (netPins.get(netId) ?? []);
            if (ts.length !== 2 || isSupplyLike(netId)) continue;
            const o = ts.find(t => t.part !== p.id);
            if (!o || !newY.has(o.part)) continue;
            wants.push(newY.get(o.part) + pinOff(partById.get(o.part), o.terminal) - pinOff(p, name));
          }
          if (wants.length) { wants.sort((a, b) => a - b); target = wants[Math.floor(wants.length / 2)]; }
        }
        place(p, colOf(p), target);
        // A non-polar two-terminal part turns its hub-facing lead toward the
        // hub, so the chain reads straight instead of looping round itself.
        if (opts.noFlip) {
          // candidate layout: leads keep their terminal order
        } else if (FLIPPABLE.has(p.kind)) {
          const ts = connectedTerms(p);
          if (ts.length === 2) {
            const from = parent.get(p.id) ?? h.id;
            // The lead on the SIGNAL net shared with the parent: both leads
            // of an LDR can meet the hub, one of them on its supply rail.
            const facing = ts.findIndex(name => {
              const netId = findPinNet(nets, p.id, name);
              return !isSupplyLike(netId) && (netPins.get(netId) ?? []).some(t => t.part === from);
            });
            const want = attach.get(p.id).side === 'right' ? 0 : 1; // index of the lead on the hub side
            if (facing >= 0 && facing !== want) flipped.add(p.id);
          }
        } else {
          // A part with fixed lead positions (a transistor's base left,
          // collector and emitter right) turns the same way when the lead
          // toward its parent is on the far side: on the hub's left a
          // driver transistor's base faces the hub and its collector the
          // motor and diode beyond it, instead of both leaving as labels
          // (arduino-sk-p10-zoetrope).
          // Only on the hub's left: on its right the part already faces it
          // the textbook way, and turning by whichever lead meets the
          // parent flipped half of a column of transistors (8 crossings in
          // lab-transistor-two-diodes).
          const anchors = boundAnchors(p);
          if (anchors && attach.get(p.id).side === 'left') {
            const from = parent.get(p.id) ?? h.id;
            const facing = connectedTerms(p).find(name => {
              const netId = findPinNet(nets, p.id, name);
              return !isSupplyLike(netId) && (netPins.get(netId) ?? []).some(t => t.part === from);
            });
            const side = facing != null ? anchors[String(facing).toLowerCase()]?.side : null;
            const want = attach.get(p.id).side === 'right' ? 'left' : 'right';
            if ((side === 'left' || side === 'right') && side !== want) flipped.add(p.id);
          }
        }
      };
      for (const p of order) seat(p);
      // Parts the hub never reaches (other sub-circuits, parts tied only by
      // supply): the rank grid's own order, in columns right of everything.
      const rest = placeable.filter(p => !newCol.has(p.id));
      if (rest.length) {
        const base = Math.max(...newCol.values()) + 1;
        const restCols = [...new Set(rest.map(p => layoutCol.get(p.id)))].sort((a, b) => a - b);
        for (const p of rest.sort((a, b) => rowOf.get(a.id) - rowOf.get(b.id))) {
          place(p, base + restCols.indexOf(layoutCol.get(p.id)), MARGIN_Y);
        }
      }
      layoutCol.clear(); yOf.clear();
      for (const [id, col] of newCol) layoutCol.set(id, col);
      for (const [id, y] of newY) yOf.set(id, y);
    }
  }

  const assignGenericPins = () => {
  for (const p of electrical) {
    if (opts.noFace || pinSides.has(p.id) || !layoutCol.has(p.id) || PORT_KINDS.has(p.kind)) continue;
    // Only art with anchors fixes where its leads are. Art without them
    // cannot reach a box's pins and the part is drawn as a generic box
    // anyway (symbols: `generic`), so it faces its partners like one: a
    // seven-segment display drew a..d left, e..g right of its resistors,
    // 13 crossings (disp-sevenseg).
    // (candidate `shapeNoFace` keeps the old rule, any art skips: better for
    // a few sheets, lab-2bit-dac among them)
    const shape = shapeFor(p.kind, p.params ?? {});
    if (shape && (boundAnchors(p) || opts.shapeNoFace)) continue;
    const terms = connectedTerms(p);
    if (terms.length < 3) continue;
    const col = layoutCol.get(p.id);
    let y0 = yOf.get(p.id) ?? 0;
    // A side holds half the pins, unless the column has room for the box
    // to grow to all of them: an 8x8 matrix left of its MCU, every pin
    // wired to it, put its rows on the far side as six labels
    // (blinkenrocket-pendant).
    const halfFor = (perSide) => Math.max(20, ((perSide - 1) * PIN_PITCH) / 2 + 16);
    const roomFor = (perSide, y = y0) => !electrical.some(o => o.id !== p.id &&
      layoutCol.get(o.id) === col && yOf.has(o.id) && Math.abs(yOf.get(o.id) - y) < halfHeight(o) + halfFor(perSide) + SYMBOL_GAP_Y);
    let cap = roomFor(terms.length) ? terms.length : Math.ceil(terms.length / 2);
    // Stage 11g: grown about its centre the box may hit a neighbour that
    // growing away from it would miss (a PS/2 port under an OLED, left of
    // the VIA it talks to: d5..d7 and da went to the far side, two labels
    // and three loops). Grow down, else up, keeping the old top (bottom).
    if (cap < terms.length && opts.growShift) {
      const d = halfFor(terms.length) - halfHeight(p);
      for (const y of [y0 + d, y0 - d]) if (d > 0 && y - halfFor(terms.length) >= MARGIN_Y && roomFor(terms.length, y)) { y0 = y; yOf.set(p.id, y); cap = terms.length; break; }
    }
    const info = terms.map((name, i) => {
      const netId = findPinNet(nets, p.id, name);
      const supply = netId && isSupplyLike(netId);
      let pull = 0, ys = [], stacked = 0;
      const np0 = (n) => netPins.get(n) ?? [];
      // A supply pin is drawn as a port glyph: where the other ends of its
      // rail sit says nothing about which side it should face.
      if (!supply) for (const t of netPins.get(netId) ?? []) {
        if (t.part === p.id || !layoutCol.has(t.part)) continue;
        const dc = layoutCol.get(t.part) - col;
        // (stage 12d: in a pipeline a sink pulls no pin: an adder's sum
        // runs on to the compare chip, the LED on the sum hangs off it)
        if (!(piped && OUTPUT_KINDS.has(partById.get(t.part)?.kind) && np0(netId).some(u => u.part !== t.part && u.part !== p.id && !OUTPUT_KINDS.has(partById.get(u.part)?.kind)))) pull += Math.sign(dc);
        if (dc === 0) stacked++;
        // The hub's own pin row, not its centre: a box beside an MCU then
        // runs in the MCU's pin order (crossings 558 -> 468, stage 4g).
        const hp = hubPinY.get(netId);
        ys.push(hp && hp.hub === t.part ? hp.y : (yOf.get(t.part) ?? y0));
      }
      const y = ys.length ? ys.reduce((a, b) => a + b, 0) / ys.length : y0;
      const np = netPins.get(netId) ?? [];
      const pair = !supply && np.length === 2;
      // stage 11k: a two-pin net inside one package (a gate driving the next
      // gate of the same chip)
      const self = !supply && np.length >= 2 && np.every(t => t.part === p.id) ? netId : null;
      const isStacked = !supply && pull === 0 && stacked > 0 && stacked === ys.length;
      // the partner's terminal index (a pair), for nesting a stacked bundle
      let pi = null;
      if (isStacked && pair) {
        const t = np.find(t => t.part !== p.id);
        const q = t && partById.get(t.part);
        if (q) pi = connectedTerms(q).indexOf(t.terminal);
      }
      // stage 11x-small-3 (`stackFace`): a stacked pair's partner box whose
      // other pins face one way (a matrix: columns to the MCU) has this
      // net's pin on its other side; face that side too
      let face = 0;
      if (isStacked && pair) {
        const t = np.find(t => t.part !== p.id), q = t && partById.get(t.part);
        if (q) for (const u of connectedTerms(q)) {
          const n2 = findPinNet(nets, q.id, u);
          if (!n2 || n2 === netId || isSupplyLike(n2)) continue;
          for (const w of netPins.get(n2) ?? []) if (w.part !== q.id && layoutCol.has(w.part)) face -= Math.sign(layoutCol.get(w.part) - col);
        }
        face = Math.sign(face);
        if (face) flags.stackFaceable = true;
        if (!opts.stackFace) face = 0;
      }
      return {name, i, supply, pull, y, pair, self, stacked: isStacked, below: isStacked && y < y0, pi, face};
    });
    if (info.some(t => t.stacked)) flags.stackable = true;
    if (info.every(t => t.pull === 0) && !(opts.stackSide && info.some(t => t.stacked))) continue; // nothing to face: keep terminal order
    const L = [], R = [];
    // strongest preferences first, so overflow pushes the weakest across
    // Stage 11i: on overflow the pins of two-pin nets keep the side facing
    // their partner first. By pull alone a bus output (many partners) beat
    // a single input, and the input went to the far side: buf_sum's a1..a3
    // faced away from the adder driving them (pc117: 20 label pairs).
    const pairFirst = !!opts.pairFirst;
    for (const t of [...info].sort((a, b) => a.supply - b.supply || (pairFirst ? b.pair - a.pair : 0) || (opts.stackFace ? Math.abs(b.face) - Math.abs(a.face) : 0) || Math.abs(b.pull) - Math.abs(a.pull) || a.i - b.i)) {
      // stage 11s: a net whose partners all sit in this column (two chips
      // stacked, pc109's counter over its buffer) has no side to face, and
      // the tie alternated q0..q3 between the sides: every bundle wire went
      // round a chip. With `stackSide` all of them face right on both chips,
      // one U per wire beside the column.
      let side = t.face < 0 ? L : t.face > 0 ? R : t.pull < 0 ? L : t.pull > 0 ? R : (opts.stackSide && t.stacked ? R : (L.length <= R.length ? L : R));
      if (side.length >= cap) side = side === L ? R : L;
      side.push(t);
    }
    // Stage 11k: both ends of a net inside one package go to one side, in
    // neighbouring rows: one short wire beside the box. On by default (nine
    // sheets need it); `noSelfPair` is tried on the chosen layout (it gives
    // ttl-clock-module its crossing back). Each end had no
    // partner to face, so they fell on opposite sides and the wire had to go
    // round the chip (glue2.2y -> glue2.3b in the 6502 benches: labels).
    if (info.some(t => t.self)) flags.selfPaired = true;
    if (!opts.noSelfPair) {
      for (const t of info) {
        if (!t.self) continue;
        const mates = info.filter(u => u !== t && u.self === t.self);
        if (!mates.length || mates.some(u => u.i < t.i)) continue; // t leads its group
        const sideOf = (u) => L.includes(u) ? L : R;
        const a = sideOf(t);
        mates.forEach((mate, k) => {
          const b = sideOf(mate);
          if (a !== b) {
            // move the mate across, swapping out the weakest plain pin if full
            const room = a.length < cap ? -1 : a.findIndex(u => !u.self && !u.supply && u.pull === 0);
            if (a.length < cap || room >= 0) {
              if (room >= 0) b.push(...a.splice(room, 1));
              b.splice(b.indexOf(mate), 1);
              a.push(mate);
            }
          }
          mate.y = t.y; mate.gi = t.i; mate.gk = k + 1; // neighbouring rows, after their leader
        });
      }
    }
    // Stage 11x-small-2 (`pinSide`, nearMoved): a pin sent to the other
    // side, where the part it drives is moved beside it (pc99: u1.cout
    // faced away from its OR gate, whose wire crossed s2's trunk); the
    // weakest plain pin there trades places if the side is full
    for (const [id, name, want] of opts.pinSide ?? []) {
      if (id !== p.id) continue;
      const t = info.find(u => u.name === name);
      if (!t) continue;
      const to = want === 'left' ? L : R, from = to === L ? R : L;
      if (!from.includes(t)) continue;
      if (to.length >= cap) {
        const k = to.reduce((w, u, j) => (!u.supply && !u.self && (w < 0 || Math.abs(u.pull) < Math.abs(to[w].pull)) ? j : w), -1);
        if (k < 0) continue;
        from.push(...to.splice(k, 1));
      }
      from.splice(from.indexOf(t), 1);
      to.push(t);
    }
    const supplyRank = (t) => !t.supply ? 1 : /^(gnd\d*|vss|neg|minus|-)$/i.test(t.name) ? 2 : 0;
    // stage 11s: on the LOWER of two stacked chips a bundle runs in the
    // reverse of its partner's order, so the U wires nest (q0 -> 1a0
    // outermost) instead of interleaving and crossing
    const nest = (a, b) => (opts.stackSide && a.below && b.below && a.pi != null && b.pi != null && a.y === b.y) ? b.pi - a.pi
      // stackFace: the lower box's pins facing a stacked partner run in the
      // reverse of the upper box's terminal order, so the U wires nest
      : (a.face && b.face && a.below && b.below && a.pi != null && b.pi != null && a.y === b.y) ? b.pi - a.pi : 0;
    // stage 11x-small-3 (`farEnd`): a two-pin net's pin pushed to the side
    // facing away from its partner goes to the end of that side nearer the
    // partner, so its wire wraps round the box clear of the side's other
    // wires (board-prechin: sr1.oe over the top to j24, not across ser)
    const farOf = (side) => (t) => {
      if (!t.pair || !t.pull || (t.pull < 0) === (side === L)) return 0;
      flags.farPins = true;
      return opts.farEnd ? (t.y <= y0 ? -1 : 1) : 0;
    };
    const sortSide = (side, far = farOf(side)) => side.sort((a, b) => far(a) - far(b) || supplyRank(a) - supplyRank(b) || a.y - b.y || nest(a, b) || (a.gi ?? a.i) - (b.gi ?? b.i) || (a.gk ?? 0) - (b.gk ?? 0));
    sortSide(L); sortSide(R);
    // Stage 11x-machines-3 (`pinSwap`, crossSwapped): two pins of one box trade rows
    // where their two-pin nets to one other box cross each other
    for (const [id, a, b] of opts.pinSwap ?? []) {
      if (id !== p.id) continue;
      const at = (n) => { for (const side of [L, R]) { const i = side.findIndex(u => u.name === n); if (i >= 0) return [side, i]; } return null; };
      const x = at(a), y = at(b);
      if (!x || !y) continue;
      [x[0][x[1]], y[0][y[1]]] = [y[0][y[1]], x[0][x[1]]];
    }
    // Stage 11n candidate `bank`: a switch bank whose lines each carry a
    // pull-down (a DIP switch feeding an adder) puts its pins on every other
    // row, 36 px apart, so each pull-down sits in its line's row as the
    // goldens draw it (pc114: every switch line, resistor, then a ground
    // comb). At 18 px only the first of them found room; the rest became
    // islands with labels.
    const per = Math.max(1, L.length, R.length);
    const bankSide = (side) => side.filter(t => !t.supply && shuntNets.has(findPinNet(nets, p.id, t.name))).length >= 2;
    const bank = bankPre.has(p.id) && per >= 2 && (bankSide(L) || bankSide(R)) && roomFor(bankStep * (per - 1) + 1);
    const m = new Map();
    L.forEach((t, index) => m.set(t.name, {side: 'left', index: bank ? bankStep * index : index}));
    R.forEach((t, index) => m.set(t.name, {side: 'right', index: bank ? bankStep * index : index}));
    m.perSide = bank ? bankStep * (per - 1) + 1 : per;
    if (bank) m.bank = true;
    pinSides.set(p.id, m);
  }

  };

  // Stage 9 (draft): dense machine sheets. The hub grid already puts
  // connected chips in the same or neighbouring columns, but a rank packs
  // every part near the same hub row and leaves a 4-bit bus pointing up and
  // down two thousand pixels. Balance the columns by connectivity, order
  // each column by barycentre, then align the pins that share a signal net
  // (median, so a lone clock net does not drag a whole bus off its partner).
  // Pin rows are packed as an isotonic (pool-adjacent-violators) sequence so
  // boxes never overlap and the page keeps a readable order.
  if (opts.machineSweep || piped) {
    const medianOf = (vals, fallback) => {
      if (!vals.length) return fallback;
      vals.sort((a, b) => a[0] - b[0]);
      let total = 0;
      for (const [, w] of vals) total += w;
      let acc = 0;
      for (const [v, w] of vals) { acc += w; if (acc >= total / 2) return v; }
      return vals[vals.length - 1][0];
    };
    const GAP = MACHINE_GAP_Y;
    // Stage 11x-machines-3 (`chipWeight`, a machine base, see MACHINE_ALTS): a two-pin
    // net between two chips (more than three wired pins each: a carry, a
    // ROM line into a glue chip, a glue output to a buffer's /OE) pulls its
    // two chips together this many times harder in the column balance and
    // the row order.
    const pairW = (netPinsOf) => opts.chipWeight && netPinsOf.length === 2
      && netPinsOf.every(t => connectedTerms(partById.get(t.part) ?? {}).length > 3) ? opts.chipWeight : 1;
    const heightOf = (p) => halfHeight(p) * 2 + SYMBOL_GAP_Y;
    const half = new Map(electrical.map(p => [p.id, halfHeight(p)]));
    // (a pipeline keeps its columns: they are its stages)
    if (!piped) {
      // Balance the existing columns by weighted connectivity. A 2-pin net
      // wants its ends in adjacent columns; shared multi-pin buses count
      // for less (1/(n-2)) so their all-to-all clique cannot flatten the
      // grid. Occupancy keeps a single giant column from winning.
      const K = Math.max(...layoutCol.values()) + 1;
      const loads = new Array(K).fill(0);
      for (const p of electrical) if (layoutCol.has(p.id)) loads[layoutCol.get(p.id)] += heightOf(p);
      const target = Math.max(1, loads.reduce((a, b) => a + b, 0) / K);
      const cadj = new Map(electrical.map(p => [p.id, []]));
      for (const [netId, pins] of netPins) {
        if (isSupplyLike(netId)) continue;
        const ids = [...new Set(pins.map(t => t.part).filter(id => layoutCol.has(id)))];
        if (ids.length < 2) continue;
        const w = ids.length === 2 ? pairW(pins) : 0.25 / (ids.length - 2);
        for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
          cadj.get(ids[i]).push([ids[j], w]);
          cadj.get(ids[j]).push([ids[i], w]);
        }
      }
      const sameColCost = 0.35, longCost = 1.2, balance = 8;
      const colCost = (a, b) => {
        const d = Math.abs(a - b);
        return d === 1 ? 0 : d === 0 ? sameColCost : longCost * (d - 1);
      };
      const byCost = electrical.filter(p => layoutCol.has(p.id))
        .sort((a, b) => heightOf(b) - heightOf(a) || a.id.localeCompare(b.id));
      for (let pass = 0; pass < 12; pass++) {
        let moved = 0;
        for (const p of byCost) {
          const cur = layoutCol.get(p.id), h = heightOf(p);
          const edgeOf = (d) => {
            let e = 0;
            for (const [n, w] of cadj.get(p.id)) e += w * colCost(d, layoutCol.get(n));
            return e;
          };
          let best = cur;
          let bestTotal = edgeOf(cur) + balance * (loads[cur] / target) ** 2;
          for (let d = 0; d < K; d++) {
            if (d === cur) continue;
            const total = edgeOf(d) + balance * ((loads[d] + h) / target) ** 2;
            if (total + 1e-9 < bestTotal) { bestTotal = total; best = d; }
          }
          if (best !== cur) {
            loads[cur] -= h; loads[best] += h;
            layoutCol.set(p.id, best);
            moved++;
          }
        }
        if (!moved) break;
      }
    }
    const colMembers = new Map();
    for (const p of electrical) {
      if (!layoutCol.has(p.id)) continue;
      const c = layoutCol.get(p.id);
      if (!colMembers.has(c)) colMembers.set(c, []);
      colMembers.get(c).push(p);
    }
    // (stage 12d: a pipeline's shunts are no column members; each stands
    // level with its driver's pin, for the pendant pass to seat beside it)
    for (const [c, list] of colMembers) colMembers.set(c, list.filter(p => !pipeShunt.has(p.id)));
    for (const list of colMembers.values()) list.sort((a, b) =>
      (yOf.get(a.id) ?? 0) - (yOf.get(b.id) ?? 0) || a.id.localeCompare(b.id));
    const adj = new Map(electrical.map(p => [p.id, new Map()]));
    for (const [netId, pins] of netPins) {
      if (isSupplyLike(netId)) continue;
      const ids = [...new Set(pins.map(t => t.part).filter(id => layoutCol.has(id) && !pipeShunt.has(id)))];
      if (ids.length < 2) continue;
      const w = ids.length === 2 ? 2 * pairW(pins) : 0.25 / (ids.length - 2);
      for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
        const a = adj.get(ids[i]), b = adj.get(ids[j]);
        a.set(ids[j], (a.get(ids[j]) ?? 0) + w);
        b.set(ids[i], (b.get(ids[i]) ?? 0) + w);
      }
    }
    const ys = new Map(yOf);
    const colsSorted = [...colMembers.keys()].sort((a, b) => a - b);
    // (stage 12d: a split chip's supply box under its units)
    const powerBelow = (id) => {
      const p = partById.get(id);
      if (!piped || !p?.powerUnit) return null;
      const sib = electrical.filter(q => q.unitOf === p.unitOf && q.id !== id && ys.has(q.id)).map(q => ys.get(q.id));
      return sib.length ? Math.max(...sib) + 1 : null;
    };
    const idealOf = (id) => {
      if (powerBelow(id) !== null) return powerBelow(id);
      // (stage 12d: a shunt stands level with the part it hangs from)
      if (pipeShunt.has(id)) return ys.get(pipeShunt.get(id).part) ?? ys.get(id);
      let sw = 0, sy = 0;
      for (const [n, w] of adj.get(id) ?? []) {
        if (!ys.has(n)) continue;
        sw += w; sy += w * ys.get(n);
      }
      return sw > 0 ? sy / sw : ys.get(id);
    };
    const pack = (ideal, steps, damped) => {
      for (let sweep = 0; sweep < steps; sweep++) {
        for (const c of colsSorted) {
          const keyed = colMembers.get(c).map((p, i) => ({p, i, k: ideal(p.id)}));
          keyed.sort((a, b) => a.k - b.k || a.i - b.i);
          colMembers.set(c, keyed.map(x => x.p));
        }
        const next = new Map(ys);
        for (const c of colsSorted) {
          const list = colMembers.get(c), cum = [];
          let g = 0;
          for (let i = 0; i < list.length; i++) {
            if (i > 0) g += half.get(list[i - 1].id) + half.get(list[i].id) + GAP;
            cum.push(g);
          }
          const pool = [];
          for (let i = 0; i < list.length; i++) {
            const v = ideal(list[i].id) - cum[i];
            pool.push({sum: v, n: 1});
            while (pool.length > 1 && pool[pool.length - 2].sum / pool[pool.length - 2].n > pool[pool.length - 1].sum / pool[pool.length - 1].n) {
              const b = pool.pop(), a = pool.pop();
              pool.push({sum: a.sum + b.sum, n: a.n + b.n});
            }
          }
          let idx = 0;
          for (const blk of pool) {
            const v = blk.sum / blk.n;
            for (let k = 0; k < blk.n; k++, idx++) next.set(list[idx].id, v + cum[idx]);
          }
        }
        for (const [id, y] of next) ys.set(id, damped && sweep < steps - 1 ? (ys.get(id) + y) / 2 : y);
      }
    };
    // Centre-height pass first: mean barycentre pulls each part toward its
    // neighbours and fixes the order within every column.
    pack(idealOf, 8, true);
    const updateY = () => {
      // Stage 11i: heights on the half-pitch grid, so two parts' pin rows
      // are aligned or 9 px apart, never 4.7 (pc110: a wire 4.7 px from
      // areg.D2's pin row, its leader ending beside it). A box moves by at
      // most 4.5 px, inside MACHINE_GAP_Y.
      if (!opts.noGridY) for (const [id, y] of ys) ys.set(id, Math.round(y / (PIN_PITCH / 2)) * (PIN_PITCH / 2));
      const hubIds = new Map();
      for (const v of hubPinY.values()) hubIds.set(v.hub, true);
      const hubId = [...hubIds.keys()][0] ?? null;
      const delta = hubId && ys.has(hubId) ? ys.get(hubId) - yOf.get(hubId) : 0;
      for (const p of electrical) if (layoutCol.has(p.id)) yOf.set(p.id, ys.get(p.id));
      if (delta) for (const v of hubPinY.values()) v.y += delta;
    };
    updateY();
    // Provisional pin sides, then pin-offset-aware pass: median over each
    // part's signal nets keeps a distant single clock net from pulling a
    // bus off the rows of its parallel partner pins.
    const hubEntries = new Map(pinSides);
    assignGenericPins();
    const normKey = (m, name) => {
      if (!m) return null;
      if (m.has(name)) return name;
      const lc = String(name).toLowerCase();
      for (const k of m.keys()) if (String(k).toLowerCase() === lc) return k;
      return null;
    };
    const pinOff = (id, terminal) => {
      const p = partById.get(id);
      if (!p) return 0;
      const terms = connectedTerms(p);
      const m = pinSides.get(id);
      if (m) {
        const k = normKey(m, terminal);
        if (k != null) return (m.get(k).index - (m.perSide - 1) / 2) * PIN_PITCH;
      }
      const lc = String(terminal).toLowerCase();
      const i = terms.findIndex(t => String(t).toLowerCase() === lc);
      if (i < 0 || terms.length <= 2) return 0;
      const per = Math.ceil(terms.length / 2);
      return ((i % per) - (per - 1) / 2) * PIN_PITCH;
    };
    const padj = new Map(electrical.map(p => [p.id, []]));
    for (const [netId, pins] of netPins) {
      if (isSupplyLike(netId)) continue;
      const uniq = [], seenPart = new Set();
      for (const t of pins) {
        if (!layoutCol.has(t.part) || pipeShunt.has(t.part) || seenPart.has(t.part)) continue;
        seenPart.add(t.part);
        uniq.push(t);
      }
      if (uniq.length < 2) continue;
      const w = uniq.length === 2 ? 2 * pairW(uniq) : 0.25 / (uniq.length - 2);
      for (let i = 0; i < uniq.length; i++) for (let j = 0; j < uniq.length; j++) {
        if (i === j) continue;
        const a = uniq[i], b = uniq[j];
        padj.get(a.part).push({other: b.part,
          delta: pinOff(b.part, b.terminal) - pinOff(a.part, a.terminal), w});
      }
    }
    const idealPin = (id) => {
      if (powerBelow(id) !== null) return powerBelow(id);
      if (pipeShunt.has(id)) {
        // (use the switch bank spacing for its pull-downs)
        const t = pipeShunt.get(id);
        return ys.has(t.part) ? ys.get(t.part) + pinOff(t.part, t.terminal) * (bankPre.has(t.part) ? bankStep : 1) : ys.get(id);
      }
      const vals = [];
      for (const e of padj.get(id) ?? []) {
        if (!ys.has(e.other)) continue;
        vals.push([ys.get(e.other) + e.delta, e.w]);
      }
      return medianOf(vals, ys.get(id));
    };
    pack(idealPin, 8, true);
    for (const id of pipeShunt.keys()) ys.set(id, idealPin(id));
    updateY();
    pinSides.clear();
    for (const [id, m] of hubEntries) pinSides.set(id, m);
  }

  // Every other generic box gets its pin sides from where its partners
  // were placed: a pin faces the column its partner sits in, and each side
  // runs top to bottom in the partners' order. In terminal order a seven-
  // segment display's a..d sat left and e..g right while every resistor
  // they drive sat to its right: 11 crossings in a sheet that needs none.
  // The box keeps its height (each side holds at most its old count), so
  // nothing placed around it moves.
  assignGenericPins();

  // Symbols with pin geometry: 2-pin parts run left→right; more pins split
  // across the two sides in terminal order.
  //
  // ONLY CONNECTED terminals get pins. A DIP-40 MCU on a bench uses three
  // of its forty terminals; laying out all forty spread its connection
  // points ±170px beyond the little box — wires attached to invisible
  // spots far outside the symbol (and above the canvas), which read as
  // "the chip is connected to nothing" (owner screenshots, 2026-08-10).
  // ── pin names must not collide, and the box cannot always grow ──────────
  //
  // A labelled box is 52px wide (±26) and its pin names are drawn INWARD from
  // ±22, left-anchored on the left side and right-anchored on the right. Two
  // long names facing each other across one row therefore meet in the middle
  // and neither can be read — which loses the one thing the labelled box
  // exists to provide. Measured over 2,098 shipped circuits: 105 such pairs,
  // in three kinds (555 ×57, rgb_led ×28, relay ×20).
  //
  // Widening the box is the conventional answer and is not available here:
  // the worst pair (`trigger` + `discharge`, sixteen characters) needs an
  // inset of 31.2px while the PINS sit at 30, so a box wide enough to hold
  // the names would swallow its own pins, and pushing the pins out moves the
  // routing band that COL_W/PIN_HALF/BAND are all derived from.
  //
  // So the NAMES shrink instead, per symbol, only as far as that symbol needs
  // and never below PIN_NAME_MIN. At the floor a row can hold 44/(0.6·4.5) ≈
  // 16 characters, which covers the widest pair in the corpus with 0.4px to
  // spare. A symbol that needs less keeps more: the median case lands at
  // 5.2px, not at the floor. If a future part needs MORE than the floor
  // allows, the corpus gate says so rather than the drawing silently
  // overlapping again.
  //
  // TEXT_ADVANCE duplicates a constant in scripts/schematic-audit.mjs on
  // purpose: the audit measures this drawing with its own copy, so if the two
  // ever disagree the gate goes red instead of the fix and the check agreeing
  // with each other about a model neither of them checks.
  const TEXT_ADVANCE = 0.6;      // monospace advance, em per character
  const PIN_NAME_SIZE = 6.5;
  const PIN_NAME_MIN = 4.5;
  const PIN_NAME_INSET = 22;     // where a name starts, measured from the symbol centre
  const pinNameSize = (pins) => {
    const byRow = new Map();
    for (const pin of pins) {
      const k = Math.round(pin.y);
      if (!byRow.has(k)) byRow.set(k, {left: 0, right: 0});
      const row = byRow.get(k);
      const chars = String(pin.display ?? pin.name ?? '').length;
      if (pin.side === 'left') row.left = Math.max(row.left, chars);
      else row.right = Math.max(row.right, chars);
    }
    let size = PIN_NAME_SIZE;
    for (const {left, right} of byRow.values()) {
      if (!left || !right) continue;                 // one side only: nothing to meet
      const chars = left + right;
      if (!chars) continue;
      // Both names together may span at most 2 · PIN_NAME_INSET, less a 1px
      // margin: at exactly 2 · INSET the two boxes TOUCH, which the detector
      // (a strict overlap) forgives and a reader does not.
      const fits = (2 * PIN_NAME_INSET - 1) / (TEXT_ADVANCE * chars);
      if (fits < size) size = fits;
    }
    return Math.max(PIN_NAME_MIN, Math.min(PIN_NAME_SIZE, size));
  };

  // Stage 11x: parts mirrored against the placement's choice (crossFlipped)
  if (Array.isArray(opts.toggleFlip)) for (const id of opts.toggleFlip) { if (flipped.has(id)) flipped.delete(id); else flipped.add(id); }
  const symbols = [];
  for (const p of electrical) {
    if (PORT_KINDS.has(p.kind)) continue;
    const col = layoutCol.get(p.id);
    const row = rowOf.get(p.id);
    const shiftBy = clusterOf.get(p.id)?.mirror && flipped.has(clusterOf.get(p.id).u) ? -1 : 1;
    const x = colX(col) + shiftBy * (xShift.get(p.id) ?? 0);
    const y = yOf.get(p.id) ?? (MARGIN_Y + row * ROW_H);
    // ONE definition of "which terminals get pins", shared with halfHeight
    // above. It used to be written twice; two copies of a rule are two rules.
    const terms = connectedTerms(p);
    const perSide = boxPerSide(p, terms);
    const shape = partShape(p);
    const art = flipped.has(p.id) ? mirrorShape(shape) : shape;
    const layOut = (useAnchors) => terms.map((name, i) => {
      const anchor = useAnchors ? art?.anchors?.[String(name).toLowerCase()] : null;
      if (anchor) {
        return {
          name,
          netId: findPinNet(nets, p.id, name),
          side: anchor.side,
          x: x + anchor.x,
          y: y + anchor.y,
        };
      }
      let side, offset;
      if (terms.length <= 2) {
        side = (i === 0) !== flipped.has(p.id) ? 'left' : 'right';
        offset = 0;
      } else {
        ({side, offset} = boxSlot(p, name, i, terms));
      }
      const netId = findPinNet(nets, p.id, name);
      return {
        name,
        netId,
        side,
        x: x + (side === 'left' ? -PIN_HALF : PIN_HALF),
        y: y + offset * PIN_PITCH,
      };
    });
    // Artwork is used only if it REACHES every pin. A symbol description
    // carries its leads at fixed local coordinates; the projection places
    // pins on its own grid, and the two coincide only for a two-terminal
    // part with leads at y=0 or where the art declares `anchors`. Where they
    // do not, the drawing lands a wire on blank space beside the part —
    // measured at 403 pins across 109 shipped circuits — so the labelled
    // generic box takes over, which draws a lead to every pin by
    // construction. See artReachesPins in schematic-symbols.js.
    let pins = layOut(true);
    const generic = !art || !artReachesPins(art, pins.map(pin => ({x: pin.x - x, y: pin.y - y})));
    if (generic && art) pins = layOut(false);
    // stage 11s: a 555 box shows its pins by the datasheet's short names
    // (TRIG, THR, DIS, CV): the long names faced each other on every row and
    // ran together ("controldischarge"); the terminal name stays the key
    if (generic && PIN_SHORT[p.kind]) pins = pins.map(q => PIN_SHORT[p.kind][q.name] ? {...q, display: PIN_SHORT[p.kind][q.name]} : q);
    symbols.push({
      id: p.id, kind: p.kind, label: shownName(p),
      params: p.params ?? {}, col, row, x, y, pins,
      pinsPerSide: perSide, generic, ...(pinSides.has(p.id) ? {pinLayout: true} : {}), ...(pinSides.get(p.id)?.bank ? {bank: true} : {}), ...(flipped.has(p.id) ? {flipped: true} : {}),
      pinNameSize: generic ? pinNameSize(pins) : PIN_NAME_SIZE,
    });
  }

  // Stage 6a, pendants. A two-terminal part with one end on a supply rail
  // and the other on a net it shares with ONE other pin (an LED's series
  // resistor, a pull-down) is part of that pin, not a column of its own:
  // drawn a column away, trunks ran between the two and the pair became two
  // labels (pc109: rla1 and led_addr1, 2 islands and a broken pair). It
  // moves beside the pin it serves, facing it, when the space is free.
  // By default only above the candidate cap; below it, the candidate
  // layouts choose (on small sheets the move cost more than it saved:
  // disp-bargraph 0 -> 8).
  if (opts.pendant || symbols.length > CANDIDATE_MAX_SYMBOLS) {
    const symById = new Map(symbols.map(s => [s.id, s]));
    const boxOf = (s) => {
      const xs = [s.x - PIN_HALF, s.x + PIN_HALF, ...s.pins.map(p => p.x)];
      const ys = s.pins.map(p => p.y);
      // stage 11n: a bank shunt writes name and value on one line above it
      if (s.bankText && opts.bankClearance) {
        const {top, bottom} = symbolBodyBounds(s);
        return {l: Math.min(...xs) - 4, r: Math.max(...xs) + 4,
          t: Math.min(top, s.y - BANK_TEXT_UP), b: bottom};
      }
      if (s.bankText) return {l: Math.min(...xs) - 4, r: Math.max(...xs) + 4, t: s.y - BANK_TEXT_UP, b: s.y + 8};
      const half = s.pins.length > 2 ? Math.max(20, ((s.pinsPerSide || 1) - 1) * PIN_PITCH / 2 + 16) : 14;
      return {l: Math.min(...xs) - 4, r: Math.max(...xs) + 4,
        t: Math.min(s.y - half, ...ys) - 16, b: Math.max(s.y + half, ...ys) + 12};
    };
    const hit = (a, b) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;
    // Stage 11e, dividers: a net carrying two shunts, one to VCC and one to
    // GND (an NTC and its resistor into an ADC pin), is a voltage divider.
    // Both stand beside the pin they feed, stacked VCC over GND, their
    // shared node level with the pin: one straight wire. As single
    // pendants the first took the spot and the second found no room.
    if (opts.multiPendant && !opts.noDivider) {
      // a generic box cannot stand: its leads leave the sides (voltmeter,
      // phototransistor: audit Q2)
      const plainFlat = (s) => !s.generic && s.pins.length === 2 && !PORT_KINDS.has(s.kind) && !s.rot &&
        s.pins.every(p => (p.side === 'left' || p.side === 'right') && p.y === s.y &&
          Math.abs(Math.abs(p.x - s.x) - PIN_HALF) < 1e-9);
      const shuntOf = (s) => {
        if (!plainFlat(s) || xShift.has(s.id)) return null;
        const sup = s.pins.filter(p => p.netId && isSupplyNet(p.netId));
        if (sup.length !== 1) return null;
        const sig = s.pins.find(p => p !== sup[0]);
        return sig.netId ? {s, sig, kind: supplyKindOf(sup[0].netId)} : null;
      };
      const byNet = new Map();
      for (const s of symbols) {
        const sh = shuntOf(s);
        if (!sh) continue;
        if (!byNet.has(sh.sig.netId)) byNet.set(sh.sig.netId, []);
        byNet.get(sh.sig.netId).push(sh);
      }
      for (const [netId, shs] of byNet) {
        if (shs.length !== 2) continue;
        const up = shs.find(h => h.kind === 'vcc'), down = shs.find(h => h.kind === 'gnd');
        if (!up || !down) continue;
        const own = new Set([up.s, down.s]);
        const targets = [];
        for (const o of symbols) {
          if (own.has(o)) continue;
          for (const q of o.pins) if (q.netId === netId && (q.side === 'left' || q.side === 'right')) targets.push(q);
        }
        targets.sort((a, b) => (Math.abs(a.x - up.s.x) + Math.abs(a.y - up.s.y)) - (Math.abs(b.x - up.s.x) + Math.abs(b.y - up.s.y)));
        const stand = (h, cx, cy) => {
          const lead = h.s.pins.find(p => p !== h.sig);
          // the supply lead goes outward: VCC up, GND down
          const supTop = h.kind === 'vcc';
          const rot = (lead.side === 'left') === supTop ? 90 : 270;
          return {...h.s, x: cx, y: cy, rot, pins: h.s.pins.map(p => {
            const ly = rot === 90 ? (p.x - h.s.x) : -(p.x - h.s.x);
            return {...p, side: ly < 0 ? 'top' : 'bottom', x: cx, y: cy + ly};
          })};
        };
        const boxUp = (m) => ({l: m.x - 16, r: m.x + 40, t: Math.min(...m.pins.map(p => p.y)) - 4, b: Math.max(...m.pins.map(p => p.y)) + 4});
        // level with the pin first; else further out, or stacked above or
        // below with the forest drawing the leg (two divider inputs on
        // adjacent chip pins, 18 px apart, cannot both be level)
        const spots = [];
        for (const q of targets) for (const k of [0, 1, 2]) for (const dy of [0, -1, 1, -2, 2]) {
          const out = PENDANT_LINK + 30 + k * 50;
          spots.push({nx: q.side === 'left' ? q.x - out : q.x + out, ny: q.y + dy * (4 * PIN_HALF + 12)});
        }
        for (const {nx, ny} of spots) {
          const a = stand(up, nx, ny - PIN_HALF), b = stand(down, nx, ny + PIN_HALF);
          if ([a, b].some(m => symbols.some(o => !own.has(o) && hit(boxUp(m), boxOf(o))))) continue;
          for (const [h, m] of [[up, a], [down, b]]) {
            h.s.x = m.x; h.s.y = m.y; h.s.rot = m.rot; h.s.pins = m.pins; h.s.pendant = true;
          }
          break;
        }
      }
    }
    for (const s of symbols) {
      // (a seated op-amp cluster's resistors stay where the cluster put them)
      if (s.pins.length !== 2 || PORT_KINDS.has(s.kind) || xShift.has(s.id)) continue;
      // only the plain two-lead layout (leads at +-PIN_HALF on the centre
      // row): art with its own anchors puts leads elsewhere (audit class Q)
      if (!s.pins.every(p => (p.side === 'left' || p.side === 'right') && p.y === s.y &&
        Math.abs(Math.abs(p.x - s.x) - PIN_HALF) < 1e-9)) continue;
      const sup = s.pins.filter(p => p.netId && isSupplyNet(p.netId));
      if (sup.length !== 1) continue;
      const sig = s.pins.find(p => p !== sup[0]);
      const onNet = sig.netId ? (netPins.get(sig.netId) ?? []) : [];
      if (onNet.length < 2) continue;
      // Stage 11d: on a net of 3+ pins too (a pull-down on a switch line
      // that also feeds a chip, a sensor divider into an ADC): the shunt
      // goes beside the nearest pin of its net where it fits. Those were
      // 94% of the islands left after 11c -- placed a column away, no clean
      // leg reached them and every pin became a label.
      if (onNet.length > 2 && !opts.multiPendant) continue;
      const targets = [];
      for (const t of onNet) {
        if (t.part === s.id) continue;
        const target = symById.get(t.part);
        const q = target?.pins.find(p => p.netId === sig.netId && (t.terminal === undefined || p.name === t.terminal || p.id === t.terminal))
          ?? target?.pins.find(p => p.netId === sig.netId);
        if (q && (q.side === 'left' || q.side === 'right') && !targets.includes(q)) targets.push(q);
      }
      targets.sort((a, b) => (Math.abs(a.x - s.x) + Math.abs(a.y - s.y)) - (Math.abs(b.x - s.x) + Math.abs(b.y - s.y)));
      // stage 11n: a bank's row is made for its shunt; take it first
      const onBank = (q) => symbols.some(o => o.bank && o.pins.includes(q));
      if (targets.some(onBank)) targets.sort((a, b) => onBank(b) - onBank(a));
      let moved = null, want = null, nx = 0, ny = 0;
      // Stage 11l candidate `stagger`: in a bank (pull-downs on neighbouring
      // switch lines, 18 px apart) the spot beside the pin is the
      // neighbour's; step out along the pin's own row, one part length at a
      // time. As a default it cost four small sheets a defect each
      // (lab-metal-detector, pc105), so it is judged per sheet.
      // Even with single-line labels the 44 px bodies cannot share a
      // column at 36 px pitch. Try the next column along the same net.
      const steps = q => onNet.length > 2 && opts.stagger ? [0, 1, 2] : opts.bankClearance && onBank(q) ? [0, 1] : [0];
      for (const q of targets.flatMap(q => steps(q).map(k => [q, k]))) {
        const [qq, k] = q;
        want = qq.side === 'left' ? 'right' : 'left';
        const out = PENDANT_LINK + PIN_HALF + k * (2 * PIN_HALF + PENDANT_LINK);
        nx = qq.side === 'left' ? qq.x - out : qq.x + out;
        ny = qq.y;
        const m = {...s, x: nx, y: ny, pins: s.pins.map(p => {
          const side = p === sig ? want : (want === 'left' ? 'right' : 'left');
          return {...p, side, x: nx + (side === 'left' ? -PIN_HALF : PIN_HALF), y: ny};
        })};
        const tgt = symbols.find(o => o.pins.includes(qq));
        if (tgt?.bank && (k === 0 || opts.bankClearance)) m.bankText = true;
        const mb = boxOf(m);
        // (a pipeline's shunts not yet seated are no obstacle: each moves
        // to its own pin)
        if (symbols.some(o => o !== s && !(pipeShunt.has(o.id) && !o.pendant) && hit(mb, boxOf(o)))) continue;
        moved = m; break;
      }
      if (!moved) { if (onNet.length > 2 && !opts.stagger) flags.staggerable = true; continue; }
      const flip = sig.side !== want;
      s.x = nx; s.y = ny; s.pins = moved.pins;
      if (flip) { if (s.flipped) delete s.flipped; else s.flipped = true; }
      s.pendant = true;
      if (moved.bankText) s.bankText = true;
    }
  }

  // Stage 12c, rail chains (`railChains`, a candidate in projectChosen). A
  // series chain of two-lead parts from a supply port to a node (+9V -> R ->
  // LED -> a transistor's collector, lab-touch-darlington) stands as ONE
  // column directly above (VCC) or below (GND) the pin it feeds, the rail
  // end outward, as people draw it (goldens: 238 chains, 167 in one upright
  // column, the projection mostly in rows). Only where the column, its
  // names and its port fit; nothing else moves.
  const railSeated = new Set();
  // (a sheet past UPRIGHT_MAX_SYMBOLS never tries the candidate: no dry run)
  if (opts.railChains || symbols.length <= UPRIGHT_MAX_SYMBOLS) {
    const plain = (s) => !s.generic && !s.rot && s.pins.length === 2 && !PORT_KINDS.has(s.kind) && !xShift.has(s.id) &&
      s.pins.every(p => p.netId && (p.side === 'left' || p.side === 'right') && p.y === s.y &&
        Math.abs(Math.abs(p.x - s.x) - PIN_HALF) < 1e-9);
    const pinsOn = new Map();
    for (const s of symbols) for (const p of s.pins) if (p.netId && !PORT_KINDS.has(s.kind)) {
      if (!pinsOn.has(p.netId)) pinsOn.set(p.netId, []);
      pinsOn.get(p.netId).push({s, p});
    }
    const chains = [];
    for (const s of symbols) {
      if (!plain(s)) continue;
      const sup = s.pins.filter(p => isSupplyNet(p.netId));
      if (sup.length !== 1) continue;
      const rail = supplyKindOf(sup[0].netId);
      const chain = [s];
      let cur = s, net = s.pins.find(p => p !== sup[0]).netId, ok = true;
      for (;;) {
        const on = (pinsOn.get(net) ?? []).filter(x => x.s !== cur);
        if (on.length !== 1 || !plain(on[0].s) || chain.includes(on[0].s)) break;
        const nx = on[0].s, other = nx.pins.find(p => p !== on[0].p);
        if (isSupplyNet(other.netId)) { ok = false; break; }
        chain.push(nx); cur = nx; net = other.netId;
      }
      const ends = (pinsOn.get(net) ?? []).filter(x => x.s !== cur);
      if (!ok || !ends.length || chain.length > RAIL_CHAIN_MAX) continue;
      // a single part on a shared net is stage 6b's (it stands about its
      // own signal lead); a single part into one pin is a chain here
      if (chain.length === 1 && ends.length > 1) continue;
      chains.push({chain, rail, net, ends});
    }
    // (without the option, a dry run: the flag says a chain would seat, so
    // the candidate is drawn only on sheets where it changes something)
    if (chains.length) {
      const boxOf = (s) => {
        if (s.rot) return {l: s.x - 12, r: s.x + 14 + TEXT_ADVANCE * 9 * String(s.label || '').length,
          t: Math.min(...s.pins.map(p => p.y)) - 2, b: Math.max(...s.pins.map(p => p.y)) + 2};
        const xs = [s.x - PIN_HALF, s.x + PIN_HALF, ...s.pins.map(p => p.x)];
        const ys = s.pins.map(p => p.y);
        const half = s.pins.length > 2 ? Math.max(20, ((s.pinsPerSide || 1) - 1) * PIN_PITCH / 2 + 16) : 14;
        return {l: Math.min(...xs) - 4, r: Math.max(...xs) + 4,
          t: Math.min(s.y - half, ...ys) - 16, b: Math.max(s.y + half, ...ys) + (s.generic ? 2 : 12)};
      };
      const hit = (a, b) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;
      // rot 90 turns the left lead up, 270 turns it down
      const stand = (s, topPin, cx, cy) => {
        const rot = topPin.side === 'left' ? 90 : 270;
        return {rot, x: cx, y: cy, pins: s.pins.map(p => {
          const lx = p.x - s.x;
          const ly = rot === 90 ? lx : -lx;
          return {...p, side: ly < 0 ? 'top' : 'bottom', x: cx, y: cy + ly};
        })};
      };
      // longest first: a chain of three claims its column before a single part
      chains.sort((a, b) => b.chain.length - a.chain.length || a.chain[0].y - b.chain[0].y || a.chain[0].x - b.chain[0].x);
      // one chain's column, from the node-end lead (cx, ey) outward
      const column = ({chain, rail, net}, cx, ey) => {
        const up = rail === 'vcc';
        const order = [...chain].reverse();
        const nearPin = (s, i) => i === 0 ? s.pins.find(p => p.netId === net) : s.pins.find(p => order[i - 1].pins.some(q => q.netId === p.netId));
        const placed = order.map((s, i) => {
          const cy = ey + (up ? -1 : 1) * (PIN_HALF + i * (2 * PIN_HALF + DROP_GAP));
          const np = nearPin(s, i);
          return {s, ...stand(s, up ? s.pins.find(p => p !== np) : np, cx, cy)};
        });
        const boxes = placed.map(m => boxOf({...m.s, ...m, s: undefined}));
        // the rail end's port glyph
        const outer = boxes[boxes.length - 1];
        if (up) outer.t -= 22; else outer.b += 22;
        return {placed, boxes};
      };
      const width = (c) => { const bs = column(c, 0, 0).boxes; return Math.max(...bs.map(b => b.r)) - Math.min(...bs.map(b => b.l)); };
      // Chains into one shared node on one rail (four LED branches off an
      // op-amp output, lab-led-threshold) hang side by side off one pin, a
      // column each; else a chain alone.
      const groups = [];
      for (const c of chains) {
        const g = c.ends.length > 1 && groups.find(x => x[0].net === c.net && x[0].rail === c.rail);
        if (g) g.push(c); else groups.push([c]);
      }
      // A chain into a pin level with its part's centre (a base, a gate
      // output) turns a corner: its first part lies in line with the pin,
      // the rest stand in a column from that part's far lead (goldens:
      // 38-npn-switch's base resistor, pc90's LED off a gate output). A
      // pin offset toward the rail (a collector) takes the column itself.
      const centred = (e, up) => e.s.pins.length > 2 && (up ? e.s.y - e.p.y : e.p.y - e.s.y) < PIN_PITCH / 2;
      const lie = (s, near, x, y, dir) => {
        // flat, `near` lead facing back toward the pin (mirrored if needed)
        const want = dir > 0 ? 'left' : 'right';
        const flip = near.side !== want;
        return {s, flat: true, flip, x, y, pins: s.pins.map(p => {
          const side = p === near ? want : (want === 'left' ? 'right' : 'left');
          return {...p, side, x: x + (side === 'left' ? -PIN_HALF : PIN_HALF), y};
        })};
      };
      const trySeat = (group) => {
        const own = new Set(group.flatMap(c => c.chain));
        const up = group[0].rail === 'vcc';
        const want = up ? 'top' : 'bottom';
        const c0 = group[0].chain[0];
        // the pin fed: a 3+-lead part's first, one facing the rail, nearest
        const at = group[0].ends.filter(e => !own.has(e.s) && (e.p.side === want || e.p.side === 'left' || e.p.side === 'right'))
          .sort((a, b) => (a.s.pins.length > 2 ? 0 : 1) - (b.s.pins.length > 2 ? 0 : 1) ||
            (a.p.side === want ? 0 : 1) - (b.p.side === want ? 0 : 1) ||
            (Math.abs(a.p.x - c0.x) + Math.abs(a.p.y - c0.y)) - (Math.abs(b.p.x - c0.x) + Math.abs(b.p.y - c0.y)));
        const rest = symbols.filter(o => !own.has(o));
        // on the grid: art widths are fractional, and off-grid columns shift
        // the whole sheet off it (pc84-led-herz lost its op-amp leads in SVG)
        const pitch = Math.ceil((Math.max(...group.map(width)) + 8) / 10) * 10;
        for (const e of at) {
          const q = e.p;
          const dir = q.side === 'left' ? -1 : 1;
          const corner = q.side !== want && centred(e, up);
          if (corner && (group.length > 1 || group[0].chain.length < 2)) continue;
          const eb = boxOf(e.s);
          // the corner: the part at the node lies in line with the pin, the
          // column starts from its far lead (fx, q.y)
          let flat = null, fx = q.x;
          if (corner) {
            const c = group[0], s0 = c.chain[c.chain.length - 1];
            const near = s0.pins.find(p => p.netId === c.net);
            const lx = q.x + dir * (PENDANT_LINK + PIN_HALF);
            flat = lie(s0, near, lx, q.y, dir);
            fx = lx + dir * PIN_HALF;
          }
          const x0s = q.side === want ? [q.x] : [1, 2, 3].map(k => fx + dir * (k * PIN_PITCH + 6));
          for (const x0 of x0s) for (const g of [PIN_HALF, PIN_HALF + PIN_PITCH, PIN_HALF + 2 * PIN_PITCH]) {
            const ey = q.y + (up ? -g : g); // the node-end leads
            const cols = group.map((c, k) => {
              if (!flat) return column(c, x0 + dir * k * pitch, ey);
              const tail = {...c, chain: c.chain.slice(0, -1), net: flat.pins.find(p => p.netId !== c.net).netId};
              return column(tail, x0, ey);
            });
            const xs = [q.x, ...cols.map((_, k) => x0 + dir * k * pitch)];
            // the wire from the pin out along the node and down (up) each column
            const wire = [{l: Math.min(...xs) - 2, r: Math.max(...xs) + 2, t: q.y - 2, b: q.y + 2},
              ...cols.map((_, k) => { const cx = x0 + dir * k * pitch; return {l: cx - 2, r: cx + 2, t: Math.min(ey, q.y) - 2, b: Math.max(ey, q.y) + 2}; })];
            const boxes = cols.flatMap(c => c.boxes);
            if (flat) boxes.push(boxOf({...flat.s, ...flat, s: undefined, rot: undefined}));
            if ([...boxes, ...wire].some(b => rest.some(o => o !== e.s && hit(b, boxOf(o))))) continue;
            // the fed part itself: only the wire's own corridor may touch it
            if (boxes.some(b => hit(b, eb))) continue;
            return {e, placed: [...cols.flatMap(c => c.placed), ...(flat ? [flat] : [])]};
          }
        }
        return null;
      };
      const seat = ({e, placed}, key) => {
        flags.railChains = true;
        if (!(flags.railChainIds ??= []).includes(key)) flags.railChainIds.push(key);
        if (!opts.railChains) return;
        for (const m of placed) {
          const s = m.s;
          s.x = m.x; s.y = m.y; s.pins = m.pins; s.col = e.s.col;
          if (m.flat) { delete s.rot; if (m.flip) { if (s.flipped) delete s.flipped; else s.flipped = true; } } else s.rot = m.rot;
          delete s.pendant; railSeated.add(s);
        }
      };
      // a chip's outputs driving three or more chains are a bank people
      // draw in rows (pc105's decoder LEDs, lab-counter-timer's counter
      // outputs); left as they are
      const chipNets = new Map();
      for (const c of chains) for (const e of c.ends) if (e.s.pins.length > 2) {
        if (!chipNets.has(e.s.id)) chipNets.set(e.s.id, new Set());
        chipNets.get(e.s.id).add(c.net);
      }
      const banked = (c) => c.ends.some(e => (chipNets.get(e.s.id)?.size ?? 0) >= RAIL_BANK_MIN);
      // (an array names the groups to seat, by their first chain's rail part)
      const only = Array.isArray(opts.railChains) ? new Set(opts.railChains) : null;
      for (const group of groups) {
        if (group.some(c => c.chain.some(s => RAIL_CHAIN_SKIP.has(s.kind)) || banked(c))) continue;
        const key = group[0].chain[0].id;
        if (only && !only.has(key)) continue;
        const before = flags.railChainIds?.length ?? 0;
        const fits = group.length > 1 && group.every(c => !c.chain.some(s => railSeated.has(s))) ? trySeat(group) : null;
        if (fits) seat(fits, key);
        else for (const c of group) {
          if (c.chain.some(s => railSeated.has(s))) continue;
          const one = trySeat([c]);
          if (one) seat(one, key);
        }
        if (!opts.railChains && (flags.railChainIds?.length ?? 0) > before && flags.railChainIds.length >= RAIL_SINGLE_TRIES) break;
      }
      if (opts.railChains) flags.railSeated = [...railSeated].map(s => s.id);
    }
  }

  // Stage 6b, upright parts. A two-lead part between a supply rail and a
  // shared signal net (a bus pull-up, a pull-down, a decoupling cap) is
  // drawn standing, its supply lead outward: VCC above, GND below, as
  // people draw them (goldens: two-lead parts upright in 61% of cases, the
  // projection in none). Only where the standing part and its name fit.
  if (opts.upright) {
    const boxOf = (s) => {
      // standing: the port glyph needs room at the supply end, the signal
      // lead only its stub
      if (s.rot) {
        const vccTop = s.pins.some(p => p.side === 'top' && isSupplyNet(p.netId));
        return {l: s.x - 12, r: s.x + 14 + TEXT_ADVANCE * 9 * String(s.label || '').length,
          t: s.y - PIN_HALF - (vccTop ? 22 : 2), b: s.y + PIN_HALF + (vccTop ? 2 : 22)};
      }
      const xs = [s.x - PIN_HALF, s.x + PIN_HALF, ...s.pins.map(p => p.x)];
      const ys = s.pins.map(p => p.y);
      const half = s.pins.length > 2 ? Math.max(20, ((s.pinsPerSide || 1) - 1) * PIN_PITCH / 2 + 16) : 14;
      // name above; a value below only for art (a generic box has none)
      return {l: Math.min(...xs) - 4, r: Math.max(...xs) + 4,
        t: Math.min(s.y - half, ...ys) - 16, b: Math.max(s.y + half, ...ys) + (s.generic ? 2 : 12)};
    };
    const hit = (a, b) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;
    const stood = [];
    const flatTwo = (s) => !s.generic && s.pins.length === 2 && !PORT_KINDS.has(s.kind) && !s.rot &&
      s.pins.every(p => (p.side === 'left' || p.side === 'right') && p.y === s.y &&
        Math.abs(Math.abs(p.x - s.x) - PIN_HALF) < 1e-9);
    const acrossRails = (s) => {
      const k = s.pins.map(p => (p.netId ? supplyKindOf(p.netId) : null));
      return k[0] && k[1] && k[0] !== k[1];
    };
    // Stage 11c, decoupling banks. Parts across the rails (VCC to GND: the
    // decoupling caps beside a chip) were laid one per row in a column, so
    // none could stand -- each was blocked by the next. People draw such a
    // bank as a row of upright parts, VCC up and GND down (human KiCad
    // sheets: 70 of 89 upright, on 19 sheets; flat on 5). Every pin is a
    // power port, so the bank moves without a wire: it is re-laid as a grid
    // in its column's own width, the parts below move down by what it grew,
    // and nothing changes if the grid would touch anything.
    if (!opts.noShunt && !opts.noBank) {
      const byCol = new Map();
      for (const s of symbols) if (flatTwo(s) && acrossRails(s)) {
        if (!byCol.has(s.col)) byCol.set(s.col, []);
        byCol.get(s.col).push(s);
      }
      for (const group of byCol.values()) {
        if (group.length < 2) continue;
        group.sort((a, b) => a.y - b.y || a.x - b.x);
        const stand = (s, cx, cy) => {
          const lead = s.pins.find(p => supplyKindOf(p.netId) === 'vcc');
          const rot = lead.side === 'left' ? 90 : 270;
          return {...s, x: cx, y: cy, rot, pins: s.pins.map(p => {
            const lx = p.x - s.x;
            const ly = rot === 90 ? lx : -lx;
            return {...p, side: ly < 0 ? 'top' : 'bottom', x: cx, y: cy + ly};
          })};
        };
        const proto = group.map(s => boxOf(stand(s, 0, 0)));
        const px = Math.max(...proto.map(b => b.r - b.l)) + 8;
        const py = Math.max(...proto.map(b => b.b - b.t)) + 6;
        const oldBoxes = group.map(boxOf);
        const left = Math.min(...oldBoxes.map(b => b.l));
        const top = Math.min(...oldBoxes.map(b => b.t));
        const oldBottom = Math.max(...oldBoxes.map(b => b.b));
        const rest = symbols.filter(o => !group.includes(o));
        // the room to the right: up to the nearest box of another column
        // beside the bank's rows
        const fence = Math.min(...rest.filter(o => o.col !== group[0].col)
          .map(boxOf).filter(b => b.l >= left - 1 && b.t < oldBottom + py * group.length && b.b > top)
          .map(b => b.l), Infinity);
        const perRow = Math.max(1, Math.min(group.length, Math.floor((Math.min(fence, left + px * group.length) - left) / px + 1e-9)));
        const rows = Math.ceil(group.length / perRow);
        const placed = group.map((s, i) => {
          const c = i % perRow, r = Math.floor(i / perRow);
          const b0 = proto[i];
          return stand(s, left - b0.l + c * px, top - b0.t + r * py);
        });
        const newBottom = Math.max(...placed.map(c => boxOf(c).b));
        const grow = Math.max(0, newBottom - oldBottom);
        const below = rest.filter(o => o.col === group[0].col && boxOf(o).t >= oldBottom - 1);
        const shifted = new Map(below.map(o => [o, {...o, y: o.y + grow, pins: o.pins.map(q => ({...q, y: q.y + grow}))}]));
        const view = rest.map(o => shifted.get(o) ?? o);
        const clash = placed.some(c => view.some(o => hit(boxOf(c), boxOf(o))))
          || [...shifted.values()].some(m => rest.some(o => !shifted.has(o) && hit(boxOf(m), boxOf(o))));
        if (clash || rows * perRow < group.length) continue;
        for (const o of below) { o.y += grow; for (const q of o.pins) q.y += grow; }
        group.forEach((s, i) => { const c = placed[i]; s.x = c.x; s.y = c.y; s.rot = c.rot; s.pins = c.pins; stood.push(s); });
      }
    }
    for (const s of symbols) {
      if (stood.includes(s) || xShift.has(s.id)) continue;
      if (s.generic || s.pins.length !== 2 || PORT_KINDS.has(s.kind)) continue;
      if (s.pendant && opts.noShunt) continue;
      if (!s.pins.every(p => (p.side === 'left' || p.side === 'right') && p.y === s.y &&
        Math.abs(Math.abs(p.x - s.x) - PIN_HALF) < 1e-9)) continue;
      const sup = s.pins.filter(p => p.netId && isSupplyNet(p.netId));
      // Stage 10: a source between VCC and GND stands too, + up
      // (goldens: 12 of 12 upright, the projection 0).
      const across = sup.length === 2 && !opts.noShunt &&
        supplyKindOf(sup[0].netId) !== supplyKindOf(sup[1].netId);
      if (sup.length !== 1 && !across) continue;
      const top = across ? sup.find(p => supplyKindOf(p.netId) === 'vcc') : null;
      const sig = across ? null : s.pins.find(p => p !== sup[0]);
      // Stage 10: the signal net may be a plain pair as well (a pull-up on
      // one input: goldens 36 of 44 upright, the projection 2).
      if (!across && (!sig.netId || (netPins.get(sig.netId) ?? []).length < (opts.noShunt ? 3 : 2))) continue;
      // ...but not an LED on a pair: in a bank people lay them in rows
      // (goldens: 13 of 37 upright); a chain from a driver pin is 7c's.
      if (!across && !opts.noShunt && LIGHT_KINDS.has(s.kind) && (netPins.get(sig.netId) ?? []).length === 2) continue;
      const up = across || supplyKindOf(sup[0].netId) === 'vcc';
      const lead = across ? top : sup[0];
      // rot 90 turns the left lead up, 270 turns it down
      const rot = (lead.side === 'left') === up ? 90 : 270;
      const turnedAt = (cx, cy) => s.pins.map(p => {
        const lx = p.x - s.x;
        const ly = rot === 90 ? lx : -lx;
        return {...p, side: ly < 0 ? 'top' : 'bottom', x: cx, y: cy + ly};
      });
      // Stage 10: first about the SIGNAL lead, which then stays where its
      // wire already ends; then about the centre, as before.
      const centres = [];
      if (sig && !opts.noShunt) {
        const ly = (rot === 90 ? 1 : -1) * (sig.x - s.x);
        centres.push([sig.x, sig.y - ly]);
      }
      centres.push([s.x, s.y]);
      for (const [cx, cy] of centres) {
        const cand = {...s, x: cx, y: cy, rot, pins: turnedAt(cx, cy)};
        const cb = boxOf(cand);
        const blockers = symbols.filter(o => o !== s && hit(cb, boxOf(o)));
        if (blockers.length) {
          // Stage 10: a part standing down to GND blocked only by parts
          // BELOW it in its own column makes room: that column's lower
          // parts move down (nothing is routed yet; the sheet's cost decides).
          // A part standing UP to VCC moves the parts ABOVE it up instead.
          if (opts.noShunt || across) continue;
          const beyond = (o) => up ? boxOf(o).b < s.y : boxOf(o).t > s.y;
          if (!blockers.every(o => o.col === s.col && beyond(o))) continue;
          const delta = (up ? -1 : 1) * (Math.max(...blockers.map(o => up ? boxOf(o).b - cb.t : cb.b - boxOf(o).t)) + 4);
          const side = symbols.filter(o => o !== s && o.col === s.col && (up ? o.y < s.y : o.y > s.y));
          const moved = side.map(o => ({...o, y: o.y + delta, pins: o.pins.map(p => ({...p, y: p.y + delta}))}));
          const others = symbols.filter(o => o !== s && !side.includes(o));
          if (moved.some(m => others.some(o => hit(boxOf(m), boxOf(o))) || hit(boxOf(m), cb))) continue;
          for (const o of side) { o.y += delta; for (const p of o.pins) p.y += delta; }
        }
        s.x = cx; s.y = cy; s.rot = rot; s.pins = cand.pins;
        stood.push(s);
        break;
      }
    }

    // Stage 10: rows chosen while a part lay flat can be upside down once it
    // stands: battery + -> R on the BOTTOM row, - -> LED on the top, and the
    // return wire has no drawable path (it fell back to labels). When each
    // lead has exactly one partner and the two partners share a column, the
    // top lead's partner takes the upper row.
    if (!opts.noShunt) {
      const partnerOf = (s, pin) => {
        const others = (netPins.get(pin.netId) ?? []).filter(t => t.part !== s.id);
        return others.length === 1 ? symbols.find(o => o.id === others[0].part) ?? null : null;
      };
      for (const s of stood) {
        const [hi, lo] = [...s.pins].sort((a, b) => a.y - b.y);
        if (!hi.netId || !lo.netId) continue;
        const pa = partnerOf(s, hi); const pb = partnerOf(s, lo);
        if (!pa || !pb || pa === pb || pa === s || pb === s) continue;
        if (Math.abs(pa.x - pb.x) > 1 || pa.y <= pb.y) continue;
        const dy = pa.y - pb.y;
        const movedA = {...pa, y: pa.y - dy, pins: pa.pins.map(p => ({...p, y: p.y - dy}))};
        const movedB = {...pb, y: pb.y + dy, pins: pb.pins.map(p => ({...p, y: p.y + dy}))};
        const rest = symbols.filter(o => o !== pa && o !== pb);
        if ([movedA, movedB].some(m => rest.some(o => hit(boxOf(m), boxOf(o))))) continue;
        for (const [o, d] of [[pa, -dy], [pb, dy]]) { o.y += d; for (const p of o.pins) p.y += d; }
      }

      // Stage 10: a pull-up and a switch to GND on one input, stood in one
      // column from their own rows, end up inverted -- the switch above,
      // reaching down past the pull-up that reaches up (19-logic-or-gate).
      // Flip them so both hang from one point on the signal: VCC part above,
      // GND part below, the textbook input.
      const sigPin = (s) => s.pins.find(p => p.netId && !isSupplyNet(p.netId));
      const railOf = (s) => { const p = s.pins.find(q => q.netId && isSupplyNet(q.netId)); return p ? supplyKindOf(p.netId) : null; };
      for (const u of stood) {
        if (railOf(u) !== 'vcc') continue;
        const su = sigPin(u);
        if (!su) continue;
        const d = stood.find(o => o !== u && railOf(o) === 'gnd' && sigPin(o)?.netId === su.netId &&
          Math.abs(o.x - u.x) <= 1 && o.y < u.y);
        if (!d) continue;
        const sd = sigPin(d);
        const top = Math.min(...u.pins.map(p => p.y), ...d.pins.map(p => p.y));
        const du = top - Math.min(...u.pins.map(p => p.y));
        const dd = (su.y + du) - sd.y;
        const mu = {...u, y: u.y + du, pins: u.pins.map(p => ({...p, y: p.y + du}))};
        const md = {...d, y: d.y + dd, pins: d.pins.map(p => ({...p, y: p.y + dd}))};
        const rest = symbols.filter(o => o !== u && o !== d);
        if ([mu, md].some(m => rest.some(o => hit(boxOf(m), boxOf(o))))) continue;
        for (const [o, k] of [[u, du], [d, dd]]) { o.y += k; for (const p of o.pins) p.y += k; }
      }
    }

    // Stage 7c, chains dropping to ground. A driver pin -> series part ->
    // part to GND (01-blink: D13 -> resistor -> LED -> GND) is drawn the way
    // people draw it: both parts standing in the series part's column, the
    // first just below the driver's row, the second below it, ground last.
    const plainTwo = (s) => !s.generic && !s.rot && s.pins.length === 2 && !PORT_KINDS.has(s.kind) && !xShift.has(s.id) &&
      s.pins.every(p => (p.side === 'left' || p.side === 'right') && p.y === s.y &&
        Math.abs(Math.abs(p.x - s.x) - PIN_HALF) < 1e-9);
    const stand = (s, topPin, cy) => {
      // rot 90 turns the left lead up, 270 turns it down
      const rot = topPin.side === 'left' ? 90 : 270;
      return {...s, y: cy, rot, pins: s.pins.map(p => {
        const lx = p.x - s.x;
        const ly = rot === 90 ? lx : -lx;
        return {...p, side: ly < 0 ? 'top' : 'bottom', x: s.x, y: cy + ly};
      })};
    };
    for (const s of symbols) {
      if (!plainTwo(s) || s.pins.some(p => !p.netId || isSupplyNet(p.netId))) continue;
      for (const m of s.pins) {
        const x = s.pins.find(p => p !== m);
        const mates = netPins.get(m.netId) ?? [];
        if (mates.length !== 2) continue;
        const t = mates.find(t => t.part !== s.id);
        const s2 = t && symbols.find(o => o.id === t.part);
        if (!s2 || !plainTwo(s2)) continue;
        const g = s2.pins.find(p => p.netId !== m.netId);
        if (!g?.netId || supplyKindOf(g.netId) !== 'gnd') continue;
        // the driver: another symbol's pin on x's net, in this row
        const driven = symbols.some(o => o !== s && o !== s2 &&
          o.pins.some(p => p.netId === x.netId && Math.abs(p.y - s.y) <= PIN_PITCH));
        if (!driven) continue;
        const y1 = s.y + PIN_HALF + DROP_GAP;
        const a = stand(s, x, y1);
        const top2 = s2.pins.find(p => p.netId === m.netId);
        const b = stand({...s2, x: s.x, pins: s2.pins.map(p => ({...p, x: s.x + (p.x - s2.x)}))}, top2, y1 + 2 * PIN_HALF + DROP_GAP);
        const ab = boxOf(a), bb = boxOf(b);
        if (symbols.some(o => o !== s && o !== s2 && (hit(ab, boxOf(o)) || hit(bb, boxOf(o))))) continue;
        s.y = a.y; s.rot = a.rot; s.pins = a.pins;
        s2.x = b.x; s2.y = b.y; s2.rot = b.rot; s2.pins = b.pins; delete s2.pendant;
        break;
      }
    }

    // Stage 11r, idiom templates (owner ruling 2026-12-23): a recognised
    // textbook subcircuit (schematic-idioms.js) is drawn the way the
    // textbook draws it, as one more candidate the sheet's cost judges.
    // A divider stands in ONE column, VCC on top, the tap between; a 555's
    // timing parts stand Ra, Rb, Ct top to bottom beside the chip.
    const idioms = findIdioms(electrical, nets, supplyKindOf);
    // (a follower has a template only in the cluster candidate)
    if (idioms.some(i => i.idiom !== 'follower')) flags.idioms = true;
    if (idioms.some(i => ['inverting', 'noninverting', 'follower', 'comparator'].includes(i.idiom))) flags.opampIdiom = true;
    if (opts.idioms) {
      const symOf = (id) => symbols.find(o => o.id === id);
      const two = (o) => o && !o.generic && o.pins.length === 2 && !PORT_KINDS.has(o.kind);
      // the original left lead turns up at rot 90 (as stand() above)
      const origLeft = (o, p) => (o.rot ? (o.rot === 90) === (p.side === 'top') : p.side === 'left');
      const standAt = (o, topPin, x, cy) => {
        const rot = origLeft(o, topPin) ? 90 : 270;
        return {...o, x, y: cy, rot, pins: o.pins.map(p => p === topPin
          ? {...p, side: 'top', x, y: cy - PIN_HALF} : {...p, side: 'bottom', x, y: cy + PIN_HALF})};
      };
      const place = (moves) => {
        const own = new Set(moves.map(([o]) => o));
        if (moves.some(([, m]) => symbols.some(o => !own.has(o) && hit(boxOf(m), boxOf(o))))) return false;
        for (const [o, m] of moves) { o.x = m.x; o.y = m.y; o.rot = m.rot; o.pins = m.pins; delete o.pendant; }
        return true;
      };
      const pitch = 2 * PIN_HALF + DROP_GAP + 14;
      for (const {idiom, roles} of idioms) {
        if (idiom === 'divider' || idiom === 'comparator') {
          const t = symOf(roles.top), b = symOf(roles.bot);
          if (!two(t) || !two(b)) continue;
          const tTop = t.pins.find(p => supplyKindOf(p.netId) === 'vcc');
          const bTop = b.pins.find(p => supplyKindOf(p.netId) !== 'gnd');
          if (!tTop || !bTop) continue;
          // stage 11t: a divider feeding one side pin of a chip or amplifier
          // (a comparator's reference) stands beside that pin, the leads
          // meeting at the tap level with it, one straight wire across
          const tap = t.pins.find(p => p !== tTop)?.netId;
          const fed = !opts.noDividerBeside && tap && symbols.filter(o => o !== t && o !== b && o.pins.length >= 3)
            .flatMap(o => o.pins.filter(p => p.netId === tap && (p.side === 'left' || p.side === 'right')));
          if (fed && fed.length === 1) {
            const q = fed[0], dir = q.side === 'left' ? -1 : 1;
            let done = false;
            for (const dx of [40, 60, 90]) {
              const x = q.x + dir * dx;
              if (place([[t, standAt(t, tTop, x, q.y - PIN_HALF)], [b, standAt(b, bTop, x, q.y + PIN_HALF)]])) { done = true; break; }
            }
            if (done) continue;
          }
          // keep the top resistor where it is and hang the bottom one under
          // it, else the other way round
          place([[t, standAt(t, tTop, t.x, t.y)], [b, standAt(b, bTop, t.x, t.y + pitch)]]) ||
            place([[t, standAt(t, tTop, b.x, b.y - pitch)], [b, standAt(b, bTop, b.x, b.y)]]);
        } else if (idiom === 'follower') {
          // stage 11x-idioms, the cluster candidate only: the triangle
          // reads left to right (a mirrored one is turned back), and a load
          // to a supply rail hangs off OUT on its right
          if (!opts.idiomCluster) continue;
          const u = symOf(roles.u), load = symOf(roles.load);
          if (!u || u.generic || u.rot) continue;
          const anchors = shapeFor(u.kind, u.params ?? {})?.anchors;
          if (!anchors) continue;
          const upins = u.pins.map(p => {
            const a = anchors[String(p.netName ?? p.name).toLowerCase()] ??
              anchors[{'1_neg': 'inn', '1_pos': 'inp', '1_out': 'out'}[String(p.name).toLowerCase()]];
            return a ? {...p, side: a.side, x: u.x + a.x, y: u.y + a.y} : null;
          });
          if (upins.some(p => !p)) continue;
          if (u.flipped && place([[u, {...u, pins: upins}]])) delete u.flipped;
          const outp = u.flipped ? null : u.pins.find(p => p.side === 'right' && p.netId && load?.pins.some(q => q.netId === p.netId));
          // (a load already right of OUT stays: pc54's hangs under the joint)
          if (!outp || !two(load) || load.x > outp.x) continue;
          const sig = load.pins.find(q => q.netId === outp.netId), sup = load.pins.find(q => q !== sig);
          const k = sup?.netId ? supplyKindOf(sup.netId) : null;
          if (!k) continue;
          for (const dx of [24, 48]) {
            const m = k === 'gnd' ? standAt(load, sig, outp.x + dx, outp.y + 24 + PIN_HALF) : standAt(load, sup, outp.x + dx, outp.y - 24 - PIN_HALF);
            if (place([[load, m]])) break;
          }
        } else if (idiom === 'switch') {
          // the load stands over the collector, its far lead up; the base
          // resistor lies level with the base, to the left
          const q = symOf(roles.q), load = symOf(roles.load), rb = symOf(roles.rb);
          if (!q || !two(load)) continue;
          const c = q.pins.find(p => p.netId && load.pins.some(l => l.netId === p.netId));
          if (!c || (c.side !== 'left' && c.side !== 'right')) continue;
          const up = load.pins.find(l => l.netId !== c.netId);
          if (!up) continue;
          const moves = [];
          for (const dx of [24, 48, 0]) {
            const x = c.x + (c.side === 'right' ? dx : -dx);
            if (place([[load, standAt(load, up, x, c.y - 24 - PIN_HALF)]])) { moves.push(load); break; }
          }
          const b = two(rb) && q.pins.find(p => p.netId && rb.pins.some(r => r.netId === p.netId));
          if (b && b.side === 'left' && rb.rot == null) {
            const inner = rb.pins.find(r => r.netId === b.netId), outer = rb.pins.find(r => r !== inner);
            const cx = b.x - 24 - PIN_HALF;
            const m = {...rb, x: cx, y: b.y, rot: 0, pins: rb.pins.map(r => r === inner
              ? {...r, side: 'right', x: cx + PIN_HALF, y: b.y} : {...r, side: 'left', x: cx - PIN_HALF, y: b.y})};
            if (outer && place([[rb, m]])) {
              rb.rot = undefined;
              if (inner.side !== 'right') { if (rb.flipped) delete rb.flipped; else rb.flipped = true; }
            }
          }
        } else if (idiom === '555-astable') {
          const u = symOf(roles.u), ra = symOf(roles.ra), rb = symOf(roles.rb), ct = symOf(roles.ct);
          if (!u || !two(ra) || !two(rb) || !two(ct)) continue;
          const dis = u.pins.find(p => p.netId && rb.pins.some(q => q.netId === p.netId) && ra.pins.some(q => q.netId === p.netId));
          if (!dis || (dis.side !== 'left' && dis.side !== 'right')) continue;
          const raTop = ra.pins.find(p => p.netId !== dis.netId);
          const rbTop = rb.pins.find(p => p.netId === dis.netId);
          const ctTop = ct.pins.find(p => supplyKindOf(p.netId) !== 'gnd');
          if (!raTop || !rbTop || !ctTop) continue;
          // the datasheet order on the timing side: discharge, threshold,
          // trigger from the top (a generic box may list them otherwise),
          // so the column hangs off the discharge node without crossing
          const side = u.pins.filter(p => p.side === dis.side);
          const thr = side.find(p => p !== dis && p.netId === ctTop.netId && /thr/i.test(p.name ?? ''));
          const trg = side.find(p => p !== dis && p !== thr && p.netId === ctTop.netId);
          const pinsBefore = u.pins.map(p => ({...p}));
          if (u.generic && thr) {
            const trio = [dis, thr, trg].filter(Boolean);
            const ys = trio.map(p => p.y).sort((m, n) => m - n);
            trio.forEach((p, i) => { p.y = ys[i]; });
          }
          const node = dis.y;
          const edge = dis.side === 'right' ? Math.max(...u.pins.map(p => p.x)) : Math.min(...u.pins.map(p => p.x));
          let ok = false;
          for (const k of [0, 1, 2, 3]) {
            const x = edge + (dis.side === 'right' ? 1 : -1) * (70 + 50 * k);
            // leads meet end to end: the meeting points are the nodes
            const rbY = node + PIN_HALF;
            ok = place([[ra, standAt(ra, raTop, x, node - PIN_HALF)], [rb, standAt(rb, rbTop, x, rbY)],
              [ct, standAt(ct, ctTop, x, rbY + 2 * PIN_HALF)]]);
            if (ok) break;
          }
          if (!ok) u.pins.forEach((p, i) => { p.y = pinsBefore[i].y; });
        } else if (idiom === 'inverting' || idiom === 'noninverting') {
          // stage 11t: the feedback resistor over the triangle, lead to lead
          // from - to OUT; the input resistor level with - (inverting), or
          // the resistor to ground continuing the feedback row (non-inverting)
          const u = symOf(roles.u), rf = symOf(roles.rf), rx = symOf(roles.rin ?? roles.rg);
          if (!u || u.generic || !two(rf) || !two(rx)) continue;
          const art = shapeFor(u.kind, u.params ?? {});
          const anchors = art?.anchors;
          if (!anchors || u.rot) continue;
          // a mirrored triangle (OUT to the left) is turned back: the
          // textbook amplifier reads left to right
          const upins = u.pins.map(p => {
            const a = anchors[String(p.netName ?? p.name).toLowerCase()] ??
              anchors[{'1_neg': 'inn', '1_pos': 'inp', '1_out': 'out'}[String(p.name).toLowerCase()]];
            return a ? {...p, side: a.side, x: u.x + a.x, y: u.y + a.y} : null;
          });
          if (upins.some(p => !p)) continue;
          const inn = upins.find(p => p.netId && rf.pins.some(q => q.netId === p.netId) && rx.pins.some(q => q.netId === p.netId));
          const outp = upins.find(p => p !== inn && p.netId && rf.pins.some(q => q.netId === p.netId));
          if (!inn || !outp || inn.side !== 'left' || outp.side !== 'right') continue;
          const lie = (o, innerPin, cx, y, innerRight) => {
            const m = {...o, x: cx, y, rot: 0, pins: o.pins.map(q => (q === innerPin) === innerRight
              ? {...q, side: 'right', x: cx + PIN_HALF, y} : {...q, side: 'left', x: cx - PIN_HALF, y})};
            // the art's own left lead keeps the left unless it must swap
            const leftNow = m.pins.find(q => q.side === 'left');
            const leftOrig = o.pins.find(q => q.name === leftNow.name);
            m.flipped = !!o.flipped !== !origLeft(o, leftOrig) ? true : undefined;
            if (!m.flipped) delete m.flipped;
            return m;
          };
          const hasTop = upins.some(p => p.side === 'top');
          const rfIn = rf.pins.find(q => q.netId === inn.netId);
          const rxIn = rx.pins.find(q => q.netId === inn.netId);
          // where the amplifier stands now first, then the whole group
          // shifted by up to two rows / columns
          let okp = false, um, rfm, rxm;
          for (const [dx, dy] of [[0, 0], [0, 60], [0, 120], [80, 0], [-80, 0], [80, 60], [-80, 60], [0, -60], [160, 0], [-160, 0]]) {
            const sh = (p) => ({...p, x: p.x + dx, y: p.y + dy});
            const ipin = sh(inn), opin = sh(outp);
            um = {...u, x: u.x + dx, y: u.y + dy, pins: upins.map(sh)};
            if (u.flipped) delete um.flipped;
            const fy = um.y - (hasTop ? 60 : 40);
            rfm = lie(rf, rfIn, (ipin.x + opin.x) / 2, fy, false);
            rxm = idiom === 'inverting'
              ? lie(rx, rxIn, ipin.x - 20 - PIN_HALF, ipin.y, true)
              : lie(rx, rxIn, ipin.x - PIN_HALF, fy, true);
            if ((okp = place([[u, um], [rf, rfm], [rx, rxm]]))) break;
          }
          // stage 11u: no free offset (a crowded sheet): make room. At the
          // amplifier's own place, everything in the template's columns
          // from its top down moves one band lower; the cost judges it.
          if (!okp) {
            um = {...u, pins: upins};
            if (u.flipped) delete um.flipped;
            const fy = um.y - (hasTop ? 60 : 40);
            rfm = lie(rf, rfIn, (inn.x + outp.x) / 2, fy, false);
            rxm = idiom === 'inverting' ? lie(rx, rxIn, inn.x - 20 - PIN_HALF, inn.y, true) : lie(rx, rxIn, inn.x - PIN_HALF, fy, true);
            const bs = [um, rfm, rxm].map(boxOf);
            const reg = {l: Math.min(...bs.map(q => q.l)), r: Math.max(...bs.map(q => q.r)), t: Math.min(...bs.map(q => q.t)), b: Math.max(...bs.map(q => q.b))};
            const own = new Set([u, rf, rx]);
            // what starts inside or below the region moves; a part reaching
            // in from above stays (and blocks the template)
            const movers = symbols.filter(o => { if (own.has(o)) return false; const q = boxOf(o); return q.r > reg.l && q.l < reg.r && q.b > reg.t && q.t >= reg.t - 20; });
            const h = movers.length ? reg.b + 12 - Math.min(...movers.map(o => boxOf(o).t)) : 0;
            const shift = (d) => { for (const o of movers) { o.y += d; for (const q of o.pins) q.y += d; } };
            shift(h);
            okp = movers.length > 0 && place([[u, um], [rf, rfm], [rx, rxm]]);
            if (!okp) shift(-h);
            if (!okp) {
              // else the whole group goes below everything in its columns
              const below = Math.max(...symbols.filter(o => !own.has(o)).map(boxOf).filter(q => q.r > reg.l && q.l < reg.r).map(q => q.b), reg.t - 12);
              const dy = below + 12 - reg.t;
              const sh = (m) => ({...m, y: m.y + dy, pins: m.pins.map(q => ({...q, y: q.y + dy}))});
              const [a1, a2, a3] = [um, rfm, rxm].map(sh);
              if ((okp = place([[u, a1], [rf, a2], [rx, a3]]))) [um, rfm, rxm] = [a1, a2, a3];
            }
          }
          if (okp) {
            if (!um.flipped) delete u.flipped;
            for (const [o, m] of [[rf, rfm], [rx, rxm]]) { if (m.flipped) o.flipped = true; else delete o.flipped; o.rot = undefined; }
          }
        }
      }
    }
  }

  // Stage 11t: parallel two-lead parts face the same way (see
  // alignedParallel). A horizontal pair in one column: the lower one's pins
  // swap ends (mirrored art); an upright pair in one row: rot 90 <-> 270.
  {
    const twoLead = symbols.filter(o => !o.generic && o.pins.length === 2 && !PORT_KINDS.has(o.kind) && o.pins.every(q => q.netId));
    const key = (o) => o.pins.map(q => q.netId).sort().join('\u0000');
    const groups = new Map();
    for (const o of twoLead) { const k = key(o); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(o); }
    for (const g of groups.values()) {
      if (g.length < 2) continue;
      const ref = g[0];
      for (const o of g.slice(1)) {
        const flat = (x) => x.pins.every(q => q.side === 'left' || q.side === 'right');
        const sameCol = flat(ref) && flat(o) && Math.abs(o.x - ref.x) < 2;
        const sameRow = !flat(ref) && !flat(o) && Math.abs(o.y - ref.y) < 2;
        if (!sameCol && !sameRow) continue;
        const firstOf = (x) => x.pins.find(q => q.side === (sameCol ? 'left' : 'top')).netId;
        if (firstOf(o) === firstOf(ref)) continue;
        flags.parallel = true;
        if (!opts.alignParallel) continue;
        const [p1, p2] = o.pins;
        [p1.x, p2.x, p1.y, p2.y, p1.side, p2.side] = [p2.x, p1.x, p2.y, p1.y, p2.side, p1.side];
        if (sameCol) { if (o.flipped) delete o.flipped; else o.flipped = true; }
        else o.rot = o.rot === 90 ? 270 : 90;
      }
    }
  }

  // Stage 11w: a two-lead part whose pins face away from their partners
  // (an LED drawn anode-right with its driver to the left and its resistor
  // to the right: both wires loop round it, pc98) swaps ends. See
  // facedChains; parts in a parallel group keep alignParallel's choice.
  {
    const DIR = {left: [-1, 0], right: [1, 0], top: [0, -1], bottom: [0, 1]};
    const pk = (o) => o.pins.map(q => q.netId).sort().join('\u0000');
    const count = new Map();
    for (const o of symbols) if (o.pins.length === 2) count.set(pk(o), (count.get(pk(o)) ?? 0) + 1);
    const behind = (q, x, y, side, self) => {
      if (isSupplyNet(q.netId)) return 0;
      const [dx, dy] = DIR[side] ?? [0, 0];
      let n = 0;
      for (const o of symbols) {
        if (o === self) continue;
        for (const r of o.pins) if (r.netId === q.netId && ((r.x - x) * dx + (r.y - y) * dy) < -30) n++;
      }
      return n;
    };
    for (const o of symbols) {
      if (o.generic || o.pins.length !== 2 || PORT_KINDS.has(o.kind) || !o.pins.every(q => q.netId)) continue;
      // a supply pin is a port glyph: it has no wire to loop (a resistor to
      // ground under its LED, pc98)
      if (o.pins.every(q => isSupplyNet(q.netId)) || count.get(pk(o)) > 1) continue;
      const [p1, p2] = o.pins;
      const flat = p1.side === 'left' || p1.side === 'right';
      const upright = !flat && (o.rot === 90 || o.rot === 270);
      if (!flat && !upright) continue;
      const now = behind(p1, p1.x, p1.y, p1.side, o) + behind(p2, p2.x, p2.y, p2.side, o);
      if (!now) continue;
      const then = behind(p1, p2.x, p2.y, p2.side, o) + behind(p2, p1.x, p1.y, p1.side, o);
      if (then >= now) continue;
      flags.chain = true;
      (flags.chainIds ??= []).push(o.id);
      if (!opts.faceChain || (Array.isArray(opts.faceChain) && !opts.faceChain.includes(o.id))) continue;
      // the turned art must put its leads exactly where the swapped pins go
      // (a slide switch with one lead unused has a and com at different
      // heights: mirrored, its art missed both pins, Q in CI)
      const turned = flat ? {...o, flipped: !o.flipped} : {...o, rot: o.rot === 90 ? 270 : 90};
      const art = placedShape(turned);
      const fits = (q, at) => { const an = art?.anchors?.[String(q.name).toLowerCase()]; return an ? Math.abs(o.x + an.x - at.x) < 1 && Math.abs(o.y + an.y - at.y) < 1 : !art?.anchors; };
      if (!fits(p1, p2) || !fits(p2, p1)) continue;
      [p1.x, p2.x, p1.y, p2.y, p1.side, p2.side] = [p2.x, p1.x, p2.y, p1.y, p2.side, p1.side];
      if (flat) { if (o.flipped) delete o.flipped; else o.flipped = true; }
      else o.rot = o.rot === 90 ? 270 : 90;
    }
    // chains: flagged parts sharing a signal net (an LED and its resistor)
    // are tried together by facedChains, the longest first
    if (flags.chainIds) {
      const byId = new Map(symbols.map(o => [o.id, o]));
      const sig = (id) => byId.get(id).pins.map(q => q.netId).filter(n => !isSupplyNet(n));
      const groups = [];
      for (const id of flags.chainIds) {
        const mine = groups.filter(g => g.some(j => sig(j).some(n => sig(id).includes(n))));
        const merged = [id, ...mine.flat()];
        for (const g of mine) groups.splice(groups.indexOf(g), 1);
        groups.push(merged);
      }
      flags.chainGroups = groups.sort((x, y) => y.length - x.length);
    }
  }

  // Stage 11z-watch (`faceTurn`, facedTurns): a part of three or more leads
  // drawn from its art (a potentiometer, an op-amp unit, a gate, a
  // transistor) whose pins face away from their partners is mirrored left to
  // right, top to bottom or both, whichever leaves the fewest partner pins
  // behind a pin's facing (a wiper pointing up at a pin below it loops over
  // the part). Only where every pin has an anchor in the turned art.
  {
    const DIR = {left: [-1, 0], right: [1, 0], top: [0, -1], bottom: [0, 1]};
    const behind = (q, at, self) => {
      if (!q.netId || isSupplyNet(q.netId)) return 0;
      const [dx, dy] = DIR[at.side] ?? [0, 0];
      let n = 0;
      for (const o of symbols) {
        if (o === self) continue;
        for (const r of o.pins) if (r.netId === q.netId && ((r.x - at.x) * dx + (r.y - at.y) * dy) < -30) n++;
      }
      return n;
    };
    const want = Array.isArray(opts.faceTurn) ? new Map(opts.faceTurn.map(([id, t]) => [id, t])) : null;
    // a labelled box of one or two leads (an ammeter, an antenna, an
    // earphone: kinds without art) mirrors by trading its pins' sides
    const box2 = (o) => o.generic && o.pins.length <= 2 && !o.pinLayout && o.pins.every(q => q.side === 'left' || q.side === 'right');
    for (const o of symbols) {
      if ((o.generic && !box2(o)) || (!o.generic && o.pins.length < 3) || o.rot || PORT_KINDS.has(o.kind)) continue;
      const placeAt = (v) => {
        if (o.generic) {
          if (v.vflipped !== o.vflipped) return null;
          if (v.flipped === o.flipped) return o.pins.map(q => ({x: q.x, y: q.y, side: q.side}));
          return o.pins.map(q => ({x: 2 * o.x - q.x, y: q.y, side: q.side === 'left' ? 'right' : 'left'}));
        }
        const art = placedShape(v);
        const at = o.pins.map(q => {
          const an = art?.anchors?.[String(q.name).toLowerCase()];
          return an ? {x: o.x + an.x, y: o.y + an.y, side: an.side} : null;
        });
        return at.every(Boolean) ? at : null;
      };
      const cost = (at) => o.pins.reduce((a, q, i) => a + behind(q, at[i], o), 0);
      const here = placeAt(o);
      if (!here || here.some((a, i) => Math.abs(a.x - o.pins[i].x) > 0.5 || Math.abs(a.y - o.pins[i].y) > 0.5)) continue;
      const now = cost(here);
      if (!now) continue;
      let best = null;
      for (const t of ['x', 'y', 'xy']) {
        const v = {...o, flipped: t !== 'y' ? !o.flipped : o.flipped, vflipped: t !== 'x' ? !o.vflipped : o.vflipped};
        const at = placeAt(v);
        if (!at) continue;
        const c = cost(at);
        if (c < now && (!best || c < best.c)) best = {t, c, at, v};
      }
      if (!best) continue;
      flags.faceTurn = true;
      (flags.faceTurnIds ??= []).push([o.id, best.t]);
      if (!want?.has(o.id)) continue;
      const t = want.get(o.id);
      const v = {...o, flipped: t !== 'y' ? !o.flipped : o.flipped, vflipped: t !== 'x' ? !o.vflipped : o.vflipped};
      const at = placeAt(v);
      if (!at) continue;
      o.pins.forEach((q, i) => { q.x = at[i].x; q.y = at[i].y; q.side = at[i].side; });
      // A box draws from its pin coordinates alone, but readers that
      // recover the unplaced pinout need its mirror flag just as for art.
      if (v.flipped) o.flipped = true; else delete o.flipped;
      if (v.vflipped) o.vflipped = true; else delete o.vflipped;
    }
  }

  // Stage 11x: two like parts trade places (crossFlipped): two gate units
  // whose outputs cross on their way to two chip selects (z80-bench)
  if (Array.isArray(opts.swapPos)) {
    for (const [ia, ib] of opts.swapPos) {
      const a = symbols.find(o => o.id === ia), b = symbols.find(o => o.id === ib);
      if (!a || !b) continue;
      const [dx, dy] = [b.x - a.x, b.y - a.y];
      for (const q of a.pins) { q.x += dx; q.y += dy; }
      for (const q of b.pins) { q.x -= dx; q.y -= dy; }
      [a.x, b.x, a.y, b.y, a.col, b.col, a.row, b.row] = [b.x, a.x, b.y, a.y, b.col, a.col, b.row, a.row];
    }
  }

  // Stage 11x-small-2 (`moveNear`, nearMoved): a small part (a gate unit, a
  // two-lead part) whose wire to one pin was a label pair, a crossing or an
  // island is moved beside that pin, facing it, where the spot is free.
  if (Array.isArray(opts.moveNear)) {
    const extent = (o) => {
      const xs = [o.x - 26, o.x + 26, ...o.pins.map(q => q.x)], ys = [o.y - 22, o.y + 22, ...o.pins.map(q => q.y)];
      if (o.generic) {
        const halfH = Math.max(20, ((Math.max(1, o.pinsPerSide) - 1) * PIN_PITCH) / 2 + 16);
        ys.push(o.y - halfH - 16, o.y + halfH);
      }
      return {l: Math.min(...xs), r: Math.max(...xs), t: Math.min(...ys) - 14, b: Math.max(...ys) + 8};
    };
    const hit = (a, b) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;
    for (const [id, pid, pin, dist, hang] of opts.moveNear) {
      const a = symbols.find(o => o.id === id), b = symbols.find(o => o.id === pid);
      const q = b?.pins.find(x => x.name === pin);
      const own = q && a?.pins.find(x => x.netId === q.netId);
      // stage 11z-watch ('stack', nearWatched): an upright two-lead part
      // stands in line above (below) a pin facing up (down), the lead on the
      // pin's net facing it, turned end for end where it faced away (a LED's
      // series resistor over its anode, not a column away)
      if (hang === 'stack') {
        if (!own || (q.side !== 'top' && q.side !== 'bottom') || a.generic || a.pins.length !== 2 || (a.rot !== 90 && a.rot !== 270)) continue;
        const up = q.side === 'top';
        let turn = null;
        if (own.side === q.side) {
          const [p1, p2] = a.pins;
          const art = placedShape({...a, rot: a.rot === 90 ? 270 : 90});
          const fits = (x, at) => { const an = art?.anchors?.[String(x.name).toLowerCase()]; return an ? Math.abs(a.x + an.x - at.x) < 1 && Math.abs(a.y + an.y - at.y) < 1 : !art?.anchors; };
          if (!fits(p1, p2) || !fits(p2, p1)) continue;
          turn = [p1, p2];
        }
        const ownAt = turn ? (own === turn[0] ? turn[1] : turn[0]) : own;
        for (const d of [dist, dist + PIN_PITCH, dist + 2 * PIN_PITCH]) {
          const dx0 = q.x - ownAt.x, dy0 = q.y + (up ? -d : d) - ownAt.y;
          const m = {...a, x: a.x + dx0, y: a.y + dy0, pins: a.pins.map(x => ({...x, x: x.x + dx0, y: x.y + dy0}))};
          if (symbols.some(o => o !== a && o !== b && hit(extent(m), extent(o)))) continue;
          if (turn) {
            const [p1, p2] = turn;
            [p1.x, p2.x, p1.y, p2.y, p1.side, p2.side] = [p2.x, p1.x, p2.y, p1.y, p2.side, p1.side];
            a.rot = a.rot === 90 ? 270 : 90;
          }
          a.x += dx0; a.y += dy0;
          for (const x of a.pins) { x.x += dx0; x.y += dy0; }
          break;
        }
        continue;
      }
      if (!own || (q.side !== 'left' && q.side !== 'right') || own.side === q.side) continue;
      // stage 11x-machines-3: an upright two-lead part (a LED's series resistor) hangs
      // below (above) the spot, its top (bottom) lead under the stub's end
      // (only where the entry says 'hang': nearMoved's followers)
      const upright = own.side === 'top' || own.side === 'bottom';
      if (!upright && own.side !== 'left' && own.side !== 'right') continue;
      if (upright && (hang !== 'hang' || a.generic || a.pins.length !== 2)) continue;
      const tx = q.x + (q.side === 'left' ? -dist : dist);
      const dys = !upright ? [0, -PIN_PITCH, PIN_PITCH, -2 * PIN_PITCH, 2 * PIN_PITCH]
        : [2, 3, 4].map(k => (own.side === 'top' ? k : -k) * PIN_PITCH);
      for (const dy of dys) {
        const dx0 = tx - own.x, dy0 = q.y + dy - own.y;
        const m = {...a, x: a.x + dx0, y: a.y + dy0, pins: a.pins.map(x => ({...x, x: x.x + dx0, y: x.y + dy0}))};
        const mb = extent(m);
        if (symbols.some(o => o !== a && hit(mb, extent(o)))) continue;
        a.x = m.x; a.y = m.y;
        for (const x of a.pins) { x.x += dx0; x.y += dy0; }
        break;
      }
    }
  }

  // Stage 11z-watch (`unitsNear`, nearUnits): a chip drawn per unit has its
  // supply box (<chip>:P) wherever the placement had room, often a sheet
  // away from every unit (schematic-score `unitsApart`). It moves to the
  // nearest free spot beside its chip's first unit; nothing else moves.
  {
    const box = (o) => partById.get(o.id)?.powerUnit;
    const extent = (o) => {
      const halfH = o.generic ? Math.max(20, ((Math.max(1, o.pinsPerSide) - 1) * PIN_PITCH) / 2 + 16) : 22;
      const xs = [o.x - 26, o.x + 26, ...o.pins.map(q => q.x)], ys = [o.y - halfH - 16, o.y + halfH, ...o.pins.map(q => q.y)];
      return {l: Math.min(...xs) - 10, r: Math.max(...xs) + 10, t: Math.min(...ys) - 14, b: Math.max(...ys) + 14};
    };
    const hit = (a, b) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;
    for (const pw of symbols.filter(box)) {
      const chip = partById.get(pw.id).unitOf;
      const units = symbols.filter(o => o !== pw && partById.get(o.id)?.unitOf === chip);
      if (!units.length || Math.min(...units.map(u => Math.abs(u.x - pw.x) + Math.abs(u.y - pw.y))) <= UNIT_NEAR_PX) continue;
      flags.unitsNear = true;
      (flags.unitsNearIds ??= []).push(pw.id);
      if (!opts.unitsNear || (Array.isArray(opts.unitsNear) && !opts.unitsNear.includes(pw.id))) continue;
      const u = units[0];
      const spots = [];
      // (unitsNearCol: in the unit's own column only, above or below it)
      const reach = opts.unitsNearCol ? 0 : 2;
      for (let dx = -reach; dx <= reach; dx++) for (let dy = -16; dy <= 16; dy++) if (dx || dy) spots.push([dx * COL_W / 2, dy * PIN_PITCH]);
      spots.sort((a, b) => Math.abs(a[0]) + Math.abs(a[1]) - Math.abs(b[0]) - Math.abs(b[1]) || a[1] - b[1] || a[0] - b[0]);
      for (const [dx, dy] of spots) {
        const dx0 = u.x + dx - pw.x, dy0 = u.y + dy - pw.y;
        const m = {...pw, x: pw.x + dx0, y: pw.y + dy0, pins: pw.pins.map(q => ({...q, x: q.x + dx0, y: q.y + dy0}))};
        if (symbols.some(o => o !== pw && hit(extent(m), extent(o)))) continue;
        pw.x = m.x; pw.y = m.y;
        for (const q of pw.pins) { q.x += dx0; q.y += dy0; }
        break;
      }
    }
  }

  // Close empty bands (8c): a part that kept its grid row after the parts
  // above it were packed (school-miniorgan's source, 650 px below the rest)
  // leaves a strip of blank sheet, and the pendant pass above
  // empties rows when it moves a part beside the pin it serves. Nothing is routed yet, so moving every
  // symbol below a band taller than BAND_MAX up is free.
  if (!opts.noCompact && symbols.length > 1) {
    const span = (sym) => {
      const ys = sym.pins.map(pin => pin.y);
      return [Math.min(sym.y - 40, ...ys), Math.max(sym.y + 30, ...ys)];
    };
    const spans = symbols.map(sym => [sym, ...span(sym)]).sort((a, b) => a[1] - b[1]);
    let reach = spans[0][2], shift = 0;
    for (const [sym, top, bottom] of spans) {
      if (top - reach > BAND_MAX) shift += top - reach - BAND_KEEP;
      reach = Math.max(reach, bottom);
      if (shift) { sym.y -= shift; for (const pin of sym.pins) pin.y -= shift; }
    }
  }

  // Stage 11q: two like shunts stacked in one column (the SDA and SCL
  // pull-ups under an OLED) in the order that interleaves their nets: SDA's
  // pins span SCL's top pin and SCL's span SDA's bottom one, so the second
  // net can only cross the first or become labels (70-calculator: rpu_scl
  // an island on twelve sheets). Swapped, the spans nest and both route.
  // Only in the `shuntSwap` twin of a candidate where it applies.
  {
    const supplyPins = (s) => s.pins.filter(p => p.netId && isSupplyNet(p.netId));
    const shunt = (s) => !s.generic && s.pins.length === 2 && supplyPins(s).length === 1 && !PORT_KINDS.has(s.kind);
    const sig = (s) => s.pins.find(p => !(p.netId && isSupplyNet(p.netId)));
    const span = (s, y) => {
      const net = sig(s).netId;
      const ys = symbols.filter(o => o !== s).flatMap(o => o.pins.filter(q => q.netId === net).map(q => q.y));
      return ys.length ? [Math.min(y, ...ys), Math.max(y, ...ys)] : null;
    };
    // a shunt hanging end to end off its partner (a pull-down under its
    // button) is joined by one straight drop; moving it would break that
    const OPP = {top: 'bottom', bottom: 'top', left: 'right', right: 'left'};
    const dropped = (s) => { const p = sig(s); return symbols.some(o => o !== s && o.pins.some(q => q.netId === p.netId &&
      q.side === OPP[p.side] && ((p.side === 'top' || p.side === 'bottom') ? q.x === p.x : q.y === p.y))); };
    const interleave = (a, b) => a && b && ((a[0] < b[0] && b[0] < a[1] && a[1] < b[1]) || (b[0] < a[0] && a[0] < b[1] && b[1] < a[1]));
    const cols = new Map();
    for (const s of symbols) if (shunt(s) && sig(s)?.netId) {
      const k = `${s.x}|${s.rot ?? 0}|${s.kind}`;
      if (!cols.has(k)) cols.set(k, []);
      cols.get(k).push(s);
    }
    for (const group of cols.values()) {
      group.sort((u, v) => u.y - v.y);
      for (let i = 0; i + 1 < group.length; i++) {
        const [u, v] = [group[i], group[i + 1]], d = v.y - u.y;
        if (dropped(u) || dropped(v)) continue;
        if (!interleave(span(u, sig(u).y), span(v, sig(v).y))) continue;
        if (interleave(span(u, sig(u).y + d), span(v, sig(v).y - d))) continue;
        flags.shuntSwappable = true;
        if (!opts.shuntSwap) continue;
        u.y += d; for (const p of u.pins) p.y += d;
        v.y -= d; for (const p of v.pins) p.y -= d;
        [group[i], group[i + 1]] = [v, u];
      }
    }
  }

  // Only after placement: growing the package during the machine sweep
  // reshuffles the whole column. If more point-to-point pins want one
  // side than fit there, add just the missing rows in the space vacated
  // by pendants. Match an end row and preserve the peers' order.
  for (const bundle of [opts.alignBundle, opts.alignLastBundle]) {
    if (!bundle) continue;
    const [id, side] = bundle;
    const s = symbols.find(o => o.id === id);
    if (s?.generic && s.pinLayout && !s.bank) {
      const peers = new Map();
      for (const t of symbols) if (t !== s && (side === 'left' ? t.x < s.x : t.x > s.x)) {
        for (const q of t.pins) if (netPins.get(q.netId)?.length === 2 && !isSupplyNet(q.netId)) peers.set(q.netId, q);
      }
      const facing = s.pins.filter(q => peers.has(q.netId)).sort((a, b) => peers.get(a.netId).y - peers.get(b.netId).y);
      const rest = s.pins.filter(q => !peers.has(q.netId)).sort((a, b) => a.y - b.y);
      const n = facing.length;
      if (n > s.pinsPerSide && rest.every(q => q.side !== side)) {
        const first = bundle === opts.alignLastBundle
          ? peers.get(facing.at(-1).netId).y - (n - 1) * PIN_PITCH
          : peers.get(facing[0].netId).y;
        const y = first + (n - 1) * PIN_PITCH / 2;
        const half = (rows) => Math.max(28, (rows - 1) * PIN_PITCH / 2 + 16);
        const occupied = symbols.some(t => t !== s && Math.abs(t.x - s.x) < 2 * PIN_HALF + SYMBOL_GAP_Y &&
          Math.abs(t.y - y) < half(n) + half(t.pinsPerSide || 1) + SYMBOL_GAP_Y);
        if (!occupied) {
          s.y = y;
          s.pinsPerSide = n;
          for (const q of facing) { q.side = side; q.x = s.x + (side === 'left' ? -PIN_HALF : PIN_HALF); }
          for (const pins of [facing, rest]) pins.forEach((q, i) => { q.y = first + i * PIN_PITCH; });
          s.pinNameSize = pinNameSize(s.pins);
        }
      }
    }
  }

  // Apply machine edits to physical rows only. Pin names, nets and
  // identities stay attached to the original pins through every trade.
  for (const [id, from, to] of opts.finalPinSwaps ?? []) {
    const s = symbols.find(o => o.id === id);
    if (!s?.generic || s.bank || !s.pinLayout) continue;
    const a = s.pins.find(q => q.name === from), b = s.pins.find(q => q.name === to);
    if (!a || !b) continue;
    for (const field of ['x', 'y', 'side']) [a[field], b[field]] = [b[field], a[field]];
    s.pinNameSize = pinNameSize(s.pins);
  }

  for (const [id, side, names, toward] of opts.extraFaceRows ?? []) {
    const s = symbols.find(o => o.id === id);
    if (!s?.generic || s.bank || !s.pinLayout) continue;
    const additions = names.map(name => s.pins.find(q => q.name === name));
    if (additions.some(q => !q)) continue;
    const edge = s.y + toward * (s.pinsPerSide - 1) * PIN_PITCH / 2;
    const dy = -toward * additions.length * PIN_PITCH;
    const grown = {...s, y: s.y + dy / 2, pinsPerSide: s.pinsPerSide + additions.length};
    const box = symbolBodyBounds(grown);
    if (symbols.some(t => {
      if (t === s) return false;
      const b = symbolBodyBounds(t);
      return box.left < b.right + 8 && box.right > b.left - 8 && box.top < b.bottom + 14 && box.bottom > b.top - 14;
    })) continue;
    s.y = grown.y;
    s.pinsPerSide = grown.pinsPerSide;
    for (const q of s.pins) q.y += dy;
    additions.forEach((q, i) => {
      q.side = side;
      q.x = s.x + (side === 'left' ? -PIN_HALF : PIN_HALF);
      q.y = edge + dy + toward * (i + 1) * PIN_PITCH;
    });
    s.pinNameSize = pinNameSize(s.pins);
  }

  const grid = opts.machineGrid && machineGrid(symbols, isSupplyNet, pinNameSize, PIN_HALF);
  if (grid) {
    symbols.splice(0, symbols.length, ...grid);
    flags.machineGrid = true;
  }
  if (opts.clearBodies) clearBodies(symbols, opts.clearBodies);
  flags.bank = bankParts().size > 0;
  let routeKey;
  if (routes && denseDrawing(symbols)) {
    // The part list, parameters, net membership and rail names are
    // fixed throughout this search. Include the complete ordered pin
    // geometry, even the pins with no net, and the widening of each gap.
    const routing = Object.entries(opts).filter(([k]) => !PLACEMENT_ONLY.has(k));
    routeKey = JSON.stringify([symbols.map(({params, ...s}) => s), hubPlaced, [...gapExtra], routing]);
    const hit = routes.table.get(routeKey);
    if (hit) {
      // The caller tags the result and removes starvedGaps. Never let
      // those changes leak into another candidate, even when it ties.
      const copy = {...hit.drawing};
      Object.defineProperty(copy, '_flags', {value: Object.assign(flags, hit.flags)});
      return copy;
    }
  }
  routeCount++;
  const routedFlags = {};

  // Net routing: every trunk lives in a GAP between symbol columns, never
  // inside one — a trunk snapped to a pin midpoint used to run straight
  // through neighbouring symbols, and two nets in the same band drew as
  // near-parallel lines 8px apart that read as one blurred wire (owner
  // screenshots, 2026-08-10). Nets sharing a gap fan out on an even grid.
  const wires = [];
  const junctions = [];
  const netLabels = [];
  // A label's TEXT is opaque ink, and it is placed DURING routing, so a route
  // committed later can land on a text that was already drawn. The leader
  // never had this problem because it is registered as a conductor and later
  // routes avoid it; the text was registered as nothing at all. Boxes
  // accumulate here and the router treats a foreign net's text like a symbol
  // body — something to route around rather than through.
  const labelBoxes = [];
  // A symbol's own text -- its name above, its value below -- is ink a net
  // label must not land on. Seeded here with no net, so every label avoids
  // it; the geometry mirrors schematic-svg.js (name 9px at labelY, value 8px
  // at +19 for art that shows one). Measured before: a net label THRESHOLD
  // on the 555's name in pc58-555-audio-pulse. ROUTES ignore these boxes
  // (symText): dodging a name cost 773 islands and 743 broken pairs, a wire
  // lost to save a word. Names move off copper after routing instead.
  for (const sym of symbols) {
    const art = sym.generic ? null : placedShape(sym);
    let nameY = -24;
    if (!art) {
      const perSide = Math.max(1, sym.pinsPerSide || Math.ceil((sym.pins || []).length / 2));
      nameY = Math.min(nameY, -Math.max(20, ((perSide - 1) * PIN_PITCH) / 2 + 16) - 6);
    }
    const nameW = TEXT_ADVANCE * 9 * String(sym.label || '').length;
    if (sym.rot) {
      // An upright part's name and value sit beside it, right of the leads.
      sym.labelAt = {dx: UPRIGHT_TEXT_DX + nameW / 2, dy: -3};
      labelBoxes.push({netId: null, symText: true, left: sym.x + UPRIGHT_TEXT_DX, right: sym.x + UPRIGHT_TEXT_DX + nameW,
        top: sym.y - 10, bottom: sym.y - 1});
      if (art?.value) {
        sym.valueAt = {dx: UPRIGHT_TEXT_DX, dy: 9, anchor: 'start'};
        labelBoxes.push({netId: null, symText: true, left: sym.x + UPRIGHT_TEXT_DX, right: sym.x + UPRIGHT_TEXT_DX + TEXT_ADVANCE * 8 * 6,
          top: sym.y + 3, bottom: sym.y + 11});
      }
      continue;
    }
    if (sym.bankText && art?.value) {
      // Stage 11n: a bank shunt's name and value share one line above it,
      // so the next line's shunt fits 36 px below (the goldens' bank).
      const b = bankTextAt(sym);
      sym.labelAt = b.labelAt; sym.valueAt = b.valueAt;
      labelBoxes.push(...b.boxes.map(x => ({netId: null, symText: true, left: x.x1, right: x.x2, top: x.y1, bottom: x.y2})));
      continue;
    }
    labelBoxes.push({netId: null, symText: true, left: sym.x - nameW / 2, right: sym.x + nameW / 2,
      top: sym.y + nameY - 7, bottom: sym.y + nameY + 2});
    if (art?.value) {
      labelBoxes.push({netId: null, symText: true, left: sym.x - 14, right: sym.x + 14,
        top: sym.y + 19 - 6, bottom: sym.y + 19 + 2});
    }
  }
  const netIds = [...netPins.keys()];
  if (opts.terminalOrder) {
    const keys = new Map();
    for (const [id, pins] of netPins) {
      keys.set(id, pins.map(t => JSON.stringify([t.part, t.terminal])).sort().join(','));
    }
    netIds.sort((a, b) => keys.get(a) < keys.get(b) ? -1 : keys.get(a) > keys.get(b) ? 1 : 0);
  } else netIds.sort();
  // First pass: pick each net's gap (between column g-1 and g).
  const routed = [];
  const gapUse = new Map(); // gap index → nets in it
  for (const netId of netIds) {
    const pins = [];
    for (const s of symbols) {
      for (const pin of s.pins) if (pin.netId === netId) pins.push(pin);
    }
    // A supply net is drawn as ports, so ONE drawn pin on it is still a
    // connection: its partner is the rail, which is no longer a symbol.
    const supply = isSupplyNet(netId);
    if (pins.length < (supply ? 1 : 2)) continue;
    if (supply && (netPins.get(netId) ?? []).length < 2 && netId !== implicitGroundNetId) continue;
    const midX = (Math.min(...pins.map(p => p.x)) + Math.max(...pins.map(p => p.x))) / 2;
    // Gap g sits at MARGIN_X + g*COL_W - COL_W/2; choose the nearest.
    let gap = Math.max(0, Math.round((midX - MARGIN_X + COL_W / 2) / COL_W));
    while (gap > 0 && Math.abs(gapCenterOf(gap - 1) - midX) < Math.abs(gapCenterOf(gap) - midX)) gap--;
    while (Math.abs(gapCenterOf(gap + 1) - midX) < Math.abs(gapCenterOf(gap) - midX)) gap++;
    if (!supply) {
      if (!gapUse.has(gap)) gapUse.set(gap, []);
      gapUse.get(gap).push(netId);
    }
    routed.push({ netId, pins, gap });
  }
  // Dense digital machines become less truthful, not more, when every bus
  // bit is drawn as a full-height trunk. Conventional schematics use repeated
  // net labels for exactly this case. Small teaching circuits retain direct
  // wires; dense circuits get short labelled stubs with stable N01... names.
  // Supply nets are ports, not trunks, so they do not make a drawing dense.
  const trunked = routed.filter(r => !isSupplyNet(r.netId));
  const pinCount = trunked.reduce((n, r) => n + r.pins.length, 0);
  const dense = trunked.length > 18 || pinCount > 52;
  // A dense sheet placed around a hub keeps its copper where copper is
  // clean: a trunk that would cross another net is labelled instead
  // (strictTrunks), rather than labelling every net up front.
  // (a pipeline's columns too: stage 12d)
  const strictTrunks = dense && (hubPlaced || piped);
  const labelledRouting = dense && !strictTrunks;
  const netName = (r, index) => {
    const kind = supplyKindOf(r.netId);
    if (kind === 'gnd') return 'GND';
    if (kind === 'vcc' && opts.feed?.id === r.netId && opts.feed.switched) return 'VSW';
    if (kind === 'vcc') return sourceRailName(r.netId) ?? 'VCC';
    return `N${String(index + 1).padStart(2, '0')}`;
  };
  // A label text IS the connection when routing falls back to labels: a
  // reader has nothing else to go on. So the text must identify the net
  // uniquely. netName's GND/VCC heuristics are not injective — a board with
  // a power switch has VBUS and VSYS nets that both look like "VCC", and
  // drawing both as "VCC" renders the switch shorted. Disambiguate the
  // second and later claimants; the first keeps the plain name, so circuits
  // without a collision render byte-identically.
  // A signal net is named from its PINS, the way a person labels one: SDA,
  // CLK, Q3, D13 -- not N04, which tells a reader nothing. Measured at the
  // pinned corpus: 6,525 nets were drawn as N0x, almost all carrying a pin
  // name that says what they are. Two-terminal lead names (a, b, anode, ...)
  // are not signal names. Protocol/function names outrank MCU port names.
  // A name two nets would share (1Y on two 74xx chips) is qualified by its
  // part (ic2.1Y) on every claimant, never suffixed into a different-looking
  // pin name (1Y2). N0x remains only for nets with no usable pin name.
  const signalCandidate = (r) => {
    let best = null;
    for (const t of netPins.get(r.netId) || []) {
      const name = String(t.terminal);
      if (GENERIC_TERMINAL.test(name)) continue;
      // a unit's art terminals (inp, a, y) are lead names, not signal names
      if (partById.get(t.part)?.unitOf) continue;
      // A single letter (a seven-segment's `d`) names a lead, not a signal:
      // it ranks below a port name such as D3.
      const rank = FUNCTION_NAME.test(name) ? 0 : name.length > 1 ? 1 : 2;
      const part = partById.get(t.part);
      const width = part ? declaredAndWired(part).length : 99;
      const cand = { text: name.toUpperCase(), part: part ? shownName(part) : t.part, rank, width };
      if (!best || rank < best.rank || (rank === best.rank && (width < best.width
          || (width === best.width && cand.text < best.text)))) best = cand;
    }
    return best;
  };
  // A net with no usable pin name is named after one of its pins, as KiCad
  // does (Net-(Q1-C)): npn_3.C says where the net goes, N02 says nothing.
  // The pin of the widest part (a transistor or IC over a resistor), a
  // lead's letter for well-known leads. A pin belongs to one net, so the
  // name is unique.
  const LEAD_LETTER = {collector: 'C', base: 'B', emitter: 'E', gate: 'G', drain: 'D', source: 'S',
    anode: 'A', cathode: 'K', wiper: 'W', pos: '+', plus: '+', neg: '-', minus: '-', inp: '+', inn: '-'};
  const pinNameOf = (r) => {
    let best = null;
    for (const t of netPins.get(r.netId) || []) {
      const part = partById.get(t.part);
      if (!part || PORT_KINDS.has(part.kind)) continue;
      const width = declaredAndWired(part).length;
      const id = shownName(part);
      if (!best || width > best.width || (width === best.width && id < best.id)) best = {width, id, term: String(t.terminal)};
    }
    if (!best) return null;
    return `${best.id}.${LEAD_LETTER[best.term.toLowerCase()] ?? best.term.toUpperCase()}`;
  };
  const routeName = new Map(); // netId -> label text
  {
    const signal = new Map();   // netId -> candidate
    const claims = new Map();   // text -> claimant count
    for (const r of routed) {
      if (supplyKindOf(r.netId)) continue;
      const c = signalCandidate(r);
      if (!c) continue;
      signal.set(r.netId, c);
      claims.set(c.text, (claims.get(c.text) ?? 0) + 1);
    }
    const used = new Map(); // text -> how many nets have claimed it
    for (const [i, r] of routed.entries()) {
      const c = signal.get(r.netId);
      const base = c ? (claims.get(c.text) > 1 ? `${c.part}.${c.text}` : c.text)
        : (!supplyKindOf(r.netId) && pinNameOf(r)) || netName(r, i);
      const seen = used.get(base) ?? 0;
      used.set(base, seen + 1);
      routeName.set(r.netId, seen === 0 ? base : `${base}${seen + 1}`);
    }
  }
  // A label's LEADER is drawn in the same stroke as copper, so it obeys the
  // same rule: it may cross another net's conductor and must not touch one. It
  // used to be neither checked nor registered, so a route could end exactly on
  // one — 43 of 2,098 circuits, e.g. in 46-port-overcurrent net b40's wire
  // ended at (305,117), which is a point on net b27's VCC leader spanning
  // x=300..313 at y=117. Shorten the leader until it is clear; the text
  // follows it, and a leader is only there to join a pin to its own text.
  // Short first: a leader is only there to join a pin to its own text, and
  // the shortest clear one is the tidiest. The two LONG candidates are tried
  // last and exist for one measured case — a foreign trunk parked ~17px out
  // sits inside the reach of every short length, and a vertical nudge cannot
  // help because the trunk spans the whole column. Reaching PAST it puts the
  // text in clear space; the leader then crosses that trunk, which is a
  // legal X crossing and what the contact rule has always allowed.
  const LEADER_LENGTHS = [13, 10, 8, 6, 4, 18, 22];
  // The text may also be nudged along the leader's PERPENDICULAR when no
  // leader length puts it in clear space. A label is read by its proximity to
  // its own pin, and 7px against an 18px pin pitch keeps that unambiguous
  // while moving the glyphs off another net's wire. Zero first, so a drawing
  // that needs no nudge renders byte-identically.
  const LABEL_NUDGES = [0, -7, 7, -12, 12];
  const LABEL_TEXT_SIZE = 6.5;
  // ownClear: the text must clear the net's OWN copper as well -- a label on
  // a piece of a partly wired net (detourForest) sits beside wire it leads to.
  const labelPin = (r, text, pin, port = null, ownClear = false) => {
    const textNet = ownClear ? '\u0000own' : r.netId;
    const vectors = {
      left: [-1, 0, 'end'], right: [1, 0, 'start'],
      top: [0, -1, 'middle'], bottom: [0, 1, 'middle'],
    };
    const primary = vectors[pin.side] || vectors.right;
    // The pin's OTHER side, as a last resort. A pin points AWAY from its
    // symbol, so the flip points the label back INTO it — which is why the
    // flipped candidates carry a clearance test the primary ones never
    // needed: the leader and the text must clear every symbol BODY as well as
    // foreign copper. Without that, flipping would trade a label lying on
    // another net's wire for a label lying across a chip, and call it
    // progress. (Label text over a body is its own defect and measured
    // separately: 8 occurrences across the corpus before this change, in
    // char_lcd_i2c and lm358, none of them caused here.)
    const flipped = [-primary[0], -primary[1],
      primary[2] === 'end' ? 'start' : primary[2] === 'start' ? 'end' : primary[2]];
    // Measured: for the eight cases this exists for, the straight flip NEVER
    // lands. The pin is 30px from its symbol centre and the body reaches 26,
    // so a flipped leader crosses the body at every length but the shortest,
    // and at the shortest the TEXT lands on the body instead. So the search
    // also goes round the pin rather than only through it: up and down are
    // the other two sides available, they are already in `vectors`, and they
    // clear the body by leaving the row entirely. Same rule as the flip —
    // any direction that is not the pin's own must clear the body.
    const AROUND = [flipped, vectors.top, vectors.bottom];
    // A leader's free end with foreign copper just beyond it reads as the
    // leader running on into that wire.
    const endNearForeign = (e, netId) => allConductors.some(o => o.netId !== netId &&
      o.netId !== SYMBOL_NET && e.x >= o.x1 - LEADER_END_CLEARANCE && e.x <= o.x2 + LEADER_END_CLEARANCE &&
      e.y >= o.y1 - LEADER_END_CLEARANCE && e.y <= o.y2 + LEADER_END_CLEARANCE);
    // Text over text is unreadable whichever net each belongs to. Pin names
    // made labels longer (ic2.1Y vs N04), and nothing had checked this:
    // 122 overlaps across 33 circuits appeared the moment names grew.
    const boxHitsLabel = (bx) => labelBoxes.some(o =>
      bx.x1 < o.right && o.left < bx.x2 && bx.y1 < o.bottom && o.top < bx.y2);
    // Stage 11h: a leader through another label's text. Leaders join the
    // conductors, so text placed LATER clears them; a leader placed later
    // was checked against copper only and ran through text already there
    // (z80-bench: A11's leader under A12, WEB's under A1).
    // ...and, for a side pin whose text turns up or down, the label lanes
    // of its neighbours on the same side: they have no label yet when this
    // one is placed, and theirs then has nowhere to go (z80-bench: A12
    // went up into A11's lane).
    const lanes = (pin.side === 'left' || pin.side === 'right') && !opts.noLeaderText
      ? symbols.flatMap(sym => sym.pins.filter(q => q !== pin && q.side === pin.side && q.x === pin.x && q.netId &&
        q.netId !== r.netId && Math.abs(q.y - pin.y) <= 2 * PIN_PITCH).map(q => {
        const out = q.side === 'left' ? -1 : 1;
        return {left: Math.min(q.x, q.x + out * 40), right: Math.max(q.x, q.x + out * 40), top: q.y - 5, bottom: q.y + 3};
      })) : [];
    const boxHitsLane = (dir, bx) => dir[1] !== 0 && lanes.some(o => bx.x1 < o.right && o.left < bx.x2 && bx.y1 < o.bottom && o.top < bx.y2);
    const leaderHitsLabel = (a, b) => !opts.noLeaderText && labelBoxes.some(o => o.netId !== r.netId &&
      Math.min(a.x, b.x) < o.right && o.left < Math.max(a.x, b.x) && Math.min(a.y, b.y) < o.bottom && o.top < Math.max(a.y, b.y));
    const crossesAnyBody = (a, b) => symbols.some(sym => segmentCrossesBody(a, b, bodyBounds(sym)));
    const boxCrossesAnyBody = (bx) => symbols.some(sym => {
      const box = bodyBounds(sym);
      return bx.x1 < box.right && box.left < bx.x2 && bx.y1 < box.bottom && box.top < bx.y2;
    });
    const [dx, dy, anchor] = primary;
    // The drawn text box, for a given leader length and perpendicular nudge.
    // Mirrors what both renderers emit: monospace at LABEL_TEXT_SIZE, the
    // anchor deciding which edge `x` is, and 0.7em of cap height above the
    // baseline.
    const textBox = (len, nudge, [vx, vy, va]) => {
      const tx = pin.x + vx * (len + 3) + (vy === 0 ? 0 : nudge);
      const ty = pin.y + vy * (len + 3) + (vy === 0 ? 2.5 + nudge : (vy < 0 ? -2 : 7));
      const w = TEXT_ADVANCE * LABEL_TEXT_SIZE * String(text).length;
      // Ascenders to 0.75em above the baseline, descenders (g, y, p) to
      // 0.2em below it. With cap height only and no descent, ROW5 and
      // dis2.COL7 sat 0.5 px apart by this box and touched on screen
      // (17 text-on-text overlaps, all of this kind).
      const x1 = va === 'end' ? tx - w : va === 'middle' ? tx - w / 2 : tx;
      return {x: tx, y: ty, x1, x2: x1 + w, y1: ty - 0.75 * LABEL_TEXT_SIZE, y2: ty + 0.2 * LABEL_TEXT_SIZE};
    };
    // Primary direction first and unchanged, so every drawing that already
    // had a clear position renders byte-identically; the flip is reached only
    // where no length and no nudge on the pin's own side is clear.
    let chosen = null;
    for (const dir of [primary, ...AROUND]) {
      const isFlip = dir !== primary;
      const [vx, vy] = dir;
      for (const nudge of LABEL_NUDGES) {
        for (const l of LEADER_LENGTHS) {
          const a = {x: pin.x, y: pin.y};
          const b2 = {x: pin.x + vx * l, y: pin.y + vy * l};
          if (segmentTouchesForeignConductor(a, b2, r.netId)) continue;
          if (endNearForeign(b2, r.netId)) continue;
          if (isFlip && crossesAnyBody(a, b2)) continue;
          const b = textBox(l, nudge, dir);
          if (boxTouchesForeignConductor(b.x1, b.y1, b.x2, b.y2, textNet)) continue;
          // The primary direction points away from the pin's OWN body, not
          // from every body: a top-facing pin with a symbol stacked above it
          // put its text on that symbol (sb3 lab-beats: potentiometer
          // `tune`'s wiper label N10 over resistor rmB, 18px of row gap).
          // So the text clears every body in every direction; a shorter
          // leader or a nudge usually fits, and only when nothing does is the
          // fallback below allowed to land it there.
          if (boxCrossesAnyBody(b)) continue;
          if (boxHitsLabel(b) || leaderHitsLabel(a, b2) || boxHitsLane(dir, b)) continue;
          chosen = {len: l, box: b, dir};
          break;
        }
        if (chosen) break;
      }
      if (chosen) break;
    }
    // Nothing clear: keep the leader rule's answer, which is the one that
    // matters for connectivity, and let the corpus ratchet record the text.
    // Fallback tiers, in order of what they give up. Truth first: a leader
    // touching foreign copper is a false connection (class P), text on
    // foreign copper misleads a reader (W), text over a body only hides ink.
    // Before the tiers existed the fallback kept the primary direction even
    // when its leader touched copper; power ports moving symbols exposed it
    // (pc96-four-bit-adder N14, disp-sevenseg N13).
    const leaderClear = (dir, l) => {
      const a = {x: pin.x, y: pin.y};
      const b2 = {x: pin.x + dir[0] * l, y: pin.y + dir[1] * l};
      return !segmentTouchesForeignConductor(a, b2, r.netId) && (dir === primary || !crossesAnyBody(a, b2));
    };
    // Reach further before giving anything up: longer leaders and wider
    // nudges, text clear of copper AND bodies; only then allow a body.
    // Tiers: clear of everything; then may touch another label's text; only
    // last may cover a body (class X, gated at 0, outranks text-on-text).
    // A leader end beside foreign copper (a look of connection) is given up
    // first, then text-on-text; text over a body (class X, gated at 0) last.
    for (const [endOk, bodyOk, labelOk] of [[false, false, false], [true, false, false],
      [false, false, true], [true, false, true], [true, true, true]]) {
      for (const dir of [primary, ...AROUND]) {
        if (chosen) break;
        // The far reach (nudge past ±45, leader past 74) only before the
        // last tier gives up a body: pc114's XOR outputs all face one gap
        // since boxes face their partners (stage 4f).
        const far = bodyOk ? [] : [-54, 54, -63, 63, -72, 72];
        for (const nudge of [...LABEL_NUDGES, -18, 18, -27, 27, -36, 36, -45, 45, ...far]) {
          if (chosen) break;
          for (const l of [...LEADER_LENGTHS, 26, 30, 36, 44, 52, 62, 74, ...(bodyOk ? [] : [88, 104])]) {
            if (!leaderClear(dir, l)) continue;
            if (!endOk && endNearForeign({x: pin.x + dir[0] * l, y: pin.y + dir[1] * l}, r.netId)) continue;
            const b = textBox(l, nudge, dir);
            if (boxTouchesForeignConductor(b.x1, b.y1, b.x2, b.y2, textNet)) continue;
            if (!bodyOk && boxCrossesAnyBody(b)) continue;
            if (!labelOk && (boxHitsLabel(b) || boxHitsLane(dir, b) || leaderHitsLabel({x: pin.x, y: pin.y}, {x: pin.x + dir[0] * l, y: pin.y + dir[1] * l}))) continue;
            chosen = {len: l, box: b, dir};
            break;
          }
        }
      }
    }
    for (const dir of [primary, ...AROUND]) {
      if (chosen) break;
      const l = LEADER_LENGTHS.find(len => leaderClear(dir, len));
      if (l != null) chosen = {len: l, box: textBox(l, 0, dir), dir};
    }
    if (!chosen) {
      const l = LEADER_LENGTHS.find(len => !segmentTouchesForeignConductor(
        {x: pin.x, y: pin.y}, {x: pin.x + dx * len, y: pin.y + dy * len}, r.netId)) ?? 13;
      chosen = {len: l, box: textBox(l, 0, primary), dir: primary};
    }
    const [cx, cy, canchor] = chosen.dir;
    const x2 = pin.x + cx * chosen.len, y2 = pin.y + cy * chosen.len;
    netLabels.push({netId: r.netId, text,
      x1: pin.x, y1: pin.y, x2, y2,
      x: chosen.box.x, y: chosen.box.y,
      anchor: canchor, ...(port ? {port} : {})});
    registerConductor({x: pin.x, y: pin.y}, {x: x2, y: y2}, r.netId);
    labelBoxes.push({netId: r.netId, left: chosen.box.x1, right: chosen.box.x2,
      top: chosen.box.y1, bottom: chosen.box.y2});
    // A power port's glyph is ink no route may touch OR cross: a wire through
    // a ground symbol's bars reads as grounded, whatever the convention says
    // about crossings. Reserve its box the way label text is reserved.
    const glyph = port ? portGlyph({x2, y2, port}) : [];
    if (glyph.length) {
      const xs = glyph.flatMap(g => [g[0], g[2]]), ys = glyph.flatMap(g => [g[1], g[3]]);
      labelBoxes.push({netId: r.netId, left: Math.min(...xs) - 1, right: Math.max(...xs) + 1,
        top: Math.min(...ys) - 1, bottom: Math.max(...ys) + 1});
    }
  };
  // Placement is fixed until the final translation of the whole drawing.
  // Compute these once, even when a net tries thousands of segments.
  const bodyBoxes = symbols.map(symbolBodyBounds);
  const bounds = new Map(symbols.map((s, i) => [s, bodyBoxes[i]]));
  const bodyBounds = s => bounds.get(s);
  // A conductor may run through its OWN net's pins — that is what a stub does.
  // Through ANOTHER net's pin it must not: a line touching a pin reads as
  // attached to it, and `bodyBounds` above stops 26px from a symbol's centre
  // while its pins reach 30px, so a trunk placed in that 4px band ran straight
  // down a whole column of DIP pins. Measured before this check existed: 799 of
  // 2,107 shipped circuits drew at least one such conductor, 4,213 pin
  // incidences in all — 46-port-overcurrent drew one trunk through four MCU
  // port pins on four different nets, which reads as those four pins shorted.
  // The rendered-netlist gate could not see it: it excludes trunk-side vertices
  // from connectivity on the stated ground that they "sit in free space", which
  // is an assumption about geometry rather than a check of it.
  const PIN_CLEARANCE = 2; // a conductor within 2px of a pin reads as touching it
  const allPins = [];
  for (const s of symbols) for (const pin of s.pins) allPins.push(pin);
  // Pins indexed by rounded y and x: a segment only needs the pins within
  // PIN_CLEARANCE of its line, not every pin on the sheet (13% of pc118).
  const pinsByY = new Map(), pinsByX = new Map();
  for (const pin of allPins) {
    for (const [map, k] of [[pinsByY, Math.round(pin.y)], [pinsByX, Math.round(pin.x)]]) {
      if (!map.has(k)) map.set(k, []);
      map.get(k).push(pin);
    }
  }
  const pinsNear = (map, v) => {
    const out = [];
    for (let k = Math.round(v) - PIN_CLEARANCE - 1; k <= Math.round(v) + PIN_CLEARANCE + 1; k++) {
      const hit = map.get(k);
      if (hit) out.push(...hit);
    }
    return out;
  };
  const segmentHitsForeignPin = (a, b, netId) => {
    const horizontal = Math.abs(a.y - b.y) < 0.5;
    const vertical = Math.abs(a.x - b.x) < 0.5;
    if (!horizontal && !vertical) return false;
    for (const pin of horizontal ? pinsNear(pinsByY, a.y) : pinsNear(pinsByX, a.x)) {
      if (pin.netId && pin.netId === netId) continue;
      if (horizontal) {
        if (Math.abs(pin.y - a.y) >= PIN_CLEARANCE) continue;
        if (pin.x >= Math.min(a.x, b.x) && pin.x <= Math.max(a.x, b.x)) return true;
      } else {
        if (Math.abs(pin.x - a.x) >= PIN_CLEARANCE) continue;
        if (pin.y >= Math.min(a.y, b.y) && pin.y <= Math.max(a.y, b.y)) return true;
      }
    }
    return false;
  };

  // A conductor may CROSS another net's conductor — two lines meeting at a
  // proper X with no dot is the schematic convention for "not connected", and
  // orthogonal routing cannot avoid it. What it may NOT do is TOUCH one:
  //
  //   * end ON another net's line (a T), or share a corner vertex with it (an
  //     L). Convention reads a T as a branch — there is no reason to draw one
  //     otherwise — so a foreign T asserts a connection the solver denies.
  //   * run COLLINEAR with one within a few px over any shared span. Two lines
  //     that close together are one line to a reader.
  //
  // The router had no notion of another net's copper at all: it avoided symbol
  // bodies and (since the previous lane) foreign pins, and nothing else. Worse,
  // obstacleRoute derives its candidate coordinates from box edges, so every
  // net detouring around the same column proposes the SAME x, and the cheapest
  // candidate wins for all of them. Measured before this check existed, on
  // 2,098 shipped circuits:
  //
  //     foreign T, no dot          426 circuits / 3,461 incidences
  //     foreign shared corner       85 circuits /   218 incidences
  //     collinear within 4px       426 circuits / 1,807 incidences
  //
  // In arduino-05-arrays five different column nets ran down x=385 at dx=0,
  // overlapping 38-116px: five nets drawn as one wire. The existing class-H
  // gate was aimed at exactly this and reported 0, because it inspects only
  // `w.trunk` wires and every one of these is a `segments` detour.
  const MERGE_CLEARANCE = 4;  // two lines closer than this read as one
  const TOUCH = 0.75;
  // Committed foreign conductors, indexed four ways so the check stays cheap:
  // by the fixed axis (collinear tests) and by endpoint (contact tests).
  const hByY = new Map(), vByX = new Map(), hByEndX = new Map(), vByEndY = new Map();
  const push = (map, key, value) => {
    const k = Math.round(key);
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(value);
  };
  const bucket = (map, key, span = 0) => {
    const out = [];
    for (let k = Math.round(key) - span; k <= Math.round(key) + span; k++) {
      const hit = map.get(k);
      if (hit) out.push(...hit);
    }
    return out;
  };
  /**
   * Does an axis-aligned BOX overlap a foreign net's conductor?
   *
   * A net label is a leader plus a TEXT, and `labelPin` used to clear only the
   * leader. The text is the other four fifths of the same mark and it is the
   * half a reader actually reads — "same text = same net" is the whole
   * contract once routing falls back to labels, so a label text lying across
   * another net's wire invites reading that wire as carrying that name.
   * Measured before this check existed: 172 label texts on foreign copper
   * across 104 of 2,098 circuits.
   *
   * Bucketed like the segment queries beside it; a text box is a handful of
   * rows and a few dozen columns, so this stays cheap at 22,000 labels.
   */
  // Text needs air, not just no overlap: a label 0.3 px from a trunk reads
  // as sitting on it (pc118: three labels against one bus trunk). A stroke
  // is 1.6 px wide, so keep TEXT_CLEAR from a conductor's centre line.
  const TEXT_CLEAR = 1.5;
  const boxTouchesForeignConductor = (bx1, by1, bx2, by2, netId) => {
    const c = Math.max(TOUCH, TEXT_CLEAR);
    for (let k = Math.floor(by1 - c) - 1; k <= Math.ceil(by2 + c) + 1; k++) {
      for (const seg of hByY.get(k) || []) {
        if (seg.netId === netId) continue;
        if (seg.x1 <= bx2 + c && bx1 - c <= seg.x2 && seg.y1 >= by1 - c && seg.y1 <= by2 + c) return true;
      }
    }
    for (let k = Math.floor(bx1 - c) - 1; k <= Math.ceil(bx2 + c) + 1; k++) {
      for (const seg of vByX.get(k) || []) {
        if (seg.netId === netId) continue;
        if (seg.y1 <= by2 + c && by1 - c <= seg.y2 && seg.x1 >= bx1 - c && seg.x1 <= bx2 + c) return true;
      }
    }
    return false;
  };
  const allConductors = [], hConductors = [], vConductors = [];
  // wires (not symbols' leads) exactly along an axis: what can be crossed
  const hWires = [], vWires = [];
  const registerConductor = (a, b, netId) => {
    const seg = {netId, x1: Math.min(a.x, b.x), x2: Math.max(a.x, b.x),
      y1: Math.min(a.y, b.y), y2: Math.max(a.y, b.y)};
    allConductors.push(seg);
    if (netId !== SYMBOL_NET) {
      if (seg.x1 === seg.x2) vWires.push(seg);
      if (seg.y1 === seg.y2) hWires.push(seg);
    }
    if (Math.abs(a.y - b.y) < 0.5) {
      hConductors.push(seg);
      push(hByY, seg.y1, seg);
      push(hByEndX, seg.x1, seg); push(hByEndX, seg.x2, seg);
    } else if (Math.abs(a.x - b.x) < 0.5) {
      vConductors.push(seg);
      push(vByX, seg.x1, seg);
      push(vByEndY, seg.y1, seg); push(vByEndY, seg.y2, seg);
    }
  };
  // A SYMBOL's own copper is a conductor too, and until now the router could
  // not see any of it: everything it avoided came out of `projection.wires`,
  // and a symbol's strokes are drawn by the two renderers straight from
  // schematic-symbols.js. So a route could END on one. Measured over the
  // 2,098 shipped circuits: 7 do, all the same shape — `74-ammeter` draws a
  // potentiometer whose `b` terminal is UNCONNECTED, so its zigzag lead ends
  // at (300,163) with no pin, and another net's wire ends on exactly that
  // point. A reader sees that net joined to the pot's third terminal; the
  // solver has them apart.
  //
  // Only the parts of a symbol that stick OUT of its body box are registered:
  // interior strokes are already unreachable, because every route avoids the
  // box. A lead that ends at one of the symbol's own pins is registered under
  // that pin's net, so the net's own stub may meet it (that is what a stub is
  // for); a lead that ends at no pin gets a sentinel net id, which matches
  // nothing and is therefore foreign to everyone.
  const SYMBOL_NET = '\u0000symbol';
  const symbolLeads = (s) => {
    const art = s.generic ? null : placedShape(s);
    const box = bodyBounds(s);
    const out = [];
    const consider = (a, b) => {
      const outside = (p) => p.x < box.left - 0.5 || p.x > box.right + 0.5 ||
        p.y < box.top - 0.5 || p.y > box.bottom + 0.5;
      if (!outside(a) && !outside(b)) return;
      let netId = SYMBOL_NET;
      for (const pin of s.pins) {
        if (dist(pin.x - a.x, pin.y - a.y) <= 1.5 || dist(pin.x - b.x, pin.y - b.y) <= 1.5) {
          netId = pin.netId || SYMBOL_NET;
          break;
        }
      }
      out.push([a, b, netId]);
    };
    if (art) {
      for (const [a, b] of artCopper(art)) {
        consider({x: s.x + a.x, y: s.y + a.y}, {x: s.x + b.x, y: s.y + b.y});
      }
    } else {
      for (const pin of s.pins) {
        const edgeX = pin.side === 'left' ? s.x - 26 : s.x + 26;
        consider({x: edgeX, y: pin.y}, {x: pin.x, y: pin.y});
      }
      // The generic box's OUTLINE is drawn copper lying exactly ON the body
      // box, and segmentCrossesBody is strict (an edge is not inside), so a
      // route could run along it. sb3 lab-meissner-am: net n-col-t42 ran
      // y=343 from x=240 to 540 straight along the bottom edge of the generic
      // transformer box (393..446, 293..343) — a wire drawn on a symbol's
      // outline reads as joined to it (class S). Register the outline as
      // foreign to every net, so the collinear and contact rules keep routes
      // off it like any other conductor.
      const {left, right, top, bottom} = box;
      for (const [a, b] of [[{x: left, y: top}, {x: right, y: top}], [{x: right, y: top}, {x: right, y: bottom}],
        [{x: left, y: bottom}, {x: right, y: bottom}], [{x: left, y: top}, {x: left, y: bottom}]]) {
        out.push([a, b, SYMBOL_NET]);
      }
    }
    return out;
  };
  for (const s of symbols) {
    for (const [a, b, netId] of symbolLeads(s)) registerConductor(a, b, netId);
  }

  const registerRoute = (route) => {
    const segments = route.segments || [
      [{x: route.trunk.x, y: route.trunk.y1}, {x: route.trunk.x, y: route.trunk.y2}],
      ...route.stubs,
    ];
    for (const [a, b] of segments) registerConductor(a, b, route.netId);
  };
  const inSpan = (v, lo, hi) => v >= lo - TOUCH && v <= hi + TOUCH;
  const DOT_CLEAR = 3; // junction dot radius 2.4 (schematic-svg.js) plus margin
  const dotCrowded = (x, y, netId) => {
    const near = (o) => {
      const dx = Math.max(o.x1 - x, 0, x - o.x2), dy = Math.max(o.y1 - y, 0, y - o.y2);
      return dx * dx + dy * dy < DOT_CLEAR * DOT_CLEAR; // exact in every engine, unlike Math.hypot
    };
    for (const o of bucket(vByX, x, DOT_CLEAR + 1)) if (o.netId !== netId && near(o)) return true;
    for (const o of bucket(hByY, y, DOT_CLEAR + 1)) if (o.netId !== netId && near(o)) return true;
    return false;
  };
  const segmentTouchesForeignConductor = (a, b, netId) => {
    const horizontal = Math.abs(a.y - b.y) < 0.5;
    const vertical = Math.abs(a.x - b.x) < 0.5;
    if (!horizontal && !vertical) return false;
    const lo = horizontal ? Math.min(a.x, b.x) : Math.min(a.y, b.y);
    const hi = horizontal ? Math.max(a.x, b.x) : Math.max(a.y, b.y);
    const fixed = horizontal ? a.y : a.x;
    // 1. collinear and close: two parallel lines that read as one
    for (const o of bucket(horizontal ? hByY : vByX, fixed, MERGE_CLEARANCE + 1)) {
      if (o.netId === netId) continue;
      if (Math.abs((horizontal ? o.y1 : o.x1) - fixed) >= MERGE_CLEARANCE) continue;
      const olo = horizontal ? o.x1 : o.y1, ohi = horizontal ? o.x2 : o.y2;
      if (Math.min(hi, ohi) - Math.max(lo, olo) > TOUCH) return true;
    }
    // 2. THIS segment's endpoint lands on a foreign perpendicular line
    for (const end of [lo, hi]) {
      for (const o of bucket(horizontal ? vByX : hByY, end, 1)) {
        if (o.netId === netId) continue;
        const operp = horizontal ? o.x1 : o.y1;
        if (Math.abs(operp - end) > TOUCH) continue;
        if (inSpan(fixed, horizontal ? o.y1 : o.x1, horizontal ? o.y2 : o.x2)) return true;
      }
    }
    // 3. a foreign perpendicular line's endpoint lands on THIS segment
    for (const o of bucket(horizontal ? vByEndY : hByEndX, fixed, 1)) {
      if (o.netId === netId) continue;
      const oFixed = horizontal ? o.x1 : o.y1;
      const oEnds = horizontal ? [o.y1, o.y2] : [o.x1, o.x2];
      if (!oEnds.some(e => Math.abs(e - fixed) <= TOUCH)) continue;
      if (inSpan(oFixed, lo, hi)) return true;
    }
    return false;
  };

  // Proper X crossings of foreign copper: legal (no junction is drawn), but
  // each one is a place a reader must check, so a detour pays for it.
  const crossCount = (a, b, netId) => {
    const horizontal = Math.abs(a.y - b.y) < 0.5;
    const lo = horizontal ? Math.min(a.x, b.x) : Math.min(a.y, b.y);
    const hi = horizontal ? Math.max(a.x, b.x) : Math.max(a.y, b.y);
    const fixed = horizontal ? a.y : a.x;
    let n = 0;
    for (const o of allConductors) {
      if (o.netId === netId || o.netId === SYMBOL_NET) continue;
      if (horizontal ? o.x1 !== o.x2 : o.y1 !== o.y2) continue; // must be perpendicular
      const perp = horizontal ? o.x1 : o.y1;
      const olo = horizontal ? o.y1 : o.x1, ohi = horizontal ? o.y2 : o.x2;
      if (perp > lo && perp < hi && fixed > olo && fixed < ohi) n++;
    }
    return n;
  };
  // Stage 11j: label text keeps the scorer's 0.6 px wire clearance (a
  // detour 0.2 px under a label's text counted as text on copper, pc110).
  const padBox = (bx) => ({left: bx.left - 0.6, right: bx.right + 0.6, top: bx.top - 0.6, bottom: bx.bottom + 0.6});
  const segmentCrossesBody = (a, b, box) => {
    if (a.y === b.y) {
      return a.y > box.top && a.y < box.bottom &&
        Math.max(a.x, b.x) > box.left && Math.min(a.x, b.x) < box.right;
    }
    if (a.x === b.x) {
      return a.x > box.left && a.x < box.right &&
        Math.max(a.y, b.y) > box.top && Math.min(a.y, b.y) < box.bottom;
    }
    return false;
  };
  const routeCollisions = (route) => {
    const segments = route.segments || [
      [{x: route.trunk.x, y: route.trunk.y1}, {x: route.trunk.x, y: route.trunk.y2}],
      ...route.stubs,
    ];
    const hits = [];
    for (const s of symbols) {
      const box = bodyBounds(s);
      if (segments.some(([a, b]) => segmentCrossesBody(a, b, box))) hits.push(s.id);
    }
    if (segments.some(([a, b]) => segmentHitsForeignPin(a, b, route.netId))) hits.push('__foreign_pin__');
    if (segments.some(([a, b]) => segmentTouchesForeignConductor(a, b, route.netId))) hits.push('__foreign_conductor__');
    // Text keeps TEXT_CLEAR from foreign copper, as label placement does:
    // with the track search a trunk could otherwise run along a label's
    // edge, 0 px from its text (pc81: the 555 output trunk through VCC).
    const grow = (bx) => ({left: bx.left - TEXT_CLEAR, right: bx.right + TEXT_CLEAR,
      top: bx.top - TEXT_CLEAR, bottom: bx.bottom + TEXT_CLEAR});
    if (segments.some(([a, b]) => labelBoxes.some(bx => !bx.symText && bx.netId !== route.netId
      && segmentCrossesBody(a, b, grow(bx))))) hits.push('__label_text__');
    return hits;
  };
  const collisionRoutedNets = [];
  const detouredRoutingNets = [];
  // A wire passing just beyond a foreign label leader's free end reads as
  // its continuation (76-multimeter: dp's detour 2px past COM0's leader).
  const reservedSlots = [];
  const nearSegment = (x, y, a, b, d) =>
    x >= Math.min(a.x, b.x) - d && x <= Math.max(a.x, b.x) + d &&
    y >= Math.min(a.y, b.y) - d && y <= Math.max(a.y, b.y) + d;
  // Stage 11o: a horizontal run that stops just short of another net's pin
  // on its own row (either end) reads as running into it
  const endsShortOfPin = (a, b, netId) => Math.abs(a.y - b.y) < 0.5 && Math.abs(a.x - b.x) > 0.5 &&
    pinsNear(pinsByY, a.y).some(pin => pin.netId !== netId && Math.abs(pin.y - a.y) < 0.5 &&
      [[a, b], [b, a]].some(([u, v]) => Math.abs(pin.x - v.x) > 0.5 && Math.abs(pin.x - v.x) <= PIN_ROW_CLEARANCE && (pin.x - v.x) * (v.x - u.x) > 0));
  // The clearance rules of one net, for many segments on the same few lines:
  // what a segment may meet depends mostly on the line it lies on, so that is
  // collected once per line and a segment only compares its two ends. Both
  // answers equal those of the per-segment rules (`plain`, `crossCount`). An
  // instance is good until a conductor, label or slot is registered.
  const lineRules = (netId, boxes, plain) => {
    const texts = labelBoxes.filter(bx => !bx.symText && bx.netId !== netId).map(bx => (opts.noTextPad ? bx : padBox(bx)));
    const solid = [...boxes, ...texts, ...reservedSlots.filter(bx => bx.netId !== netId)];
    const leaders = netLabels.filter(l => l.netId !== netId);
    const rows = new Map(), columns = new Map();
    const collect = (horizontal, at) => {
      // lo/hi pairs a segment must not enter
      const walls = [], merges = [];
      // points it must not reach: pins, leader ends, foreign lines' ends
      const pins = [], ends = [], contacts = [];
      // foreign lines across this one: where its own end must not lie, and
      // which count as crossings
      const across = [], crossings = [];
      const rowPins = [];
      for (const box of solid) {
        if (horizontal ? at > box.top && at < box.bottom : at > box.left && at < box.right) {
          if (horizontal) walls.push(box.left, box.right); else walls.push(box.top, box.bottom);
        }
      }
      for (const pin of horizontal ? pinsNear(pinsByY, at) : pinsNear(pinsByX, at)) {
        const off = Math.abs((horizontal ? pin.y : pin.x) - at);
        if (off < PIN_CLEARANCE && !(pin.netId && pin.netId === netId)) pins.push(horizontal ? pin.x : pin.y);
        if (horizontal && !opts.noPinRow && pin.netId !== netId && off < 0.5) rowPins.push(pin.x);
      }
      for (const l of leaders) {
        const v = horizontal ? l.y2 : l.x2;
        if (v >= at - LEADER_END_CLEARANCE && v <= at + LEADER_END_CLEARANCE) ends.push(horizontal ? l.x2 : l.y2);
      }
      for (const o of horizontal ? hConductors : vConductors) {
        if (o.netId === netId || Math.abs((horizontal ? o.y1 : o.x1) - at) >= MERGE_CLEARANCE) continue;
        if (horizontal) merges.push(o.x1, o.x2); else merges.push(o.y1, o.y2);
      }
      for (const o of horizontal ? vConductors : hConductors) {
        if (o.netId === netId) continue;
        const v = horizontal ? o.x1 : o.y1, lo = horizontal ? o.y1 : o.x1, hi = horizontal ? o.y2 : o.x2;
        if (inSpan(at, lo, hi)) across.push(v);
        if (Math.abs(lo - at) <= TOUCH || Math.abs(hi - at) <= TOUCH) contacts.push(v);
      }
      for (const o of horizontal ? vWires : hWires) {
        if (o.netId === netId) continue;
        if (horizontal ? at > o.y1 && at < o.y2 : at > o.x1 && at < o.x2) crossings.push(horizontal ? o.x1 : o.y1);
      }
      return {walls, merges, pins, ends, contacts, across, crossings, rowPins};
    };
    const line = (horizontal, at) => {
      const lines = horizontal ? rows : columns;
      let hit = lines.get(at);
      if (!hit) { hit = collect(horizontal, at); lines.set(at, hit); }
      return hit;
    };
    const clear = (horizontal, at, from, to) => {
      const lo = Math.min(from, to), hi = Math.max(from, to);
      // so short that the rules take either axis for its direction
      if (hi - lo < 1) {
        return plain(horizontal ? [{x: from, y: at}, {x: to, y: at}] : [{x: at, y: from}, {x: at, y: to}]);
      }
      const {walls, merges, pins, ends, contacts, across, rowPins} = line(horizontal, at);
      for (let i = 0; i < walls.length; i += 2) if (hi > walls[i] && lo < walls[i + 1]) return false;
      for (const v of pins) if (v >= lo && v <= hi) return false;
      for (let i = 0; i < merges.length; i += 2) {
        if (Math.min(hi, merges[i + 1]) - Math.max(lo, merges[i]) > TOUCH) return false;
      }
      for (const v of across) if (Math.abs(v - lo) <= TOUCH || Math.abs(v - hi) <= TOUCH) return false;
      for (const v of contacts) if (inSpan(v, lo, hi)) return false;
      for (const v of ends) if (v >= lo - LEADER_END_CLEARANCE && v <= hi + LEADER_END_CLEARANCE) return false;
      for (const v of rowPins) {
        const short = v > hi ? v - hi : lo - v;
        if (short > 0.5 && short <= PIN_ROW_CLEARANCE) return false;
      }
      return true;
    };
    const crossed = (horizontal, at, from, to) => {
      const lo = Math.min(from, to), hi = Math.max(from, to);
      if (hi - lo < 1) return horizontal ? crossCount({x: from, y: at}, {x: to, y: at}, netId) : crossCount({x: at, y: from}, {x: at, y: to}, netId);
      let n = 0;
      for (const v of line(horizontal, at).crossings) if (v > lo && v < hi) n++;
      return n;
    };
    return {clear, crossed};
  };
  // One net tries many legs before any is registered, so its rules are kept
  // while nothing they were made from has changed (all of it only grows).
  let kept = null;
  const rulesFor = (netId, boxes, plain) => {
    const sizes = [allConductors.length, labelBoxes.length, netLabels.length, reservedSlots.length];
    if (!kept || kept.netId !== netId || sizes.some((n, i) => n !== kept.sizes[i])) {
      kept = {netId, sizes, rules: lineRules(netId, boxes, plain)};
    }
    return kept.rules;
  };
  // fineGrid (stage 11x): a run beside foreign copper, closer than HUG_GAP
  // but not merged with it, reads as a bus pair; with the finer lanes the
  // router could slip a wire 4 px under its neighbour (76-multimeter's com0)
  const HUG_GAP = 9, HUG_COST = 60;
  const hugs = (a, b, netId) => {
    const horizontal = Math.abs(a.y - b.y) < 0.5;
    const lo = horizontal ? Math.min(a.x, b.x) : Math.min(a.y, b.y);
    const hi = horizontal ? Math.max(a.x, b.x) : Math.max(a.y, b.y);
    const fixed = horizontal ? a.y : a.x;
    for (const o of bucket(horizontal ? hByY : vByX, fixed, HUG_GAP + 1)) {
      if (o.netId === netId || o.netId === SYMBOL_NET) continue;
      const d = Math.abs((horizontal ? o.y1 : o.x1) - fixed);
      if (d < 0.5 || d >= HUG_GAP) continue;
      const olo = horizontal ? o.x1 : o.y1, ohi = horizontal ? o.x2 : o.y2;
      if (Math.min(hi, ohi) - Math.max(lo, olo) > 6) return true;
    }
    return false;
  };
  const obstacleRoute = (start, end, netId) => {
    // Route geometry owns its points. Reusing pin objects here would shift
    // endpoints twice when projection bounds translate symbols and wires.
    start = {x: start.x, y: start.y};
    end = {x: end.x, y: end.y};
    const boxes = bodyBoxes;
    const plain = ([a, b]) => (a.x === b.x || a.y === b.y) &&
      !boxes.some(box => segmentCrossesBody(a, b, box)) &&
      !segmentHitsForeignPin(a, b, netId) &&
      !segmentTouchesForeignConductor(a, b, netId) &&
      !labelBoxes.some(bx => !bx.symText && bx.netId !== netId && segmentCrossesBody(a, b, opts.noTextPad ? bx : padBox(bx))) &&
      !netLabels.some(l => l.netId !== netId && nearSegment(l.x2, l.y2, a, b, LEADER_END_CLEARANCE)) &&
      !reservedSlots.some(bx => bx.netId !== netId && segmentCrossesBody(a, b, bx)) &&
      !(!opts.noPinRow && endsShortOfPin(a, b, netId));
    const rules = rulesFor(netId, boxes, plain);
    const clear = ([a, b]) => (a.y === b.y ? rules.clear(true, a.y, a.x, b.x) : a.x === b.x && rules.clear(false, a.x, a.y, b.y));
    const crossed = ([a, b]) => (a.y === b.y ? rules.crossed(true, a.y, a.x, b.x) : rules.crossed(false, a.x, a.y, b.y));
    const xs = new Set([start.x, end.x]);
    if (grid && Math.abs(start.x - end.x) <= CELL_WIDTH) {
      // The upper of two descending lines turns last. Fill that channel
      // from the right, ascending lines from the left. Keep the margins
      // for labels and the nested turns of vertically adjacent boxes.
      const [a, b] = start.x <= end.x ? [start, end] : [end, start];
      for (let dx = 48; dx <= b.x - a.x - 48; dx += 10) xs.add(a.y < b.y ? b.x - dx : a.x + dx);
      for (let dx = 10; dx <= 44; dx += 8) { xs.add(a.x - dx); xs.add(b.x + dx); }
    }
    const ys = new Set([start.y, end.y]);
    for (const box of boxes) {
      xs.add(box.left - 10); xs.add(box.right + 10);
      ys.add(box.top - 10); ys.add(box.bottom + 10);
    }
    // Stage 11x candidate `fineGrid`: a jog may also run halfway between two
    // neighbouring lines (foreign copper, box edges) inside the pins' span:
    // the one free lane between two other nets' jogs (76-multimeter's com0
    // between com1's jog and segment a's trunk)
    if (opts.fineGrid) {
      const lanes = (set, lo, hi, own) => {
        const v = [...new Set([lo, hi, ...own])].sort((u, w) => u - w);
        for (let i = 1; i < v.length; i++) if (v[i] - v[i - 1] >= 16) set.add((v[i] + v[i - 1]) / 2);
      };
      const lx = Math.min(start.x, end.x), hx = Math.max(start.x, end.x);
      const ly = Math.min(start.y, end.y), hy = Math.max(start.y, end.y);
      const vx = [], hy2 = [];
      for (const o of allConductors) {
        if (o.netId === netId) continue;
        if (o.x1 === o.x2 && o.x1 > lx && o.x1 < hx) vx.push(o.x1);
        if (o.y1 === o.y2 && o.y1 > ly && o.y1 < hy) hy2.push(o.y1);
      }
      lanes(xs, lx, hx, vx);
      lanes(ys, ly, hy, hy2);
    }
    const compact = points => {
      const out = [];
      for (const point of points) {
        const last = out[out.length - 1];
        if (!last || last.x !== point.x || last.y !== point.y) out.push(point);
      }
      for (let i = 1; i < out.length - 1;) {
        const a = out[i - 1], b = out[i], c = out[i + 1];
        if ((a.x === b.x && b.x === c.x) || (a.y === b.y && b.y === c.y)) out.splice(i, 1);
        else i++;
      }
      return out;
    };
    let best = null, bestCost = Infinity;
    const consider = raw => {
      const points = compact(raw);
      // Each segment owns endpoint objects; shared corner references would be
      // translated once per adjoining segment during bounds normalization.
      const segments = points.slice(1).map((point, i) => [
        {x: points[i].x, y: points[i].y}, {x: point.x, y: point.y},
      ]);
      const length = segments.reduce((n, [a, b]) => n + Math.abs(a.x - b.x) + Math.abs(a.y - b.y), 0);
      // Crossings only add cost and only a strictly cheaper candidate wins,
      // so one whose length and bends alone reach the best is skipped
      // before its (costly) clearance check: same result, far less work.
      if (length + Math.max(0, segments.length - 1) * 12 >= bestCost) return;
      if (!segments.every(clear)) return;
      const crossings = segments.reduce((n, seg) => n + crossed(seg), 0);
      const cost = length + Math.max(0, segments.length - 1) * 12 + crossings * CROSS_COST
        + (opts.fineGrid ? segments.filter(([a, b]) => hugs(a, b, netId)).length * HUG_COST : 0);
      if (cost < bestCost) { best = segments; bestCost = cost; best.crossings = crossings; }
    };
    consider([start, end]);
    consider([start, {x: end.x, y: start.y}, end]);
    consider([start, {x: start.x, y: end.y}, end]);
    for (const x of xs) consider([start, {x, y: start.y}, {x, y: end.y}, end]);
    for (const y of ys) consider([start, {x: start.x, y}, {x: end.x, y}, end]);
    // Three bends: a column x and a row y, met in either order. The leg at
    // each pin depends on one of the two only, so its verdict is kept. A
    // blocked leg rules a candidate out before its points are made.
    const rowLegs = [...ys].map(y => ({y, first: undefined, last: undefined}));
    for (const x of xs) {
      let first, last;
      for (const row of rowLegs) {
        const y = row.y;
        const rowFirst = () => [start, {x: start.x, y}, {x, y}, {x, y: end.y}, end];
        const columnFirst = () => [start, {x, y: start.y}, {x, y}, {x: end.x, y}, end];
        if (x === start.x || x === end.x || y === start.y || y === end.y) {
          consider(rowFirst()); consider(columnFirst()); // fewer legs than four
          continue;
        }
        // summed leg by leg, as consider does
        if (Math.abs(start.y - y) + Math.abs(start.x - x) + Math.abs(y - end.y) + Math.abs(x - end.x) + 36 < bestCost
          && (last ??= rules.clear(true, end.y, x, end.x)) && (row.first ??= rules.clear(false, start.x, start.y, y))
          && rules.clear(true, y, start.x, x) && rules.clear(false, x, y, end.y)) consider(rowFirst());
        if (Math.abs(start.x - x) + Math.abs(start.y - y) + Math.abs(x - end.x) + Math.abs(y - end.y) + 36 < bestCost
          && (first ??= rules.clear(true, start.y, start.x, x)) && (row.last ??= rules.clear(false, end.x, y, end.y))
          && rules.clear(false, x, start.y, y) && rules.clear(true, y, x, end.x)) consider(columnFirst());
      }
    }
    if (!best || best.crossings) routedFlags.routeTight = true; // fineGrid may find a lane
    if ((best && !best.crossings) || opts.noMaze || !mazeEnabled || (symbols.length > MAZE_MAX_SYMBOLS && !opts.machineSweep) || mazeBudget <= 0) return best;
    // no clear shape, or only one that crosses: a maze path may do without
    const maze = mazeRoute(start, end, [...xs], [...ys], rules);
    if (!maze) return best;
    if (!best) return maze;
    const len = (sg) => sg.reduce((n, [u, v]) => n + Math.abs(u.x - v.x) + Math.abs(u.y - v.y), 0) + (sg.length - 1) * 12 + sg.crossings * CROSS_COST;
    return len(maze) < len(best) ? maze : best;
  };

  // Stage 11b: when no shape of up to three bends is clear, search the same
  // grid lines (box edges + 10, the two pins) with A*: any number of bends,
  // each bend 12 and each crossing CROSS_COST, every step under the same
  // clearance rules. What fell back to labels was often a wire around two
  // parts, not none at all (islands: a part with every lead a label).
  // Stage 11j: a machine sheet (stage-9 sweep) lays out once, so it can
  // afford the maze that its size cap kept from it: pc110 18 -> 16. Above
  // the cap a sheet with ten candidates paid it ten times (pc109 10 -> 27 s).
  let mazeBudget = MAZE_BUDGET;
  const mazeRoute = (start, end, xsIn, ysIn, rules) => {
    const xs = [...new Set(xsIn)].sort((u, v) => u - v);
    const ys = [...new Set(ysIn)].sort((u, v) => u - v);
    const ix0 = xs.indexOf(start.x), iy0 = ys.indexOf(start.y);
    const ix1 = xs.indexOf(end.x), iy1 = ys.indexOf(end.y);
    if (ix0 < 0 || iy0 < 0 || ix1 < 0 || iy1 < 0) return null;
    const DX = [1, -1, 0, 0], DY = [0, 0, 1, -1];
    const key = (i, j, d) => (i * ys.length + j) * 5 + d;
    const h = (i, j) => Math.abs(xs[i] - end.x) + Math.abs(ys[j] - end.y);
    const g = new Map(), prev = new Map();
    // one step of the grid, from a cell to the right or down: crossings, or
    // -1 if it is not clear (kept as value + 2, so that 0 is "not asked yet")
    const steps = [new Uint16Array(xs.length * ys.length), new Uint16Array(xs.length * ys.length)];
    const stepCrossings = (i, j, down) => {
      const cell = i * ys.length + j;
      if (!steps[down][cell]) {
        const at = down ? xs[i] : ys[j], from = down ? ys[j] : xs[i], to = down ? ys[j + 1] : xs[i + 1];
        steps[down][cell] = rules.clear(!down, at, from, to) ? rules.crossed(!down, at, from, to) + 2 : 1;
      }
      return steps[down][cell] - 2;
    };
    // binary heap on f
    const heap = [];
    const push = (f, k) => {
      heap.push([f, k]); let c = heap.length - 1;
      while (c > 0) { const p = (c - 1) >> 1; if (heap[p][0] <= heap[c][0]) break; [heap[p], heap[c]] = [heap[c], heap[p]]; c = p; }
    };
    const pop = () => {
      const top = heap[0], last = heap.pop();
      if (heap.length) {
        heap[0] = last; let c = 0;
        for (;;) {
          const l = 2 * c + 1, r = l + 1; let m = c;
          if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
          if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
          if (m === c) break; [heap[m], heap[c]] = [heap[c], heap[m]]; c = m;
        }
      }
      return top;
    };
    const k0 = key(ix0, iy0, 4);
    g.set(k0, 0); push(h(ix0, iy0), k0);
    let found = null;
    while (heap.length) {
      if (--mazeBudget <= 0) return null;
      const [, k] = pop();
      const d = k % 5, cell = (k - d) / 5, j = cell % ys.length, i = (cell - j) / ys.length;
      if (i === ix1 && j === iy1) { found = k; break; }
      const gk = g.get(k);
      for (let nd = 0; nd < 4; nd++) {
        if (d !== 4 && nd === (d ^ 1)) continue; // no U-turn in place
        const ni = i + DX[nd], nj = j + DY[nd];
        if (ni < 0 || nj < 0 || ni >= xs.length || nj >= ys.length) continue;
        const crossings = stepCrossings(Math.min(i, ni), Math.min(j, nj), nd >> 1);
        if (crossings < 0) continue;
        const step = Math.abs(xs[i] - xs[ni]) + Math.abs(ys[j] - ys[nj])
          + (d !== 4 && nd !== d ? 12 : 0) + crossings * CROSS_COST;
        const nk = key(ni, nj, nd), ng = gk + step;
        if (ng < (g.get(nk) ?? Infinity)) { g.set(nk, ng); prev.set(nk, k); push(ng + h(ni, nj), nk); }
      }
    }
    if (found === null) return null;
    const pts = [];
    for (let k = found; k !== undefined; k = prev.get(k)) {
      const d = k % 5, cell = (k - d) / 5, j = cell % ys.length, i = (cell - j) / ys.length;
      pts.push({x: xs[i], y: ys[j]});
    }
    pts.reverse();
    const out = [];
    for (const pt of pts) {
      out.push(pt);
      while (out.length >= 3) {
        const [u, v, w] = out.slice(-3);
        if ((u.x === v.x && v.x === w.x) || (u.y === v.y && v.y === w.y)) out.splice(out.length - 2, 1); else break;
      }
    }
    const segments = out.slice(1).map((pt, n) => [{x: out[n].x, y: out[n].y}, {x: pt.x, y: pt.y}]);
    segments.crossings = segments.reduce((n, [u, v]) => n + (u.y === v.y ? rules.crossed(true, u.y, u.x, v.x) : rules.crossed(false, u.x, u.y, v.y)), 0);
    return segments;
  };

  // A net whose trunk hits a body need not become labels: join its pins one
  // detour at a time, nearest pin to the tree first (Prim). All or nothing --
  // a net drawn half as copper and half as labels is class K. A leg may meet
  // its own tree only at a pin; that pin then carries a junction dot.
  const detourTree = (r) => {
    const pins = r.pins;
    const inTree = [pins[0]];
    const rest = pins.slice(1);
    const legs = [];
    const degree = new Map(pins.map(p => [p, 0]));
    const own = [];
    let crossed = 0;
    const meetsOwn = (segs, from, to) => segs.some(([a, b]) => own.some(([c, d]) => {
      const lo = (u, v, k) => Math.min(u[k], v[k]), hi = (u, v, k) => Math.max(u[k], v[k]);
      const overlap = lo(a, b, 'x') <= hi(c, d, 'x') && lo(c, d, 'x') <= hi(a, b, 'x') &&
        lo(a, b, 'y') <= hi(c, d, 'y') && lo(c, d, 'y') <= hi(a, b, 'y');
      if (!overlap) return false;
      // touching exactly at the shared pin is the intended joint
      const at = (pt) => [a, b].some(q => q.x === pt.x && q.y === pt.y) && [c, d].some(q => q.x === pt.x && q.y === pt.y);
      return !(at(from) || at(to));
    }));
    while (rest.length) {
      const pairs = [];
      for (const q of rest) for (const t of inTree) pairs.push({q, t, dist: Math.abs(q.x - t.x) + Math.abs(q.y - t.y)});
      pairs.sort((u, v) => u.dist - v.dist);
      let best = pairs[0];
      let segs = obstacleRoute(best.t, best.q, r.netId);
      if (!segs || meetsOwn(segs, best.t, best.q)) return null;
      // Stage 11o: the nearest leg crosses another net; a leg from another
      // pin of the tree may not (lab-delay-off-timer: the LED's cathode
      // joined at npn_7's collector crossed its emitter wire, at npn_8's
      // collector it crosses nothing)
      if (segs.crossings > 0 && !opts.noTreeRetry) {
        for (const alt of pairs.slice(1, 5)) {
          const s2 = obstacleRoute(alt.t, alt.q, r.netId);
          if (!s2 || meetsOwn(s2, alt.t, alt.q) || s2.crossings >= segs.crossings) continue;
          best = alt; segs = s2; routedFlags.treeRetried = true;
          if (!segs.crossings) break;
        }
      }
      crossed += segs.crossings;
      if (crossed > (opts.treeStrict ? 0 : TREE_MAX_CROSSINGS)) return null;
      if (crossed) routedFlags.treeCrossed = true;
      legs.push(segs);
      own.push(...segs);
      degree.set(best.t, degree.get(best.t) + 1);
      degree.set(best.q, degree.get(best.q) + 1);
      inTree.push(best.q);
      rest.splice(rest.indexOf(best.q), 1);
    }
    return {legs, junctions: pins.filter(p => degree.get(p) >= 2)};
  };

  // A forest, when a whole tree cannot be had: legs in order of length,
  // each joining two pieces of the net, kept only if it is clean (no
  // crossing, nothing over its own copper). What a person does with a net
  // that cannot be wired whole: wire the near pins, label the far one.
  let forestBudget = grid ? GRID_FOREST_BUDGET : FOREST_ROUTE_BUDGET;
  const detourForest = (r) => {
    const pins = r.pins;
    const up = pins.map((_, i) => i);
    const find = (i) => (up[i] === i ? i : (up[i] = find(up[i])));
    // each pin's FOREST_NEAR nearest partners only: a far pair is a long
    // detour a label serves better, and every pair is an obstacle route
    const d = (i, j) => Math.abs(pins[i].x - pins[j].x) + Math.abs(pins[i].y - pins[j].y);
    const seen = new Set(), pairs = [];
    for (let i = 0; i < pins.length; i++) {
      const near = pins.map((_, j) => j).filter(j => j !== i).sort((a, b) => d(i, a) - d(i, b) || a - b).slice(0, FOREST_NEAR);
      for (const j of near) {
        const k = Math.min(i, j) + ',' + Math.max(i, j);
        if (!seen.has(k)) { seen.add(k); pairs.push({i: Math.min(i, j), j: Math.max(i, j), dist: d(i, j)}); }
      }
    }
    pairs.sort((a, b) => a.dist - b.dist || a.i - b.i || a.j - b.j);
    const legs = [];
    const own = [];
    const degree = pins.map(() => 0);
    const touchesOwn = (segs, from, to) => segs.some(([a, b]) => own.some(([c, d]) => {
      const lo = (u, v, k) => Math.min(u[k], v[k]), hi = (u, v, k) => Math.max(u[k], v[k]);
      const overlap = lo(a, b, 'x') <= hi(c, d, 'x') && lo(c, d, 'x') <= hi(a, b, 'x') &&
        lo(a, b, 'y') <= hi(c, d, 'y') && lo(c, d, 'y') <= hi(a, b, 'y');
      if (!overlap) return false;
      const at = (pt) => [a, b].some(q => q.x === pt.x && q.y === pt.y) && [c, d].some(q => q.x === pt.x && q.y === pt.y);
      return !(at(from) || at(to));
    }));
    let joins = 0;
    for (const {i, j, dist} of pairs) {
      if (joins === pins.length - 1) break;
      if (find(i) === find(j)) continue;
      // Stage 11x-small-3 (`shortLegs`): a leg between two close pins costs
      // no budget (aurora65: glue1D moved beside glue1A's output found the
      // budget spent on the bus nets, and stayed an island)
      if (!(opts.shortLegs && dist <= SHORT_LEG_DIST)) {
        if (forestBudget <= 0) { routedFlags.forestStarved = true; if (opts.shortLegs) continue; break; }
        forestBudget--;
      }
      const segs = obstacleRoute(pins[i], pins[j], r.netId);
      if (!segs || segs.crossings > 0 || touchesOwn(segs, pins[i], pins[j])) continue;
      legs.push(segs);
      own.push(...segs);
      degree[i]++; degree[j]++;
      up[find(i)] = find(j);
      joins++;
    }
    if (!legs.length) return null;
    // one pin per piece carries the label: the first pin of each piece
    const heads = new Map();
    pins.forEach((p, i) => { if (!heads.has(find(i))) heads.set(find(i), p); });
    return {legs, junctions: pins.filter((_, i) => degree[i] >= 2), labelled: heads.size > 1 ? [...heads.values()] : []};
  };

  // Second pass: spread the nets of each gap across its usable band.
  const BAND = COL_W - 2 * PIN_HALF - 24; // free space between column pin tips
  // Slot ORDER inside a gap decides whether its trunks cross each other's
  // stubs. Net-id order is arbitrary; a fan of resistors into an MCU drew
  // 6 crossings in a gap that has an order with none. Try a few orders and
  // keep the one whose stubs cross the fewest trunks (first wins ties, so
  // a gap already crossing-free keeps its order).
  {
    const routedById = new Map(routed.map(r => [r.netId, r]));
    const span = (r) => [Math.min(...r.pins.map(p => p.y)), Math.max(...r.pins.map(p => p.y))];
    for (const [gap, mates] of gapUse) {
      if (mates.length < 2) continue;
      const gapCenter = gapCenterOf(gap);
      const band = BAND + (gapExtra.get(gap) ?? 0);
      const cost = (order) => {
        const step = Math.min(18, band / order.length);
        const xs = order.map((_, i) => gapCenter + (i - (order.length - 1) / 2) * step);
        let n = 0;
        order.forEach((a, i) => order.forEach((b, j) => {
          if (i === j) return;
          const [lo, hi] = span(routedById.get(b));
          for (const pin of routedById.get(a).pins) {
            // Stage 11k: a pin on the row where the other trunk ends counts
            // too -- its stub would meet that trunk's end (a bus shifted by
            // one row, disp-bargraph: P2.6 detoured across P2.7 twice)
            if (opts.noSpanEnds ? (pin.y <= lo || pin.y >= hi) : (pin.y < lo || pin.y > hi)) continue;
            if (xs[j] > Math.min(pin.x, xs[i]) && xs[j] < Math.max(pin.x, xs[i])) n++;
          }
        }));
        return n;
      };
      const key = (f) => [...mates].sort((a, b) => f(routedById.get(a)) - f(routedById.get(b)) || a.localeCompare(b));
      const lo = (r) => span(r)[0], hi = (r) => span(r)[1];
      const leftY = (r) => Math.min(...r.pins.filter(p => p.x < gapCenter).map(p => p.y), Infinity);
      const candidates = [mates, key(lo), key(r => -lo(r)), key(hi), key(r => -hi(r)),
        key(r => lo(r) + hi(r)), key(r => -(lo(r) + hi(r))), key(leftY), key(r => -leftY(r))];
      // Stage 11x candidate `channelOrder`: the order the stubs ask for. A
      // stub from a pin left of the gap crosses every trunk left of its own
      // that spans its row, so a net with a pin on the left at row y goes
      // left of every net spanning y, one with a pin on the right goes right
      // of them (net-id order where that leaves a choice, kept where it
      // cycles). Tried first, it wins ties against the sort keys, which miss
      // a nested bundle between two close columns (pc97: qd between qb and
      // qf became labels). A candidate, judged by the cost (laneVariants);
      // as the winner of the estimate alone it fixed pc97 only.
      const info = mates.map(id => routedById.get(id));
      const before = info.map(() => new Set()); // before[j]: indices that must precede j
      info.forEach((a, i) => info.forEach((b, j) => {
        if (i === j) return;
        const [blo, bhi] = span(b);
        for (const q of a.pins) {
          if (!(q.y > blo + 0.5 && q.y < bhi - 0.5)) continue;
          if (q.x < gapCenter) before[j].add(i); else before[i].add(j);
        }
      }));
      const done = new Set(), topo = [];
      while (topo.length < info.length) {
        let k = info.findIndex((_, j) => !done.has(j) && [...before[j]].every(i => done.has(i) || before[i].has(j)));
        if (k < 0) k = info.findIndex((_, j) => !done.has(j));
        done.add(k); topo.push(mates[k]);
      }
      if (topo.some((id, i) => id !== mates[i])) routedFlags.channelOrder = true;
      // (the sort keys only up to 24 nets: the cost is quadratic in pins)
      if (mates.length > 24) { if (opts.channelOrder) gapUse.set(gap, topo); continue; }
      if (opts.channelOrder) candidates.unshift(topo);
      let best = candidates[0], bestCost = cost(best);
      for (const c of candidates.slice(1)) {
        const k = cost(c);
        if (k < bestCost) { best = c; bestCost = k; }
      }
      if (best !== mates) gapUse.set(gap, best);
    }
  }
  // Ports FIRST: a glyph reserves its box, and only routes committed AFTER
  // the reservation can see it. Placed in net order alongside the routes,
  // 137 ports across 65 circuits had a foreign wire through their glyph.
  const feeds = [];
  for (const r of routed) {
    const port = supplyKindOf(r.netId);
    if (!port) continue;
    const text = routeName.get(r.netId);
    const branch = opts.feed?.id === r.netId ? opts.feed : opts.branches?.find(b => b.id === r.netId);
    if (branch) {
      // A distributed rail keeps its other glyphs in the usual routing
      // order. Removing them even temporarily opens false signal lanes.
      const {driver, tap} = branch;
      const pin = symbols.find(s => s.id === driver)?.pins.find(p => p.netId === r.netId);
      const load = tap && symbols.find(s => s.id === tap[0])?.pins.find(p => p.name === tap[1] && p.netId === r.netId);
      if (pin && (!tap || load)) {
        const pins = tap ? [pin, load] : r.pins;
        feeds.push({netId: r.netId, pins, tap, port});
        for (const p of r.pins) if (!pins.includes(p)) labelPin(r, text, p, port);
        continue;
      }
    }
    for (const pin of r.pins) labelPin(r, text, pin, port);
  }
  // A dense sheet labels its nets, but a two-pin net between neighbours is
  // still one short wire, and a wire needs no reading. Route those FIRST,
  // while the sheet is empty, and label only what is left.
  // Stage 11l: a shunt seated beside a pin of a 3+-pin net joined to its
  // nearest non-shunt pin by copper; returns the piece root of every pin,
  // or null when nothing was joined.
  const joinPendants = (r) => {
    const isPend = (pin) => symbols.some(sy => sy.pendant && sy.pins.some(q => q.netId === r.netId && q.x === pin.x && q.y === pin.y));
    const pend = r.pins.map((pin, i) => (isPend(pin) ? i : -1)).filter(i => i >= 0);
    if (!pend.length || pend.length === r.pins.length) return null;
    const up = r.pins.map((_, i) => i);
    const find = (i) => (up[i] === i ? i : (up[i] = find(up[i])));
    let joined = 0;
    for (const i of pend) {
      const a = r.pins[i];
      const near = r.pins.map((pin, j) => j).filter(j => !pend.includes(j))
        .sort((u, v) => (Math.abs(r.pins[u].x - a.x) + Math.abs(r.pins[u].y - a.y)) - (Math.abs(r.pins[v].x - a.x) + Math.abs(r.pins[v].y - a.y)) || u - v)[0];
      const b = r.pins[near];
      if (Math.abs(a.x - b.x) + Math.abs(a.y - b.y) > PAIR_REACH) continue;
      const segments = obstacleRoute(a, b, r.netId);
      if (!segments || segments.crossings > PAIR_MAX_CROSSINGS) continue;
      const leg = {netId: r.netId, segments};
      wires.push(leg);
      registerRoute(leg);
      up[find(i)] = find(near);
      joined++;
    }
    return joined ? r.pins.map((_, i) => find(i)) : null;
  };
  const copperPairs = new Set();
  const pendantPieces = new Map(); // stage 11l: netId -> piece root per pin
  // Stage 11o: the strip between a seated shunt and the pin it sits beside
  // belongs to their net. Under strict trunks another net's trunk could run
  // down it (z80-pd-bench: lr6's trunk between dip1 and pd0..pd3), and the
  // pull-downs, whose own trunk failed, could no longer be joined by a leg.
  const pendGaps = [];
  if (!opts.noPendGap) for (const r of routed) {
    if (supplyKindOf(r.netId) || r.pins.length <= 2) continue;
    const isPend = (pin) => symbols.some(sy => sy.pendant && sy.pins.some(q => q.netId === r.netId && q.x === pin.x && q.y === pin.y));
    // Reserve the straight run between adjacent chips sharing a
    // control input, just as for a shunt. A long bus trunk across
    // this gap can otherwise isolate both chips.
    if (grid && r.pins.length === 3) for (const a of r.pins) {
      if (a.side !== 'right') continue;
      const b = r.pins.find(q => q.side === 'left' && q.y === a.y && q.x - a.x === CELL_WIDTH - 2 * PIN_HALF);
      if (b) {
        const box = {netId: r.netId, left: a.x, right: b.x, top: a.y - 1, bottom: a.y + 1};
        pendGaps.push(box);
        reservedSlots.push(box);
      }
    }
    for (const a of r.pins.filter(isPend)) {
      const b = r.pins.filter(q => !isPend(q) && Math.abs(q.y - a.y) < 0.5 && Math.abs(q.x - a.x) <= PAIR_REACH)
        .sort((u, v) => Math.abs(u.x - a.x) - Math.abs(v.x - a.x))[0];
      if (!b) continue;
      const box = {netId: r.netId, left: Math.min(a.x, b.x), right: Math.max(a.x, b.x), top: a.y - 1, bottom: a.y + 1};
      pendGaps.push(box);
      reservedSlots.push(box);
    }
  }
  const crossesPendGap = (route, netId) => pendGaps.some(g => g.netId !== netId &&
    route.trunk.x > g.left && route.trunk.x < g.right &&
    Math.min(...route.stubs.flat().map(q => q.y)) < g.top && Math.max(...route.stubs.flat().map(q => q.y)) > g.bottom);
  if (labelledRouting) {
    // Copper drawn first must leave room for the labels drawn after it: each
    // pin of a net that will surely be labelled keeps its default slot
    // (leader and text) free of other nets' detours. Without the reserve a
    // detour took the slot beside com0 in 76-multimeter, and COM0 landed on
    // COM1.
    for (const r of routed) {
      if (supplyKindOf(r.netId) || r.pins.length === 2) continue;
      const w = TEXT_ADVANCE * LABEL_TEXT_SIZE * String(routeName.get(r.netId)).length;
      for (const pin of r.pins) {
        const reach = 13 + 3 + w;
        const box = pin.side === 'left' ? {left: pin.x - reach, right: pin.x, top: pin.y - 7, bottom: pin.y + 4}
          : pin.side === 'right' ? {left: pin.x, right: pin.x + reach, top: pin.y - 7, bottom: pin.y + 4}
          : pin.side === 'top' ? {left: pin.x - w / 2 - 2, right: pin.x + w / 2 + 2, top: pin.y - 20, bottom: pin.y}
          : {left: pin.x - w / 2 - 2, right: pin.x + w / 2 + 2, top: pin.y, bottom: pin.y + 24};
        reservedSlots.push({netId: r.netId, ...box});
      }
    }
    for (const r of routed) {
      if (supplyKindOf(r.netId) || r.pins.length !== 2) continue;
      const [a, b] = r.pins;
      if (Math.abs(a.x - b.x) + Math.abs(a.y - b.y) > PAIR_REACH) continue;
      const segments = obstacleRoute(a, b, r.netId);
      if (!segments || segments.crossings > PAIR_MAX_CROSSINGS) continue;
      const detour = {netId: r.netId, segments};
      wires.push(detour);
      registerRoute(detour);
      detouredRoutingNets.push(r.netId);
      copperPairs.add(r.netId);
    }
    // Stage 11l: a shunt seated beside a pin of a 3+-pin net (11d) is
    // joined to that pin by copper here too, and the net gets one label per
    // piece (7a's rule for partly wired nets). In label mode such a pull-down
    // was an island beside its own pin: z80-pd-bench pd1..pd3.
    if (!opts.noPendantLeg) for (const r of routed) {
      if (supplyKindOf(r.netId) || r.pins.length <= 2) continue;
      const pieces = joinPendants(r);
      if (pieces) pendantPieces.set(r.netId, pieces);
    }
  }
  const deferred = [];
  const starvedGaps = new Map(); // gap -> nets that found no free track in it
  // `shortFirst` (stage 6c), dense sheets: two-pin nets between neighbouring
  // columns first. A chip-to-chip bundle (breg q0..q3 -> xorb, pc110) then
  // lays its short straight wires before the long trunks fill the gap,
  // instead of becoming labels. Better for most machines, not all (pc118),
  // so it is judged per sheet.
  const order = [...routed.entries()];
  if (strictTrunks && opts.shortFirst) {
    const span = (r) => Math.max(...r.pins.map(p => p.x)) - Math.min(...r.pins.map(p => p.x));
    const shortPair = (r) => r.pins.length === 2 && span(r) <= COL_W * 1.5;
    order.sort((a, b) => (shortPair(b[1]) - shortPair(a[1])) || a[0] - b[0]);
  }
  // Stage 11x (`unwire`): nets drawn as labels outright. Set by
  // projectChosen for multi-pin nets whose copper was crossed on the chosen
  // drawing: pairs laid after a strict trunk may cross it once each (pc118:
  // four RAM outputs over mar.q0's address trunk), and a 3+-pin net in
  // labels costs nothing.
  const unwire = new Set(opts.unwire ?? []);
  const levelPair = (r) => {
    const [p1, p2] = [...r.pins].sort((a, b) => a.x - b.x);
    const facing = (p1.side === 'right' || p1.side === 'top' || p1.side === 'bottom') &&
      (p2.side === 'left' || p2.side === 'top' || p2.side === 'bottom') &&
      (p1.side === 'right' || p2.side === 'left');
    if (!(Math.abs(p1.y - p2.y) < 1e-9 && p2.x - p1.x > 1 && facing)) return false;
    const direct = {netId: r.netId, segments: [[{x: p1.x, y: p1.y}, {x: p2.x, y: p2.y}]]};
    if (routeCollisions(direct).length) return false;
    if (crossCount(direct.segments[0][0], direct.segments[0][1], r.netId) !== 0) { routedFlags.levelCrossed = true; return false; }
    wires.push(direct);
    registerRoute(direct);
    return true;
  };
  // Stage 11x (`levelFirst`, machines): straight wires between facing pins
  // on one row are laid before any trunk. Laid in net order, a strict trunk
  // took the gap first and each of them crossed it once (pc118: ram_l's
  // o0..o3 to inv3 over mar.q0's trunk); now the trunk has to find a track
  // that crosses none of them, or the net goes to labels.
  if (opts.levelFirst && strictTrunks && !opts.noLevelPair) {
    for (const [, r] of order) {
      if (supplyKindOf(r.netId) || copperPairs.has(r.netId) || unwire.has(r.netId) || r.pins.length !== 2) continue;
      if (levelPair(r)) copperPairs.add(r.netId);
    }
  }
  if (opts.earlyClearPairs || ((grid || opts.pairsFirst) && strictTrunks)) {
    const want = new Set([...(opts.earlyClearPairs ?? []), ...(strictTrunks ? opts.pairsFirst ?? [] : [])]);
    // Route the innermost U first, then facing pins from top to bottom
    // on the left. This order and the track order above work together.
    const pairs = order.map(([, r]) => r).filter(r => r.pins.length === 2 && !copperPairs.has(r.netId) &&
      (grid ? !isSupplyNet(r.netId) : want.has(r.netId)));
    if (grid) {
      const rank = ({pins: [a, b]}) => a.x === b.x ? Math.abs(a.y - b.y) - CELL_HEIGHT * GRID_MAX_SYMBOLS
        : a.x < b.x ? a.y : b.y;
      pairs.sort((a, b) => rank(a) - rank(b));
    }
    for (const r of pairs) {
      const segments = obstacleRoute(r.pins[0], r.pins[1], r.netId);
      if (!segments || segments.crossings > 0) continue;
      const w = {netId: r.netId, segments};
      wires.push(w);
      registerRoute(w);
      detouredRoutingNets.push(r.netId);
      copperPairs.add(r.netId);
    }
  }
  for (const [routeIndex, r] of order) {
    if (supplyKindOf(r.netId) || copperPairs.has(r.netId)) continue;
    if (unwire.has(r.netId) && r.pins.length > 2) { collisionRoutedNets.push({netId: r.netId, symbols: []}); continue; }
    if (labelledRouting) {
      const text = routeName.get(r.netId);
      const pieces = pendantPieces.get(r.netId);
      const done = new Set();
      for (const [i, pin] of r.pins.entries()) {
        if (pieces) { if (done.has(pieces[i])) continue; done.add(pieces[i]); }
        labelPin(r, text, pin);
      }
      continue;
    }
    // Two leads facing each other in one column (a chain dropped to ground,
    // 7c): one straight wire, not a trunk out in the gap and back.
    if (r.pins.length === 2) {
      const [p1, p2] = [...r.pins].sort((a, b) => a.y - b.y);
      if (Math.abs(p1.x - p2.x) < 1e-9 && p1.side === 'bottom' && p2.side === 'top') {
        const direct = {netId: r.netId, segments: [[{x: p1.x, y: p1.y}, {x: p2.x, y: p2.y}]]};
        if (!routeCollisions(direct).length && crossCount(direct.segments[0][0], direct.segments[0][1], r.netId) === 0) {
          wires.push(direct);
          registerRoute(direct);
          continue;
        }
      }
    }
    // Stage 11r: two pins level on one row, a side pin facing the other (a
    // 555's control pin and its standing capacitor's top lead): one
    // straight wire. A trunk out in the gap past both left a spur ending in
    // nothing (lab-level-crossing, seen on the contact sheet).
    if (r.pins.length === 2 && !opts.noLevelPair && levelPair(r)) continue;
    // A side pin meeting an upright part's end lead (a hub pin to a dropped
    // resistor, 8b): one L -- out of the side pin to the lead's column, then
    // down or up into it -- not a Z through a trunk in the gap.
    if (r.pins.length === 2 && !opts.noEll) {
      const v = r.pins.find(p => p.side === 'top' || p.side === 'bottom');
      const h = r.pins.find(p => p.side === 'left' || p.side === 'right');
      if (v && h && v !== h) {
        const outward = h.side === 'right' ? v.x > h.x + PIN_HALF : v.x < h.x - PIN_HALF;
        const into = v.side === 'top' ? h.y < v.y - 1 : h.y > v.y + 1;
        if (outward && into) {
          const corner = {x: v.x, y: h.y};
          const ell = {netId: r.netId, segments: [[{x: h.x, y: h.y}, {...corner}], [{...corner}, {x: v.x, y: v.y}]]}; // own points: the sheet shift moves each
          if (!routeCollisions(ell).length && ell.segments.every(([a, b]) => crossCount(a, b, r.netId) === 0)
            && !dotCrowded(corner.x, corner.y, r.netId)) {
            wires.push(ell);
            registerRoute(ell);
            continue;
          }
        }
      }
    }
    // Stage 10: two upright parts' end leads on the same side (a standing
    // battery's - and the bottom of the chain it feeds) close the loop with
    // one U under (or over) both, as the goldens draw it, not with labels.
    if (r.pins.length === 2 && !opts.noEll && !opts.noShunt) {
      const [p, q] = r.pins;
      if (p.side === q.side && (p.side === 'bottom' || p.side === 'top') && Math.abs(p.x - q.x) > 1) {
        const down = p.side === 'bottom';
        let routedU = false;
        for (const reach of [14, 28, 42]) {
          const y0 = down ? Math.max(p.y, q.y) + reach : Math.min(p.y, q.y) - reach;
          const u = {netId: r.netId, segments: [
            [{x: p.x, y: p.y}, {x: p.x, y: y0}],
            [{x: p.x, y: y0}, {x: q.x, y: y0}],
            [{x: q.x, y: y0}, {x: q.x, y: q.y}]]}; // own points: the sheet shift moves each
          if (!routeCollisions(u).length && u.segments.every(([a, b]) => crossCount(a, b, r.netId) === 0)
            && !dotCrowded(p.x, y0, r.netId) && !dotCrowded(q.x, y0, r.netId)) {
            wires.push(u);
            registerRoute(u);
            routedU = true;
            break;
          }
        }
        if (routedU) continue;
      }
    }
    const mates = gapUse.get(r.gap);
    const slot = mates.indexOf(r.netId);
    const gapCenter = gapCenterOf(r.gap);
    const band = BAND + (gapExtra.get(r.gap) ?? 0);
    const spread = mates.length > 1 ? (slot - (mates.length - 1) / 2) * Math.min(18, band / mates.length) : 0;
    const minY = Math.min(...r.pins.map(p => p.y));
    const maxY = Math.max(...r.pins.map(p => p.y));
    r.pins.sort((a, b) => a.y - b.y || a.x - b.x);
    const build = (trunkX) => ({
      netId: r.netId,
      trunk: { x: trunkX, y1: minY, y2: maxY },
      stubs: r.pins.map(pin => [{ x: pin.x, y: pin.y }, { x: trunkX, y: pin.y }]),
    });
    const problems = (route) => {
      const collisions = routeCollisions(route);
      if (pendGaps.length && !collisions.length && crossesPendGap(route, r.netId)) collisions.push('__pendgap__');
      // Stage 11o: a stub that stops just short of another net's pin on its
      // own row reads as running into that pin, and leaves the pin no room
      // for its label (pc108: b17's stub ended 6 px before mar.d1)
      if (!opts.noPinRow && !collisions.length && route.stubs.some(([a, b]) => pinsNear(pinsByY, b.y).some(pin =>
        pin.netId !== r.netId && Math.abs(pin.y - b.y) < 0.5 && Math.abs(pin.x - b.x) <= PIN_ROW_CLEARANCE &&
        (pin.x - b.x) * (b.x - a.x) > 0))) collisions.push('__pinrow__');
      if ((strictTrunks || opts.earlyClearPairs) && !collisions.length) {
        const segs = [[{x: route.trunk.x, y: minY}, {x: route.trunk.x, y: maxY}], ...route.stubs];
        if (segs.some(([a, b]) => crossCount(a, b, r.netId) > 0)) collisions.push('__crossing__');
      }
      return collisions;
    };
    // Track search: the planned slot first, then every other track across
    // the gap's full width, nearest first. In dense chip sheets each box
    // puts VCC/GND port glyphs into the gap beside its pins; a long trunk
    // on its one fixed slot ran through one of them and the whole net
    // became labels (pc109..pc118: label text was the obstacle for most).
    const planned = gapCenter + spread;
    const half = gapWidth(r.gap) / 2 - PIN_HALF - TRACK_EDGE;
    const tracks = [planned];
    for (let x = gapCenter - half; x <= gapCenter + half + 1e-9; x += TRACK_PITCH) {
      if (Math.abs(x - planned) > 1e-6) tracks.push(x);
    }
    tracks.sort((a, b) => Math.abs(a - planned) - Math.abs(b - planned) || a - b);
    let route = null, collisions = null;
    for (const x of tracks) {
      // a stub must reach its trunk without passing back over its own pin
      // (the planned slot keeps the old rule, so nothing routed before moves)
      if (x !== planned && r.pins.some(pin => (pin.side === 'right' && x <= pin.x) || (pin.side === 'left' && x >= pin.x))) continue;
      const cand = build(x);
      const pr = problems(cand);
      // Off the planned slot a trunk can come to rest 1-2 px from another
      // net's copper where its stubs turn: a junction dot (2.4 px disc) then
      // covers it, and even a bare corner reads as joined (pc106: two corners
      // 1.35 px apart on one row). Keep every turn DOT_CLEAR from foreign copper.
      if (!pr.length && x !== planned && r.pins.some(pin => dotCrowded(x, pin.y, r.netId))) pr.push('__dot__');
      if (!pr.length) { route = cand; collisions = null; break; }
      if (!collisions) collisions = pr;
    }
    if (!route) {
      deferred.push({r, collisions: collisions ?? problems(build(planned))});
      starvedGaps.set(r.gap, (starvedGaps.get(r.gap) ?? 0) + 1);
      continue;
    }
    const trunkX = route.trunk.x;
    const points = route.stubs;
    wires.push(route);
    registerRoute(route);
    if (r.pins.length > 2) {
      for (const pin of r.pins) junctions.push({ x: trunkX, y: pin.y, netId: r.netId });
    }
  }
  const forestLabels = [], forestNets = [];
  // Collided nets go LAST: every clean trunk is then on the sheet, so a
  // detour sees it and pays for crossing it, instead of a later trunk
  // crossing the detour unseen.
  // Stage 11q: compact nets first: a long pair detour laid early took the
  // only path a 3-pin tree had (lab-push-pull: the emitter net under both
  // transistors became labels; the detour across the sheet crossed anyway)
  // A post-variant (`deferSort`): as a default it cost board-prechin one.
  {
    const extent = (r) => (Math.max(...r.pins.map(p => p.x)) - Math.min(...r.pins.map(p => p.x))) +
      (Math.max(...r.pins.map(p => p.y)) - Math.min(...r.pins.map(p => p.y)));
    const sorted = [...deferred].sort((u, v) => extent(u.r) - extent(v.r));
    if (sorted.some((d, i) => d !== deferred[i])) {
      routedFlags.deferSortable = true;
      if (opts.deferSort) deferred.splice(0, deferred.length, ...sorted);
    }
  }
  for (const {r, collisions} of deferred) {
    // A long shared line through the indicator bank can cut off every
    // short pull resistor in a row. Let the forest join local pins first.
    const local = !grid || r.pins.every(p => Math.abs(p.y - r.pins[0].y) < 2 * CELL_HEIGHT);
    const tree = local && r.pins.length > 2 && r.pins.length <= TREE_MAX_PINS ? detourTree(r) : null;
    if (tree) {
      for (const leg of tree.legs) {
        const detour = {netId: r.netId, segments: leg};
        wires.push(detour);
        registerRoute(detour);
      }
      for (const j of tree.junctions) junctions.push({x: j.x, y: j.y, netId: r.netId});
      detouredRoutingNets.push(r.netId);
      continue;
    }
    if (r.pins.length === 2) {
      const segments = obstacleRoute(r.pins[0], r.pins[1], r.netId);
      if (segments && !(strictTrunks && segments.crossings > STRICT_PAIR_CROSSINGS)) {
        const detour = {netId: r.netId, segments};
        wires.push(detour);
        registerRoute(detour);
        detouredRoutingNets.push(r.netId);
        continue;
      }
    }
    collisionRoutedNets.push({netId: r.netId, symbols: collisions});
  }
  // Forests go after every whole tree and pair detour: a partial net takes
  // only space no whole net wanted (laid earlier, its legs pushed later
  // detours into crossings -- lab-astable-tone 2 -> 11).
  // Stage 11l: nets with a shunt seated beside one of their pins go first:
  // their leg is the shortest there is, and later in net order the budget
  // was spent (z80-pd-bench: pd1..pd3 islands, budget 0 when they came).
  const hasPendant = (netId) => symbols.some(sy => sy.pendant && sy.pins.some(q => q.netId === netId));
  const forestOrder = opts.noPendantLeg ? [...collisionRoutedNets]
    : [...collisionRoutedNets].sort((a, b) => hasPendant(b.netId) - hasPendant(a.netId));
  if (grid) {
    const sizes = new Map(routed.map(r => [r.netId, r.pins.length]));
    forestOrder.sort((a, b) => sizes.get(a.netId) - sizes.get(b.netId));
  }
  for (const c of forestOrder) {
    if (unwire.has(c.netId)) continue;
    const r = routed.find(x => x.netId === c.netId);
    const forest = !opts.noForest && r.pins.length > 2 && r.pins.length <= FOREST_MAX_PINS ? detourForest(r) : null;
    if (!forest) continue;
    for (const leg of forest.legs) {
      const detour = {netId: r.netId, segments: leg};
      wires.push(detour);
      registerRoute(detour);
    }
    for (const j of forest.junctions) junctions.push({x: j.x, y: j.y, netId: r.netId});
    detouredRoutingNets.push(r.netId);
    forestNets.push(r.netId);
    if (forest.labelled.length) forestLabels.push({r, pins: forest.labelled});
    collisionRoutedNets.splice(collisionRoutedNets.indexOf(c), 1);
  }
  for (const {r, pins} of forestLabels) {
    const text = routeName.get(r.netId);
    for (const pin of pins) labelPin(r, text, pin, null, true);
  }
  // Stage 11o: a net whose trunk failed falls back to labels; its pull-downs
  // seated beside one of its pins are still joined by copper first, one
  // label per piece, as label mode does (z80-pd-bench: dip1 and pd0..pd3,
  // all islands under strict trunks).
  for (const {netId} of collisionRoutedNets) {
    const r = routed.find(x => x.netId === netId);
    const text = routeName.get(r.netId);
    const pieces = !opts.noPendantLeg && !opts.noLateLegs && r.pins.length > 2 ? joinPendants(r) : null;
    const done = new Set();
    for (const [i, pin] of r.pins.entries()) {
      if (pieces) { if (done.has(pieces[i])) continue; done.add(pieces[i]); }
      labelPin(r, text, pin);
    }
  }

  // Usually route the supply last so existing signals keep priority.
  for (const feed of feeds) {
    const {netId, pins, tap, port} = feed;
    const tree = detourTree(feed);
    if (tree && tree.legs.every(leg => !leg.crossings)) {
      for (const segments of tree.legs) {
        const wire = {netId, segments};
        wires.push(wire);
        registerRoute(wire);
      }
      for (const {x, y} of tree.junctions) junctions.push({x, y, netId});
      if (tap) {
        labelPin(feed, routeName.get(netId), {...pins[0], side: port === 'gnd' ? 'bottom' : 'top'}, port, true);
        junctions.push({x: pins[0].x, y: pins[0].y, netId});
      }
    } else {
      for (const p of pins) labelPin(feed, routeName.get(netId), p, port);
    }
  }

  // Part names, placed LAST: once every conductor, leader, glyph and net
  // label exists, move a name that lands on any of them to the first clear
  // spot -- above (the default, so clear drawings stay byte-identical), then
  // nudged sideways, then below, then beside the body. Routes do not dodge
  // names (that cost wires); names dodge routes. Measured before: 1,969
  // names or labels on copper across 1,260 circuits.
  {
    const ink = [];
    const addSeg = (a, b) => ink.push({x1: Math.min(a.x, b.x) - 0.6, x2: Math.max(a.x, b.x) + 0.6,
      y1: Math.min(a.y, b.y) - 0.6, y2: Math.max(a.y, b.y) + 0.6});
    for (const w of wires) {
      const segs = w.segments || [[{x: w.trunk.x, y: w.trunk.y1}, {x: w.trunk.x, y: w.trunk.y2}], ...(w.stubs || [])];
      for (const seg of segs) for (let i = 0; i + 1 < seg.length; i++) addSeg(seg[i], seg[i + 1]);
    }
    for (const l of netLabels) {
      addSeg({x: l.x1, y: l.y1}, {x: l.x2, y: l.y2});
      for (const [x1, y1, x2, y2] of portGlyph(l)) addSeg({x: x1, y: y1}, {x: x2, y: y2});
    }
    const others = labelBoxes.filter(b => !b.symText)
      .map(b => ({x1: b.left, x2: b.right, y1: b.top, y2: b.bottom}));
    const hit = (bx, list) => list.some(o => bx.x1 < o.x2 && o.x1 < bx.x2 && bx.y1 < o.y2 && o.y1 < bx.y2);
    const placed = [];
    for (const sym of symbols) {
      const art = sym.generic ? null : placedShape(sym);
      const halfH = art ? 14 : Math.max(20, ((Math.max(1, sym.pinsPerSide || 1) - 1) * PIN_PITCH) / 2 + 16);
      const defaultY = art ? -24 : Math.min(-24, -halfH - 6);
      const w = TEXT_ADVANCE * 9 * String(sym.label || '').length;
      const below = (art?.value ? 30 : halfH + 13);
      const candidates = sym.rot ? [
        [UPRIGHT_TEXT_DX + w / 2, -3], [-(UPRIGHT_TEXT_DX + w / 2), -3],
        [UPRIGHT_TEXT_DX + w / 2, -18], [-(UPRIGHT_TEXT_DX + w / 2), -18],
        [0, -PIN_HALF - 20], [0, PIN_HALF + 20],
        // Stage 10: more parts stand, so more names meet a wire on both
        // sides at the default heights: try further up and down the body.
        ...[12, -33, 27].flatMap(dy => [[UPRIGHT_TEXT_DX + w / 2, dy], [-(UPRIGHT_TEXT_DX + w / 2), dy]]),
        [0, -PIN_HALF - 32], [0, PIN_HALF + 32],
        // Still nothing clear (a long name between two trunks): step out
        // past the neighbouring wire, then further above and below, before
        // falling back to the first spot on copper.
        ...[14, 28, 42].flatMap(k => [-3, 12, -18].flatMap(dy =>
          [[UPRIGHT_TEXT_DX + k + w / 2, dy], [-(UPRIGHT_TEXT_DX + k + w / 2), dy]])),
        [0, -PIN_HALF - 44], [0, PIN_HALF + 44], [0, -PIN_HALF - 56], [0, PIN_HALF + 56],
      ] : [
        [0, defaultY], [-(w / 2 + 8), defaultY], [w / 2 + 8, defaultY],
        [0, defaultY - 9], [0, below], [0, below + 9],
        [PIN_HALF + 6 + w / 2, -halfH - 2], [-(PIN_HALF + 6 + w / 2), -halfH - 2],
        // Stage 11j: a pendant seated under another net's pin row met that
        // row's stub at every spot above (pc110: rbus3). One more ring:
        // higher, lower, further aside.
        ...(opts.noNameRing ? [] : [[0, defaultY - 18], [0, below + 18],
          [-(w + 16), defaultY], [w + 16, defaultY], [-(w + 16), defaultY - 9], [w + 16, defaultY - 9]]),
      ];
      const boxAt = ([dx, dy]) => ({x1: sym.x + dx - w / 2, x2: sym.x + dx + w / 2,
        y1: sym.y + dy - 7, y2: sym.y + dy + 2});
      const bodies = symbols.filter(o => o !== sym).map(o => {
        const b = bodyBounds(o); return {x1: b.left, x2: b.right, y1: b.top, y2: b.bottom};
      });
      const clear = (c) => { const bx = boxAt(c); return !hit(bx, ink) && !hit(bx, others) && !hit(bx, placed) && !hit(bx, bodies); };
      if (sym.bankText && !sym.rot && art?.value) {
        // stage 11n: the one-line block above, else the usual spots with the
        // value back at its default place below
        const b = bankTextAt(sym);
        // bodies as the scorer models them (flat art +-18 x +-14): the
        // placement bounds (+-22) of the shunt one row up reach into the line
        // between them that the bank exists to use
        const tight = symbols.filter(o => o !== sym).map(o => {
          if (o.generic || o.rot || !placedShape(o)) { const q = bodyBounds(o); return {x1: q.left, x2: q.right, y1: q.top, y2: q.bottom}; }
          return {x1: o.x - 18, x2: o.x + 18, y1: o.y - 14, y2: o.y + 14};
        });
        if (b.boxes.every(bx => !hit(bx, ink) && !hit(bx, others) && !hit(bx, placed) && !hit(bx, tight))) {
          sym.labelAt = b.labelAt; sym.valueAt = b.valueAt;
          placed.push(...b.boxes);
          continue;
        }
        delete sym.labelAt; delete sym.valueAt;
        // elsewhere the value still follows the name on its line: at its
        // default place below it lands on the next line's name
        const vw = 0.6 * 8 * 6;
        const vbox = ([dx, dy]) => ({x1: sym.x + dx + w / 2 + 4, x2: sym.x + dx + w / 2 + 4 + vw, y1: sym.y + dy - 6, y2: sym.y + dy + 2});
        const spot = candidates.find(c => clear(c) && !hit(vbox(c), ink) && !hit(vbox(c), others) && !hit(vbox(c), placed) && !hit(vbox(c), bodies));
        if (spot) {
          sym.labelAt = {dx: spot[0], dy: spot[1]};
          sym.valueAt = {dx: spot[0] + w / 2 + 4, dy: spot[1], anchor: 'start'};
          placed.push(boxAt(spot), vbox(spot));
          continue;
        }
      }
      if (sym.rot && art?.value) {
        // Stage 10: an upright part's name AND value move as one block --
        // right of the leads, else left, else higher on either side. The
        // value stayed pinned right while the name moved, and with many
        // more parts standing, it sat on the trunk beside them (the corpus's
        // text on copper went 1 -> 25).
        const vw = TEXT_ADVANCE * 8 * 6;
        const blocks = [[1, -3, 9], [-1, -3, 9], [1, -18, -6], [-1, -18, -6]];
        const valueBox = (side, vdy) => side > 0
          ? {x1: sym.x + UPRIGHT_TEXT_DX, x2: sym.x + UPRIGHT_TEXT_DX + vw, y1: sym.y + vdy - 6, y2: sym.y + vdy + 2}
          : {x1: sym.x - UPRIGHT_TEXT_DX - vw, x2: sym.x - UPRIGHT_TEXT_DX, y1: sym.y + vdy - 6, y2: sym.y + vdy + 2};
        const fits = ([side, dy, vdy]) => {
          const vb = valueBox(side, vdy);
          return clear([side * (UPRIGHT_TEXT_DX + w / 2), dy]) && !hit(vb, ink) && !hit(vb, others)
            && !hit(vb, placed) && !hit(vb, bodies);
        };
        const block = blocks.find(fits);
        if (block) {
          const [side, dy, vdy] = block;
          sym.labelAt = {dx: side * (UPRIGHT_TEXT_DX + w / 2), dy};
          sym.valueAt = {dx: side * UPRIGHT_TEXT_DX, dy: vdy, anchor: side > 0 ? 'start' : 'end'};
          placed.push(boxAt([side * (UPRIGHT_TEXT_DX + w / 2), dy]), valueBox(side, vdy));
          continue;
        }
        // No side holds both (a long name beside a wire): the name alone
        // takes the first clear spot, above or below included, as before.
      }
      const found = candidates.find(clear);
      const pick = found ?? candidates[0];
      // No clear spot: the name lands on copper. layoutCost counts it, so a
      // candidate layout with room for every name wins (stage 10).
      if (!found) Object.defineProperty(sym, '_nameStuck', {value: true, configurable: true});
      if (pick !== candidates[0] || sym.rot) sym.labelAt = {dx: pick[0], dy: pick[1]};
      placed.push(boxAt(pick));
    }
  }

  // Canvas bounds from the GEOMETRY, not the grid: multi-pin symbols and
  // fanned-out trunks extend past the nominal rows/columns, and anything
  // outside the viewBox was silently clipped — the wire running off the top
  // edge in the owner's screenshot.
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const touch = (x, y) => {
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
  };
  for (const sym of symbols) {
    touch(sym.x - PIN_HALF - 20, sym.y - Math.max(28, ((sym.pinsPerSide || 1) - 1) * 9 + 24));
    touch(sym.x + PIN_HALF + 20, sym.y + Math.max(28, ((sym.pinsPerSide || 1) - 1) * 9 + 24));
    for (const pin of sym.pins) touch(pin.x, pin.y);
    if (sym.labelAt) {
      const w = TEXT_ADVANCE * 9 * String(sym.label || '').length;
      touch(sym.x + sym.labelAt.dx - w / 2, sym.y + sym.labelAt.dy - 9);
      touch(sym.x + sym.labelAt.dx + w / 2, sym.y + sym.labelAt.dy + 3);
    }
  }
  for (const w of wires) {
    if (w.segments) for (const seg of w.segments) for (const pt of seg) touch(pt.x, pt.y);
    else { touch(w.trunk.x, w.trunk.y1); touch(w.trunk.x, w.trunk.y2); }
  }
  for (const l of netLabels) { touch(l.x1, l.y1); touch(l.x, l.y); }
  if (!symbols.length) { minX = 0; minY = 0; maxX = 100; maxY = 60; }
  const shiftX = MARGIN_X - minX;
  const shiftY = MARGIN_Y - minY;
  const width = (maxX - minX) + MARGIN_X * 2;
  // Reflect the complete routing with its parts. Rerouting on the
  // opposite side would lose the clear channel we just found. Mirror
  // the anchors and artwork, leaving all lettering readable.
  const pageX = x => opts.addressFlow ? width - (x + shiftX) : x + shiftX;
  const toPage = p => { p.x = pageX(p.x); p.y += shiftY; };
  for (const sym of symbols) {
    toPage(sym);
    for (const pin of sym.pins) toPage(pin);
    if (!opts.addressFlow) continue;
    // Generic boxes also have a local pin frame. Keep the transform
    // reversible for split power units even when there is no gate art.
    sym.flipped = !sym.flipped;
    if (sym.labelAt) sym.labelAt.dx *= -1;
    for (const p of sym.pins) {
      if (p.side === 'left') p.side = 'right';
      else if (p.side === 'right') p.side = 'left';
    }
  }
  for (const w of wires) {
    if (w.trunk) {
      w.trunk.x = pageX(w.trunk.x);
      w.trunk.y1 += shiftY;
      w.trunk.y2 += shiftY;
    }
    for (const seg of w.segments ?? w.stubs) for (const pt of seg) toPage(pt);
  }
  for (const j of junctions) toPage(j);
  for (const l of netLabels) {
    toPage(l);
    l.x1 = pageX(l.x1); l.x2 = pageX(l.x2);
    l.y1 += shiftY; l.y2 += shiftY;
    if (opts.addressFlow && l.anchor !== 'middle') l.anchor = l.anchor === 'start' ? 'end' : 'start';
  }
  const height = (maxY - minY) + MARGIN_Y * 2;

  const out = { starvedGaps, symbols, wires, junctions, netLabels, labelledRouting, collisionRoutedNets,
    detouredRoutingNets, forestNets, width, height,
    opticalLinks: opticalLinks.filter(l => symbols.some(s => s.id === l.from) && symbols.some(s => s.id === l.to)) };
  if (routeKey && routes.table.size < ROUTE_LIMIT && routeKey.length <= routes.remaining) {
    routes.table.set(routeKey, {drawing: {...out}, flags: routedFlags});
    routes.remaining -= routeKey.length;
  }
  Object.defineProperty(out, '_flags', {value: Object.assign(flags, routedFlags), enumerable: false});
  return out;
}

// Stage 12e, stage chains (`stageChain`, a candidate): discrete amplifier
// stages in series (lab-motorboat: Q1 -C2- Q2 -C3- Q3 -LS1) are drawn left
// to right in chain order, as people draw them. A stage is a transistor;
// stage A feeds stage B where A's collector / emitter / drain / source net
// reaches B's base / gate directly or through at most two two-lead parts in
// series. The chain is the longest path through that graph (a cycle, an
// astable's cross-coupling, is cut where it closes). Columns: the supply
// section (parts no stage reaches without passing a source or switch)
// first, then per stage its own column (bias and load parts that touch only
// it) and a column between stages for the coupling parts touching both.
// Other parts take the column of the nearest placed part on a signal net.
// Returns null without a chain of STAGE_CHAIN_MIN stages.
const STAGE_KINDS = new Set(['npn', 'pnp', 'nmos', 'pmos', 'tip120']);
const STAGE_IN = /^(b|base|g|gate)$/i;
const STAGE_OUT = /^(c|collector|e|emitter|d|drain|s|source)$/i;
const STAGE_CHAIN_MIN = 2;
const STAGE_LINK_PARTS = 2;
function stageColumns(placeable, partNets, netPins, isSupplyLike, nTerms) {
  const byId = new Map(placeable.map(p => [p.id, p]));
  const stages = placeable.filter(p => STAGE_KINDS.has(p.kind));
  if (stages.length < STAGE_CHAIN_MIN) return null;
  const pinsOf = (id, re) => [...(partNets.get(id) ?? [])].filter(n => !isSupplyLike(n) &&
    (netPins.get(n) ?? []).some(t => t.part === id && re.test(String(t.terminal))));
  const twoLead = (id) => { const p = byId.get(id); return p && !STAGE_KINDS.has(p.kind) && !FLOW_SOURCES.has(p.kind) && nTerms(p) === 2; };
  // nets reachable from a net through up to STAGE_LINK_PARTS series parts
  const reach = (start) => {
    const seen = new Map([[start, 0]]);
    const q = [start];
    while (q.length) {
      const n = q.shift();
      if (seen.get(n) >= STAGE_LINK_PARTS) continue;
      for (const t of netPins.get(n) ?? []) {
        if (!twoLead(t.part)) continue;
        for (const m of partNets.get(t.part) ?? []) if (m !== n && !isSupplyLike(m) && !seen.has(m)) { seen.set(m, seen.get(n) + 1); q.push(m); }
      }
    }
    return seen;
  };
  const next = new Map(stages.map(s => [s.id, new Set()]));
  // (an emitter straight into the next base is a Darlington pair, one
  // compound stage people draw as a pair: lab-touch-darlington)
  const emitter = /^(e|emitter|s|source)$/i;
  for (const a of stages) {
    const outs = pinsOf(a.id, STAGE_OUT);
    const near = new Map();
    for (const n of outs) for (const [m, k] of reach(n)) if (!(k === 0 && emitter.test(String((netPins.get(n) ?? []).find(t => t.part === a.id)?.terminal)))) near.set(m, k);
    for (const b of stages) if (b !== a && pinsOf(b.id, STAGE_IN).some(n => near.has(n))) next.get(a.id).add(b.id);
  }
  // distance back from the sinks (earphone, speaker, LED): of two chains
  // of one length the one that ends nearer a sink runs forward (a feedback
  // path closes the chain into a ring; lab-noise-drum read Q3 Q1 Q2)
  const back = new Map();
  const bq = placeable.filter(p => OUTPUT_KINDS.has(p.kind) || p.kind === 'earphone' || p.kind === 'speaker').map(p => p.id);
  for (const id of bq) back.set(id, 0);
  while (bq.length) {
    const id = bq.shift();
    for (const n of partNets.get(id) ?? []) if (!isSupplyLike(n)) for (const t of netPins.get(n) ?? []) {
      if (back.has(t.part) || !byId.has(t.part) || FLOW_SOURCES.has(byId.get(t.part).kind)) continue;
      back.set(t.part, back.get(id) + 1); bq.push(t.part);
    }
  }
  const lean = (path) => (back.get(path[0]) ?? 99) - (back.get(path.at(-1)) ?? 99);
  // longest simple path (stages are few: a search is cheap)
  let best = [];
  const walk = (path) => {
    if (path.length > best.length || (path.length === best.length && (lean(path) > lean(best) || (lean(path) === lean(best) && path.join() < best.join())))) best = [...path];
    if (path.length > 8) return;
    for (const n of [...next.get(path.at(-1))].sort()) if (!path.includes(n)) { path.push(n); walk(path); path.pop(); }
  };
  for (const s of stages) walk([s.id]);
  if (best.length < STAGE_CHAIN_MIN) return null;
  const col = new Map(best.map((id, i) => [id, 2 * i + 2]));
  // parts touching the stages' own nets
  const stageOfNet = new Map();
  for (const id of best) for (const n of partNets.get(id) ?? []) if (!isSupplyLike(n)) {
    if (!stageOfNet.has(n)) stageOfNet.set(n, new Set());
    stageOfNet.get(n).add(col.get(id));
  }
  for (const p of placeable) {
    if (col.has(p.id) || FLOW_SOURCES.has(p.kind)) continue;
    const cs = new Set([...(partNets.get(p.id) ?? [])].flatMap(n => [...(stageOfNet.get(n) ?? [])]));
    if (!cs.size) continue;
    const lo = Math.min(...cs), hi = Math.max(...cs);
    col.set(p.id, hi > lo ? lo + 1 : lo);
  }
  // the rest by signal nets, not through a source or switch
  const q = [...col.keys()];
  while (q.length) {
    const id = q.shift();
    for (const n of partNets.get(id) ?? []) {
      if (isSupplyLike(n)) continue;
      for (const t of netPins.get(n) ?? []) {
        const p = byId.get(t.part);
        if (!p || col.has(p.id) || FLOW_SOURCES.has(p.kind) || STAGE_KINDS.has(p.kind)) continue;
        col.set(p.id, col.get(id)); q.push(p.id);
      }
    }
  }
  // the supply section (sources, switches, what hangs off them) first
  for (const p of placeable) if (!col.has(p.id)) col.set(p.id, 0);
  const used = [...new Set(col.values())].sort((a, b) => a - b);
  const layers = new Map([...col].map(([id, c]) => [id, used.indexOf(c)]));
  layers.driver = new Map();
  layers.chain = best;
  return layers;
}

// Stage 12d, pipeline columns (`pipeline`, a candidate): a sheet that reads
// as a chain of stages (switches | XOR units | adders | compare | LEDs on
// pc114-alu-flags) is drawn in columns by signal depth from its inputs, the
// way people draw it, instead of hub and spokes round its biggest chip.
// Layer of a part = the longest path to it from a flow source over signal
// nets, the edges oriented by breadth-first distance (so a net between
// parts at one distance, a carry, binds no order); a sink (LED, display)
// stands one column past every part it shares a net with; a shunt (a
// two-lead part with one lead on a supply) takes a half column right of the
// part that drives its net, so a bank's pull-downs stand beside it. Returns
// null where the sheet is no pipeline: chips (3+ wired pins) in fewer than
// PIPELINE_MIN_CHIP_LAYERS columns, or nothing reached from a source.
const PIPELINE_MIN_CHIP_LAYERS = 3;
// and of those, chips with four wired pins or more (or units of one) in two
// columns at least: transistor stages alone are no pipeline (the KiCad
// panel's VCF feedback VCA: three NPNs and an op-amp, drawn as a ladder,
// h 53 -> 31 % as columns)
const PIPELINE_CHIP_PINS = 4;
function pipelineLayers(placeable, partNets, netPins, isSupplyLike, nTerms) {
  const byId = new Map(placeable.map(p => [p.id, p]));
  const signalNets = (id) => [...(partNets.get(id) ?? [])].filter(n => !isSupplyLike(n));
  const isShunt = (p) => !FLOW_SOURCES.has(p.kind) && nTerms(p) === 2 && [...(partNets.get(p.id) ?? [])].filter(isSupplyLike).length === 1
    && signalNets(p.id).length === 1;
  const shunt = new Set(placeable.filter(isShunt).map(p => p.id));
  const nbs = (id) => {
    const out = new Set();
    for (const n of signalNets(id)) for (const t of netPins.get(n) ?? []) if (t.part !== id && byId.has(t.part) && !shunt.has(t.part)) out.add(t.part);
    return out;
  };
  const srcs = placeable.filter(p => FLOW_SOURCES.has(p.kind) && !p.powerUnit);
  if (!srcs.length) return null;
  const d = new Map(srcs.map(p => [p.id, 0]));
  const queue = srcs.map(p => p.id);
  while (queue.length) {
    const id = queue.shift();
    for (const n of nbs(id)) if (!d.has(n)) { d.set(n, d.get(id) + 1); queue.push(n); }
  }
  // distance back from the sinks: of two parts at one distance from the
  // inputs the one nearer the outputs is the later stage (pc114: the XOR
  // units and the adders both touch the switches; the adders drive the LEDs)
  const sinkIds = [...d.keys()].filter(id => OUTPUT_KINDS.has(byId.get(id).kind) && d.get(id) > 0);
  const back = new Map(sinkIds.map(id => [id, 0]));
  const bq = [...sinkIds];
  while (bq.length) {
    const id = bq.shift();
    for (const n of nbs(id)) if (d.has(n) && !back.has(n)) { back.set(n, back.get(id) + 1); bq.push(n); }
  }
  const key = (id) => d.get(id) - (back.get(id) ?? 0);
  // A net is driven from its earliest members: the rest follow them, not
  // each other (an adder's sum feeds the compare chip and an LED: both
  // stand one column on, side by side, and the net runs in one gap).
  const preds = new Map();
  const seenNet = new Set();
  for (const id of d.keys()) for (const n of signalNets(id)) {
    if (seenNet.has(n)) continue;
    seenNet.add(n);
    const ms = [...new Set((netPins.get(n) ?? []).map(t => t.part))].filter(q => d.has(q));
    if (ms.length < 2) continue;
    const k0 = Math.min(...ms.map(key));
    const first = ms.filter(q => key(q) === k0);
    for (const q of ms) if (key(q) > k0) {
      if (!preds.has(q)) preds.set(q, new Set());
      for (const f of first) preds.get(q).add(f);
    }
  }
  const L = new Map();
  for (const id of [...d.keys()].sort((a, b) => key(a) - key(b))) {
    let l = 0;
    for (const n of preds.get(id) ?? []) l = Math.max(l, L.get(n) + 1);
    L.set(id, l);
  }
  const layersOf = (min) => new Set(placeable.filter(p => L.has(p.id) && (nTerms(p) >= min || p.unitOf) && !FLOW_SOURCES.has(p.kind)).map(p => L.get(p.id)));
  if (layersOf(3).size < PIPELINE_MIN_CHIP_LAYERS || layersOf(PIPELINE_CHIP_PINS).size < 2) return null;
  const half = new Map();
  for (const [id, l] of L) half.set(id, 2 * l);
  // a split chip's supply box beside its first unit
  for (const p of placeable) {
    if (half.has(p.id) || !p.powerUnit) continue;
    const sib = placeable.filter(q => q.unitOf === p.unitOf && half.has(q.id)).map(q => half.get(q.id));
    if (sib.length) half.set(p.id, Math.min(...sib));
  }
  const driver = new Map(); // shunt -> the part it hangs from
  for (const id of shunt) {
    const drv = signalNets(id).flatMap(n => (netPins.get(n) ?? []).map(t => t.part)).filter(q => q !== id && half.has(q) && !shunt.has(q));
    if (!drv.length) continue;
    const lo = Math.min(...drv.map(q => half.get(q)));
    half.set(id, lo + 1);
    driver.set(id, drv.find(q => half.get(q) === lo));
  }
  // compress to consecutive columns
  const used = [...new Set(half.values())].sort((a, b) => a - b);
  const layers = new Map([...half].map(([id, h]) => [id, used.indexOf(h)]));
  layers.driver = driver;
  return layers;
}

function findPinNet(nets, partId, terminal) {
  for (const net of nets) {
    for (const t of net.terminals) {
      // Board sidecars use lowercase terminal names (d13/gp0),
      // while engine nets use canonical uppercase (D13/GP0).
      if (t.part === partId && (t.terminal === terminal ||
          String(t.terminal).toLowerCase() === String(terminal).toLowerCase())) {
        return net.id;
      }
    }
  }
  return null;
}
