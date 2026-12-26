import React, {useEffect, useRef, useState} from 'react';
import {pcScanCodes} from '../model/pc-scan-codes.js';

/** The picture which the wired 386DX draws, and the keyboard, mouse and diskette drive of the PC. */
export function Wired386DXPicture({display, lang}) {
  const de = /^de/i.test(lang);
  const canvasRef = useRef(null);
  const held = useRef(new Set());
  const [diskette, setDiskette] = useState({});
  const pc = typeof display.sendKey === 'function';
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
    const released = event.type === 'keyup';
    // Shift and Tab leaves the screen, so that the keyboard is no trap.
    if (event.code === 'Tab' && event.shiftKey) return;
    const codes = pcScanCodes(event.code, released);
    if (!codes || (released && !held.current.has(event.code))) return;
    event.preventDefault();
    event.stopPropagation();
    if (released) held.current.delete(event.code);
    else held.current.add(event.code);
    display.sendKey(codes);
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
    for (const code of held.current) display.sendKey(pcScanCodes(code, true));
    held.current.clear();
  };
  const chooseDiskette = async event => {
    const [file] = event.target.files;
    event.target.value = '';
    if (!file) return;
    try {
      const inserted = display.insertDiskette(new Uint8Array(await file.arrayBuffer()));
      setDiskette(inserted ? {name: file.name} : {...diskette, error: de ? 'Das Laufwerk ist beschäftigt.' : 'The drive is busy.'});
    } catch (error) {
      setDiskette({...diskette, error: error.message});
    }
  };
  const saveDiskette = () => {
    const url = URL.createObjectURL(new Blob([display.exportDiskette()], {type: 'application/octet-stream'}));
    Object.assign(document.createElement('a'), {href: url, download: diskette.name}).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <section aria-label={de ? 'Bildschirm' : 'Screen'} style={{padding: '0 8px 8px', fontSize: 12, flex: 'none'}}>
      {pc && <div style={{display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 4}}>
        <label>{de ? 'Diskettenabbild ' : 'Diskette image '}
          <input type="file" accept=".img,.ima,.flp,.vfd" onChange={chooseDiskette} />
        </label>
        {diskette.name && <span>{diskette.name}</span>}
        {diskette.name && <button type="button" onClick={saveDiskette}>{de ? 'Diskette speichern' : 'Save diskette'}</button>}
        {diskette.error && <span role="alert">{diskette.error}</span>}
      </div>}
      <canvas ref={canvasRef} width={320} height={200} role="img" data-wired-386dx-picture
        aria-label={!pc ? de ? 'Bild der Grafikkarte' : 'Picture of the graphics card' :
          de ? 'Bildschirm des PCs. Tasten und Maus gehen an den PC, Umschalt+Tab verlässt ihn.' :
            'Screen of the PC. Keys and mouse go to the PC, Shift+Tab leaves it.'}
        {...(pc && {tabIndex: 0, onKeyDown: onKey, onKeyUp: onKey, onBlur: releaseKeys,
          onPointerDown, onPointerMove: onPointer, onPointerUp: onPointer, onContextMenu: event => event.preventDefault()})}
        style={{display: 'block', width: pc ? 'min(640px, 100%)' : 'min(320px, 100%)', aspectRatio: '4 / 3',
          background: '#000', imageRendering: 'pixelated'}} />
    </section>
  );
}
