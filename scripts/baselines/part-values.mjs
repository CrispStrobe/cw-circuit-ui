/**
 * Exact component values from the source circuit JSON (`src.c.parts[].params`)
 * for every baseline input format. Our logic circuits often omit a value;
 * only then is an explicit placeholder used (recorded here as fallback).
 */
const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const trim = (v) => String(Number(v.toPrecision(6)));
export function eng(v, unit) {
  if (!finite(v)) return '';
  const a = Math.abs(v);
  if (unit === 'Ω') {
    if (a >= 1e6) return `${trim(v / 1e6)} MΩ`;
    if (a >= 1e3) return `${trim(v / 1e3)} kΩ`;
    return `${trim(v)} Ω`;
  }
  if (unit === 'F') {
    if (a >= 1e-3) return `${trim(v)} F`;
    if (a >= 1e-6) return `${trim(v * 1e6)} µF`;
    if (a >= 1e-9) return `${trim(v * 1e9)} nF`;
    return `${trim(v * 1e12)} pF`;
  }
  if (unit === 'H') {
    if (a >= 1) return `${trim(v)} H`;
    if (a >= 1e-3) return `${trim(v * 1e3)} mH`;
    return `${trim(v * 1e6)} µH`;
  }
  if (unit === 'V') return `${trim(v)} V`;
  if (unit === 'A') {
    if (a < 1e-3) return `${trim(v * 1e6)} µA`;
    if (a < 1) return `${trim(v * 1e3)} mA`;
    return `${trim(v)} A`;
  }
  return `${trim(v)}${unit ? ' ' + unit : ''}`;
}
const num = (v) => (finite(v) ? String(v) : null);

/** Shared params lookup with a small cache keyed on the loadSource result. */
const cache = new WeakMap();
export function paramsMap(src) {
  if (!src || typeof src !== 'object') return new Map();
  if (cache.has(src)) return cache.get(src);
  const m = new Map();
  for (const p of (src.c?.parts || [])) m.set(p.id, p.params || {});
  cache.set(src, m);
  return m;
}
export function paramsOf(src, partId) { return paramsMap(src).get(partId) || {}; }

/**
 * Return the exact value in each adapter's native vocabulary.
 * `spice` is the numeric/text token written to a SPICE element card;
 * `tsc` props are merged into the real tscircuit component; `cg` is the value
 * string passed to circuitgen (which formats bare quantities itself);
 * `display` is for generic text fields.
 */
export function valueFor(kind, params = {}) {
  const p = params || {};
  switch (kind) {
    case 'resistor':
    case 'ldr':
    case 'ntc': {
      const ohms = finite(p.ohms) ? p.ohms : (kind === 'resistor' ? 1000 : 1000);
      const sp = num(ohms);
      return { ohms, spice: sp, display: eng(ohms, 'Ω'), tsc: { resistance: sp }, cg: sp };
    }
    case 'capacitor':
    case 'polarized_cap': {
      const farads = finite(p.farads) ? p.farads : 1e-6;
      const sp = num(farads);
      const tsc = { capacitance: sp };
      if (kind === 'polarized_cap') tsc.polarized = true;
      return { farads, spice: sp, display: eng(farads, 'F'), tsc, cg: sp };
    }
    case 'inductor': {
      const h = finite(p.henrys) ? p.henrys : finite(p.henries) ? p.henries : 1e-3;
      const sp = num(h);
      return { henrys: h, spice: sp, display: eng(h, 'H'), tsc: { inductance: sp }, cg: sp };
    }
    case 'vsource':
    case 'battery': {
      const volts = finite(p.volts) ? p.volts : 5;
      const sp = num(volts);
      return { volts, spice: sp, display: eng(volts, 'V'), tsc: { voltage: sp }, cg: sp };
    }
    case 'isource': {
      const amps = finite(p.amps) ? p.amps : 1e-3;
      const sp = num(amps);
      return { amps, spice: sp, display: eng(amps, 'A'), tsc: {}, cg: sp };
    }
    case 'led': {
      const color = typeof p.color === 'string' ? p.color : 'red';
      const vf = finite(p.vf) ? p.vf : 2;
      return { color, vf, spice: 'LEDMOD', display: color, tsc: {}, cg: color };
    }
    case 'diode':
    case 'zener': {
      const vf = finite(p.vf) ? p.vf : 0.7;
      return { vf, spice: kind === 'zener' ? 'ZENERMOD' : 'DMOD', display: eng(vf, 'V'), tsc: {}, cg: `${trim(vf)}V` };
    }
    case 'npn':
    case 'pnp': {
      const beta = finite(p.beta) ? p.beta : null;
      return {
        beta, spice: kind === 'npn' ? 'QNPN' : 'QPNP',
        display: `${kind.toUpperCase()}${beta != null ? ` β=${beta}` : ''}`,
        tsc: { type: kind }, cg: kind.toUpperCase(),
      };
    }
    case 'tip120': {
      const beta = finite(p.beta) ? p.beta : null;
      return { beta, spice: 'QNPN', display: `NPN${beta != null ? ` β=${beta}` : ''}`, tsc: { type: 'npn' }, cg: 'NPN' };
    }
    case 'button':
    case 'switch': {
      return { spice: '0', display: 'SW', tsc: {}, cg: 'SW' };
    }
    case 'potentiometer': {
      const ohms = finite(p.ohms) ? p.ohms : 10000;
      const sp = num(ohms);
      return { ohms, spice: sp, display: eng(ohms, 'Ω'), tsc: { maxResistance: sp }, cg: eng(ohms, 'Ω') };
    }
    case 'speaker':
    case 'earphone': {
      const ohms = finite(p.ohms) ? p.ohms : 8;
      return { ohms, spice: num(ohms), display: eng(ohms, 'Ω'), tsc: {}, cg: eng(ohms, 'Ω') };
    }
    case 'dc_motor': {
      const ohms = finite(p.windingR) ? p.windingR : null;
      return { ohms, spice: ohms != null ? num(ohms) : '1k', display: ohms != null ? eng(ohms, 'Ω') : 'motor', tsc: {}, cg: ohms != null ? eng(ohms, 'Ω') : 'motor' };
    }
    default: {
      if (finite(p.ohms)) return { ohms: p.ohms, spice: num(p.ohms), display: eng(p.ohms, 'Ω'), tsc: {}, cg: eng(p.ohms, 'Ω') };
      if (finite(p.volts)) return { volts: p.volts, spice: num(p.volts), display: eng(p.volts, 'V'), tsc: {}, cg: eng(p.volts, 'V') };
      if (finite(p.farads)) return { farads: p.farads, spice: num(p.farads), display: eng(p.farads, 'F'), tsc: {}, cg: eng(p.farads, 'F') };
      return { spice: null, display: kind, tsc: {}, cg: kind };
    }
  }
}
