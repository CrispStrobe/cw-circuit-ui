/**
 * Save drawings plus the identity key required by schematic-svg-readback.
 * Keep these pairs in a fresh private directory. No source paths, raw
 * components, expected wire geometry or projected net IDs in the key.
 *
 * node scripts/check-schematic-exports.mjs OUT FILE.kicad_sch [FILE.json ...]
 * node scripts/schematic-svg-readback.mjs OUT/*.svg
 */
import '../test/_setup.js';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { importKicadSch } from '../src/importers/kicad-sch.js';
import { Circuit, resetIds } from '../src/model/circuit.js';
import { projectSchematic } from '../src/model/schematic-projection.js';
import { renderSchematicSvgFromProjection } from '../src/model/schematic-svg.js';
import { checkSchematicSvg } from './schematic-svg-readback.mjs';

const [out, ...files] = process.argv.slice(2);
if (!files.length) throw Error('Expected an output directory and one or more KiCad sheets or circuit JSON files');
mkdirSync(out);
for (const [i, file] of files.entries()) {
  resetIds();
  const text = readFileSync(file, 'utf8');
  const data = file.endsWith('.kicad_sch') ? importKicadSch(text) : JSON.parse(text);
  if (!data.parts?.length) throw Error('No parts on sheet ' + i);
  const c = Circuit.fromJSON(data);
  const p = projectSchematic(c.parts, c.resolvedNets);
  const {svg} = renderSchematicSvgFromProjection(p);
  const key = {
    parts: c.parts.map(({id, kind}) => ({id, kind})),
    resolvedNets: c.resolvedNets.map(({terminals}) => ({terminals})),
    symbols: p.symbols.map(({id, part, x, y, label, pins}) => ({id, part, x, y, label,
      pins: pins.map(({name, display, x, y}) => ({name, display, x, y}))})),
  };
  const path = join(out, String(i));
  writeFileSync(path + '.svg', svg);
  writeFileSync(path + '.json', JSON.stringify(key));
  const result = checkSchematicSvg(readFileSync(path + '.svg', 'utf8'), JSON.parse(readFileSync(path + '.json', 'utf8')));
  console.log(JSON.stringify({i, parts: c.parts.length, unmapped: data.unmapped?.length, generic: data.generic?.length, ...result}));
  if (result.errors.length) process.exitCode = 1;
}
