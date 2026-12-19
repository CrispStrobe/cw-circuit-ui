/**
 * EnergyOverlay — Live Energy Canvas overlay (UI-ENERGY-CANVAS).
 *
 * Renders:
 * - Fixed logarithmic voltage color legend (-1 kV through 0 V to +1 kV)
 * - Live energy / power-flow ledger summary badge (sourced, load, loss, efficiency)
 * - Over-rating thermal alerts for components exceeding rated power
 *
 * Bilingual EN/DE; zero extra dependencies.
 */

import React, { useMemo } from 'react';
import {
  VOLTAGE_COLOR_LEGEND,
  computeEnergyLedger,
} from '../model/energy-view.js';

const LABELS = {
  en: {
    title: 'Energy & Power',
    voltageScale: 'Voltage Scale (log)',
    sourced: 'Sourced',
    load: 'Load',
    loss: 'Loss',
    efficiency: 'Efficiency',
    residual: 'Residual',
    overRatingTitle: 'Over-Rating Alert',
    rated: 'rated',
    noFlow: 'No active power flow',
  },
  de: {
    title: 'Energie & Leistung',
    voltageScale: 'Spannungsskala (log)',
    sourced: 'Quelle',
    load: 'Last',
    loss: 'Verlust',
    efficiency: 'Wirkungsgrad',
    residual: 'Restfehler',
    overRatingTitle: 'Überlast-Warnung',
    rated: 'Nennwert',
    noFlow: 'Kein aktiver Leistungsfluss',
  },
};

function fmtDec(str, de) {
  return de ? str.replace('.', ',') : str;
}

function formatPowerW(watts, de = false) {
  if (typeof watts !== 'number' || !Number.isFinite(watts)) return '—';
  const abs = Math.abs(watts);
  if (abs === 0) return '0 W';
  if (abs < 1e-6) return `${fmtDec((watts * 1e9).toFixed(1), de)} nW`;
  if (abs < 1e-3) return `${fmtDec((watts * 1e6).toFixed(1), de)} µW`;
  if (abs < 1) return `${fmtDec((watts * 1e3).toFixed(1), de)} mW`;
  return `${fmtDec(watts.toFixed(2), de)} W`;
}

const LEGEND_TICK_VOLTS = new Set([-1000, -1, 0, 1, 1000]);

/**
 * @param {{
 *   parts?: Array<object>,
 *   branchCurrents?: Map<string, number|object> | Record<string, number|object>,
 *   nodeVoltages?: Map<string, number> | Record<string, number>,
 *   ledger?: ReturnType<typeof computeEnergyLedger> | null,
 *   visible?: boolean,
 *   compact?: boolean,
 *   lang?: string,
 *   onSelectPart?: ((partId: string) => void) | null,
 * }} props
 */
export function EnergyOverlay({
  parts = [],
  branchCurrents = {},
  nodeVoltages = {},
  ledger: precomputedLedger = null,
  visible = true,
  compact = false,
  lang = 'en',
  onSelectPart = null,
}) {
  const de = /^de/i.test(String(lang || ''));
  const L = de ? LABELS.de : LABELS.en;

  const ledger = useMemo(() => {
    if (precomputedLedger && typeof precomputedLedger === 'object') return precomputedLedger;
    return computeEnergyLedger(parts, branchCurrents, nodeVoltages);
  }, [precomputedLedger, parts, branchCurrents, nodeVoltages]);

  if (!visible) return null;

  const effText = ledger.totalSourcedW > 0
    ? `${fmtDec(ledger.efficiencyPct.toFixed(1), de)}${de ? ' %' : '%'}`
    : '—';

  const hasFlow = ledger.totalSourcedW > 0 || ledger.totalAbsorbedW > 0;

  return (
    <aside
      data-energy-overlay=""
      data-testid="bw-energy-overlay"
      aria-label={L.title}
      style={{
        background: 'rgba(13, 19, 33, 0.94)',
        color: '#e2e8f0',
        border: '1px solid #334155',
        borderRadius: 8,
        padding: compact ? '6px 8px' : '8px 10px',
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
        fontSize: 10.5,
        minWidth: compact ? 200 : 250,
        maxWidth: 340,
        boxShadow: '0 4px 14px rgba(0, 0, 0, 0.4)',
      }}
    >
      {/* Header + Efficiency Badge */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          borderBottom: '1px solid #1e293b',
          paddingBottom: 5,
          marginBottom: 6,
        }}
      >
        <span style={{ fontWeight: 700, color: '#f8fafc', fontSize: 11 }}>
          ⚡ {L.title}
        </span>
        <span
          data-energy-efficiency-badge=""
          style={{
            background: ledger.hasOverRating ? '#450a0a' : '#0f291e',
            color: ledger.hasOverRating ? '#fca5a5' : '#6ee7b7',
            border: `1px solid ${ledger.hasOverRating ? '#ef4444' : '#10b981'}`,
            borderRadius: 999,
            padding: '1px 7px',
            fontSize: 10,
            fontWeight: 700,
          }}
        >
          {L.efficiency}: {effText}
        </span>
      </div>

      {/* Live Energy Ledger Summary Strip */}
      <div
        data-energy-ledger-summary=""
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(3, 1fr)',
          gap: 6,
          marginBottom: 8,
        }}
      >
        <div style={{ background: '#0f172a', border: '1px solid #1e293b', borderRadius: 4, padding: '4px 6px' }}>
          <div style={{ fontSize: 9, color: '#94a3b8' }}>{L.sourced}</div>
          <div style={{ fontWeight: 700, color: '#38bdf8' }}>{formatPowerW(ledger.totalSourcedW, de)}</div>
        </div>
        <div style={{ background: '#0f172a', border: '1px solid #1e293b', borderRadius: 4, padding: '4px 6px' }}>
          <div style={{ fontSize: 9, color: '#94a3b8' }}>{L.load}</div>
          <div style={{ fontWeight: 700, color: '#4ade80' }}>{formatPowerW(ledger.totalLoadW, de)}</div>
        </div>
        <div style={{ background: '#0f172a', border: '1px solid #1e293b', borderRadius: 4, padding: '4px 6px' }}>
          <div style={{ fontSize: 9, color: '#94a3b8' }}>{L.loss}</div>
          <div style={{ fontWeight: 700, color: '#fb923c' }}>{formatPowerW(ledger.totalDissipatedW, de)}</div>
        </div>
      </div>

      {!hasFlow && (
        <div style={{ fontSize: 9.5, color: '#64748b', marginBottom: 6 }}>
          {L.noFlow}
        </div>
      )}

      {/* Over-Rating Alerts */}
      {ledger.hasOverRating && (
        <div
          role="alert"
          data-energy-overrating-alert=""
          style={{
            background: 'rgba(127, 29, 29, 0.55)',
            border: '1px solid #ef4444',
            borderRadius: 5,
            padding: '5px 7px',
            marginBottom: 8,
            color: '#fecaca',
          }}
        >
          <div style={{ fontWeight: 700, fontSize: 10, marginBottom: 3, color: '#fca5a5' }}>
            ⚠ {L.overRatingTitle} ({ledger.overRatedParts.length})
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
            {ledger.overRatedParts.map((entry) => {
              const pct = entry.utilization != null ? Math.round(entry.utilization * 100) : null;
              const content = (
                <>
                  <span style={{ fontWeight: 700, color: '#ffffff' }}>{entry.id}</span>
                  <span>
                    {formatPowerW(entry.absPowerW, de)} / {formatPowerW(entry.ratedPowerW, de)} {L.rated}
                    {pct != null ? ` (${pct}%)` : ''}
                  </span>
                </>
              );
              return onSelectPart ? (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => onSelectPart(entry.id)}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    gap: 6,
                    width: '100%',
                    background: 'transparent',
                    border: 'none',
                    padding: '1px 0',
                    color: 'inherit',
                    fontFamily: 'inherit',
                    fontSize: 9.5,
                    cursor: 'pointer',
                    textAlign: 'left',
                  }}
                >
                  {content}
                </button>
              ) : (
                <div
                  key={entry.id}
                  style={{ display: 'flex', justifyContent: 'space-between', gap: 6, fontSize: 9.5 }}
                >
                  {content}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Fixed Logarithmic Voltage Color Legend (-1 kV .. 0 V .. +1 kV) */}
      <div data-energy-voltage-legend="">
        <div style={{ fontSize: 9, color: '#94a3b8', marginBottom: 4 }}>
          {L.voltageScale}
        </div>
        <div
          style={{
            display: 'flex',
            height: 10,
            borderRadius: 3,
            overflow: 'hidden',
            border: '1px solid #334155',
          }}
        >
          {VOLTAGE_COLOR_LEGEND.map((stop) => (
            <div
              key={stop.label}
              title={`${stop.label} (${stop.color})`}
              data-voltage-stop={stop.label}
              style={{
                flex: 1,
                background: stop.color,
              }}
            />
          ))}
        </div>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            marginTop: 3,
            fontSize: 8.5,
            color: '#94a3b8',
          }}
        >
          {VOLTAGE_COLOR_LEGEND.filter((s) => LEGEND_TICK_VOLTS.has(s.volts)).map((stop) => (
            <span key={stop.label}>{stop.label}</span>
          ))}
        </div>
      </div>
    </aside>
  );
}
