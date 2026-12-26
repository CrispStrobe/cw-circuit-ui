/**
 * DesignReportModal — Offline HTML Design Verification Report & Zero-Backend
 * Share Link modal (UI-REPORTS-SHARE).
 *
 * Features:
 * - Selectable sections matching `REPORT_SECTIONS`
 * - Offline standalone HTML report generation (`generateHtmlDesignReport`)
 *   with Download `.html` action
 * - One-click Copy Share Link (`encodeCircuitShareFragment`) producing `#cw1=...`
 *
 * Bilingual EN/DE; zero extra dependencies.
 */

import React, { useState, useCallback, useMemo } from 'react';
import {
  REPORT_SECTIONS,
  generateHtmlDesignReport,
  encodeCircuitShareFragment,
} from '../model/design-report.js';
import { downloadText } from '../model/exporters/download.js';

const SECTION_LABELS = {
  schematicSvg: { en: 'Schematic SVG', de: 'Schaltplan (SVG)' },
  bom: { en: 'Bill of Materials', de: 'Stückliste (BOM)' },
  energyLedger: { en: 'Energy & Power Ledger', de: 'Energie- & Leistungsbilanz' },
  derating: { en: 'Component Derating', de: 'Bauteil-Derating' },
  analyses: { en: 'Simulation Analyses', de: 'Simulationsanalysen' },
  toleranceYield: { en: 'Tolerance & Yield', de: 'Toleranz & Ausbeute' },
  measures: { en: 'Verification Measures', de: 'Prüfmessungen' },
  diagnostics: { en: 'Diagnostics & DRC', de: 'Diagnose & DRC' },
};

const LABELS = {
  en: {
    title: 'Design Report & Share',
    reportTitle: 'Report Title',
    author: 'Author',
    sections: 'Included Sections',
    selectAll: 'All',
    selectNone: 'None',
    downloadHtml: 'Download .html',
    copyShareLink: 'Copy Share Link',
    copied: 'Share link copied!',
    shareUnavailable: 'No circuit JSON provided for sharing.',
    close: 'Close',
    downloaded: 'Report downloaded.',
    hasData: 'ready',
    empty: 'empty',
  },
  de: {
    title: 'Designbericht & Teilen',
    reportTitle: 'Berichtstitel',
    author: 'Autor',
    sections: 'Enthaltene Abschnitte',
    selectAll: 'Alle',
    selectNone: 'Keine',
    downloadHtml: '.html herunterladen',
    copyShareLink: 'Share-Link kopieren',
    copied: 'Share-Link kopiert!',
    shareUnavailable: 'Keine Schaltungsdaten zum Teilen vorhanden.',
    close: 'Schließen',
    downloaded: 'Bericht heruntergeladen.',
    hasData: 'vorhanden',
    empty: 'leer',
  },
};

function sectionHasData(payload, sec) {
  const val = payload?.[sec];
  if (val === undefined || val === null) return false;
  if (typeof val === 'string') return val.trim().length > 0;
  if (Array.isArray(val)) return val.length > 0;
  if (typeof val === 'object') return Object.keys(val).length > 0;
  return Boolean(val);
}

/**
 * @param {{
 *   open?: boolean,
 *   payload?: object,
 *   schematicStatus?: string,
 *   circuitJson?: object | string | null,
 *   baseUrl?: string,
 *   filename?: string,
 *   onDownload?: ((html: string, filename: string) => void) | null,
 *   onCopyShareLink?: ((shareUrl: string, fragment: string) => void) | null,
 *   onClose?: (() => void) | null,
 *   lang?: string,
 * }} props
 */
export function DesignReportModal({
  open = true,
  payload = {},
  schematicStatus = '',
  circuitJson = null,
  baseUrl = '',
  filename = 'design-report.html',
  onDownload = null,
  onCopyShareLink = null,
  onClose = null,
  lang = 'en',
}) {
  const de = /^de/i.test(String(lang || ''));
  const L = de ? LABELS.de : LABELS.en;

  const [reportTitle, setReportTitle] = useState(
    payload?.title || payload?.name || (de ? 'Schaltungs-Verifikationsbericht' : 'Circuit Design Verification Report'),
  );
  const [author, setAuthor] = useState(payload?.author || '');
  const [selected, setSelected] = useState(() => {
    const map = {};
    for (const sec of REPORT_SECTIONS) {
      map[sec] = sectionHasData(payload, sec) || true;
    }
    return map;
  });
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [progressPct, setProgressPct] = useState(0);

  const selectedList = useMemo(
    () => REPORT_SECTIONS.filter((sec) => Boolean(selected[sec])),
    [selected],
  );

  const needsDrawing = selectedList.includes('schematicSvg') && Boolean(schematicStatus);
  const canDownload = selectedList.length > 0 && !needsDrawing;
  const toggleSection = useCallback((sec) => {
    setSelected((prev) => ({ ...prev, [sec]: !prev[sec] }));
  }, []);

  const setAllSections = useCallback((val) => {
    const next = {};
    for (const sec of REPORT_SECTIONS) next[sec] = val;
    setSelected(next);
  }, []);

  const handleDownloadHtml = useCallback(() => {
    setErrorMsg('');
    setStatusMsg('');
    setProgressPct(0);
    try {
      const html = generateHtmlDesignReport(
        { ...payload, title: reportTitle, author, timestamp: payload?.timestamp || new Date().toISOString() },
        {
          title: reportTitle,
          sections: selectedList,
          onProgress: ({ fraction }) => setProgressPct(Math.round(fraction * 100)),
        },
      );
      if (onDownload) {
        onDownload(html, filename);
      } else {
        downloadText(html, filename, 'text/html;charset=utf-8');
      }
      setProgressPct(100);
      setStatusMsg(L.downloaded);
    } catch (err) {
      setErrorMsg(err?.message || String(err));
    }
  }, [payload, reportTitle, author, selectedList, onDownload, filename, L.downloaded]);

  const handleCopyShare = useCallback(async () => {
    setErrorMsg('');
    setStatusMsg('');
    if (!circuitJson) {
      setErrorMsg(L.shareUnavailable);
      return;
    }
    try {
      const fragment = encodeCircuitShareFragment(circuitJson);
      const resolvedBase = baseUrl
        || (typeof window !== 'undefined' && window.location ? window.location.href.split('#')[0] : '');
      const shareUrl = `${resolvedBase}${fragment}`;
      if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(shareUrl);
      }
      if (onCopyShareLink) onCopyShareLink(shareUrl, fragment);
      setStatusMsg(L.copied);
    } catch (err) {
      setErrorMsg(err?.message || String(err));
    }
  }, [circuitJson, baseUrl, onCopyShareLink, L.shareUnavailable, L.copied]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-label={L.title}
      data-design-report-modal=""
      data-testid="bw-design-report-modal"
      style={{
        background: '#0f172a',
        color: '#e2e8f0',
        border: '1px solid #334155',
        borderRadius: 10,
        padding: 12,
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
        fontSize: 10.5,
        width: '100%',
        maxWidth: 480,
        boxShadow: '0 10px 28px rgba(0, 0, 0, 0.5)',
      }}
    >
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
        <span style={{ fontWeight: 700, fontSize: 12, color: '#f8fafc' }}>{L.title}</span>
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

      {/* Metadata Inputs */}
      <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 8, marginBottom: 10 }}>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: 10 }}>
          <span style={{ color: '#94a3b8' }}>{L.reportTitle}</span>
          <input
            type="text"
            data-report-title-input=""
            value={reportTitle}
            onChange={(e) => setReportTitle(e.target.value)}
            style={inputStyle}
          />
        </label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: 10 }}>
          <span style={{ color: '#94a3b8' }}>{L.author}</span>
          <input
            type="text"
            data-report-author-input=""
            value={author}
            onChange={(e) => setAuthor(e.target.value)}
            style={inputStyle}
          />
        </label>
      </div>

      {/* Selectable Sections */}
      <div style={{ marginBottom: 10 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 5 }}>
          <span style={{ fontSize: 10, color: '#94a3b8' }}>{L.sections}</span>
          <div style={{ display: 'flex', gap: 6 }}>
            <button type="button" onClick={() => setAllSections(true)} style={miniBtnStyle}>{L.selectAll}</button>
            <button type="button" onClick={() => setAllSections(false)} style={miniBtnStyle}>{L.selectNone}</button>
          </div>
        </div>
        <div
          data-report-sections=""
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(2, 1fr)',
            gap: 5,
            background: '#1e293b',
            border: '1px solid #334155',
            borderRadius: 6,
            padding: 8,
          }}
        >
          {REPORT_SECTIONS.map((sec) => {
            const has = sectionHasData(payload, sec);
            const label = SECTION_LABELS[sec]?.[de ? 'de' : 'en'] || sec;
            return (
              <label
                key={sec}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 5,
                  cursor: 'pointer',
                  fontSize: 10,
                }}
              >
                <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                  <input
                    type="checkbox"
                    data-report-section={sec}
                    checked={Boolean(selected[sec])}
                    onChange={() => toggleSection(sec)}
                  />
                  <span>{label}</span>
                </span>
                <span style={{ fontSize: 8.5, color: has ? '#4ade80' : '#64748b' }}>
                  {has ? L.hasData : L.empty}
                </span>
              </label>
            );
          })}
        </div>
      </div>

      {needsDrawing && <div role="status">{schematicStatus}</div>}

      {/* Progress Bar */}
      {progressPct > 0 && (
        <div
          data-report-progress=""
          style={{ height: 4, background: '#1e293b', borderRadius: 2, overflow: 'hidden', marginBottom: 8 }}
        >
          <div style={{ width: `${progressPct}%`, height: '100%', background: '#38bdf8' }} />
        </div>
      )}

      {/* Status / Error */}
      {statusMsg && (
        <div
          data-report-status=""
          style={{
            background: '#052e16',
            border: '1px solid #22c55e',
            color: '#86efac',
            borderRadius: 4,
            padding: '4px 8px',
            marginBottom: 8,
            fontSize: 10,
          }}
        >
          {statusMsg}
        </div>
      )}
      {errorMsg && (
        <div
          role="alert"
          data-report-error=""
          style={{
            background: '#450a0a',
            border: '1px solid #ef4444',
            color: '#fecaca',
            borderRadius: 4,
            padding: '4px 8px',
            marginBottom: 8,
            fontSize: 10,
          }}
        >
          {errorMsg}
        </div>
      )}

      {/* Footer Actions */}
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8 }}>
        <button
          type="button"
          data-report-share-btn=""
          onClick={handleCopyShare}
          style={{
            background: '#1e293b',
            color: '#38bdf8',
            border: '1px solid #0284c7',
            borderRadius: 5,
            padding: '5px 10px',
            fontFamily: 'inherit',
            fontSize: 10.5,
            fontWeight: 600,
            cursor: 'pointer',
          }}
        >
          🔗 {L.copyShareLink}
        </button>

        <div style={{ display: 'flex', gap: 8 }}>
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
            data-report-download-btn=""
            disabled={!canDownload}
            onClick={handleDownloadHtml}
            style={{
              background: canDownload ? '#0369a1' : '#334155',
              color: '#ffffff',
              border: `1px solid ${canDownload ? '#38bdf8' : '#475569'}`,
              borderRadius: 5,
              padding: '5px 12px',
              fontFamily: 'inherit',
              fontSize: 10.5,
              fontWeight: 700,
              cursor: canDownload ? 'pointer' : 'not-allowed',
            }}
          >
            ⬇ {L.downloadHtml}
          </button>
        </div>
      </div>
    </div>
  );
}

const inputStyle = {
  background: '#1e293b',
  color: '#f8fafc',
  border: '1px solid #475569',
  borderRadius: 4,
  padding: '4px 6px',
  fontFamily: 'inherit',
  fontSize: 10.5,
};

const miniBtnStyle = {
  background: '#1e293b',
  color: '#94a3b8',
  border: '1px solid #334155',
  borderRadius: 3,
  padding: '1px 6px',
  fontFamily: 'inherit',
  fontSize: 9,
  cursor: 'pointer',
};
