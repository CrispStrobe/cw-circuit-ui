/**
 * The nets an exporter must write: the circuit's RESOLVED nets.
 *
 * WHY THIS EXISTS. A wire list is not the circuit. Leads seated in a
 * breadboard and wires that end in a hole are joined by the board's strips,
 * which only the circuit model resolves (`Circuit#resolvedNets`). Every
 * exporter that rebuilt nets from `wires` dropped those connections: measured
 * 2026-12-21 on every 5th corpus circuit, the schematic SVG/PNG export lost
 * pin links in 142 of 510 drawings (944 of 7,631), and KiCad, EAGLE, LTspice
 * and Wokwi lost the same ones, while the panel, which reads resolvedNets,
 * showed them correctly.
 *
 * Returns null for a plain document without resolved nets (CLI renders of a
 * bare {parts, wires}), so the caller keeps its wire-based fallback there.
 * Breadboard terminals are removed: a hole is not a pin anything can carry.
 *
 * @param {{parts?: Array, resolvedNets?: Array, nets?: Array}} circuit
 * @returns {Array<{id: string, terminals: Array<{part: string, terminal: string}>}>|null}
 */
export function exportNets(circuit) {
  const nets = Array.isArray(circuit?.resolvedNets) ? circuit.resolvedNets
    : Array.isArray(circuit?.nets) ? circuit.nets : null;
  if (!nets) return null;
  const kind = new Map((circuit.parts || []).map((p) => [p.id, p.kind]));
  const out = [];
  nets.forEach((n, i) => {
    const terminals = (n.terminals || []).filter((t) => kind.has(t.part)
      && !String(kind.get(t.part)).startsWith('breadboard'));
    if (terminals.length) out.push({ id: n.id || `n${i + 1}`, terminals });
  });
  return out;
}
