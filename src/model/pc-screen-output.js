/** Subscribe only while this screen's document and drawing surface are available.
 * A new subscription asks the session for its latest frame, even after halt. */
export function bindPCScreenOutput(canvas, display) {
  const doc = canvas.ownerDocument;
  const host = doc.defaultView;
  let unsubscribe;
  let away = false;
  let lost = false;
  const detach = () => {
    unsubscribe?.();
    unsubscribe = null;
  };
  const sync = () => {
    if (away || lost || doc.hidden) return detach();
    if (unsubscribe) return;
    const context = canvas.getContext('2d');
    if (!context || context.isContextLost?.()) return;
    // A previous guest may have left pixels here and a reset has no replay.
    const clear = () => context.clearRect(0, 0, canvas.width, canvas.height);
    clear();
    unsubscribe = display.onPicture(picture => {
      if (!picture) return clear();
      const {width, height, rgba} = picture;
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      // Board frames are byte views, sometimes slices. putImageData consumes
      // the pixels synchronously, so the view can share the original storage.
      const bytes = new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, rgba.byteLength);
      context.putImageData(new host.ImageData(bytes, width, height), 0, 0);
    });
  };
  const listeners = [
    [doc, 'visibilitychange', sync],
    [host, 'pagehide', () => { away = true; sync(); }],
    [host, 'pageshow', () => { away = false; sync(); }],
    [canvas, 'contextlost', () => { lost = true; sync(); }],
    [canvas, 'contextrestored', () => { lost = false; sync(); }]
  ];
  sync();
  for (const [target, name, handler] of listeners) target.addEventListener(name, handler);
  return () => {
    for (const [target, name, handler] of listeners) target.removeEventListener(name, handler);
    detach();
  };
}
