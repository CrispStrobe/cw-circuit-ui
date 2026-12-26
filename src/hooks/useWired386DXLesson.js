import {useCallback, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {disketteGeometry, hardDiskGeometry, isI80386DXLesson, WIRED_386DX_CGA, WIRED_386DX_COM1, WIRED_386DX_PC, wired386DXProfile} from '../model/i80386dx-wired-lesson.js';
import {updateBuzzerAudio} from '../audio/buzzer-audio.js';
import {startI80386DXLessonExecution} from '../model/i80386dx-lesson-execution.js';

export function useWired386DXLesson(circuit, revision, externalBoard, createBoard, createEchoROM, createInterruptROM,
  createCircuitBoard, createCGAROM) {
  const ownsRun = !externalBoard && isI80386DXLesson(circuit.parts);
  const com1 = ownsRun && wired386DXProfile(circuit.parts) === WIRED_386DX_COM1;
  const pc = ownsRun && wired386DXProfile(circuit.parts) === WIRED_386DX_PC;
  const cga = pc || (ownsRun && wired386DXProfile(circuit.parts) === WIRED_386DX_CGA);
  const diskette = useRef(null);
  const hardDisk = useRef(null);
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
      },
      ...(pc && {
        sendKey: codes => current.stop?.sendKey?.(codes) ?? false,
        moveMouse: motion => current.stop?.moveMouse?.(motion) ?? false,
        // The next Run boots from it, and a running PC finds it in the drive.
        insertDiskette(image) {
          disketteGeometry(image);
          const running = current.stop?.isRunning?.() ?? false;
          if (running && !current.stop.changeDiskette(image)) return false;
          diskette.current = image;
          if (!running) {
            hardDisk.current = current.stop?.exportHardDisk?.() ?? hardDisk.current;
            current.stop = null;
          }
          return true;
        },
        // A diskette which was not chosen is only the engine's empty one.
        exportDiskette: () => (diskette.current && current.stop?.exportDiskette?.()) ?? diskette.current,
        // A hard disk stays in the PC until it is off.
        installHardDisk(image) {
          hardDiskGeometry(image);
          if (current.stop?.isRunning?.()) return false;
          diskette.current &&= current.stop?.exportDiskette?.() ?? diskette.current;
          hardDisk.current = image;
          current.stop = null;
          return true;
        },
        exportHardDisk: () => current.stop?.exportHardDisk?.() ?? hardDisk.current
      })
    } : null;
    return current;
  }, [circuit, circuit.parts, circuit.wires, revision, ownsRun, com1, cga, pc, createBoard, createEchoROM,
    createInterruptROM, createCircuitBoard, createCGAROM]);

  // What a run wrote stays on the disks.
  const removeRun = useCallback(() => {
    session.stop?.({silent: true});
    diskette.current &&= session.stop?.exportDiskette?.() ?? diskette.current;
    hardDisk.current = session.stop?.exportHardDisk?.() ?? hardDisk.current;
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
      if (typeof createBoard === 'function') {
        session.stop = startI80386DXLessonExecution(circuit.toJSON(), createBoard, setReceipt, {
          createEchoROM, createInterruptROM, createCircuitBoard, createCGAROM, onSerial: session.publishSerial,
          onPicture: session.publishPicture, diskette: diskette.current, hardDisk: hardDisk.current,
          onTone: tone => updateBuzzerAudio('wired-386dx-speaker', tone)
        });
      } else {
        setReceipt({status: 'faulted', error: 'Wired 386DX execution is unavailable in this build.'});
      }
    }
    return true;
  }, [circuit, ownsRun, createBoard, createEchoROM, createInterruptROM, createCircuitBoard, createCGAROM, session, removeRun]);
  return {ownsRun, receipt, setRunning, terminal: session.terminal, display: session.display};
}
