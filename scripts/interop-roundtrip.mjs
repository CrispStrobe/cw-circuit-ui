#!/usr/bin/env node
/**
 * Interop round-trip oracle: our circuit -> export F -> import F -> same nets?
 *
 * WHY. Every format had unit tests, and none asked the one question a user's
 * file depends on. Measured 2026-12-21 on every 10th corpus circuit, before
 * IO-EXPORT-TRUTH: exact net round trips were EasyEDA 90 %, KiCad schematic
 * 5 %, EAGLE 2 %, SPICE 2 %, KiCad netlist 0 %, Wokwi 0 % -- our own .net
 * export could not be read back at all, and every MCU board vanished from
 * KiCad and EAGLE files with all its nets.
 *
 * METRIC. Nets are compared as a multiset of sorted `kind.terminal` lists
 * (parts ids differ between formats; terminal case is ignored, the catalogue
 * and some corpus files disagree on it). `exact` keeps power parts, `noPower`
 * drops vcc/gnd pins (formats that carry rails as names), `classed` also folds
 * kinds a format cannot tell apart (LED/diode, polarized/plain capacitor).
 * Breadboards never count: a hole is not a pin.
 *
 *   node scripts/interop-roundtrip.mjs [--step 10] [--write-ratchet FILE] [--check FILE]
 *
 * Corpus: EXAMPLES_DIR or the walk-up search in test/corpus-root.mjs.
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(here, '..');
await import(path.join(ROOT, 'test', '_setup.js'));
const { Circuit, resetIds } = await import(path.join(ROOT, 'src', 'model', 'circuit.js'));
const { CIRCUIT_EXPORTS, runExport } = await import(path.join(ROOT, 'src', 'model', 'exporters', 'registry.js'));
const { importCircuit } = await import(path.join(ROOT, 'src', 'importers', 'index.js'));
const { SIDECAR_FORMATS } = await import(path.join(ROOT, 'src', 'model', 'exporters', 'identity-sidecar.js'));

/** export id -> import id, for every format we both write and read. */
export const PAIRS = [
  ['kicad-sch', 'kicad-sch'], ['kicad-net', 'kicad-netlist'], ['spice', 'spice'],
  ['easyeda-native', 'easyeda'], ['ltspice-asc', 'ltspice-asc'], ['wokwi', 'wokwi'],
  ['eagle', 'eagle'], ['circuit-json', 'circuit-json'],
];

const POWER = new Set(['vcc', 'gnd']);
const CLASS = { led: 'diode', zener: 'diode', rgb_led: 'diode', polarized_cap: 'capacitor' };
const CAP_TERM = { pos: 'a', neg: 'b' };

/** The net signature of a circuit, as one comparable string. */
export function netSignature(parts, nets, { dropPower = false, classed = false } = {}) {
  const kind = new Map(parts.map((p) => [p.id, p.kind]));
  const out = [];
  for (const n of nets) {
    const ts = [];
    for (const t of n.terminals) {
      const k = kind.get(t.part);
      if (!k || String(k).startsWith('breadboard') || k === 'meter') continue;
      if (dropPower && POWER.has(k)) continue;
      let term = String(t.terminal).toLowerCase();
      let kk = k;
      if (classed) { kk = CLASS[k] || k; if (kk === 'capacitor') term = CAP_TERM[term] || term; }
      ts.push(`${kk}.${term}`);
    }
    if (ts.length >= 2) out.push(ts.sort().join(','));
  }
  return out.sort().join('|');
}

/** Round-trip one loaded Circuit through one format pair. */
export async function roundTrip(circuit, exportId, importId, { bare = false } = {}) {
  const entry = CIRCUIT_EXPORTS.find((e) => e.id === exportId);
  // bare: the format's own vocabulary, without the identity sidecar
  // (identity-sidecar.js) that carries what the format cannot hold.
  const { files } = await runExport(entry, { circuit, noSidecar: bare });
  const imp = importCircuit(importId, files[0].text, { ignoreSidecar: bare });
  resetIds();
  const back = Circuit.fromJSON({ parts: imp.parts, wires: imp.wires });
  const r = {};
  for (const [key, o] of [['exact', {}], ['noPower', { dropPower: true }],
    ['classed', { dropPower: true, classed: true }]]) {
    r[key] = netSignature(circuit.parts, circuit.resolvedNets, o)
      === netSignature(back.parts, back.resolvedNets, o);
  }
  return r;
}

export function corpusFiles(root, step) {
  const files = [];
  (function walk(d) {
    for (const f of readdirSync(d)) {
      const p = path.join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\/circuit[^/]*\.json$/.test(p)) files.push(p);
    }
  })(root);
  files.sort();
  return files.filter((_, i) => i % step === 0);
}

/** Percent per format and metric over a corpus sample. */
export async function measure(root, step, pairs = PAIRS) {
  // The engine logs every rejected netlist; a corpus run is not the place.
  const log = console.log; const warn = console.warn; const err = console.error;
  const stats = Object.fromEntries(pairs.map(([e]) => [e, { n: 0, crash: 0, exact: 0, noPower: 0, classed: 0, failing: [],
    bare: SIDECAR_FORMATS[e] ? { exact: 0, noPower: 0, classed: 0 } : null }]));
  const files = corpusFiles(root, step);
  try {
    console.log = console.warn = console.error = () => {};
    for (const f of files) {
      let c;
      try { resetIds(); c = Circuit.fromJSON(JSON.parse(readFileSync(f, 'utf8'))); } catch { continue; }
      for (const [e, i] of pairs) {
        const st = stats[e]; st.n++;
        try {
          resetIds(); c = Circuit.fromJSON(JSON.parse(readFileSync(f, 'utf8')));
          const r = await roundTrip(c, e, i);
          for (const k of ['exact', 'noPower', 'classed']) if (r[k]) st[k]++;
          if (!r.classed) st.failing.push(path.relative(root, f));
          if (st.bare) {
            resetIds(); c = Circuit.fromJSON(JSON.parse(readFileSync(f, 'utf8')));
            const b = await roundTrip(c, e, i, { bare: true });
            for (const k of ['exact', 'noPower', 'classed']) if (b[k]) st.bare[k]++;
          }
        } catch { st.crash++; st.failing.push(`CRASH ${path.relative(root, f)}`); }
      }
    }
  } finally { console.log = log; console.warn = warn; console.error = err; }
  const pct = (a, n) => Math.round((1000 * a) / Math.max(1, n)) / 10;
  const out = {};
  for (const [e, s] of Object.entries(stats)) {
    out[e] = { circuits: s.n, crash: s.crash, exact: pct(s.exact, s.n), noPower: pct(s.noPower, s.n),
      classed: pct(s.classed, s.n), failing: s.failing.slice(0, 8),
      ...(s.bare ? { bare: { exact: pct(s.bare.exact, s.n), noPower: pct(s.bare.noPower, s.n),
        classed: pct(s.bare.classed, s.n) } } : {}) };
  }
  return { sample: files.length, step, formats: out };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
  const { findCorpus } = await import(path.join(ROOT, 'test', 'corpus-root.mjs'));
  const root = findCorpus(path.join(ROOT, 'test'));
  if (!root) { console.error('no corpus: set EXAMPLES_DIR'); process.exit(2); }
  const step = Number(arg('--step', 10));
  const res = await measure(root, step);
  console.log(`sample ${res.sample} (every ${step}th)`);
  console.log('format          crash  exact  noPower  classed   | bare: exact  noPower  classed');
  for (const [e, s] of Object.entries(res.formats)) {
    const b = s.bare ? `   | ${String(s.bare.exact).padStart(11)} ${String(s.bare.noPower).padStart(8)} ${String(s.bare.classed).padStart(8)}` : '';
    console.log(`${e.padEnd(15)} ${String(s.crash).padStart(5)} ${String(s.exact).padStart(6)} ${String(s.noPower).padStart(8)} ${String(s.classed).padStart(8)}${b}`);
  }
  const w = arg('--write-ratchet');
  if (w) {
    const floors = Object.fromEntries(Object.entries(res.formats).map(([e, s]) => [e,
      { exact: s.exact, classed: s.classed, ...(s.bare ? { bareClassed: s.bare.classed } : {}) }]));
    writeFileSync(w, JSON.stringify({ step, sample: res.sample, measured: new Date().toISOString().slice(0, 10), floors }, null, 2) + '\n');
    console.log(`wrote ${w}`);
  }
  const chk = arg('--check');
  if (chk) {
    const { floors } = JSON.parse(readFileSync(chk, 'utf8'));
    let bad = 0;
    for (const [e, f] of Object.entries(floors)) {
      const s = res.formats[e];
      if (!s || s.exact < f.exact || s.classed < f.classed
        || (f.bareClassed !== undefined && !(s.bare?.classed >= f.bareClassed))) { bad++; console.log(`WORSE ${e}: ${JSON.stringify(s)} < ${JSON.stringify(f)}`); }
    }
    process.exit(bad ? 1 : 0);
  }
}
