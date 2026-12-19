/**
 * SpectrumPanel — FFT magnitude spectrum, spectral quality metrics,
 * smart offset-base axis formatting, deduplicated solver-notes chip,
 * optional tolerance-band envelope shading, and CSP-safe waveform math bar.
 *
 * Wires:
 * - UI-SIGNALS-SPECTRUM (`analyzeSpectrum`, `evaluateWaveformExpr`)
 * - UI-SCOPE-GPU (`formatSmartAxis`, `summarizeSolverNotes`)
 * - UI-TOLERANCE-BANDS (`envelopeToSvgPolygon`)
 *
 * Bilingual EN/DE; zero extra dependencies.
 */

import React, { useMemo, useState, useCallback } from 'react';
import {
  analyzeSpectrum,
  evaluateWaveformExpr,
} from '../model/spectrum.js';
import {
  DEFAULT_AXIS_SIG_FIGS,
  formatSmartAxis,
  summarizeSolverNotes,
} from '../model/scope-gpu.js';
import {
  envelopeToSvgPolygon,
} from '../model/tolerance-bands.js';

const LABELS = {
  en: {
    title: 'Spectrum & Waveform Math',
    window: 'Window',
    exprPlaceholder: 'Math expr, e.g. V(out) - V(in)',
    apply: 'Apply',
    clear: 'Clear',
    noSamples: 'Capture at least 2 samples to display FFT spectrum.',
    fundamental: 'f₀',
    thd: 'THD',
    snr: 'SNR',
    sinad: 'SINAD',
    sfdr: 'SFDR',
    enob: 'ENOB',
    offsetBase: 'Base',
    toleranceBand: 'Tolerance band',
    solverNotes: 'Solver notes',
  },
  de: {
    title: 'Spektrum & Signalmathematik',
    window: 'Fenster',
    exprPlaceholder: 'Ausdruck, z. B. V(out) - V(in)',
    apply: 'Anwenden',
    clear: 'Zurücksetzen',
    noSamples: 'Mindestens 2 Abtastwerte erforderlich für FFT-Spektrum.',
    fundamental: 'f₀',
    thd: 'THD',
    snr: 'SNR',
    sinad: 'SINAD',
    sfdr: 'SFDR',
    enob: 'ENOB',
    offsetBase: 'Basis',
    toleranceBand: 'Toleranzband',
    solverNotes: 'Solver-Hinweise',
  },
};

const WINDOW_OPTIONS = [
  { id: 'hann', label: 'Hann' },
  { id: 'blackman', label: 'Blackman' },
  { id: 'rect', label: 'Rect' },
];

const SEVERITY_STYLES = {
  error: { bg: '#450a0a', fg: '#fca5a5', border: '#ef4444' },
  warn: { bg: '#451a03', fg: '#fde68a', border: '#f59e0b' },
  info: { bg: '#0c4a6e', fg: '#7dd3fc', border: '#38bdf8' },
};

function fmtMetric(val, unit = '', digits = 1, de = false) {
  if (typeof val !== 'number' || !Number.isFinite(val)) return '—';
  const text = val.toFixed(digits);
  const localized = de ? text.replace('.', ',') : text;
  return unit ? `${localized} ${unit}` : localized;
}

function formatFreqHz(hz, de = false) {
  if (typeof hz !== 'number' || !Number.isFinite(hz)) return '—';
  if (hz >= 1e6) return fmtMetric(hz / 1e6, 'MHz', 2, de);
  if (hz >= 1e3) return fmtMetric(hz / 1e3, 'kHz', 2, de);
  return fmtMetric(hz, 'Hz', 1, de);
}

/**
 * Extract the `points="..."` attribute from an SVG `<polygon ... />` string
 * produced by `envelopeToSvgPolygon` so React can render a native `<polygon>`
 * element without `dangerouslySetInnerHTML`.
 */
function extractPolygonPoints(polygonSvg) {
  if (typeof polygonSvg !== 'string' || !polygonSvg) return '';
  const match = /\bpoints="([^"]+)"/.exec(polygonSvg);
  return match ? match[1] : '';
}

/**
 * @param {{
 *   samples?: ArrayLike<number> | null,
 *   sampleRate?: number,
 *   traces?: Map<string, ArrayLike<number>> | Record<string, ArrayLike<number>> | null,
 *   initialExpr?: string,
 *   window?: 'hann' | 'blackman' | 'rect',
 *   maxHarmonics?: number,
 *   solverNotes?: Array<string | object>,
 *   toleranceEnvelope?: Array<{ time: number, min: number, max: number, nominal?: number }> | null,
 *   sigFigs?: number,
 *   width?: number,
 *   height?: number,
 *   lang?: string,
 *   onExprEvaluated?: ((expr: string, result: Float64Array) => void) | null,
 * }} props
 */
export function SpectrumPanel({
  samples = null,
  sampleRate = 10000,
  traces = null,
  initialExpr = '',
  window: initialWindow = 'hann',
  maxHarmonics = 10,
  solverNotes = [],
  toleranceEnvelope = null,
  sigFigs = DEFAULT_AXIS_SIG_FIGS,
  width = 420,
  height = 170,
  lang = 'en',
  onExprEvaluated = null,
}) {
  const de = /^de/i.test(String(lang || ''));
  const L = de ? LABELS.de : LABELS.en;

  const [windowName, setWindowName] = useState(initialWindow);
  const [exprInput, setExprInput] = useState(initialExpr);
  const [appliedExpr, setAppliedExpr] = useState(initialExpr);
  const [showNotesDetail, setShowNotesDetail] = useState(false);

  const exprEval = useMemo(() => {
    const trimmed = String(appliedExpr || '').trim();
    if (!trimmed) return { samples: null, error: '' };
    try {
      const result = evaluateWaveformExpr(trimmed, traces || {}, { sampleRate });
      return { samples: result, error: '' };
    } catch (err) {
      return { samples: null, error: err?.message || String(err) };
    }
  }, [appliedExpr, traces, sampleRate]);

  const activeSamples = exprEval.samples && exprEval.samples.length >= 2
    ? exprEval.samples
    : samples;

  const analysis = useMemo(() => {
    if (!activeSamples || activeSamples.length < 2) return null;
    if (!(sampleRate > 0) || !Number.isFinite(sampleRate)) return null;
    try {
      return analyzeSpectrum(activeSamples, sampleRate, { window: windowName, maxHarmonics });
    } catch {
      return null;
    }
  }, [activeSamples, sampleRate, windowName, maxHarmonics]);

  const notesSummary = useMemo(() => summarizeSolverNotes(solverNotes), [solverNotes]);

  const handleApplyExpr = useCallback((e) => {
    if (e && typeof e.preventDefault === 'function') e.preventDefault();
    const trimmed = String(exprInput || '').trim();
    setAppliedExpr(trimmed);
    if (trimmed && onExprEvaluated) {
      try {
        const res = evaluateWaveformExpr(trimmed, traces || {}, { sampleRate });
        onExprEvaluated(trimmed, res);
      } catch {
        // Error is surfaced cleanly in exprEval.error
      }
    }
  }, [exprInput, onExprEvaluated, traces, sampleRate]);

  const handleClearExpr = useCallback(() => {
    setExprInput('');
    setAppliedExpr('');
  }, []);

  // SVG plot geometry
  const padL = 56;
  const padR = 14;
  const padT = 16;
  const padB = 24;
  const plotW = Math.max(80, width - padL - padR);
  const plotH = Math.max(60, height - padT - padB);

  const chart = useMemo(() => {
    if (!analysis) return null;
    const { frequencies, magnitudesDb } = analysis.fft;
    const n = frequencies.length;
    if (n < 2) return null;

    let yMin = Infinity;
    let yMax = -Infinity;
    for (let i = 0; i < n; i++) {
      const db = Math.max(-140, magnitudesDb[i]);
      if (db < yMin) yMin = db;
      if (db > yMax) yMax = db;
    }
    if (!Number.isFinite(yMin) || !Number.isFinite(yMax)) {
      yMin = -120;
      yMax = 0;
    }
    if (yMax - yMin < 1e-6) {
      yMin -= 10;
      yMax += 10;
    }

    const fMax = frequencies[n - 1] || 1;
    const xScale = (f) => padL + (Math.max(0, Math.min(fMax, f)) / fMax) * plotW;
    const yScale = (db) => {
      const clamped = Math.max(yMin, Math.min(yMax, db));
      return padT + ((yMax - clamped) / (yMax - yMin)) * plotH;
    };

    const yAxis = formatSmartAxis(yMin, yMax, { unit: 'dB', sigFigs, maxTicks: 5 });

    // Downsample SVG polyline points if FFT has many bins
    const step = Math.max(1, Math.floor(n / Math.max(1, plotW)));
    const pts = [];
    for (let i = 0; i < n; i += step) {
      pts.push(`${xScale(frequencies[i]).toFixed(1)},${yScale(Math.max(-140, magnitudesDb[i])).toFixed(1)}`);
    }
    if ((n - 1) % step !== 0) {
      pts.push(`${xScale(frequencies[n - 1]).toFixed(1)},${yScale(Math.max(-140, magnitudesDb[n - 1])).toFixed(1)}`);
    }

    // Optional tolerance-band envelope polygon via envelopeToSvgPolygon
    let envPoints = '';
    if (Array.isArray(toleranceEnvelope) && toleranceEnvelope.length >= 2) {
      const tMin = toleranceEnvelope[0].time;
      const tMax = toleranceEnvelope[toleranceEnvelope.length - 1].time;
      const tSpan = tMax - tMin || 1;
      const envXScale = (t) => padL + ((t - tMin) / tSpan) * plotW;
      const polyMarkup = envelopeToSvgPolygon(toleranceEnvelope, {
        xScale: envXScale,
        yScale,
        fill: '#38bdf8',
        fillOpacity: 0.2,
      });
      envPoints = extractPolygonPoints(polyMarkup);
    }

    return {
      fMax,
      yMin,
      yMax,
      xScale,
      yScale,
      yAxis,
      polylinePoints: pts.join(' '),
      envPoints,
    };
  }, [analysis, padL, padT, plotW, plotH, sigFigs, toleranceEnvelope]);

  const topSev = notesSummary.items[0]?.severity || 'info';
  const chipStyle = SEVERITY_STYLES[topSev] || SEVERITY_STYLES.info;

  return (
    <section
      data-spectrum-panel=""
      data-testid="bw-spectrum-panel"
      style={{
        background: '#0f172a',
        color: '#e2e8f0',
        border: '1px solid #334155',
        borderRadius: 8,
        padding: 10,
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
        fontSize: 10.5,
      }}
    >
      {/* Header Row: Title, Window Selector, Deduplicated Solver-Notes Chip */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          marginBottom: 8,
        }}
      >
        <span style={{ fontWeight: 700, color: '#f8fafc', fontSize: 11.5 }}>
          {L.title}
        </span>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {notesSummary.total > 0 && (
            <button
              type="button"
              data-solver-notes-chip=""
              onClick={() => setShowNotesDetail((v) => !v)}
              title={L.solverNotes}
              style={{
                background: chipStyle.bg,
                color: chipStyle.fg,
                border: `1px solid ${chipStyle.border}`,
                borderRadius: 999,
                padding: '2px 8px',
                fontSize: 9.5,
                fontWeight: 700,
                fontFamily: 'inherit',
                cursor: 'pointer',
              }}
            >
              {notesSummary.badge}
            </button>
          )}

          <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 10, color: '#94a3b8' }}>
            <span>{L.window}</span>
            <select
              data-spectrum-window-select=""
              value={windowName}
              onChange={(e) => setWindowName(e.target.value)}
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
              {WINDOW_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>{opt.label}</option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {/* Expandable Deduplicated Solver Notes */}
      {showNotesDetail && notesSummary.items.length > 0 && (
        <div
          data-solver-notes-list=""
          style={{
            background: '#1e293b',
            border: '1px solid #334155',
            borderRadius: 5,
            padding: '5px 8px',
            marginBottom: 8,
            fontSize: 9.5,
          }}
        >
          {notesSummary.items.map((item) => (
            <div key={item.code} style={{ display: 'flex', justifyContent: 'space-between', padding: '1px 0' }}>
              <span>{item.label}</span>
              <span style={{ color: '#94a3b8' }}>×{item.count}</span>
            </div>
          ))}
        </div>
      )}

      {/* CSP-Safe Waveform Math Expression Bar */}
      <form
        onSubmit={handleApplyExpr}
        style={{ display: 'flex', gap: 6, marginBottom: 8 }}
      >
        <input
          type="text"
          data-spectrum-expr-input=""
          value={exprInput}
          onChange={(e) => setExprInput(e.target.value)}
          placeholder={L.exprPlaceholder}
          aria-label={L.exprPlaceholder}
          style={{
            flex: 1,
            background: '#1e293b',
            color: '#f8fafc',
            border: '1px solid #475569',
            borderRadius: 4,
            padding: '4px 7px',
            fontFamily: 'inherit',
            fontSize: 10.5,
          }}
        />
        <button
          type="submit"
          data-spectrum-expr-apply=""
          style={{
            background: '#0369a1',
            color: '#f0f9ff',
            border: '1px solid #0284c7',
            borderRadius: 4,
            padding: '4px 9px',
            fontFamily: 'inherit',
            fontSize: 10,
            cursor: 'pointer',
          }}
        >
          {L.apply}
        </button>
        {appliedExpr && (
          <button
            type="button"
            onClick={handleClearExpr}
            style={{
              background: '#1e293b',
              color: '#cbd5e1',
              border: '1px solid #475569',
              borderRadius: 4,
              padding: '4px 8px',
              fontFamily: 'inherit',
              fontSize: 10,
              cursor: 'pointer',
            }}
          >
            {L.clear}
          </button>
        )}
      </form>

      {exprEval.error && (
        <div
          role="alert"
          data-spectrum-expr-error=""
          style={{
            background: '#450a0a',
            border: '1px solid #ef4444',
            color: '#fecaca',
            borderRadius: 4,
            padding: '4px 7px',
            marginBottom: 8,
            fontSize: 9.5,
          }}
        >
          {exprEval.error}
        </div>
      )}

      {/* FFT Spectrum SVG */}
      {chart ? (
        <div style={{ marginBottom: 8 }}>
          {chart.yAxis.useOffset && chart.yAxis.baseLabel && (
            <div data-spectrum-axis-base="" style={{ fontSize: 9, color: '#38bdf8', marginBottom: 2 }}>
              {L.offsetBase}: {chart.yAxis.baseLabel}
            </div>
          )}
          <svg
            data-spectrum-svg=""
            width={width}
            height={height}
            viewBox={`0 0 ${width} ${height}`}
            style={{ width: '100%', height: 'auto', display: 'block', background: '#020617', borderRadius: 4, border: '1px solid #1e293b' }}
          >
            {/* Horizontal grid & smart axis ticks */}
            {chart.yAxis.ticks.map((tick, idx) => {
              const y = chart.yScale(tick.value);
              return (
                <g key={idx}>
                  <line x1={padL} y1={y} x2={padL + plotW} y2={y} stroke="#1e293b" strokeWidth={1} />
                  <text
                    x={padL - 5}
                    y={y + 3}
                    textAnchor="end"
                    fill="#94a3b8"
                    fontSize={8.5}
                    fontFamily="monospace"
                  >
                    {tick.label}
                  </text>
                </g>
              );
            })}

            {/* Optional tolerance-band envelope polygon */}
            {chart.envPoints && (
              <polygon
                data-tolerance-envelope-polygon=""
                points={chart.envPoints}
                fill="#38bdf8"
                fillOpacity={0.2}
                stroke="none"
              />
            )}

            {/* Spectrum magnitude polyline */}
            <polyline
              fill="none"
              stroke="#22c55e"
              strokeWidth={1.4}
              points={chart.polylinePoints}
            />

            {/* Harmonic markers */}
            {analysis.harmonics.map((h) => (
              <circle
                key={h.order}
                cx={chart.xScale(h.frequencyHz)}
                cy={chart.yScale(Math.max(-140, h.magnitudeDb))}
                r={h.order === 1 ? 3.2 : 2.2}
                fill={h.order === 1 ? '#facc15' : '#f97316'}
              >
                <title>{`H${h.order}: ${formatFreqHz(h.frequencyHz, de)} (${fmtMetric(h.relativeDb, 'dBc', 1, de)})`}</title>
              </circle>
            ))}

            {/* Frequency X-axis labels */}
            <text x={padL} y={height - 6} fill="#94a3b8" fontSize={8.5} fontFamily="monospace">
              0 Hz
            </text>
            <text x={padL + plotW / 2} y={height - 6} textAnchor="middle" fill="#94a3b8" fontSize={8.5} fontFamily="monospace">
              {formatFreqHz(chart.fMax / 2, de)}
            </text>
            <text x={padL + plotW} y={height - 6} textAnchor="end" fill="#94a3b8" fontSize={8.5} fontFamily="monospace">
              {formatFreqHz(chart.fMax, de)}
            </text>
          </svg>
        </div>
      ) : (
        <div
          data-spectrum-empty=""
          style={{
            padding: '16px 10px',
            textAlign: 'center',
            color: '#64748b',
            background: '#020617',
            border: '1px solid #1e293b',
            borderRadius: 4,
            marginBottom: 8,
          }}
        >
          {L.noSamples}
        </div>
      )}

      {/* Spectral Quality Metrics Strip */}
      {analysis && (
        <div
          data-spectrum-metrics=""
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(84px, 1fr))',
            gap: 5,
          }}
        >
          {[
            { key: 'f0', label: L.fundamental, value: formatFreqHz(analysis.fundamentalHz, de) },
            {
              key: 'thd',
              label: L.thd,
              value: `${fmtMetric(analysis.thdPct, '%', 2, de)} (${fmtMetric(analysis.thdDb, 'dB', 1, de)})`,
            },
            { key: 'snr', label: L.snr, value: fmtMetric(analysis.snrDb, 'dB', 1, de) },
            { key: 'sinad', label: L.sinad, value: fmtMetric(analysis.sinadDb, 'dB', 1, de) },
            { key: 'sfdr', label: L.sfdr, value: fmtMetric(analysis.sfdrDb, 'dB', 1, de) },
            { key: 'enob', label: L.enob, value: fmtMetric(analysis.enob, 'bits', 2, de) },
          ].map((m) => (
            <div
              key={m.key}
              data-spectrum-metric={m.key}
              style={{
                background: '#1e293b',
                border: '1px solid #334155',
                borderRadius: 4,
                padding: '4px 6px',
              }}
            >
              <div style={{ fontSize: 8.5, color: '#94a3b8' }}>{m.label}</div>
              <div style={{ fontWeight: 700, color: '#f8fafc', fontSize: 10 }}>{m.value}</div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
