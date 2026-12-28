import {advanceWired386DX, createWired386DXClock, phaseDetail} from './i80386dx-clock.js';
import {createI80386DXLessonRunner, hasWired386DXNetwork} from './i80386dx-wired-lesson.js';
import {connectWired386DXNetwork, createNetworkDiskette} from './i80386dx-network.js';

// Eight bus phases for each tick of the 1.193182 MHz timer.
const PHASES_PER_MS = 1193.182 * 8;
const FRAME_MS = 16;
// A slow host or a hidden tab makes the clock of the PC late, not the editor.
const MAX_SLICE_PHASES = 500_000;
const MAX_QUEUED_KEYS = 64;
// The speaker is quiet when its cone has not moved out for this long.
const SILENCE_PHASES = 50 * PHASES_PER_MS;

/** Run the drawn PC in real time until it halts for good, faults or is stopped. */
export function startI80386DXPC(document, createBoard, publish, {
  schedule = callback => setTimeout(callback, FRAME_MS), cancel = clearTimeout, now = () => performance.now(),
  createCircuitBoard, diskette, hardDisk, onPicture, onTone, printer, onPrint, onNetwork, networkConnected = true, workNow, clocked = false, startPaused = false
} = {}) {
  let runner;
  let link;
  let printed = 0;
  // The runner advances only here. Reuse its last phase count instead of
  // cloning device state just to read the clock before every slice.
  let phases = 0;
  let last;
  let shown;
  let receipt = {status: 'running', phases: 0, postByte: null};
  const keys = [];
  const motions = [];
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
    if (status === 'running' || status === 'paused') link?.update(true);
    else link?.close();
    if (silent) return;
    const snapshot = event?.state ?? runner?.snapshot();
    phases = snapshot?.phases ?? 0;
    receipt = {status, phases, postByte: snapshot?.postByte ?? null, error};
    if (snapshot && (status === 'paused' || event?.trace)) receipt.phase = phaseDetail(snapshot, event);
    publish(receipt);
  };
  const clock = createWired386DXClock({
    schedule, cancel, report, advance,
    // Paused time never becomes a burst of guest clocks.
    onResume: () => { last = now(); }
  });
  const {stop} = clock;
  function advance(manualBudget) {
    let budget = MAX_SLICE_PHASES;
    if (!manualBudget) {
      const time = now();
      budget = Math.max(1, Math.min(MAX_SLICE_PHASES, Math.round((time - last) * PHASES_PER_MS)));
      last = time;
    }
    while (keys.length && runner.keyboardIn(keys[0], {waitForRoom: true})) keys.shift();
    // The mouse only knows its present buttons, so each click gets slices of its own.
    if (motions.length) runner.mouseIn(motions.shift());
    const before = phases;
    const event = advanceWired386DX(runner, manualBudget, budget, workNow, clocked);
    const snapshot = event.state;
    phases = snapshot.phases;
    // The copy of the text on COM1 has no reader here.
    runner.drainSerial();
    if (snapshot.printer && snapshot.printer.printed !== printed) {
      printed = snapshot.printer.printed;
      const bytes = runner.drainPrinter();
      if (bytes.length) onPrint?.(bytes);
    }
    link?.update(true);
    if (!manualBudget) reportTone(snapshot.phases);
    const picture = onPicture && runner.renderDisplay();
    if (picture && picture !== shown) onPicture(picture);
    shown = picture;
    // A restart also halts the CPU, but its phases go on.
    if (event.reason === 'halted' || (snapshot.cpu.status === 'halted' && snapshot.phases === before)) {
      return {event, status: 'halted'};
    }
    return {event, changed: snapshot.postByte !== receipt.postByte};
  }
  try {
    // A boot fallback belongs to this run. Never insert it into the editor's
    // persistent drive box or let it follow the user to another drawing.
    if (!diskette && !hardDisk && hasWired386DXNetwork(document?.parts ?? [])) diskette = createNetworkDiskette();
    runner = createI80386DXLessonRunner(document, createBoard, {netBackend: 'compiled', createCircuitBoard, diskette, hardDisk, onSpeaker});
    runner.stepPhase({reset: true});
    if (printer && !runner.setPrinter?.(printer)) throw new Error('The wired PC has no LPT1 printer.');
    if (runner.networkCard) link = connectWired386DXNetwork(runner.networkCard, onNetwork, networkConnected);
    last = now();
    clock.start(startPaused);
  } catch (error) {
    clock.fail(error);
  }
  stop.setPrinter = settings => stop.isActive() && (runner.setPrinter?.(settings) ?? false);
  stop.setNetworkConnected = value => stop.isActive() && (link?.setConnected(value) ?? false);
  stop.sendNetworkTestFrame = () => stop.isActive() && (link?.sendTestFrame() ?? false);
  /** Scan codes of one key; false if the PC is off or does not keep up. It always gets a release. */
  stop.sendKey = (codes, repeated = false) => {
    if (!stop.isActive()) return false;
    if (!codes?.length) return false;
    const released = codes.at(-1) >= 0x80;
    if (!released && keys.length >= (repeated ? 1 : MAX_QUEUED_KEYS)) return false;
    keys.push(codes);
    return true;
  };
  /** Motion in counts to the right and up, and the buttons held, as in `MouseEvent.buttons`. */
  stop.moveMouse = ({dx = 0, dy = 0, buttons = 0}) => {
    if (!stop.isActive()) return false;
    const latest = motions.at(-1);
    if (latest?.buttons === buttons) Object.assign(latest, {dx: latest.dx + dx, dy: latest.dy + dy});
    else if (motions.length < MAX_QUEUED_KEYS) motions.push({dx, dy, buttons});
    else if (!buttons) motions[motions.length - 1] = {dx, dy, buttons};
    else return false;
    return true;
  };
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
