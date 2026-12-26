import {createI80386DXLessonRunner} from './i80386dx-wired-lesson.js';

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
  createCircuitBoard, diskette, hardDisk, onPicture, onTone
} = {}) {
  let runner;
  let pending;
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
  const report = (status, error) => {
    if (status !== 'running') reportTone(Infinity);
    const snapshot = runner?.snapshot();
    receipt = {status, phases: snapshot?.phases ?? 0, postByte: snapshot?.postByte ?? null, error};
    publish(receipt);
  };
  function slice() {
    pending = undefined;
    if (receipt.status !== 'running') return;
    try {
      const time = now();
      const budget = Math.max(1, Math.min(MAX_SLICE_PHASES, Math.round((time - last) * PHASES_PER_MS)));
      last = time;
      while (keys.length && runner.keyboardIn(keys[0], {waitForRoom: true})) keys.shift();
      // The mouse only knows its present buttons, so each click gets slices of its own.
      if (motions.length) runner.mouseIn(motions.shift());
      const before = runner.snapshot().phases;
      const snapshot = runner.runPhases(budget);
      // The copy of the text on COM1 has no reader here.
      runner.drainSerial();
      reportTone(snapshot.phases);
      const picture = onPicture && runner.renderDisplay();
      // The engine returns the same object until the picture changes.
      if (picture && picture !== shown) onPicture(picture);
      shown = picture;
      // A restart also halts the CPU, but its phases go on.
      if (snapshot.cpu.status === 'halted' && snapshot.phases === before) {
        report('halted');
        return;
      }
      if (snapshot.postByte !== receipt.postByte) report('running');
      pending = schedule(slice);
    } catch (error) {
      report('faulted', error.message);
    }
  }
  try {
    runner = createI80386DXLessonRunner(document, createBoard, {netBackend: 'compiled', createCircuitBoard, diskette, hardDisk, onSpeaker});
    runner.stepPhase({reset: true});
    last = now();
    pending = schedule(slice);
    report('running');
  } catch (error) {
    report('faulted', error.message);
  }
  const stop = ({silent = false} = {}) => {
    if (receipt.status !== 'running') return;
    if (pending !== undefined) cancel(pending);
    if (silent) {
      reportTone(Infinity);
      receipt = {...receipt, status: 'stopped'};
    } else report('stopped');
  };
  stop.isRunning = () => receipt.status === 'running';
  /** Scan codes of one key; false if the PC is off or does not keep up. It always gets a release. */
  stop.sendKey = (codes, repeated = false) => {
    if (receipt.status !== 'running') return false;
    const released = codes.at(-1) >= 0x80;
    if (!released && keys.length >= (repeated ? 1 : MAX_QUEUED_KEYS)) return false;
    keys.push(codes);
    return true;
  };
  /** Motion in counts to the right and up, and the buttons held, as in `MouseEvent.buttons`. */
  stop.moveMouse = ({dx = 0, dy = 0, buttons = 0}) => {
    if (receipt.status !== 'running') return false;
    const latest = motions.at(-1);
    if (latest?.buttons === buttons) Object.assign(latest, {dx: latest.dx + dx, dy: latest.dy + dy});
    else motions.push({dx, dy, buttons});
    return true;
  };
  /** Change the diskette of a running PC; false if the drive is busy. */
  stop.changeDiskette = image => receipt.status === 'running' && runner.replaceFloppy(image, {writable: true});
  /** The diskette with all that was written to it; null without one. */
  stop.exportDiskette = () => runner?.exportFloppyImage() ?? null;
  /** The hard disk with all that was written to it; null without one. */
  stop.exportHardDisk = () => runner?.exportHardDiskImage() ?? null;
  return stop;
}
