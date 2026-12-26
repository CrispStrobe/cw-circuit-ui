import {useCallback, useLayoutEffect, useMemo, useState} from 'react';
import {isI80386DXLesson, WIRED_386DX_CGA, WIRED_386DX_COM1, wired386DXProfile} from '../model/i80386dx-wired-lesson.js';
import {startI80386DXLessonExecution} from '../model/i80386dx-lesson-execution.js';

export function useWired386DXLesson(circuit, revision, externalBoard, createBoard, createEchoROM, createInterruptROM,
  createCircuitBoard, createCGAROM) {
  const ownsRun = !externalBoard && isI80386DXLesson(circuit.parts);
  const com1 = ownsRun && wired386DXProfile(circuit.parts) === WIRED_386DX_COM1;
  const cga = ownsRun && wired386DXProfile(circuit.parts) === WIRED_386DX_CGA;
  const [receipt, setReceipt] = useState(null);
  const session = useMemo(() => {
    const listeners = new Set();
    const viewers = new Set();
    const current = {
      stop: null,
      publishSerial(byte) { for (const listener of listeners) listener(byte); },
      publishPicture(picture) { for (const viewer of viewers) viewer(picture); }
    };
    current.terminal = com1 ? {
      onSerial(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      sendSerialBytes(bytes) { return current.stop?.sendSerialBytes(bytes) ?? false; },
      sendSerial(byte) { return current.stop?.sendSerial(byte) ?? false; }
    } : null;
    // Pictures bypass the React state, as a run makes dozens of them.
    current.display = cga ? {
      onPicture(viewer) {
        viewers.add(viewer);
        return () => viewers.delete(viewer);
      }
    } : null;
    return current;
  }, [circuit, circuit.parts, circuit.wires, revision, ownsRun, com1, cga, createBoard, createEchoROM,
    createInterruptROM, createCircuitBoard, createCGAROM]);

  useLayoutEffect(() => {
    setReceipt(null);
    return () => {
      session.stop?.({silent: true});
      session.stop = null;
    };
  }, [session]);

  const setRunning = useCallback(running => {
    if (!ownsRun) return false;
    if (!running) session.stop?.();
    else {
      session.stop?.({silent: true});
      session.stop = null;
      if (typeof createBoard === 'function') {
        session.stop = startI80386DXLessonExecution(circuit.toJSON(), createBoard, setReceipt, {
          createEchoROM, createInterruptROM, createCircuitBoard, createCGAROM, onSerial: session.publishSerial,
          onPicture: session.publishPicture
        });
      } else {
        setReceipt({status: 'faulted', error: 'Wired 386DX execution is unavailable in this build.'});
      }
    }
    return true;
  }, [circuit, ownsRun, createBoard, createEchoROM, createInterruptROM, createCircuitBoard, createCGAROM, session]);
  return {ownsRun, receipt, setRunning, terminal: session.terminal, display: session.display};
}
