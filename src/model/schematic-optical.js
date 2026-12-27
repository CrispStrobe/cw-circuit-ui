import { dist } from './exact-hypot.js';
import { PIN_PITCH, symbolBodyBounds, opticalArrow, portGlyph, portShowsText } from './schematic-symbols.js';
import { symbolGeometry, textBox } from './schematic-score.js';

// Clip against both slabs of the box. Optical paths, unlike copper, may
// run diagonally. Leave two pixels between the dashed line and the ink.
function hits([x, y, u, v], box) {
  let lo = 0, hi = 1;
  for (const [a, d, min, max] of [[x, u-x, box.x1-2, box.x2+2], [y, v-y, box.y1-2, box.y2+2]]) {
    if (!d) {
      if (a < min || a > max) return false;
    } else {
      lo = Math.max(lo, ((d > 0 ? min : max) - a) / d);
      hi = Math.min(hi, ((d > 0 ? max : min) - a) / d);
      if (lo > hi) return false;
    }
  }
  return true;
}

/** One shared route for the panel and SVG. Never add optical ink to a net. */
export function opticalRoute(proj, link, {noOpticalDetour = false} = {}) {
  const from = proj.symbols.find(s => s.id === link.from);
  const to = proj.symbols.find(s => s.id === link.to);
  const arrow = from && to && opticalArrow(from, to);
  if (!arrow) return null;
  const direct = {shafts: [arrow.shaft], head: arrow.head};
  if (noOpticalDetour) return direct;
  const bodies = [], labels = [];
  for (const s of proj.symbols) {
    const {texts} = symbolGeometry(s);
    if (s !== from && s !== to) {
      // Include the artwork outside the scorer's central rectangle.
      const {left, top, right, bottom} = symbolBodyBounds(s);
      bodies.push({x1:left, y1:top, x2:right, y2:bottom});
    }
    for (const t of texts) if (!t.inBody) labels.push(t.box);
  }
  // The receiving pin can sit just beyond the arrow tip. A shallow
  // approach then paints the dashed line along the electrical lead.
  const pins = [from, to].flatMap(s => (s.pins || []).map(({x, y}) =>
    ({x1:x-4, x2:x+4, y1:y-4, y2:y+4})));
  const onPin = lines => lines.some(line => pins.some(pin => hits(line, pin)));
  // The wire can turn immediately outside the pin. The arrowhead must
  // clear the whole corner even when the shaft crosses other wires.
  const copper = [];
  for (const w of proj.wires || []) {
    const segments = w.segments ?? [[{x:w.trunk.x, y:w.trunk.y1}, {x:w.trunk.x, y:w.trunk.y2}], ...(w.stubs || [])];
    for (const [a, b] of segments) copper.push({
      x1:Math.min(a.x, b.x), x2:Math.max(a.x, b.x), y1:Math.min(a.y, b.y), y2:Math.max(a.y, b.y),
    });
  }
  const onWire = head => head.some(line => copper.some(box => hits(line, box)));
  const blocked = bodies.some(b => hits(arrow.shaft, b));
  if (!blocked && !onPin([arrow.shaft, ...arrow.head]) && !onWire(arrow.head)) return direct;
  let fallback = blocked ? null : direct;
  for (const l of proj.netLabels || []) {
    for (const [x1, y1, x2, y2] of portGlyph(l)) {
      labels.push({x1, x2, y1: Math.min(y1, y2), y2: Math.max(y1, y2)});
    }
    if (portShowsText(l)) labels.push(textBox(l.x, l.y, l.text, 6.5, l.anchor));
  }
  // Try a single bend on either side of the sight line. Short, clear
  // detours first. A crowded sheet with no clear route retains its arrow.
  const dx = to.x - from.x, dy = to.y - from.y, len = dist(dx, dy);
  // One pitch can thread a narrow gap between two adjacent rows.
  for (let offset = PIN_PITCH; offset <= 180; offset += PIN_PITCH) {
    for (const t of [0.5, 0.25, 0.75]) for (const side of [1, -1]) {
      const x = from.x + t * dx - side * offset * dy / len;
      const y = from.y + t * dy + side * offset * dx / len;
      if (x < 6 || y < 6 || x > proj.width - 6 || y > proj.height - 6) continue;
      const bend = {x, y};
      const first = opticalArrow(from, bend), last = opticalArrow(bend, to);
      if (!first || !last) continue;
      const shafts = [[...first.shaft.slice(0, 2), x, y], [x, y, ...last.shaft.slice(2)]];
      const lines = [...shafts, ...last.head];
      if (lines.some(l => bodies.some(b => hits(l,b)) || labels.some(b => hits(l,b)))) continue;
      const route = {shafts, head: last.head};
      if (!onPin(lines) && !onWire(last.head)) return route;
      fallback ??= route;
    }
  }
  return fallback ?? direct;
}
