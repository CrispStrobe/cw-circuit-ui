import './_setup.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createI80386DXMemoryBoard as createBoard, createI80386DXCircuitBoard as createCircuitBoard} from 'cw-board/experimental/i80386dx-memory-board.js';
import {Circuit} from '../src/model/circuit.js';
import {createDisketteBox} from '../src/model/diskette-box.js';
import {connectWired386DXNetwork} from '../src/model/i80386dx-network.js';
import {startI80386DXPC} from '../src/model/i80386dx-pc-execution.js';
import {createWired386DXSession} from '../src/model/i80386dx-session.js';
import {createI80386DXLesson, hasWired386DXNetwork, WIRED_386DX_PC} from '../src/model/i80386dx-wired-lesson.js';

test('the offline peer captures bounded frames, replies locally and disconnects', () => {
  const mac = [2, 0, 0, 0x8b, 0x86, 1];
  const peer = [2, 0, 0, 0x8b, 0x86, 2];
  const received = [];
  let state;
  const card = {deliver: frame => received.push(frame), inspect: () => ({mac, running: true})};
  const link = connectWired386DXNetwork(card, snapshots => { state = snapshots; });
  for (let n = 0; n < 20; n++) card.link.send(Uint8Array.of(...peer, ...mac, 0x88, 0xb5, 1, n), card);
  link.update(true);
  assert.equal(received.length, 20);
  assert.deepEqual([...received.at(-1)], [...mac, ...peer, 0x88, 0xb5, 2, 19]);
  assert.equal(state.total, 40);
  assert.equal(state.packets.length, 16);
  assert.deepEqual(state.packets.slice(-2).map(({direction, payload}) => [direction, payload]), [['tx', '01 13'], ['rx', '02 13']]);

  card.link.send(Uint8Array.of(...peer, ...mac, 0x08, 0x00, 1), card);
  assert.equal(received.length, 20);
  assert.equal(link.sendTestFrame(), true);
  assert.equal(received.at(-1)[14], 3);
  link.close();
  assert.equal(state.active, false);
  assert.equal(card.link, null);
  assert.equal(link.sendTestFrame(), false);
});

test('the drawn PC boots the network diskette and reads the peer reply through its NE2000', () => {
  const profile = WIRED_386DX_PC;
  assert.ok(!hasWired386DXNetwork(createI80386DXLesson(createBoard, {profile}).parts));
  const stock = createI80386DXLesson(createBoard, {profile, network: true});
  const circuit = Circuit.fromJSON(JSON.parse(JSON.stringify(stock)));
  const document = circuit.toJSON();
  assert.equal(circuit.netlistError, null);
  assert.ok(hasWired386DXNetwork(document.parts));
  assert.ok(document.wires.some(({from, to}) => from.part === 'lan' && from.terminal === 'lan_irq' &&
    to.part === 'pic' && to.terminal === 'ir3'));

  const disks = createDisketteBox();
  const session = createWired386DXSession(profile, disks, null, false, true);
  assert.equal(session.display.insertNetworkDemo(), true);
  assert.equal(disks.inserted, 'NE2000.img');
  let state, receipt;
  const ticks = [];
  const unsubscribe = session.display.onNetwork(snapshot => { state = snapshot; });
  session.stop = startI80386DXPC(document, createBoard, next => { receipt = next; }, {
    createCircuitBoard, diskette: disks.image, onNetwork: session.publishNetwork,
    schedule: tick => { ticks.push(tick); }, cancel: () => {}, now: (() => { let time = 0; return () => time += 20; })()
  });
  for (let i = 0; i < 48 && session.stop.isRunning(); i++) ticks.shift()();
  assert.equal(receipt.status, 'halted', JSON.stringify(receipt));
  assert.equal(receipt.postByte, 0x6e);
  assert.deepEqual([state.sent, state.received, state.active], [1, 1, false]);
  assert.deepEqual(state.packets.map(({direction, type}) => [direction, type]), [['tx', '88b5'], ['rx', '88b5']]);
  assert.equal(session.display.sendNetworkTestFrame(), false);
  unsubscribe();
});

test('headless PC connects its NE2000 without a viewer and drops the link on stop', () => {
  const received = [];
  const card = {deliver: frame => received.push(frame)};
  const pc = {stepPhase() {}, snapshot: () => ({cpu: {}, phases: 1}), networkCard: card};
  const doc = {vcc: 5, parts: [{kind: 'i80386dx_pga', params: {wired386dx: WIRED_386DX_PC}}], wires: []};
  const stop = startI80386DXPC(doc, createBoard, () => {}, {
    startPaused: true, diskette: new Uint8Array(1474560), createCircuitBoard: () => ({board: pc})
  });
  assert.equal(stop.isActive(), true);
  const transmit = () => card.link?.send(Uint8Array.of(2, 0, 0, 139, 134, 2, 2, 0, 0, 139, 134, 1, 136, 181, 1), card);
  transmit();
  assert.equal(received[0][14], 2);
  assert.equal(stop.setNetworkConnected(false), true);
  assert.equal(card.link, null);
  transmit();
  assert.equal(received.length, 1);
  assert.equal(stop.setNetworkConnected(true), true);
  transmit();
  assert.equal(received.length, 2);
  stop();
  assert.equal(card.link, null);
  assert.equal(stop.setNetworkConnected(true), false);
});

test('Controller keeps cable selection across run and remount and blocks disconnected test frames', () => {
  const session = createWired386DXSession(WIRED_386DX_PC, createDisketteBox(), null, false, true);
  const {display} = session;
  assert.equal(display.setNetworkConnected(false), true);
  const options = session.networkOptions();
  assert.equal(options.networkConnected, false);
  const card = {deliver() {}, inspect: () => ({mac: [2, 0, 0, 139, 134, 1], running: true})};
  const link = connectWired386DXNetwork(card, options.onNetwork, options.networkConnected);
  session.stop = {isActive: () => true, setNetworkConnected: link.setConnected, sendNetworkTestFrame: link.sendTestFrame};
  link.update(true);
  let snapshot, cable;
  const off = display.onNetwork((state, value) => { snapshot = state; cable = value; });
  assert.equal(cable, false);
  assert.equal(display.sendNetworkTestFrame(), false);
  assert.equal(display.setNetworkConnected(true), true);
  assert.equal(cable, true);
  assert.equal(display.sendNetworkTestFrame(), true);
  assert.equal(snapshot.total, 1);
  assert.equal(display.setNetworkConnected(false), true);
  assert.equal(snapshot.connected, false);
  assert.equal(display.sendNetworkTestFrame(), false);
  assert.equal(snapshot.total, 1);
  link.close();
  off();
  assert.equal(session.networkOptions().networkConnected, false);
  session.stop = null;
  let remounted;
  const detach = display.onNetwork((state, value) => { remounted = {state, value}; });
  assert.equal(remounted.value, false);
  assert.equal(remounted.state.active, false);
  assert.equal(display.setNetworkConnected(true), true);
  assert.equal(remounted.value, true);
  assert.equal(remounted.state.total, 1);
  assert.equal(session.networkOptions().networkConnected, true);
  detach();
  assert.equal(createWired386DXSession(WIRED_386DX_PC, createDisketteBox(), null).display.setNetworkConnected, undefined);
});
