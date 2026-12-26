import React, {useEffect, useMemo, useRef, useState} from 'react';
import {createPCKeyboard} from '../model/pc-keyboard.js';

/** The picture which the wired 386DX draws, and the keyboard, mouse and disks of the PC. */
export function Wired386DXPicture({display, lang}) {
  const de = /^de/i.test(lang);
  const canvasRef = useRef(null);
  const [errors, setErrors] = useState({});
  const pc = typeof display.sendKey === 'function';
  const {diskettes, diskette, hardDisk} = pc ? display.disks() : {};
  const keyboard = useMemo(() => createPCKeyboard((codes, repeated) => display.sendKey(codes, repeated),
    {lockEvents: /^Mac/.test(navigator.platform)}), [display]);
  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas.getContext('2d');
    context.clearRect(0, 0, canvas.width, canvas.height);
    return display.onPicture(({width, height, rgba}) => {
      if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, {width, height});
      context.putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0);
    });
  }, [display]);
  const onKey = event => {
    if (!keyboard.onKey(event)) return;
    event.preventDefault();
    event.stopPropagation();
  };
  const onPointer = event => {
    if (document.activeElement !== event.currentTarget) return;
    display.moveMouse({dx: Math.round(event.movementX), dy: -Math.round(event.movementY), buttons: event.buttons & 7});
  };
  const onPointerDown = event => {
    event.currentTarget.focus();
    event.currentTarget.setPointerCapture(event.pointerId);
    onPointer(event);
  };
  const releaseKeys = () => {
    display.moveMouse({buttons: 0});
    keyboard.release();
  };
  // The hook keeps the disks, and a new state of the errors shows their names.
  const change = (drive, refusal, action) => {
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
    try {
      const image = new Uint8Array(await file.arrayBuffer());
      change(drive, refusal, () => insert(image, file.name));
    } catch (error) {
      setErrors(shown => ({...shown, [drive]: error.message}));
    }
  };
  const busy = de ? 'Das Laufwerk ist beschäftigt.' : 'The drive is busy.';
  const chooseDiskette = chooseImage('diskette', display.insertDiskette, busy);
  const chooseHardDisk = chooseImage('hardDisk', display.installHardDisk,
    de ? 'Zum Wechseln der Festplatte den PC anhalten.' : 'Stop the PC to change its hard disk.');
  const saveImage = (image, name) => {
    const url = URL.createObjectURL(new Blob([image], {type: 'application/octet-stream'}));
    Object.assign(document.createElement('a'), {href: url, download: name}).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const saveDiskette = () => saveImage(display.exportDiskette(), diskette);
  const saveHardDisk = () => {
    const image = display.exportHardDisk();
    if (image) saveImage(image, hardDisk ?? 'hard-disk.img');
    else setErrors({...errors, hardDisk: de ? 'Die Festplatte ist noch leer.' : 'The hard disk is still empty.'});
  };
  return (
    <section aria-label={de ? 'Bildschirm' : 'Screen'} style={{padding: '0 8px 8px', fontSize: 12, flex: 'none'}}>
      {pc && <div style={{display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 4}}>
        <label>{de ? 'Diskettenabbild ' : 'Diskette image '}
          <input type="file" accept=".img,.ima,.flp,.vfd" onChange={chooseDiskette} />
        </label>
        {diskette && <select value={diskette} aria-label={de ? 'Diskette im Laufwerk' : 'Diskette in the drive'}
          onChange={event => change('diskette', busy, () => display.reinsertDiskette(event.target.value))}>
          {diskettes.map(name => <option key={name}>{name}</option>)}
        </select>}
        {diskette && <button type="button" onClick={saveDiskette}>{de ? 'Diskette speichern' : 'Save diskette'}</button>}
        {errors.diskette && <span role="alert">{errors.diskette}</span>}
        <label>{de ? 'Festplattenabbild ' : 'Hard-disk image '}
          <input type="file" accept=".img,.ima,.hdd,.raw" onChange={chooseHardDisk} />
        </label>
        {hardDisk && <span>{hardDisk}</span>}
        <button type="button" onClick={saveHardDisk}>{de ? 'Festplatte speichern' : 'Save hard disk'}</button>
        {errors.hardDisk && <span role="alert">{errors.hardDisk}</span>}
      </div>}
      <canvas ref={canvasRef} width={320} height={200} role="img" data-wired-386dx-picture
        aria-label={!pc ? de ? 'Bild der Grafikkarte' : 'Picture of the graphics card' :
          de ? 'Bildschirm des PCs. Tasten und Maus gehen an den PC, Umschalt+Tab verlässt ihn.' :
            'Screen of the PC. Keys and mouse go to the PC, Shift+Tab leaves it.'}
        {...(pc && {tabIndex: 0, onKeyDown: onKey, onKeyUp: onKey, onBlur: releaseKeys,
          onPointerDown, onPointerMove: onPointer, onPointerUp: onPointer, onPointerCancel: onPointer, onContextMenu: event => event.preventDefault()})}
        style={{display: 'block', touchAction: pc ? 'none' : undefined,
          // A short window keeps room for the circuit below.
          width: pc ? 'min(640px, 100%, 75vh)' : 'min(320px, 100%)', aspectRatio: '4 / 3',
          background: '#000', imageRendering: 'pixelated'}} />
    </section>
  );
}
