# cw-circuit-ui: what it is and how it is built

Background that is not a task. Open work is in `PLAN.md`, finished work in
`HISTORY.md`, the working method for the schematic and interop lanes in
`AGENTS.md`.

## What this is

The circuit designer panel for Brickwright: drag parts onto a board, wire them,
turn a potentiometer and watch an LED dim, probe nodes with a virtual multimeter.

**UI only.** Every electrical value comes from `bw-board` (sibling repo, boundary B).
No fabricated numbers, no placeholders that survive past the commit they appear in.

## Physical SMD use: PCB land patterns and breadboard carriers

Bare SOIC and TSOT packages never snap into 0.1-inch breadboard holes. The
physical part may instead carry an explicit persisted `carrier` assembly:
SOIC-8→DIP-8, SOIC-14→DIP-14, or TSOT-5→a five-pin 0.1-inch breakout. The
carrier preserves physical pin order one-to-one, contributes its own BOM row,
renders as a PCB beneath the package, and supplies the breadboard footprint;
removing it unseats the part. Package-neutral imported channels cannot acquire
a carrier because their source does not establish a package.

An imported package-neutral single-channel device can become a physical part
only through the explicit reviewed-order-code action described in ROADMAP X1.8.
That user choice is stored separately from the source identity, expands only
the chosen package's real terminals, and reaches the BOM and fabrication
placement data. Five schematic pins, a family name, or a compatible carrier
never constitute package or procurement authority; multi-channel symbols and
unreviewed variants continue to fail closed.

For fabricated boards the bare packages use native SMD land patterns. The PCB
projection, renderer, DRC and KiCad/EasyEDA/Gerber exporters therefore handle
the same promoted parts without introducing an adapter. Initial families are
SOIC-8 (`lt1006`, `adtl082`, `adp7118`, `lt1763`), SOIC-14 (`op747`) and
TSOT-5 (`adp151`). Follow-on usability work is the manufacturing loop in
`ROADMAP.md` X1.8, not new solver physics.

## Architecture

```
┌──────────────────────────────────────────────────┐
│  circuit-designer (React 18, function components) │
│                                                    │
│  ┌─────────────┐  ┌────────────┐  ┌────────────┐ │
│  │ BoardCanvas  │  │ PartPalette│  │ Multimeter │ │
│  │ (SVG)        │  │            │  │            │ │
│  └──────┬───────┘  └────────────┘  └────────────┘ │
│         │                                          │
│  ┌──────┴───────┐                                  │
│  │ circuit-model│  (netlist ↔ layout mapping)      │
│  └──────┬───────┘                                  │
│         │ boundary B                               │
│  ┌──────┴───────┐                                  │
│  │  bw-board    │  (imported directly, ESM)        │
│  │  BoardImpl   │                                  │
│  └──────────────┘                                  │
└──────────────────────────────────────────────────┘
```

## Part visuals: wokwi-elements

**Decision:** use `wokwi/wokwi-elements` (MIT) for component visuals.

- Provides LED, resistor, potentiometer, buzzer, 7-segment, pushbutton — exactly what
  we need.
- Tree-shakeable via per-element ESM imports. ~30–40 KB gzipped for our subset + Lit.
- React 18 passes props as string attributes; Lit elements read JS properties. Use
  `@lit/react` (MIT, ~1 KB) to wrap each element cleanly.
- If too heavy for the final brickwright-lite bundle, individual elements can be replaced
  with hand-drawn SVGs — the wrapper layer makes that a local swap.

## Dev harness

Vite dev server + a single `index.html`. No test framework beyond `node --test` for
logic modules. The iteration loop must stay under 2 seconds hot-reload.

## Dependencies (all permissive)

| Package | Licence | Why |
|---|---|---|
| react, react-dom | MIT | target runtime |
| @anthropic-ai/sdk | — | NOT used |
| wokwi-elements | MIT | part visuals |
| @lit/react | BSD-3-Clause | React 18 ↔ web-component bridge |
| lit | BSD-3-Clause | wokwi-elements runtime dependency |
| vite | MIT | dev bundler only |
| @vitejs/plugin-react | MIT | JSX transform |

bw-board is imported by path, not installed — it is dependency-free ESM.

## Standing limits

- Fabricate any electrical value
- Edit anything outside this repo's working directory
- Create a GitHub repo (will ask)
- Add AI attribution to commits
