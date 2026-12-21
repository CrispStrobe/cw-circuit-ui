/**
 * tscircuit Circuit JSON importer.
 *
 * Reads a top-level JSON array of typed elements. Electrical truth comes
 * from the `source_*` family:
 *   source_component + source_port -> our parts + their terminals
 *   source_trace (+ source_net)    -> our wires (union-find over ports/nets)
 *   source_net is_power / is_ground -> vcc / gnd rail parts on that net
 *
 * `pcb_*` elements (positions) and `schematic_*` elements are ignored: the
 * model's layout is separate and the source domain is authoritative for
 * connectivity. Unknown component ftypes still import as a generic chip
 * (`mcu`, the model's dynamic-terminal chip surface) with all their ports,
 * and are reported in `unmapped` + `warnings` — never silently dropped.
 *
 * @module
 */

import {
  FTYPE_TO_KIND, KIND_IDENTITY_FIELD, isKnownKind, toCircuitJsonNumber,
} from '../model/circuit-json-mapping.js';

/** Content sniff for auto-detect: Circuit JSON is a top-level ARRAY of typed elements. */
export function looksLikeCircuitJson(text) {
  const trimmed = String(text ?? '').trimStart();
  if (!trimmed.startsWith('[')) return false;
  let json;
  try { json = JSON.parse(trimmed); }
  catch { return false; }
  if (!Array.isArray(json) || json.length === 0) return false;
  let typed = 0;
  for (const el of json) {
    if (!el || typeof el !== 'object' || typeof el.type !== 'string') return false;
    if (/^(source_|pcb_|schematic_|cad_|simulation_|drawing_)/.test(el.type)) typed++;
  }
  return typed > 0;
}

class UF {
  constructor() { this.parent = new Map(); }
  find(x) {
    if (!this.parent.has(x)) this.parent.set(x, x);
    let root = x;
    while (this.parent.get(root) !== root) root = this.parent.get(root);
    while (this.parent.get(x) !== root) {
      const next = this.parent.get(x);
      this.parent.set(x, root);
      x = next;
    }
    return root;
  }
  union(a, b) {
    const ra = this.find(a), rb = this.find(b);
    if (ra !== rb) this.parent.set(ra, rb);
  }
  has(x) { return this.parent.has(x); }
}

function sanitizeId(raw, used) {
  const base = String(raw ?? 'part').trim().toLowerCase().replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'part';
  let id = base;
  let n = 2;
  while (used.has(id)) id = `${base}_${n++}`;
  used.add(id);
  return id;
}

function paramsForFtype(ftype, el, terminals) {
  const params = {};
  let kind = FTYPE_TO_KIND[ftype];
  const termSet = new Set(terminals.map(t => String(t).toLowerCase()));
  switch (ftype) {
    case 'simple_resistor':
      params.ohms = toCircuitJsonNumber(el.resistance, 1000);
      break;
    case 'simple_capacitor':
      params.farads = toCircuitJsonNumber(el.capacitance, 1e-7);
      // A polarized capacitor's pos/neg ports distinguish it from the plain
      // a/b capacitor; both share simple_capacitor in Circuit JSON.
      if (termSet.has('pos') || termSet.has('neg')) kind = 'polarized_cap';
      break;
    case 'simple_inductor':
      params.henrys = toCircuitJsonNumber(el.inductance, 1e-3);
      break;
    case 'simple_potentiometer':
      params.ohms = toCircuitJsonNumber(el.max_resistance, 10000);
      break;
    case 'simple_power_source':
    case 'simple_voltage_source':
      params.volts = toCircuitJsonNumber(el.voltage, 0);
      break;
    case 'simple_current_source':
      params.amps = toCircuitJsonNumber(el.current, 0);
      break;
    case 'simple_led':
      if (el.color != null) params.color = String(el.color);
      // The RGB LED keeps four ports (r_anode/g_anode/b_anode/cathode) even
      // though it shares simple_led with the two-terminal LED.
      if (termSet.has('r_anode') || termSet.has('g_anode') || termSet.has('b_anode')) kind = 'rgb_led';
      break;
    case 'simple_transistor':
      kind = el.transistor_type === 'pnp' ? 'pnp' : 'npn';
      break;
    case 'simple_mosfet':
      kind = el.channel_type === 'p' ? 'pmos' : 'nmos';
      break;
    case 'simple_switch':
      if (termSet.has('com') || terminals.length === 3) kind = 'slide_switch';
      break;
    case 'simple_op_amp': {
      // Our plain op-amp has only inp/inn/out. A specific op-amp part with
      // extra supply pins cannot be represented by that engine kind; keep
      // its ports on the generic chip surface rather than rejecting them.
      const opampTerms = new Set(['inp', 'inn', 'out']);
      if (!terminals.every(t => opampTerms.has(String(t).toLowerCase()))) kind = 'mcu';
      break;
    }
    default:
      break;
  }
  return { kind, params };
}

/**
 * @param {string} text — Circuit JSON file content
 * @returns {{ parts: Array, wires: Array, warnings: string[], unmapped: Array }}
 */
export function importCircuitJson(text) {
  const warnings = [];
  const unmapped = [];
  const parts = [];
  const wires = [];

  let json;
  try { json = JSON.parse(text); }
  catch (e) {
    return { parts, wires, warnings: [`Invalid JSON: ${e.message}`], unmapped };
  }
  if (!Array.isArray(json)) {
    return {
      parts, wires, unmapped,
      warnings: ['Not Circuit JSON: expected a top-level JSON array of typed elements'],
    };
  }
  if (json.length === 0) {
    return { parts, wires, warnings: ['Circuit JSON array is empty'], unmapped };
  }

  const elements = json.filter(el => el && typeof el === 'object' && typeof el.type === 'string');
  const sourceComponents = elements.filter(el => el.type === 'source_component');
  const sourcePorts = elements.filter(el => el.type === 'source_port');
  const sourceNets = elements.filter(el => el.type === 'source_net');
  const sourceTraces = elements.filter(el => el.type === 'source_trace');

  if (sourceComponents.length === 0 && sourceTraces.length === 0) {
    warnings.push('No source_component or source_trace elements found in Circuit JSON');
  }

  // Ports grouped by component, ordered by pin_number then document order.
  const portsByComponent = new Map();
  sourcePorts.forEach((port, index) => {
    const key = port.source_component_id ?? null;
    if (!portsByComponent.has(key)) portsByComponent.set(key, []);
    portsByComponent.get(key).push({ ...port, _index: index });
  });
  for (const list of portsByComponent.values()) {
    list.sort((a, b) => {
      const pa = Number.isFinite(Number(a.pin_number)) ? Number(a.pin_number) : Infinity;
      const pb = Number.isFinite(Number(b.pin_number)) ? Number(b.pin_number) : Infinity;
      return (pa - pb) || (a._index - b._index);
    });
  }

  const usedIds = new Set();
  const partByComponentId = new Map();
  const portMetaById = new Map(); // source_port_id -> { componentId, name, partId }

  for (const comp of sourceComponents) {
    const ftype = typeof comp.ftype === 'string' ? comp.ftype : null;
    const compPorts = portsByComponent.get(comp.source_component_id) || [];
    const terminals = compPorts
      .map(p => (p.name == null ? null : String(p.name)))
      .filter(Boolean);
    const carriedKind = typeof comp[KIND_IDENTITY_FIELD] === 'string'
      && isKnownKind(comp[KIND_IDENTITY_FIELD]) ? comp[KIND_IDENTITY_FIELD] : null;

    let kind;
    let params = {};
    if (carriedKind) {
      kind = carriedKind;
      if (ftype && ftype in FTYPE_TO_KIND) {
        params = paramsForFtype(ftype, comp, terminals).params;
      }
      if (kind === 'mcu' && !params.pins && terminals.length) params.pins = [...terminals];
    } else if (ftype === 'simple_chip' || ftype === null || !(ftype in FTYPE_TO_KIND)) {
      // simple_chip is Circuit JSON's generic chip; unknown ftypes degrade
      // to the same generic chip with every source_port preserved as a
      // terminal, and are reported loudly.
      kind = 'mcu';
      params = terminals.length ? { pins: [...terminals] } : {};
      if (ftype !== 'simple_chip') {
        const ref = comp.name || comp.source_component_id || '?';
        unmapped.push({
          ref,
          value: ftype || '(none)',
          libsource: `circuit-json:${ftype || '?'}`,
        });
        warnings.push(`Unmapped Circuit JSON ftype: ${ftype || '(missing)'} (${ref}) — imported as generic chip`);
      }
    } else {
      const mapped = paramsForFtype(ftype, comp, terminals);
      kind = mapped.kind || 'mcu';
      params = mapped.params;
      if (kind === 'gnd' && terminals.length === 0) terminals.push('gnd');
      if (kind === 'mcu' && ftype === 'simple_op_amp') {
        params = terminals.length ? { pins: [...terminals] } : {};
      }
    }

    const id = sanitizeId(comp.name || comp.source_component_id, usedIds);
    const part = {
      id,
      kind,
      params,
      x: 0,
      y: 0,
      ...(terminals.length ? { terminals } : {}),
    };
    parts.push(part);
    partByComponentId.set(comp.source_component_id, part);
    for (const port of compPorts) {
      if (port.source_port_id == null) continue;
      portMetaById.set(port.source_port_id, {
        componentId: comp.source_component_id,
        name: port.name == null ? null : String(port.name),
        partId: id,
      });
    }
  }

  // Source ports not attached to any known component: record once, do not invent parts.
  const orphanPorts = sourcePorts.filter(p =>
    p.source_port_id != null
    && !portMetaById.has(p.source_port_id)
    && (p.source_component_id == null || !partByComponentId.has(p.source_component_id)));
  if (orphanPorts.length) {
    warnings.push(`${orphanPorts.length} source_port element(s) have no imported component; ignored`);
  }

  // ── connectivity: union-find over source ports + source nets ────
  const uf = new UF();
  const netById = new Map();
  for (const net of sourceNets) {
    if (net.source_net_id != null) netById.set(net.source_net_id, net);
  }

  let missingRefs = 0;
  for (const trace of sourceTraces) {
    const nodes = [];
    for (const portId of (trace.connected_source_port_ids || [])) {
      if (!portMetaById.has(portId)) { missingRefs++; continue; }
      nodes.push(`p:${portId}`);
    }
    for (const netId of (trace.connected_source_net_ids || [])) {
      nodes.push(`n:${netId}`);
    }
    for (let i = 1; i < nodes.length; i++) uf.union(nodes[0], nodes[i]);
  }
  for (const comp of sourceComponents) {
    const groups = comp.internally_connected_source_port_ids;
    if (!Array.isArray(groups)) continue;
    for (const group of groups) {
      if (!Array.isArray(group)) continue;
      const nodes = group
        .filter(portId => portMetaById.has(portId))
        .map(portId => `p:${portId}`);
      for (let i = 1; i < nodes.length; i++) uf.union(nodes[0], nodes[i]);
    }
  }
  if (missingRefs > 0) {
    warnings.push(`${missingRefs} source_trace port reference(s) did not match any imported source_port; ignored`);
  }

  // Collect each connected group.
  const groups = new Map(); // root -> { ports: [], nets: [] }
  const groupFor = (root) => {
    if (!groups.has(root)) groups.set(root, { ports: [], nets: [] });
    return groups.get(root);
  };
  for (const port of sourcePorts) {
    if (port.source_port_id == null) continue;
    const meta = portMetaById.get(port.source_port_id);
    if (!meta) continue;
    const node = `p:${port.source_port_id}`;
    if (!uf.has(node)) continue;
    groupFor(uf.find(node)).ports.push(meta);
  }
  for (const net of sourceNets) {
    if (net.source_net_id == null) continue;
    const node = `n:${net.source_net_id}`;
    if (!uf.has(node)) continue;
    groupFor(uf.find(node)).nets.push(net);
  }

  const classifyRail = (net) => {
    if (net.is_ground === true) return 'gnd';
    if (net.is_power === true) return 'vcc';
    const name = String(net.name || '');
    if (/^(gnd|vss|ground)\b/i.test(name)) return 'gnd';
    if (/^(vcc|vdd|v\+|\+\d|\+?[0-9.]+v$)/i.test(name)) return 'vcc';
    return null;
  };

  const addedWires = new Set();
  for (const group of groups.values()) {
    const members = [];
    const seen = new Set();
    const addMember = (partId, terminal) => {
      if (partId == null || terminal == null) return;
      const key = `${partId}\u0000${terminal}`;
      if (seen.has(key)) return;
      seen.add(key);
      members.push({ partId, terminal });
    };

    for (const port of group.ports) {
      if (!partByComponentId.has(port.componentId)) continue;
      addMember(port.partId, port.name);
    }

    const railKinds = new Set();
    for (const net of group.nets) {
      const rail = classifyRail(net);
      if (rail) railKinds.add(rail);
    }
    for (const rail of ['gnd', 'vcc']) {
      if (!railKinds.has(rail)) continue;
      const railPart = {
        id: sanitizeId(rail, usedIds),
        kind: rail,
        params: {},
        x: 0,
        y: 0,
        terminals: [rail],
      };
      parts.push(railPart);
      addMember(railPart.id, rail);
    }

    if (members.length < 2) continue;
    const first = members[0];
    for (let i = 1; i < members.length; i++) {
      const other = members[i];
      if (first.partId === other.partId && first.terminal === other.terminal) continue;
      const pairKey = [first.partId, first.terminal, other.partId, other.terminal].join('\u0000');
      if (addedWires.has(pairKey)) continue;
      addedWires.add(pairKey);
      wires.push({
        from: first.partId,
        fromTerminal: first.terminal,
        to: other.partId,
        toTerminal: other.terminal,
      });
    }
  }

  return { parts, wires, warnings, unmapped };
}
