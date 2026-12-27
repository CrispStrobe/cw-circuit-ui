import { useEffect, useMemo, useState } from 'react';
import { projectSchematic } from '../model/schematic-projection.js';

export function circuitKey(parts, nets) {
  try { return JSON.stringify([parts, nets]); } catch { return null; }
}

// A large sheet can take seconds per candidate. Give the panel and report
// one job per circuit, independent of camera, simulation and resize updates.
export function useSchematicProjection(parts, nets, enabled) {
  const key = enabled ? circuitKey(parts, nets) : null;
  // The host can mutate arrays in place or supply fresh equal arrays.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const request = useMemo(() => enabled ? { parts, nets } : null,
    [enabled, key ?? parts, key ?? nets]);
  const [result, setResult] = useState(null);
  const local = key === null || typeof Worker === 'undefined';

  useEffect(() => {
    if (!request || local) {
      setResult(null);
      return;
    }
    let worker, previewTimer;
    let active = true;
    const stop = () => {
      if (!active) return;
      active = false;
      clearTimeout(previewTimer);
      worker?.terminate();
    };
    const finish = outcome => {
      if (!active) return;
      stop();
      setResult({ request, ...outcome });
    };
    try {
      worker = new Worker(new URL('../model/schematic-worker.js', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }) => {
        if (!active) return;
        if (!data.preview) return finish(data);
        // Even a small circuit can need many routing attempts. Give a
        // fast final result a chance to arrive without flashing a draft.
        previewTimer = setTimeout(() => {
          if (active) setResult({ request, preview: data.preview });
        }, 160);
      };
      worker.onerror = event => {
        event.preventDefault();
        finish({ fallback: true });
      };
      worker.onmessageerror = () => finish({ fallback: true });
      worker.postMessage(request);
    } catch {
      // The host may block workers or supply a non-cloneable part.
      finish({ fallback: true });
    }
    return stop;
  }, [request, local]);

  // A previous result must never appear (or be downloadable) for a new
  // circuit, including the render before its effect has cleaned up.
  const current = result?.request === request ? result : null;
  const fallback = local || current?.fallback;
  return useMemo(() => {
    if (!request) return null;
    if (!fallback) return current;
    try {
      return { projection: projectSchematic(request.parts, request.nets) };
    } catch (error) {
      return { error: String(error) };
    }
  }, [request, fallback, current]);
}
