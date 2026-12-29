import './_setup.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Circuit } from '../src/model/circuit.js';
import { projectSchematic } from '../src/model/schematic-projection.js';
import { renderSchematicSvgFromProjection } from '../src/model/schematic-svg.js';
import { importKicadSch } from '../src/importers/kicad-sch.js';
import { checkSchematicSvg } from '../scripts/schematic-svg-readback.mjs';

const line = (a, b, c, d) => `<line x1="${a}" y1="${b}" x2="${c}" y2="${d}"/>`;
const dot = '<circle cx="100" cy="100" r="2.4"/>';
const wire = (...segments) => '<g stroke="black">' + segments.join('') + '</g>';
const tag = (x, y, text) => `<g>${line(x,y,x+8,y)}<text x="${x+10}" y="${y}">${text}</text></g>`;

// Deliberately put unrelated spans in the same group and connected ones
// in separate groups. Only the marks on the page count.
function read(ink, groups, points = [[50,100], [150,100], [100,50], [100,150]]) {
  const parts = points.map((_, i) => ({id: String(i), kind: 'test'}));
  const symbols = points.map(([x, y], i) => ({id: String(i), x, y, pins: [{name: 'p', x, y}]}));
  const resolvedNets = groups.map(ids => ({terminals: ids.map(i => ({part: String(i), terminal: 'P'}))}));
  const bodies = symbols.map(({x,y}) =>
    `<g transform="translate(${x} ${y})"><path d="M 0 0 L 1 1"/><text x="0" y="0"></text></g>`).join('');
  return checkSchematicSvg(`<svg>${ink}${bodies}</svg>`, {parts, symbols, resolvedNets}).errors;
}

test('X crossings need a dot, T contacts and collinear overlaps conduct', () => {
  const cross = wire(line(50,100,150,100), line(100,50,100,150));
  const apart = [[0,1],[2,3]], together = [[0,1,2,3]];
  assert.deepEqual(read(cross, apart), []);
  assert.match(read(cross + dot, apart).join(), /short/);
  assert.match(read(cross, together).join(), /open/);
  assert.deepEqual(read(cross + dot, together), []);
  const tee = wire(line(50,100,110,100), line(100,50,100,100));
  assert.deepEqual(read(tee + wire(line(105,100,150,100)), [[0,1,2]]), []);
  assert.match(read(tee + wire(line(111,100,150,100)), [[0,1,2]]).join(), /open/);
  assert.match(read(tee, [[0,2]], [[50,100],[75,100],[100,50]]).join(), /short/);
});

test('labels join by printed text, optical arrows conduct nothing', () => {
  const a = tag(50,100,'A&amp;B'), b = tag(150,100,'A&amp;B');
  assert.deepEqual(read(a + b, [[0,1]]), []);
  assert.match(read(a + b.replace('A&amp;B', 'C'), [[0,1]]).join(), /open/);
  const optical = wire(line(50,100,150,100).replace('/>', ' stroke-dasharray="5 3"/>'));
  assert.match(read(optical, [[0,1]]).join(), /open/);
});

test('missing chip lead, pin legend and whole pin fail separately', () => {
  const symbols = [50,150].map((x,i) => ({id: 'U1' + i, part: 'U1', kind: 'generic_ic',
    x, y: 80, generic: true, label: 'U1' + i,
    pins: [{x: x+30, y:80, name: 'pin' + i, display: 'A', side: 'right'}]}));
  const {svg} = renderSchematicSvgFromProjection({symbols, width: 220, height: 150,
    wires: [{segments: [[{x:80,y:80},{x:180,y:80}]]}]});
  const data = {symbols, parts: [{id:'U1', kind:'generic_ic'}],
    resolvedNets: [{terminals: [0,1].map(i => ({part:'U1', terminal:'pin' + i}))}]};
  const check = s => checkSchematicSvg(s, data).errors.join();
  assert.equal(check(svg), '');
  assert.match(check(svg.replace(/<path [^>]+>/, '')), /missing lead/);
  assert.match(check(svg.replace('>A<', '>Z<')), /wrong pin legend/);
  symbols[0].pins = [];
  assert.match(check(svg), /missing pin/);
});

test('real KiCad import through saved SVG without pin net IDs, including unnamed ground', () => {
  const {parts, wires} = importKicadSch(readFileSync(new URL('./fixtures/kicad-divider.kicad_sch', import.meta.url), 'utf8'));
  const c = Circuit.fromJSON({parts, wires});
  const p = projectSchematic(c.parts, c.resolvedNets);
  const {svg} = renderSchematicSvgFromProjection(p, {dark: true});
  const symbols = JSON.parse(JSON.stringify(p.symbols, (k,v) => k === 'netId' ? undefined : v));
  const data = {parts:c.parts, resolvedNets:c.resolvedNets, symbols};
  const result = checkSchematicSvg(svg, data);
  assert.ok(result.connected >= 4);
  assert.deepEqual(result.errors, []);
  assert.ok(checkSchematicSvg(svg.replace(/<g><line .*?<\/g>/g, ''), data).errors.length);
  assert.match(checkSchematicSvg(svg.replace(/<g transform=.*?<\/g>/, ''), data).errors.join(), /missing symbol/);
});

test('fractional symbol origins preserve exact translated lead endpoints', () => {
  const x = 248.6;
  const symbols = [{id:'R', label:'R', x, y:80, pins:[{name:'b', x:278.6, y:80}]}];
  const check = end => checkSchematicSvg(
    `<g transform="translate(${x} 80)"><path d="M 0 0 L ${end} 0"/><text x="0" y="-24">R</text></g>`,
    {symbols, parts:[], resolvedNets:[]}).errors;
  assert.deepEqual(check(30), []);
  assert.match(check(29.999).join(), /missing lead/);
});

function relayDrawing(names, layout = {}) {
  const parts = [{id:'K', kind:'relay', terminals:names},
    ...names.map(id => ({id, kind:'resistor', terminals:['a', 'b']}))];
  const resolvedNets = names.map(name => ({id:'net-' + name,
    terminals:[{part:'K', terminal:name}, {part:name, terminal:'a'}]}));
  const p = projectSchematic(parts, resolvedNets, {layout});
  const relay = p.symbols.find(s => s.id === 'K');
  const {svg} = renderSchematicSvgFromProjection(p);
  assert.deepEqual(checkSchematicSvg(svg, {parts, resolvedNets, symbols:p.symbols}).errors, []);
  return {relay, svg};
}

test('relay winding stays opposite the contacts, including when flipped with either throw open', () => {
  for (const names of [['no','coil_b','com','coil_a'], ['nc','COIL_A','coil_b','com']]) {
    const faces = new Set();
    for (const toggleFlip of [[], ['K']]) {
      const {relay, svg} = relayDrawing(names, {toggleFlip});
      assert.equal(relay.generic, false);
      const dir = relay.flipped ? -1 : 1;
      faces.add(dir);
      // The arm starts at common and touches the upper (NC) throw at rest.
      assert.ok(svg.includes(`M ${30*dir} 0 L ${5*dir} 0 L ${14*dir} -14`));
      const at = {coil_a:[-30,-9], coil_b:[-30,9], no:[30,14], nc:[30,-14], com:[30,0]};
      assert.equal(relay.pins.length, names.length);
      for (const pin of relay.pins) {
        const [x,y] = at[pin.name.toLowerCase()];
        assert.deepEqual([pin.x,pin.y], [relay.x + dir*x,relay.y + y]);
      }
    }
    assert.equal(faces.size, 2);
  }
});

test('fully wired, coil-only and unfamiliar relay connections retain a pin-labelled box', () => {
  for (const names of [['coil_a','coil_b'], ['coil_a','coil_b','com','no','aux'],
    ['com','coil_a','no','nc','coil_b']]) {
    assert.equal(relayDrawing(names).relay.generic, true);
  }
  assert.equal(relayDrawing(['coil_a','coil_b','com','no'], {noRelayArt:true}).relay.generic, true);
});

test('independently translated pin and lead agree within rounding error only', () => {
  // Night Light positions the potentiometer and its left pin separately.
  const x = 137.39999999999998;
  const symbols = [{id:'pot', label:'pot', x, y:97, pins:[{name:'a', x:107.39999999999999, y:97}]}];
  const check = end => checkSchematicSvg(
    `<g transform="translate(${symbols[0].x} 97)"><path d="M 0 0 L ${end} 0"/><text x="0" y="-24">pot</text></g>`,
    {symbols, parts:[], resolvedNets:[]}).errors;
  assert.deepEqual(check(-30), []);
  assert.match(check(-29.99999999).join(), /missing lead/);
  // A mirrored relay-bank lead was translated twice before export.
  symbols[0].x = 392.8000000000002;
  symbols[0].pins[0].x = 422.8000000000004;
  assert.deepEqual(check(30), []);
  assert.match(check(30.00000001).join(), /missing lead/);
});
