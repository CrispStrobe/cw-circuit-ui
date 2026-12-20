import { flatWire } from './wire-endpoints.js';

/**
 * Machine extraction — turns a hand-wired designer circuit into a
 * bootable machine config by evaluating the bus decode network.
 *
 * Delegates to bw-board's extractors (m6502-extract, z80-extract) which
 * evaluate the NAND network at all 65536 addresses, refusing bus
 * contention and open vectors WITH ADDRESSES NAMED.
 *
 * The refusal messages ARE the teaching: they explain WHY the decode
 * is wrong, in hardware terms the student can reason about.
 */

/**
 * Extract a machine config from a circuit.
 *
 * @param {{ parts: Array, wires: Array }} circuit — the designer's circuit
 * @param {{ extract6502Machine?: Function, extractZ80Machine?: Function, extract8086Machine?: Function, extractCp1Machine?: Function, extractI8085Machine?: Function, extractCdp1802Machine?: Function, extractM6809Machine?: Function }} extractors
 * @returns {{ ok: boolean, kind?: string, config?: object, lines?: string[], notes: string[], reasons: string[] }}
 */
export function extractMachine(circuit, extractors = {}) {
  const parts = circuit.parts || [];

  // Shape-adapt wires to the flat form the extractors expect — through
  // the ONE canonical dialect reader (wire-endpoints.js), not another
  // hand-rolled adapter.
  const wires = (circuit.wires || []).map(flatWire);
  const flatCircuit = { parts, wires, ...(Array.isArray(circuit.nets) ? {nets: circuit.nets} : {}) };

  if (parts.some(p => p.kind === 'kosmos-cp1')) {
    if (extractors.extractCp1Machine) return {...extractors.extractCp1Machine(flatCircuit), kind: 'cp1'};
    return {ok: false, kind: 'cp1', notes: [], reasons: ['The CP1 is present, but this build has no CP1 extractor.']};
  }

  // Detect which CPU family is on the board
  const has6502 = parts.some(p => p.kind === 'w65c02');
  const hasZ80 = parts.some(p => p.kind === 'z80');
  const has8086 = parts.some(p => p.kind === 'i8086' || p.kind === '8086'
    || p.kind === 'i8088' || p.kind === '8088');
  const has8085 = parts.some(p => p.kind === 'i8085');
  const has1802 = parts.some(p => p.kind === 'cdp1802');
  const has6809 = parts.some(p => p.kind === 'm6809');

  if (has8085 && extractors.extractI8085Machine) {
    const result = extractors.extractI8085Machine(flatCircuit);
    return { ...result, kind: 'i8085' };
  }
  if (has1802 && extractors.extractCdp1802Machine) {
    const result = extractors.extractCdp1802Machine(flatCircuit);
    return { ...result, kind: 'cdp1802' };
  }
  if (has6809 && extractors.extractM6809Machine) {
    const result = extractors.extractM6809Machine(flatCircuit);
    return { ...result, kind: 'm6809' };
  }

  if (has6502 && extractors.extract6502Machine) {
    const result = extractors.extract6502Machine(flatCircuit);
    return { ...result, kind: 'eater6502' };
  }

  if (hasZ80 && extractors.extractZ80Machine) {
    const result = extractors.extractZ80Machine(flatCircuit);
    return { ...result, kind: 'z80' };
  }

  if (has8086 && extractors.extract8086Machine) {
    const result = extractors.extract8086Machine(flatCircuit);
    return { ...result, kind: 'i8086' };
  }

  // A CPU IS on the board but the host never injected its extractor: that
  // is a wiring failure in the app, not the student's circuit. Blaming the
  // circuit here sent a live debugging session hunting a missing W65C02
  // that was seated in plain sight (2026-08-16).
  if (has6502 || hasZ80 || has8085 || has1802 || has6809) {
    const missing = has6502 ? ['W65C02', 'extract6502Machine']
      : hasZ80 ? ['Z80', 'extractZ80Machine']
      : has8085 ? ['8085', 'extractI8085Machine']
      : has1802 ? ['CDP1802', 'extractCdp1802Machine']
      : ['MC6809', 'extractM6809Machine'];
    return {
      ok: false,
      notes: [],
      reasons: [`the ${missing[0]} is on the board, but this build has no machine extractor wired — the host must inject ${missing[1]} via setEngine`],
    };
  }

  return {
    ok: false,
    notes: [],
    reasons: ['no retro CPU found — place a W65C02, Z80, 8085, CDP1802, MC6809 or 8086 with address-decoded memory and I/O chips'],
  };
}

/** Preserve a whole-system config as well as the legacy decoded-bus fields. */
export function machineBootDetail(result, {clearLoadedMedia = false, runLoadedMedia = false} = {}) {
  if (!result?.ok) return null;
  const config = {...result.config};
  for (const field of ['regions', 'chips', 'ports']) {
    if (result[field] !== undefined) config[field] = result[field];
  }
  const detail = {kind: result.kind, config};
  if (clearLoadedMedia) detail.clearLoadedMedia = true;
  // Brickwright resumes retained firmware after extraction on the 6502 bench.
  if (runLoadedMedia && result.kind === 'eater6502') detail.runLoadedMedia = true;
  return detail;
}

/** Switch Mirror fits in six bytes at reset and reads and writes port zero. */
export function canBootZ80SwitchMirror(result) {
  if (!result?.ok || result.kind !== 'z80') return false;
  const {regions = [], ports = []} = result;
  return regions.some(region => region.kind === 'rom' && region.start === 0 && region.end >= 5) &&
    ports.some(port => port.kind === 'buffer' && port.at === 0) &&
    ports.some(port => port.kind === 'latch' && port.at === 0);
}
