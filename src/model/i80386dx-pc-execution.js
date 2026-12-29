import {createPCInputQueue} from './pc-input-queue.js';
import {advanceWired386DX, createWired386DXClock, createWired386DXScanout, phaseDetail} from './i80386dx-clock.js';
import {createCGAColorDiskette, createI80386DXLessonRunner, hasWired386DXNetwork, wired386DXProfile, WIRED_386DX_PC} from './i80386dx-wired-lesson.js';
import {connectWired386DXNetwork, createNetworkDiskette} from './i80386dx-network.js';

// Eight bus phases for each tick of the 1.193182 MHz timer.
const PHASES_PER_MS = 1193.182 * 8;
const FRAME_MS = 16;
// A slow host or a hidden tab makes the clock of the PC late, not the editor.
const MAX_SLICE_PHASES = 500_000;
// The speaker is quiet when its cone has not moved out for this long.
const SILENCE_PHASES = 50 * PHASES_PER_MS;

/** Run the drawn PC in real time until it halts for good, faults or is stopped. */
export function startI80386DXPC(document, createBoard, publish, {
  schedule, cancel = clearTimeout, now = () => performance.now(),
  createCircuitBoard, diskette, hardDisk, onPicture, wantsPicture, onTone, printer, onPrint, onNetwork, networkConnected = true, workNow, clocked = false, startPaused = false
} = {}) {
  let runner, floppySize;
  let link;
  let printed = 0;
  // The runner advances only here. Reuse its last phase count instead of
  // cloning device state just to read the clock before every slice.
  let phases = 0;
  let last;
  let receipt = {status: 'running', phases: 0, postByte: null};
  const input = createPCInputQueue();
  const speaker = {rise: -Infinity, period: Infinity, hz: 0};
  const onSpeaker = (level, phase) => {
    if (!level) return;
    speaker.period = phase - speaker.rise;
    speaker.rise = phase;
  };
  const reportTone = phases => {
    const sounding = phases - speaker.rise < SILENCE_PHASES && speaker.period < SILENCE_PHASES;
    const hz = sounding ? Math.round(PHASES_PER_MS * 1000 / speaker.period) : 0;
    if (hz === speaker.hz) return;
    speaker.hz = hz;
    onTone?.({hz, on: hz > 0});
  };
  const report = (status, error, event, silent) => {
    if (status !== 'running') reportTone(Infinity);
    const active = status === 'running' || status === 'paused';
    if (!active) link?.close();
    if (silent) return;
    const snapshot = event?.state ?? runner?.snapshot();
    if (active && !event) link?.update(true, snapshot?.network);
    phases = snapshot?.phases ?? 0;
    receipt = {status, phases, postByte: snapshot?.postByte ?? null, error};
    if (snapshot && (status === 'paused' || event?.trace)) receipt.phase = phaseDetail(snapshot, event);
    publish(receipt);
  };
  const clock = createWired386DXClock({
    // Account for time spent running and drawing this frame. Even when
    // behind, yield to the host before resuming the guest.
    schedule: schedule ?? (callback => setTimeout(callback, Math.max(0, FRAME_MS - (now() - last)))),
    cancel, report, advance,
    // Paused time never becomes a burst of guest clocks.
    onResume: () => { last = now(); }
  });
  const {stop} = clock;
  const showPicture = createWired386DXScanout(clock, () => runner.renderDisplay(), onPicture, wantsPicture);
  function advance(manualBudget) {
    let budget = MAX_SLICE_PHASES;
    if (!manualBudget) {
      const time = now();
      budget = Math.max(1, Math.min(MAX_SLICE_PHASES, Math.round((time - last) * PHASES_PER_MS)));
      last = time;
    }
    input.deliver(runner);
    const before = phases;
    const event = advanceWired386DX(runner, manualBudget, budget, workNow, clocked);
    const snapshot = event.state;
    phases = snapshot.phases;
    // The copy of the text on COM1 has no reader here.
    if (runner.serialPending !== false) runner.drainSerial();
    if (snapshot.printer && snapshot.printer.printed !== printed) {
      printed = snapshot.printer.printed;
      const bytes = runner.drainPrinter();
      if (bytes.length) onPrint?.(bytes);
    }
    link?.update(true, snapshot.network);
    if (!manualBudget) reportTone(snapshot.phases);
    showPicture();
    if (snapshot.cpu.status === 'shutdown') return {event, status: 'faulted', error: '386DX CPU shutdown.'};
    // A restart also halts the CPU, but its phases go on.
    if (event.reason === 'halted' || (snapshot.cpu.status === 'halted' && snapshot.phases === before)) {
      return {event, status: 'halted'};
    }
    return {event, changed: snapshot.postByte !== receipt.postByte};
  }
  try {
    // A boot fallback belongs to this run. Never insert it into the editor's
    // persistent drive box or let it follow the user to another drawing.
    if (!diskette && !hardDisk) {
      const parts = document?.parts ?? [];
      if (hasWired386DXNetwork(parts)) diskette = createNetworkDiskette();
      else if (wired386DXProfile(parts) === WIRED_386DX_PC) diskette = createCGAColorDiskette();
    }
    runner = createI80386DXLessonRunner(document, createBoard, {netBackend: 'compiled', createCircuitBoard, diskette, hardDisk,
      onSpeaker, onFloppySize: size => { floppySize = size; }});
    runner.stepPhase({reset: true});
    if (printer && !runner.setPrinter?.(printer)) throw new Error('The wired PC has no LPT1 printer.');
    if (runner.networkCard) link = connectWired386DXNetwork(runner.networkCard, onNetwork, networkConnected);
    last = now();
    clock.start(startPaused);
  } catch (error) {
    clock.fail(error);
  }
  // A construction fault has no guest writes to recover. A null export
  // from a PC that did start, however, must never overwrite editor media.
  stop.hasDiskRunner = Boolean(runner);
  stop.setPrinter = settings => stop.isActive() && (runner.setPrinter?.(settings) ?? false);
  stop.setNetworkConnected = value => stop.isActive() && (link?.setConnected(value) ?? false);
  stop.sendNetworkTestFrame = () => stop.isActive() && (link?.sendTestFrame() ?? false);
  stop.tapKey = code => stop.isActive() && input.tapKey(code);
  stop.sendKey = (codes, repeated) => stop.isActive() && input.sendKey(codes, repeated);
  stop.moveMouse = motion => stop.isActive() && input.moveMouse(motion);
  stop.floppySize = floppySize;
  /** Change the diskette of a running PC; false if the drive is busy. */
  stop.changeDiskette = image => stop.isActive() && runner.replaceFloppy(image, {writable: true});
  /** The diskette with all that was written to it; null without one. */
  stop.exportDiskette = () => runner?.exportFloppyImage() ?? null;
  // Older circuit builders have no cheap write counter.
  stop.hardDiskRevision = () => runner?.hardDiskRevision?.();
  /** The hard disk with all that was written to it; null without one. */
  stop.exportHardDisk = () => runner?.exportHardDiskImage() ?? null;
  return stop;
}
