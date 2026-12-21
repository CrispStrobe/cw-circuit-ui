#!/usr/bin/env node
/**
 * Round-2: @tscircuit/schematic-trace-solver run ALONE on OUR placement.
 *
 * Our projection's fixed symbol boxes/pins become the solver's chips; our
 * 2-pin non-supply nets become directConnections (pairs the solver must
 * route); our multi-pin nets and supply-port nets become netConnections
 * (labels, with isGround on ground ports). Orientation hints follow core's
 * createSchematicTraceSolverInputProblem: ground y-, power y+, unnamed
 * signal nets left to the solver's all-direction fallback.
 *
 * Output conversion: solver tracePaths -> copper for our fixed symbols;
 * netLabelPlacements -> our netLabels using core's rules (skip implicit
 * labels on already-routed signal pins; rail_down/rail_up symbols only when
 * orientation puts a ground label on top or a power label on bottom).
 * Units: our sheet px / 90 = solver units (18 px pin pitch = 0.2 units).
 */
import { normalizeSheet, groupWiresByNet } from './common.mjs';
export const PX_PER_UNIT = 90;

const pinIdOf = (symId, pin, used) => {
  let base = `${symId}.${String(pin.name).replace(/[^A-Za-z0-9_]/g, '_')}`;
  let id = base, i = 2;
  while (used.has(id)) id = `${base}_${i++}`;
  used.add(id);
  return id;
};

function bodySize(s) {
  const generic = !!s.generic;
  if (generic) {
    const perSide = Math.max(1, s.pinsPerSide || Math.ceil((s.pins || []).length / 2));
    return { w: 52, h: 2 * Math.max(20, ((perSide - 1) * 18) / 2 + 16) };
  }
  return { w: 36, h: 28 };
}

export function buildTraceInput(proj) {
  const chips = [];
  const pinMap = new Map();       // pinId -> {symId,pinName,netId}
  const netPins = new Map();      // netId -> [pinId]
  const netOrder = new Map();     // netId -> first occurrence order
  let order = 0;
  const used = new Set();
  for (const s of proj.symbols) {
    const { w, h } = bodySize(s);
    const pins = [];
    for (const p of s.pins || []) {
      const pid = pinIdOf(s.id, p, used);
      pinMap.set(pid, { symId: s.id, pinName: p.name, netId: p.netId });
      if (p.netId != null) {
        if (!netPins.has(p.netId)) { netPins.set(p.netId, []); netOrder.set(p.netId, order++); }
        netPins.get(p.netId).push(pid);
      }
      pins.push({ pinId: pid, x: p.x / PX_PER_UNIT, y: p.y / PX_PER_UNIT });
    }
    chips.push({
      chipId: s.id,
      center: { x: s.x / PX_PER_UNIT, y: s.y / PX_PER_UNIT },
      width: w / PX_PER_UNIT, height: h / PX_PER_UNIT,
      pins,
    });
  }
  const portByNet = new Map();
  for (const l of proj.netLabels || []) {
    if (l.port && !portByNet.has(l.netId)) portByNet.set(l.netId, l);
  }
  // Canonical display name fallback like tscircuit's net naming from first pin.
  const displayByNet = new Map();
  for (const [netId, pids] of netPins) {
    const port = portByNet.get(netId);
    if (port) { displayByNet.set(netId, port.text); continue; }
    const p = pinMap.get(pids[0]);
    displayByNet.set(netId, `${p.symId}_${String(p.pinName).replace(/[^A-Za-z0-9_]/g, '_')}`);
  }
  const directConnections = [];
  const netConnections = [];
  const availableNetLabelOrientations = {};
  for (const [netId, pids] of [...netPins.entries()].sort((a, b) => netOrder.get(a[0]) - netOrder.get(b[0]))) {
    if (pids.length < 2) {
      // Single-pin supply port still gets its own label if it is a port.
      if (portByNet.has(netId)) {
        const port = portByNet.get(netId);
        availableNetLabelOrientations[String(netId)] = [port.port === 'gnd' ? 'y-' : 'y+'];
        netConnections.push({ pinIds: pids, netId: String(netId), netLabelText: port.text, ...(port.port === 'gnd' ? { isGround: true } : {}) });
      }
      continue;
    }
    const port = portByNet.get(netId);
    if (port) {
      availableNetLabelOrientations[String(netId)] = [port.port === 'gnd' ? 'y-' : 'y+'];
      netConnections.push({
        pinIds: pids, netId: String(netId), netLabelText: port.text,
        ...(port.port === 'gnd' ? { isGround: true } : {}),
      });
      continue;
    }
    // Unnamed signal nets: solver fallback allows every orientation.
    if (pids.length === 2) {
      directConnections.push({ pinIds: [pids[0], pids[1]], netId: String(netId) });
    } else {
      netConnections.push({ pinIds: pids, netId: String(netId) });
    }
  }
  return {
    input: { chips, directConnections, netConnections, availableNetLabelOrientations },
    ctx: { pinMap, netPins, portByNet, displayByNet, netOrder },
  };
}

const oppositeSide = (ori) => ({ 'x+': 'left', 'x-': 'right', 'y+': 'bottom', 'y-': 'top' }[ori] || null);

export function fromTraceOutput(out, proj, ctx) {
  const { pinMap, netPins, portByNet, displayByNet } = ctx;
  const netSet = new Set(netPins.keys());
  const scale = PX_PER_UNIT;
  const symbols = proj.symbols.map(s => ({
    id: s.id, kind: s.kind, x: s.x, y: s.y,
    pins: (s.pins || []).map(p => ({ ...p })),
    generic: !!s.generic, ...(s.pinsPerSide ? { pinsPerSide: s.pinsPerSide } : {}),
    label: s.label || s.id,
    ...(s.labelAt ? { labelAt: s.labelAt } : {}),
  }));

  // Traces -> copper edges grouped by our netId.
  const netOfPin = (pid) => pinMap.get(pid)?.netId ?? null;
  const rawEdges = [];
  const routedPins = new Set();
  const routedPairsByNet = new Map();
  for (const tr of out.traces || []) {
    const pids = tr.pinIds || [];
    for (const pid of pids) routedPins.add(pid);
    let netId = tr.userNetId && netSet.has(tr.userNetId) ? tr.userNetId : null;
    if (netId == null) for (const pid of pids) { const n = netOfPin(pid); if (n != null) { netId = n; break; } }
    if (netId == null) continue;
    if (pids.length > 1) {
      if (!routedPairsByNet.has(netId)) routedPairsByNet.set(netId, new Set());
      routedPairsByNet.get(netId).add([...pids].sort().join('::'));
    }
    const path = (tr.tracePath || []).map(p => ({ x: p.x * scale, y: p.y * scale }));
    for (let i = 0; i + 1 < path.length; i++) {
      const a = path[i], b = path[i + 1];
      if (Math.hypot(a.x - b.x, a.y - b.y) < 1e-6) continue;
      rawEdges.push({ a, b, netId });
    }
  }
  const wires = groupWiresByNet(rawEdges);

  // Deduplicate labels like core: globalConnNetId | sorted pinIds | netId.
  const labelsSeen = new Set();
  const placements = [];
  for (const pl of out.netLabelPlacements || []) {
    const key = `${pl.globalConnNetId}|${[...(pl.pinIds || [])].sort().join('::')}|${pl.netId ?? ''}`;
    if (labelsSeen.has(key)) continue;
    labelsSeen.add(key);
    placements.push(pl);
  }
  const countsByGlobal = new Map();
  const pinOnlyGlobal = new Set();
  const pairsByGlobal = new Map();
  const info = placements.map(pl => {
    const pids = pl.pinIds || [];
    let netId = null;
    for (const pid of pids) { const n = netOfPin(pid); if (n != null) { netId = n; break; } }
    countsByGlobal.set(pl.globalConnNetId, (countsByGlobal.get(pl.globalConnNetId) || 0) + 1);
    if (pids.length <= 1) pinOnlyGlobal.add(pl.globalConnNetId);
    if (pids.length > 1) {
      if (!pairsByGlobal.has(pl.globalConnNetId)) pairsByGlobal.set(pl.globalConnNetId, new Set());
      pairsByGlobal.get(pl.globalConnNetId).add([...pids].sort().join('::'));
    }
    return { pl, pids, netId };
  });
  const netLabels = [];
  for (const { pl, pids, netId } of info) {
    if (netId == null) continue;
    const port = portByNet.get(netId);
    const anchorX = (pl.anchorPoint?.x ?? pl.center?.x ?? 0) * scale;
    const anchorY = (pl.anchorPoint?.y ?? pl.center?.y ?? 0) * scale;
    const cx = (pl.center?.x ?? pl.anchorPoint?.x ?? 0) * scale;
    const cy = (pl.center?.y ?? pl.anchorPoint?.y ?? 0) * scale;
    const ori = pl.orientation;
    if (!port) {
      // Core: implicit signal-net labels are skipped once their pins are routed,
      // except routed-pair labels kept by multi-placement/port-only rules.
      const keepRoutedPair = pids.length > 1 && (pinOnlyGlobal.has(pl.globalConnNetId) || (pairsByGlobal.get(pl.globalConnNetId)?.size || 0) > 1);
      if (!keepRoutedPair && pids.some(pid => routedPins.has(pid))) continue;
    }
    const text = port ? port.text : (displayByNet.get(netId) || String(netId));
    const anchorSide = oppositeSide(ori);
    let p = undefined;
    if (port) {
      if (port.port === 'gnd' && anchorSide === 'top') p = 'gnd';
      else if (port.port === 'vcc' && anchorSide === 'bottom') p = 'vcc';
    }
    netLabels.push({
      netId, text,
      x1: anchorX, y1: anchorY, x2: anchorX, y2: anchorY,
      x: cx, y: cy, anchor: 'middle',
      ...(p ? { port: p } : {}),
    });
  }

  return normalizeSheet({ symbols, wires, netLabels, junctions: [] }, 20);
}

export function scoreTraceSolver(projInput, solveFn) {
  // Helper for tests/CLI: solveFn(input) returns final solver output.
  const { input, ctx } = buildTraceInput(projInput);
  const out = solveFn(input);
  return { out, proj: fromTraceOutput(out, projInput, ctx), input };
}
