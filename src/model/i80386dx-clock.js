// Manual execution uses the phase path, including waits and bus ownership
// changes. Limit a search on an idle bus so the editor always gets control.
const EVENT_LIMIT = 4096;
const TRACE_LENGTH = 16;

// The displayed PC can lose its optimized bus path after a single edit.
// Start each frame small, then grow the chunks only while they are cheap.
// A simulated clock in a CLI has no host paint deadline. Manual steps
// always keep their exact phase/event semantics.
function runFrame(runner, budget, workNow) {
  if (!workNow) return runner.runPhases(budget);
  const started = workNow();
  let time = started;
  let chunk = 1024;
  const countOnly = typeof runner.advancePhases === 'function';
  while (true) {
    const count = Math.min(chunk, budget);
    let state, halted;
    if (countOnly) {
      // The board stopped early at a halt boundary. Inspect it only when
      // yielding, so intermediate chunks never copy CPU and device state.
      halted = runner.advancePhases(count) < count;
    } else {
      state = runner.runPhases(count);
      halted = state.cpu.status === 'halted' && !(state.cpu.eflags & 0x200);
    }
    budget -= count;
    if (!budget || halted) return state ?? runner.snapshot();
    const end = workNow();
    if (end - started >= 12) return state ?? runner.snapshot();
    if (end - time < 2) chunk = Math.min(32768, chunk * 2);
    else if (end - time > 4) chunk = Math.max(256, chunk / 2);
    time = end;
  }
}

export function advanceWired386DX(runner, manualBudget, batchBudget, workNow, clocked = false) {
  // A full clock slice can end early at an IRQ or DMA boundary. Return
  // its actual phase count so the next callback resumes at that edge.
  if (clocked && !manualBudget) return runner.runUntilEvent(Math.min(1024, batchBudget), {stopOnBus: false});
  if (!manualBudget) return {state: runFrame(runner, batchBudget, workNow)};
  const budget = Math.min(manualBudget, batchBudget);
  if (runner.runUntilEvent) return runner.runUntilEvent(budget);
  // A board from before the event interface can still expose a single phase.
  const transfer = runner.stepPhase({});
  return {state: runner.snapshot(), transfer, reason: transfer ? 'bus' : 'budget'};
}

// Keep display work out of the bus loop while the Controller is detached.
// The run owns the pending read, so releasing a drive cannot retain a board.
export function createWired386DXScanout(clock, read, onPicture, wantsPicture) {
  let pending = false;
  let shown = null;
  const refresh = () => {
    if (!pending) return;
    pending = false;
    const picture = read() ?? null;
    if (picture === shown) return;
    shown = picture;
    onPicture(picture);
  };
  // Remount runs outside the scheduler's exception boundary.
  clock.stop.refreshPicture = () => {
    try {
      refresh();
    } catch (error) {
      clock.fail(error);
    }
  };
  return () => {
    if (!onPicture) return;
    pending = true;
    if (!wantsPicture || wantsPicture()) refresh();
  };
}

// Both the PC and the short lessons own exactly one scheduled callback.
// Cancel can leave a callback queued, even through pause followed by resume.
export function createWired386DXClock({schedule, cancel, report, advance, ready = () => true, onResume}) {
  let status = 'stopped';
  let pending = null;
  let trace = [];

  // Only consecutive manual steps form a trace. Batched execution skips
  // intermediate transfers and must leave a gap rather than imply continuity.
  function inspect({reason, transfer, state}, budget) {
    if (reason && reason !== 'budget') {
      trace = [...trace.slice(1 - TRACE_LENGTH), {phase: state.phases, reason, transfer, hlda: state.hlda}];
    }
    return {reason, transfer, state, trace, timedOut: reason === 'budget' && budget > 1};
  }

  function discard() {
    const ticket = pending;
    pending = null;
    if (ticket) cancel(ticket.handle);
  }
  function request() {
    if (status !== 'running' || pending || !ready()) return;
    const ticket = {};
    pending = ticket;
    ticket.handle = schedule(() => {
      if (ticket !== pending) return;
      pending = null;
      run(0);
    });
  }
  function run(manualBudget) {
    const expected = manualBudget ? 'paused' : 'running';
    if (status !== expected) return false;
    try {
      const result = advance(manualBudget);
      if (status !== expected) return false;
      if (result.status) status = result.status;
      if (result.status || result.changed || manualBudget) {
        const event = manualBudget ? inspect(result.event, manualBudget) : result.event;
        report(status, result.error, event);
      }
      request();
    } catch (error) {
      fail(error);
    }
    return true;
  }
  function fail(error) {
    status = 'faulted';
    discard();
    report(status, error.message);
  }
  function stop({silent = false} = {}) {
    if (!stop.isActive()) return;
    status = 'stopped';
    discard();
    report(status, undefined, null, silent);
  }
  stop.isRunning = () => status === 'running';
  stop.isActive = () => status === 'running' || status === 'paused';
  stop.pause = () => {
    if (!stop.isRunning()) return false;
    status = 'paused';
    discard();
    report(status);
    return true;
  };
  stop.resume = () => {
    if (status !== 'paused') return false;
    status = 'running';
    trace = [];
    onResume?.();
    report(status);
    request();
    return true;
  };
  stop.step = () => run(1);
  stop.nextEvent = () => run(EVENT_LIMIT);
  function start(paused) {
    status = paused ? 'paused' : 'running';
    report(status);
    request();
  }
  return {stop, start, request, fail};
}

// Copy just the visible registers and completed transfer. In particular,
// don't retain the PC's drive or DMA snapshots in component state.
export function phaseDetail(snapshot, event) {
  const {cs, eip, retired} = snapshot.cpu;
  return {cs, eip, retired, reason: event?.reason, transfer: event?.transfer ?? null,
    pit: snapshot.pit, pic: snapshot.pic, hlda: snapshot.hlda,
    trace: event?.trace ?? [], timedOut: event?.timedOut};
}
