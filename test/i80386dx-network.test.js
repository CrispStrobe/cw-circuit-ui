import './_setup.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createI80386DXMemoryBoard as createBoard, createI80386DXCircuitBoard as createCircuitBoard} from 'cw-board/experimental/i80386dx-memory-board.js';
import {Circuit} from '../src/model/circuit.js';
import {createDisketteBox} from '../src/model/diskette-box.js';
import {connectWired386DXNetwork} from '../src/model/i80386dx-network.js';
import {startI80386DXPC} from '../src/model/i80386dx-pc-execution.js';
import {createWired386DXSession} from '../src/model/i80386dx-session.js';
import {createI80386DXLesson, hasWired386DXNetwork, WIRED_386DX_PC, WIRED_386DX_VGA_PC, createVGAColorDiskette} from '../src/model/i80386dx-wired-lesson.js';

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

for (const profile of [WIRED_386DX_PC, WIRED_386DX_VGA_PC]) {
  test(profile + ' boots the wired peer without inserting or retaining a demo disk', () => {
    const doc = createI80386DXLesson(createBoard, {profile, network: true});
    const box = createDisketteBox();
    const drive = {current: {image: null, name: null}};
    const session = createWired386DXSession(profile, box, drive, false, true);
    assert.equal(session.display.disks().networkDemo, true);
    assert.equal(session.display.disks().demo, false);
    const ticks = [];
    let result, packets;
    const detach = session.display.onNetwork(next => { packets = next; });
    session.stop = startI80386DXPC(doc, createBoard, state => { result = state; }, {
      createCircuitBoard, ...session.networkOptions(),
      schedule: tick => ticks.push(tick), cancel: () => {}, now: (() => { let t = 0; return () => t += 20; })()
    });
    for (let i = 0; i < 12 && session.stop.isRunning(); i++) ticks.shift()();
    assert.equal(result.status, 'halted', result.error);
    assert.equal(result.postByte, 0x6e);
    assert.deepEqual([packets.sent, packets.received], [1, 1]);
    session.keepDisks();
    assert.deepEqual(box.names, []);
    assert.equal(drive.current.image, null);
    detach();
  });
}

test('the network fallback respects user media and keeps the VGA demo separate across edits', () => {
  const box = createDisketteBox();
  const drive = {current: {image: null, name: null}};
  const connect = network => createWired386DXSession(WIRED_386DX_VGA_PC, box, drive, false, network).display;
  const display = connect(true);
  const own = new Uint8Array(368640);
  assert.ok(display.insertDiskette(own, 'VGA.img'));
  assert.equal(display.disks().networkDemo, false);
  assert.ok(display.insertColorDemo());
  assert.equal(box.inserted, 'VGA.img (2)');
  assert.deepEqual(box.image, createVGAColorDiskette());
  assert.equal(box.imageOf('VGA.img'), own);
  assert.ok(display.ejectDiskette());
  assert.equal(display.disks().networkDemo, true);
  assert.equal(connect(false).disks().demo, true);
  assert.ok(connect(true).insertColorDemo());
  assert.equal(box.names.length, 2);
  assert.ok(display.ejectDiskette());
  assert.ok(display.installHardDisk(new Uint8Array(516096), 'boot.img'));
  assert.equal(display.disks().networkDemo, false);
});

test('a guest disk overrides automatic Ethernet boot even with an attached card', () => {
  const doc = createI80386DXLesson(createBoard, {profile: WIRED_386DX_VGA_PC, network: true});
  for (const media of [{diskette: new Uint8Array(368640)}, {hardDisk: new Uint8Array(516096)}]) {
    let options;
    const stop = startI80386DXPC(doc, createBoard, () => {}, {
      ...media, startPaused: true,
      createCircuitBoard: (drawing, inputs) => {
        options = inputs;
        return createCircuitBoard(drawing, inputs);
      }
    });
    assert.ok(stop.isActive());
    if (media.diskette) assert.equal(options.floppyImage, media.diskette);
    else assert.equal(options.hardDisk.boot, true);
    stop();
  }
});

test('PC frame pacing includes guest work and never catches up paused time', t => {
  let time = 0, cost = 11, phases = 1, drains = 0;
  const ticks = [], budgets = [], receipts = [];
  t.mock.method(globalThis, 'setTimeout', (callback, delay) => {
    const tick = {callback, delay};
    ticks.push(tick);
    return tick;
  });
  const board = {
    stepPhase() {},
    serialPending: false,
    drainSerial() { drains++; },
    snapshot() { return {phases, cpu: {status: 'running'}, postByte: null}; },
    runPhases(budget) {
      time += cost;
      phases += budget;
      budgets.push(budget);
      return this.snapshot();
    }
  };
  const doc = {vcc: 5, parts: [{kind: 'i80386dx_pga', params: {wired386dx: WIRED_386DX_PC}}], wires: []};
  const stop = startI80386DXPC(doc, createBoard, value => receipts.push(value), {
    now: () => time, cancel() {}, diskette: new Uint8Array(368640), createCircuitBoard: () => ({board})
  });
  const run = delay => {
    const tick = ticks.shift();
    assert.equal(tick.delay, delay);
    time += delay;
    tick.callback();
  };
  run(16);
  cost = 24;
  run(5);
  assert.equal(drains, 0);
  board.serialPending = true;
  run(0);
  assert.equal(drains, 1);
  assert.equal(stop.pause(), true);
  time += 60000;
  assert.equal(stop.resume(), true);
  run(0); // already cancelled
  run(16);
  assert.deepEqual(budgets, [152727, 152727, 229091, 152727]);
  board.snapshot = () => ({phases, cpu: {status: 'shutdown'}});
  run(0);
  assert.equal(receipts.at(-1).status, 'faulted');
  assert.match(receipts.at(-1).error, /shutdown/);
  assert.equal(ticks.length, 0);
});

test('network display uses the frame snapshot and still reports changes to the same MAC array', () => {
  const mac = [2, 0, 0, 0x8b, 0x86, 1];
  const states = [];
  let reads = 0;
  const frame = {running: true, mac};
  const card = {deliver() {}, inspect() { reads++; return frame; }};
  const link = connectWired386DXNetwork(card, state => states.push(state));
  link.update(true, frame);
  link.update(true, frame);
  assert.equal(states.length, 1);
  mac[5] = 2;
  link.update(true, frame);
  assert.equal(states.length, 2);
  assert.notEqual(states[0].mac, states[1].mac);
  assert.equal(reads, 0);
  link.close();
  assert.equal(states.at(-1).active, false);
});
