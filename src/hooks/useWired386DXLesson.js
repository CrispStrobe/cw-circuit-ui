import {useCallback, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {isI80386DXLesson, wired386DXProfile} from '../model/i80386dx-wired-lesson.js';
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
  const [receipt, setReceipt] = useState(null);
  // A part which only moves does not end the run.
  const key = useMemo(() => ownsRun ? wired386DXCircuitKey(circuit) : null, [circuit, circuit.parts, circuit.wires, revision, ownsRun]);
  const session = useMemo(() => createWired386DXSession(profile, diskettes, hardDisk),
    [circuit, key, profile, createBoard, createEchoROM, createInterruptROM, createCircuitBoard, createCGAROM, diskettes]);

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

  const setRunning = useCallback(running => {
    if (!ownsRun) return false;
    if (!running) session.stop?.();
    else {
      removeRun();
      session.publishPicture(null);
      if (typeof createBoard === 'function') {
        session.stop = startI80386DXLessonExecution(circuit.toJSON(), createBoard, setReceipt, {
          createEchoROM, createInterruptROM, createCircuitBoard, createCGAROM, onSerial: session.publishSerial,
          onPicture: session.publishPicture, diskette: diskettes.image, hardDisk: hardDisk.current.image,
          onTone: tone => updateBuzzerAudio('wired-386dx-speaker', tone)
        });
      } else {
        setReceipt({status: 'faulted', error: 'Wired 386DX execution is unavailable in this build.'});
      }
    }
    return true;
  }, [circuit, ownsRun, createBoard, createEchoROM, createInterruptROM, createCircuitBoard, createCGAROM, session, removeRun, diskettes]);
  return {ownsRun, receipt, setRunning, terminal: session.terminal, display: session.display};
}
