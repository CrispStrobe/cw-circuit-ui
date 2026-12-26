// Stage 7a: a net too tangled to wire whole is wired as far as clean legs
// reach, and each leftover piece carries the net's label. Audit class K
// then asks the question its comment always asked -- does every piece of
// copper on a labelled net carry the label? -- rather than forbidding any
// net that has both copper and a label.
import './_setup.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mixedRoutingOf } from '../scripts/schematic-audit.mjs';
import { reachOf } from '../scripts/golden-compare.mjs';
import { loadCircuit } from '../scripts/golden-check.mjs';
import { corpusRoots } from './corpus-root.mjs';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

const wire = (netId, ...pts) => ({ netId, segments: [pts.map(([x, y]) => ({ x, y }))] });
const label = (netId, x, y) => ({ netId, text: 'SIG', x1: x, y1: y, x2: x + 13, y2: y, x: x + 16, y: y + 2.5, anchor: 'start' });

test('K: a labelled piece of copper is a net name on a wire, not a split net', () => {
  const proj = {
    wires: [wire('n1', [0, 0], [60, 0]), wire('n1', [200, 0], [260, 0])],
    netLabels: [label('n1', 60, 0), label('n1', 200, 0), label('n1', 400, 0)],
  };
  assert.deepEqual(mixedRoutingOf(proj), []);
});

test('K: a piece of copper with none of its net\'s labels is still a split net', () => {
  const proj = {
    wires: [wire('n1', [0, 0], [60, 0]), wire('n1', [200, 0], [260, 0])],
    netLabels: [label('n1', 60, 0), label('n1', 400, 0)],
  };
  assert.deepEqual(mixedRoutingOf(proj), ['n1']);
});

test('K: copper joined at a corner is one piece; one label names it', () => {
  const proj = {
    wires: [wire('n1', [0, 0], [60, 0], [60, 40]), wire('n1', [60, 40], [120, 40])],
    netLabels: [label('n1', 120, 40), label('n1', 400, 0)],
  };
  assert.deepEqual(mixedRoutingOf(proj), []);
});

test('reach: a label on a stub does not join a part to anything', () => {
  const sym = (id, x, netId) => ({ id, kind: 'resistor', x, y: 0, pins: [{ name: 'a', x: x - 30, y: 0, netId }, { name: 'b', x: x + 30, y: 0, netId: id + 'x' }] });
  const proj = {
    symbols: [sym('r1', 100, 'n1'), sym('r2', 300, 'n1')],
    wires: [wire('n1', [70, 0], [60, 0]), wire('n1', [270, 0], [260, 0])],
    netLabels: [label('n1', 60, 0), label('n1', 260, 0)],
  };
  assert.deepEqual(reachOf(proj), { apart: 2, split: 1 });
  proj.wires = [wire('n1', [70, 0], [70, -20], [270, -20], [270, 0])];
  proj.netLabels = [];
  assert.deepEqual(reachOf(proj), { apart: 0, split: 0 });
});

// Stage 7b: a sheet flows out of its microcontroller -- inputs come in on
// the left, outputs leave on the right -- and an MCU is the hub when a
// peripheral ties it on wired pins.
import { projectSchematic } from '../src/model/schematic-projection.js';

const part = (id, kind) => ({ id, kind, params: {}, x: 0, y: 0 });
const net = (id, ...ts) => ({ id, terminals: ts.map(t => { const [part, terminal] = t.split('.'); return { part, terminal }; }) });

test('flow: an LED driven by an MCU pin sits right of the MCU, a button left', () => {
  const parts = [part('uno1', 'arduino_uno'), part('r1', 'resistor'), part('led1', 'led'), part('sw1', 'button'), part('g', 'gnd'), part('v', 'vcc')];
  const nets = [
    net('n13', 'uno1.d13', 'r1.a'), net('nled', 'r1.b', 'led1.anode'),
    net('n2', 'uno1.d2', 'sw1.a'),
    net('gnd', 'uno1.gnd2', 'led1.cathode', 'sw1.b', 'g.gnd'), net('vcc', 'uno1.5v', 'v.vcc'),
  ];
  const proj = projectSchematic(parts, nets);
  const at = (id) => proj.symbols.find(s => s.id === id);
  assert.ok(at('led1').x > at('uno1').x, 'LED right of the MCU');
  assert.ok(at('r1').x > at('uno1').x, 'its resistor right of the MCU');
  assert.ok(at('sw1').x < at('uno1').x, 'button left of the MCU');
});

test('flow: an MCU is the hub over a peripheral wired on as many pins', () => {
  const parts = [part('OLED', 'ssd1306'), part('uno1', 'arduino_uno'), part('g', 'gnd'), part('v', 'vcc')];
  const nets = [net('sda', 'uno1.a4', 'OLED.sda'), net('scl', 'uno1.a5', 'OLED.scl'),
    net('gnd', 'uno1.gnd2', 'OLED.gnd', 'g.gnd'), net('vcc', 'uno1.5v', 'OLED.vcc', 'v.vcc')];
  const proj = projectSchematic(parts, nets);
  const at = (id) => proj.symbols.find(s => s.id === id);
  assert.ok(at('OLED').x > at('uno1').x, 'display right of the MCU');
});

// Stage 7c: a driver pin -> resistor -> LED -> GND chain stands in one
// column below the driver's row, joined by one straight wire.
test('drop: the LED chain hangs below the MCU pin, resistor above LED', () => {
  const parts = [part('uno1', 'arduino_uno'), part('r1', 'resistor'), part('led1', 'led'), part('g', 'gnd'), part('v', 'vcc')];
  const nets = [net('n13', 'uno1.d13', 'r1.a'), net('nled', 'r1.b', 'led1.anode'),
    net('gnd', 'uno1.gnd2', 'led1.cathode', 'g.gnd'), net('vcc', 'uno1.5v', 'v.vcc')];
  const proj = projectSchematic(parts, nets);
  const at = (id) => proj.symbols.find(s => s.id === id);
  const r = at('r1'), led = at('led1');
  assert.ok(r.rot && led.rot, 'both stand');
  assert.equal(r.x, led.x, 'one column');
  assert.ok(led.y > r.y, 'LED below the resistor');
  assert.equal(led.pins.find(p => p.name === 'cathode').side, 'bottom', 'cathode toward ground');
  const link = proj.wires.find(w => w.netId === 'nled');
  assert.ok(link.segments && link.segments.length === 1 && link.segments[0].length === 2, 'one straight wire');
});

// Stage 8b: the MCU pin meets the dropped resistor's top lead by one L --
// out of the pin to the lead's column, then down -- not a Z through a trunk.
test('ell: the driver pin reaches an upright lead by one corner', () => {
  const parts = [part('uno1', 'arduino_uno'), part('r1', 'resistor'), part('led1', 'led'), part('g', 'gnd'), part('v', 'vcc')];
  const nets = [net('n13', 'uno1.d13', 'r1.a'), net('nled', 'r1.b', 'led1.anode'),
    net('gnd', 'uno1.gnd2', 'led1.cathode', 'g.gnd'), net('vcc', 'uno1.5v', 'v.vcc')];
  const proj = projectSchematic(parts, nets);
  const w = proj.wires.find(w => w.netId === 'n13');
  assert.ok(w.segments && w.segments.length === 2, 'two segments');
  const [[a, b], [c, d]] = w.segments;
  assert.equal(a.y, b.y, 'first leg horizontal');
  assert.equal(c.x, d.x, 'second leg vertical');
  assert.deepEqual({x: b.x, y: b.y}, {x: c.x, y: c.y}, 'one corner, own points');
  assert.notEqual(b, c, 'the corner is two objects (the sheet shift moves each point once)');
});

// Stage 8c: no strip of blank sheet taller than two rows survives placement.
// school-miniorgan: the pendant pass moves eight buttons up beside their
// pots and its source kept its old grid row, 650 px below the rest.
test('compact: school-miniorgan has no blank band taller than two rows', (t) => {
  const root = corpusRoots(here).find(r => existsSync(path.join(r, 'school-miniorgan-107056', 'circuit.json')));
  if (!root) { t.skip('corpus absent'); return; }
  const { proj } = loadCircuit(path.join(root, 'school-miniorgan-107056', 'circuit.json'));
  const spans = proj.symbols.map(s => {
    const ys = s.pins.map(p => p.y);
    return [Math.min(s.y - 40, ...ys), Math.max(s.y + 30, ...ys)];
  }).sort((a, b) => a[0] - b[0]);
  let reach = spans[0][1];
  for (const [top, bottom] of spans) {
    assert.ok(top - reach <= 2 * 110, `blank band of ${Math.round(top - reach)} px above y=${Math.round(top)}`);
    reach = Math.max(reach, bottom);
  }
});

// Speed: the panel re-renders on every pan/zoom/resize; the projection (5 s
// on pc110) must be memoized on the circuit's content, not recomputed per frame.
test('panel: the projection is memoized by circuit content', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(path.join(here, '..', 'src', 'hooks', 'useSchematicProjection.js'), 'utf8');
  assert.match(src, /JSON\.stringify\(\[parts, nets\]\)/, 'the key is the content');
  assert.match(src, /const request = useMemo\([^;]+\[enabled, key \?\? parts, key \?\? nets\]/,
    'stable projection request keyed by content');
  assert.match(src, /useEffect\([^]*worker\.postMessage\(request\)[^]*\}, \[request, local\]\)/,
    'one worker job per request');
  assert.match(src, /return useMemo\([^]*projectSchematic\(request.parts, request.nets\)[^]*\[request, fallback, current\]/,
    'the local projection is also memoized');
  assert.doesNotMatch(src.slice(0, src.indexOf('return useMemo')), /projectSchematic\(/,
    'no unmemoized projection');
});
