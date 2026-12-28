import {useCallback, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {hasWired386DXHardDisk, hasWired386DXNetwork, hasWired386DXPrinter, isI80386DXLesson, wired386DXProfile, isWired386DXPCProfile, WIRED_386DX_CGA} from '../model/i80386dx-wired-lesson.js';
import {createWired386DXSession} from '../model/i80386dx-session.js';
import {createDisketteBox} from '../model/diskette-box.js';
import {updateBuzzerAudio} from '../audio/buzzer-audio.js';
import {startI80386DXLessonExecution, wired386DXCircuitKey} from '../model/i80386dx-lesson-execution.js';

export function useWired386DXLesson(circuit, revision, externalBoard, createBoard, createEchoROM, createInterruptROM,
  createCircuitBoard, createCGAROM) {
  const ownsRun = !externalBoard && isI80386DXLesson(circuit.parts);
  const profile = ownsRun ? wired386DXProfile(circuit.parts) : null;
  const [diskettes] = useState(createDisketteBox);
  const hardDisk = useRef({name: null, image: null});
  // Keep the large display lessons on their compiled circuit. The short
  // lessons can also run the reference solver within their phase budgets.
  const [clocked, setClocked] = useState(false);
  const [solver, setSolver] = useState('compiled');
  const shortLesson = !isWired386DXPCProfile(profile) && profile !== WIRED_386DX_CGA;
  const netBackend = shortLesson ? solver : 'compiled';
  const [receipt, setReceipt] = useState(null);
  // A part which only moves does not end the run.
  const key = useMemo(() => ownsRun ? wired386DXCircuitKey(circuit) : null, [circuit, circuit.parts, circuit.wires, circuit.vcc, revision, ownsRun]);
  const hasPrinter = isWired386DXPCProfile(profile) && hasWired386DXPrinter(circuit.parts);
  const hasNetwork = isWired386DXPCProfile(profile) && hasWired386DXNetwork(circuit.parts);
  // Unplugging IDE detaches the image for this drawing. Keep the editor's
  // copy intact for undo and for returning to a PC that has a drive.
  const drive = isWired386DXPCProfile(profile) && hasWired386DXHardDisk(circuit.parts) ? hardDisk : null;
  const session = useMemo(() => createWired386DXSession(profile, diskettes, drive, hasPrinter, hasNetwork),
    [circuit, key, profile, drive, hasPrinter, hasNetwork, createBoard, createEchoROM, createInterruptROM, createCircuitBoard, createCGAROM, diskettes]);

  // What a run wrote stays on the disks.
  const removeRun = useCallback(() => {
    session.stop?.({silent: true});
    session.keepDisks();
    session.stop = null;
  }, [session]);

  useLayoutEffect(() => {
    setReceipt(null);
    return removeRun;
  }, [session, removeRun]);

  const begin = useCallback(startPaused => {
    removeRun();
    session.publishPicture(null);
    session.publishNetwork(null);
    if (typeof createBoard !== 'function') {
      setReceipt({status: 'faulted', error: 'Wired 386DX execution is unavailable in this build.'});
      return;
    }
    session.stop = startI80386DXLessonExecution(circuit.toJSON(), createBoard, setReceipt, {
      workNow: () => performance.now(), clocked, startPaused, netBackend, createEchoROM, createInterruptROM, createCircuitBoard, createCGAROM,
      ...session.printerOptions(),
      onSerial: session.publishSerial, onPicture: session.publishPicture,
      onNetwork: hasNetwork ? session.publishNetwork : undefined,
      diskette: diskettes.image, hardDisk: drive?.current.image,
      onTone: tone => updateBuzzerAudio('wired-386dx-speaker', tone)
    });
  }, [circuit, createBoard, createEchoROM, createInterruptROM, createCircuitBoard, createCGAROM,
    session, removeRun, diskettes, drive, netBackend, clocked, hasNetwork]);

  const setRunning = useCallback(running => {
    if (!ownsRun) return false;
    if (!running) session.stop?.();
    else if (!session.stop?.resume()) begin(false);
    return true;
  }, [ownsRun, session, begin]);
  const step = () => {
    if (!session.stop?.isActive()) begin(true); // The reset phase is phase 1.
    else session.stop.step();
  };
  return {
    ownsRun, receipt, setRunning, terminal: session.terminal, display: session.display,
    pause: () => session.stop?.pause(), step, nextEvent: () => session.stop?.nextEvent(),
    clocked, setClocked, netBackend, setSolver: shortLesson ? setSolver : null
  };
}
