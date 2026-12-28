// The schematic probe: scorer detail records and the CLI that prints them.
//
// scoreSchematic(proj, { details: true }) must record one entry per counted
// defect in each class without changing any count, and scripts/schematic-probe.mjs
// must turn a corpus sheet's records into a readable score line and blocks.
import './_setup.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findCorpus } from './corpus-root.mjs';
import { loadCircuit } from '../scripts/golden-check.mjs';
import { scoreSchematic, DEFECT_KEYS } from '../scripts/schematic-readability.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = findCorpus(here);
const skip = !root ? 'no corpus found' : false;
const SHEETS = [
  'pc110-the-machine/circuit.json',
  'disp-bargraph/circuit.json',
  'pc93-nand-is-universal/circuit.json',
];
const DETAIL_KEYS = ['islands', 'brokenPairs', 'crossings', 'textOnCopper', 'leaderEndNear',
  'textOnLeader', 'textOnText', 'textOnBody', 'lonePower', 'railLabels'];

test('details change no count, and every record count equals its class count', { skip }, () => {
  for (const sheet of SHEETS) {
    const { proj } = loadCircuit(path.join(root, sheet));
    const plain = scoreSchematic(proj);
    const withDetails = scoreSchematic(proj, { details: true });
    const counts = { ...withDetails };
    delete counts.details;
    assert.deepEqual(counts, plain, `${sheet}: counts changed with details enabled`);
    assert.deepEqual(Object.keys(withDetails.details).sort(), [...DETAIL_KEYS].sort(),
      `${sheet}: detail classes`);
    for (const k of DETAIL_KEYS) {
      assert.equal(withDetails.details[k].length, withDetails[k],
        `${sheet}: ${k} records ${withDetails.details[k].length} != count ${withDetails[k]}`);
    }
    for (const k of DEFECT_KEYS) assert.equal(typeof plain[k], 'number', `${sheet}: ${k} count`);
  }
});

test('the probe CLI prints a score line for a sheet', { skip }, () => {
  const script = path.join(here, '..', 'scripts', 'schematic-probe.mjs');
  const probe = (...args) => execFileSync(process.execPath, [script, ...args, SHEETS[0]], {
    env: { ...process.env, EXAMPLES_DIR: root }, encoding: 'utf8',
  });
  assert.match(probe().trim(), /^pc110-the-machine\/circuit\.json\s+defects 0$/);
  // Keep the non-empty diagnostics test on an explicit hub layout.
  const out = probe('--layout', '{}');
  const lines = out.trim().split('\n');
  assert.match(lines[0], /pc110-the-machine\/circuit\.json\s+defects \d+/,
    'first line is the score line');
  // which classes a sheet still has moves as the layout improves (pc110's
  // islands went 6 -> 0 in 11q): check the format, per class it lists
  const listed = [...lines[0].matchAll(/(\w+)=(\d+)/g)];
  assert.ok(listed.length, 'score line lists non-zero classes');
  for (const [, k, n] of listed) {
    assert.ok(lines.some(l => l.trim() === `${k} (${n})`), `${k} block header`);
  }
});
