/**
 * A placement candidate for dense logic diagrams. Each chip takes a grid
 * cell. Neighbours exchange whole bundles in the channel between cells.
 * Buses needn't be planar, so leave those to the usual tree/label router.
 */
import {PIN_PITCH, symbolBodyBounds} from './schematic-symbols.js';

export const CELL_WIDTH = 270, CELL_HEIGHT = 300;
const MAX_BOXES = 40, MAX_STEPS = 10000;

// A unit edge can span at most one row and one column. Propagate that
// bound along shortest paths, including through still empty cells.
function distances(start) {
  const result = new Map([[start, 0]]);
  for (const [v, d] of result) {
    for (const w of v.links.keys()) if (!result.has(w)) result.set(w, d + 1);
  }
  return result;
}

function place(component) {
  // Prefer closing cycles to placing leaves when two boxes have the
  // same number of possible positions. Peel off the trees to find them.
  const core = new Set(component);
  for (let size = 0; size !== core.size;) {
    size = core.size;
    for (const v of core) if ([...v.links.keys()].filter(w => core.has(w)).length < 2) core.delete(v);
  }
  const placed = [];
  const at = (x, y) => placed.find(v => v.x === x && v.y === y);
  const distance = new Map(component.map(v => [v, distances(v)]));
  let budget = MAX_STEPS;
  function choices(v, peers) {
    const around = peers[0] ?? {x: 0, y: 0};
    const cells = [];
    for (const dx of [0, 1, -1]) for (const dy of [0, 1, -1]) {
      const x = around.x + dx, y = around.y + dy;
      if (at(x, y) || placed.some(w => Math.max(Math.abs(x - w.x), Math.abs(y - w.y)) > distance.get(v).get(w))) continue;
      // Leave one side free for indicators or pull resistors.
      if (v.fan.length && at(x - 1, y) && at(x + 1, y)) continue;
      if (placed.some(w => w.fan.length && w.y === y && Math.abs(w.x - x) === 1 && at(2 * w.x - x, y))) continue;
      let cost = 0;
      for (const p of peers) {
        // The two diagonals of a square cannot both be occupied.
        if (p.x !== x && p.y !== y && at(x, p.y)?.links.has(at(p.x, y))) {
          cost = Infinity;
          break;
        }
        // Prefer a straight bundle over a dogleg or nested U-turns.
        cost += (p.x === x ? 5 : Math.abs(p.y - y)) * v.links.get(p).length;
      }
      if (Number.isFinite(cost)) cells.push({x, y, cost});
    }
    return cells;
  }
  function extend() {
    if (placed.length === component.length) return true;
    if (--budget < 0) return false;
    let next, cells, best = -Infinity;
    for (const v of component) if (v.x == null) {
      const peers = [...v.links.keys()].filter(w => w.x != null);
      if (!peers.length && placed.length) continue;
      const available = choices(v, peers);
      if (!available.length) return false;
      const rank = -available.length * 100 + (core.has(v) ? 20 : 0) + v.links.size;
      if (rank > best) { next = v; best = rank; cells = available; }
    }
    for (const {x, y} of cells.sort((a, b) => a.cost - b.cost)) {
      Object.assign(next, {x, y});
      placed.push(next);
      if (extend()) return true;
      placed.pop();
      next.x = next.y = null;
    }
    return false;
  }
  return extend();
}

// Pack connected components on shelves, reserving room for each fan.
function pack(nodes) {
  const groups = [], seen = new Set();
  for (const v of nodes) if (!seen.has(v)) {
    const group = new Set([v]);
    for (const w of group) {
      seen.add(w);
      for (const q of w.links.keys()) group.add(q);
    }
    groups.push([...group]);
  }
  let bottom = 0, width = 6, row = 0, col = 0;
  for (const group of groups.sort((a, b) => b.length - a.length)) {
    if (!place(group)) return null;
    const top = Math.min(...group.map(v => v.y));
    for (const v of group) v.side = [1, -1].find(d => !group.some(w => w.x === v.x + d && w.y === v.y));
    const left = Math.min(...group.map(v => v.x - (v.fan.length && v.side === -1 ? 1 : 0)));
    const span = Math.max(...group.map(v => v.x + (v.fan.length && v.side === 1 ? 2 : 1))) - left;
    width = Math.max(width, span);
    if (col + span > width) { col = 0; row = bottom; }
    for (const v of group) { v.x += col - left; v.y += row - top; }
    bottom = Math.max(bottom, ...group.map(v => v.y + 1));
    col += span;
  }
  return {bottom, width};
}

function link(a, b) {
  for (const [u, w] of [[a, b], [b, a]]) {
    if (!u.v.links.has(w.v)) u.v.links.set(w.v, []);
    u.v.links.get(w.v).push(u.p);
  }
}

function seatPins(v, nets, half, pinNameSize) {
  const s = v.s;
  s.x = v.x * CELL_WIDTH;
  s.y = v.y * CELL_HEIGHT;
  const sides = [[], []], unused = new Set(s.pins);
  const seat = (p, right, order = 0) => {
    if (unused.delete(p)) sides[right ? 1 : 0].push({p, order});
  };
  for (const [w, pins] of v.links) {
    // Stack neighbours use the extreme rows and reverse order at one
    // end so the U-turns nest. Facing bundles use the same order.
    const stack = w.x === v.x;
    const row = (w.y - v.y) * (stack ? 2 : 1);
    for (const p of stack && row < 0 ? [...pins].reverse() : pins) seat(p, w.x > v.x, row);
  }
  for (const p of unused) {
    const ends = nets.get(p.netId);
    if (ends?.length === 2 && ends.every(t => t.v === v)) seat(p, false);
  }
  for (const {p} of v.fan) seat(p, v.side === 1);
  for (const p of unused) seat(p, sides[0].length > sides[1].length);
  s.pinsPerSide = Math.max(...sides.map(a => a.length));
  sides.forEach((a, i) => a.sort((u, w) => u.order - w.order).forEach(({p}, j) => {
    p.side = i ? 'right' : 'left';
    p.x = s.x + (i ? half : -half);
    p.y = s.y + (j - (s.pinsPerSide - 1) / 2) * PIN_PITCH;
  }));
  s.pinNameSize = pinNameSize(s.pins);
}

export function machineGrid(original, rail, pinNameSize, half) {
  if (original.some(s => s.bank || s.rot || s.unit || (s.generic ? !s.pinLayout :
    !['led', 'resistor'].includes(s.kind) || s.pins.length !== 2))) return null;
  // Do not change the original placement if the graph or artwork does
  // not fit. Only geometry moves, never terminal names or net membership.
  const symbols = original.map(s => ({...s, pins: s.pins.map(p => ({...p}))}));
  const nodes = symbols.filter(s => s.generic).map(s => ({s, links: new Map(), fan: []}));
  if (!nodes.length || nodes.length > MAX_BOXES) return null;
  const boxes = new Map(nodes.map(v => [v.s, v]));
  const nets = new Map();
  for (const s of symbols) for (const p of s.pins) if (p.netId && !rail(p.netId)) {
    if (!nets.has(p.netId)) nets.set(p.netId, []);
    nets.get(p.netId).push({s, p, v: boxes.get(s)});
  }
  // An indicator and its series resistor take a single row. Indicators
  // on a shared bus go in a separate bank below the logic.
  const strips = [], taken = new Set();
  for (const ends of nets.values()) {
    if (ends.length !== 2) continue;
    const [a, b] = ends;
    if (a.v && b.v && a.v !== b.v) link(a, b);
    const led = ends.find(t => t.s.kind === 'led'), resistor = ends.find(t => t.s.kind === 'resistor');
    if (!led || !resistor) continue;
    if (taken.has(led.s) || taken.has(resistor.s)) return null;
    const input = led.s.pins.find(q => q !== led.p);
    const others = nets.get(input.netId)?.filter(t => t.s !== led.s) ?? [];
    const chain = [{s: led.s, p: input}, resistor];
    if (others.length === 1 && others[0].v) others[0].v.fan.push({p: others[0].p, chain});
    else {
      const pull = others.find(t => t.s.kind === 'resistor' && !taken.has(t.s));
      strips.push({chain, pull});
      if (pull) taken.add(pull.s);
    }
    taken.add(led.s);
    taken.add(resistor.s);
  }
  for (const s of symbols) if (!s.generic && !taken.has(s)) {
    if (s.kind !== 'resistor') return null;
    const p = s.pins.find(q => nets.has(q.netId));
    const host = nets.get(p?.netId)?.filter(t => t.v).sort((a, b) => a.s.pins.length - b.s.pins.length)[0];
    if (!host) return null;
    host.v.fan.push({p: host.p, chain: [{s, p}]});
  }
  // Give boxes with only bus pins a neighbour on the smallest shared
  // net. Group all the lines between them in the same channel.
  for (const v of nodes) if (!v.links.size && !v.fan.length) {
    const choices = [];
    for (const ends of nets.values()) if (ends.some(t => t.v === v)) {
      for (const b of ends) if (b.v && b.v !== v) choices.push({ends, peer: b.v});
    }
    choices.sort((a, b) => a.ends.length - b.ends.length || a.peer.links.size - b.peer.links.size);
    const w = choices[0]?.peer;
    if (w) for (const ends of nets.values()) {
      const a = ends.find(t => t.v === v), b = ends.find(t => t.v === w);
      if (a && b) link(a, b);
    }
  }
  const grid = pack(nodes);
  if (!grid) return null;
  const flat = ({s, p}, x, y, d) => {
    if (p.side !== (d === 1 ? 'left' : 'right')) s.flipped = !s.flipped;
    s.x = x;
    s.y = y;
    for (const q of s.pins) {
      const dir = q === p ? -d : d;
      q.x = x + dir * half;
      q.y = y;
      q.side = dir === 1 ? 'right' : 'left';
    }
  };
  const chainAt = (chain, x, y, d) => chain.forEach((t, i) => flat(t, x + d * i * 90, y, d));
  for (const v of nodes) {
    seatPins(v, nets, half, pinNameSize);
    v.fan.forEach(({p, chain}, i) => {
      const dir = p.side === 'right' ? 1 : -1;
      chainAt(chain, v.s.x + dir * 148, v.s.y + (i - (v.fan.length - 1) / 2) * 60, dir);
    });
  }
  const perRow = Math.floor(grid.width * CELL_WIDTH / 340);
  strips.forEach(({chain, pull}, i) => {
    const x = (i % perRow) * 340, y = grid.bottom * CELL_HEIGHT - 100 + Math.floor(i / perRow) * 65;
    if (pull) flat(pull, x - 90, y, -1);
    chainAt(chain, x, y, 1);
  });
  const bounds = symbols.map(symbolBodyBounds);
  if (bounds.some((a, i) => bounds.slice(0, i).some(b =>
    a.left < b.right + 8 && a.right > b.left - 8 && a.top < b.bottom + 14 && a.bottom > b.top - 14))) return null;
  return symbols;
}
