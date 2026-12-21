#!/usr/bin/env node
/**
 * schematizer's .kicad_sch -> our projection shape (the scorer's input).
 *
 * Coordinates: KiCad symbol-local and sheet coordinates are millimetres. We
 * scale by 18 / 2.54 = 7.0866 px/mm so one 100 mil pin pitch is our 18 px.
 *
 * What is recovered from the drawing:
 *  - every ordinary symbol instance (ref, kind from our circuit, pin positions
 *    from the embedded lib_symbols definitions and instance transform);
 *  - every wire polyline and junction;
 *  - KiCad power symbols (power:GND, power:VCC, ...) become our port net
 *    labels, because a power symbol is the KiCad dialect of our power port;
 *  - each pin's netId comes from our circuit's projection (part id + pin name),
 *    and each wire gets the netId of the pin/port/label it touches in GEOMETRY.
 *  - reference text positions are carried as labelAt so our scorer's
 *    text-vs-copper classes see approximately where KiCad puts the ref.
 *
 * Usage: node scripts/baselines/from-kicad-sch.mjs <file.kicad_sch> [--circuit FILE] [--out FILE]
 *        (--circuit is the original circuit JSON; required unless --meta is used)
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSource, sourceMeta, netNames, recoverNets, groupWiresByNet, normalizeSheet } from './common.mjs';

export const PX_PER_MM = 18 / 2.54;

// ── tiny KiCad S-expression reader ───────────────────────────────────────
export function parseSexp(text) {
  let i = 0;
  const n = text.length;
  const ws = () => { while (i < n && /\s/.test(text[i])) i++; };
  function read() {
    ws();
    if (i >= n) return null;
    if (text[i] === '(') {
      i++;
      const list = [];
      for (;;) {
        ws();
        if (i >= n) throw new Error('unclosed s-expression');
        if (text[i] === ')') { i++; return list; }
        const v = read();
        if (v !== null) list.push(v);
      }
    }
    if (text[i] === ')') return null;
    if (text[i] === '"') {
      i++;
      let out = '';
      while (i < n) {
        const ch = text[i++];
        if (ch === '\\') {
          const nx = text[i++];
          out += nx === 'n' ? '\n' : nx === 't' ? '\t' : nx === 'r' ? '\r' : nx;
        } else if (ch === '"') break;
        else out += ch;
      }
      return out;
    }
    let start = i;
    while (i < n && !/[\s()]/.test(text[i])) i++;
    return text.slice(start, i);
  }
  const out = [];
  for (;;) {
    ws();
    if (i >= n) break;
    out.push(read());
  }
  return out[0];
}

const head = (n) => (Array.isArray(n) && typeof n[0] === 'string' ? n[0] : null);
const kids = (n, h) => (Array.isArray(n) ? n.filter(c => head(c) === h) : []);
const kid = (n, h) => kids(n, h)[0] || null;
const nums = (n, start = 1) => (Array.isArray(n) ? n.slice(start).map(Number) : []);
const atomNum = (v) => Number(v);

function libPins(libSym) {
  const pins = [];
  const walk = (node) => {
    if (!Array.isArray(node)) return;
    if (head(node) === 'pin') {
      const at = kid(node, 'at');
      if (at) {
        const nameNode = kid(node, 'name');
        const numNode = kid(node, 'number');
        pins.push({
          name: nameNode ? String(nameNode[1]) : '',
          num: numNode ? String(numNode[1]) : '',
          x: atomNum(at[1]), y: atomNum(at[2]), angle: atomNum(at[3] ?? 0),
        });
      }
    }
    for (const c of node) if (Array.isArray(c)) walk(c);
  };
  walk(libSym);
  return pins;
}

/** KiCad symbol local mm (Y-up) -> sheet mm (Y-down), same transform as schematizer. */
export function kicadPinPos(ox, oy, angleDeg, mirror, lx, ly) {
  let x = lx, y = -ly;
  const theta = -angleDeg * Math.PI / 180;
  const c = Math.cos(theta), s = Math.sin(theta);
  let rx = x * c - y * s;
  let ry = x * s + y * c;
  if (mirror === 'x') ry = -ry;
  else if (mirror === 'y') rx = -rx;
  return { x: ox + rx, y: oy + ry };
}

function propMap(node) {
  const out = new Map();
  for (const p of kids(node, 'property')) {
    const at = kid(p, 'at');
    const eff = kid(p, 'effects');
    const justify = eff ? kid(eff, 'justify') : null;
    out.set(String(p[1]), {
      value: String(p[2] ?? ''),
      x: at ? atomNum(at[1]) : null, y: at ? atomNum(at[2]) : null,
      angle: at ? atomNum(at[3] ?? 0) : 0,
      justify: justify ? String(justify[1]) : null,
      hide: eff ? kids(eff, 'hide').length > 0 : false,
    });
  }
  return out;
}

function labelAnchor(justify, angle = 0) {
  // KiCad global/local label text placement; approximate horizontal anchoring.
  const r = ((angle % 360) + 360) % 360;
  if (r === 90 || r === 270) return 'middle';
  if (r === 180) return 'end';
  if (justify === 'right') return 'end';
  if (justify === 'left' || justify == null) return 'start';
  return 'middle';
}

export function fromKicadSch(text, src) {
  const root = parseSexp(text);
  if (!root || head(root) !== 'kicad_sch') throw new Error('not a kicad_sch file');
  const meta = sourceMeta(src);
  const names = netNames(meta);

  // Embedded symbol definitions (our generic boxes + KiCad power symbols).
  const lib = new Map();
  const libSymbols = kid(root, 'lib_symbols');
  if (libSymbols) {
    for (const s of kids(libSymbols, 'symbol')) {
      lib.set(String(s[1]), libPins(s));
    }
  }

  // Raw geometry in sheet mm, then scaled to px.
  const scale = PX_PER_MM;
  const rawSymbols = [];   // ordinary symbols
  const rawPins = [];      // every pin (ordinary) for geometry net recovery
  const rawEdges = [];     // wire edges in px
  const rawJunctions = [];
  const rawLabelLike = []; // labels + power symbols, resolved later

  for (const node of kids(root, 'symbol')) {
    const libId = kid(node, 'lib_id')?.[1] ?? '';
    const at = nums(kid(node, 'at'));
    const [ox, oy] = at;
    const angle = at[2] ?? 0;
    const mirror = kid(node, 'mirror')?.[1] ?? null;
    const props = propMap(node);
    const ref = props.get('Reference')?.value ?? '';
    const isPower = libId.startsWith('power:') || ref.startsWith('#PWR');
    const pins = lib.get(libId) || [];
    if (isPower) {
      const netName = props.get('Value')?.value || libId.split(':')[1] || '';
      const lp = pins[0] || { x: 0, y: 0 };
      const cp = kicadPinPos(ox, oy, angle, mirror, lp.x, lp.y);
      const vp = props.get('Value');
      const conn = { x: cp.x * scale, y: cp.y * scale };
      const textPos = vp && Number.isFinite(vp.x) && Number.isFinite(vp.y)
        ? { x: vp.x * scale, y: vp.y * scale } : conn;
      const entry = {
        kind: 'power', text: netName, portNet: true,
        gx: conn.x, gy: conn.y,
        x: textPos.x, y: textPos.y,
        anchor: labelAnchor(vp?.justify, 0),
        x1: conn.x, y1: conn.y, x2: conn.x, y2: conn.y,
      };
      rawLabelLike.push(entry);
      continue;
    }
    const orig = meta.symbols.get(ref);
    const kind = orig?.kind || 'unknown';
    const symPins = [];
    for (const lp of pins) {
      const p = kicadPinPos(ox, oy, angle, mirror, lp.x, lp.y);
      const px = p.x * scale, py = p.y * scale;
      const origPin = orig?.byName.get(lp.name) || orig?.byIndex.get(Number(lp.num) - 1);
      const netId = origPin ? origPin.netId : null;
      const side = Math.abs(px - ox * scale) < 1e-6 ? (py < oy * scale ? 'top' : 'bottom')
        : (px < ox * scale ? 'left' : 'right');
      symPins.push({ name: lp.name, x: px, y: py, netId, side });
      rawPins.push({ x: px, y: py, netId });
    }
    const refProp = props.get('Reference');
    const originX = ox * scale, originY = oy * scale;
    const labelAt = refProp && Number.isFinite(refProp.x) && Number.isFinite(refProp.y)
      ? { dx: refProp.x * scale - originX, dy: refProp.y * scale - originY } : undefined;
    rawSymbols.push({
      id: ref, kind, x: originX, y: originY,
      pins: symPins, generic: false,
      label: ref, ...(labelAt ? { labelAt } : {}),
    });
  }

  for (const w of kids(root, 'wire')) {
    const pts = kid(w, 'pts');
    if (!pts) continue;
    const xys = kids(pts, 'xy').map(xy => ({ x: Number(xy[1]) * scale, y: Number(xy[2]) * scale }));
    for (let i = 0; i + 1 < xys.length; i++) rawEdges.push({ a: xys[i], b: xys[i + 1] });
  }
  for (const j of kids(root, 'junction')) {
    const at = nums(kid(j, 'at'));
    if (Number.isFinite(at[0])) rawJunctions.push({ x: at[0] * scale, y: at[1] * scale });
  }
  for (const l of [...kids(root, 'global_label'), ...kids(root, 'label'), ...kids(root, 'hierarchical_label')]) {
    const at = nums(kid(l, 'at'));
    if (!Number.isFinite(at[0])) continue;
    const eff = kid(l, 'effects');
    const justify = eff ? kid(eff, 'justify')?.[1] : null;
    const angle = at[2] ?? 0;
    const anchor = labelAnchor(justify, angle);
    const conn = { x: at[0] * scale, y: at[1] * scale };
    const entry = {
      kind: 'label', text: String(l[1]),
      gx: conn.x, gy: conn.y,
      x: conn.x, y: conn.y, anchor,
      x1: conn.x, y1: conn.y, x2: conn.x, y2: conn.y,
    };
    rawLabelLike.push(entry);
  }

  // Text fallback only after geometry fails.
  const fallbackText = new Map();
  const addFallback = (text, netId) => {
    if (!text) return;
    if (!fallbackText.has(text)) fallbackText.set(text, netId);
    else if (fallbackText.get(text) !== netId) fallbackText.set(text, null);
  };
  for (const [netId, name] of names) addFallback(name, netId);
  for (const [netId, p] of meta.portByNet) addFallback(p.text, netId);
  for (const [k, v] of [...fallbackText]) if (v == null) fallbackText.delete(k);

  const labelsForGeom = rawLabelLike;
  const rec = recoverNets({
    pins: rawPins, segments: rawEdges, labels: labelsForGeom,
    fallbackText,
  });
  // Any ordinary pin that fell back to ordinal needs its net contribution too.
  // (already added from corrected rawPins only if netId present; rebuild if needed)

  const wires = groupWiresByNet(rawEdges.map((e, i) => ({ ...e, netId: rec.segNet[i] })));
  const junctions = rawJunctions.map((j, i) => {
    // nearest wire's netId, for completeness
    let netId = null;
    for (let k = 0; k < rawEdges.length; k++) {
      const e = rawEdges[k];
      const on = (j.x >= Math.min(e.a.x, e.b.x) - 0.5 && j.x <= Math.max(e.a.x, e.b.x) + 0.5 &&
        j.y >= Math.min(e.a.y, e.b.y) - 0.5 && j.y <= Math.max(e.a.y, e.b.y) + 0.5);
      if (on) { netId = rec.segNet[k]; break; }
    }
    return { x: j.x, y: j.y, netId };
  });
  const netLabels = rawLabelLike.map(l => {
    const netId = l.resolvedNetId || fallbackText.get(l.text) || null;
    let port = undefined;
    if (l.kind === 'power') {
      port = meta.portByNet.get(netId)?.port || (/^gnd/i.test(l.text) ? 'gnd' : 'vcc');
    }
    return {
      netId, text: l.text,
      x1: l.x1, y1: l.y1, x2: l.x2, y2: l.y2,
      x: l.x, y: l.y, anchor: l.anchor || 'middle',
      ...(port ? { port } : {}),
    };
  });

  return normalizeSheet({
    symbols: rawSymbols, wires, netLabels, junctions,
  }, 20);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const file = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--out' && args[i - 1] !== '--circuit');
  if (!file) throw new Error('usage: node scripts/baselines/from-kicad-sch.mjs <file.kicad_sch> --circuit <circuit.json> [--out FILE]');
  const ci = args.indexOf('--circuit');
  if (ci < 0) throw new Error('--circuit <circuit.json> is required');
  const circuit = args[ci + 1];
  const oi = args.indexOf('--out');
  const out = oi >= 0 ? args[oi + 1] : file.replace(/\.kicad_sch$/, '.projection.json');
  const src = loadSource(circuit);
  const proj = fromKicadSch(readFileSync(file, 'utf8'), src);
  writeFileSync(out, JSON.stringify(proj, null, 1));
  console.log(`wrote ${out}: ${proj.symbols.length} symbols, ${proj.wires.length} wire nets, ${proj.netLabels.length} labels`);
}
