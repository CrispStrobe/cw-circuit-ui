/**
 * Test setup — inject the engine from the local cw-board copy.
 *
 * Every test file must import this before importing any model module.
 */

import { setEngine } from '../src/engine.js';
import { BoardImpl } from 'cw-board/board.js';
import { inferNetlist, checkWiring } from 'cw-board/infer-netlist.js';
import { getDevice } from 'cw-board/devices.js';
import { registerAllDevices } from 'cw-board/register-all.js';
import { getMaxCurrent, PORT_LIMITS } from 'cw-board/current-ratings.js';
import { registerSidecar } from '../src/model/parts-registry.js';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

// getDevice mirrors what main.jsx and lite inject: cw-board is the
// authority for terminal names. A test harness that omits it tests a
// configuration no host actually runs.
registerAllDevices();
setEngine({ BoardImpl, inferNetlist, checkWiring, getMaxCurrent, PORT_LIMITS, getDevice });

// Load sidecars into the parts registry.
// Prefer vendored copies (src/parts-data/) — same data, no sibling dependency.
// Fall back to bw-parts checkout if vendored dir is empty/missing.
const here = path.dirname(fileURLToPath(import.meta.url));
const vendoredDir = path.join(here, '../src/parts-data');
const bwPartsDir = path.join(here, '../../bw-parts/parts');
const dataDir = existsSync(vendoredDir) && readdirSync(vendoredDir).some(f => f.endsWith('.json'))
  ? vendoredDir : bwPartsDir;
if (existsSync(dataDir)) {
  for (const f of readdirSync(dataDir).filter(f => f.endsWith('.json'))) {
    try {
      const sc = JSON.parse(readFileSync(path.join(dataDir, f), 'utf-8'));
      if (sc.kind && sc.terminals) registerSidecar(sc);
    } catch { /* skip malformed */ }
  }
}

// Under `node --test`, every projection is cached on disk, keyed by the
// projection code and its inputs: five test files draw the whole corpus, each
// in its own process, and a drawing is deterministic (schematic-baselines
// checks that with the cache off). SCHEMATIC_CACHE=0 turns it off; scripts
// (gates, probes) run without it, so their timings and counts stay honest.
if (process.env.NODE_TEST_CONTEXT && process.env.SCHEMATIC_CACHE !== '0') {
  const { createHash } = await import('node:crypto');
  const { serialize, deserialize } = await import('node:v8');
  const { mkdirSync, writeFileSync, renameSync, statSync } = await import('node:fs');
  const os = await import('node:os');
  const { setProjectionCache } = await import('../src/model/schematic-projection.js');
  const modelDir = path.join(here, '../src/model');
  const code = createHash('sha1');
  const walk = (d) => { for (const f of readdirSync(d).sort()) { const p = path.join(d, f);
    if (statSync(p).isDirectory()) walk(p); else if (/\.(js|mjs|json)$/.test(f)) code.update(f).update(readFileSync(p)); } };
  walk(modelDir);
  const dir = path.join(os.tmpdir(), 'cw-schematic-cache', code.digest('hex').slice(0, 16));
  mkdirSync(dir, { recursive: true });
  const file = (key) => path.join(dir, createHash('sha1').update(key).digest('hex') + '.bin');
  setProjectionCache({
    get(key) {
      if (process.env.SCHEMATIC_CACHE === '0') return null;
      try {
        const { r, layoutOpts } = deserialize(readFileSync(file(key)));
        if (layoutOpts !== undefined) Object.defineProperty(r, '_layoutOpts', { value: layoutOpts, enumerable: false, configurable: true });
        return r;
      } catch { return null; }
    },
    set(key, r) {
      if (process.env.SCHEMATIC_CACHE === '0') return;
      try {
        const f = file(key), tmp = `${f}.${process.pid}.tmp`;
        writeFileSync(tmp, serialize({ r, layoutOpts: r._layoutOpts }));
        renameSync(tmp, f);
      } catch { /* a full disk only costs the speed-up */ }
    },
  });
}
