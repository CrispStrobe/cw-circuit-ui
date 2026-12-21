/**
 * A header has as many pins as params.pins says (1..40), not the eight its
 * default art and the engine's device declare. The sidecar used to shadow
 * params.pins, so a 2-pin header drew six phantom pins and wires to p9+ of a
 * wider one were refused; importers capped connectors at 8 wirable pins and
 * lost the rest of their nets. The engine still gets only p1..p8: a header is
 * passive there, so the pins beyond carry no behaviour.
 */
import './_setup.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Circuit, terminalsForKind } from '../src/model/circuit.js';

test('a header has params.pins terminals', () => {
  assert.deepEqual(terminalsForKind('header', { pins: 2 }), ['p1', 'p2']);
  assert.equal(terminalsForKind('header', { pins: 12 }).length, 12);
  assert.equal(terminalsForKind('header', {}).length, 8, 'the default is still eight');
});

test('a 12-pin header wired on p10 and p12 solves, and its nets keep those pins', () => {
  const warns = [];
  const ow = console.warn; console.warn = (...a) => warns.push(a.join(' '));
  let c;
  try {
    c = Circuit.fromJSON({ parts: [
      { id: 'J1', kind: 'header', params: { pins: 12 }, x: 0, y: 0 },
      { id: 'v1', kind: 'vcc', params: { volts: 5 }, x: 0, y: 0 },
      { id: 'g1', kind: 'gnd', params: {}, x: 0, y: 0 },
      { id: 'r1', kind: 'resistor', params: { ohms: 1000 }, x: 0, y: 0 },
      { id: 'r2', kind: 'resistor', params: { ohms: 1000 }, x: 0, y: 0 },
    ], wires: [
      { id: 'w1', from: { part: 'v1', terminal: 'vcc' }, to: { part: 'J1', terminal: 'p10' } },
      { id: 'w2', from: { part: 'J1', terminal: 'p10' }, to: { part: 'r1', terminal: 'a' } },
      { id: 'w3', from: { part: 'r1', terminal: 'b' }, to: { part: 'r2', terminal: 'a' } },
      { id: 'w4', from: { part: 'r2', terminal: 'b' }, to: { part: 'g1', terminal: 'gnd' } },
      { id: 'w5', from: { part: 'r2', terminal: 'a' }, to: { part: 'J1', terminal: 'p12' } },
    ] });
    c.advanceTo(1_000_000n);
  } finally { console.warn = ow; }
  assert.deepEqual(warns, [], 'no rejected netlist, no dropped-terminal warning');
  const mid = c.wires.find(w => w.id === 'w3').netId;
  assert.ok(Math.abs(c.nodeVoltage(mid) - 2.5) < 0.05, `divider mid ${c.nodeVoltage(mid)} V`);
  const net = c.resolvedNets.find(n => n.terminals.some(t => t.part === 'J1' && t.terminal === 'p12'));
  assert.ok(net && net.terminals.some(t => t.part === 'r2'), 'J1.p12 stays on the divider net');
});
