// Only the solver partition and pin locations cross the boundary to
// the SVG reader. In particular, omit wire groups and projected net IDs.
export function schematicSvgKey({parts, resolvedNets}, {symbols}) {
  return {
    parts: parts.map(({id, kind}) => ({id, kind})),
    resolvedNets: resolvedNets.map(({terminals}) => ({terminals})),
    symbols: symbols.map(({id, part, x, y, label, pins}) => ({id, part, x, y, label,
      pins: pins.map(({name, display, x, y}) => ({name, display, x, y}))})),
  };
}
