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
