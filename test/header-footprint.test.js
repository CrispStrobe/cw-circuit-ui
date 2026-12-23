/**
 * A header seated on a breadboard takes as many holes as params.pins says
 * (1..40), not the fixed 8 of the old builtin footprint; the default (no
 * pins param, or pins 8) stays the exact FOOTPRINTS.header object. The engine
 * still gets only p1..p8 (circuit.js engineTerminalsFor); this is the
 * physical footprint only.
 */
import './_setup.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { Circuit } from '../src/model/circuit.js';
import { FOOTPRINTS, footprintFor, computeLeadMap } from '../src/model/footprints.js';
import { breadboardFootprintForPart } from '../src/model/carriers.js';
import { corpusRoots } from './corpus-root.mjs';

const headerTerms = (n) => Array.from({ length: n }, (_, i) => `p${i + 1}`);

/** Load a circuit JSON while muting expected/recoverable console warnings. */
function quietLoad(raw) {
  const warns = [];
  const ow = console.warn;
  console.warn = (...a) => warns.push(a.join(' '));
  try {
    return { circuit: Circuit.fromJSON(raw), warns };
  } finally { console.warn = ow; }
}

for (const pins of [4, 16]) {
  test(`a ${pins}-pin header seats ${pins} holes and its lead map is exactly p1..p${pins}`, () => {
    const fp = footprintFor('header', { pins });
    assert.equal(breadboardFootprintForPart({ kind: 'header', params: { pins } }, FOOTPRINTS), fp);
    assert.deepEqual(Object.keys(fp.leads), headerTerms(pins));

    const c = new Circuit(5);
    const bb = c.addPart('breadboard', {}, 500, 300);
    const h = c.addPart('header', { pins }, 100, 100);
    const leadMap = computeLeadMap(fp, 'a5');
    assert.deepEqual(Object.keys(leadMap), headerTerms(pins));
    assert.equal(new Set(Object.values(leadMap)).size, pins, 'distinct holes');
    assert.equal(c.seatPart(h.id, bb.id, leadMap), true);
    assert.deepEqual(Object.keys(h.seat.leadMap), headerTerms(pins));
    assert.equal(c.breadboards.get(bb.id).occupants.size, pins, `${pins} occupied holes`);
    for (let i = 0; i < pins; i++) {
      assert.equal(h.seat.leadMap[`p${i + 1}`], `a${5 + i}`);
    }
  });
}

test('a default header (no params.pins, or pins 8) still seats 8 holes and is byte-identical', () => {
  assert.equal(footprintFor('header', {}), FOOTPRINTS.header);
  assert.equal(footprintFor('header', undefined), FOOTPRINTS.header);
  assert.equal(footprintFor('header', { pins: 8 }), FOOTPRINTS.header);
  assert.equal(footprintFor('resistor', {}), FOOTPRINTS.resistor);
  assert.deepEqual(Object.keys(FOOTPRINTS.header.leads), headerTerms(8));

  const c = new Circuit(5);
  const bb = c.addPart('breadboard', {}, 500, 300);
  const h = c.addPart('header', {}, 100, 100);
  const leadMap = computeLeadMap(footprintFor('header', {}), 'a5');
  assert.deepEqual(Object.keys(leadMap), headerTerms(8));
  assert.equal(c.seatPart(h.id, bb.id, leadMap), true);
  assert.equal(c.breadboards.get(bb.id).occupants.size, 8);
});

test('save/load keeps a wide header\'s pin count and seat', () => {
  const c = new Circuit(5);
  const bb = c.addPart('breadboard', {}, 500, 300);
  const h = c.addPart('header', { pins: 16 }, 100, 100);
  const leadMap = computeLeadMap(footprintFor('header', { pins: 16 }), 'a5');
  assert.equal(c.seatPart(h.id, bb.id, leadMap), true);

  const saved = c.toJSON();
  const loaded = Circuit.fromJSON(saved);
  const h2 = loaded.parts.find(p => p.id === h.id);
  assert.deepEqual(h2.params, { pins: 16 });
  assert.equal(h2.terminals.length, 16);
  assert.deepEqual(h2.seat, h.seat);
  assert.equal(Object.keys(h2.seat.leadMap).length, 16);
  assert.equal(loaded.breadboards.get(bb.id).occupants.size, 16);
});

/** First shipped corpus circuit whose `parts` include a header, if any. */
function findCorpusHeaderCircuit(root) {
  if (!root || !existsSync(root)) return null;
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      const p = path.join(dir, entry.name);
      if (entry.isDirectory()) { stack.push(p); continue; }
      if (!entry.isFile() || !/^circuit.*\.json$/.test(entry.name)) continue;
      let text;
      try { text = readFileSync(p, 'utf-8'); } catch { continue; }
      if (!/"header"/.test(text)) continue;
      try {
        const raw = JSON.parse(text);
        if ((raw.parts || []).some(q => q.kind === 'header')) return { file: p, raw };
      } catch { /* not a circuit */ }
    }
  }
  return null;
}

test('an existing corpus circuit with a header resolves the same nets across load/save', (t) => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const root = corpusRoots(here).find(r => existsSync(r));
  if (!root) { t.skip('no example corpus (set EXAMPLES_DIR)'); return; }
  const found = findCorpusHeaderCircuit(root);
  if (found) {
    const a = quietLoad(found.raw);
    const b = quietLoad(a.circuit.toJSON());
    const netKey = (c) => c.resolvedNets.map(n => n.terminals.map(t => `${t.part}.${t.terminal}`).sort().join(','))
      .sort();
    assert.deepEqual(netKey(b.circuit), netKey(a.circuit), `${found.file}: resolved nets unchanged`);
    return;
  }
  // The shipped corpus currently contains no circuit with a header part (only
  // a PCB file mentions the header package). Still prove a real shipped bench
  // resolves identically before/after, and that appending a default header
  // leaves its nets untouched.
  const sample = path.join(root, '01-blink', 'circuit.attiny85.json');
  assert.ok(existsSync(sample), 'sample corpus circuit exists');
  const raw = JSON.parse(readFileSync(sample, 'utf-8'));
  const a = quietLoad(raw);
  const withHeader = { ...raw, parts: [...(raw.parts || []), { id: 'J_EXTRA', kind: 'header', params: {}, x: 0, y: 0 }] };
  const b = quietLoad(withHeader);
  const netKey = (c) => c.resolvedNets.map(n => n.terminals.map(t => `${t.part}.${t.terminal}`).sort().join(','))
    .sort();
  assert.deepEqual(netKey(b.circuit), netKey(a.circuit), 'the default header adds no net connections');
});

test('footprintFor caps a header at 40 pins', () => {
  assert.equal(Object.keys(footprintFor('header', { pins: 64 }).leads).length, 40);
  assert.equal(Object.keys(footprintFor('header', { pins: 40 }).leads).length, 40);
});
