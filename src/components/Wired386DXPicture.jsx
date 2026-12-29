import React, {useEffect, useRef, useState} from 'react';
import {disketteGeometry, hardDiskGeometry} from '../model/i80386dx-wired-lesson.js';
import {bindPCScreenOutput} from '../model/pc-screen-output.js';
import {bindPCScreenInput} from '../model/pc-screen-input.js';

const specialKeys = [
  ['Enter', 'Enter'], ['Escape', 'Esc'], ['Space', 'Space', 'Leertaste'], ['Tab', 'Tab'],
  ['ArrowLeft', '←'], ['ArrowRight', '→'], ['ArrowUp', '↑'], ['ArrowDown', '↓'],
  ['Home', 'Home', 'Pos1'], ['End', 'End', 'Ende'], ['PageUp', 'PgUp', 'Bild ↑'], ['PageDown', 'PgDn', 'Bild ↓'],
  ['Backspace', 'Backspace', 'Rücktaste'], ['Insert', 'Ins', 'Einfg'], ['Delete', 'Del', 'Entf'],
  ...Array.from({length: 12}, (_, i) => ['F' + (i + 1), 'F' + (i + 1)]),
  ['PrintScreen', 'Print Screen', 'Druck'], ['Pause', 'Pause'], ['CtrlAltDelete', 'Ctrl+Alt+Del', 'Strg+Alt+Entf']
];

function PrinterPanel({display, de, saveImage, insert}) {
  const [sheet, setSheet] = useState(null);
  const preview = useRef(null);
  React.useLayoutEffect(() => display.onPaper(setSheet), [display]);
  useEffect(() => {
    if (preview.current) preview.current.scrollTop = preview.current.scrollHeight;
  }, [sheet?.total]);
  if (!sheet) return null;
  const {online, paper, total, dropped} = sheet;
  return (
    <details style={{marginBottom: 4}}>
      <summary style={{cursor: 'pointer'}}>
        LPT1 · {de ? 'Drucker' : 'Printer'} · {total} B
        {!online && ' · Offline'}
        {!paper && (de ? ' · Papier fehlt' : ' · Out of paper')}
      </summary>
      <div style={{display: 'flex', alignItems: 'center', gap: 8, overflowX: 'auto', whiteSpace: 'nowrap'}}>
        <button type="button" onClick={() => insert(display.insertPrinterDemo)}
          title={de ? 'Tastatureingaben über INT 17h drucken' : 'Print typed keys through INT 17h'}>
          {de ? 'Tastaturdemo' : 'Typing demo'}</button>
        {display.insertIRQ7Demo && <button type="button" onClick={() => insert(display.insertIRQ7Demo)}
          title={de ? 'Drucken per Interrupt. ACK# und IRQ7 prüfen.' : 'Print by interrupt. Test ACK# and IRQ7.'}>
          {de ? 'IRQ7-Demo' : 'IRQ7 demo'}</button>}
        <label><input type="checkbox" checked={online}
          onChange={event => display.setPrinter({online: event.target.checked})} /> Online</label>
        <label><input type="checkbox" checked={paper}
          onChange={event => display.setPrinter({paper: event.target.checked})} /> {de ? 'Papier' : 'Paper'}</label>
        <button type="button" disabled={!total} onClick={() => saveImage(display.exportPaper(), 'LPT1.prn')}>
          {de ? 'Speichern' : 'Save .prn'}
        </button>
        <button type="button" disabled={!total} onClick={display.clearPaper}>{de ? 'Leeren' : 'Clear'}</button>
      </div>
      {dropped > 0 && <div role="status">{de ? 'Nur die letzten 64 KiB sind gespeichert.' : 'Only the last 64 KiB are retained.'}</div>}
      {total ? <pre ref={preview} style={{margin: '4px 0', padding: 6, maxHeight: '7em', overflow: 'auto',
        color: '#202632', background: '#fffdf5'}}>{sheet.preview}</pre> :
        <div>{de ? 'Demo wählen und starten. Zum Tippen ins Bild klicken. Esc hält an. IRQ7 druckt eine Zeile automatisch.' :
          'Choose a demo and press Run. Click the screen to type or Esc to halt. IRQ7 prints one line automatically.'}</div>}
    </details>
  );
}

function NetworkPanel({display, de, insert, automatic}) {
  const [network, setNetwork] = useState(null);
  const [connected, setConnected] = useState(true);
  React.useLayoutEffect(() => display.onNetwork((snapshot, cable = true) => {
    setNetwork(snapshot);
    setConnected(cable);
  }), [display]);
  return (
    <details style={{marginBottom: 4}}>
      <summary style={{cursor: 'pointer'}}>NE2000 · {de ? 'Lokales Ethernet' : 'Local Ethernet'}
        {automatic && (de ? ' · Netzwerkdemo beim Start' : ' · Network demo on Run')}
        {network && ` · TX ${network.sent} · RX ${network.received}`}
      </summary>
      <div style={{display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap'}}>
        {display.setNetworkConnected && <label>
          <input type="checkbox" checked={connected}
            onChange={event => display.setNetworkConnected(event.target.checked)} />
          {de ? 'Kabel verbunden' : 'Cable connected'}
        </label>}
        <button type="button" onClick={() => insert(display.insertNetworkDemo)}>
          {de ? 'Netzwerkdemo' : 'Network demo'}</button>
        <button type="button" disabled={!connected || !network?.active || !network.running || network.waiting > 0}
          onClick={display.sendNetworkTestFrame}>{de ? 'Testframe senden' : 'Send test frame'}</button>
        <span>300h · IRQ3{network && ` · ${network.mac}`}</span>
      </div>
      <div>{de ? 'Der lokale Partner beantwortet Ethernet-Testframes vom Typ 88b5. Den PC mit und ohne Kabel starten.' :
        'The local peer replies to 88b5 Ethernet test frames. Run the PC with and without the cable.'}</div>
      {network?.packets.length > 0 && <pre style={{margin: '4px 0', padding: 6, maxHeight: '9em', overflow: 'auto'}}>
        {network.packets.map(({direction, length, source, destination, type, payload}) =>
          `${direction.toUpperCase()} ${source} → ${destination} · ${length} B · ${type} · ${payload}`).join('\n')}
      </pre>}
      {network && (network.ignored > 0 || network.dropped > 0) && <div role="status">{de ?
        `${network.ignored} ausgefiltert · ${network.dropped} verworfen` : `${network.ignored} filtered · ${network.dropped} dropped`}</div>}
    </details>
  );
}

/** The picture which the wired 386DX draws, and the keyboard, mouse and disks of the PC. */
export function Wired386DXPicture({display, lang, fit = false}) {
  const de = /^de/i.test(lang);
  const keyRef = useRef(null);
  const canvasRef = useRef(null);
  const [errors, setErrors] = useState({});
  const [confirmForget, setConfirmForget] = useState(false);
  const reads = useRef({});
  const pc = typeof display.sendKey === 'function';
  const {diskettes, diskette, hardDisk, hasHardDiskImage, previousHardDisk, demo, networkDemo} = pc ? display.disks() : {};
  React.useLayoutEffect(() => bindPCScreenOutput(canvasRef.current, display), [display]);
  React.useLayoutEffect(() => {
    setErrors({});
    setConfirmForget(false);
    const detach = pc && bindPCScreenInput(canvasRef.current, display);
    return () => {
      reads.current = {};
      if (pc) detach();
    };
  }, [display, pc]);
  // The hook keeps the disks, and a new state of the errors shows their names.
  const change = (drive, refusal, action) => {
    delete reads.current[drive];
    setConfirmForget(false);
    let error = null;
    try {
      if (!action()) error = refusal;
    } catch (failure) {
      error = failure.message;
    }
    setErrors(shown => ({...shown, [drive]: error}));
  };
  const chooseImage = (drive, insert, refusal) => async event => {
    const [file] = event.target.files;
    event.target.value = '';
    if (!file) return;
    // A previous file can finish loading after eject, rewiring or another selection.
    const version = display.mediaVersion?.(drive);
    const request = {};
    reads.current[drive] = request;
    try {
      // Reject a wrong-size file before allocating an entire image in the WebView.
      if (drive === 'diskette') (display.checkDiskette ?? disketteGeometry)(file, de);
      else {
        if (display.hardDiskBusy()) throw new Error(stopMessage);
        if (full) throw new Error(fullMessage);
        hardDiskGeometry(file);
      }
      const image = new Uint8Array(await file.arrayBuffer());
      if (reads.current[drive] !== request) return;
      if (version !== display.mediaVersion?.(drive)) throw new Error(de ?
        'PC oder Laufwerk geändert. Datei erneut wählen.' : 'PC or drive changed. Select the file again.');
      if (image.byteLength !== file.size) throw new Error(de ?
        'Abbild unvollständig gelesen.' : 'Incomplete disk image read.');
      change(drive, refusal, () => insert(image, file.name));
    } catch (error) {
      if (reads.current[drive] !== request) return;
      delete reads.current[drive];
      setErrors(shown => ({...shown, [drive]: error.message}));
    }
  };
  const busy = de ? 'Das Laufwerk ist beschäftigt.' : 'The drive is busy.';
  const insertDemo = action => change('diskette', de ? 'Zum Einlegen der Demo den PC stoppen.' :
    'Stop the PC before inserting the demo.', action);
  const adapter = display.colorAdapter ?? 'VGA';
  const chooseDiskette = chooseImage('diskette', display.insertDiskette, busy);
  const full = Boolean(previousHardDisk && hasHardDiskImage);
  const fullMessage = de ? 'Zuerst die vorige Festplatte entfernen.' : 'Forget the previous disk first.';
  const stopMessage = de ? 'Zum Wechseln der Festplatte den PC anhalten.' : 'Stop the PC to change its hard disk.';
  const diskFailure = de ? 'Festplatte konnte nicht gesichert werden. Erneut versuchen.' :
    'Could not capture hard disk changes. Try again.';
  const switchDisk = action => (...args) => {
    if (display.hardDiskBusy()) throw new Error(stopMessage);
    return action(...args);
  };
  const chooseHardDisk = chooseImage('hardDisk', switchDisk(display.installHardDisk), diskFailure);
  const saveImage = (image, name) => {
    const url = URL.createObjectURL(new Blob([image], {type: 'application/octet-stream'}));
    Object.assign(document.createElement('a'), {href: url, download: name}).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  // Keep the extension even if the drive has two images with the same name.
  const saveDiskette = () => change('diskette', de ?
    'Diskette konnte nicht gesichert werden.' : 'Could not save diskette changes.', () => {
    const image = display.exportDiskette();
    if (!image) return false;
    saveImage(image, diskette.replace(/(\.[^. ]+) (\(\d+\))$/, ' $2$1'));
    return true;
  });
  const saveHardDisk = previous => change('hardDisk', diskFailure, () => {
    const image = previous ? display.exportPreviousHardDisk() : display.exportHardDisk();
    if (!image) throw new Error(hasHardDiskImage || previous ? diskFailure :
      de ? 'Die Festplatte ist noch leer.' : 'The hard disk is still empty.');
    saveImage(image, previous ? previousHardDisk : hardDisk ?? 'hard-disk.img');
    return true;
  });
  return (
    <section aria-label={de ? 'Bildschirm' : 'Screen'} style={{padding: '0 8px 8px', fontSize: 12, flex: 'none'}}>
      {pc && <div style={{display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 4}}>
        {display.tapKey && <span style={{display: 'inline-flex', gap: 4}}>
          <select ref={keyRef} aria-label={de ? 'PC-Taste' : 'PC key'}>
            {specialKeys.map(([code, label, german]) =>
              <option key={code} value={code}>{de && german ? german : label}</option>)}
          </select>
          <button type="button" onClick={() => {
            const sent = display.tapKey(keyRef.current.value);
            setErrors(previous => ({...previous, key: sent ? null : de ?
              'PC starten, Tasten loslassen und erneut versuchen.' :
              'Start the PC, release held keys and try again.'}));
            if (sent) canvasRef.current.focus({preventScroll: true});
          }}>{de ? 'Taste senden' : 'Send key'}</button>
        </span>}
        {errors.key && <span role="alert">{errors.key}</span>}
        <label>{de ? 'Diskettenabbild öffnen ' : 'Open diskette image '}
          <input type="file" accept=".img,.ima,.flp,.vfd" onChange={chooseDiskette} />
        </label>
        {diskettes.length > 0 && <select value={diskette ?? ''} aria-label={de ? 'Diskette im Laufwerk' : 'Diskette in the drive'}
          onChange={event => change('diskette', busy, () => display.reinsertDiskette(event.target.value, de))}>
          {!diskette && <option value="" disabled>{de ? 'Keine Diskette' : 'No diskette'}</option>}
          {diskettes.map(name => <option key={name}>{name}</option>)}
        </select>}
        {display.insertColorDemo && <button type="button" onClick={() => insertDemo(display.insertColorDemo)}
          title={de ? 'Demo als Diskette einlegen' : 'Insert demo as a diskette'}>
          {adapter}{de ? '-Farbbalken' : ' color bars'}</button>}
        {diskette && <button type="button" onClick={saveDiskette}>{de ? 'Diskette speichern' : 'Save diskette'}</button>}
        {diskette && <button type="button" onClick={() => change('diskette',
          de ? 'Zum Auswerfen den PC anhalten.' : 'Stop the PC before ejecting.', display.ejectDiskette)}>
          {de ? 'Auswerfen' : 'Eject'}</button>}
        {errors.diskette && <span role="alert">{errors.diskette}</span>}
        {display.installHardDisk && <>
          <label>{de ? 'Festplattenabbild öffnen ' : 'Open hard-disk image '}
            <input type="file" accept=".img,.ima,.hdd,.raw" disabled={full} onChange={chooseHardDisk} />
          </label>
          {hasHardDiskImage && <span>{hardDisk ?? 'hard-disk.img'}</span>}
          <button type="button" onClick={() => saveHardDisk(false)}>{de ? 'Festplatte speichern' : 'Save hard disk'}</button>
          {hasHardDiskImage && <button type="button" disabled={full}
            onClick={() => change('hardDisk', diskFailure, switchDisk(display.ejectHardDisk))}>
            {de ? 'Festplatte auswerfen' : 'Eject hard disk'}</button>}
          {previousHardDisk && <>
            <span>{de ? 'Vorige Festplatte' : 'Previous disk'} · {previousHardDisk}</span>
            <button type="button" onClick={() => change('hardDisk', diskFailure, switchDisk(display.restoreHardDisk))}>
              {hasHardDiskImage ? (de ? 'Tauschen' : 'Swap disks') : (de ? 'Wieder einsetzen' : 'Restore disk')}</button>
            <button type="button" onClick={() => saveHardDisk(true)}>
              {de ? 'Vorige speichern' : 'Save previous'}</button>
            {confirmForget ? <>
              <button type="button" onClick={() => change('hardDisk', diskFailure, display.forgetPreviousHardDisk)}>
                {de ? 'Ungesicherte Änderungen verwerfen' : 'Discard unsaved changes'}</button>
              <button type="button" onClick={() => setConfirmForget(false)}>{de ? 'Abbrechen' : 'Cancel'}</button>
            </> : <button type="button" onClick={() => setConfirmForget(true)}>
              {de ? 'Vorige entfernen…' : 'Forget previous…'}</button>}
            {full && <span>{fullMessage}</span>}
          </>}
          {errors.hardDisk && <span role="alert">{errors.hardDisk}</span>}
        </>}
      </div>}
      {display.onPaper && <PrinterPanel display={display} de={de} saveImage={saveImage}
        insert={insertDemo} />}
      {display.onNetwork && <NetworkPanel display={display} de={de} automatic={networkDemo}
        insert={insertDemo} />}
      {demo && <div style={{marginBottom: 4}}>{adapter}{de ?
        '-Farbbalken · Start drücken, ins Bild klicken und eine Taste für neue Farben drücken. Esc hält an.' :
        ' color bars · Run, click the screen and press a key to change colors. Esc halts.'}</div>}
      <canvas ref={canvasRef} width={320} height={200} role="img" data-wired-386dx-picture
        aria-label={!pc ? de ? 'Bild der Grafikkarte' : 'Picture of the graphics card' :
          de ? 'Bildschirm des PCs. Tasten und Maus gehen an den PC, Umschalt+Tab verlässt ihn.' :
            'Screen of the PC. Keys and mouse go to the PC, Shift+Tab leaves it.'}
        {...(pc && {tabIndex: 0, onContextMenu: event => event.preventDefault()})}
        style={{display: 'block', touchAction: pc ? 'none' : undefined,
          // A short window keeps room for the circuit below.
          width: fit ? '100%' : pc ? 'min(640px, 100%, 75vh)' : 'min(320px, 100%)', aspectRatio: '4 / 3',
          background: '#000', imageRendering: 'pixelated'}} />
    </section>
  );
}
