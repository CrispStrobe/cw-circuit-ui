import {useCallback, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {disketteGeometry, hardDiskGeometry, isI80386DXLesson, WIRED_386DX_CGA, WIRED_386DX_COM1, WIRED_386DX_PC, wired386DXProfile} from '../model/i80386dx-wired-lesson.js';
import {createDisketteBox} from '../model/diskette-box.js';
import {updateBuzzerAudio} from '../audio/buzzer-audio.js';
import {startI80386DXLessonExecution, wired386DXCircuitKey} from '../model/i80386dx-lesson-execution.js';

export function useWired386DXLesson(circuit, revision, externalBoard, createBoard, createEchoROM, createInterruptROM,
  createCircuitBoard, createCGAROM) {
  const ownsRun = !externalBoard && isI80386DXLesson(circuit.parts);
  const com1 = ownsRun && wired386DXProfile(circuit.parts) === WIRED_386DX_COM1;
  const pc = ownsRun && wired386DXProfile(circuit.parts) === WIRED_386DX_PC;
  const cga = pc || (ownsRun && wired386DXProfile(circuit.parts) === WIRED_386DX_CGA);
  const [diskettes] = useState(createDisketteBox);
  const hardDisk = useRef({name: null, image: null});
  const [receipt, setReceipt] = useState(null);
  // A part which only moves does not end the run.
  const key = useMemo(() => ownsRun ? wired386DXCircuitKey(circuit) : null, [circuit, circuit.parts, circuit.wires, revision, ownsRun]);
  const session = useMemo(() => {
    // A diskette which was not chosen is only the engine's empty one.
    const keepDiskette = () => diskettes.inserted !== null && diskettes.keep(current.stop?.exportDiskette?.());
    const keepHardDisk = () => { hardDisk.current.image = current.stop?.exportHardDisk?.() ?? hardDisk.current.image; };
    // The next Run boots from it, and a running PC finds it in the drive.
    const changeDiskette = (image, take) => {
      disketteGeometry(image);
      keepDiskette();
      if (current.stop?.isRunning?.()) {
        if (!current.stop.changeDiskette(image)) return false;
      } else {
        keepHardDisk();
        current.stop = null;
      }
      take();
      return true;
    };
    const listeners = new Set();
    const viewers = new Set();
    const current = {
      stop: null,
      keepDisks() {
        keepDiskette();
        keepHardDisk();
      },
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
        sendKey: (codes, repeated) => current.stop?.sendKey?.(codes, repeated) ?? false,
        moveMouse: motion => current.stop?.moveMouse?.(motion) ?? false,
        disks: () => ({diskettes: diskettes.names, diskette: diskettes.inserted, hardDisk: hardDisk.current.name}),
        insertDiskette: (image, name) => changeDiskette(image, () => diskettes.add(name, image)),
        reinsertDiskette: name => name === diskettes.inserted ||
          changeDiskette(diskettes.imageOf(name), () => diskettes.insert(name)),
        exportDiskette() {
          keepDiskette();
          return diskettes.image;
        },
        // A hard disk stays in the PC until it is off.
        installHardDisk(image, name) {
          hardDiskGeometry(image);
          if (current.stop?.isRunning?.()) return false;
          keepDiskette();
          hardDisk.current = {name, image};
          current.stop = null;
          return true;
        },
        exportHardDisk() {
          keepHardDisk();
          return hardDisk.current.image;
        }
      })
    } : null;
    return current;
  }, [circuit, key, ownsRun, com1, cga, pc, createBoard, createEchoROM,
    createInterruptROM, createCircuitBoard, createCGAROM, diskettes]);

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
