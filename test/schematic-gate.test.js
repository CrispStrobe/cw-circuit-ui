import './_setup.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkAudit, compareRows, indexRows, TRUTH } from '../scripts/schematic-gate.mjs';
import { DEFECT_KEYS, ratchetFor, verifyCorpus } from '../scripts/schematic-readability.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
function scratch(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'schematic-gate-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const row = (file, islands = 0, crossings = 0) => ({
  file, ...Object.fromEntries(DEFECT_KEYS.map(k => [k, 0])), islands, crossings, defects: islands + crossings,
});
test('gate rejects missing, duplicate and inconsistent rows even for surveys', () => {
  const base = [row('a'), row('b')];
  const held = ratchetFor(base, 'revision');
  assert.throws(() => indexRows([]), /no sheets/);
  assert.throws(() => indexRows([row('a'), row('a')]), /duplicate/);
  assert.throws(() => indexRows([{...row('a'), truncated: undefined}]), /invalid truncated/);
  assert.throws(() => indexRows([{...row('a'), defects: 1}]), /inconsistent/);
  assert.throws(() => compareRows(indexRows(base), indexRows([row('a')]), held, true), /population/);
  assert.throws(() => compareRows(indexRows(base), indexRows([row('a'), row('c')]), held, true), /missing sheet/);
});

test('both the original run and the reviewed ratchet constrain the candidate', t => {
  t.mock.method(console, 'log', () => {});
  const base = [row('a', 2, 1), row('b')];
  const held = ratchetFor(base, 'revision');
  const compare = (rows, survey) => compareRows(indexRows(base), indexRows(rows), held, survey);
  compare([row('b'), row('a', 1)]);
  assert.throws(() => compare([row('a', 0, 2), row('b')]), /regressed class/);
  assert.throws(() => compare([row('a'), row('b', 1)]), /sheet regressed/);
  compare([row('a'), row('b', 1)], true);
  const moved = indexRows([row('b', 1), row('a')]);
  assert.throws(() => compareRows(moved, moved, held), /above reviewed ceiling/);
  const raised = indexRows([row('a', 0, 2), row('b')]);
  assert.throws(() => compareRows(raised, raised, held), /regressed class/);
});

test('audit JSON must cover every sheet and match the truth and unused-lead checks', () => {
  const r = { id: 'a', ...Object.fromEntries(TRUTH.map(k => [k, []])) };
  const expected = {slide_switch: 37, potentiometer: 32, relay: 3, npn: 7, diode: 5, resistor: 5};
  r.orphanLeads = Object.entries(expected).flatMap(([kind, n]) => Array(n).fill({kind}));
  const audit = {discovered: 1, errored: 0, rows: [r]};
  const run = () => checkAudit(audit, new Set(['a']));
  run();
  audit.errored++;
  assert.throws(run, /audit load/);
  audit.errored--;
  r.wireThroughPin.push('pin');
  assert.throws(run, /wireThroughPin/);
  r.wireThroughPin.pop();
  r.svgErrors = ['missing lead'];
  assert.throws(run, /svgErrors/);
  delete r.svgErrors;
  assert.throws(run, /svgErrors/);
  r.svgErrors = [];
  r.orphanLeads.pop();
  assert.throws(run, /unused-lead/);
});

test('scoring CLIs fail on bad JSON and leave earlier outputs intact even without --base', t => {
  const cwd = scratch(t);
  writeFileSync(path.join(cwd, 'circuit.json'), '{');
  writeFileSync(path.join(cwd, 'held'), 'reviewed');
  assert.throws(() => verifyCorpus(cwd, 'de3c53c83ba4df23478b35645b47ead76c43e2e6'), /unverified corpus/);
  for (const [command, ...args] of [
    ['schematic-readability.mjs', '--write-ratchet', 'held'],
    ['schematic-quick.mjs', '--jobs', '1', '--files', 'circuit.json', '--out', 'held'],
  ]) {
    const run = spawnSync(process.execPath, [path.join(root, 'scripts', command), '--dir', cwd, ...args],
      {cwd, encoding: 'utf8', timeout: 20000});
    assert.equal(run.status, 1, run.stderr);
    assert.match(run.stderr, /FAILED circuit.json/);
    assert.equal(readFileSync(path.join(cwd, 'held'), 'utf8'), 'reviewed');
  }
});

// Simulate the long-running commands, including a failure after emitting
// a success-looking summary. Exercise the actual shell pipelines and traps.
test('gate propagates stage failures through tee and publishes only the successful candidate', t => {
  const cwd = scratch(t);
  const out = path.join(cwd, 'output');
  const stamp = path.join(cwd, 'docs/schematic-baselines/CORPUS.json');
  const held = path.join(cwd, 'docs/schematic-readability-ratchet.json');
  mkdirSync(path.dirname(stamp), {recursive: true});
  writeFileSync(held, 'reviewed');
  writeFileSync(stamp, 'original');
  writeFileSync(path.join(cwd, 'node'), `#!/usr/bin/env bash
case "$1" in
  scripts/schematic-readability.mjs) echo rows > "$5" ;;
  scripts/schematic-gate.mjs) if [[ $2 == gate ]]; then printf candidate > "$5"; fi ;;
  scripts/golden-check.mjs) echo "$COUNT / $COUNT goldens electrically equivalent" ;;
  scripts/golden-compare.mjs) if [[ $2 == --floor ]]; then echo "total 1"; else echo "mean 80"; fi ;;
  scripts/render-schematic.mjs) echo replaced > docs/schematic-baselines/CORPUS.json ;;
esac
if [[ $1 == "$FAIL" ]]; then exit 31; fi
`, {mode: 0o755});
  const run = (FAIL, option = '--suite', COUNT = '50') => spawnSync('bash',
    [path.join(root, 'scripts/schematic-gate.sh'), 'base', 'base', option],
    {cwd, encoding: 'utf8', env: {...process.env, PATH: cwd + path.delimiter + process.env.PATH,
      EXAMPLES_DIR: cwd, GATE_OUT: out, FAIL, COUNT}});
  for (const failure of ['scripts/schematic-readability.mjs', 'scripts/schematic-gate.mjs',
    'scripts/schematic-audit.mjs', 'scripts/golden-check.mjs', 'scripts/golden-compare.mjs',
    'scripts/render-schematic.mjs', '--test']) {
    const r = run(failure);
    assert.equal(r.status, 31, failure + r.stdout + r.stderr);
    assert.equal(readFileSync(held, 'utf8'), 'reviewed');
    assert.equal(readFileSync(stamp, 'utf8'), 'original');
  }
  assert.equal(run('', '--suite', '0').status, 1);
  assert.equal(run('', '--rows-only').status, 0);
  assert.equal(readFileSync(held, 'utf8'), 'reviewed');
  assert.equal(run('').status, 0);
  assert.equal(readFileSync(held, 'utf8'), 'candidate');
});

test('the golden checker removes a box mirror before applying its own rotation', async () => {
  const {projectSchematic} = await import('../src/model/schematic-projection.js');
  const {localPins, xform} = await import('../scripts/golden-check.mjs');
  const parts = [
    {id: 'p', kind: 'ammeter', terminals: ['a','b']},
    {id: 'r', kind: 'resistor', terminals: ['a','b']},
    {id: 'g', kind: 'vcc', terminals: ['vcc']},
    {id: 'l', kind: 'led', terminals: ['anode','cathode']},
    {id: 'e', kind: 'gnd', terminals: ['gnd']},
  ];
  const nets = [['g','vcc','r','a'], ['r','b','p','b'], ['p','a','l','anode'], ['l','cathode','e','gnd']]
    .map(([a,b,c,d], i) => ({id: 'n' + i, terminals: [{part:a, terminal:b}, {part:c, terminal:d}]}));
  const drawing = projectSchematic(parts, nets, {layout: {faceTurn: [['p', 'x']]}});
  const meter = drawing.symbols.find(s => s.id === 'p');
  assert.equal(meter.generic, true);
  assert.equal(meter.pins.find(p => p.name === 'a').side, 'right');
  const reference = {x: 100, y: 120, rot: 90};
  const pin = localPins(meter, reference).find(p => p.name === 'a');
  assert.equal(pin.side, 'left');
  assert.deepEqual(xform(reference, pin.x, pin.y), {x: 100, y: 90});
});

test('the golden checker undoes the quarter-turn before both mirrors, including the wiper normal', async () => {
  const {localPins} = await import('../scripts/golden-check.mjs');
  const p = {x: 100, y: 120, rot: 90, flipped: true, vflipped: true, pins: [
    {name: 'wiper', x: 70, y: 120, side: 'left'},
    {name: 'a', x: 100, y: 150, side: 'bottom'},
  ]};
  const [wiper, a] = localPins(p, {});
  assert.equal(wiper.side, 'top');
  assert.equal(wiper.y, -30);
  assert.equal(a.side, 'left');
  assert.equal(a.x, -30);
});
