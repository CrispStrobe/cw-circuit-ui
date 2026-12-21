/**
 * Falstad / CircuitJS1 text-circuit importer (.txt / .circuitjs).
 *
 * CircuitJS1's saved format is a tiny line-oriented dump:
 *
 *   $ 1 5.0E-6 10 52 5.0
 *   v 80 240 80 160 0 0 40 5 0 0 0.5
 *   r 80 160 160 160 0 1000
 *   c 160 160 160 240 0 1e-6 0 0
 *   g 160 240 160 256 0
 *
 * The header starts with `$` and carries the view options (bit 2 of the
 * options word is the small-grid flag). Each following line is one element:
 * a type code (a single letter, or a decimal number for newer elements),
 * two endpoint coordinates, a flags word, then type-specific parameters.
 *
 * CONNECTIVITY IS GEOMETRIC. CircuitJS joins two posts when they occupy the
 * exact same integer point, and a wire (`w`) joins its two endpoint points.
 * It has no T-junction rule: a wire endpoint that lands on the middle of
 * another wire is not connected unless the author split the wire there.
 * Multi-terminal elements compute their posts from the endpoints and flags:
 *   - transistor `t`: base = point1; collector / emitter are offset from
 *     point2 by 16 px, with the side determined by NPN/PNP and FLAG_FLIP;
 *   - op-amp `a`: inverting/non-inverting inputs are offset from point1 by
 *     +/- (8 * size) px; output is point2; FLAG_SWAP exchanges the inputs;
 *   - gates 150..154: inputs are stacked around point1, output is point2;
 *   - potentiometer 174: wiper is offset from the body midpoint; the body
 *     snaps its length to the grid;
 *   - SPDT switch `S`: common = point1, the two throws are offset from
 *     point2.
 *
 * CLEAN ROOM. The format facts above were read from CircuitJS1's published
 * source (pfalstad/circuitjs1, GPL-2.0) and the element geometry was
 * re-derived from its `getPost`/`setPoints` rules. No upstream code is
 * copied; this parser and the mapping tables are ours.
 *
 * Everything that cannot become an engine part is reported in `unmapped[]`
 * with a warning, and non-electrical annotations (text, scopes, outputs,
 * custom-model directives) are listed in `ignored[]`. Nothing is silently
 * dropped.
 *
 * @module
 */

const GATE_KINDS = {
  150: 'gate_and',
  151: 'gate_nand',
  152: 'gate_or',
  153: 'gate_nor',
  154: 'gate_xor',
};

const ANNOTATION_TYPES = new Set(['o', 'h', 'x', 'O', '%', '?', 'B', '!', '.']);

const PREFIXES = {
  r: 'r', c: 'c', l: 'l', d: 'd', z: 'z', led: 'led', t: 'q', a: 'u',
  174: 'rv', v: 'v', R: 'v', i: 'i', s: 'sw', S: 'sw', g: 'gnd',
  p: 'meter', gate: 'u',
};

function num(token, fallback = NaN) {
  const v = Number(token);
  return Number.isFinite(v) ? v : fallback;
}

function pointKey(p) {
  return `${p.x},${p.y}`;
}

function makeId(prefix, used) {
  let i = 1;
  let id = `${prefix}${i}`;
  while (used.has(id)) id = `${prefix}${++i}`;
  used.add(id);
  return id;
}

/**
 * CircuitJS `interpPoint(a, b, f, g)`:
 * linear interpolation f from a to b plus perpendicular offset g pixels,
 * with its integer rounding (floor(value + 0.48)).
 */
function interpPoint(a, b, f, g = 0) {
  const gx = b.y - a.y;
  const gy = a.x - b.x;
  const len = Math.hypot(gx, gy);
  const ox = len ? (g * gx) / len : 0;
  const oy = len ? (g * gy) / len : 0;
  return {
    x: Math.floor(a.x * (1 - f) + b.x * f + ox + 0.48),
    y: Math.floor(a.y * (1 - f) + b.y * f + oy + 0.48),
  };
}

/** The two points produced by CircuitJS `interpPoint2`. */
function interpPoint2(a, b, f, g) {
  const gx = b.y - a.y;
  const gy = a.x - b.x;
  const len = Math.hypot(gx, gy);
  const ox = len ? (g * gx) / len : 0;
  const oy = len ? (g * gy) / len : 0;
  const baseX = a.x * (1 - f) + b.x * f;
  const baseY = a.y * (1 - f) + b.y * f;
  return [
    { x: Math.floor(baseX + ox + 0.48), y: Math.floor(baseY + oy + 0.48) },
    { x: Math.floor(baseX - ox + 0.48), y: Math.floor(baseY - oy + 0.48) },
  ];
}

function axisSign(dx, dy) {
  if (dy === 0) return Math.sign(dx);
  return Math.sign(dy);
}

function transistorPosts(x, y, x2, y2, flags, pnpFlag) {
  const p1 = { x, y };
  const p2 = { x: x2, y: y2 };
  const dx = x2 - x;
  const dy = y2 - y;
  let dsign = axisSign(dx, dy);
  if ((flags & 1) !== 0) dsign = -dsign;          // FLAG_FLIP (swap E/C)
  const pnp = pnpFlag < 0 ? -1 : 1;
  const hs2 = 16 * dsign * pnp;
  const [collector, emitter] = interpPoint2(p1, p2, 1, hs2);
  return { base: p1, collector, emitter };
}

function opampPosts(x, y, x2, y2, flags) {
  const p1 = { x, y };
  const p2 = { x: x2, y: y2 };
  const dx = x2 - x;
  const dy = y2 - y;
  const dsign = axisSign(dx, dy);
  const opsize = (flags & 2) !== 0 ? 1 : 2;       // FLAG_SMALL
  let hs = 8 * opsize * dsign;
  if ((flags & 1) !== 0) hs = -hs;                 // FLAG_SWAP
  const [inn, inp] = interpPoint2(p1, p2, 0, hs);
  return { inn, inp, out: p2 };
}

function gatePosts(x, y, x2, y2, flags, inputCount) {
  const p1 = { x, y };
  const p2 = { x: x2, y: y2 };
  const gsize = (flags & 1) !== 0 ? 1 : 2;        // FLAG_SMALL
  const gheight = 8 * gsize;
  const posts = [];
  let i0 = Math.trunc(-inputCount / 2);
  for (let i = 0; i < inputCount; i++, i0++) {
    if (i0 === 0 && (inputCount & 1) === 0) i0++;
    posts.push(interpPoint(p1, p2, 0, gheight * i0));
  }
  return { inputs: posts, out: p2 };
}

function potPosts(x, y, x2, y2, gridSize) {
  const p1 = { x, y };
  const dx = x2 - x;
  const dy = y2 - y;
  let p2 = { x: x2, y: y2 };
  let offset = 0;
  if (Math.abs(dx) > Math.abs(dy)) {
    const myLen = 2 * gridSize * Math.sign(dx)
      * Math.trunc((Math.abs(dx) + 2 * gridSize - 1) / (2 * gridSize));
    p2 = { x: p1.x + myLen, y: p1.y };
    offset = dx < 0 ? dy : -dy;
  } else {
    const myLen = 2 * gridSize * Math.sign(dy)
      * Math.trunc((Math.abs(dy) + 2 * gridSize - 1) / (2 * gridSize));
    if (dy !== 0) {
      p2 = { x: p1.x, y: p1.y + myLen };
      offset = dy > 0 ? dx : -dx;
    }
  }
  if (offset === 0) offset = gridSize;
  return { a: p1, b: p2, wiper: interpPoint(p1, p2, 0.5, offset) };
}

function spdtPosts(x, y, x2, y2, throwCount) {
  const p1 = { x, y };
  const p2 = { x: x2, y: y2 };
  const throws = [];
  const half = Math.trunc((throwCount - 1) / 2);
  for (let i = 0; i < throwCount; i++) {
    let hs = -16 * (i - half);
    if (throwCount === 2 && i === 0) hs = 16;
    throws.push(interpPoint(p1, p2, 1, hs));
  }
  return { common: p1, throws };
}

function parseVoltage(tokens, start) {
  // waveform, frequency, maxVoltage, bias, phaseShift, dutyCycle
  const waveform = num(tokens[start], 0);
  const frequency = num(tokens[start + 1], 40);
  const maxVoltage = num(tokens[start + 2], 5);
  const bias = num(tokens[start + 3], 0);
  const phaseShift = num(tokens[start + 4], 0);
  const dutyCycle = num(tokens[start + 5], 0.5);
  return { waveform, frequency, maxVoltage, bias, phaseShift, dutyCycle };
}

function ledColor(r, g, b) {
  if (r > 0.5 && g > 0.5 && b < 0.5) return 'yellow';
  if (r > 0.5 && g < 0.5 && b < 0.5) return 'red';
  if (r < 0.5 && g > 0.5 && b < 0.5) return 'green';
  if (r < 0.5 && g < 0.5 && b > 0.5) return 'blue';
  if (r > 0.5 && g < 0.5 && b > 0.5) return 'magenta';
  if (r < 0.5 && g > 0.5 && b > 0.5) return 'cyan';
  if (r > 0.5 && g > 0.5 && b > 0.5) return 'white';
  return 'red';
}

/**
 * Does this text look like a CircuitJS1 saved circuit?
 *
 * Content first: the `$` options line is the format's magic, and at least
 * one element line with numeric coordinates must follow it. A `.circuitjs`
 * filename is only a fallback in detect.js.
 *
 * @param {string} text
 * @returns {boolean}
 */
export function looksLikeCircuitJs(text) {
  if (typeof text !== 'string' || !text.trim()) return false;
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  if (lines.length < 2) return false;
  if (!/^\$\s+-?\d/.test(lines[0])) return false;
  return lines.slice(1).some(line => {
    if (/^\$\s/.test(line)) return false;
    const tokens = line.split(/[ \t]+/);
    return tokens.length >= 6 && /^\d+$/.test(tokens[1])
      && /^-?\d+$/.test(tokens[2]) && /^-?\d+$/.test(tokens[3])
      && /^-?\d+$/.test(tokens[4]) && /^-?\d+$/.test(tokens[5]);
  });
}

/**
 * Import a CircuitJS1 text circuit.
 *
 * @param {string} text
 * @returns {{ parts: Array, wires: Array, warnings: string[], unmapped: Array, ignored: Array }}
 */
export function importCircuitJs(text) {
  const parts = [];
  const unmapped = [];
  const ignored = [];
  const warnings = [];
  if (typeof text !== 'string' || !text.trim()) {
    return { parts, wires: [], warnings: ['Empty CircuitJS input'], unmapped, ignored };
  }

  const usedIds = new Set();
  const wireEdges = [];        // [point, point]
  const namedPoints = [];      // {point, name}
  const partPosts = [];        // { part, posts: [{ point, terminal }] }
  const groundPoints = [];     // points that are the global ground node
  const railNegatives = [];    // synthetic neg posts of one-post rails
  let gridSize = 16;
  let sawElement = false;

  const lines = text.split(/\r?\n/);
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
    const raw = lines[lineIndex];
    const line = raw.trim();
    if (!line) continue;
    const tokens = line.split(/[ \t]+/);
    const typeToken = tokens[0];
    const lineNo = lineIndex + 1;

    if (typeToken[0] === '$') {
      // Header/options line: `$ flags timeStep ...`; bit 2 = small grid.
      const flags = num(tokens[1], 0);
      gridSize = (Math.trunc(flags) & 2) !== 0 ? 8 : 16;
      continue;
    }

    const numericType = /^\d+$/.test(typeToken) ? Number(typeToken) : null;
    const typeKey = numericType !== null ? numericType : typeToken[0];

    if (ANNOTATION_TYPES.has(typeKey)) {
      ignored.push({
        line: lineNo,
        type: String(typeKey),
        reason: typeKey === 'o' ? 'scope'
          : typeKey === 'h' ? 'hint'
            : typeKey === 'x' ? 'text'
              : typeKey === 'O' ? 'output marker (one-terminal display, not a circuit component)'
                : 'model/directive line',
      });
      continue;
    }

    const x = num(tokens[1]);
    const y = num(tokens[2]);
    const x2 = num(tokens[3]);
    const y2 = num(tokens[4]);
    const flags = num(tokens[5], 0);
    if (![x, y, x2, y2, flags].every(Number.isFinite)) {
      const reason = `malformed CircuitJS line ${lineNo}: expected coordinates and flags`;
      warnings.push(reason);
      unmapped.push({ ref: `line ${lineNo}`, value: typeToken, libsource: `circuitjs:${typeToken}`, reason });
      continue;
    }

    const fail = (why) => {
      warnings.push(`Unmapped CircuitJS element "${typeToken}" on line ${lineNo}: ${why}`);
      unmapped.push({
        ref: `line ${lineNo}`, value: typeToken,
        libsource: `circuitjs:${typeToken}`, reason: why,
      });
    };
    const addPart = (prefix, kind, params, posts) => {
      const id = makeId(prefix, usedIds);
      parts.push({ id, kind, params: params || {}, x, y });
      partPosts.push({ part: parts[parts.length - 1], posts });
      return id;
    };

    sawElement = true;

    if (typeKey === 'w') {
      wireEdges.push([{ x, y }, { x: x2, y: y2 }]);
      continue;
    }

    if (typeKey === 'g') {
      const id = addPart(PREFIXES.g, 'gnd', {}, [{ point: { x, y }, terminal: 'gnd' }]);
      groundPoints.push({ x, y });
      void id;
      continue;
    }

    if (typeKey === 'r') {
      const ohms = num(tokens[6]);
      if (!Number.isFinite(ohms)) { fail('missing resistance'); continue; }
      addPart(PREFIXES.r, 'resistor', { ohms }, [
        { point: { x, y }, terminal: 'a' },
        { point: { x: x2, y: y2 }, terminal: 'b' },
      ]);
      continue;
    }

    if (typeKey === 'c') {
      const farads = num(tokens[6]);
      if (!Number.isFinite(farads)) { fail('missing capacitance'); continue; }
      addPart(PREFIXES.c, 'capacitor', { farads }, [
        { point: { x, y }, terminal: 'a' },
        { point: { x: x2, y: y2 }, terminal: 'b' },
      ]);
      continue;
    }

    if (typeKey === 'l') {
      const henrys = num(tokens[6]);
      if (!Number.isFinite(henrys)) { fail('missing inductance'); continue; }
      addPart(PREFIXES.l, 'inductor', { henrys }, [
        { point: { x, y }, terminal: 'a' },
        { point: { x: x2, y: y2 }, terminal: 'b' },
      ]);
      continue;
    }

    if (typeKey === 'd' || typeKey === 'z') {
      const params = {};
      let index = 6;
      if ((flags & 2) !== 0) {
        // model-name token; keep it as a display note only
        const model = tokens[index++];
        if (model) params._model = model;
      } else if ((flags & 1) !== 0) {
        const fwdrop = num(tokens[index++]);
        if (Number.isFinite(fwdrop)) params.vf = fwdrop;
      }
      addPart(PREFIXES[typeKey], typeKey === 'z' ? 'zener' : 'diode', params, [
        { point: { x, y }, terminal: 'anode' },
        { point: { x: x2, y: y2 }, terminal: 'cathode' },
      ]);
      continue;
    }

    if (typeKey === 162) {
      const params = {};
      let index = 6;
      if ((flags & 2) !== 0) {
        const model = tokens[index++];
        if (model) params._model = model;
      } else if ((flags & 1) !== 0) {
        const fwdrop = num(tokens[index++]);
        if (Number.isFinite(fwdrop)) params.vf = fwdrop;
      }
      const colorR = num(tokens[index], 1);
      const colorG = num(tokens[index + 1], 0);
      const colorB = num(tokens[index + 2], 0);
      params.color = ledColor(colorR, colorG, colorB);
      addPart(PREFIXES.led, 'led', params, [
        { point: { x, y }, terminal: 'anode' },
        { point: { x: x2, y: y2 }, terminal: 'cathode' },
      ]);
      continue;
    }

    if (typeKey === 't') {
      const pnpFlag = num(tokens[6], 1);
      const kind = pnpFlag < 0 ? 'pnp' : 'npn';
      const params = {};
      const beta = num(tokens[9]);
      if (Number.isFinite(beta) && beta > 0) params.beta = beta;
      const model = tokens[10];
      if (model) params._model = model;
      const posts = transistorPosts(x, y, x2, y2, Math.trunc(flags), pnpFlag);
      addPart(PREFIXES.t, kind, params, [
        { point: posts.base, terminal: 'base' },
        { point: posts.collector, terminal: 'collector' },
        { point: posts.emitter, terminal: 'emitter' },
      ]);
      continue;
    }

    if (typeKey === 'a') {
      const params = {};
      const gain = num(tokens[11]);
      if (Number.isFinite(gain) && gain > 0) params.gain = gain;
      const posts = opampPosts(x, y, x2, y2, Math.trunc(flags));
      addPart(PREFIXES.a, 'opamp', params, [
        { point: posts.inp, terminal: 'inp' },
        { point: posts.inn, terminal: 'inn' },
        { point: posts.out, terminal: 'out' },
      ]);
      continue;
    }

    if (GATE_KINDS[typeKey]) {
      const inputCount = num(tokens[6], 2);
      if (!Number.isInteger(inputCount) || inputCount !== 2) {
        fail(`gate with ${inputCount} inputs cannot be represented by the 2-input engine gate`);
        continue;
      }
      const posts = gatePosts(x, y, x2, y2, Math.trunc(flags), inputCount);
      addPart(PREFIXES.gate, GATE_KINDS[typeKey], {}, [
        { point: posts.inputs[0], terminal: 'in0' },
        { point: posts.inputs[1], terminal: 'in1' },
        { point: posts.out, terminal: 'out' },
      ]);
      continue;
    }

    if (typeKey === 174) {
      const ohms = num(tokens[6]);
      const position = num(tokens[7], 0.5);
      if (!Number.isFinite(ohms)) { fail('missing potentiometer resistance'); continue; }
      const params = { ohms };
      if (Number.isFinite(position)) params.position = position;
      const posts = potPosts(x, y, x2, y2, gridSize);
      addPart(PREFIXES[174], 'potentiometer', params, [
        { point: posts.a, terminal: 'a' },
        { point: posts.b, terminal: 'b' },
        { point: posts.wiper, terminal: 'wiper' },
      ]);
      continue;
    }

    if (typeKey === 'v' || typeKey === 'i') {
      if (typeKey === 'v') {
        const wave = parseVoltage(tokens, 6);
        const volts = wave.waveform === 0 ? wave.maxVoltage + wave.bias : wave.bias;
        if (wave.waveform !== 0) {
          warnings.push(`CircuitJS source on line ${lineNo}: waveform ${wave.waveform} imported at its DC bias ${biasText(volts)} V`);
        }
        addPart(PREFIXES.v, 'vsource', { volts }, [
          { point: { x: x2, y: y2 }, terminal: 'pos' },
          { point: { x, y }, terminal: 'neg' },
        ]);
      } else {
        const amps = num(tokens[6], 0.01);
        addPart(PREFIXES.i, 'isource', { amps }, [
          { point: { x: x2, y: y2 }, terminal: 'pos' },
          { point: { x, y }, terminal: 'neg' },
        ]);
      }
      continue;
    }

    if (typeKey === 'R') {
      const wave = parseVoltage(tokens, 6);
      const volts = wave.waveform === 0 ? wave.maxVoltage + wave.bias : wave.bias;
      if (wave.waveform !== 0) {
        warnings.push(`CircuitJS rail on line ${lineNo}: waveform ${wave.waveform} imported at its DC bias ${biasText(volts)} V`);
      }
      const id = addPart(PREFIXES.R, 'vsource', { volts }, [
        { point: { x, y }, terminal: 'pos' },
      ]);
      // A RailElm is a one-post source referenced to CircuitJS's global
      // ground node; give our two-terminal vsource its missing neg terminal
      // tied to the global ground net.
      railNegatives.push({ key: `@${id}:neg`, part: parts[parts.length - 1] });
      continue;
    }

    if (typeKey === 's') {
      const position = num(tokens[6], 1);
      const momentary = tokens[7] === 'true';
      const kind = momentary ? 'button' : 'switch';
      const params = {};
      if (position === 0) params.closed = true;
      addPart(PREFIXES.s, kind, params, [
        { point: { x, y }, terminal: 'a' },
        { point: { x: x2, y: y2 }, terminal: 'b' },
      ]);
      continue;
    }

    if (typeKey === 'S') {
      const throwCount = num(tokens[9], 2);
      if (!Number.isInteger(throwCount) || throwCount !== 2) {
        fail(`SPDT/throw switch with ${throwCount} throws cannot be represented by the 2-throw slide_switch`);
        continue;
      }
      const position = num(tokens[6], 0);
      const params = {};
      if (Number.isFinite(position)) params.position = position;
      const posts = spdtPosts(x, y, x2, y2, throwCount);
      addPart(PREFIXES.S, 'slide_switch', params, [
        { point: posts.common, terminal: 'com' },
        { point: posts.throws[0], terminal: 'a' },
        { point: posts.throws[1], terminal: 'b' },
      ]);
      continue;
    }

    if (typeKey === 'p') {
      // ProbeElm is a two-post voltage probe.
      addPart(PREFIXES.p, 'meter', { mode: 'voltage', inputOhms: 10e6 }, [
        { point: { x, y }, terminal: 'probe_a' },
        { point: { x: x2, y: y2 }, terminal: 'probe_b' },
      ]);
      continue;
    }

    if (typeKey === 207) {
      // LabeledNodeElm: a one-post wire joined by its text label.
      const label = tokens[6] || '';
      if (!label) { fail('labeled node has no text'); continue; }
      namedPoints.push({ point: { x, y }, name: label });
      continue;
    }

    fail('unknown element type');
  }

  if (!sawElement && parts.length === 0 && unmapped.length === 0) {
    warnings.push('No CircuitJS elements found');
  }

  // If a rail needs a ground reference but the drawing has no ground symbol,
  // create one explicit gnd part for the implicit global ground node.
  if (railNegatives.length > 0 && groundPoints.length === 0) {
    const gndId = makeId(PREFIXES.g, usedIds);
    const gndPart = { id: gndId, kind: 'gnd', params: {}, x: 0, y: 0 };
    parts.push(gndPart);
    partPosts.push({
      part: gndPart,
      posts: [{ key: `@${gndId}:gnd`, terminal: 'gnd' }],
    });
    groundPoints.push({ key: `@${gndId}:gnd` });
  }

  // ── union-find over points ───────────────────────────────────────
  const parent = new Map();
  const find = (k) => {
    if (!parent.has(k)) parent.set(k, k);
    let r = k;
    while (parent.get(r) !== r) r = parent.get(r);
    while (parent.get(k) !== r) {
      const next = parent.get(k);
      parent.set(k, r);
      k = next;
    }
    return r;
  };
  const union = (a, b) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };

  for (const edge of wireEdges) union(pointKey(edge[0]), pointKey(edge[1]));
  for (const { point, name } of namedPoints) union(pointKey(point), `label:${name}`);

  // Every ground symbol and every one-post rail's negative terminal shares
  // CircuitJS's global ground node 0.
  const GROUND = 'circuitjs:ground';
  find(GROUND);
  for (const gp of groundPoints) {
    const k = gp.key || pointKey(gp);
    union(k, GROUND);
  }
  for (const { key } of railNegatives) union(key, GROUND);

  // Attach every part terminal to its net.
  const byNet = new Map();
  const addTerminal = (key, partId, terminal) => {
    const root = find(key);
    if (!byNet.has(root)) byNet.set(root, []);
    byNet.get(root).push({ part: partId, terminal });
  };
  for (const { part, posts } of partPosts) {
    for (const post of posts) {
      const key = post.key || pointKey(post.point);
      find(key);
      addTerminal(key, part.id, post.terminal);
    }
  }
  for (const { key, part } of railNegatives) {
    find(key);
    addTerminal(key, part.id, 'neg');
  }

  // Star from the first terminal of each net, same as eagle.js.
  const wires = [];
  for (const refs of byNet.values()) {
    const seen = new Set();
    const uniq = [];
    for (const r of refs) {
      const k = `${r.part} ${r.terminal}`;
      if (seen.has(k)) continue;
      seen.add(k);
      uniq.push(r);
    }
    for (let i = 1; i < uniq.length; i++) {
      wires.push({
        from: uniq[0].part, fromTerminal: uniq[0].terminal,
        to: uniq[i].part, toTerminal: uniq[i].terminal,
      });
    }
  }

  if (ignored.length) {
    warnings.push(`${ignored.length} CircuitJS annotation/directive line(s) skipped (text, scopes, outputs, model directives)`);
  }
  if (!parts.length && unmapped.length === 0) {
    warnings.push('No mappable CircuitJS components found');
  }

  return { parts, wires, warnings, unmapped, ignored };
}

function biasText(v) {
  return Number.isFinite(v) ? String(Number(v.toPrecision(6))) : '0';
}
