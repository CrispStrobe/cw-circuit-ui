#!/usr/bin/env node
/**
 * O3 orientation / vertical-order analysis for docs/SCHEMATIC-BASELINES-ORIENT.md.
 * Compares golden, ours and schematizer projections for goldens both engines drew.
 *
 * Usage: node scripts/baselines/analyze-orient.mjs \
 *   [--examples DIR] [--work /mnt/storage/schem-baselines/work] \
 *   [--jsonl /mnt/storage/schem-baselines/jsonl/sample.jsonl] [--out FILE]
 */
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSource } from './common.mjs';
import { parseSexp } from './from-kicad-sch.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(here, '..', '..');
const GOLDEN_DIR = path.join(ROOT, 'docs', 'schematic-goldens');
const LEVEL = 12;
const MCU_KIND = /^(arduino_|mcu$|pi_pico|pico|attiny|atmega|stm32|stc|esp32|esp8266|microbit|calliope|rp2040)/;

function opts() {
  const a = process.argv.slice(2);
  const o = {};
  for (let i = 0; i < a.length; i++) if (a[i].startsWith('--')) o[a[i].slice(2)] = a[i + 1];
  return o;
}
const O = opts();
const examples = O.examples || '/mnt/volume1/code/lego/brickwright-lite/overlay/scratch-gui/examples';
const work = O.work || '/mnt/storage/schem-baselines/work';
const jsonl = O.jsonl || '/mnt/storage/schem-baselines/jsonl/sample.jsonl';
const outFile = O.out || path.join(ROOT, 'docs', 'SCHEMATIC-BASELINES-ORIENT.md');

const goldenFiles = readdirSync(GOLDEN_DIR).filter(f => f.endsWith('.golden.json')).sort();
const goldens = goldenFiles.map(f => ({
  name: f.replace(/\.golden\.json$/, ''),
  file: f,
  golden: JSON.parse(readFileSync(path.join(GOLDEN_DIR, f), 'utf8')),
}));
const rows = new Map();
for (const line of readFileSync(jsonl, 'utf8').split(/\r?\n/)) {
  if (!line.trim()) continue;
  const r = JSON.parse(line);
  if (!rows.has(r.file)) rows.set(r.file, {});
  rows.get(r.file)[r.engine] = r;
}

function slugOf(idx, rel) {
  return `${String(idx + 1).padStart(4, '0')}_${rel.replace(/\.json$/i, '').replace(/[^A-Za-z0-9._-]+/g, '__')}`;
}
const sgn = (d) => (Math.abs(d) <= LEVEL ? 0 : Math.sign(d));
const vert = (s) => Math.abs(s.pins[0].y - s.pins[1].y) > Math.abs(s.pins[0].x - s.pins[1].x);
const axis = (pins) => Math.abs(pins[0].y - pins[1].y) > Math.abs(pins[0].x - pins[1].x) ? 'V' : 'H';

function kicadInstances(file) {
  const root = parseSexp(readFileSync(file, 'utf8'));
  const kid = (n, h) => Array.isArray(n) ? n.find(c => Array.isArray(c) && c[0] === h) : null;
  const out = new Map();
  for (const node of root.slice(1)) {
    if (!Array.isArray(node) || node[0] !== 'symbol') continue;
    const lib = kid(node, 'lib_id')?.[1] || '';
    if (lib.startsWith('power:')) continue;
    let ref = null, angle = 0, mirror = null;
    const at = kid(node, 'at');
    if (at) angle = Number(at[3] || 0);
    const m = kid(node, 'mirror');
    if (m) mirror = m[1];
    for (const p of node.filter(c => Array.isArray(c) && c[0] === 'property')) {
      if (p[1] === 'Reference') ref = p[2];
    }
    if (ref) out.set(ref, { angle, mirror, lib });
  }
  return out;
}

function roleOfNet(netId, partId, src, excludePart = true) {
  if (!netId) return 'open';
  if (netId === src.implicitGroundNet) return 'GND';
  const ports = src.proj.netLabels.filter(l => l.netId === netId && l.port);
  if (ports.some(l => l.port === 'gnd')) return 'GND';
  if (ports.some(l => l.port === 'vcc')) return 'supply';
  const terms = (src.netParts.get(netId) || []).filter(t => !excludePart || t.part !== partId);
  const kinds = terms.map(t => src.kindOf.get(t.part) || '');
  if (kinds.includes('gnd')) return 'GND';
  if (kinds.includes('vcc')) return 'supply';
  if (terms.some(t => (src.kindOf.get(t.part) || '').match(MCU_KIND))) return 'MCU pin';
  const termCount = (id) => {
    const part = src.c?.parts?.find(p => p.id === id);
    if (part && part.terminals && part.terminals.length) return part.terminals.length;
    return (src.proj.symbols.find(s => s.id === id)?.pins || []).length;
  };
  if (terms.some(t => termCount(t.part) > 3)) return 'IC pin';
  if (terms.some(t => termCount(t.part) === 3)) return '3-pin part';
  if (terms.length) return '2-pin part';
  return 'open';
}
function roleTag(kind) {
  if (kind === 'GND' || kind === 'supply') return kind;
  if (kind === 'MCU pin' || kind === 'IC pin') return kind;
  return kind;
}

function partRoles(partId, src, projSym) {
  const netByPin = new Map();
  for (const p of projSym?.pins || []) netByPin.set(p.name, p.netId);
  const roles = [];
  for (const p of [0, 1]) {
    const r = roleOfNet(netByPin.get(projSym?.pins?.[p]?.name), partId, src);
    roles.push(r);
  }
  return roles;
}

const validGoldens = [];
const orientMismatches = [];
const vMismatches = [];
const perGolden = [];

for (let idx = 0; idx < goldens.length; idx++) {
  const { name, golden } = goldens[idx];
  const rel = golden.source.path;
  const r = rows.get(rel) || {};
  const oursRow = r.ours, schemRow = r.schematizer;
  const bothValid = oursRow && schemRow && !oursRow.error && !schemRow.error;
  if (!bothValid) continue;
  const slug = slugOf(idx, rel);
  const wdir = path.join(work, slug, 'schematizer');
  const projFile = path.join(wdir, 'projection.json');
  const kicadFile = path.join(wdir, 'out', 'circuit.kicad_sch');
  if (!existsSync(projFile)) { console.error(`missing ${projFile} for ${name}; skipped`); continue; }
  const schemProj = JSON.parse(readFileSync(projFile, 'utf8'));
  const src = loadSource(path.join(examples, rel));
  const inst = existsSync(kicadFile) ? kicadInstances(kicadFile) : new Map();
  const G = new Map(golden.symbols.map(s => [s.id, s]));
  const P = new Map(src.proj.symbols.map(s => [s.id, s]));
  const S = new Map(schemProj.symbols.map(s => [s.id, s]));
  const gmatch = oursRow.match || {}, smatch = schemRow.match || {};
  let orientMismatchCount = 0, vMismatchCount = 0;
  let twoPinCount = 0, oOrientAgree = 0, sOrientAgree = 0;
  for (const id of [...G.keys()].sort()) {
    const g = G.get(id), p = P.get(id), s = S.get(id);
    if (!g || !p || !s) continue;
    if (g.pins.length !== 2 || p.pins.length !== 2 || s.pins.length !== 2) continue;
    // skip power-port-like generic parts? all drawn symbols are parts; include
    twoPinCount++;
    const gV = vert(g), pV = vert(p), sV = vert(s);
    if (pV === gV) oOrientAgree++;
    if (sV === gV) sOrientAgree++;
    if (sV === gV && pV !== gV) {
      orientMismatchCount++;
      const roles = partRoles(id, src, p);
      const role = roles.slice().sort((a, b) => orderRole(a) - orderRole(b)).join('–');
      const si = inst.get(id);
      orientMismatches.push({
        golden: name, file: rel, stratum: golden.stratum, id, kind: g.kind || p.kind,
        role, pinRoles: roles,
        goldenAxis: gV ? 'V' : 'H', oursAxis: pV ? 'V' : 'H', schemAxis: sV ? 'V' : 'H',
        goldenRot: g.rot ?? 0, goldenMirror: g.mirror ? 'mirror' : '',
        oursRot: p.rot ?? 0, oursFlip: p.flipped ? 'flipped' : '',
        schemRot: si ? si.angle : null, schemMirror: si?.mirror || '',
      });
    }
  }
  // v: pairs joined by non-supply signal net, as compareGolden
  const supply = new Set();
  for (const pp of golden.powerPorts || []) supply.add(pp.netId);
  for (const l of src.proj.netLabels) if (l.port) supply.add(l.netId);
  if (src.implicitGroundNet) supply.add(src.implicitGroundNet);
  for (const [netId, ts] of src.netParts) if (ts.some(t => ['vcc', 'gnd'].includes(src.kindOf.get(t.part)))) supply.add(netId);
  const pairs = new Set();
  for (const [netId, ts] of src.netParts) {
    if (supply.has(netId)) continue;
    const ids = [...new Set(ts.map(t => t.part))].filter(id => G.has(id) && P.has(id) && S.has(id)).sort();
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) pairs.add(`${ids[i]}|${ids[j]}`);
  }
  for (const key of pairs) {
    const [a, b] = key.split('|');
    const gs = sgn(G.get(b).y - G.get(a).y);
    const ps = sgn(P.get(b).y - P.get(a).y);
    const ss = sgn(S.get(b).y - S.get(a).y);
    if (gs !== 0 && ss === gs && ps !== gs) {
      vMismatchCount++;
      const roleA = partRoles(a, src, P.get(a)).slice().sort((x, y) => orderRole(x) - orderRole(y)).join('–');
      const roleB = partRoles(b, src, P.get(b)).slice().sort((x, y) => orderRole(x) - orderRole(y)).join('–');
      const relText = gs > 0 ? `${a} above ${b}` : `${b} above ${a}`;
      vMismatches.push({
        golden: name, file: rel, stratum: golden.stratum,
        a, ka: G.get(a).kind || P.get(a).kind, ra: roleA,
        b, kb: G.get(b).kind || P.get(b).kind, rb: roleB,
        goldenRel: gs > 0 ? 'a above b' : 'b above a',
        goldenSign: gs, oursSign: ps, schemSign: ss,
      });
    }
  }
  validGoldens.push({ name, file: rel, stratum: golden.stratum, gmatch, smatch,
    oScore: oursRow.matchScore, sScore: schemRow.matchScore,
    twoPinCount, oOrientAgree, sOrientAgree, orientMismatchCount, vMismatchCount });
  perGolden.push({ name, file: rel, stratum: golden.stratum, orientMismatchCount, vMismatchCount });
}
function orderRole(r) {
  return ['GND', 'supply', 'MCU pin', 'IC pin', '3-pin part', '2-pin part', 'open'].indexOf(r) + 0;
}

// ── aggregates ─────────────────────────────────────────────────────────────
const mean = (xs) => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
const pct = (x) => `${(x * 100).toFixed(0)}%`;
const metricMeans = (key) => {
  const ms = ['h', 'v', 'copper', 'ports', 'orient'];
  const out = { score: mean(validGoldens.map(g => g[key]?.score ?? g[key]?.['score'] ?? 0)) };
  return out;
};
function avgMatch(which) {
  const vals = validGoldens.map(g => which === 'ours' ? g.gmatch : g.smatch).filter(Boolean);
  const keys = ['h', 'v', 'copper', 'ports', 'orient'];
  const avg = {};
  for (const k of keys) avg[k] = vals.length ? mean(vals.map(v => v[k]).filter(x => typeof x === 'number')) : 0;
  avg.score = vals.length ? mean(vals.map(v => {
    const xs = keys.map(k => v[k]).filter(x => typeof x === 'number');
    return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
  })) : 0;
  return avg;
}
const ao = avgMatch('ours'), as = avgMatch('schem');
// kind+role orientation table (all two-pin parts across valid goldens)
// We recompute here over all valid goldens from stored mismatch info? Easier loop again through symbols:
const combo = new Map();
for (const g of validGoldens) {
  const gi = goldens.find(x => x.name === g.name);
  const rel = gi.golden.source.path;
  const src = loadSource(path.join(examples, rel));
  const projFile = path.join(work, slugOf(goldens.indexOf(gi), rel), 'schematizer', 'projection.json');
  const schemProj = JSON.parse(readFileSync(projFile, 'utf8'));
  const G = new Map(gi.golden.symbols.map(s => [s.id, s]));
  const P = new Map(src.proj.symbols.map(s => [s.id, s]));
  const S = new Map(schemProj.symbols.map(s => [s.id, s]));
  for (const id of G.keys()) {
    const gg = G.get(id), pp = P.get(id), ss = S.get(id);
    if (!gg || !pp || !ss || gg.pins.length !== 2 || pp.pins.length !== 2 || ss.pins.length !== 2) continue;
    const gV = vert(gg), pV = vert(pp), sV = vert(ss);
    const roles = partRoles(id, src, pp).slice().sort((a, b) => orderRole(a) - orderRole(b));
    const key = `${gg.kind || pp.kind}|${roles.join('–')}`;
    if (!combo.has(key)) combo.set(key, { kind: gg.kind || pp.kind, role: roles.join('–'), n: 0, gV: 0, oAgree: 0, sAgree: 0, schemOnly: 0 });
    const c = combo.get(key);
    c.n++; if (gV) c.gV++; if (pV === gV) c.oAgree++; if (sV === gV) c.sAgree++;
    if (sV === gV && pV !== gV) c.schemOnly++;
  }
}
const combos = [...combo.values()].sort((a, b) => (b.schemOnly - a.schemOnly) || (b.n - a.n));
// v aggregate by relative above/below kinds+roles
const vCombo = new Map();
for (const v of vMismatches) {
  const above = v.goldenRel === 'a above b' ? { id: v.a, kind: v.ka, role: v.ra } : { id: v.b, kind: v.kb, role: v.rb };
  const below = v.goldenRel === 'a above b' ? { id: v.b, kind: v.kb, role: v.rb } : { id: v.a, kind: v.ka, role: v.ra };
  const key = `${above.kind}(${above.role}) above ${below.kind}(${below.role})`;
  vCombo.set(key, (vCombo.get(key) || 0) + 1);
}
const vCombos = [...vCombo.entries()].sort((a, b) => b[1] - a[1]);

// ── markdown ───────────────────────────────────────────────────────────────
const L = [];
const P = (...xs) => L.push(...xs);
P('# Schematic baselines — orientation and vertical order (O3 follow-up)', '');
P(`Scope: the ${validGoldens.length} of 50 golden circuits where both our projection and schematizer produced a drawing (sample JSONL: \`${jsonl}\`; the review snapshot of 37 was taken before the last golden, school-miniorgan, finished writing). O3 is \`compareGolden\` from \`scripts/golden-compare.mjs\`; orientations are the horizontal/vertical axis of a two-terminal part, vertical order is \`sgn(y_b - y_a)\` with the 12 px level band.`, '');
P('## O3 means on the both-drew panel', '');
P('| engine | score | h | v | copper | ports | orient |');
P('|---|---:|---:|---:|---:|---:|---:|');
for (const [label, a] of [['ours', ao], ['schematizer', as]]) {
  P(`| ${label} | ${pct(a.score)} | ${pct(a.h)} | ${pct(a.v)} | ${pct(a.copper)} | ${pct(a.ports)} | ${pct(a.orient)} |`);
}
P('');
P('Per golden:', '');
P('| golden | stratum | O3 ours | h ours | v ours | orient ours | O3 schem | h schem | v schem | orient schem | two-pin orient mismatch (schem agrees, ours not) | v pairs (schem agrees, ours not) |');
P('|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
for (const g of validGoldens) {
  const o = g.gmatch || {}, s = g.smatch || {};
  P(`| \`${g.name}\` | ${g.stratum} | ${pct(g.oScore ?? 0)} | ${pct(o.h ?? 0)} | ${pct(o.v ?? 0)} | ${pct(o.orient ?? 0)} | ${pct(g.sScore ?? 0)} | ${pct(s.h ?? 0)} | ${pct(s.v ?? 0)} | ${pct(s.orient ?? 0)} | ${g.orientMismatchCount} | ${g.vMismatchCount} |`);
}
P('');

P('## Part orientation: kinds and roles', '');
const railMismatches = orientMismatches.filter(m => /GND|supply/.test(m.role)).length;
const railSignalMismatches = orientMismatches.filter(m => /GND|supply/.test(m.role) && !(/GND/.test(m.role) && /supply/.test(m.role))).length;
P(`There are ${orientMismatches.length} two-pin parts across ${new Set(orientMismatches.map(m => m.golden)).size} goldens where schematizer's vertical/horizontal axis matches the golden and ours does not. ${railMismatches} of them have at least one pin on GND/supply; ${railSignalMismatches} are rail-to-signal parts (the classic pull-up/pull-down/series-to-ground orientation). The gap is not spread evenly across kinds: the top rows below are the combinations to fix first.`, '');
P('A part is in this table when both engines drew it with two pins and the golden draws it with two pins. `golden V%` is the fraction the hand drawing stood upright (vertical); `ours agree%` / `schem agree%` are the fraction of those parts whose horizontal/vertical axis matches the golden; `schem agrees, ours not` is the n contributing to the O3 orient gap. Role is from the circuit nets on the part\'s two pins: `GND`, `supply`, `MCU pin`, `IC pin` (4+ pins), `3-pin part`, `2-pin part` or `open` (highest-priority non-open net category on that pin).', '');
P('| kind | role (pin1-side – pin2-side) | n | golden V% | ours agree% | schem agree% | schem agrees, ours not |');
P('|---|---|---:|---:|---:|---:|---:|');
for (const c of combos) {
  if (!c.schemOnly && c.sAgree === c.oAgree) continue;
  P(`| ${c.kind} | ${c.role} | ${c.n} | ${pct(c.gV / c.n)} | ${pct(c.oAgree / c.n)} | ${pct(c.sAgree / c.n)} | ${c.schemOnly} |`);
}
P('');
P('## Vertical order: pairs schematizer places as the golden does and we do not', '');
P('Pairs joined by a non-supply signal net with both parts drawn by both engines; only pairs whose golden order is strict (outside the 12 px level band) and where schematizer\'s above/below agrees with the golden while ours does not.', '');
P(`Total such pairs: **${vMismatches.length}** across ${validGoldens.filter(g => g.vMismatchCount > 0).length} goldens.`, '');
P('| golden | pair (above in golden → below in golden) | kind/role above | kind/role below | golden | ours | schematizer |');
P('|---|---|---|---|---|---|---|');
const signTxt = (s, a, b) => s === 0 ? 'level' : (s > 0 ? `${a} above ${b}` : `${b} above ${a}`);
for (const v of vMismatches) {
  const gTxt = v.goldenRel === 'a above b' ? `${v.a} above ${v.b}` : `${v.b} above ${v.a}`;
  const oTxt = signTxt(v.oursSign, v.a, v.b);
  const sTxt = signTxt(v.schemSign, v.a, v.b);
  const ra = `${v.ka}/${v.ra}`, rb = `${v.kb}/${v.rb}`;
  P(`| \`${v.golden}\` | ${gTxt} | ${ra} | ${rb} | ${gTxt} | ${oTxt} | ${sTxt} |`);
}
P('');
P('Aggregated above/below combinations:', '');
P('| above kind(role) → below kind(role) | count |');
P('|---|---:|');
for (const [k, n] of vCombos) P(`| ${k} | ${n} |`);
P('');

P('## Per-golden parts where schematizer orientation agrees with golden and ours does not', '');
for (const g of validGoldens) {
  const list = orientMismatches.filter(m => m.golden === g.name);
  if (!list.length) continue;
  P(`### ${g.name} (${list.length})`, '');
  P('| part | kind | role | golden rot | ours rot | schematizer rot |');
  P('|---|---|---|---:|---:|---:|');
  for (const m of list) {
    const gr = `${m.goldenRot}${m.goldenMirror ? ' '+m.goldenMirror : ''}`;
    const or = `${m.oursRot}${m.oursFlip ? ' '+m.oursFlip : ''}`;
    const sr = m.schemRot == null ? '—' : `${m.schemRot}${m.schemMirror ? ' mirror '+m.schemMirror : ''}`;
    P(`| \`${m.id}\` | ${m.kind} | ${m.role} | ${gr} | ${or} | ${sr} |`);
  }
  P('');
}

P('## How schematizer decides rotation (source reading)', '');
P('The engine separates **convention orientation** (which orientations are allowed at all) from **placement/tension orientation** (which of the allowed orientations is kept).', '');
P('- **Symbol pins carry directions.** In our adapter every left-side pin is emitted at 0° (`R`, wire leaves left) and every right-side pin at 180° (`L`, wire leaves right). `engine/loader.py` (`load_netlist`, `_make_part`) copies the pin orientation and the optional `symtx`; components with no `symtx` (ours) start at the identity transform. `engine/gen_schematic.py` (`preprocess_circuit.initialize`, `orient_conventionally`) converts pin angles to `R/L/U/D` and, when `symtx` is empty and the part has 1–44 pins, orients each part with `conventional_orientation()` from `engine/conventions.py`.', '');
P('- **`orientation_cost(part, tx)` / `best_orientations` (`engine/conventions.py`).** For each of the 8 transforms (4 rotations × mirror) it scores pins whose net is a supply/ground rail: `rail_dir(net)` is `UP` for a power net (`is_power_net_name`, or a power-symbol net) and `DOWN` for a ground/negative rail (`is_ground_net_name`, matching GND/AGND/PGND/VSS/VEE/-...). A pin whose wire exits the wrong way costs `RAIL_COST = 10` once (sideways) or twice (backwards), overlapping across pins; `INPUT`/`OUTPUT` pin functions add a smaller `FLOW_COST = 1` for right-flow, but our generic pins are `PASSIVE`, so in this baseline the dominant term is rail direction. Parts with more than `MAX_ROTATED_PINS = 3` pins add `SIDEWAYS_IC_COST = 1000` if turned 90°/270°, which keeps ICs upright. `best_orientations()` returns all transforms tied for the minimum cost; `conventional_orientation()` returns the first such transform in the rotation/mirror enumeration starting from the part\'s current transform.', '');
P('- **Why the baselines become upright.** A two-pin part with one pin on GND (or one on a supply rail) has a unique vertical orientation with the ground pin exiting downward (or the supply pin upward): both horizontal variants leave the rail pin sideway/backwards, and the opposite vertical variant leaves it backwards, so the rail-respecting upright transform wins. A part between two pure signal nets has `rail_dir = None` on both pins, so all 8 orientations cost 0 and the identity (horizontal) orientation is kept. A decoupling part between supply and GND has both pins pulling in opposite vertical directions; the matching upright or flipped-upright transform is the only zero-cost one. This is why schematizer\'s rotation correlates so strongly with the hand-drawn convention (vertical pull-up/pull-down/series-to-ground, horizontal signal-to-signal) while our projection currently only stands a two-lead part when `Stage 6b` finds a supply pin and a shared signal net of ≥3 pins, and only for non-generic art.', '');
P('- **Placement interaction.** `engine/preplace.py` (`find_satellites`, `attach_satellites`, `_spots`) fixes a two-pin part that hangs off one wired pin beside that pin; `_spots` ranks orientations by `orientation_cost(part, lin)` scaled by `SAT_CONVENTION_COST = 1.0` per grid step, so convention compliance is traded against wire length/bends. `engine/place.py` (`adjust_orientations`, `net_tension_dist`, `OrientationCosts`) later considers only transforms in each part\'s `allowed_txs` (the tied minimum-cost orientations from `best_orientations`) and picks the one minimizing net tension / label overlap: among the equally convention-compliant orientations it straightens wires and stacks parts to match connected pin positions. `symtx` in the generic netlist (we emit none) would lock a part\'s orientation via `part.orientation_locked` and bypass `orient_conventionally`.', '');
P('- **Relation to the golden.** The golden drawings follow the same human conventions: rail pins point to the power/ground glyphs, pull-ups/pull-downs and decoupling parts stand upright, two-terminal series parts align between their neighbours, and parts are stacked so signals flow across the sheet. Schematizer\'s convention cost is therefore not a trick or a golden lookup — it is the same drafting rule, encoded once in `conventions.py` and applied before force-directed placement.', '');

writeFileSync(outFile, L.join('\n') + '\n');
console.log(`wrote ${outFile}: ${validGoldens.length} goldens, ${orientMismatches.length} orientation mismatches, ${vMismatches.length} v mismatches`);
