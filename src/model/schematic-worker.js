import { denseDrawing, projectSchematic } from './schematic-projection.js';

// One sheet per worker. Terminating it cancels even a long routing pass.
self.onmessage = ({ data: { parts, nets } }) => {
  try {
    // postMessage takes a snapshot before the remaining candidates run.
    // Keep reports and downloads on the final projection only.
    const onFirstLayout = preview => {
      if (denseDrawing(preview.symbols)) self.postMessage({ preview });
    };
    self.postMessage({ projection: projectSchematic(parts, nets, { onFirstLayout }) });
  } catch (error) {
    self.postMessage({ error: String(error) });
  }
};
