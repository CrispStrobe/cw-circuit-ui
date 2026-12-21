/**
 * Generic chips (2026-12-21 ruling): a KiCad symbol no mapping rule knows
 * imports as a schematic-only `generic_ic` with the file's own pins, instead
 * of failing the board. It draws and exports; the engine never sees it.
 */
import './_setup.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Circuit, GENERIC_IC } from '../src/model/circuit.js';
import { projectSchematic } from '../src/model/schematic-projection.js';
import { importKicadSch } from '../src/importers/kicad-sch.js';
import { genericChipFor } from '../src/importers/kicad-common.js';
import { importKicadNetlist } from '../src/importers/kicad-netlist.js';
import { importKicadLegacy } from '../src/importers/kicad-legacy.js';
import { readFileSync } from 'node:fs';
import { renderSchematicSvg } from '../src/model/schematic-svg.js';
import { captionText } from '../src/model/schematic-symbols.js';

// A one-sheet KiCad 6 schematic: a resistor R1 whose pin 1 meets pin 3 (SDA)
// of a symbol from a library we have no rule for.
const SHEET = `(kicad_sch (version 20211123) (generator eeschema)
  (lib_symbols
    (symbol "Device:R" (pin_names (offset 0)) (in_bom yes) (on_board yes)
      (symbol "R_1_1"
        (pin passive line (at 0 3.81 270) (length 1.27) (name "~" (effects (font (size 1.27 1.27)))) (number "1" (effects (font (size 1.27 1.27)))))
        (pin passive line (at 0 -3.81 90) (length 1.27) (name "~" (effects (font (size 1.27 1.27)))) (number "2" (effects (font (size 1.27 1.27)))))))
    (symbol "Vendor:MYSTERY8" (in_bom yes) (on_board yes)
      (symbol "MYSTERY8_1_1"
        (pin power_in line (at -7.62 2.54 0) (length 2.54) (name "VDD" (effects (font (size 1.27 1.27)))) (number "1" (effects (font (size 1.27 1.27)))))
        (pin power_in line (at -7.62 0 0) (length 2.54) (name "GND" (effects (font (size 1.27 1.27)))) (number "2" (effects (font (size 1.27 1.27)))))
        (pin bidirectional line (at 7.62 2.54 180) (length 2.54) (name "SDA" (effects (font (size 1.27 1.27)))) (number "3" (effects (font (size 1.27 1.27)))))
        (pin input line (at 7.62 0 180) (length 2.54) (name "~{RESET}" (effects (font (size 1.27 1.27)))) (number "4" (effects (font (size 1.27 1.27)))))
        (pin power_in line (at -7.62 -2.54 0) (length 2.54) (name "GND" (effects (font (size 1.27 1.27)))) (number "5" (effects (font (size 1.27 1.27))))))))
  (symbol (lib_id "Vendor:MYSTERY8") (at 100 100 0) (unit 1)
    (property "Reference" "U1" (id 0) (at 100 90 0))
    (property "Value" "MYSTERY8" (id 1) (at 100 110 0)))
  (symbol (lib_id "Device:R") (at 107.62 93.65 0) (unit 1)
    (property "Reference" "R1" (id 0) (at 110 93 0))
    (property "Value" "10k" (id 1) (at 110 95 0)))
)`;

test('genericChipFor names terminals from the pins and keeps them unique', () => {
  const g = genericChipFor([
    { num: '1', name: 'VDD' }, { num: '2', name: 'GND' }, { num: '3', name: '~{RESET}' },
    { num: '4', name: '~' }, { num: '5', name: 'GND' }, { num: '6', name: 'PA0/ADC' },
  ]);
  assert.equal(g.kind, GENERIC_IC);
  assert.deepEqual(g.params.pins.map(p => p.t), ['vdd', 'gnd', 'reset_n', 'p4', 'gnd_5', 'pa0_adc']);
  assert.equal(g.terminalOf.get('5'), 'gnd_5');
  assert.equal(genericChipFor([]), null);
});

test('an unknown KiCad symbol imports as a generic chip, not as unmapped', () => {
  const r = importKicadSch(SHEET);
  assert.deepEqual(r.unmapped, []);
  assert.deepEqual(r.generic.map(g => g.ref), ['U1']);
  const u1 = r.parts.find(p => p.id === 'U1');
  assert.equal(u1.kind, GENERIC_IC);
  assert.equal(u1.params.symbol, 'Vendor:MYSTERY8');
  assert.deepEqual(u1.params.pins.map(p => p.t), ['vdd', 'gnd', 'sda', 'reset_n', 'gnd_5']);
  assert.match(r.warnings.join('\n'), /U1 \(Vendor:MYSTERY8.*not simulated/);
  // R1's pin 1 lands on U1's SDA pin: the importer wired them
  const c = Circuit.fromJSON({ parts: r.parts, wires: r.wires });
  const sda = c.resolvedNets.find(n => n.terminals.some(t => t.part === 'U1' && t.terminal === 'sda'));
  assert.ok(sda, 'U1.sda is on a net');
  assert.ok(sda.terminals.some(t => t.part === 'R1'), 'and R1 is on it');
});

test('the circuit gives a generic chip its own terminals', () => {
  const c = Circuit.fromJSON({ parts: [
    { id: 'u1', kind: GENERIC_IC, params: { pins: [{ t: 'vdd', num: '1', name: 'VDD' }, { t: 'out', num: '2', name: 'OUT' }] }, x: 0, y: 0 },
  ], wires: [] });
  assert.deepEqual(c.parts[0].terminals, ['vdd', 'out']);
});

test('the engine never sees a generic chip; the rest of the circuit still solves', () => {
  const warns = [];
  const ow = console.warn; console.warn = (...a) => warns.push(a.join(' '));
  let c;
  try {
    c = Circuit.fromJSON({ parts: [
      { id: 'v1', kind: 'vcc', params: { volts: 5 }, x: 0, y: 0 },
      { id: 'r1', kind: 'resistor', params: { ohms: 1000 }, x: 0, y: 0 },
      { id: 'r2', kind: 'resistor', params: { ohms: 1000 }, x: 0, y: 0 },
      { id: 'g1', kind: 'gnd', params: {}, x: 0, y: 0 },
      { id: 'u1', kind: GENERIC_IC, params: { pins: [{ t: 'in', num: '1', name: 'IN' }, { t: 'gnd', num: '2', name: 'GND' }] }, x: 0, y: 0 },
    ], wires: [
      { id: 'w1', from: { part: 'v1', terminal: 'vcc' }, to: { part: 'r1', terminal: 'a' } },
      { id: 'w2', from: { part: 'r1', terminal: 'b' }, to: { part: 'r2', terminal: 'a' } },
      { id: 'w3', from: { part: 'r2', terminal: 'b' }, to: { part: 'g1', terminal: 'gnd' } },
      { id: 'w4', from: { part: 'r1', terminal: 'b' }, to: { part: 'u1', terminal: 'in' } },
      { id: 'w5', from: { part: 'u1', terminal: 'gnd' }, to: { part: 'g1', terminal: 'gnd' } },
    ] });
    c.advanceTo(1_000_000n);
  } finally { console.warn = ow; }
  assert.deepEqual(warns.filter(w => /u1|generic_ic|Unknown part kind/.test(w)), [], 'no engine complaint about the chip');
  const mid = c.wires.find(w => w.id === 'w2').netId;
  assert.ok(Math.abs(c.nodeVoltage(mid) - 2.5) < 0.05, `divider mid ${c.nodeVoltage(mid)} V: the chip loads nothing`);
  // ... while the nets the schematic and exporters read still hold its pins
  const net = c.resolvedNets.find(n => n.terminals.some(t => t.part === 'u1' && t.terminal === 'in'));
  assert.ok(net && net.terminals.some(t => t.part === 'r1'), 'u1.in stays on the divider net');
});

test('the schematic draws a generic chip as a box with its wired pins', () => {
  const r = importKicadSch(SHEET);
  const c = Circuit.fromJSON({ parts: r.parts, wires: r.wires });
  const proj = projectSchematic(c.parts, c.resolvedNets);
  const u1 = proj.symbols.find(s => s.id === 'U1');
  assert.ok(u1, 'U1 is drawn');
  assert.ok(u1.generic, 'as a generic box');
  // as for every chip, the drawing shows the pins that are wired (here SDA)
  const sda = u1.pins.find(p => (p.name ?? p.id) === 'sda');
  assert.ok(sda && sda.netId, 'the wired SDA pin is drawn on its net');
  const r1 = proj.symbols.find(s => s.id === 'R1');
  assert.ok(r1.pins.some(p => p.netId === sda.netId), 'and joins R1 there');
});

test('a generic box is captioned with the part, not with generic_ic', () => {
  assert.equal(captionText('generic_ic', { _value: 'STM32F405RGTx', symbol: 'MCU_ST:STM32F405RGTx' }), 'STM32F405RGTx');
  assert.equal(captionText('generic_ic', { symbol: 'Device:Crystal_GND24' }), 'Crystal_GND24');
  assert.equal(captionText('generic_ic', {}), 'generic_ic', 'nothing better to say');
  assert.equal(captionText('char_lcd', { _value: 'HD44780' }), 'char_lcd', 'known kinds keep their kind');
  const r = importKicadSch(SHEET.replace('(property "Value" "MYSTERY8"', '(property "Value" "MX-8A"'));
  const { svg } = renderSchematicSvg({ parts: r.parts, wires: r.wires });
  assert.match(svg, />MX-8A</, 'the exported drawing names the chip by its value');
  assert.doesNotMatch(svg, />generic_ic</);
});

test('a generic chip survives KiCad (sheet and netlist) and EAGLE export and re-import with its pins', async () => {
  const { CIRCUIT_EXPORTS, runExport } = await import('../src/model/exporters/registry.js');
  const { importCircuit } = await import('../src/importers/index.js');
  const { terminalsForKind } = await import('../src/model/circuit.js');
  const c = Circuit.fromJSON({ parts: [
    { id: 'r1', kind: 'resistor', params: { ohms: 1000 }, x: 0, y: 0 },
    { id: 'g1', kind: 'gnd', params: {}, x: 0, y: 0 },
    { id: 'u1', kind: GENERIC_IC, params: { pins: [{ t: 'sda', num: '1', name: 'SDA' }, { t: 'gnd', num: '2', name: 'GND' }] }, x: 0, y: 0 },
  ], wires: [
    { id: 'w1', from: { part: 'u1', terminal: 'sda' }, to: { part: 'r1', terminal: 'a' } },
    { id: 'w2', from: { part: 'u1', terminal: 'gnd' }, to: { part: 'g1', terminal: 'gnd' } },
    { id: 'w3', from: { part: 'r1', terminal: 'b' }, to: { part: 'g1', terminal: 'gnd' } },
  ] });
  for (const [fmt, importer] of [['kicad-sch', 'kicad-sch'], ['eagle', 'eagle'], ['kicad-net', 'kicad-netlist']]) {
    // bare: the format's own vocabulary, no identity sidecar to lean on
    const { files } = await runExport(CIRCUIT_EXPORTS.find(e => e.id === fmt), { circuit: c, terminalsForKind, noSidecar: true });
    const back = importCircuit(importer, files[0].text, {});
    const u1 = back.parts.find(p => p.id === 'u1');
    assert.equal(u1?.kind, GENERIC_IC, `${fmt}: kind`);
    assert.deepEqual(u1.params.pins.map(p => p.t).sort(), ['gnd', 'sda'], `${fmt}: pins`);
    const b = Circuit.fromJSON({ parts: back.parts, wires: back.wires });
    const sda = b.resolvedNets.find(n => n.terminals.some(t => t.part === 'u1' && t.terminal === 'sda'));
    assert.ok(sda?.terminals.some(t => t.part === 'r1'), `${fmt}: u1.sda still meets r1`);
  }
});

test('Circuit Check says a generic chip is not simulated', async () => {
  const { runDrc } = await import('../src/model/drc.js');
  const c = Circuit.fromJSON({ parts: [
    { id: 'u1', kind: GENERIC_IC, params: { symbol: 'Vendor:X', pins: [{ t: 'a', num: '1', name: 'A' }] }, x: 0, y: 0 },
    { id: 'r1', kind: 'resistor', params: { ohms: 1000 }, x: 0, y: 0 },
  ], wires: [{ id: 'w1', from: { part: 'u1', terminal: 'a' }, to: { part: 'r1', terminal: 'a' } }] });
  const found = runDrc(c, c.board).filter(w => w.rule === 'generic-chip-not-simulated');
  assert.equal(found.length, 1);
  assert.equal(found[0].partId, 'u1');
  assert.equal(found[0].severity, 'info');
  assert.match(found[0].explanation, /Vendor:X/);
});

test('a KiCad NETLIST imports an unknown chip as generic, with the pins its nets name', () => {
  const r = importKicadNetlist(`(export (version "E")
    (components
      (comp (ref "U1") (value "MX-8A") (libsource (lib "Vendor") (part "MYSTERY8")))
      (comp (ref "R1") (value "10k") (libsource (lib "Device") (part "R"))))
    (nets
      (net (code "1") (name "SDA") (node (ref "U1") (pin "3") (pinfunction "SDA")) (node (ref "R1") (pin "1")))
      (net (code "2") (name "/RST") (node (ref "U1") (pin "4") (pinfunction "~{RESET}")) (node (ref "R1") (pin "2")))))`);
  assert.deepEqual(r.unmapped, []);
  const u1 = r.parts.find(p => p.id === 'u1');
  assert.equal(u1.kind, GENERIC_IC);
  assert.deepEqual(u1.params.pins.map(p => p.t), ['sda', 'reset_n']);
  assert.equal(u1.params._value, 'MX-8A');
  assert.ok(r.wires.some(w => w.from === 'u1' && w.fromTerminal === 'reset_n' && w.to === 'r1'));
});

test('a legacy KiCad sheet imports an unknown chip as generic, with its library pins', () => {
  const F = new URL('./fixtures/', import.meta.url);
  const lib = readFileSync(new URL('kicad-legacy-divider.lib', F), 'utf8') + `
DEF MYSTERY3 U 0 40 Y Y 1 F N
DRAW
X SDA 1 0 0 100 L 50 50 1 1 B
X ~RESET 2 0 -100 100 L 50 50 1 1 I
X GND 3 0 -200 100 L 50 50 1 1 W
ENDDRAW
ENDDEF
`;
  // U1's SDA pin end sits on R1's top pin (2000, 1350).
  const sch = readFileSync(new URL('kicad-legacy-divider.sch', F), 'utf8').replace('$EndSCHEMATC', `$Comp
L MYSTERY3 U1
U 1 1 00000009
P 2000 1350
F 0 "U1" H 2000 1450 50  0000 C CNN
F 1 "MX-3" H 2000 1250 50  0000 C CNN
	1    2000 1350
	1    0    0    -1
$EndComp
$EndSCHEMATC`);
  const r = importKicadLegacy(sch, { lib });
  const u1 = r.parts.find(p => p.id === 'U1');
  assert.equal(u1.kind, GENERIC_IC);
  assert.deepEqual(u1.params.pins.map(p => p.t), ['sda', 'reset_n', 'gnd'], 'legacy ~RESET is active-low too');
  assert.ok(r.wires.some(w => [w.from, w.to].includes('U1') && [w.fromTerminal, w.toTerminal].includes('sda')),
    'and its SDA pin joins R1');
  assert.ok(!r.unmapped.some(u => u.ref === 'U1'));
});
