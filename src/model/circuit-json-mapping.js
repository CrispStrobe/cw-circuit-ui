/**
 * Bidirectional kind/value mapping for tscircuit Circuit JSON.
 *
 * Circuit JSON's `source_component.ftype` vocabulary is deliberately small:
 * a handful of simple_* parts plus simple_chip for everything else. This
 * table is the single place where our catalogue kinds are mapped onto it
 * (and back), so the exporter, importer and the loss report cannot drift
 * apart.
 *
 * Kinds with an exact ftype round-trip their kind and value field. Kinds
 * whose behaviour has no Circuit JSON field (photoresistor, NTC, zener,
 * RGB LED, battery chemistry, specific op-amp models…) map to the nearest
 * ftype and carry a `lossy` note that the exporter reports. Kinds with no
 * equivalent at all fall back to `simple_chip` with every terminal preserved
 * as a source_port; the loss report names them.
 *
 * @module
 */

import { parseSi } from './si.js';
import { PART_SYMBOLS } from '../data/easyeda-symbols.js';
import { registeredKinds } from './parts-registry.js';

/** Coerce a parameter to a finite number, accepting SI strings like "4k7". */
export function toCircuitJsonNumber(value, fallback = 0) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const s = value.trim().replace(/[ΩohmFHVAs]+$/i, '');
    if (!s) return fallback;
    // 4k7 is a common resistor spelling: 4.7k.
    const compact = /^([0-9]+)([pnuµmkKMG])([0-9]+)$/.exec(s);
    if (compact) {
      const parsed = parseSi(`${compact[1]}.${compact[3]}${compact[2]}`);
      if (Number.isFinite(parsed)) return parsed;
    }
    const parsed = parseSi(s);
    if (Number.isFinite(parsed)) return parsed;
    const n = Number(s);
    if (Number.isFinite(n)) return n;
  }
  return fallback;
}

const OPAMP_KINDS = [
  'opamp', 'lm741', 'lt1001', 'lt1006', 'lt1007', 'lt1007_channel',
  'ad711', 'ad711_channel', 'lt1014', 'lt1014_channel', 'adtl082',
  'adtl082_channel', 'lt1678', 'lt1678_channel', 'ad8541', 'ad8541_channel',
  'ad8602', 'ad8602_channel', 'ada4522_1', 'ada4522_1_channel', 'op747',
  'op747_channel', 'op07', 'op27',
];

/**
 * kind → { ftype, values(params), paramKeys, lossy? }.
 * `paramKeys` is used by the exporter to report parameters that Circuit
 * JSON cannot carry for this kind.
 */
export const KIND_TO_CIRCUIT_JSON = {
  resistor: {
    ftype: 'simple_resistor', paramKeys: ['ohms'],
    values: p => ({ resistance: toCircuitJsonNumber(p.ohms, 1000) }),
  },
  ldr: {
    ftype: 'simple_resistor', paramKeys: ['ohms'],
    lossy: 'photoresistor response has no Circuit JSON ftype; exported as simple_resistor',
    values: p => ({ resistance: toCircuitJsonNumber(p.ohms ?? p.rLight, 10000) }),
  },
  ntc: {
    ftype: 'simple_resistor', paramKeys: ['r25', 'ohms'],
    lossy: 'NTC thermistor model has no Circuit JSON ftype; exported as simple_resistor',
    values: p => ({ resistance: toCircuitJsonNumber(p.r25 ?? p.ohms, 10000) }),
  },
  capacitor: {
    ftype: 'simple_capacitor', paramKeys: ['farads'],
    values: p => ({ capacitance: toCircuitJsonNumber(p.farads, 1e-7) }),
  },
  polarized_cap: {
    ftype: 'simple_capacitor', paramKeys: ['farads'],
    lossy: 'polarity has no simple_capacitor field; pos/neg terminal names are preserved as ports',
    values: p => ({ capacitance: toCircuitJsonNumber(p.farads, 1e-7) }),
  },
  inductor: {
    ftype: 'simple_inductor', paramKeys: ['henrys', 'henries'],
    values: p => ({ inductance: toCircuitJsonNumber(p.henrys ?? p.henries, 1e-3) }),
  },
  diode: {
    ftype: 'simple_diode', paramKeys: [],
  },
  zener: {
    ftype: 'simple_diode', paramKeys: [],
    lossy: 'zener breakdown voltage has no simple_diode field; exported as simple_diode',
  },
  led: {
    ftype: 'simple_led', paramKeys: ['color'],
    values: p => (p.color != null ? { color: String(p.color) } : {}),
  },
  rgb_led: {
    ftype: 'simple_led', paramKeys: [],
    lossy: 'RGB LED channels/colors have no simple_led representation; all four ports preserved',
  },
  npn: {
    ftype: 'simple_transistor', paramKeys: [],
    values: () => ({ transistor_type: 'npn' }),
  },
  pnp: {
    ftype: 'simple_transistor', paramKeys: [],
    values: () => ({ transistor_type: 'pnp' }),
  },
  tip120: {
    ftype: 'simple_transistor', paramKeys: [],
    lossy: 'Darlington power transistor model lost; exported as simple_transistor (npn)',
    values: () => ({ transistor_type: 'npn' }),
  },
  nmos: {
    ftype: 'simple_mosfet', paramKeys: [],
    values: () => ({ channel_type: 'n', mosfet_mode: 'enhancement' }),
  },
  pmos: {
    ftype: 'simple_mosfet', paramKeys: [],
    values: () => ({ channel_type: 'p', mosfet_mode: 'enhancement' }),
  },
  button: {
    ftype: 'simple_push_button', paramKeys: [],
  },
  switch: {
    ftype: 'simple_switch', paramKeys: [],
  },
  slide_switch: {
    ftype: 'simple_switch', paramKeys: [],
    lossy: 'SPDT slide switch exported as simple_switch; all three ports (a/com/b) preserved',
  },
  vsource: {
    ftype: 'simple_power_source', paramKeys: ['volts', 'v'],
    values: p => ({ voltage: toCircuitJsonNumber(p.volts ?? p.v, 0) }),
  },
  battery_aa: {
    ftype: 'simple_power_source', paramKeys: ['volts'],
    lossy: 'battery chemistry/package lost; exported as simple_power_source',
    values: p => ({ voltage: toCircuitJsonNumber(p.volts, 1.5) }),
  },
  battery_9v: {
    ftype: 'simple_power_source', paramKeys: ['volts'],
    lossy: 'battery chemistry/package lost; exported as simple_power_source',
    values: p => ({ voltage: toCircuitJsonNumber(p.volts, 9) }),
  },
  battery_coin: {
    ftype: 'simple_power_source', paramKeys: ['volts'],
    lossy: 'battery chemistry/package lost; exported as simple_power_source',
    values: p => ({ voltage: toCircuitJsonNumber(p.volts, 3) }),
  },
  isource: {
    ftype: 'simple_current_source', paramKeys: ['amps'],
    values: p => ({ current: toCircuitJsonNumber(p.amps, 0) }),
  },
  potentiometer: {
    ftype: 'simple_potentiometer', paramKeys: ['ohms'],
    values: p => ({ max_resistance: toCircuitJsonNumber(p.ohms, 10000) }),
  },
  // Our generic chip kind (dynamic terminal list) is exactly Circuit JSON's
  // simple_chip; its ports carry the terminals and params.pins is rebuilt on
  // import from those ports.
  mcu: {
    ftype: 'simple_chip', paramKeys: [],
  },
};

for (const kind of OPAMP_KINDS) {
  if (kind === 'opamp') {
    KIND_TO_CIRCUIT_JSON[kind] = { ftype: 'simple_op_amp', paramKeys: [] };
  } else if (!KIND_TO_CIRCUIT_JSON[kind]) {
    KIND_TO_CIRCUIT_JSON[kind] = {
      ftype: 'simple_op_amp', paramKeys: [],
      lossy: 'specific op-amp part identity lost; exported as simple_op_amp',
    };
  }
}

/**
 * ftype → our kind. `simple_chip` maps to the generic chip kind (`mcu`),
 * which is the model's dynamic-terminal chip surface.
 */
export const FTYPE_TO_KIND = {
  simple_resistor: 'resistor',
  simple_capacitor: 'capacitor',
  simple_inductor: 'inductor',
  simple_diode: 'diode',
  simple_led: 'led',
  simple_transistor: 'npn',
  simple_mosfet: 'nmos',
  simple_power_source: 'vsource',
  simple_voltage_source: 'vsource',
  simple_current_source: 'isource',
  simple_switch: 'switch',
  simple_push_button: 'button',
  simple_potentiometer: 'potentiometer',
  simple_op_amp: 'opamp',
  simple_battery: 'vsource',
  simple_ground: 'gnd',
  simple_chip: 'mcu',
};

/**
 * Circuit JSON field used to carry our exact kind when the ftype is lossy or
 * generic (`simple_chip`). manufacturer_part_number is a standard optional
 * string field on every source_component; external tools ignore its meaning
 * as a kind, our importer restores the exact kind when it recognises it.
 */
export const KIND_IDENTITY_FIELD = 'manufacturer_part_number';

/** Kinds the engine/catalogue know that live outside PART_SYMBOLS/sidecars. */
const EXTRA_KNOWN_KINDS = new Set([
  'breadboard', 'shift_register', 'gate_and', 'gate_or', 'gate_not',
  'gate_nand', 'gate_nor', 'gate_xor',
]);

/** Whether a carried identity string names one of our known part kinds. */
export function isKnownKind(kind) {
  if (typeof kind !== 'string' || !kind) return false;
  if (EXTRA_KNOWN_KINDS.has(kind)) return true;
  if (Object.prototype.hasOwnProperty.call(PART_SYMBOLS, kind)) return true;
  if (Object.prototype.hasOwnProperty.call(KIND_TO_CIRCUIT_JSON, kind)) return true;
  if (Object.prototype.hasOwnProperty.call(FTYPE_TO_KIND, kind)) return true;
  return registeredKinds().includes(kind);
}

/** Kinds that have an exact Circuit JSON ftype (no lossy note, no fallback). */
export function exactCircuitJsonKinds() {
  return Object.keys(KIND_TO_CIRCUIT_JSON)
    .filter(k => !KIND_TO_CIRCUIT_JSON[k].lossy);
}

/** Kinds the table maps to a nearest ftype but cannot represent exactly. */
export function lossyCircuitJsonKinds() {
  return Object.keys(KIND_TO_CIRCUIT_JSON)
    .filter(k => KIND_TO_CIRCUIT_JSON[k].lossy);
}
