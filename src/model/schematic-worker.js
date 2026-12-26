import { projectSchematic } from './schematic-projection.js';

// One sheet per worker. Terminating it cancels even a long routing pass.
self.onmessage = ({ data: { parts, nets } }) => {
  try {
    self.postMessage({ projection: projectSchematic(parts, nets) });
  } catch (error) {
    self.postMessage({ error: String(error) });
  }
};
