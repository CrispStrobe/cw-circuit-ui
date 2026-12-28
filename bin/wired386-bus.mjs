import {readFileSync, statSync, writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {isDeepStrictEqual, parseArgs} from 'node:util';
import {assembleRaw} from 'cw-board/i8086-asm.js';
import {createI80386DXBootROM, createI80386DXCircuitBoard, createI80386DXMemoryBoard} from 'cw-board/experimental/i80386dx-memory-board.js';
import {I80386DXBus} from 'cw-board/experimental/i80386dx-bus.js';
import {i80386DXPackagePin} from 'cw-board/experimental/i80386dx-pga.js';
import {bitDrives, bitPins, DigitalCircuit} from 'cw-board/experimental/digital-circuit.js';
import {CompiledDigitalCircuit} from 'cw-board/experimental/compiled-digital-circuit.js';
import {createI80386DXLesson, WIRED_386DX_FIXTURE} from '../src/model/i80386dx-wired-lesson.js';

const experiments = ['lanes', 'lock-dma', 'pipeline', 'bs16'];
const dataPins = bitPins('d', 32);
const enablePins = ['be0_n', 'be1_n', 'be2_n', 'be3_n'];
const unalignedAddress = 0x503;
const dmaAddress = 0x510;
const dmaByte = 0xa5;
const signalNames = {ready_n: 'READY#', bs16_n: 'BS16#', na_n: 'NA#', lock_n: 'LOCK#', ads_n: 'ADS#',
  hold: 'HOLD', hlda: 'HLDA', dreq2: 'DREQ2', dack2_n: 'DACK2#', web: 'WE#'};
const packageSignals = Object.fromEntries(Object.entries(signalNames).filter(([pin]) => !['dreq2', 'dack2_n', 'web'].includes(pin))
  .map(([pin, label]) => [i80386DXPackagePin(pin).toLowerCase(), label]));

function describeFault(error, phase) {
  const [, part, pin] = /^(?:FLOATING|UNKNOWN|CONTENTION): ([\w-]+)\.([\w]+)/.exec(error.message) ?? [];
  const signal = signalNames[pin] ?? (part === 'cpu' ? packageSignals[pin] : undefined);
  return {phase, code: error.code, message: error.message, ...(signal ? {signal} : {})};
}

function requireExperiment(experiment) {
  if (!experiments.includes(experiment)) throw new Error('Choose lanes, lock-dma, pipeline or bs16');
}

function bs16Drawing() {
  const cpu = new I80386DXBus({enabled: true}).part('cpu');
  const outputs = ['ready_n', 'bs16_n', ...dataPins];
  const target = {id: 'target', pins: ['ads_n', ...enablePins, ...outputs], outputs};
  const inputs = {id: 'inputs', pins: ['reset', 'high'], outputs: ['reset', 'high']};
  const wires = [{id: 'reset', from: 'inputs', fromTerminal: 'reset', to: 'cpu', toTerminal: 'reset'}];
  for (const pin of target.pins) {
    wires.push({id: pin, from: 'target', fromTerminal: pin, to: 'cpu', toTerminal: pin});
  }
  return {parts: [cpu, target, inputs], wires};
}

export function createWired386BusDrawing(experiment) {
  requireExperiment(experiment);
  if (experiment === 'bs16') return bs16Drawing();
  const board = createI80386DXMemoryBoard({enabled: true, cpuPackage: 'pga132', netBackend: 'compiled',
    atDMA: experiment === 'lock-dma', pipelining: experiment === 'pipeline'});
  const topology = board.describeTopology();
  const core = ({id}) => ['cpu', 'decode', 'control', 'post', 'inputs'].includes(id) || /^(ram|rom)[0-3]$/.test(id);
  const extra = topology.parts.filter(part => !core(part));
  // Keep the existing memory lesson's placements and wire serialization.
  const drawing = createI80386DXLesson(() => ({describeTopology: () => ({...topology, parts: topology.parts.filter(core)})}));
  drawing.parts.push(...extra.map(({id, terminals}, index) => ({id, kind: WIRED_386DX_FIXTURE, terminals,
    params: {pins: terminals}, declName: id, rotation: 0, x: 220 + (index % 6) * 250, y: 1200 + Math.floor(index / 6) * 780})));
  return drawing;
}

function runBS16(drawing, solver) {
  const BusCircuit = solver === 'reference' ? DigitalCircuit : CompiledDigitalCircuit;
  const circuit = new BusCircuit({...drawing, enabled: true});
  const bus = new I80386DXBus({enabled: true});
  const read = pin => circuit.require('cpu', pin);
  const strobes = [];
  let phases = 0, transfer = null, fault = null;
  let previousMask = null, dataWord = 0;
  const step = reset => {
    phases++;
    circuit.drive('inputs', {reset: Number(reset), high: 1});
    circuit.drive('target', {bs16_n: 0});
    circuit.settle();
    circuit.drive('cpu', bus.beginPhase(read));
    circuit.settle();
    if (!reset && circuit.require('target', 'ads_n') === 0) {
      const be_n = enablePins.map(pin => circuit.require('target', pin));
      const mask = be_n.join('');
      if (mask !== previousMask) {
        // A 16-bit responder uses the low data pins on both beats.
        dataWord = be_n[0] === 0 ? 0x3412 : 0x7856;
        strobes.push({phase: phases, be_n, bs16_n: circuit.read('cpu', 'bs16_n'), dataWord});
        previousMask = mask;
      }
    } else previousMask = null;
    circuit.drive('target', {ready_n: Number(reset), ...bitDrives(dataPins, dataWord)});
    circuit.settle();
    return bus.endPhase(read);
  };
  try {
    step(true);
    step(false);
    step(false);
    bus.submit({kind: 'memory-read', address: 0x500, width: 4});
    while (!transfer && phases < 32) transfer = step(false);
  } catch (error) {
    fault = describeFault(error, phases);
  }
  const errors = [];
  if (fault) errors.push(fault.message);
  if (!isDeepStrictEqual(strobes.map(({be_n, bs16_n}) => [be_n, bs16_n]), [[[0, 0, 0, 0], 0], [[1, 1, 0, 0], 0]])) {
    errors.push('Expected both BS16# beats with BE[0:3] levels 0000 then 1100');
  }
  if (transfer?.value !== 0x78563412) errors.push('Expected the two low-word samples to form 78563412h');
  return {solver, phases, strobes, transfer, fault, errors};
}

function readROM(experiment, asm) {
  const path = asm ?? new URL(experiment === 'lock-dma' ? '../docs/lessons/bus-lock-dma.asm' : '../docs/lessons/bus-lanes.asm', import.meta.url);
  const program = assembleRaw(readFile(path, 64 * 1024), 0x100);
  if (program.length < 1 || program.length > 0xfef0) throw new Error('Bus lesson assembly must occupy 1 to 65264 bytes');
  const rom = createI80386DXBootROM();
  rom.fill(0xff, 0x100, 0xfff0);
  rom.set(program, 0x100);
  return rom;
}

function readFile(path, limit) {
  const stat = statSync(path);
  if (!stat.isFile() || stat.size > limit) throw new Error(`Expected a regular file of at most ${limit} bytes`);
  return readFileSync(path, 'utf8');
}

function verifyLaneTrace(experiment, transfers, ram, eax, postByte) {
  const errors = [];
  const expected = [
    ...[0x500, 0x501, 0x502, 0x503].map(address => ['memory-write', address, 1]),
    ['memory-write', 0x503, 1], ['memory-write', 0x504, 3], ['memory-read', 0x503, 1], ['memory-read', 0x504, 3]
  ];
  const operands = transfers.filter(({kind}) => kind.startsWith('memory-'));
  if (!isDeepStrictEqual(operands.map(({kind, address, width}) => [kind, address, width]), expected)) {
    errors.push('Expected four single-lane writes followed by the split 1+3 byte write and read');
  }
  if (!isDeepStrictEqual(ram, [0xa0, 0xb1, 0xc2, 0x12, 0x34, 0x56, 0x78, 0]) || eax !== 0x78563412 || postByte !== 0x12) {
    errors.push('Expected SRAM bytes A0 B1 C2 12 34 56 78 00, EAX 78563412h and POST 12h');
  }
  if (experiment === 'pipeline' && !operands.some(({pipelined}) => pipelined === true)) {
    errors.push('Expected an operand transfer issued by NA# address pipelining');
  }
  return errors;
}

function verifyLockTrace(transfers, grants, requestPhase, ram, dma, eax, postByte) {
  const errors = [];
  const after = transfers.filter(({phase}) => phase >= requestPhase);
  const dmaWrites = transfers.filter(({master, kind, address, width}) =>
    master === 'dma' && kind === 'memory-write' && address === dmaAddress && width === 1);
  const expected = [
    ['cpu', 'memory-read', 0x503, 0], ['cpu', 'memory-read', 0x504, 0],
    ['cpu', 'memory-write', 0x503, 0], ['cpu', 'memory-write', 0x504, 0],
    ['dma', 'memory-write', dmaAddress, 1]
  ];
  if (requestPhase === null || !isDeepStrictEqual(after.slice(0, 5).map(({kind, address, master, hlda}) =>
    [master ?? 'cpu', kind, address, hlda]), expected) ||
      !grants.some(({phase, hlda}) => hlda === 1 && phase > after[3]?.phase && phase <= after[4]?.phase) ||
      !grants.some(({phase, hlda}) => hlda === 0 && phase > after[4]?.phase) ||
      grants.some(({phase, hlda}) => hlda === 1 && phase <= after[3]?.phase)) {
    errors.push('Expected both XCHG reads and writes before HLDA, then the channel 2 write and bus release');
  }
  if (dmaWrites.length !== 1 || dmaWrites[0].channel !== 2 || dma.transferred !== 1 || dma.byte !== dmaByte ||
      ram[3] !== 0x78 || ram[4] !== 0x56 || (eax & 0xffff) !== 0x1234 || postByte !== 0x34) {
    errors.push('Expected the swapped word, old value at POST and one byte acknowledged by ISA DMA channel 2');
  }
  return errors;
}

function runBoard(experiment, drawing, solver, asm) {
  const {board, options} = createI80386DXCircuitBoard(drawing, {rom: readROM(experiment, asm), netBackend: solver});
  if (experiment === 'lock-dma' && !(options.atDMA && options.isa8237 && options.dma)) {
    throw new Error('The LOCK# lesson needs the AT 8237 cascade, primary 8237 and DMA bus');
  }
  if (experiment === 'pipeline' && !options.pipelining) throw new Error('The NA# lesson needs the address latch');
  const transfers = [], grants = [];
  let state = board.snapshot(), requestPhase = null, fault = null;
  try {
    board.stepPhase({reset: true});
    state = board.snapshot();
    while (state.phases < 4096 && state.cpu.status !== 'halted') {
      const transfer = board.stepPhase();
      const next = board.snapshot();
      if (next.hlda !== state.hlda) grants.push({phase: next.phases, hlda: next.hlda});
      state = next;
      if (!transfer) continue;
      const {phases: phase, hlda} = state;
      if (transfer.kind !== 'code-read') {
        const lanes = Array.from({length: transfer.width}, (_, offset) => (transfer.address & 3) + offset);
        transfers.push({phase, ...transfer, ...(hlda === undefined ? {} : {hlda}), lanes});
      }
      if (experiment === 'lock-dma' && requestPhase === null && transfer.kind === 'memory-read' && transfer.address === unalignedAddress) {
        if (!board.stageDMA8237(Uint8Array.of(dmaByte))) throw new Error('Could not stage ISA DMA channel 2');
        requestPhase = phase;
      }
    }
  } catch (error) {
    const snapshot = board.snapshot();
    fault = describeFault(error, snapshot.phases + 1);
    state = snapshot;
  }
  const {phases, postByte, cpu: {eax, status}} = state;
  const memory = [0, 1, 2, 3].map(lane => board.inspectMemory(`ram${lane}`).bytes);
  const byte = address => memory[address & 3][address >>> 2];
  const ram = Array.from({length: 8}, (_, offset) => byte(0x500 + offset));
  const dma = experiment === 'lock-dma' ? {address: dmaAddress, byte: byte(dmaAddress),
    transferred: state.isa8237.transferred, requestPhase, grants} : undefined;
  const errors = experiment === 'lock-dma' ? verifyLockTrace(transfers, grants, requestPhase, ram, dma, eax, postByte) :
    verifyLaneTrace(experiment, transfers, ram, eax, postByte);
  if (fault) errors.unshift(fault.message);
  if (status !== 'halted') errors.push('The program did not reach HLT');
  return {solver, status, phases, transfers, ram, eax, postByte, dma, fault, errors};
}

export function runWired386Bus(experiment, {drawing, solver = 'compiled', asm} = {}) {
  requireExperiment(experiment);
  if (!['compiled', 'reference'].includes(solver)) throw new Error('Choose the compiled or reference solver');
  if (experiment === 'bs16' && asm) throw new Error('The BS16# bench uses a bus request instead of a ROM');
  const document = drawing ?? createWired386BusDrawing(experiment);
  const result = experiment === 'bs16' ? runBS16(document, solver) : runBoard(experiment, document, solver, asm);
  return {experiment, ...result};
}

const usage = `Usage: node bin/wired386-bus.mjs <${experiments.join('|')}> [--solver compiled|reference] [--drawing FILE] [--asm FILE]
       node bin/wired386-bus.mjs <${experiments.join('|')}> --save FILE`;

function main(args) {
  const {positionals, values} = parseArgs({args, allowPositionals: true, options: {
    save: {type: 'string'}, drawing: {type: 'string'}, asm: {type: 'string'}, solver: {type: 'string'}, help: {type: 'boolean'}
  }});
  if (values.help) return console.log(usage);
  if (positionals.length !== 1) throw new Error(usage);
  const [experiment] = positionals;
  requireExperiment(experiment);
  if (values.save !== undefined) {
    if (Object.keys(values).length !== 1) throw new Error('--save takes only an experiment name and a destination');
    writeFileSync(values.save, JSON.stringify(createWired386BusDrawing(experiment), null, 2) + '\n', {flag: 'wx'});
    return console.log(JSON.stringify({experiment, status: 'saved'}));
  }
  const drawing = values.drawing === undefined ? undefined : JSON.parse(readFile(values.drawing, 16 * 1024 * 1024));
  const result = runWired386Bus(experiment, {...values, drawing});
  console.log(JSON.stringify(result, null, 2));
  if (result.errors.length) process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
