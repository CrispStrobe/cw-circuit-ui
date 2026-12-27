import {
  createI80386DXLessonRunner, WIRED_386DX_CGA, WIRED_386DX_COM1, WIRED_386DX_IRQ, isWired386DXPCProfile, wired386DXProfile
} from './i80386dx-wired-lesson.js';
import {startI80386DXPC} from './i80386dx-pc-execution.js';

const SLICE_PHASES = 16;
const MAX_PHASES = 512;
// The picture takes about 6.8 million phases. A slice draws a few lines of it.
const PICTURE_SLICE_PHASES = 200_000;
const PICTURE_MAX_PHASES = 20_000_000;
const MAX_QUEUED_BYTES = 256;

/** A text which only changes with the circuit itself, not with the places, names and colors in the drawing. */
export function wired386DXCircuitKey({parts, wires}) {
  return JSON.stringify([
    parts.map(({x, y, rotation, declName, ...part}) => part), wires.map(({from, to}) => [from, to])
  ]);
}

export function startI80386DXLessonExecution(document, createBoard, publish, options = {}) {
  return isWired386DXPCProfile(wired386DXProfile(document?.parts ?? [])) ?
    startI80386DXPC(document, createBoard, publish, options) : startLesson(document, createBoard, publish, options);
}

function startLesson(document, createBoard, publish, {
  schedule = callback => setTimeout(callback, 0), cancel = clearTimeout, createEchoROM, createInterruptROM, createCGAROM,
  createCircuitBoard, onSerial, onPicture
}) {
  let runner;
  let pending;
  let receipt = {status: 'running', phases: 0, postByte: null};
  const profile = wired386DXProfile(document?.parts ?? []);
  const com1 = profile === WIRED_386DX_COM1;
  const irq = profile === WIRED_386DX_IRQ;
  const waitingForInterrupt = cpu => irq && cpu.status === 'halted' && Boolean(cpu.eflags & 0x200);
  const cga = profile === WIRED_386DX_CGA;
  const slicePhases = cga ? PICTURE_SLICE_PHASES : SLICE_PHASES;
  const maxPhases = cga ? PICTURE_MAX_PHASES : MAX_PHASES;
  const showPicture = () => {
    const picture = cga && onPicture ? runner.renderDisplay() : null;
    if (picture) onPicture(picture);
  };
  const input = [];
  let receiveDeadline = null;
  const report = (status, error) => {
    const snapshot = runner?.snapshot();
    receipt = {status, phases: snapshot?.phases ?? 0, postByte: snapshot?.postByte ?? null, error};
    if (irq && snapshot) {
      receipt.irq = {waiting: waitingForInterrupt(snapshot.cpu), count: snapshot.cpu.interruptCount,
        vector: snapshot.cpu.lastVector, pending: snapshot.pic?.irr, inService: snapshot.pic?.isr};
    }
    publish(receipt);
  };
  const requestSlice = () => {
    if (pending === undefined && receipt.status === 'running') pending = schedule(slice);
  };
  function slice() {
    pending = undefined;
    if (receipt.status !== 'running') return;
    try {
      const now = runner.snapshot().phases;
      if (com1 && receiveDeadline === null) {
        runner.serialIn(input.shift());
        receiveDeadline = now + maxPhases;
      }
      const deadline = com1 ? receiveDeadline : maxPhases;
      const snapshot = runner.runPhases(Math.min(slicePhases, deadline - now));
      showPicture();
      if (snapshot.cpu.status === 'halted' && !waitingForInterrupt(snapshot.cpu)) {
        report('halted');
        return;
      }
      if (com1) {
        const output = runner.drainSerial();
        if (output.length) {
          receiveDeadline = null;
          for (const byte of output) onSerial?.(byte);
        }
      }
      if (snapshot.phases === deadline && (!com1 || receiveDeadline !== null)) {
        report('faulted', com1 ? `COM1 did not transmit within ${maxPhases} bus phases.` :
          waitingForInterrupt(snapshot.cpu) ? '386DX halted and did not receive a timer interrupt.' :
            `386DX did not halt within ${maxPhases} bus phases.`);
      } else if (!com1 || receiveDeadline !== null || input.length) {
        if (irq) report('running');
        requestSlice();
      }
    } catch (error) {
      report('faulted', error.message);
    }
  }
  try {
    runner = createI80386DXLessonRunner(document, createBoard, {
      netBackend: 'compiled', createEchoROM, createInterruptROM, createCGAROM, createCircuitBoard
    });
    runner.stepPhase({reset: true});
    if (!com1) requestSlice();
    report('running');
  } catch (error) {
    report('faulted', error.message);
  }
  const stop = ({silent = false} = {}) => {
    if (receipt.status !== 'running') return;
    if (pending !== undefined) cancel(pending);
    if (silent) receipt = {...receipt, status: 'stopped'};
    else report('stopped');
  };
  stop.sendSerialBytes = bytes => {
    if (!com1 || receipt.status !== 'running' || !(bytes instanceof Uint8Array) ||
        bytes.length === 0 || bytes.length > MAX_QUEUED_BYTES - input.length) return false;
    input.push(...bytes);
    requestSlice();
    return true;
  };
  stop.sendSerial = byte => Number.isInteger(byte) && byte >= 0 && byte <= 255 &&
    stop.sendSerialBytes(Uint8Array.of(byte));
  return stop;
}
