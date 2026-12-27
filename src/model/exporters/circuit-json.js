/**
 * tscircuit Circuit JSON exporter.
 *
 * Emits a top-level JSON array of typed elements:
 *   source_component / source_port / source_net / source_trace
 * and, unless `{ schematic: false }`, schematic_component / schematic_port /
 * schematic_trace / schematic_net_label elements translated from OUR
 * projection (`projectSchematic(parts, resolvedNets)`), so tscircuit renders
 * the same layout the app draws.
 *
 * A multi-unit chip the app draws per unit (stage 11t: U1A, U1B, the rest
 * box U1P) is one source_component with all its source_ports, and one
 * schematic_component per unit, each pointing at that source_component;
 * every unit's schematic_ports point at the chip's own source_ports (the
 * projection gives unit pins the chip's terminal names back).
 *
 * Electrical truth comes from `extractNetlist(circuit)` — i.e. from
 * `resolvedNets`, including connections made through breadboard strips —
 * never from re-deriving nets out of raw wires.
 *
 * Everything that cannot be represented is reported by name:
 *   - structural parts (breadboard/header/jumper) dissolved into nets
 *   - vcc/gnd parts become source_net elements (is_power / is_ground)
 *   - kinds mapped to a different ftype (photoresistor, zener, RGB LED…)
 *   - kinds with no ftype at all, exported as simple_chip with all ports
 *   - parameters that have no Circuit JSON field
 *
 * @module
 */

import { extractNetlist } from '../netlist.js';
import { projectSchematic } from '../schematic-projection.js';
import { KIND_TO_CIRCUIT_JSON, KIND_IDENTITY_FIELD } from '../circuit-json-mapping.js';

const INFRASTRUCTURE = new Set([
  'breadboard', 'breadboard_full', 'breadboard_half', 'breadboard_mini',
  'header', 'jumper',
]);
const RAIL_KINDS = new Set(['vcc', 'gnd']);

// Our projection uses pixels (pins 60px apart, rows ~18px); Circuit JSON
// schematic coordinates are millimetre-like. Scale the whole drawing by one
// constant so every relative distance (and therefore the layout) is kept.
const SCHEMATIC_SCALE = 0.05;
const PIN_HALF = 30;
const PIN_PITCH = 18;

function uniquePush(arr, value) {
  if (!arr.includes(value)) arr.push(value);
}

function terminalsForExport(part, partId, netlistNets) {
  const out = [];
  const seen = new Set();
  const add = (t) => {
    if (t == null) return;
    const s = String(t);
    if (!s || seen.has(s)) return;
    seen.add(s);
    out.push(s);
  };
  for (const t of (part?.terminals || [])) add(t);
  // Terminals that only exist through breadboard seats / resolved nets.
  for (const net of netlistNets) {
    for (const node of net.nodes) if (node.partId === partId) add(node.pin);
  }
  return out;
}

function projectionSegments(route) {
  if (Array.isArray(route.segments)) return route.segments;
  const segs = [];
  if (route.trunk) {
    segs.push([{ x: route.trunk.x, y: route.trunk.y1 }, { x: route.trunk.x, y: route.trunk.y2 }]);
  }
  for (const stub of (route.stubs || [])) segs.push(stub);
  return segs;
}

const samePoint = (a, b) => Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6;

/**
 * circuit-to-svg renders one schematic_trace as a single SVG path whose
 * edges must chain end-to-end (each edge.from = previous edge.to). Split the
 * projection's segments into oriented polyline chains so nothing is dropped.
 */
function routeChains(route) {
  const units = [];
  for (const seg of projectionSegments(route)) {
    for (let i = 0; i + 1 < seg.length; i++) {
      if (samePoint(seg[i], seg[i + 1])) continue;
      units.push({ a: seg[i], b: seg[i + 1] });
    }
  }
  const used = new Array(units.length).fill(false);
  const degree = new Map();
  const key = (p) => `${p.x.toFixed(4)},${p.y.toFixed(4)}`;
  for (const u of units) {
    degree.set(key(u.a), (degree.get(key(u.a)) || 0) + 1);
    degree.set(key(u.b), (degree.get(key(u.b)) || 0) + 1);
  }
  const chains = [];
  for (let i = 0; i < units.length; i++) {
    if (used[i]) continue;
    used[i] = true;
    const chain = [units[i].a, units[i].b];
    for (;;) {
      const end = chain[chain.length - 1];
      let extended = false;
      for (let j = 0; j < units.length; j++) {
        if (used[j]) continue;
        if (samePoint(units[j].a, end)) {
          used[j] = true;
          chain.push(units[j].b);
          extended = true;
          break;
        }
        if (samePoint(units[j].b, end)) {
          used[j] = true;
          chain.push(units[j].a);
          extended = true;
          break;
        }
      }
      if (!extended) break;
    }
    chains.push(chain);
  }
  return chains;
}

function anchorSideForLabel(label) {
  const dx = (label.x2 ?? label.x) - (label.x1 ?? label.x);
  const dy = (label.y2 ?? label.y) - (label.y1 ?? label.y);
  if (Math.abs(dx) >= Math.abs(dy)) return dx < 0 ? 'left' : 'right';
  return dy < 0 ? 'top' : 'bottom';
}

const SIDE_TO_FACING = { left: 'left', right: 'right', top: 'up', bottom: 'down' };

/**
 * @param {import('../circuit.js').Circuit} circuit — a live Circuit with
 *   `resolvedNets` (or a plain object carrying parts/resolvedNets).
 * @param {{ schematic?: boolean }} [opts] — schematic projection defaults on.
 * @returns {{ text: string, report: object }}
 */
export function toCircuitJson(circuit, opts = {}) {
  const schematic = opts.schematic !== false;
  const netlist = extractNetlist(circuit);
  const elements = [];
  const report = {
    components: 0,
    ports: 0,
    nets: 0,
    traces: 0,
    rails: [],
    skipped: [],
    lossy: [],
    paramLossy: [],
    kindsWithoutEquivalent: [],
    droppedParams: {},
    schematic: null,
  };

  const circuitParts = Array.isArray(circuit.parts) ? circuit.parts : [];
  const circuitPartById = new Map(circuitParts.map(p => [p.id, p]));

  for (const p of circuitParts) {
    if (INFRASTRUCTURE.has(p.kind)) {
      report.skipped.push({
        id: p.id, kind: p.kind,
        reason: 'structural/infrastructure part has no Circuit JSON component; its electrical joins are carried by resolvedNets',
      });
    }
  }

  const componentIdByPart = new Map();
  const portIdByPart = new Map(); // partId -> Map(terminal -> portId)
  const portNumberByPortId = new Map();
  let componentCounter = 0;
  let portCounter = 0;

  // ── source_component + source_port ──────────────────────────────
  for (const p of netlist.parts) {
    const mapping = KIND_TO_CIRCUIT_JSON[p.kind];
    const ftype = mapping?.ftype || 'simple_chip';
    const values = mapping?.values ? mapping.values(p.params || {}) : {};
    const componentId = `source_component_${componentCounter++}`;
    componentIdByPart.set(p.partId, componentId);

    const component = {
      type: 'source_component',
      ftype,
      source_component_id: componentId,
      name: p.refdes || p.partId,
      ...values,
    };
    // The ftype is generic/lossy for these kinds; carry the exact kind in a
    // standard spec string field so our importer can restore it (external
    // tools ignore it and still see the declared ftype).
    if (!mapping || mapping.lossy) component[KIND_IDENTITY_FIELD] = p.kind;
    if (p.value) component.display_value = String(p.value);
    elements.push(component);
    report.components++;

    const keptParams = new Set(mapping?.paramKeys || []);
    const droppedParams = Object.keys(p.params || {}).filter(k => !keptParams.has(k));
    const lossyReasons = [];
    if (!mapping) {
      lossyReasons.push('no Circuit JSON ftype equivalent; exported as simple_chip with all terminals preserved');
      if (!report.kindsWithoutEquivalent.includes(p.kind)) report.kindsWithoutEquivalent.push(p.kind);
    } else if (mapping.lossy) {
      lossyReasons.push(mapping.lossy);
    }
    if (lossyReasons.length) {
      report.lossy.push({
        id: p.partId,
        kind: p.kind,
        ftype,
        reason: lossyReasons.join('; '),
      });
    }
    for (const key of droppedParams) {
      report.droppedParams[key] = (report.droppedParams[key] || 0) + 1;
    }
    if (droppedParams.length) {
      report.paramLossy.push({ id: p.partId, kind: p.kind, fields: droppedParams });
    }

    const terminals = terminalsForExport(circuitPartById.get(p.partId), p.partId, netlist.nets);
    const ports = new Map();
    for (const [index, terminal] of terminals.entries()) {
      const portId = `source_port_${portCounter++}`;
      elements.push({
        type: 'source_port',
        source_port_id: portId,
        name: terminal,
        pin_number: index + 1,
        source_component_id: componentId,
      });
      ports.set(terminal, portId);
      portNumberByPortId.set(portId, index + 1);
      report.ports++;
    }
    portIdByPart.set(p.partId, ports);
  }

  // ── source_net + source_trace ───────────────────────────────────
  const sourceNetIdByNetId = new Map();
  const sourceTraceIdByNetId = new Map();
  let netCounter = 0;
  let traceCounter = 0;

  const pushNet = (netId, name, rail) => {
    const id = `source_net_${netCounter++}`;
    const el = {
      type: 'source_net',
      source_net_id: id,
      name: name || id,
      member_source_group_ids: [],
    };
    if (rail === 'vcc') el.is_power = true;
    if (rail === 'gnd') el.is_ground = true;
    elements.push(el);
    if (netId != null) sourceNetIdByNetId.set(netId, id);
    report.nets++;
    if (rail === 'vcc' || rail === 'gnd') {
      const railName = name || (rail === 'gnd' ? 'GND' : 'VCC');
      if (!report.rails.includes(railName)) report.rails.push(railName);
    }
    return id;
  };

  for (const [i, net] of netlist.nets.entries()) {
    const netKey = net.id ?? `__net_${i}`;
    const netId = pushNet(net.id ?? net.name, net.name, net.rail);
    sourceNetIdByNetId.set(netKey, netId);

    const portIds = [];
    for (const node of net.nodes) {
      const portId = portIdByPart.get(node.partId)?.get(node.pin);
      if (portId) uniquePush(portIds, portId);
    }
    if (portIds.length === 0 && !net.rail) continue;
    const traceId = `source_trace_${traceCounter++}`;
    elements.push({
      type: 'source_trace',
      source_trace_id: traceId,
      connected_source_port_ids: portIds,
      connected_source_net_ids: [netId],
    });
    sourceTraceIdByNetId.set(netKey, traceId);
    if (net.id != null) sourceTraceIdByNetId.set(net.id, traceId);
    report.traces++;
  }

  // ── optional schematic projection ───────────────────────────────
  if (schematic) {
    const resolvedNets = Array.isArray(circuit.resolvedNets) ? circuit.resolvedNets : [];
    // the drawing the app shows: a multi-unit chip may be drawn per unit
    const projection = projectSchematic(circuitParts, resolvedNets);
    const sch = { components: 0, ports: 0, traces: 0, labels: 0, texts: 0, units: 0 };
    const netlistPartById = new Map(netlist.parts.map(p => [p.partId, p]));
    const schematicComponentByPart = new Map();
    const schematicPortBySourcePort = new Map();
    let schematicComponentCounter = 0;
    let schematicPortCounter = 0;
    let schematicTraceCounter = 0;
    let schematicLabelCounter = 0;
    let schematicTextCounter = 0;

    const SY = -SCHEMATIC_SCALE; // projection y grows down; Circuit JSON schematic y grows up
    for (const symbol of projection.symbols || []) {
      // a unit symbol (U1A) belongs to its chip's source component
      const partId = symbol.part ?? symbol.id;
      const sourceComponentId = componentIdByPart.get(partId);
      if (!sourceComponentId) continue;
      const perSide = Math.max(1, symbol.pinsPerSide || Math.ceil((symbol.pins?.length || 0) / 2));
      let maxPinX = 0;
      let maxPinY = 0;
      for (const pin of symbol.pins || []) {
        maxPinX = Math.max(maxPinX, Math.abs(pin.x - symbol.x));
        maxPinY = Math.max(maxPinY, Math.abs(pin.y - symbol.y));
      }
      // circuit-to-svg draws each pin as a 0.4-unit line from the port
      // centre toward the component; the box edge must sit that far inside
      // the outermost pin on that axis or the pin floats detached.
      const width = Math.max(1, 2 * (maxPinX * SCHEMATIC_SCALE - 0.4));
      const height = Math.max(1, 2 * (maxPinY * SCHEMATIC_SCALE - 0.4));
      const schematicComponentId = `schematic_component_${schematicComponentCounter++}`;
      schematicComponentByPart.set(symbol.id, schematicComponentId);
      elements.push({
        type: 'schematic_component',
        schematic_component_id: schematicComponentId,
        source_component_id: sourceComponentId,
        center: { x: symbol.x * SCHEMATIC_SCALE, y: symbol.y * SY },
        size: { width, height },
        is_box_with_pins: true,
      });
      sch.components++;
      if (symbol.part) sch.units++;

      const ports = portIdByPart.get(partId);
      for (const pin of symbol.pins || []) {
        const sourcePortId = ports?.get(pin.name);
        if (!sourcePortId) continue;
        const schematicPortId = `schematic_port_${schematicPortCounter++}`;
        schematicPortBySourcePort.set(sourcePortId, schematicPortId);
        const side = pin.side || 'right';
        elements.push({
          type: 'schematic_port',
          schematic_port_id: schematicPortId,
          source_port_id: sourcePortId,
          schematic_component_id: schematicComponentId,
          center: { x: pin.x * SCHEMATIC_SCALE, y: pin.y * SY },
          facing_direction: SIDE_TO_FACING[side] || 'right',
          side_of_component: side,
          distance_from_component_edge: 0.4,
          display_pin_label: pin.name,
          ...(portNumberByPortId.has(sourcePortId)
            ? { pin_number: portNumberByPortId.get(sourcePortId) } : {}),
          is_connected: Boolean(pin.netId),
        });
        sch.ports++;
      }

      // Part label (and value) in the same spot our projection puts it.
      const labelDx = symbol.labelAt?.dx ?? 0;
      const labelDy = symbol.labelAt?.dy
        ?? (symbol.generic ? -Math.max(20, ((perSide - 1) * PIN_PITCH) / 2 + 16) - 6 : -24);
      elements.push({
        type: 'schematic_text',
        schematic_text_id: `schematic_text_${schematicTextCounter++}`,
        schematic_component_id: schematicComponentId,
        text: String(symbol.label || symbol.id),
        position: {
          x: (symbol.x + labelDx) * SCHEMATIC_SCALE,
          y: (symbol.y + labelDy) * SY,
        },
        font_size: 0.3,
      });
      sch.texts++;
      const nlPart = netlistPartById.get(partId);
      // a chip's value once, on its first unit
      if (nlPart?.value && (!symbol.part || symbol.unit === 'A')) {
        const valueDy = symbol.generic
          ? Math.max(20, ((perSide - 1) * PIN_PITCH) / 2 + 16) + 13
          : 30;
        elements.push({
          type: 'schematic_text',
          schematic_text_id: `schematic_text_${schematicTextCounter++}`,
          schematic_component_id: schematicComponentId,
          text: String(nlPart.value),
          position: {
            x: symbol.x * SCHEMATIC_SCALE,
            y: (symbol.y + valueDy) * SY,
          },
          font_size: 0.26,
        });
        sch.texts++;
      }
    }

    const sourceNetIdForProjectionNet = (netId, labelText, port) => {
      if (netId != null && sourceNetIdByNetId.has(netId)) return sourceNetIdByNetId.get(netId);
      const rail = port === 'gnd' ? 'gnd' : port === 'vcc' ? 'vcc' : null;
      return pushNet(netId ?? null, labelText || (rail === 'gnd' ? 'GND' : 'VCC'), rail);
    };

    const SY_TRACE = -SCHEMATIC_SCALE;
    for (const route of projection.wires || []) {
      const chains = routeChains(route);
      if (!chains.length) continue;
      const junctions = (projection.junctions || [])
        .filter(j => j.netId === route.netId)
        .map(j => ({ x: j.x * SCHEMATIC_SCALE, y: j.y * SY_TRACE }));
      const sourceTraceId = sourceTraceIdByNetId.get(route.netId);
      for (const [chainIndex, chain] of chains.entries()) {
        const edges = [];
        for (let i = 0; i + 1 < chain.length; i++) {
          edges.push({
            from: { x: chain[i].x * SCHEMATIC_SCALE, y: chain[i].y * SY_TRACE },
            to: { x: chain[i + 1].x * SCHEMATIC_SCALE, y: chain[i + 1].y * SY_TRACE },
          });
        }
        if (!edges.length) continue;
        elements.push({
          type: 'schematic_trace',
          schematic_trace_id: `schematic_trace_${schematicTraceCounter++}`,
          ...(sourceTraceId ? { source_trace_id: sourceTraceId } : {}),
          edges,
          junctions: chainIndex === 0 ? junctions : [],
        });
        sch.traces++;
      }
    }

    for (const label of projection.netLabels || []) {
      const sourceNetId = sourceNetIdForProjectionNet(label.netId, label.text, label.port);
      // the leader from the pin to the label's anchor is copper too: without
      // it the label would float off its pin and join nothing
      if (label.x1 != null && (label.x1 !== label.x2 || label.y1 !== label.y2)) {
        const sourceTraceId = sourceTraceIdByNetId.get(label.netId);
        elements.push({
          type: 'schematic_trace',
          schematic_trace_id: `schematic_trace_${schematicTraceCounter++}`,
          ...(sourceTraceId ? { source_trace_id: sourceTraceId } : {}),
          edges: [{
            from: { x: label.x1 * SCHEMATIC_SCALE, y: label.y1 * SY_TRACE },
            to: { x: label.x2 * SCHEMATIC_SCALE, y: label.y2 * SY_TRACE },
          }],
          junctions: [],
        });
        sch.traces++;
      }
      elements.push({
        type: 'schematic_net_label',
        schematic_net_label_id: `schematic_net_label_${schematicLabelCounter++}`,
        source_net_id: sourceNetId,
        center: { x: label.x * SCHEMATIC_SCALE, y: label.y * SY_TRACE },
        anchor_position: { x: label.x2 * SCHEMATIC_SCALE, y: label.y2 * SY_TRACE },
        anchor_side: anchorSideForLabel(label),
        text: label.text,
      });
      sch.labels++;
    }

    report.schematic = sch;
  }

  return { text: JSON.stringify(elements, null, 2), report };
}

/**
 * Convenience wrapper matching the file-level export helpers: parse our own
 * circuit.json text into a live Circuit and export it.
 */
export function exportCircuitJsonText(jsonText, CircuitClass, opts = {}) {
  let json;
  try { json = JSON.parse(jsonText); }
  catch (e) { throw new Error(`Circuit JSON export refused: not JSON (${e.message})`); }
  if (!json || !Array.isArray(json.parts)) {
    throw new Error('Circuit JSON export refused: no parts array — not a circuit document');
  }
  return toCircuitJson(CircuitClass.fromJSON(json), opts);
}
