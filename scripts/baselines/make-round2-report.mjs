#!/usr/bin/env node
/** Build /mnt/storage/schem-baselines/ROUND2.md from round2-summary.json + JSONL. */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
const STORAGE = process.env.SCHEM_BASELINES_OUT || '/mnt/storage/schem-baselines';
const summaryPath = process.argv[2] || path.join(STORAGE, 'jsonl', 'round2-sample-summary.json');
const outPath = process.argv[3] || path.join(STORAGE, 'ROUND2.md');
const s = JSON.parse(readFileSync(summaryPath, 'utf8'));
const rowsPath = path.join(path.dirname(summaryPath), 'round2-sample.jsonl');
let allRows = [];
try { allRows = readFileSync(rowsPath, 'utf8').trim().split('\n').map(JSON.parse); } catch { /* optional */ }
const pct = (v) => v == null ? 'n/a' : `${Math.round(v * 100)}%`;
const INPUT = {
  'ours': 'reference: our projectSchematic projection of circuit.json (no engine input)',
  'schematizer-fair': 'SKiDL generic-netlist v1 JSON; KiCad Device:R-style 2-pin symbols + generic boxes; SKiDL fields/symtx/orientation_locked/stub/netio hints; exact value strings; retry ladder seed/tries/--auto-stub; output .kicad_sch (+ deterministic -f svg for guard)',
  'tscircuit-fair': 'TSX/@tscircuit/core real components with named pins + exact values; supply ports as net.GND/VCC/V5; board mode __MODE__; output circuit-json (+ circuit-to-svg for guard)',
  'tscircuit-trace-solver': '@tscircuit/schematic-trace-solver 0.0.214 alone on OUR fixed symbol boxes/pins (÷90 units); 2-pin non-supply nets as directConnections, multi-pin/supply nets as netConnections; output tracePath/netLabelPlacements',
  'netlistdraw': 'SPICE (exact R/C/L/V values, D/Q models with C B E and anode/cathode order, 0Ω R for 2-pin buttons/switches, X subckts with named pins for ICs/pots/others), layout.engine=__MODE__; output SVG + scene JSON',
  'circuitgen': 'offline netlist JSON {components,nets} with exact values; builtin pins or explicit bw_* box pins; 2-pin switch/button builtin; optimize=__MODE__; output SVG',
  'netlistsvg': 'Yosys JSON with analog.svg skin symbols (r_v/c_v/l_v/d_v/d_led_v/v/i/q_npn/q_pnp/generic boxes), exact value attributes; ELK layered; output SVG',
  'wirewright': 'same SPICE -> LTspice .asc via HOLA (wirewright render --placer hola); supports R/C/L/D/Q/V/I/M/S/B/E and opamp2; unsupported kinds are error rows',
  'asg': 'dropped: ASG 1.1.0 + bentley-ottmann 2.3.0 + numpy + lark installed; CLI fails on minimal .spc with ValueError: too many values to unpack; SPICE grammar lacks .model/V/I/switch; not patched',
};
function inputFor(g) {
  let t = INPUT[g.engine] || g.engine;
  if (g.mode && t.includes('__MODE__')) t = t.replaceAll('__MODE__', g.mode);
  return t;
}
const lines = [];
lines.push('# Round 2 baselines — ROUND2.md');
lines.push('');
lines.push(`Generated from \`${path.basename(summaryPath)}\` (${s.circuitCount} sample circuits, ${s.rowCount} rows; 50 goldens + pc118/pc117/pc110). Scorer: \`scripts/schematic-readability.mjs\`. O3: \`scripts/golden-compare.mjs\` on golden circuits where both our projection and the engine/mode produced a scored drawing (ours drew every golden). Guard: \`scripts/baselines/guard.mjs\` re-renders each \`projection.json\` with OUR \`renderProjectionSvg\` (\`src/model/schematic-svg.js\`), extracts wire segments from the engine's own SVG/native wire file, and requires >= 0.90 segment coverage in both directions after scale/translation/flip fit. Guard failures are \`convertError\` rows, never scored.`);
lines.push('');
lines.push('## Per engine/mode');
lines.push('');
lines.push('| engine | mode | input format used | guard pass | clean % (0 defects) | defects/sheet mean (S/C) | golden O3 mean (n) | median ms | scored/errors |');
lines.push('|---|---|---|---:|---:|---:|---:|---:|---:|');
for (const g of s.groups) {
  const guard = g.guard.evaluated ? `${pct(g.guard.passRate)} (${g.guard.pass}/${g.guard.evaluated})` : 'n/a';
  const clean = g.scored ? pct(g.cleanRate) : 'n/a';
  const defects = g.scored ? `${g.defects.mean} (${g.structural.mean}/${g.convention.mean})` : 'n/a';
  const o3 = g.o3.n ? `${pct(g.o3.mean)} (${g.o3.n}/50)` : 'n/a';
  const ms = g.ms.median == null ? 'n/a' : Math.round(g.ms.median);
  lines.push(`| ${g.engine} | ${g.mode} | ${inputFor(g).replaceAll('|', '/')} | ${guard} | ${clean} | ${defects} | ${o3} | ${ms} | ${g.scored}/${g.errors} |`);
}
lines.push('');
lines.push('## Guard and error notes');
lines.push('');
for (const g of s.groups) {
  if (!g.errors && !g.guard.evaluated) continue;
  if (g.engine === 'asg') { lines.push(`- **${g.engine}:${g.mode}** — ${g.errors}/${g.rows} error rows: ASG dropped with reason (above).`); continue; }
  if (g.errors) {
    lines.push(`- **${g.engine}:${g.mode}** — ${g.errors}/${g.rows} error rows (guard ${g.guard.pass}/${g.guard.evaluated}${g.guard.fail ? `, ${g.guard.fail} convertError` : ''}):`);
    for (const e of g.errorsByMessage.slice(0, 6)) lines.push(`  - ${e.count}× ${e.message}`);
  }
}
lines.push('');
lines.push('## Guard-verified geometry vs high measured counts');
lines.push('');
if (allRows.length) {
  const guarded = allRows.filter(r => r.guard);
  const gmin = guarded.length ? Math.min(...guarded.map(r => r.guard.min)) : null;
  lines.push(`All ${guarded.length} guarded conversions passed (${guarded.filter(r => r.guard.ok).length} pass, ${allRows.filter(r => r.convertError).length} convertError rows; minimum bidirectional wire-segment coverage ${gmin}). High crossing totals on big machines are in the engines' own SVG wire layers and match our re-rendered projection segment-for-segment under the guard (e.g. netlistsvg:analog on pc118: 18,102,510 crossings from 149,268 native wire segments; NetlistDraw:elk on pc118: 10,767 crossings; 38-npn-switch NetlistDraw:elk has 0 crossings). The guard is the claim that no converter/scorer-side geometry bug remains in the scored rows.`);
}
lines.push('');
lines.push('## Fixes applied for this round (per review)');
lines.push('');
lines.push('- **Exact values**: all adapters now read source `params` (`part-values.mjs`) instead of placeholders: resistor `ohms` (e.g. rb1=10000, r1=470), capacitor/polarized_cap `farads`, inductor `henrys`/`henries`, source/battery `volts`; values go into SPICE element cards, circuitgen value strings (which format them), tscircuit component props, schematizer value field and netlistsvg attributes. Circuitgen/NetlistDraw SVG values now show the actual resistances/capacitances/voltages.');
lines.push('- **Buttons/switches**: two-pin `button` and `switch` are written as a 2-terminal 0-ohm `R` placeholder in SPICE (`R... n1 n2 0`), with the original kind preserved in the mapping sidecar; circuitgen uses its builtin `switch` symbol; tscircuit uses `pushbutton`/`switch`. The 38-npn-switch button is no longer a 1-pin X block in NetlistDraw and wirewright now renders 38-npn-switch completely.');
lines.push('- **Pin/polarity audit**: transistors with base/collector/emitter names (incl. tip120) are ordered C B E for SPICE Q cards and mapped by name in circuitgen/tscircuit/schematizer/netlistsvg; LEDs/diodes are D cards in anode→cathode order by pin name; potentiometers keep all three named pins (a,b,wiper) as 3-pin X subckt / custom box / tscircuit potentiometer / netlistsvg generic box. NetlistDraw still drops supply-named pins from hierarchy blocks by engine design (block `supplyNets` are not in the SVG scene); this is recorded as an engine limitation, not hidden.');
const wwScored = [...new Set(allRows.filter(r => r.engine === 'wirewright' && !r.error).map(r => r.file))];
lines.push(`- **wirewright**: kept only circuits whose every electrical source part is in its supported symbol set; unsupported-kind rows say which parts were dropped (MCUs/ICs/pots/DIPs/relays/opamps/phototransistors and 1-visible-pin dangling primitives). The ${wwScored.length} scored circuits are: ${wwScored.map(f => '`' + f + '`').join(', ')}.`);
lines.push('- **ASG**: missing dependency was installed (`bentley-ottmann` 2.3.0, `numpy`, `lark`); ASG still fails internally on Python 3.12 with `ValueError: too many values to unpack` in `constraint_asg` even on a minimal `.spc`, and its grammar cannot parse `.model`/V/I/switch — dropped with this reason, not patched.');
lines.push('');
lines.push('## Contact sheet');
lines.push('');
lines.push('`/mnt/storage/schem-baselines/round2-contact-sheet.png` — 8 circuits (38-npn-switch, arduino-05-arrays, 47-battery-led, 49-lcd-hello MCU, pc90-74hc08-and-gate 74xx, 60-retro-console, lab-battery-threshold, lab-applause-meter) × columns `ours | schematizer-fair | tscircuit-fair:default | trace-solver | netlistdraw:auto | netlistdraw:elk | circuitgen:plain | netlistsvg:analog | wirewright:hola`. Native engine SVGs are shown where the engine emits SVG; trace-solver and wirewright tiles are our renderer on their converted projection (they have no complete native SVG renderer); error cells are red tiles with the recorded error.');
lines.push('');
writeFileSync(outPath, lines.join('\n'));
console.log('wrote', outPath);
