// Readability ratchet: corpus totals of each legibility defect may only fall,
// and no sheet may draw worse than its ceiling (`sheets`, absent = 0).
//
// The truth gates (schematic-geometry-corpus, the correspondence gates) say a
// drawing is CORRECT. They cannot say it is READABLE, and the drawings were
// not: 11 of 2,902 Crispwright circuits scored zero legibility defects when
// this gate was introduced. See docs/SCHEMATIC-READABILITY-PLAN.md.
//
// Totals only mean something against one corpus, so the ratchet names the
// sb3-creator sha it was measured at and refuses to judge any other: a
// different corpus moves every number for reasons that are not the code.
// Lowering a total is part of the change that earns it: run
//   node scripts/schematic-readability.mjs --write-ratchet docs/schematic-readability-ratchet.json
// against the pinned corpus and commit the file with the change.
import './_setup.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findCorpus } from './corpus-root.mjs';
import { scoreCorpus, totalsOf, DEFECT_KEYS } from '../scripts/schematic-readability.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const ratchet = JSON.parse(readFileSync(path.join(here, '..', 'docs', 'schematic-readability-ratchet.json'), 'utf8'));
const root = findCorpus(here);

function corpusShaOf(dir) {
  try {
    return execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  } catch {
    return null;
  }
}

const sha = root ? corpusShaOf(root) : null;
const skip = !root ? 'no corpus found'
  : sha !== ratchet.corpusSha ? `corpus at ${sha ?? 'unknown sha'}, ratchet measured at ${ratchet.corpusSha}`
  : false;

test('readability defects never rise above the ratchet', { skip }, async () => {
  const { rows, failed } = await scoreCorpus(root);
  assert.deepEqual(failed, [], 'every corpus circuit must load');
  const now = totalsOf(rows);
  assert.equal(now.circuits, ratchet.totals.circuits, 'scored population changed');
  const risen = DEFECT_KEYS.filter(k => now[k] > ratchet.totals[k])
    .map(k => `${k}: ${ratchet.totals[k]} -> ${now[k]}`);
  assert.deepEqual(risen, [], 'legibility regressed');
  assert.ok(now.defectFree >= ratchet.totals.defectFree,
    `defect-free drawings fell: ${ratchet.totals.defectFree} -> ${now.defectFree}`);
  // per sheet (the totals can fall while one sheet gets worse): every
  // sheet at or under its ceiling, a sheet not listed at 0
  if (ratchet.sheets) {
    const worse = rows.filter(r => r.defects > (ratchet.sheets[r.file] ?? 0))
      .map(r => `${r.file}: ${ratchet.sheets[r.file] ?? 0} -> ${r.defects}`);
    assert.deepEqual(worse, [], 'sheets drawn worse than their ceiling');
  }
  // watch counts (backtracks, longPairs, unitsApart): not defects, so a
  // drawing is never chosen by them, but a change may not raise their
  // corpus totals unnoticed; raise the recorded total deliberately
  if (ratchet.totals.watch) {
    const grew = Object.keys(ratchet.totals.watch).filter(k => (now.watch?.[k] ?? 0) > ratchet.totals.watch[k])
      .map(k => `${k}: ${ratchet.totals.watch[k]} -> ${now.watch[k]}`);
    assert.deepEqual(grew, [], 'a watch count rose: look at the drawings, then re-record it');
  }
  const fallen = DEFECT_KEYS.filter(k => now[k] < ratchet.totals[k]);
  if (fallen.length) {
    console.log(`# readability improved (${fallen.join(', ')}): lower the ratchet in this change`);
  }
});

test('textOnLeader: label text over another net\'s leader counts, over its own does not', async () => {
  const { scoreSchematic } = await import('../scripts/schematic-readability.mjs');
  // A11 leads left from (100,79); A12's text centred at (95,82) sits on it.
  const sheet = (textX) => ({ symbols: [], wires: [], junctions: [], netLabels: [
    { netId: 'a11', text: 'A11', x1: 100, y1: 79, x2: 82, y2: 79, x: 79, y: 81.5, anchor: 'end' },
    { netId: 'a12', text: 'A12', x1: 100, y1: 97, x2: 100, y2: 87, x: textX, y: 82, anchor: 'middle' },
  ] });
  assert.equal(scoreSchematic(sheet(95)).textOnLeader, 1, 'A12 over A11\'s leader');
  assert.equal(scoreSchematic(sheet(140)).textOnLeader, 0, 'clear of it');
  const own = sheet(95); own.netLabels[1].netId = 'a11';
  assert.equal(scoreSchematic(own).textOnLeader, 0, 'a label of the same net is no false join');
});

test('structural defects: a pull-down bank crossing and bus label pairs are reported apart', async () => {
  const { scoreSchematic } = await import('../scripts/schematic-readability.mjs');
  const pin = (netId, x, y) => ({ netId, x, y, side: 'left' });
  // switch bank sw and chip u share lines l1, l2; r1 pulls l1 to ground.
  const bank = (shunt) => ({
    width: 400, height: 300, junctions: [],
    symbols: [
      { id: 'sw', kind: 'dip_switch', x: 0, y: 0, pins: [pin('l1', 10, 10), pin('l2', 10, 30), pin('vcc', 0, 0)] },
      { id: 'u', kind: '74hc00', x: 300, y: 0, pins: [pin('l1', 300, 10), pin('l2', 300, 30), pin('gnd', 300, 50)] },
      { id: 'r1', kind: 'resistor', x: 50, y: 100, pins: [pin('l1', 50, 90), pin(shunt ? 'gnd' : 'l3', 50, 110)] },
    ],
    wires: [
      { netId: 'l1', segments: [[{ x: 100, y: 10 }, { x: 100, y: 90 }]] },
      { netId: 'l2', segments: [[{ x: 50, y: 40 }, { x: 150, y: 40 }]] },
    ],
    netLabels: [{ netId: 'gnd', text: 'GND', port: 'gnd', x1: 0, y1: 0, x2: 0, y2: 0, x: 0, y: 0 }],
  });
  const on = scoreSchematic(bank(true));
  assert.equal(on.crossings, 1);
  assert.equal(on.structCrossings, 1, 'a crossing inside a pull-down bank is structural');
  assert.equal(scoreSchematic(bank(false)).structCrossings, 0, 'without the shunt it is an ordinary crossing');
  // four labelled two-pin nets A0..A3 form a bus; a lone pair does not.
  const pairs = (names) => ({
    width: 400, height: 300, junctions: [], wires: [],
    symbols: [{ id: 'a', kind: 'x', x: 0, y: 0, pins: names.map((n, i) => pin(n, 0, i * 20)) },
      { id: 'b', kind: 'x', x: 300, y: 0, pins: names.map((n, i) => pin(n, 300, i * 20)) }],
    netLabels: names.flatMap((n, i) => [0, 300].map(x => ({ netId: n, text: n.toUpperCase(), x1: x, y1: i * 20, x2: x - 10, y2: i * 20, x: x - 12, y: i * 20, anchor: 'end' }))),
  });
  const bus = scoreSchematic(pairs(['a0', 'a1', 'a2', 'a3']));
  assert.equal(bus.brokenPairs, 4);
  assert.equal(bus.structPairs, 4, 'labels on a named bus are how people draw a bus');
  assert.equal(scoreSchematic(pairs(['a0', 'a1', 'a2', 'clk'])).structPairs, 0, 'three are not a bus');
});
