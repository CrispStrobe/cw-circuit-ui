/**
 * UI panel wiring contract tests for:
 * - EnergyOverlay (UI-ENERGY-CANVAS)
 * - SpectrumPanel (UI-SIGNALS-SPECTRUM + UI-SCOPE-GPU + UI-TOLERANCE-BANDS)
 * - CalculatorsModal (UI-INSPECTOR-CALC)
 * - DesignReportModal (UI-REPORTS-SHARE)
 */

import './_setup.js';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  VOLTAGE_COLOR_LEGEND,
  computeEnergyLedger,
} from '../src/model/energy-view.js';
import {
  analyzeSpectrum,
  evaluateWaveformExpr,
} from '../src/model/spectrum.js';
import {
  formatSmartAxis,
  summarizeSolverNotes,
} from '../src/model/scope-gpu.js';
import {
  computeToleranceEnvelope,
  envelopeToSvgPolygon,
} from '../src/model/tolerance-bands.js';
import {
  snapToESeries,
  stampCalculatorCircuit,
} from '../src/model/calculators.js';
import {
  REPORT_SECTIONS,
  generateHtmlDesignReport,
  encodeCircuitShareFragment,
  decodeCircuitShareFragment,
} from '../src/model/design-report.js';
import { Circuit, resetIds } from '../src/model/circuit.js';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

describe('UI panels wiring & exports', () => {
  it('exports all 4 new React components from src/index.js', () => {
    const indexSrc = read('src/index.js');
    assert.match(indexSrc, /export\s*\{\s*EnergyOverlay\s*\}\s*from\s*'\.\/components\/EnergyOverlay\.jsx'/);
    assert.match(indexSrc, /export\s*\{\s*SpectrumPanel\s*\}\s*from\s*'\.\/components\/SpectrumPanel\.jsx'/);
    assert.match(indexSrc, /export\s*\{\s*CalculatorsModal[\s\S]*?\}\s*from\s*'\.\/components\/CalculatorsModal\.jsx'/);
    assert.match(indexSrc, /export\s*\{\s*DesignReportModal\s*\}\s*from\s*'\.\/components\/DesignReportModal\.jsx'/);
  });

  it('EnergyOverlay wires VOLTAGE_COLOR_LEGEND, computeEnergyLedger, over-rating alerts, and EN/DE labels', () => {
    const src = read('src/components/EnergyOverlay.jsx');
    assert.match(src, /import\s*\{[\s\S]*VOLTAGE_COLOR_LEGEND[\s\S]*computeEnergyLedger[\s\S]*\}\s*from\s*'\.\.\/model\/energy-view\.js'/);
    assert.match(src, /export function EnergyOverlay\(/);
    assert.match(src, /data-energy-overlay/);
    assert.match(src, /data-energy-voltage-legend/);
    assert.match(src, /data-energy-efficiency-badge/);
    assert.match(src, /data-energy-overrating-alert/);
    assert.match(src, /role="alert"/);
    // Bilingual EN/DE labels
    assert.match(src, /Energy & Power/);
    assert.match(src, /Energie & Leistung/);
    assert.match(src, /Over-Rating Alert/);
    assert.match(src, /Überlast-Warnung/);

    // Verify underlying model contract consumed by EnergyOverlay
    assert.equal(VOLTAGE_COLOR_LEGEND[0].volts, -1000);
    assert.equal(VOLTAGE_COLOR_LEGEND[VOLTAGE_COLOR_LEGEND.length - 1].volts, 1000);
    const ledger = computeEnergyLedger(
      [
        { id: 'V1', kind: 'vsource', params: { volts: 10 }, terminals: ['pos', 'neg'] },
        { id: 'R1', kind: 'resistor', params: { ohms: 100, maxPowerW: 0.25 }, terminals: ['a', 'b'] },
        { id: 'LED1', kind: 'led', params: { vf: 2 }, terminals: ['anode', 'cathode'] },
      ],
      { V1: -0.08, R1: 0.08, LED1: 0.08 },
      { 'V1:pos': 10, 'V1:neg': 0, 'R1:a': 10, 'R1:b': 2, 'LED1:anode': 2, 'LED1:cathode': 0 },
    );
    assert.equal(ledger.hasOverRating, true);
    assert.equal(ledger.overRatedParts[0].id, 'R1');
    assert.ok(ledger.efficiencyPct > 19 && ledger.efficiencyPct < 21);
  });

  it('SpectrumPanel wires FFT metrics, smart axis, solver-notes chip, tolerance polygon, math bar, and EN/DE labels', () => {
    const src = read('src/components/SpectrumPanel.jsx');
    assert.match(src, /analyzeSpectrum/);
    assert.match(src, /evaluateWaveformExpr/);
    assert.match(src, /formatSmartAxis/);
    assert.match(src, /summarizeSolverNotes/);
    assert.match(src, /envelopeToSvgPolygon/);
    assert.match(src, /export function SpectrumPanel\(/);
    assert.match(src, /data-spectrum-svg/);
    assert.match(src, /data-spectrum-metrics/);
    assert.match(src, /data-spectrum-expr-input/);
    assert.match(src, /data-solver-notes-chip/);
    assert.match(src, /data-tolerance-envelope-polygon/);
    // Bilingual EN/DE labels
    assert.match(src, /Spectrum & Waveform Math/);
    assert.match(src, /Spektrum & Signalmathematik/);
    assert.match(src, /Solver-Hinweise/);

    // Verify end-to-end helper integration
    const n = 256;
    const fs = 25600;
    const vOut = new Float64Array(n);
    const vIn = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      vOut[i] = 2.5 + 1.0 * Math.sin((2 * Math.PI * 1000 * i) / fs);
      vIn[i] = 2.5;
    }
    const diff = evaluateWaveformExpr('V(out) - V(in)', { 'V(out)': vOut, 'V(in)': vIn }, { sampleRate: fs });
    const spec = analyzeSpectrum(diff, fs, { window: 'hann' });
    assert.ok(Math.abs(spec.fundamentalHz - 1000) < 5);
    assert.ok(Number.isFinite(spec.snrDb));
    assert.ok(Number.isFinite(spec.enob));

    const axis = formatSmartAxis(-80.05, -79.95, { unit: 'dB', sigFigs: 4 });
    assert.equal(axis.useOffset, true);
    assert.ok(axis.baseLabel);

    const notes = summarizeSolverNotes(['Gmin stepping rescue', 'gmin-stepping', 'Output clipping']);
    assert.equal(notes.total, 3);
    assert.equal(notes.items.length, 2);

    const env = computeToleranceEnvelope([
      [0, -10, -20],
      [0, -12, -25],
    ]);
    const poly = envelopeToSvgPolygon(env, { xScale: (t) => t * 100, yScale: (v) => -v });
    assert.match(poly, /^<polygon points="[^"]+"/);
  });

  it('CalculatorsModal wires all 6 calculators, E24/E96 snapping, Stamp Circuit callback, and EN/DE labels', () => {
    const src = read('src/components/CalculatorsModal.jsx');
    for (const sym of [
      'snapToESeries',
      'stepESeries',
      'calcVoltageDivider',
      'calcRcFilter',
      'calcLcFilter',
      'calcOpAmpGain',
      'calcLedResistor',
      'calcBuckBoost',
      'stampCalculatorCircuit',
    ]) {
      assert.ok(src.includes(sym), `CalculatorsModal should reference ${sym}`);
    }
    assert.match(src, /export function CalculatorsModal\(/);
    assert.match(src, /data-calc-stamp-btn/);
    assert.match(src, /data-calc-eseries-select/);
    assert.match(src, /onStampCircuit/);
    // Bilingual EN/DE labels
    assert.match(src, /Engineering Calculators/);
    assert.match(src, /Elektronik-Rechner/);
    assert.match(src, /Stamp Circuit/);
    assert.match(src, /Schaltung einfügen/);

    // Verify all 6 calculator stamp payloads & E-series snapping
    assert.equal(snapToESeries(3280, 'E24'), 3300);
    assert.equal(snapToESeries(3280, 'E96'), 3320);

    const stamps = [
      stampCalculatorCircuit('voltage-divider', { vin: 5, vout: 3.3, r1: 10000 }),
      stampCalculatorCircuit('rc-filter', { r: 10000, c: 1e-7 }),
      stampCalculatorCircuit('lc-filter', { l: 1e-3, c: 1e-6 }),
      stampCalculatorCircuit('opamp-gain', { mode: 'noninverting', gain: 11, rIn: 10000 }),
      stampCalculatorCircuit('led-resistor', { vsupply: 5, vf: 2, targetMa: 15 }),
      stampCalculatorCircuit('buck-boost', { mode: 'buck', vin: 12, vout: 5 }),
    ];
    for (const s of stamps) {
      assert.ok(Array.isArray(s.parts) && s.parts.length >= 4);
      assert.ok(Array.isArray(s.wires) && s.wires.length >= 4);
      assert.ok(Array.isArray(s.measures) && s.measures.length >= 1);
    }
  });

  it('DesignReportModal wires selectable sections, HTML download, share link copy, and EN/DE labels', () => {
    const src = read('src/components/DesignReportModal.jsx');
    assert.match(src, /REPORT_SECTIONS/);
    assert.match(src, /generateHtmlDesignReport/);
    assert.match(src, /encodeCircuitShareFragment/);
    assert.match(src, /downloadText/);
    assert.match(src, /export function DesignReportModal\(/);
    assert.match(src, /data-report-download-btn/);
    assert.match(src, /data-report-share-btn/);
    assert.match(src, /data-report-sections/);
    // Bilingual EN/DE labels
    assert.match(src, /Design Report & Share/);
    assert.match(src, /Designbericht & Teilen/);
    assert.match(src, /Download \.html/);
    assert.match(src, /\.html herunterladen/);
    assert.match(src, /Copy Share Link/);
    assert.match(src, /Share-Link kopieren/);

    // Verify end-to-end HTML report & share fragment round-trip
    const html = generateHtmlDesignReport(
      {
        title: 'RC Filter Verification',
        bom: [{ ref: 'R1', kind: 'resistor', value: '10k', qty: 1 }],
        measures: [{ name: 'fc_3db', value: 159.15, unit: 'Hz', spec: '159 Hz ±10%', pass: true }],
      },
      { sections: ['bom', 'measures'] },
    );
    assert.match(html, /<!DOCTYPE html>/);
    assert.match(html, /data-section="bom"/);
    assert.match(html, /data-section="measures"/);
    assert.ok(!html.includes('data-section="diagnostics"'));
    assert.equal(REPORT_SECTIONS.length, 8);

    const circuit = {
      vcc: 5,
      parts: [{ id: 'R1', kind: 'resistor', params: { ohms: 10000 } }],
      wires: [],
    };
    const frag = encodeCircuitShareFragment(circuit);
    assert.ok(frag.startsWith('#cw1='));
    const decoded = decodeCircuitShareFragment(frag);
    assert.deepEqual(decoded, circuit);
  });

  it('mounts EnergyOverlay, CalculatorsModal, and DesignReportModal in BoardCanvas & CircuitDesigner with bilingual toolbar toggles', () => {
    const canvasSrc = read('src/components/BoardCanvas.jsx');
    assert.match(canvasSrc, /import\s*\{\s*EnergyOverlay\s*\}\s*from\s*'\.\/EnergyOverlay\.jsx'/);
    assert.match(canvasSrc, /data-energy-overlay-toggle/);
    assert.match(canvasSrc, /data-calculators-toggle/);
    assert.match(canvasSrc, /data-design-report-toggle/);
    // Bilingual EN/DE rows in the toolbar's More menu, not bar buttons: every bar
    // control is one 34 px square, and wide text buttons there pushed the host's
    // panel switch out of reach (CrispWright's circuit UX and Examples gates).
    const more = canvasSrc.slice(canvasSrc.indexOf('<CircuitMenuPopup data-toolbar-more-menu'));
    const bar = canvasSrc.slice(0, canvasSrc.indexOf('<CircuitMenuPopup data-toolbar-more-menu'));
    for (const attr of ['data-energy-overlay-toggle', 'data-calculators-toggle', 'data-design-report-toggle']) {
      assert.match(more, new RegExp(`className="circuit-menu-row" role="menuitem(?:checkbox)?" ${attr}`));
      assert.doesNotMatch(bar, new RegExp(`<button[^>]*${attr}`));
    }
    for (const label of ["'Energie' : 'Energy'", "'Rechner' : 'Calculators'", "'Bericht' : 'Report'"]) {
      assert.ok(more.includes(label), `More menu label ${label}`);
    }
    assert.match(canvasSrc, /<EnergyOverlay[\s\S]*?branchCurrents=/);

    const designerSrc = read('src/components/CircuitDesigner.jsx');
    assert.match(designerSrc, /import\s*\{\s*CalculatorsModal\s*\}\s*from\s*'\.\/CalculatorsModal\.jsx'/);
    assert.match(designerSrc, /import\s*\{\s*DesignReportModal\s*\}\s*from\s*'\.\/DesignReportModal\.jsx'/);
    assert.match(designerSrc, /<CalculatorsModal[\s\S]*?onStampCircuit=\{handleStampCalculatorCircuit\}/);
    assert.match(designerSrc, /<DesignReportModal[\s\S]*?payload=\{designReportData\.payload\}[\s\S]*?circuitJson=\{designReportData\.circuitJson\}/);
    assert.match(designerSrc, /renderSchematicSvg/);
    assert.match(designerSrc, /generateBom/);
    assert.match(designerSrc, /computeEnergyLedger/);
  });

  it('mounts SpectrumPanel as an optional tab inside ScopePanel feeding live channel samples', () => {
    const scopeSrc = read('src/components/ScopePanel.jsx');
    assert.match(scopeSrc, /import\s*\{\s*SpectrumPanel\s*\}\s*from\s*'\.\/SpectrumPanel\.jsx'/);
    assert.match(scopeSrc, /\['time',\s*'spectrum',\s*'math'\]/);
    assert.match(scopeSrc, /FFT \/ Mathe/);
    assert.match(scopeSrc, /FFT \/ Math/);
    assert.match(scopeSrc, /data-testid="bw-scope-spectrum-panel"/);
    assert.match(scopeSrc, /<SpectrumPanel[\s\S]*?samples=\{specMathInput\.samples\}[\s\S]*?traces=\{specMathInput\.traces\}/);
  });

  it('appends calculator stamped circuits onto the active Circuit in one undoable history step', () => {
    resetIds();
    const circuit = new Circuit(5.0);
    const existing = circuit.addPart('resistor', { ohms: 470 }, 100, 100);
    assert.equal(circuit.parts.length, 1);
    assert.equal(circuit.wires.length, 0);

    const stamped = stampCalculatorCircuit('voltage-divider', { vin: 5, vout: 3.3, r1: 10000 });
    const res = circuit.stampCircuit(stamped);
    assert.equal(res.partIds.length, stamped.parts.length);
    assert.equal(res.wireIds.length, stamped.wires.length);
    assert.equal(circuit.parts.length, 1 + stamped.parts.length);
    assert.equal(circuit.wires.length, stamped.wires.length);
    assert.ok(!res.partIds.includes(existing.id), 'stamped parts must not collide with existing IDs');

    // A single undo reverts the entire stamped subcircuit atomically
    assert.equal(circuit.undo(), true);
    assert.equal(circuit.parts.length, 1);
    assert.equal(circuit.wires.length, 0);
    assert.equal(circuit.parts[0].id, existing.id);
  });
});
