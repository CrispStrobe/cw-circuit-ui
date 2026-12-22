// Readability ratchet: corpus totals of each legibility defect may only fall.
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
