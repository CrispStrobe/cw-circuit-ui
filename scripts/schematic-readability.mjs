#!/usr/bin/env node
/**
 * Schematic READABILITY scorer — the axis no existing gate measures.
 *
 * docs/SCHEMATIC-AUDIT.md gates electrical TRUTH (no invented, dropped or
 * merged connection) and all its classes read 0. The drawings are still poor,
 * because a truthful drawing can be a bad explanation: a motor, its flyback
 * diode and its driver transistor drawn as three islands joined by the label
 * "N04" is correct and unreadable. This script counts what a reviewer
 * complains about, so a layout change becomes a number that moves.
 *
 * Every metric is a COUNT of a nameable defect, not a weighted aesthetic
 * score, so a regression points at drawings and a reviewer can check it:
 *
 *   islands        non-power symbol whose every connection is a label (no copper);
 *                  pins on power-port nets do not count, a port is a connection
 *   lonePower      vcc/gnd symbol whose only pin carries a label (VCC—[VCC])
 *   brokenPairs    net of exactly two pins drawn as labels, not one wire
 *   railLabels     text labels on a supply/ground net (power PORTS do not count:
 *                  they are the convention this metric asks for)
 *   autoNames      labels like N04 — a name the reader cannot interpret
 *   crossings      proper X crossings between different nets' copper
 *   bends          corners in drawn copper
 *   textOnCopper   text box overlapping copper that is not its own leader
 *   leaderEndNear  foreign copper within 6px of a label leader's free end,
 *                  which reads as the leader continuing into that wire
 *   textOnLeader   text box over another net's label leader: reads as the
 *                  leader joining that text's net (stage 11h; the leader is
 *                  not copper, so textOnCopper never saw it)
 *   textOnText     two text boxes overlapping
 *
 * Structural defects (owner ruling 2026-12-22): counted above and kept in
 * the ratchet, but also reported as `structural`, apart from `fixable`
 * (= defects - structural), because no placement removes them:
 *   structCrossings  a crossing between two nets that run in parallel
 *                    between the same two multi-pin parts, one of them
 *                    carrying a shunt to a supply (a DIP-switch pull-down
 *                    bank: any placement costs 0+1+...+(n-1) crossings)
 *   structPairs      a two-pin net drawn as labels whose name is a bus
 *                    member (four or more labelled nets share its prefix
 *                    plus an index: A0..A15, acia.D0..D7), as people draw
 *                    a bus
 *   textOnBody     text box overlapping another symbol's body
 *   truncated      generic box whose kind name was cut to 9 characters
 *   gndHigh        ground symbol drawn in the upper half of the sheet
 *   vccLow         supply symbol drawn in the lower half of the sheet
 *
 * Usage:
 *   node scripts/schematic-readability.mjs [--dir EXAMPLES] [--out FILE.jsonl] [--top N]
 *
 * The geometry conventions below (font sizes, label offsets, body boxes)
 * mirror src/model/schematic-svg.js. If that renderer changes its text
 * placement, change them here in the same commit.
 */
//
// The scorer lives in src/model/schematic-score.js (the projection's
// candidate choice uses it too); this file is its CLI and corpus loop.
import { readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { scoreSchematic, DEFECT_KEYS, WATCH_KEYS } from '../src/model/schematic-score.js';

export { scoreSchematic, DEFECT_KEYS, WATCH_KEYS };

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(here, '..');

function* circuitFiles(dir) {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) yield* circuitFiles(p);
    else if (/^circuit(?:[.-][^/]*)?\.json$/i.test(name)) yield p;
  }
}

// A tarball need not have .git. Pin exactly the bytes the gate scores,
// including filenames, rather than copying a revision from a different tree.
// For a reviewed corpus upgrade, run this against the clean pinned examples
// checkout: SHA-256 of sorted UTF-8 "relative path\0hex SHA-256 of file\n"
// records (POSIX separators). A mismatch reports the computed digest.
export function verifyCorpus(dir, revision) {
  const sources = [...circuitFiles(dir)].map(f => path.relative(dir, f)).sort();
  const hash = createHash('sha256');
  for (const file of sources) {
    const bytes = readFileSync(path.join(dir, file));
    hash.update(file.split(path.sep).join('/') + '\0' + createHash('sha256').update(bytes).digest('hex') + '\n');
  }
  const digest = hash.digest('hex');
  if (revision !== 'de3c53c83ba4df23478b35645b47ead76c43e2e6' ||
      digest !== 'adfc40afe67776680cead25d6b103920e5467a17576215c62adeec30e108db35') {
    throw new Error(`unverified corpus for ${revision}: ${sources.length} sheets, digest ${digest}`);
  }
  return new Set(sources);
}

export function ratchetFor(rows, corpusSha) {
  const sheets = Object.fromEntries(rows.filter(r => r.defects > 0).sort((a, b) => a.file.localeCompare(b.file)).map(r => [r.file, r.defects]));
  return { corpusSha, totals: totalsOf(rows), sheets };
}

// The CLI can also be used directly to lower the tracked ratchet. Apply
// the same ceilings as the shell gate, even for an offline corpus copy.
export function checkCeilings(rows, held) {
  const after = totalsOf(rows);
  assert.equal(after.circuits, held.totals.circuits, 'wrong corpus size');
  for (const k of DEFECT_KEYS) {
    assert(after[k] <= held.totals[k], `regressed class: ${k}`);
  }
  assert(after.defectFree >= held.totals.defectFree, 'fewer defect-free drawings');
  for (const r of rows) assert(r.defects <= (held.sheets[r.file] ?? 0), `${r.file}: above reviewed ceiling`);
}

/**
 * Score every circuit under `dir`. The caller must already have imported
 * test/_setup.js (the engine), exactly as the corpus gates do.
 */
// files: optional paths relative to dir (the quick runner's subsets)
export async function scoreCorpus(dir, files = null, onRow = null) {
  const { Circuit } = await import(path.join(ROOT, 'src', 'model', 'circuit.js'));
  const P = await import(path.join(ROOT, 'src', 'model', 'schematic-projection.js'));
  const { projectSchematic } = P;
  const rows = [];
  const failed = [];
  for (const file of files ? files.map(f => path.join(dir, f)) : circuitFiles(dir)) {
    const t0 = Date.now();
    try {
      const c = Circuit.fromJSON(JSON.parse(readFileSync(file, 'utf8')));
      const n0 = P.layoutCount ?? 0;
      const proj = projectSchematic(c.parts, c.resolvedNets);
      if (!proj.symbols.length) throw new Error('no projected symbols');
      const m = scoreSchematic(proj);
      m.defects = DEFECT_KEYS.reduce((a, k) => a + m[k], 0);
      m.structural = m.structCrossings + m.structPairs;
      m.fixable = m.defects - m.structural;
      // the winning candidate's options and the layouts it took to find
      // it: which candidates earn their time (stage 11u budgets)
      const row = { file: path.relative(dir, file), ...m, layouts: (P.layoutCount ?? 0) - n0,
        opts: proj._layoutOpts ?? null, units: proj.symbols.some(s => s.part) };
      if (files) row.ms = Date.now() - t0;
      rows.push(row);
      if (onRow) onRow(row);
    } catch (e) {
      failed.push({ file: path.relative(dir, file), error: String(e && e.message || e) });
    }
  }
  return { rows, failed };
}

/** Per-metric corpus totals, the quantity the ratchet holds. */
export function totalsOf(rows) {
  const out = {};
  for (const k of DEFECT_KEYS) out[k] = rows.reduce((a, r) => a + r[k], 0);
  out.structural = rows.reduce((a, r) => a + (r.structural || 0), 0);
  out.fixable = rows.reduce((a, r) => a + (r.fixable ?? r.defects), 0);
  out.defectFree = rows.filter(r => r.defects === 0).length;
  out.circuits = rows.length;
  // watch counts (not defects): ratcheted apart, under `watch`
  out.watch = Object.fromEntries(WATCH_KEYS.map(k => [k, rows.reduce((a, r) => a + (r[k] || 0), 0)]));
  return out;
}

async function main() {
  const args = process.argv.slice(2);
  const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
  const dir = opt('--dir', process.env.EXAMPLES_DIR);
  if (!dir) throw new Error('--dir <examples> or EXAMPLES_DIR is required');
  const out = opt('--out', null);
  const top = Number(opt('--top', 15));
  const ratchetOut = opt('--write-ratchet', null);

  await import(path.join(ROOT, 'test', '_setup.js'));
  const { rows, failed } = await scoreCorpus(dir);
  if (failed.length || !rows.length) {
    for (const f of failed) console.error(`FAILED ${f.file}: ${f.error}`);
    throw new Error(`incomplete readability run: ${rows.length} scored, ${failed.length} failed`);
  }
  if (out) writeFileSync(out, rows.map(r => JSON.stringify(r)).join('\n') + '\n');
  if (ratchetOut) {
    const corpusSha = JSON.parse(readFileSync(path.join(ROOT, 'docs', 'schematic-baselines', 'CORPUS.json'), 'utf8')).corpusSha;
    const sources = verifyCorpus(dir, corpusSha);
    assert.equal(rows.length, sources.size, 'incomplete corpus');
    const tracked = path.join(ROOT, 'docs', 'schematic-readability-ratchet.json');
    if (path.resolve(ratchetOut) === tracked) {
      const held = JSON.parse(readFileSync(tracked, 'utf8'));
      assert.equal(held.corpusSha, corpusSha, 'ratchet and baseline corpus revisions differ');
      checkCeilings(rows, held);
    }
    const tmp = `${ratchetOut}.${process.pid}.tmp`;
    try {
      writeFileSync(tmp, JSON.stringify(ratchetFor(rows, corpusSha), null, 2) + '\n');
      renameSync(tmp, ratchetOut);
    } finally { rmSync(tmp, { force: true }); }
  }

  const sum = k => rows.reduce((a, r) => a + r[k], 0);
  const hit = k => rows.filter(r => r[k] > 0).length;
  console.log(`circuits scored ${rows.length}, failed to load ${failed.length}`);
  console.log('metric'.padEnd(14), 'circuits'.padStart(9), 'total'.padStart(8));
  for (const k of [...DEFECT_KEYS, 'bends']) {
    console.log(k.padEnd(14), String(hit(k)).padStart(9), String(sum(k)).padStart(8));
  }
  const clean = rows.filter(r => r.defects === 0).length;
  console.log(`defect-free drawings: ${clean} / ${rows.length}`);
  console.log(`defects ${sum('defects')} = fixable ${sum('fixable')} + structural ${sum('structural')}` +
    ` (bank crossings ${sum('structCrossings')}, bus label pairs ${sum('structPairs')})`);
  console.log(`\nworst ${top} per symbol (defects / symbols):`);
  for (const r of [...rows].sort((a, b) => b.defects / b.symbols - a.defects / a.symbols).slice(0, top)) {
    console.log(`  ${(r.defects / r.symbols).toFixed(1).padStart(5)}  ${r.file}`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
