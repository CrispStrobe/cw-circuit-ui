/**
 * Headless schematic rendering, and the symbol table it shares with the panel.
 *
 * The renderer exists so the schematic view is observable from a script: the
 * projection could previously only be judged by opening the app and looking,
 * which is no way to find out how it behaves across a thousand circuits.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { SYMBOLS, DRAWN_KINDS, ALIASES, shapeFor, mirrorPath, mirrorShape, placedShape, artCopper } from '../src/model/schematic-symbols.js';
import { opticalRoute } from '../src/model/schematic-optical.js';
import { renderSchematicSvgFromProjection, renderSchematicSvg, netsFromWires } from '../src/model/schematic-svg.js';
import { importEagle } from '../src/importers/eagle.js';

const HERE = import.meta.dirname;
const FIXTURE = readFileSync(join(HERE, 'fixtures', 'eagle-rc-diode.sch'), 'utf8');

describe('schematic symbol table', () => {
    test('every entry has drawable geometry', () => {
        for (const k of Object.keys(SYMBOLS)) {
            const s = SYMBOLS[k];
            assert.ok(Array.isArray(s.paths) && s.paths.length, `${k} has no paths`);
            for (const p of s.paths) {
                const d = typeof p === 'string' ? p : p.d;
                assert.match(d, /^[Mm]/, `${k}: a path must start with a move`);
            }
        }
    });

    test('the panel draws from the table, not its own switch', () => {
        // The earlier version of this test compared the panel's `case 'kind':`
        // labels against the table. Once the panel was unified onto shapeFor()
        // it had NO cases left, so that assertion passed vacuously -- a check
        // that could no longer fail. This one can: it fails if the panel
        // regrows a per-kind switch or stops importing the shared table.
        const panel = readFileSync(join(HERE, '..', 'src', 'components', 'SchematicPanel.jsx'), 'utf8');
        assert.match(panel, /import \{ shapeFor\b[^}]*\} from '\.\.\/model\/schematic-symbols\.js'/, 'panel must draw from the shared symbol table');
        // Power ports are drawn from the same table's portGlyph, never redrawn locally.
        assert.match(panel, /portGlyph\(label\)/, 'panel must draw power ports from the shared glyph');
        const cases = [...panel.matchAll(/case '([a-z0-9_]+)':/g)].map((m) => m[1]);
        assert.deepEqual(cases, [],
            `panel regrew a per-kind switch (${cases.join(', ')}) — artwork added there `
            + 'would be invisible to the headless renderer');
    });

    test('every advertised kind actually draws something', () => {
        // DRAWN_KINDS is what the CLI reports as "has a symbol". If a name is
        // listed but shapeFor returns nothing, the tally lies about coverage.
        for (const k of DRAWN_KINDS) {
            const art = shapeFor(k);
            assert.ok(art, `${k} is advertised as drawn but shapeFor returns null`);
            assert.ok(art.paths.length, `${k} resolves to a shape with no paths`);
        }
    });

    test('aliases resolve to the same artwork as their target', () => {
        for (const [alias, target] of Object.entries(ALIASES)) {
            assert.ok(SYMBOLS[target], `alias ${alias} -> ${target}, which is not a symbol`);
            assert.deepEqual(shapeFor(alias), shapeFor(target), `${alias} must draw as ${target}`);
        }
    });

    test('an NPN is distinguishable from a PNP', () => {
        // They drew the identical shape until the emitter arrowhead was added,
        // so a schematic could not say which part it held.
        assert.notDeepEqual(shapeFor('npn'), shapeFor('pnp'));
    });

    test('an AC source is a different symbol from a DC one', () => {
        const dc = shapeFor('vsource', { wave: 'dc' });
        const ac = shapeFor('vsource', { wave: 'sine' });
        assert.notDeepEqual(dc, ac, 'wave must select the circle-and-sine symbol');
        assert.equal((ac.circles || []).length, 1, 'AC source is drawn as a circle');
        assert.equal((dc.circles || []).length, 0, 'DC source is a cell stack, not a circle');
    });
});

describe('headless SVG', () => {
    test('wire and symbol clearances turn with the resistor in both directions', () => {
        for (const rot of [0, 90, 270]) {
            const r = {id: 'R', kind: 'resistor', x: 100, y: 100, rot, pins: []};
            const h = [{x: 65, y: 124}, {x: 135, y: 124}];
            const v = [{x: 78, y: 65}, {x: 78, y: 135}];
            const p = {width: 250, height: 250, symbols: [r,
                {...r, id: 'right', x: 148, rot: 0}, {...r, id: 'below', y: 148, rot: 90}],
                wires: [{netId: 'H', segments: [h]}, {netId: 'V', segments: [v]}]};
            const svg = renderSchematicSvgFromProjection(p);
            const hits = svg.wireSymbolCrossings.filter(c => c.symbol === r.id);
            assert.deepEqual(hits.map(c => c.netId), [rot ? 'H' : 'V']);
            assert.deepEqual(svg.symbolOverlaps, [['R', rot ? 'below' : 'right']]);
        }
    });

    const circ = importEagle(FIXTURE);
    const r = renderSchematicSvg({ parts: circ.parts, wires: circ.wires });

    test('produces a self-contained svg with real dimensions', () => {
        assert.match(r.svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
        assert.match(r.svg, /<\/svg>$/);
        assert.ok(r.width > 10 && r.height > 10, `degenerate canvas ${r.width}x${r.height}`);
    });

    test('draws every projected symbol', () => {
        // R, C, D as symbols; the fixture's gnd and vcc parts are drawn as
        // power ports on their nets (docs/SCHEMATIC-READABILITY-PLAN.md stage 1).
        assert.equal(r.symbols, 3);
        assert.equal(r.generic, 0, 'this fixture is all passives — none should fall back to a box');
    });

    test('reports WHICH kinds fell back to a box', () => {
        // The ranked version of this across a gallery is what tells you where
        // the viewer is actually incomplete.
        const withIc = renderSchematicSvg({
            parts: [...circ.parts, { id: 'U9', kind: 'some_unknown_ic', params: {} }],
            wires: circ.wires,
        });
        assert.ok(withIc.genericKinds.includes('some_unknown_ic')
            || withIc.generic === 0, 'an undrawn kind is either reported or not projected at all');
    });

    test('needs no DOM', () => {
        assert.equal(typeof globalThis.document, 'undefined',
            'if a DOM exists here the test proves nothing — this must run headless');
    });

    test('reports mechanical legibility invariants', () => {
        assert.deepEqual(r.wireSymbolCrossings, []);
        assert.deepEqual(r.symbolOverlaps, []);
    });
});

describe('nets from wires', () => {
    test('merges a star into one net', () => {
        const nets = netsFromWires([
            { from: 'A', fromTerminal: 'a', to: 'B', toTerminal: 'a' },
            { from: 'A', fromTerminal: 'a', to: 'C', toTerminal: 'a' },
        ]);
        assert.equal(nets.length, 1);
        assert.equal(nets[0].terminals.length, 3);
    });
    test('keeps unconnected groups apart', () => {
        assert.equal(netsFromWires([
            { from: 'A', fromTerminal: 'a', to: 'B', toTerminal: 'a' },
            { from: 'C', fromTerminal: 'a', to: 'D', toTerminal: 'a' },
        ]).length, 2);
    });
    test('never shorts distinct rails through object-valued board holes', () => {
        const nets = netsFromWires([
            { from: 'VCC', fromTerminal: 'vcc', to: { board: 'bb1', hole: 't+2' } },
            { from: 'GND', fromTerminal: 'gnd', to: { board: 'bb1', hole: 'b-2' } },
            { from: 'R1', fromTerminal: 'b', to: 'D1', toTerminal: 'anode' },
        ]);
        assert.equal(nets.length, 1);
        assert.deepEqual(nets[0].terminals, [
            { part: 'R1', terminal: 'b' }, { part: 'D1', terminal: 'anode' },
        ]);
    });
});

describe('mirrored placement (stage 4)', () => {
    const norm = (d) => d.trim().split(/[\s,]+/).map(x => (isNaN(+x) ? x : String(+x))).join(' ');
    test('every symbol path mirrors and mirrors back to itself', () => {
        for (const k of Object.keys(SYMBOLS)) {
            for (const p of SYMBOLS[k].paths) {
                const d = typeof p === 'string' ? p : p.d;
                assert.equal(norm(mirrorPath(mirrorPath(d))), norm(d), `${k}: ${d}`);
            }
        }
    });
    test('a mirrored LED puts its cathode bar on the other lead', () => {
        const xs = (art) => artCopper(art).filter(([a, b]) => a.x === b.x && Math.abs(a.y - b.y) === 16).map(([a]) => a.x);
        // the bar (x=8) and the triangle base (x=-8) are the two 16px verticals
        assert.deepEqual(xs(shapeFor('led')).sort(), [-8, 8]);
        const m = mirrorShape(shapeFor('led'));
        assert.ok(m.paths.some(p => (typeof p === 'string' ? p : p.d) === 'M -8 -8 L -8 8'), 'bar moved to x=-8');
        assert.deepEqual(placedShape({ kind: 'led', flipped: true }), m);
        assert.deepEqual(placedShape({ kind: 'led' }), shapeFor('led'));
    });
    test('both renderers draw a placed symbol through placedShape', () => {
        const panel = readFileSync(join(HERE, '..', 'src', 'components', 'SchematicPanel.jsx'), 'utf8');
        const svg = readFileSync(join(HERE, '..', 'src', 'model', 'schematic-svg.js'), 'utf8');
        for (const [name, src] of [['panel', panel], ['svg', svg]]) {
            assert.match(src, /const art = s\.generic \? null : placedShape\(s\);/, `${name} must honour s.flipped`);
        }
    });
});

describe('optical paths', () => {
    const from = {id: 'led', x: 70, y: 120, kind: 'led', pins: []};
    const to = {id: 'sensor', x: 370, y: 120, kind: 'phototransistor', pins: [], generic: true};
    const link = {id: 'light', from: from.id, to: to.id};
    const drawing = {width: 440, height: 240, symbols: [from, to], opticalLinks: [link]};

    test('a clear line of sight stays straight and nearby or missing ends draw nothing', () => {
        assert.equal(opticalRoute(drawing, link).shafts.length, 1);
        assert.equal(opticalRoute(drawing, {...link, to: 'absent'}), null);
        assert.equal(opticalRoute(drawing, {...link, to: from.id}), null);
    });

    test('a light arrow approaches the receiver clear of its electrical lead', () => {
        const receiver = {...to, pins: [{x: 340, y: 120}]};
        const p = {...drawing, symbols: [from, receiver]};
        const straight = opticalRoute(p, link, {noOpticalDetour: true});
        assert.deepEqual(straight.shafts[0].slice(2), [342, 120]);
        const {shafts, head} = opticalRoute(p, link);
        assert.equal(shafts.length, 2);
        for (const [, y1, , y2] of head) {
            assert.ok(Math.min(Math.abs(y1 - 120), Math.abs(y2 - 120)) > 6);
        }
    });

    test('an arrowhead clears a wire corner and the diagonal edge of a boxed sensor', () => {
        const wires = [{trunk: {x: 340, y1: 110, y2: 145}, stubs: []}];
        const bent = opticalRoute({...drawing, wires}, link);
        assert.equal(bent.shafts.length, 2);
        for (const [, y1, , y2] of bent.head) assert.ok(Math.max(y1, y2) < 108 || Math.min(y1, y2) > 147);

        const diagonal = {...drawing, symbols: [from, {...to, x: 190, y: 200}]};
        const arrow = opticalRoute(diagonal, link);
        assert.equal(arrow.shafts.length, 1);
        assert.ok(arrow.head.every(([x, y]) => x <= 162 || y <= 178));
    });

    test('a narrow gap between two rows keeps the lower light path clear of the upper one', () => {
        const symbols = [
            [288, 449, 'led'], [204, 99, 'phototransistor'],
            [288, 519, 'led'], [372, 309, 'phototransistor'],
            [372, 449, 'resistor'], [288, 309, 'resistor'],
        ].map(([x, y, kind], id) => ({id, x, y, kind, pins: []}));
        const p = {width: 600, height: 600, symbols};
        const upper = opticalRoute(p, {from: 0, to: 1});
        const lower = opticalRoute(p, {from: 2, to: 3});
        assert.equal(upper.shafts.length, 1);
        assert.equal(lower.shafts.length, 2);
        // The entire lower path stays to the right of the upper emitter.
        for (const [x1, , x2] of lower.shafts) assert.ok(Math.min(x1, x2) > symbols[0].x);
    });

    test('bend the light around a tall chip, keeping both legs dashed and the head at the receiver', () => {
        const p = {...drawing, symbols: [from, to,
            {id: 'chip', x: 220, y: 120, generic: true, pinsPerSide: 5, pins: []}]};
        const straight = opticalRoute(p, link, {noOpticalDetour: true});
        assert.deepEqual(straight.shafts, [[98, 120, 342, 120]]);
        for (const l of [link, {...link, from: to.id, to: from.id}]) {
            const {shafts, head} = opticalRoute(p, l);
            assert.equal(shafts.length, 2);
            assert.deepEqual(shafts[0].slice(2), shafts[1].slice(0, 2));
            assert.ok(Math.abs(shafts[0][3] - 120) > 52);
            assert.ok(head.every(h => h[0] === shafts[1][2] && h[1] === shafts[1][3]));
        }
        const {svg, wires} = renderSchematicSvgFromProjection(p);
        assert.equal(svg.match(/stroke-dasharray="5 3"/g).length, 2);
        assert.equal(wires, 0);
        const wall = {...p.symbols[2], pinsPerSide: 20};
        assert.deepEqual(opticalRoute({...p, symbols:[from, to, wall]}, link), straight);
    });
});
