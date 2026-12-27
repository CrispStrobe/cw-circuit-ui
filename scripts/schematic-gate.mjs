// Validation shared by the shell gate and the subset runner. The scoring
// process is deliberately separate: a successful exit alone is not evidence
// that it measured every sheet, or that its numbers met the old ceilings.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFECT_KEYS, totalsOf, checkCeilings, ratchetFor, verifyCorpus } from './schematic-readability.mjs';

export function indexRows(rows) {
  const index = new Map();
  for (const r of rows) {
    assert(typeof r.file === 'string' && r.file.length && !index.has(r.file), `missing or duplicate sheet: ${r.file}`);
    for (const key of DEFECT_KEYS) {
      assert(Number.isSafeInteger(r[key]) && r[key] >= 0, `${r.file}: invalid ${key}`);
    }
    assert.equal(r.defects, DEFECT_KEYS.reduce((sum, k) => sum + r[k], 0), `${r.file}: inconsistent defect count`);
    index.set(r.file, r);
  }
  assert(index.size, 'no sheets scored');
  return index;
}

export const readRows = file => indexRows(readFileSync(file, 'utf8').trim().split('\n').map(l => JSON.parse(l)));

export function sameSheets(expected, actual) {
  assert.equal(actual.size, expected.size, 'sheet population changed');
  for (const file of expected.keys()) assert(actual.has(file), `missing sheet: ${file}`);
}

// Surveys may deliberately increase a class to diagnose a trade-off. They
// still have to cover the same population, but cannot update the ratchet.
export function compareRows(base, current, held, survey = false) {
  sameSheets(base, current);
  const rows = [...current.values()];
  const before = totalsOf([...base.values()]), after = totalsOf(rows);
  assert.equal(after.circuits, held.totals.circuits, 'wrong corpus size');
  const sum = t => DEFECT_KEYS.reduce((n, k) => n + t[k], 0);
  // Some older base files predate the structural split.
  const split = [...base.values()].every(r => Number.isInteger(r.fixable));
  console.log('fixable', split ? before.fixable : '?', '->', after.fixable, 'structural', after.structural);
  console.log('total', sum(before), '->', sum(after), DEFECT_KEYS.map(k => `${k} ${before[k]}->${after[k]}`).join(', '));
  const worse = rows.filter(r => r.defects > base.get(r.file).defects);
  console.log('worse', worse.length, 'better', rows.filter(r => r.defects < base.get(r.file).defects).length);
  for (const r of worse) console.log(`  ${r.file} ${base.get(r.file).defects}->${r.defects}`);
  if (survey) return;
  for (const k of DEFECT_KEYS) {
    assert(after[k] <= before[k], `regressed class: ${k}`);
  }
  assert.equal(worse.length, 0, 'sheet regressed against base');
  checkCeilings(rows, held);
}

// Match the truth classes in schematic-audit.mjs. Q2 is a census of
// deliberately unused leads, as in schematic-geometry-corpus.test.js.
export const TRUTH = [
  'drops', 'invents', 'unresolvedPins', 'droppedParts', 'undrawnNets', 'foreignCrossWithDot',
  'sameNetTeeNoDot', 'trunkOverlaps', 'wireThroughPin', 'splitLabelNets', 'mixedRouting',
  'foreignTees', 'foreignCorners', 'parallelMerge', 'missingPins', 'leaderContact', 'orphanPins',
  'fatJunctions', 'symbolContact', 'pinNetDisagreement', 'offPage', 'pinNameCollisions',
  'labelTextOnCopper', 'labelTextOnBody', 'polarityReversed', 'svgErrors',
];
export function checkAudit(report, files) {
  assert.equal(report.errored, 0, 'audit load errors');
  assert.equal(report.discovered, files.size, 'audit population changed');
  assert.equal(report.rows.length, files.size, 'incomplete audit');
  sameSheets(files, new Set(report.rows.map(r => r.id)));
  const unused = {};
  for (const r of report.rows) {
    assert(!r.error, `${r.id}: ${r.error}`);
    for (const key of TRUTH) assert.deepEqual(r[key], [], `${r.id}: ${key}`);
    for (const lead of r.orphanLeads) unused[lead.kind] = (unused[lead.kind] ?? 0) + 1;
  }
  assert.deepEqual(unused, {slide_switch: 37, potentiometer: 32, relay: 3, npn: 7, diode: 5, resistor: 5},
    'Q2 unused-lead census changed');
  console.log(`truth audit clean on ${files.size} sheets, Q2 census unchanged`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [mode, file, other, candidate] = process.argv.slice(2);
  const read = f => JSON.parse(readFileSync(f, 'utf8'));
  if (mode === 'audit') checkAudit(read(file), readRows(other));
  else {
    assert(['gate', 'survey'].includes(mode));
    const held = read('docs/schematic-readability-ratchet.json');
    assert.equal(held.corpusSha, read('docs/schematic-baselines/CORPUS.json').corpusSha, 'ratchet and baseline corpus revisions differ');
    const current = readRows(other);
    sameSheets(verifyCorpus(process.env.EXAMPLES_DIR, held.corpusSha), current);
    compareRows(readRows(file), current, held, mode === 'survey');
    if (mode === 'gate') {
      writeFileSync(candidate, JSON.stringify(ratchetFor([...current.values()], held.corpusSha), null, 2) + '\n');
    }
  }
}
