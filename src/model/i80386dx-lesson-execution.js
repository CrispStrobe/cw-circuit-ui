import {advanceWired386DX, createWired386DXClock, phaseDetail} from './i80386dx-clock.js';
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
const SERIAL_BATCH_BYTES = 16;
const SERIAL_BATCH_MS = 6;

/** A text which only changes with the circuit itself, not with the places, names and colors in the drawing. */
export function wired386DXCircuitKey(circuit) {
  const {parts, wires, vcc} = circuit;
  const jumpers = typeof circuit.holeWires === 'function' ? circuit.holeWires() : circuit.holeWires ?? [];
  return JSON.stringify([
    vcc, circuit.nets, jumpers.map(({boardId, a, b}) => [boardId, a, b]),
    parts.map(({x, y, rotation, declName, ...part}) => part), wires.map(({from, to, fromTerminal, toTerminal}) => [from, to, fromTerminal, toTerminal])
  ]);
}

export function startI80386DXLessonExecution(document, createBoard, publish, options = {}) {
  return isWired386DXPCProfile(wired386DXProfile(document?.parts ?? [])) ?
    startI80386DXPC(document, createBoard, publish, options) : startLesson(document, createBoard, publish, options);
}

function startLesson(document, createBoard, publish, {
  schedule = callback => setTimeout(callback, 0), cancel = clearTimeout, createEchoROM, createInterruptROM, createCGAROM,
  createCircuitBoard, onSerial, onPicture, workNow, clocked = false, startPaused = false, netBackend = 'compiled'
}) {
  let runner;
  // The runner advances only here. Reuse its last phase count instead of
  // cloning device state just to read the clock before every slice.
  let phases = 0;
  const profile = wired386DXProfile(document?.parts ?? []);
  const com1 = profile === WIRED_386DX_COM1;
  const irq = profile === WIRED_386DX_IRQ;
  const waitingForInterrupt = cpu => irq && cpu.status === 'halted' && Boolean(cpu.eflags & 0x200);
  const cga = profile === WIRED_386DX_CGA;
  const slicePhases = cga ? PICTURE_SLICE_PHASES : SLICE_PHASES;
  const maxPhases = cga ? PICTURE_MAX_PHASES : MAX_PHASES;
  let shown;
  const showPicture = () => {
    const picture = cga && onPicture ? runner.renderDisplay() : null;
    if (picture && picture !== shown) onPicture(picture);
    shown = picture;
  };
  const input = [];
  let receiveDeadline = null;
  const report = (status, error, event, silent) => {
    if (silent) return;
    const snapshot = event?.state ?? runner?.snapshot();
    phases = snapshot?.phases ?? 0;
    const receipt = {status, phases, postByte: snapshot?.postByte ?? null, error};
    if (snapshot && (status === 'paused' || event?.trace)) receipt.phase = phaseDetail(snapshot, event);
    if (irq && snapshot) {
      receipt.irq = {waiting: waitingForInterrupt(snapshot.cpu), count: snapshot.cpu.interruptCount,
        vector: snapshot.cpu.lastVector, pending: snapshot.pic?.irr, inService: snapshot.pic?.isr};
    }
    publish(receipt);
  };
  const clock = createWired386DXClock({
    schedule, cancel, report, advance,
    ready: () => !com1 || receiveDeadline !== null || input.length > 0
  });
  const {stop} = clock;
  function advance(manualBudget) {
    // Preserve the UART sampling interval while letting the board skip
    // quiet samples. A line paste yields to the editor between short bursts.
    if (!com1 || manualBudget || clocked || netBackend !== 'compiled' || !runner.runWhileSerialQuiet) {
      return advanceSlice(manualBudget);
    }
    // A listener can queue another byte from onSerial. Its own callback
    // owns that input, so cap this burst at the bytes already waiting.
    const queued = input.length + Number(receiveDeadline !== null);
    const limit = Math.min(queued, SERIAL_BATCH_BYTES);
    const started = workNow?.();
    let result;
    for (let count = 0; count < limit; count++) {
      result = advanceSlice(0, true);
      if (result.status || !stop.isRunning() || receiveDeadline !== null ||
          (workNow && workNow() - started >= SERIAL_BATCH_MS)) break;
    }
    return result;
  }
  function advanceSlice(manualBudget, serialBatch = false) {
    const now = phases;
    if (com1 && receiveDeadline === null && input.length) {
      runner.serialIn(input.shift());
      receiveDeadline = now + maxPhases;
    }
    // A learner can step the idle UART before sending the first byte.
    const deadline = com1 ? receiveDeadline : maxPhases;
    const budget = Math.min(manualBudget || slicePhases, deadline === null ? Infinity : deadline - now);
    const event = serialBatch ?
      {state: runner.runWhileSerialQuiet(deadline - now, slicePhases)} :
      advanceWired386DX(runner, manualBudget, budget, workNow, clocked);
    const snapshot = event.state;
    phases = snapshot.phases;
    showPicture();
    if (com1 && runner.serialPending !== false) {
      const output = runner.drainSerial();
      if (output.length) {
        receiveDeadline = null;
        for (const byte of output) onSerial?.(byte);
      }
    }
    if (snapshot.cpu.status === 'shutdown') return {event, status: 'faulted', error: '386DX CPU shutdown.'};
    if (snapshot.cpu.status === 'halted' && !waitingForInterrupt(snapshot.cpu)) {
      return {event, status: 'halted'};
    }
    if (snapshot.phases === deadline && (!com1 || receiveDeadline !== null)) {
      return {event, status: 'faulted', error: com1 ? `COM1 did not transmit within ${maxPhases} bus phases.` :
        waitingForInterrupt(snapshot.cpu) ? '386DX halted and did not receive a timer interrupt.' :
          `386DX did not halt within ${maxPhases} bus phases.`};
    }
    return {event, changed: irq};
  }
  try {
    runner = createI80386DXLessonRunner(document, createBoard, {
      netBackend, createEchoROM, createInterruptROM, createCGAROM, createCircuitBoard
    });
    runner.stepPhase({reset: true});
    clock.start(startPaused);
  } catch (error) {
    clock.fail(error);
  }
  stop.sendSerialBytes = bytes => {
    if (!com1 || !stop.isActive() || !(bytes instanceof Uint8Array) ||
        bytes.length === 0 || bytes.length > MAX_QUEUED_BYTES - input.length) return false;
    input.push(...bytes);
    clock.request();
    return true;
  };
  stop.sendSerial = byte => Number.isInteger(byte) && byte >= 0 && byte <= 255 &&
    stop.sendSerialBytes(Uint8Array.of(byte));
  return stop;
}
