/**
 * CalculatorsModal — Interactive tabbed engineering calculators (UI-INSPECTOR-CALC).
 *
 * Tabs:
 * - Voltage Divider (`calcVoltageDivider`)
 * - RC Filter (`calcRcFilter`)
 * - LC Filter (`calcLcFilter`)
 * - Op-Amp Gain (`calcOpAmpGain`)
 * - LED Resistor (`calcLedResistor`)
 * - Buck / Boost (`calcBuckBoost`)
 *
 * Includes E24 / E96 standard resistor snapping (`snapToESeries`) & stepping
 * (`stepESeries`), plus a one-click "Stamp Circuit" action emitting
 * `stampCalculatorCircuit(...)` JSON.
 *
 * Bilingual EN/DE; zero extra dependencies.
 */

import React, { useMemo, useState, useCallback } from 'react';
import {
  snapToESeries,
  stepESeries,
  calcVoltageDivider,
  calcRcFilter,
  calcLcFilter,
  calcOpAmpGain,
  calcLedResistor,
  calcBuckBoost,
  stampCalculatorCircuit,
} from '../model/calculators.js';

export const CALCULATOR_TABS = Object.freeze([
  { id: 'voltage-divider', en: 'Voltage Divider', de: 'Spannungsteiler' },
  { id: 'rc-filter', en: 'RC Filter', de: 'RC-Filter' },
  { id: 'lc-filter', en: 'LC Filter', de: 'LC-Filter' },
  { id: 'opamp-gain', en: 'Op-Amp Gain', de: 'OPV-Verstärkung' },
  { id: 'led-resistor', en: 'LED Resistor', de: 'LED-Vorwiderstand' },
  { id: 'buck-boost', en: 'Buck / Boost', de: 'Ab-/Aufwärtswandler' },
]);

const LABELS = {
  en: {
    title: 'Engineering Calculators',
    eSeries: 'E-Series',
    snapBtn: 'Snap',
    stampCircuit: 'Stamp Circuit',
    close: 'Close',
    results: 'Calculated Results',
    mode: 'Topology',
    noninverting: 'Non-inverting',
    inverting: 'Inverting',
    buck: 'Buck (Step-Down)',
    boost: 'Boost (Step-Up)',
  },
  de: {
    title: 'Elektronik-Rechner',
    eSeries: 'E-Reihe',
    snapBtn: 'Rasten',
    stampCircuit: 'Schaltung einfügen',
    close: 'Schließen',
    results: 'Berechnete Werte',
    mode: 'Topologie',
    noninverting: 'Nicht-invertierend',
    inverting: 'Invertierend',
    buck: 'Abwärtswandler (Buck)',
    boost: 'Aufwärtswandler (Boost)',
  },
};

const DEFAULT_STATE = {
  'voltage-divider': { vin: '5', vout: '3.3', r1: '10000', r2: '' },
  'rc-filter': { r: '10000', c: '1e-7', fc: '' },
  'lc-filter': { l: '1e-3', c: '1e-6', f0: '' },
  'opamp-gain': { mode: 'noninverting', gain: '11', rIn: '10000', rFb: '' },
  'led-resistor': { vsupply: '5', vf: '2.0', targetMa: '15' },
  'buck-boost': { mode: 'buck', vin: '12', vout: '5', fsw: '100000', iLoad: '0.5', ripplePct: '30', vRipplePct: '1' },
};

function parseOptNum(str) {
  if (str === '' || str === null || str === undefined) return undefined;
  const n = Number(str);
  return Number.isFinite(n) ? n : undefined;
}

function fmtOhms(val, de = false) {
  if (typeof val !== 'number' || !Number.isFinite(val)) return '—';
  let text;
  if (val >= 1e6) text = `${(val / 1e6).toFixed(2)} MΩ`;
  else if (val >= 1e3) text = `${(val / 1e3).toFixed(2)} kΩ`;
  else text = `${val.toFixed(1)} Ω`;
  return de ? text.replace('.', ',') : text;
}

function fmtUnit(val, unit, digits = 3, de = false) {
  if (typeof val !== 'number' || !Number.isFinite(val)) return '—';
  const abs = Math.abs(val);
  let scaled = val;
  let prefix = '';
  if (abs > 0 && abs < 1e-9) { scaled = val * 1e12; prefix = 'p'; }
  else if (abs > 0 && abs < 1e-6) { scaled = val * 1e9; prefix = 'n'; }
  else if (abs > 0 && abs < 1e-3) { scaled = val * 1e6; prefix = 'µ'; }
  else if (abs > 0 && abs < 1) { scaled = val * 1e3; prefix = 'm'; }
  else if (abs >= 1e6) { scaled = val / 1e6; prefix = 'M'; }
  else if (abs >= 1e3) { scaled = val / 1e3; prefix = 'k'; }
  const numStr = Number(scaled.toPrecision(digits)).toString();
  return `${de ? numStr.replace('.', ',') : numStr} ${prefix}${unit}`;
}

function buildParams(tab, form) {
  switch (tab) {
    case 'voltage-divider':
      return {
        vin: parseOptNum(form.vin),
        vout: parseOptNum(form.vout),
        r1: parseOptNum(form.r1),
        r2: parseOptNum(form.r2),
      };
    case 'rc-filter':
      return {
        r: parseOptNum(form.r),
        c: parseOptNum(form.c),
        fc: parseOptNum(form.fc),
      };
    case 'lc-filter':
      return {
        l: parseOptNum(form.l),
        c: parseOptNum(form.c),
        f0: parseOptNum(form.f0),
      };
    case 'opamp-gain':
      return {
        mode: form.mode,
        gain: parseOptNum(form.gain),
        rIn: parseOptNum(form.rIn),
        rFb: parseOptNum(form.rFb),
      };
    case 'led-resistor':
      return {
        vsupply: parseOptNum(form.vsupply),
        vf: parseOptNum(form.vf),
        targetMa: parseOptNum(form.targetMa),
      };
    case 'buck-boost':
      return {
        mode: form.mode,
        vin: parseOptNum(form.vin),
        vout: parseOptNum(form.vout),
        fsw: parseOptNum(form.fsw),
        iLoad: parseOptNum(form.iLoad),
        ripplePct: parseOptNum(form.ripplePct),
        vRipplePct: parseOptNum(form.vRipplePct),
      };
    default:
      return {};
  }
}

function runCalculator(tab, params) {
  switch (tab) {
    case 'voltage-divider': return calcVoltageDivider(params);
    case 'rc-filter': return calcRcFilter(params);
    case 'lc-filter': return calcLcFilter(params);
    case 'opamp-gain': return calcOpAmpGain(params);
    case 'led-resistor': return calcLedResistor(params);
    case 'buck-boost': return calcBuckBoost(params);
    default: throw new Error(`Unsupported calculator "${tab}"`);
  }
}

/**
 * @param {{
 *   open?: boolean,
 *   initialTab?: 'voltage-divider'|'rc-filter'|'lc-filter'|'opamp-gain'|'led-resistor'|'buck-boost',
 *   onStampCircuit?: ((stamped: ReturnType<typeof stampCalculatorCircuit>) => void) | null,
 *   onClose?: (() => void) | null,
 *   lang?: string,
 * }} props
 */
export function CalculatorsModal({
  open = true,
  initialTab = 'voltage-divider',
  onStampCircuit = null,
  onClose = null,
  lang = 'en',
}) {
  const de = /^de/i.test(String(lang || ''));
  const L = de ? LABELS.de : LABELS.en;

  const [activeTab, setActiveTab] = useState(initialTab);
  const [eSeries, setESeries] = useState('E24');
  const [forms, setForms] = useState(DEFAULT_STATE);

  const form = forms[activeTab] || {};

  const updateField = useCallback((key, val) => {
    setForms((prev) => ({
      ...prev,
      [activeTab]: { ...prev[activeTab], [key]: val },
    }));
  }, [activeTab]);

  const stepResistorField = useCallback((key, delta) => {
    const current = parseOptNum(form[key]);
    if (!(current > 0)) return;
    const next = delta === 0 ? snapToESeries(current, eSeries) : stepESeries(current, delta, eSeries);
    updateField(key, String(next));
  }, [form, eSeries, updateField]);

  const evalState = useMemo(() => {
    const params = buildParams(activeTab, form);
    try {
      const result = runCalculator(activeTab, params);
      return { params, result, error: '' };
    } catch (err) {
      return { params, result: null, error: err?.message || String(err) };
    }
  }, [activeTab, form]);

  const handleStamp = useCallback(() => {
    if (!evalState.result) return;
    const stamped = stampCalculatorCircuit(activeTab, evalState.params);
    if (onStampCircuit) onStampCircuit(stamped);
  }, [activeTab, evalState, onStampCircuit]);

  if (!open) return null;

  const renderNumberField = (key, labelText, isResistor = false) => (
    <label key={key} style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: 10 }}>
      <span style={{ color: '#94a3b8' }}>{labelText}</span>
      <div style={{ display: 'flex', gap: 4 }}>
        <input
          type="text"
          data-calc-field={key}
          value={form[key] ?? ''}
          onChange={(e) => updateField(key, e.target.value)}
          style={{
            flex: 1,
            minWidth: 0,
            background: '#1e293b',
            color: '#f8fafc',
            border: '1px solid #475569',
            borderRadius: 4,
            padding: '4px 6px',
            fontFamily: 'inherit',
            fontSize: 10.5,
          }}
        />
        {isResistor && (
          <>
            <button
              type="button"
              title={`${eSeries} -1`}
              onClick={() => stepResistorField(key, -1)}
              style={stepBtnStyle}
            >−</button>
            <button
              type="button"
              title={`${L.snapBtn} ${eSeries}`}
              onClick={() => stepResistorField(key, 0)}
              style={stepBtnStyle}
            >{eSeries}</button>
            <button
              type="button"
              title={`${eSeries} +1`}
              onClick={() => stepResistorField(key, 1)}
              style={stepBtnStyle}
            >+</button>
          </>
        )}
      </div>
    </label>
  );

  const r = evalState.result;
  const snapped = (ohms) => (ohms > 0 ? snapToESeries(ohms, eSeries) : null);

  return (
    <div
      role="dialog"
      aria-label={L.title}
      data-calculators-modal=""
      data-testid="bw-calculators-modal"
      style={{
        background: '#0f172a',
        color: '#e2e8f0',
        border: '1px solid #334155',
        borderRadius: 10,
        padding: 12,
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
        fontSize: 10.5,
        width: '100%',
        maxWidth: 560,
        boxShadow: '0 10px 28px rgba(0, 0, 0, 0.5)',
      }}
    >
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
        <span style={{ fontWeight: 700, fontSize: 12, color: '#f8fafc' }}>{L.title}</span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 10, color: '#94a3b8' }}>
            <span>{L.eSeries}</span>
            <select
              data-calc-eseries-select=""
              value={eSeries}
              onChange={(e) => setESeries(e.target.value)}
              style={{
                background: '#1e293b',
                color: '#f8fafc',
                border: '1px solid #475569',
                borderRadius: 4,
                padding: '2px 5px',
                fontFamily: 'inherit',
                fontSize: 10,
              }}
            >
              <option value="E24">E24 (5%)</option>
              <option value="E96">E96 (1%)</option>
            </select>
          </label>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label={L.close}
              style={{
                background: '#1e293b',
                color: '#cbd5e1',
                border: '1px solid #475569',
                borderRadius: 4,
                padding: '2px 7px',
                cursor: 'pointer',
                fontFamily: 'inherit',
              }}
            >
              ×
            </button>
          )}
        </div>
      </div>

      {/* Tab Strip */}
      <div
        role="tablist"
        style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginBottom: 10 }}
      >
        {CALCULATOR_TABS.map((tab) => {
          const active = tab.id === activeTab;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              data-calc-tab={tab.id}
              onClick={() => setActiveTab(tab.id)}
              style={{
                background: active ? '#0369a1' : '#1e293b',
                color: active ? '#f0f9ff' : '#cbd5e1',
                border: `1px solid ${active ? '#38bdf8' : '#334155'}`,
                borderRadius: 5,
                padding: '4px 8px',
                fontFamily: 'inherit',
                fontSize: 10,
                fontWeight: active ? 700 : 400,
                cursor: 'pointer',
              }}
            >
              {de ? tab.de : tab.en}
            </button>
          );
        })}
      </div>

      {/* Inputs per Calculator */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8, marginBottom: 10 }}>
        {activeTab === 'voltage-divider' && (
          <>
            {renderNumberField('vin', 'Vin (V)')}
            {renderNumberField('vout', 'Vout (V)')}
            {renderNumberField('r1', 'R1 (Ω)', true)}
            {renderNumberField('r2', 'R2 (Ω)', true)}
          </>
        )}
        {activeTab === 'rc-filter' && (
          <>
            {renderNumberField('r', 'R (Ω)', true)}
            {renderNumberField('c', 'C (F)')}
            {renderNumberField('fc', 'fc (Hz)')}
          </>
        )}
        {activeTab === 'lc-filter' && (
          <>
            {renderNumberField('l', 'L (H)')}
            {renderNumberField('c', 'C (F)')}
            {renderNumberField('f0', 'f0 (Hz)')}
          </>
        )}
        {activeTab === 'opamp-gain' && (
          <>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: 10 }}>
              <span style={{ color: '#94a3b8' }}>{L.mode}</span>
              <select
                data-calc-field="mode"
                value={form.mode || 'noninverting'}
                onChange={(e) => updateField('mode', e.target.value)}
                style={{
                  background: '#1e293b',
                  color: '#f8fafc',
                  border: '1px solid #475569',
                  borderRadius: 4,
                  padding: '4px 6px',
                  fontFamily: 'inherit',
                  fontSize: 10.5,
                }}
              >
                <option value="noninverting">{L.noninverting}</option>
                <option value="inverting">{L.inverting}</option>
              </select>
            </label>
            {renderNumberField('gain', 'Gain (V/V)')}
            {renderNumberField('rIn', 'R_in (Ω)', true)}
            {renderNumberField('rFb', 'R_fb (Ω)', true)}
          </>
        )}
        {activeTab === 'led-resistor' && (
          <>
            {renderNumberField('vsupply', 'Vsupply (V)')}
            {renderNumberField('vf', 'Vf (V)')}
            {renderNumberField('targetMa', 'I_led (mA)')}
          </>
        )}
        {activeTab === 'buck-boost' && (
          <>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: 10 }}>
              <span style={{ color: '#94a3b8' }}>{L.mode}</span>
              <select
                data-calc-field="mode"
                value={form.mode || 'buck'}
                onChange={(e) => updateField('mode', e.target.value)}
                style={{
                  background: '#1e293b',
                  color: '#f8fafc',
                  border: '1px solid #475569',
                  borderRadius: 4,
                  padding: '4px 6px',
                  fontFamily: 'inherit',
                  fontSize: 10.5,
                }}
              >
                <option value="buck">{L.buck}</option>
                <option value="boost">{L.boost}</option>
              </select>
            </label>
            {renderNumberField('vin', 'Vin (V)')}
            {renderNumberField('vout', 'Vout (V)')}
            {renderNumberField('fsw', 'f_sw (Hz)')}
            {renderNumberField('iLoad', 'I_load (A)')}
          </>
        )}
      </div>

      {/* Validation Error */}
      {evalState.error && (
        <div
          role="alert"
          data-calc-error=""
          style={{
            background: '#450a0a',
            border: '1px solid #ef4444',
            color: '#fecaca',
            borderRadius: 5,
            padding: '5px 8px',
            marginBottom: 10,
            fontSize: 10,
          }}
        >
          {evalState.error}
        </div>
      )}

      {/* Results Summary */}
      {r && (
        <div
          data-calc-results=""
          style={{
            background: '#1e293b',
            border: '1px solid #334155',
            borderRadius: 6,
            padding: '8px 10px',
            marginBottom: 10,
          }}
        >
          <div style={{ fontSize: 9.5, color: '#94a3b8', marginBottom: 5 }}>{L.results}</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 6 }}>
            {activeTab === 'voltage-divider' && (
              <>
                <ResultCell label="R1" value={`${fmtOhms(r.r1, de)} (${eSeries}: ${fmtOhms(snapped(r.r1), de)})`} />
                <ResultCell label="R2" value={`${fmtOhms(r.r2, de)} (${eSeries}: ${fmtOhms(snapped(r.r2), de)})`} />
                <ResultCell label="Vout" value={fmtUnit(r.vout, 'V', 4, de)} />
                <ResultCell label={`Vout (${eSeries})`} value={fmtUnit(eSeries === 'E96' ? r.voutE96 : r.voutE24, 'V', 4, de)} />
                <ResultCell label="I" value={fmtUnit(r.current, 'A', 3, de)} />
                <ResultCell label="R_th" value={fmtOhms(r.rThevenin, de)} />
              </>
            )}
            {activeTab === 'rc-filter' && (
              <>
                <ResultCell label="R" value={`${fmtOhms(r.r, de)} (${eSeries}: ${fmtOhms(snapped(r.r), de)})`} />
                <ResultCell label="C" value={fmtUnit(r.c, 'F', 3, de)} />
                <ResultCell label="fc (-3 dB)" value={fmtUnit(r.fc, 'Hz', 4, de)} />
                <ResultCell label="τ = R·C" value={fmtUnit(r.tau, 's', 3, de)} />
              </>
            )}
            {activeTab === 'lc-filter' && (
              <>
                <ResultCell label="L" value={fmtUnit(r.l, 'H', 3, de)} />
                <ResultCell label="C" value={fmtUnit(r.c, 'F', 3, de)} />
                <ResultCell label="f0" value={fmtUnit(r.f0, 'Hz', 4, de)} />
                <ResultCell label="Z0" value={fmtOhms(r.z0, de)} />
              </>
            )}
            {activeTab === 'opamp-gain' && (
              <>
                <ResultCell label="Gain" value={`${r.gain.toFixed(2)}× (${r.gainDb.toFixed(1)} dB)`} />
                <ResultCell label="R_in" value={`${fmtOhms(r.rIn, de)} (${eSeries}: ${fmtOhms(snapped(r.rIn), de)})`} />
                <ResultCell label="R_fb" value={`${fmtOhms(r.rFb, de)} (${eSeries}: ${fmtOhms(snapped(r.rFb), de)})`} />
                <ResultCell label="Gain (E24)" value={`${r.gainE24.toFixed(2)}×`} />
              </>
            )}
            {activeTab === 'led-resistor' && (
              <>
                <ResultCell label="R (exact)" value={fmtOhms(r.r, de)} />
                <ResultCell label={`R (${eSeries})`} value={fmtOhms(snapped(r.r), de)} />
                <ResultCell label="I (E24)" value={`${r.actualMaE24.toFixed(1)} mA`} />
                <ResultCell label="P_R / Rated" value={`${fmtUnit(r.powerW, 'W', 3, de)} / ${r.recommendedPowerRatingW} W`} />
              </>
            )}
            {activeTab === 'buck-boost' && (
              <>
                <ResultCell label="Duty D" value={`${(r.duty * 100).toFixed(1)}%`} />
                <ResultCell label="L" value={fmtUnit(r.l, 'H', 3, de)} />
                <ResultCell label="C_out" value={fmtUnit(r.c, 'F', 3, de)} />
                <ResultCell label="I_peak" value={fmtUnit(r.iPeak, 'A', 3, de)} />
                <ResultCell label="P_out" value={fmtUnit(r.pOut, 'W', 3, de)} />
              </>
            )}
          </div>
        </div>
      )}

      {/* Footer Actions */}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            style={{
              background: '#1e293b',
              color: '#cbd5e1',
              border: '1px solid #475569',
              borderRadius: 5,
              padding: '5px 10px',
              fontFamily: 'inherit',
              fontSize: 10.5,
              cursor: 'pointer',
            }}
          >
            {L.close}
          </button>
        )}
        <button
          type="button"
          data-calc-stamp-btn=""
          disabled={!evalState.result}
          onClick={handleStamp}
          style={{
            background: evalState.result ? '#16a34a' : '#334155',
            color: '#ffffff',
            border: `1px solid ${evalState.result ? '#22c55e' : '#475569'}`,
            borderRadius: 5,
            padding: '5px 12px',
            fontFamily: 'inherit',
            fontSize: 10.5,
            fontWeight: 700,
            cursor: evalState.result ? 'pointer' : 'not-allowed',
          }}
        >
          ⚡ {L.stampCircuit}
        </button>
      </div>
    </div>
  );
}

function ResultCell({ label, value }) {
  return (
    <div style={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 4, padding: '4px 6px' }}>
      <div style={{ fontSize: 8.5, color: '#94a3b8' }}>{label}</div>
      <div style={{ fontWeight: 700, color: '#f8fafc', fontSize: 10 }}>{value}</div>
    </div>
  );
}

const stepBtnStyle = {
  background: '#0f172a',
  color: '#38bdf8',
  border: '1px solid #475569',
  borderRadius: 4,
  padding: '0 5px',
  fontFamily: 'inherit',
  fontSize: 9.5,
  cursor: 'pointer',
};
