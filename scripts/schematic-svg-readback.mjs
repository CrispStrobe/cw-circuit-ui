/**
 * Read the flat SVG dialect written by the schematic exporter. This is a
 * geometry check, not an SVG viewer. The placement key supplies identities
 * and pin anchors only. Never use projection wire groups, labels or net IDs
 * to decide which pins are connected. Keep this independent of the producer.
 */
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const attr = (tag, name) => tag.match(new RegExp(' ' + name + '="([^"]*)"'))?.[1];
function coordinate(tag, name) {
  const n = Number(attr(tag, name));
  if (!Number.isFinite(n)) throw Error('missing SVG coordinate ' + name);
  return n;
}
const point = (tag, x, y) => [coordinate(tag, x), coordinate(tag, y)];
const unescapeText = str => str.replace(/&(?:lt|gt|amp|quot|apos);/g, e =>
  ({'&lt;': '<', '&gt;': '>', '&amp;': '&', '&quot;': '"', '&apos;': "'"})[e]);
const texts = body => [...body.matchAll(/<text ([^>]*)>([^<]*)<\/text>/g)]
  .map(([, tag, value]) => ({at: point(' ' + tag, 'x', 'y'), value: unescapeText(value)}));
const same = (a, b) => a[0] === b[0] && a[1] === b[1];
const key = (part, pin) => JSON.stringify([part, String(pin).toLowerCase()]);

// The glyph strokes are not wires. Validate their shape before interpreting
// the only unnamed port (three shrinking bars) as GND.
function portKind([, [x, y]], glyph) {
  if (!glyph.length) return null;
  const stem = glyph[0], bars = glyph.slice(1);
  const ground = bars.length === 3;
  const widths = ground ? [5, 3, 1] : [5];
  const tip = y + (ground ? 3 : -4);
  if (!same(stem[0], [x, y]) || !same(stem[1], [x, tip]) || widths.length !== bars.length ||
      bars.some(([a, b], i) => !same(a, [x - widths[i], tip + 2*i]) || !same(b, [x + widths[i], tip + 2*i]))) {
    throw Error('broken power glyph at ' + [x, y]);
  }
  return ground ? 'gnd' : 'vcc';
}

function readInk(svg) {
  const wires = [], dots = [], labels = [], bodies = new Map();
  for (const [tag, attrs, body] of svg.matchAll(/<g([^>]*)>([\s\S]*?)<\/g>|<circle [^>]*\/>/g)) {
    if (body === undefined) {
      dots.push(point(tag, 'cx', 'cy'));
      continue;
    }
    const transform = attr(attrs, 'transform');
    if (transform) {
      const pos = transform.match(/^translate\(([^ ]+) ([^)]+)\)$/);
      if (!pos || bodies.has(pos[1] + ',' + pos[2])) throw Error('ambiguous symbol transform');
      bodies.set(pos[1] + ',' + pos[2], body);
      continue;
    }
    if (body.includes('stroke-dasharray=')) continue; // optical link and arrowhead
    const lines = [...body.matchAll(/<line [^>]*\/>/g)].map(([line]) =>
      [point(line, 'x1', 'y1'), point(line, 'x2', 'y2')]);
    if (attr(attrs, 'stroke')) {
      wires.push(...lines);
    } else {
      const [leader, ...glyph] = lines;
      const kind = portKind(leader, glyph);
      const name = texts(body)[0]?.value || (kind === 'gnd' ? 'GND' : null);
      if (!name) throw Error('unnamed label');
      wires.push(leader);
      labels.push({at: leader[0], name, kind});
    }
  }
  return {wires, labels, dots, bodies};
}

// Join endpoints and T contacts. Two interior spans crossing in space
// share no vertex unless a junction dot or a terminal is present there.
function trace({wires, dots, labels}, pins) {
  const parent = new Map();
  function root(p) {
    let v = String(p);
    while (parent.has(v)) {
      const next = parent.get(v);
      if (parent.has(next)) parent.set(v, parent.get(next));
      v = next;
    }
    return v;
  }
  function join(a, b) {
    const x = root(a), y = root(b);
    if (x !== y) parent.set(x, y);
  }
  const rows = new Map(), cols = new Map();
  for (const [a, b] of wires) {
    join(a, b);
    const horizontal = a[1] === b[1];
    if (!horizontal && a[0] !== b[0]) throw Error('diagonal conductor');
    const index = horizontal ? rows : cols, axis = horizontal ? 0 : 1;
    const k = a[1 - axis];
    if (!index.has(k)) index.set(k, []);
    index.get(k).push([Math.min(a[axis], b[axis]), Math.max(a[axis], b[axis]), a]);
  }
  for (const p of [...wires.flat(), ...dots, ...pins.values()]) {
    for (const [lo, hi, a] of rows.get(p[1]) || []) if (lo <= p[0] && p[0] <= hi) join(p, a);
    for (const [lo, hi, a] of cols.get(p[0]) || []) if (lo <= p[1] && p[1] <= hi) join(p, a);
  }
  for (const {at, name} of labels) join(at, 'label:' + name);
  return root;
}

// Positioning a symbol and its pin separately can round the translation
// differently. Allow roundoff here only, never when joining wires in trace.
function reachesAnchor(origin, offset, anchor) {
  const scale = Math.max(Math.abs(origin), Math.abs(offset), Math.abs(anchor));
  // Mirroring and shifting the whole sheet add two more roundings.
  return Math.abs(origin + offset - anchor) <= Math.min(1e-10, 4 * Number.EPSILON * scale);
}

function readPins(bodies, symbols, errors) {
  const pins = new Map();
  for (const s of symbols) {
    const body = bodies.get(String([s.x, s.y]));
    if (!body) { errors.push('missing symbol ' + s.id); continue; }
    const names = texts(body);
    if (names.at(-1)?.value !== (s.label || '')) errors.push('wrong designator ' + s.id);
    // Absolute commands in the exporter. Only the last coordinate pair
    // of an arc or curve is an endpoint, never a control point.
    const paths = [...body.matchAll(/<path d="([^"]*)"/g)].map(([, d]) =>
      [...d.matchAll(/[MLQACT]\s*([^A-Za-z]+)/g)].map(([, args]) => args.trim().split(/[ ,]+/).slice(-2).map(Number)));
    for (const pin of s.pins) {
      const id = key(s.part ?? s.id, pin.name), at = [pin.x - s.x, pin.y - s.y];
      if (pins.has(id)) errors.push('duplicate pin ' + id);
      pins.set(id, [pin.x, pin.y]);
      if (body.includes('<rect ')) {
        const side = Math.sign(at[0]);
        if (!paths.some(([a,b]) => a && b && same(a, [side * 26, at[1]]) && same(b, at))) errors.push('missing lead ' + id);
        if (!names.some(n => same(n.at, [side * 22, at[1] + 2.5]) && n.value === String(pin.display ?? pin.name))) {
          errors.push('wrong pin legend ' + id);
        }
      } else {
        // Apply the SVG translation in drawing order. Subtracting the
        // origin from a fractional pin can turn 30 into 30.00000000000003.
        const reaches = ([x, y]) => reachesAnchor(s.x, x, pin.x) && reachesAnchor(s.y, y, pin.y);
        if (!paths.some(path => path.some(reaches))) errors.push('missing lead ' + id);
      }
    }
  }
  return pins;
}

export function checkSchematicSvg(svg, {parts, resolvedNets, symbols}) {
  const errors = [];
  const ink = readInk(svg);
  const pins = readPins(ink.bodies, symbols, errors);
  const root = trace(ink, pins);
  const kinds = new Map(parts.map(p => [p.id, p.kind]));
  const expected = new Map(), owners = new Map();
  let connected = 0;
  for (const {terminals} of resolvedNets) {
    const ports = new Set(), ids = new Set();
    for (const {part, terminal} of terminals) {
      const kind = kinds.get(part);
      if (kind === 'vcc' || kind === 'gnd') ports.add(kind);
      else if (kind && !['breadboard', 'meter', 'light_path'].includes(kind)) ids.add(key(part, terminal));
    }
    if (ids.size + ports.size < 2) continue;
    connected += ids.size;
    const roots = new Set();
    for (const id of ids) {
      if (!pins.has(id)) { errors.push('missing pin ' + id); continue; }
      expected.set(id, ids);
      roots.add(root(pins.get(id)));
    }
    if (roots.size > 1) errors.push('open ' + [...ids].join(' '));
    for (const kind of ports) {
      if (!ink.labels.some(l => l.kind === kind && roots.has(root(l.at)))) errors.push('missing ' + kind + ' on ' + [...ids][0]);
    }
  }
  // Also catch a stray join to a terminal the solver left disconnected.
  for (const [id, at] of pins) {
    const net = root(at), other = owners.get(net);
    if (other && !expected.get(id)?.has(other)) errors.push('short ' + other + ' ' + id);
    else owners.set(net, id);
  }
  return {connected, errors};
}

// Each saved SVG has an adjacent JSON placement key and solver partition.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2]) throw Error('usage: node scripts/schematic-svg-readback.mjs FILE.svg ...');
  for (const file of process.argv.slice(2)) {
    const result = checkSchematicSvg(readFileSync(file, 'utf8'), JSON.parse(readFileSync(file.replace(/\.svg$/, '.json'))));
    console.log(JSON.stringify({file, ...result}));
    if (result.errors.length) process.exitCode = 1;
  }
}
