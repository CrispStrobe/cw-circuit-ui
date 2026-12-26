import React, {useEffect, useRef} from 'react';

/** The picture which the wired 386DX draws on its color graphics adapter. */
export function Wired386DXPicture({display, lang}) {
  const canvasRef = useRef(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas.getContext('2d');
    context.clearRect(0, 0, canvas.width, canvas.height);
    return display.onPicture(({width, height, rgba}) => {
      if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, {width, height});
      context.putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0);
    });
  }, [display]);
  return (
    <canvas ref={canvasRef} width={320} height={200} role="img" data-wired-386dx-picture
      aria-label={/^de/i.test(lang) ? 'Bild der Grafikkarte' : 'Picture of the graphics card'}
      style={{alignSelf: 'flex-start', width: 'min(320px, calc(100% - 16px))', aspectRatio: '4 / 3', flex: 'none',
        margin: '0 8px 8px', background: '#000', imageRendering: 'pixelated'}} />
  );
}
