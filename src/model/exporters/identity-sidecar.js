/**
 * IDENTITY SIDECAR -- what a lossy format cannot say, carried beside it.
 *
 * SPICE and LTspice have no element for an Arduino, a Pico or an STC chip,
 * and model our VCC/GND rail parts as synthesized sources; Wokwi has no STC
 * chips and no rail parts either. Exported and read back, such a circuit
 * comes home without its controller: the round-trip oracle measured 2 % exact
 * for SPICE and LTspice and 0 % for Wokwi on the corpus sample.
 *
 * The sidecar is our own circuit (parts + resolved nets) written into the
 * file where every other tool ignores it -- `*bw-circuit` comment cards in a
 * deck, `;bw-circuit` comment TEXT in an .asc, a `bwCircuit` key in
 * diagram.json -- together with a FINGERPRINT of the file's own electrical
 * body. On import, a matching fingerprint means nobody touched the body, so
 * the sidecar is the circuit, exactly. A mismatch means the file was edited in
 * ngspice / LTspice / Wokwi: the edited body wins, the sidecar is ignored, and
 * the import says so. The sidecar can therefore never overrule an edit.
 */

const VERSION = 1;
const CHUNK = 200;

/** Two 32-bit FNV-1a passes with different seeds: a 64-bit-ish digest. */
export function fingerprint(text) {
  let a = 0x811c9dc5; let b = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ c, 0x01000193 ^ 0x2f) >>> 0;
  }
  return a.toString(36) + '.' + b.toString(36);
}

const isBoard = (kind) => String(kind || '').startsWith('breadboard');

/**
 * The circuit as the sidecar stores it: every non-breadboard part and the
 * resolved nets (breadboard strips already folded in), as plain JSON.
 */
export function circuitSidecar(circuit, nets) {
  const parts = (circuit?.parts || []).filter((p) => !isBoard(p.kind)).map((p) => {
    const o = { id: p.id, kind: p.kind, params: p.params || {}, x: p.x ?? 0, y: p.y ?? 0 };
    if (Array.isArray(p.terminals) && p.terminals.length) o.terminals = [...p.terminals];
    if (p.declName) o.declName = p.declName;
    if (p.rotation) o.rotation = p.rotation;
    return o;
  });
  const keep = new Set(parts.map((p) => p.id));
  const netList = (nets || [])
    .map((n) => n.terminals.filter((t) => keep.has(t.part)).map((t) => [t.part, t.terminal]))
    .filter((n) => n.length >= 2);
  return { v: VERSION, parts, nets: netList };
}

/** The sidecar as `prefix`-led lines of at most CHUNK payload characters. */
export function sidecarLines(sidecar, prefix, bodyPrint) {
  const json = JSON.stringify({ ...sidecar, fp: bodyPrint });
  const out = [];
  for (let i = 0; i < json.length; i += CHUNK) out.push(prefix + json.slice(i, i + CHUNK));
  return out;
}

/** Reassemble a sidecar from `prefix`-led lines; null if absent or unreadable. */
export function readSidecarLines(lines, prefix) {
  const parts = lines.filter((l) => l.startsWith(prefix)).map((l) => l.slice(prefix.length));
  if (!parts.length) return null;
  try {
    const s = JSON.parse(parts.join(''));
    return s && s.v === VERSION && Array.isArray(s.parts) ? s : null;
  } catch { return null; }
}

/** The import result the sidecar describes: parts plus star wiring per net. */
function sidecarCircuit(s) {
  const wires = [];
  for (const net of s.nets) {
    const [hub, ...rest] = net;
    for (const [part, terminal] of rest) {
      wires.push({ from: hub[0], fromTerminal: hub[1], to: part, toTerminal: terminal });
    }
  }
  return { parts: s.parts.map((p) => ({ ...p, params: { ...p.params } })), wires };
}

// ── per format: where the sidecar lives, and what counts as the body ──

const SPICE_PREFIX = '*bw-circuit ';
const ASC_PREFIX = 'TEXT -9999 -9999 Left 2 ;bw-circuit ';

function spiceBody(text) {
  return text.split(/\r?\n/).map((l) => l.trim().replace(/\s+/g, ' '))
    .filter((l) => l && !l.startsWith('*')).join('\n');
}

function ascBody(text) {
  return text.split(/\r?\n/).filter((l) => !l.startsWith(ASC_PREFIX)).map((l) => l.trimEnd())
    .filter(Boolean).join('\n');
}

/** Wokwi's electrical body: part types, ids, attrs and the connections -- not positions. */
function wokwiBody(doc) {
  const parts = (doc.parts || []).map((p) => [p.type, p.id, p.attrs || {}]);
  const conns = (doc.connections || []).map((c) => [c[0], c[1]]);
  return JSON.stringify([parts, conns]);
}

export const SIDECAR_FORMATS = {
  spice: {
    attach(text, sidecar) {
      const lines = sidecarLines(sidecar, SPICE_PREFIX, fingerprint(spiceBody(text)));
      const src = text.replace(/\s+$/, '').split('\n');
      const end = src.map((l) => l.trim().toLowerCase()).lastIndexOf('.end');
      const block = ['* BrickWright identity sidecar: restores parts SPICE cannot hold;',
        '* ignored by simulators, and by BrickWright too once the cards above are edited.', ...lines];
      if (end >= 0) src.splice(end, 0, ...block, ''); else src.push('', ...block);
      return src.join('\n') + '\n';
    },
    read(text) {
      const s = readSidecarLines(text.split(/\r?\n/), SPICE_PREFIX);
      return s && { sidecar: s, intact: s.fp === fingerprint(spiceBody(text)) };
    },
  },
  'ltspice-asc': {
    attach(text, sidecar) {
      const lines = sidecarLines(sidecar, ASC_PREFIX, fingerprint(ascBody(text)));
      return text.replace(/\s+$/, '') + '\n' + lines.join('\n') + '\n';
    },
    read(text) {
      const s = readSidecarLines(text.split(/\r?\n/), ASC_PREFIX);
      return s && { sidecar: s, intact: s.fp === fingerprint(ascBody(text)) };
    },
  },
  wokwi: {
    attach(text, sidecar) {
      const doc = JSON.parse(text);
      doc.bwCircuit = { ...sidecar, fp: fingerprint(wokwiBody(doc)) };
      return JSON.stringify(doc, null, 2);
    },
    read(text) {
      let doc; try { doc = JSON.parse(text); } catch { return null; }
      const s = doc?.bwCircuit;
      if (!s || s.v !== VERSION || !Array.isArray(s.parts)) return null;
      return { sidecar: s, intact: s.fp === fingerprint(wokwiBody(doc)) };
    },
  },
};

/** Importers also take bytes (LTspice saves UTF-16LE); the sidecar reads text. */
function asText(input) {
  if (typeof input === 'string') return input;
  const bytes = input instanceof Uint8Array ? input
    : input instanceof ArrayBuffer ? new Uint8Array(input) : null;
  if (!bytes) return null;
  const utf16 = (bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes.length > 1 && bytes[1] === 0);
  try { return new TextDecoder(utf16 ? 'utf-16le' : 'utf-8').decode(bytes).replace(/^\uFEFF/, ''); } catch { return null; }
}

/** Attach the sidecar to an exported file's text (unknown format: unchanged). */
export function attachSidecar(format, text, circuit, nets) {
  const f = SIDECAR_FORMATS[format];
  if (!f || !circuit) return text;
  try { return f.attach(text, circuitSidecar(circuit, nets)); } catch { return text; }
}

/**
 * Apply a sidecar to a finished import. Intact: the sidecar's circuit, with
 * the bare import's other fields (analyses, directives) kept. Edited: the
 * bare import, with a warning naming what was not restored.
 */
export function applySidecar(format, input, bare) {
  const f = SIDECAR_FORMATS[format];
  const text = asText(input);
  const hit = f && text !== null && f.read(text);
  if (!hit) return bare;
  if (!hit.intact) {
    return { ...bare, warnings: [...(bare.warnings || []),
      'This file was edited after BrickWright exported it, so its BrickWright identity block '
      + 'was ignored: parts the format cannot hold (controllers, rail symbols) are not restored.'] };
  }
  const { parts, wires } = sidecarCircuit(hit.sidecar);
  return { ...bare, parts, wires, unmapped: [], warnings: [],
    sidecar: { restored: parts.length } };
}
