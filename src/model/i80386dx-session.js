import {createIRQ7Diskette, createPrinterDiskette, createPrinterPaper} from './i80386dx-printer.js';
import {createNetworkDiskette} from './i80386dx-network.js';
import {
  createCGAColorDiskette, createVGAColorDiskette, disketteGeometry, hardDiskGeometry, isWired386DXPCProfile, WIRED_386DX_CGA, WIRED_386DX_COM1, WIRED_386DX_VGA_PC
} from './i80386dx-wired-lesson.js';

// Only reuse media created by us, including after a wiring edit.
const deviceDemos = new WeakMap();
// Keep one detached image per editor across wiring changes, never a stack of large images.
const previousDisks = new WeakMap();

// An editor can outlive a drawing. Retain a stopped runner only while a
// failed snapshot needs retrying, even if the drive is unplugged meanwhile.
const pendingSnapshots = new WeakMap();
function snapshot(drive, currentRun, save) {
  const run = pendingSnapshots.get(drive) ?? currentRun;
  if (!run || run.hasDiskRunner === false) return true;
  try {
    if (save(run) !== false) {
      pendingSnapshots.delete(drive);
      return true;
    }
  } catch {
    // The next Save or Run can retry the same bytes.
  }
  if (!run.isActive?.()) pendingSnapshots.set(drive, run);
  return false;
}

// Drives belong to the editor. Its run, listeners and last frame belong to the wiring.
export function createWired386DXSession(profile, diskettes, hardDisk, hasPrinter = false, hasNetwork = false) {
  const pc = isWired386DXPCProfile(profile);
  const printer = pc && hasPrinter ? createPrinterPaper() : null;

  const vga = profile === WIRED_386DX_VGA_PC;
  const defaultBoot = () => diskettes.image || hardDisk?.current.image ? null :
    pc && hasNetwork ? 'network' : pc ? 'color' : null;
  const com1 = profile === WIRED_386DX_COM1;
  const hasDisplay = pc || profile === WIRED_386DX_CGA;
  // Invalidate pending file reads even if a run starts and stops while
  // the file is in flight. Do not retain an old PC through the file promise.
  let run = null, generation = 0;
  const mediaRevision = {diskette: 0, hardDisk: 0};
  const ownsDrives = () => current.stop?.isActive?.() ?? current.stop?.isRunning?.();
  // A diskette which was not chosen is only the engine's empty one.
  const keepDiskette = () => !pc || diskettes.inserted === null ||
    snapshot(diskettes, current.stop, run => {
      if (!run.exportDiskette) return;
      const image = run.exportDiskette();
      if (!image) return false;
      diskettes.keep(image);
    });
  // Each new PC starts its own counter. Do not retain an old runner and
  // its memory after replacing a drive or starting another session.
  const savedRevisions = new WeakMap();
  const keepHardDisk = () => !hardDisk || snapshot(hardDisk, current.stop, run => {
    const revision = run.hardDiskRevision?.();
    const tracked = Number.isSafeInteger(revision) && revision >= 0;
    if (tracked && (revision === 0 || savedRevisions.get(run) === revision)) return;
    // Older engines cannot distinguish an untouched demo drive from a
    // guest write. A positive revision always takes priority over the demo.
    if (!tracked && defaultBoot() && !pendingSnapshots.has(hardDisk)) return;
    const image = run.exportHardDisk?.();
    if (!image) return !tracked && !hardDisk.current.image && !pendingSnapshots.has(hardDisk);
    if (tracked) savedRevisions.set(run, revision);
    if (!tracked && !hardDisk.current.image) {
      // A diskette can partition the blank drive. Retain even a single
      // write, but ejecting a read-only demo must restore the default boot.
      let i = 0;
      while (i < image.length && image[i] === 0) i++;
      if (i === image.length) return;
    }
    hardDisk.current.image = image;
  });
  // Before a media change releases a stopped board, preserve its final
  // frame for a later subscriber. A new Run explicitly clears this cache.
  function releaseRunner() {
    current.stop?.refreshPicture?.();
    current.stop = null;
  }
  // The BIOS fixes the drive format at boot, including automatic demos.
  function checkDiskette(image, de = false) {
    disketteGeometry(image);
    const bytes = ownsDrives() && current.stop.floppySize;
    if (bytes && bytes !== (image.length ?? image.size)) {
      throw new RangeError(de ?
        `Das Laufwerk erwartet ${bytes / 1024} KiB. Zum Formatwechsel den PC stoppen und die Diskette erneut wählen.` :
        `This drive expects ${bytes / 1024} KiB. Stop the PC and select the diskette again to change formats.`);
    }
  }
  // The next Run boots from it, and a running PC finds it in the drive.
  const changeDiskette = (image, take, de = false) => {
    checkDiskette(image, de);
    if (!keepDiskette()) return false;
    if (ownsDrives()) {
      if (!current.stop.changeDiskette(image)) return false;
    } else {
      if (keepHardDisk() === false) return false;
      releaseRunner();
    }
    take();
    mediaRevision.diskette++;
    return true;
  };
  function changeHardDisk(next, restoring = false) {
    if (ownsDrives() || !current.keepDisks()) return false;
    const mounted = hardDisk.current;
    if (mounted.image) {
      if (!restoring && previousDisks.has(hardDisk)) return false;
      previousDisks.set(hardDisk, mounted);
    } else if (restoring) {
      previousDisks.delete(hardDisk);
    } else if (!next.image) return false;
    hardDisk.current = next;
    mediaRevision.hardDisk++;
    releaseRunner();
    return true;
  }
  const listeners = new Set();
  const viewers = new Set();
  const networkViewers = new Set();
  let lastPicture = null;
  let lastNetwork = null;
  let connected = true;
  function insertDemo(name, create) {
    if (ownsDrives()) return false;
    const demos = deviceDemos.get(diskettes) ?? new Map();
    if (demos.has(name)) return current.display.reinsertDiskette(demos.get(name));
    const image = create();
    return changeDiskette(image, () => {
      diskettes.add(name, image);
      demos.set(name, diskettes.inserted);
      deviceDemos.set(diskettes, demos);
    });
  }
  const current = {
    get stop() { return run; },
    set stop(next) {
      if (run !== next) generation++;
      run = next;
    },
    networkOptions: () => pc && hasNetwork ? {networkConnected: connected, onNetwork: current.publishNetwork} : {},
    printerOptions: printer ? () => ({printer: printer.settings(), onPrint: printer.append}) : () => ({}),
    keepDisks() {
      const floppySaved = keepDiskette();
      return keepHardDisk() && floppySaved;
    },
    finishRun() {
      current.stop?.({silent: true});
      const saved = current.keepDisks();
      current.stop = null;
      lastPicture = null;
      return saved;
    },
    publishSerial(byte) { for (const listener of listeners) listener(byte); },
    pictureOptions: () => hasDisplay ? {onPicture: current.publishPicture, wantsPicture: () => viewers.size > 0} : {},
    publishPicture(picture) {
      lastPicture = picture;
      for (const viewer of viewers) viewer(picture);
    },
    publishNetwork(network) {
      lastNetwork = network;
      for (const viewer of networkViewers) viewer(network, connected);
    }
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
  current.display = hasDisplay ? {
    onPicture(viewer) {
      // A static screen may never produce another frame after remount.
      if (!viewers.size) current.stop?.refreshPicture?.();
      if (lastPicture) viewer(lastPicture);
      viewers.add(viewer);
      return () => viewers.delete(viewer);
    },
    ...(printer && {
      onPaper: printer.subscribe,
      setPrinter: settings => printer.set(settings, current.stop),
      clearPaper: printer.clear,
      exportPaper: printer.exportBytes,
      insertPrinterDemo: () => insertDemo('LPT1.img', createPrinterDiskette),
      insertIRQ7Demo: () => insertDemo('IRQ7.img', createIRQ7Diskette)
    }),
    ...(pc && hasNetwork && {
      onNetwork(viewer) {
        networkViewers.add(viewer);
        viewer(lastNetwork, connected);
        return () => networkViewers.delete(viewer);
      },
      setNetworkConnected(value) {
        if (typeof value !== 'boolean') return false;
        if (value === connected) return true;
        const previous = connected;
        connected = value;
        if (current.stop?.isActive()) {
          if (current.stop.setNetworkConnected(value)) return true;
          connected = previous;
          return false;
        }
        // Keep the last run's packet trace while changing the next boot.
        current.publishNetwork(lastNetwork);
        return true;
      },
      insertNetworkDemo: () => insertDemo('NE2000.img', createNetworkDiskette),
      sendNetworkTestFrame: () => current.stop?.sendNetworkTestFrame?.() ?? false
    }),
    ...(pc && {
      checkDiskette,
      // Compare both the run and its live state. Halt can leave the stopped
      // runner attached until the next media change.
      mediaVersion: drive => [generation, Boolean(ownsDrives()), mediaRevision[drive]].join('/'),
      colorAdapter: vga ? 'VGA' : 'CGA',
      insertColorDemo: () => vga ? insertDemo('VGA.img', createVGAColorDiskette) :
        insertDemo('CGA.img', createCGAColorDiskette),
      tapKey: code => current.stop?.tapKey?.(code) ?? false,
      sendKey: (codes, repeated) => current.stop?.sendKey?.(codes, repeated) ?? false,
      moveMouse: motion => current.stop?.moveMouse?.(motion) ?? false,
      disks: () => ({
        diskettes: diskettes.names, diskette: diskettes.inserted, hardDisk: hardDisk?.current.name ?? null,
        ...(hardDisk && {
          hasHardDiskImage: Boolean(hardDisk.current.image),
          previousHardDisk: previousDisks.has(hardDisk) ? previousDisks.get(hardDisk).name ?? 'hard-disk.img' : null
        }),
        demo: defaultBoot() === 'color', networkDemo: defaultBoot() === 'network'
      }),
      ejectDiskette() {
        if (ownsDrives()) return false;
        if (!current.keepDisks()) return false;
        releaseRunner();
        diskettes.eject();
        mediaRevision.diskette++;
        return true;
      },
      insertDiskette: (image, name) => changeDiskette(image, () => diskettes.add(name, image)),
      reinsertDiskette: (name, de = false) => name === diskettes.inserted ||
        changeDiskette(diskettes.imageOf(name), () => diskettes.insert(name), de),
      exportDiskette() {
        return keepDiskette() ? diskettes.image : null;
      }
    }),
    ...(pc && hardDisk && {
      // A hard disk stays in the PC until it is off.
      hardDiskBusy: () => Boolean(ownsDrives()),
      exportPreviousHardDisk: () => previousDisks.get(hardDisk)?.image ?? null,
      installHardDisk(image, name) {
        hardDiskGeometry(image);
        return changeHardDisk({name, image});
      },
      ejectHardDisk: () => changeHardDisk({image: null, name: null}),
      restoreHardDisk() {
        const previous = previousDisks.get(hardDisk);
        return Boolean(previous) && changeHardDisk(previous, true);
      },
      forgetPreviousHardDisk: () => previousDisks.delete(hardDisk),
      exportHardDisk() {
        if (keepHardDisk() === false) return null;
        return hardDisk.current.image;
      }
    })
  } : null;
  return current;
}
