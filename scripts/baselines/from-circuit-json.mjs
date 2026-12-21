#!/usr/bin/env node
/**
 * tscircuit circuit-json -> our projection shape (the scorer's input).
 *
 * Units: tscircuit schematic coordinates use its 0.2 unit pin grid (chip
 * pin_spacing = 0.2). We scale by 18 / 0.2 = 90 px/unit so one 0.2 pin pitch
 * becomes our 18 px.
 *
 * Mapped records:
 *   schematic_component -> symbol (center, ref, kind from our circuit)
 *   schematic_port      -> pin (center; source_port pin_number -> our pin)
 *   schematic_trace     -> wire edges (from/to), grouped by netId recovered
 *                          from which pins/ports the copper touches
 *   schematic_net_label -> our netLabels; rail_down/rail_up labels become
 *                          port labels; text position uses the label center
 *   schematic_text      -> symbol labelAt (reference text position)
 *
 * Usage: node scripts/baselines/from-circuit-json.mjs <circuit-json.json> --circuit <circuit.json> [--out FILE]
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSource, sourceMeta, netNames, recoverNets, groupWiresByNet, normalizeSheet } from './common.mjs';
import { safeSelectorName } from './to-tscircuit.mjs';

export const PX_PER_UNIT = 90; // 0.2 unit pin pitch -> 18 px

export function fromCircuitJson(cj, src) {
  const records = Array.isArray(cj) ? cj : JSON.parse(cj);
  const meta = sourceMeta(src);
  const names = netNames(meta);
  const scale = PX_PER_UNIT;

  // Map tscircuit's source_component names (sanitized ids) back to our ids.
  const bySafeName = new Map();
  for (const id of meta.symbols.keys()) bySafeName.set(safeSelectorName(id), id);

  const srcComp = new Map();
  const srcPort = new Map();
  for (const r of records) {
    if (r.type === 'source_component') srcComp.set(r.source_component_id, r);
    else if (r.type === 'source_port') srcPort.set(r.source_port_id, r);
  }
  const partOfSourceComp = (scid) => {
    const sc = srcComp.get(scid);
    if (!sc) return null;
    if (meta.symbols.has(sc.name)) return sc.name;
    const mapped = bySafeName.get(sc.name);
    if (mapped && meta.symbols.has(mapped)) return mapped;
    return null;
  };
  const partOfSourcePort = (spid) => {
    const sp = srcPort.get(spid);
    if (!sp) return null;
    return partOfSourceComp(sp.source_component_id);
  };

  const symbolsByTcId = new Map();
  const symbols = [];
  const rawPins = [];
  const textByTcComp = new Map();
  for (const r of records) {
    if (r.type !== 'schematic_text') continue;
    if (!r.schematic_component_id) continue;
    if (!textByTcComp.has(r.schematic_component_id)) textByTcComp.set(r.schematic_component_id, []);
    textByTcComp.get(r.schematic_component_id).push(r);
  }
  const compCenter = new Map();
  for (const r of records) {
    if (r.type !== 'schematic_component') continue;
    const partId = partOfSourceComp(r.source_component_id);
    const orig = partId ? meta.symbols.get(partId) : null;
    if (!partId) continue;
    const x = (r.center?.x ?? 0) * scale;
    const y = (r.center?.y ?? 0) * scale;
    const out = {
      id: partId,
      kind: orig?.kind || 'unknown',
      x, y,
      pins: [],
      generic: false,
    };
    const texts = textByTcComp.get(r.schematic_component_id) || [];
    // Reference is the non-empty text that matches the component name/id.
    const refText = texts.find(t => t.text && (t.text === partId || t.text === r.name ||
      t.text === safeSelectorName(partId))) ||
      texts.filter(t => t.text).at(-1);
    if (refText && refText.position) {
      out.label = refText.text;
      out.labelAt = {
        dx: refText.position.x * scale - x,
        dy: refText.position.y * scale - y,
      };
    } else {
      out.label = partId;
    }
    symbolsByTcId.set(r.schematic_component_id, { out, partId, orig, r });
    compCenter.set(r.schematic_component_id, { x, y });
    symbols.push(out);
  }

  const rawEdges = [];
  const rawJunctions = [];
  for (const r of records) {
    if (r.type === 'schematic_trace') {
      for (const e of r.edges || []) {
        const a = { x: e.from.x * scale, y: e.from.y * scale };
        const b = { x: e.to.x * scale, y: e.to.y * scale };
        rawEdges.push({ a, b });
      }
      for (const j of r.junctions || []) {
        if (Number.isFinite(j.x)) rawJunctions.push({ x: j.x * scale, y: j.y * scale });
      }
    }
  }

  // Pins
  for (const r of records) {
    if (r.type !== 'schematic_port') continue;
    const entry = symbolsByTcId.get(r.schematic_component_id);
    if (!entry) continue;
    const sp = srcPort.get(r.source_port_id);
    const pinNo = Number(sp?.pin_number ?? r.pin_number ?? 0);
    const displayName = r.display_pin_label ?? sp?.name ?? '';
    const origPin = entry.orig?.byIndex.get(pinNo - 1) || entry.orig?.byName.get(displayName);
    const netId = origPin ? origPin.netId : null;
    const x = (r.center?.x ?? 0) * scale;
    const y = (r.center?.y ?? 0) * scale;
    const side = ['left', 'right', 'top', 'bottom'].includes(r.side_of_component)
      ? r.side_of_component
      : (['left', 'right', 'top', 'bottom'].includes(r.facing_direction) ? r.facing_direction : 'right');
    const pin = { name: displayName || origPin?.name || `pin${pinNo}`, x, y, netId, side };
    entry.out.pins.push(pin);
    rawPins.push({ x, y, netId });
  }
  // Ensure pins are in our original pin order if tscircuit emitted them in a
  // different order (scoreSchematic does not depend on order, but stable output helps).
  for (const entry of symbolsByTcId.values()) {
    if (!entry.orig) continue;
    const byName = new Map(entry.out.pins.map(p => [p.name, p]));
    const ordered = entry.orig.pins.map(p => byName.get(p.name)).filter(Boolean);
    if (ordered.length === entry.out.pins.length) entry.out.pins = ordered;
  }

  // Labels
  const rawLabels = [];
  for (const r of records) {
    if (r.type !== 'schematic_net_label') continue;
    const gx = (r.anchor_position?.x ?? r.center?.x ?? 0) * scale;
    const gy = (r.anchor_position?.y ?? r.center?.y ?? 0) * scale;
    const cx = (r.center?.x ?? r.anchor_position?.x ?? 0) * scale;
    const cy = (r.center?.y ?? r.anchor_position?.y ?? 0) * scale;
    rawLabels.push({
      text: String(r.text ?? ''),
      gx, gy,
      x: cx, y: cy, anchor: 'middle',
      x1: gx, y1: gy, x2: gx, y2: gy,
      symbolName: r.symbol_name,
      sourceNetId: r.source_net_id,
    });
  }

  const fallbackText = new Map();
  const addFallback = (text, netId) => {
    if (!text) return;
    if (!fallbackText.has(text)) fallbackText.set(text, netId);
    else if (fallbackText.get(text) !== netId) fallbackText.set(text, null);
  };
  for (const [netId, name] of names) addFallback(name, netId);
  for (const [netId, p] of meta.portByNet) addFallback(p.text, netId);
  for (const [k, v] of [...fallbackText]) if (v == null) fallbackText.delete(k);

  const rec = recoverNets({ pins: rawPins, segments: rawEdges, labels: rawLabels, fallbackText });
  const wires = groupWiresByNet(rawEdges.map((e, i) => ({ ...e, netId: rec.segNet[i] })));
  const junctions = rawJunctions.map((j, i) => {
    let netId = null;
    for (let k = 0; k < rawEdges.length; k++) {
      const e = rawEdges[k];
      const on = j.x >= Math.min(e.a.x, e.b.x) - 0.5 && j.x <= Math.max(e.a.x, e.b.x) + 0.5 &&
        j.y >= Math.min(e.a.y, e.b.y) - 0.5 && j.y <= Math.max(e.a.y, e.b.y) + 0.5;
      if (on) { netId = rec.segNet[k]; break; }
    }
    return { x: j.x, y: j.y, netId };
  });

  const netLabels = rawLabels.map(l => {
    const netId = l.resolvedNetId || fallbackText.get(l.text) || null;
    let port;
    if (l.symbolName === 'rail_down') port = 'gnd';
    else if (l.symbolName === 'rail_up') port = 'vcc';
    else if (netId && meta.portByNet.has(netId)) port = meta.portByNet.get(netId).port;
    return {
      netId, text: l.text,
      x1: l.x1, y1: l.y1, x2: l.x2, y2: l.y2,
      x: l.x, y: l.y, anchor: l.anchor,
      ...(port ? { port } : {}),
    };
  });

  return normalizeSheet({ symbols, wires, netLabels, junctions }, 20);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const file = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--circuit' && args[i - 1] !== '--out');
  if (!file) throw new Error('usage: node scripts/baselines/from-circuit-json.mjs <circuit-json.json> --circuit <circuit.json> [--out FILE]');
  const ci = args.indexOf('--circuit');
  if (ci < 0) throw new Error('--circuit <circuit.json> is required');
  const circuit = args[ci + 1];
  const oi = args.indexOf('--out');
  const out = oi >= 0 ? args[oi + 1] : file.replace(/\.json$/, '.projection.json');
  const src = loadSource(circuit);
  const proj = fromCircuitJson(JSON.parse(readFileSync(file, 'utf8')), src);
  writeFileSync(out, JSON.stringify(proj, null, 1));
  console.log(`wrote ${out}: ${proj.symbols.length} symbols, ${proj.wires.length} wire nets, ${proj.netLabels.length} labels`);
}
