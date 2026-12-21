# Schematic baselines — schematizer and tscircuit against our scorer

Branch: `feat/schematic-baselines` (never merged; for review by the Mac session)

This measures two other schematic engines on OUR circuits with OUR scorer
(`scripts/schematic-readability.mjs`), so we can see where another engine beats
`src/model/schematic-projection.js`. The engines are yardsticks only.

## Tools, versions, where they live

- **schematizer** 0.3.0 (devbisme, MIT), Python 3.12, installed in the venv
  `/mnt/volume1/tools/schem-baselines/venv` (`pip install --no-cache-dir schematizer`).
  Compile engine (`_engine.abi3.so`) is used by default. Invoked as a CLI with
  `--tool kicad9 --format kicad --top-name circuit --seed 1 --no-progress`.
  (The `--format svg` path is used only for the review PNGs.)
- **tscircuit** `@tscircuit/core` 0.0.2548 (MIT), Node v24.22.1, installed
  out of tree in `/mnt/volume1/tools/schem-baselines/tscircuit/node_modules`
  together with `@tscircuit/schematic-match-adapt`, `@tscircuit/schematic-trace-solver`,
  `circuit-to-svg`, `@resvg/resvg-js`. npm resolved the peer graph with
  `--legacy-peer-deps` (the published core package lists most of its runtime
  imports as peerDependencies and omits several peers that its import graph
  loads directly).
- Neither tool is in this repo's `package.json`. Big native outputs (netlists,
  `.kicad_sch`, TSX/specs, circuit-json, SVGs, JSONL) live under
  `/mnt/storage/schem-baselines/`. Work trees are cleaned up at the end.

Sample corpus: the circuits named by the 50 files in
`docs/schematic-goldens/*.golden.json` (`source.path`) plus
`pc118-eight-bit-machine/circuit.json`, `pc117-microcoded-machine/circuit.json`
and `pc110-the-machine/circuit.json` (53 circuits). The sample corpus root is
`/mnt/volume1/code/lego/brickwright-lite/overlay/scratch-gui/examples`
(lite-work HEAD `69049e69…`; all 50 golden `source.path` files have the
sha256 the golden records). The full-corpus manifest is the pinned 2,547
circuits from `sb3-creator` commit `de3c53c8` (`docs/SCHEMATIC-BASELINES`
receipt corpusSha); its examples were extracted to
`/mnt/storage/schem-baselines/corpus-pinned/examples` (`manifest.txt` has the
2,547 paths). Only circuits the app draws (a non-empty projection) are
listed in the sample table; a missing circuit or an engine failure is still a
row with `error`.

Reproduce:

```sh
node scripts/baselines/run.mjs --sample \
  --examples /mnt/volume1/code/lego/brickwright-lite/overlay/scratch-gui/examples \
  --out /mnt/storage/schem-baselines/jsonl/sample.jsonl
node scripts/baselines/summarize.mjs /mnt/storage/schem-baselines/jsonl/sample.jsonl
node scripts/baselines/render-png.mjs --out /mnt/storage/schem-baselines/png
```

## Method

### Adapters in and out

| file | direction | what it does |
|---|---|---|
| `scripts/baselines/to-schematizer.mjs` | circuits → schematizer | emits a `skidl-generic-netlist` v1 document (what SKiDL's `build_generic_netlist` produces, what schematizer's loader reads): `symbols`, `components`, `nets`, all symbol definitions embedded. |
| `scripts/baselines/to-tscircuit.mjs` | circuits → tscircuit | emits a spec (`{components, traces}`) plus readable `.tsx` using `Circuit`, `Board`, `Chip`, `Trace`; `tscircuit-worker.mjs` runs `@tscircuit/core` in a child process and writes raw circuit-json. |
| `scripts/baselines/from-kicad-sch.mjs` | schematizer `.kicad_sch` → projection | parses KiCad S-expressions: lib symbols, symbol instances, wires, junctions, labels, power symbols. |
| `scripts/baselines/from-circuit-json.mjs` | tscircuit circuit-json → projection | maps `schematic_component`, `schematic_port`, `schematic_trace`, `schematic_net_label`, `schematic_text`. |
| `scripts/baselines/common.mjs` | shared | source meta from `projectSchematic`, unit normalisation, geometry net recovery. |
| `scripts/baselines/run.mjs` | harness | runs requested engines per circuit, converts, scores with `scoreSchematic`, writes JSONL rows shaped like `schematic-readability.mjs --out` (plus `engine`, `defects`, `structural`, `convention`, `ms`, and for goldens `match`/`matchScore` from `golden-compare.mjs`). Failures are rows with `error`. |
| `scripts/baselines/summarize.mjs` | report | builds the tables below from JSONL. |

Both converters implement the scorer's projection shape exactly:
`{symbols:[{id, kind, x, y, pins:[{name, x, y, netId, side}]}], wires:[{netId, segments:[[{x,y},{x,y}],...]}], netLabels, junctions, width, height}`.
`golden-compare.mjs` was extended with an optional projection argument so O3
can be computed on a baseline projection as well as our own.

### Generic-symbol choice (recorded because both engines need symbols we do not ship)

Our parts use our own bespoke artwork in the app; neither baseline has that
library. Both adapters give every drawn part a **generic rectangular box with
our pin names**:

- **schematizer**: one embedded symbol definition per distinct
  `(kind, pin-name-list)`, named `bw:<kind>_<hash>` (the hash keeps different
  pinouts of the same kind from colliding in `lib_symbols`). Pins are numbered
  1..n in our projection's pin order, named with our pin names. Pins are split
  left/right like our generic box: `ceil(n/2)` on the left, the rest on the
  right, spaced **2.54 mm** (100 mil). Left pins at `x=-7.62 mm` angle 0, right
  pins at `x=+7.62 mm` angle 180; body 10.16 mm wide, height one 2.54 mm grid
  step beyond the tallest pin column; rectangle + pin draw commands embedded.
  Generic boxes, not bespoke art, so area/bends reflect the engines' layout and
  not symbol art differences. Supply nets that our projection draws as ports
  are named by the port text (`GND`, `VCC`, `+9V`, ...) so schematizer can use
  its own power-symbol convention; all other nets are `NET_1..`.
- **tscircuit**: `<chip name=... pinLabels={{1: pinName, ...}} />` for every
  part, with pin labels from our projection pin order. Traces use stable pin
  number selectors (`part.pinN`), avoiding selector ambiguity when a pin name
  starts with a digit or contains underscores. Every net with ≥2 pins gets a
  spanning-chain of `<trace>` elements (all nets, supplies included; the
  adapter uses only `<board>`, `<chip>`, `<trace>`, not tscircuit's
  `NetLabel` component — its multi-label `connectsTo` path produced overlapping
  malformed labels in testing).

### Units and scaling

We scale each engine so its generic pin pitch is our sheet's **18 px** pin
pitch (`PIN_PITCH` in `schematic-projection.js`):

| engine | native unit | scale to sheet px |
|---|---|---|
| schematizer / KiCad | mm (2.54 mm pin pitch) | `18 / 2.54 = 7.086614… px/mm` |
| tscircuit | circuit-json schematic unit; chip pin spacing 0.2 | `18 / 0.2 = 90 px/unit` |

Shapes are translated to a positive sheet with a 20 px margin; `width/height`
are the resulting bounding box. Our own rows use the circuit's projection
directly.

### Net recovery from geometry

`run.mjs` / the converters do not trust an engine's net tags:

- Pins get their `netId` from our circuit (`ref` + pin name/order matched back
  to `projectSchematic`'s symbol pins).
- Wires are grouped into connected components by geometry: shared endpoints,
  endpoint-on-segment T junctions, and collinear overlap. Each component takes
  the netId of the pin(s) it touches; labels and KiCad power symbols also take
  the netId of the pin/wire they touch, or a unique text fallback only after
  geometry fails. A wire component touching no pin gets a unique `UNSET_n`
  surrogate so it cannot silently merge.
- **schematizer**: KiCad power symbols (`power:GND`, `power:VCC`, ...) are
  converted to our port net labels (`port:'gnd'|'vcc'`), matching the role our
  power ports play. Global/local labels become ordinary net labels. KiCad
  instance transform is Y-flip → rotate `-angle` → mirror x/y, the same
  transform schematizer's writer uses; reference-text positions are carried as
  `labelAt`.
- **tscircuit**: `schematic_net_label` records become our net labels
  (`anchor_position` is the connection point, `center` the text position);
  `rail_down` / `rail_up` symbol labels become port labels; `schematic_text`
  supplies reference-text positions as `labelAt`. Wires come from
  `schematic_trace.edges` and junctions from its `junctions` array.

### What is comparable, and what is not (honest reading)

| class | status | why |
|---|---|---|
| `islands`, `brokenPairs`, `crossings` | **structural** — primary comparison | depend only on pins, nets, and drawn copper topology; units cancel after scaling. Listed as `S` in tables. |
| `lonePower`, `railLabels`, `autoNames`, `gndHigh`, `vccLow`, `truncated` | **convention** — report separately | reward our own dialect (ports at pins, rail names, short captions, VCC-top/GND-bottom, generated `N\d+` names). A baseline should not be ranked on a dialect. Some classes are partly structural in effect (e.g. a supply net drawn only as labels), hence we show both. |
| `textOnCopper`, `leaderEndNear`, `textOnText`, `textOnBody` | **approximate / convention** | `scoreSchematic` derives text boxes from OUR renderer's font metrics and symbol-name placement. For baselines we carry actual reference/label text positions where the engine exposes them, with default `anchor:'middle'` and our symbol body box; we do not emit our kind captions for baseline generic boxes, so `truncated` is 0 by construction for baselines and text collisions are indicative only. |
| `bends`, `area` | geometry context | bends are exact after conversion; area depends on the symbol box choice and scaling (shown for context, not as a defect). |
| `defects` | sum of `DEFECT_KEYS` | total in the scorer's own terms; split `S` = islands+brokenPairs+crossings, `C` = remaining convention/approximate classes. The "beats by 3 defects" list gives total gaps and the S/C split so a dialect win is visible. |
| `ms` | wall clock | Sample: schematizer is a CLI subprocess (includes Python startup); tscircuit is a Node subprocess whose `@tscircuit/core` import costs ~10–15 s on this host before any drawing work, dominating small circuits; ours is the in-process `loadSource` (JSON parse + `projectSchematic`) time, shown from `loadMs`. Full batch run: each engine runs in one persistent worker per half-corpus, so per-row `ms` is only that circuit's render + conversion, not the one-time worker import; workers run under `nice -n 15`. Not apples-to-apples; reported as requested. |

### Other limits / tool observations (no upstream posts made)

- schematizer normal-mode routing failures are recorded as error rows (we did
  not pass `--auto-stub` or `--mode labels`, because those change the drawing
  convention being measured). On the sample this happened for
  `arduino-05-arrays/circuit.json`; the exact message is in the error table.
- tscircuit's schematic layout can report net-label collision warnings and
  fall back from routed traces to pairs of net labels for some nets; those
  become `brokenPairs`/`railLabels` honestly in the converted projection.
- Baseline symbols are generic boxes in both engines; our engine uses bespoke
  symbol art. Neither geometry metric scores art style, but crossing/bends
  opportunities differ with symbol size (recorded above).
- The sample used the lite-work `overlay/scratch-gui/examples` tree as it is
  present on this host (HEAD `69049e69…`), verified against all 50 golden
  source sha256s. The 2,547-circuit pinned corpus (if the full run is needed)
  is a separate manifest; totals for any full run are appended below with its
  manifest path.

## Sample results

<!-- SAMPLE_RESULTS_PLACEHOLDER -->

## Review PNGs

<!-- PNG_PLACEHOLDER -->
