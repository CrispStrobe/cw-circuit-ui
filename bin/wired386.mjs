import {readFileSync, statSync, writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import * as localNetwork from '../src/model/i80386dx-network.js';
import {pcScanCodes} from '../src/model/pc-scan-codes.js';
import {createBootDiskette, createIRQ7Diskette, createPrinterDiskette} from '../src/model/i80386dx-printer.js';
import {
  createI80386DXLesson, createI80386DXLessonRunner, disketteGeometry, hardDiskGeometry, hasWired386DXNetwork, hasWired386DXPrinter, isWired386DXPCProfile,
  wired386DXProfile, WIRED_386DX_MEMORY, WIRED_386DX_COM1, WIRED_386DX_IRQ, WIRED_386DX_CGA, WIRED_386DX_PC, WIRED_386DX_VGA_PC
} from '../src/model/i80386dx-wired-lesson.js';

const profiles = [WIRED_386DX_MEMORY, WIRED_386DX_COM1, WIRED_386DX_IRQ, WIRED_386DX_CGA, WIRED_386DX_PC, WIRED_386DX_VGA_PC];
const diskSources = ['diskette', 'boot-asm', 'printer-demo', 'printer-irq7', 'network-demo'];
export const wired386Switches = ['printer-demo', 'printer-irq7', 'network-demo', 'ne2000', 'unplugged'];
const pcFlags = [...diskSources, 'ne2000', 'unplugged', 'cable-at', 'printer', 'hard-disk', 'keys', 'key-phase', 'expect-print'];
export const wired386Options = [...pcFlags, 'mode', 'save', 'phases', 'trace', 'solver', 'serial', 'frame', 'expect-post'];

function number(value, name, max, min = 1) {
  if (!/^\d+$/.test(value) || Number(value) < min || Number(value) > max) {
    throw new Error(`--${name} must be an integer from ${min} to ${max}`);
  }
  return Number(value);
}
function read(file, geometry) {
  const stat = statSync(file);
  if (!stat.isFile()) throw new Error('Expected a regular file');
  if (geometry) geometry(stat);
  else if (stat.size > 16 * 1024 * 1024) throw new Error('Drawing exceeds 16 MiB');
  const bytes = readFileSync(file);
  return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function frameInfo(picture, path) {
  if (!picture) {
    if (path) throw new Error('The drawing did not produce a video frame');
    return null;
  }
  const {width, height, rgba} = picture;
  const sha256 = createHash('sha256').update(rgba).digest('hex');
  if (path) {
    const rgb = Buffer.alloc(width * height * 3);
    for (let i = 0, j = 0; i < rgba.length; i++) if ((i & 3) !== 3) rgb[j++] = rgba[i];
    writeFileSync(path, Buffer.concat([Buffer.from(`P6\n${width} ${height}\n255\n`), rgb]), {flag: 'wx'});
  }
  return {width, height, sha256};
}

function assembleDisk(file, assembleRaw) {
  const bytes = read(file, stat => {
    if (stat.size > 65536) throw new Error('Boot assembly exceeds 64 KiB');
  });
  const source = new TextDecoder('utf-8', {fatal: true}).decode(bytes);
  return createBootDiskette(assembleRaw(source, 0x7c00));
}

export function runWired386(source, opts, engine, assembleRaw, network = localNetwork) {
  for (const key of Object.keys(opts)) {
    if (!wired386Options.includes(key)) throw new Error('Unknown wired386 option --' + key);
    if (!wired386Switches.includes(key) && ((!opts[key] && key !== 'expect-print') || opts[key].startsWith('--'))) throw new Error('--' + key + ' needs a value');
  }
  const make = engine.createI80386DXMemoryBoard;
  const stock = profiles.includes(source);
  // Preserve all seats, jumpers and board endpoints. Importing as a generic
  // netlist or rebuilding the lesson by name would discard the user's edits.
  const doc = stock ? createI80386DXLesson(make, {profile: source, network: !!(opts['network-demo'] || opts.ne2000)}) :
    JSON.parse(new TextDecoder().decode(read(source)));
  if (!Array.isArray(doc?.parts) || !Array.isArray(doc.wires)) throw new Error('Expected a saved 386DX drawing');
  const profile = wired386DXProfile(doc.parts);
  const pc = isWired386DXPCProfile(profile);
  const uart = profile === WIRED_386DX_COM1;
  const video = pc || profile === WIRED_386DX_CGA;
  const printer = hasWired386DXPrinter(doc.parts);
  const info = {profile, parts: doc.parts.length, wires: doc.wires.length, jumpers: doc.holeWires?.length ?? 0};
  if (!pc && pcFlags.some(key => opts[key] !== undefined)) {
    throw new Error('Disk, printer, network and keyboard options need a PC lesson');
  }
  if (opts.ne2000 && !stock) throw new Error('--ne2000 adds a card only to a built-in PC. Edit the saved drawing instead.');
  if ((opts['network-demo'] || opts.unplugged || opts['cable-at'] || opts.ne2000) && !hasWired386DXNetwork(doc.parts)) {
    throw new Error('The PC needs a wired NE2000');
  }
  if (opts.save) {
    if (!stock || Object.keys(opts).some(key => key !== 'save' && key !== 'ne2000')) {
      throw new Error('--save takes only a built-in lesson name and optional --ne2000');
    }
    writeFileSync(opts.save, JSON.stringify(doc) + '\n', {flag: 'wx'});
    return {...info, status: 'saved'};
  }
  if (opts.serial && !uart) throw new Error('--serial needs the COM1 lesson');
  if (opts.frame && !video) throw new Error('--frame needs a video lesson');
  const disks = diskSources.filter(key => opts[key]);
  if (disks.length > 1) throw new Error('Choose one diskette, boot assembly, printer demo or network demo');
  const irq7 = opts['printer-irq7'];
  if (opts.printer && !['online', 'offline', 'empty'].includes(opts.printer)) throw new Error('--printer needs online, offline or empty');
  if ((opts.printer || irq7 || opts['printer-demo'] || opts['expect-print'] !== undefined) && !printer) throw new Error('The PC has no wired printer');
  const mode = opts.mode ?? 'wired';
  if (!['wired', 'clocked'].includes(mode)) throw new Error('--mode needs wired or clocked for circuit drawings');
  const solver = opts.solver ?? 'compiled';
  if (!['compiled', 'reference'].includes(solver) || (video && solver !== 'compiled')) {
    throw new Error('Choose compiled or reference for a short lesson. Video requires compiled wiring.');
  }
  if (opts['expect-post'] && (!/^(?:0x[\da-f]{1,2}|\d{1,3})$/i.test(opts['expect-post']) || Number(opts['expect-post']) > 255)) {
    throw new Error('--expect-post needs one byte in decimal or hex');
  }
  if (uart && !opts.serial && !opts.phases) throw new Error('Provide --serial text or --phases to inspect the idle UART');
  const input = Buffer.from(opts.serial ?? '');
  if (input.length > 256) throw new Error('--serial accepts at most 256 UTF-8 bytes');
  const keys = opts.keys?.split(',') ?? [];
  if (keys.length > 64 || keys.some(key => !pcScanCodes(key))) throw new Error('--keys needs 1 to 64 PC key names such as KeyA,Enter');
  // The guest can halt on Escape before it reads the release. Submit each
  // make/break pair atomically to the 8042 so a tap cannot be split.
  const scans = keys.map(key => [...pcScanCodes(key), ...pcScanCodes(key, true)]);
  const keyPhase = number(opts['key-phase'] ?? 2000000, 'key-phase', 20000000);
  if (opts['key-phase'] && !keys.length) throw new Error('--key-phase needs --keys');
  const defaultLimit = video ? 20000000 : uart ? input.length * 512 + 1 : 512;
  const limit = number(opts.phases ?? defaultLimit, 'phases', 20000000);
  if (keys.length && keyPhase >= limit) throw new Error('Keys must arrive before the phase limit');
  const changes = opts['cable-at']?.split(',').map(value => number(value, 'cable-at', limit - 1)) ?? [];
  if (changes.length > 64 || changes.some((phase, i) => i && phase <= changes[i - 1])) {
    throw new Error('--cable-at needs up to 64 strictly increasing phases before the limit');
  }
  const traceLimit = opts.trace ? number(opts.trace, 'trace', 256) : 0;
  if (typeof engine.createI80386DXCircuitBoard !== 'function') throw new Error('cw-board needs the drawn 386DX circuit builder');
  // The built-in VGA disk waits for INT 16h after each frame. It has no
  // terminal halt until Escape. A caller requesting an exact window can
  // still run straight through this input wait.
  const colorBars = profile === WIRED_386DX_VGA_PC && !disks.length && !opts['hard-disk'];
  const board = createI80386DXLessonRunner(doc, make, {
    netBackend: solver, createCircuitBoard: engine.createI80386DXCircuitBoard,
    createEchoROM: engine.createI80386DXCOM1EchoROM, createInterruptROM: engine.createI80386DXTimerInterruptROM,
    createCGAROM: engine.createI80386DXCGARingsROM,
    diskette: opts['network-demo'] ? network.createNetworkDiskette() : irq7 ? createIRQ7Diskette() : opts['boot-asm'] ? assembleDisk(opts['boot-asm'], assembleRaw) :
      opts['printer-demo'] ? createPrinterDiskette() : opts.diskette ? read(opts.diskette, disketteGeometry) : undefined,
    hardDisk: opts['hard-disk'] ? read(opts['hard-disk'], hardDiskGeometry) : undefined
  });
  board.stepPhase({reset: true});
  if (opts.printer && !board.setPrinter({online: opts.printer !== 'offline', paper: opts.printer !== 'empty'})) {
    throw new Error('Unable to set printer switches');
  }
  let ethernet;
  const link = board.networkCard && network.connectWired386DXNetwork(board.networkCard,
    value => { ethernet = value; }, !opts.unplugged);
  const cable = [];
  let connected = !opts.unplugged;
  // The demo sends once. A later unplug does not retract a queued reply.
  let connectedAtSend;
  let state;
  let sent = 0, status = 'limit';
  const serial = [], printed = [], trace = [], errors = [];
  try {
    state = board.snapshot();
    while (state.phases < limit) {
      const before = state.phases;
      if (before === changes[cable.length]) {
        const {sent, received} = board.networkCard.inspect();
        if (sent) connectedAtSend ??= connected;
        if (!link.setConnected(!connected)) throw new Error('Unable to change the Ethernet cable');
        connected = !connected;
        cable.push({phase: before, connected, sent, received});
      }
      if (sent < input.length && serial.length === sent && board.serialIn(input[sent], {waitForRoom: true})) sent++;
      if (before >= keyPhase) {
        while (scans.length && board.keyboardIn(scans[0], {waitForRoom: true})) scans.shift();
      }
      const next = Math.min(changes[cable.length] ?? limit, scans.length && before < keyPhase ? keyPhase : limit);
      const budget = Math.min(next - before, uart ? 16 : scans.length ? 32768 : 200000);
      if (trace.length < traceLimit) {
        const event = board.runUntilEvent(Math.min(4096, budget));
        state = event.state;
        if (event.reason !== 'budget') trace.push({phase: state.phases, reason: event.reason, transfer: event.transfer});
      } else if (mode === 'clocked') {
        state = board.runUntilEvent(Math.min(4096, budget), {stopOnBus: false}).state;
      } else state = board.runPhases(budget);
      for (const byte of board.drainSerial()) serial.push(byte);
      if (printer) for (const byte of board.drainPrinter()) printed.push(byte);
      if (serial.length > 65536 || printed.length > 65536) throw new Error('Peripheral output exceeded 64 KiB');
      if (state.fault) throw new Error(state.fault.message);
      if (uart && input.length && serial.length >= input.length) { status = 'echo'; break; }
      if (state.cpu.status === 'halted' && (!(state.cpu.eflags & 0x200) || state.phases === before)) {
        status = 'halted';
        break;
      }
      if (colorBars && !opts.phases && !scans.length && keys.at(-1) !== 'Escape' && state.postByte === keys.length + 1) {
        status = 'frame';
        break;
      }
      if (state.phases <= before) throw new Error('The wired clock did not advance');
    }
  } finally {
    link?.close();
  }
  if (cable.length < changes.length) errors.push('Ethernet cable change still pending');
  if (!opts.phases && status === 'limit') errors.push('Phase limit reached');
  if (scans.length) errors.push('Keyboard input still pending');
  if (input.length && !input.equals(Buffer.from(serial))) errors.push('COM1 echo mismatch');
  // A deliberately short capture can stop before the first interrupt.
  const checkDemo = irq7 && status === 'halted';
  const networkPost = opts['network-demo'] && status === 'halted' ? ((connectedAtSend ?? connected) ? 0x6e : 0xe2) : undefined;
  const post = opts['expect-post'] ?? networkPost ?? (checkDemo ? 0x77 : undefined);
  const line = opts['expect-print'] ?? (checkDemo && Number(post) === 0x77 ? 'IRQ7\r\n' : undefined);
  if (line !== undefined && !Buffer.from(line).equals(Buffer.from(printed))) errors.push('LPT1 output mismatch');
  if (post !== undefined && Number(post) !== state.postByte) errors.push('POST byte mismatch');
  const {cs, eip, retired, interruptCount, lastVector} = state.cpu;
  return {...info, solver, mode, status, phases: state.phases, postByte: state.postByte, cs, eip, retired, interruptCount, lastVector,
    serial, printed, trace, ...(ethernet && {ethernet}), ...(changes.length && {cable}),
    frame: video ? frameInfo(board.renderDisplay(), opts.frame) : null, errors};
}
