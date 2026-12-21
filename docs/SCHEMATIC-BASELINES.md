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
  convention being measured). On the sample this happened on several dense
  circuits and on all three big machines; the exact messages are in the error
  table below.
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

All 53 sample circuits (50 goldens + `pc118-eight-bit-machine`, `pc117-microcoded-machine`, `pc110-the-machine`) have rows — 159 JSONL rows total. Defect column is `total (structural/convention)`; structural = islands + brokenPairs + crossings. O3 is the golden structural match score (mean of agreeing h/v/copper/ports/orient). Time is wall-clock ms of the engine phase.

| circuit | stratum | ours defects | ours ms | schematizer defects | schematizer ms | tscircuit defects | tscircuit ms | O3 ours | O3 schem | O3 tsc |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `01-blink/circuit.arduino-uno.json` | 2 | 0 (0/0) | 238 | 0 (0/0) | 1445 | 1 (1/0) | 12880 | 100% | 70% | 10% |
| `06-active-low-high/circuit.json` | 2 | 0 (0/0) | 303 | 0 (0/0) | 1047 | 0 (0/0) | 12051 | 55% | 65% | 25% |
| `10-motor-speed/circuit.arduino-uno.json` | 2 | 0 (0/0) | 114 | 0 (0/0) | 1014 | 4 (3/1) | 16532 | 80% | 70% | 28% |
| `19-logic-or-gate/circuit-flat.arduino-uno.json` | 2 | 0 (0/0) | 129 | 0 (0/0) | 979 | 1 (1/0) | 12931 | 79% | 83% | 45% |
| `33-inductive-no-flyback/circuit-flat.stc12c5a60s2.json` | 2 | 0 (0/0) | 66 | 0 (0/0) | 1067 | 1 (1/0) | 13933 | 72% | 68% | 27% |
| `38-npn-switch/circuit.json` | 1 | 0 (0/0) | 78 | 0 (0/0) | 1206 | 2 (1/1) | 13140 | 60% | 65% | 35% |
| `47-battery-led/circuit.json` | 1 | 0 (0/0) | 56 | 0 (0/0) | 1250 | 3 (0/3) | 11909 | 57% | 100% | 27% |
| `49-lcd-hello/circuit-flat.arduino-mega.json` | 4 | 0 (0/0) | 504 | 1 (1/0) | 1161 | 4 (4/0) | 11732 | 82% | 76% | 32% |
| `55-oled-hello/circuit.arduino-uno.json` | 4 | 0 (0/0) | 270 | 2 (2/0) | 1147 | 1 (1/0) | 16284 | 66% | 84% | 48% |
| `60-retro-console/circuit-flat.json` | 2 | 1 (1/0) | 16855 | ERR | — | 9 (3/6) | 18516 | 83% | — | 60% |
| `74-ammeter/circuit.json` | 4 | 0 (0/0) | 275 | 2 (2/0) | 2270 | 7 (6/1) | 15852 | 70% | 73% | 39% |
| `arduino-04-read-ascii-string/circuit.json` | 2 | 0 (0/0) | 254 | 5 (5/0) | 1764 | 14 (10/4) | 15604 | 89% | 78% | 60% |
| `arduino-05-arrays/circuit.json` | 3 | 0 (0/0) | 300 | ERR | — | 7 (6/1) | 18750 | 88% | — | 47% |
| `arduino-06-ping/circuit-flat.pico.json` | 2 | 0 (0/0) | 199 | 0 (0/0) | 2006 | 2 (1/1) | 19896 | 58% | 58% | 61% |
| `arduino-sk-p06-light-theremin/circuit-flat.json` | 2 | 0 (0/0) | 73 | 0 (0/0) | 1672 | 1 (1/0) | 21270 | 83% | 78% | 20% |
| `arduino-sk-p11-crystal-ball/circuit.attiny85.json` | 2 | 0 (0/0) | 315 | 0 (0/0) | 2457 | 0 (0/0) | 17204 | 60% | 80% | 27% |
| `disp-sevenseg/circuit.json` | 3 | 0 (0/0) | 110 | 14 (14/0) | 1159 | 6 (6/0) | 15033 | 91% | 79% | 53% |
| `eater6502-blink/circuit.json` | 6 | 1 (1/0) | 22581 | ERR | — | 68 (27/41) | 18319 | 74% | — | 64% |
| `i2c-scanner/circuit.arduino-nano.json` | 4 | 0 (0/0) | 359 | ERR | — | 3 (2/1) | 8126 | 56% | — | 47% |
| `lab-2bit-dac/circuit.json` | 1 | 0 (0/0) | 2383 | ERR | — | 4 (3/1) | 10808 | 58% | — | 43% |
| `lab-amp-horn/circuit.json` | 1 | 0 (0/0) | 129 | 0 (0/0) | 624 | 8 (3/5) | 6213 | 65% | 89% | 48% |
| `lab-applause-meter/circuit.json` | 1 | 1 (1/0) | 1144 | 0 (0/0) | 570 | 8 (3/5) | 8958 | 65% | 92% | 57% |
| `lab-astable-blinker/circuit.json` | 1 | 0 (0/0) | 2199 | 7 (2/5) | 715 | 3 (1/2) | 12329 | 55% | 80% | 60% |
| `lab-battery-threshold/circuit.json` | 1 | 0 (0/0) | 3328 | 3 (0/3) | 1445 | 9 (7/2) | 17334 | 56% | 80% | 44% |
| `lab-ce-vs-follower/circuit.json` | 1 | 1 (1/0) | 2161 | 0 (0/0) | 1431 | 5 (4/1) | 11321 | 54% | 76% | 40% |
| `lab-counter-timer/circuit.json` | 5 | 4 (4/0) | 4497 | ERR | — | 17 (11/6) | 12181 | 70% | — | 59% |
| `lab-lc-oscillator/circuit.json` | 1 | 0 (0/0) | 1877 | 2 (1/1) | 1464 | 1 (0/1) | 14662 | 56% | 75% | 45% |
| `lab-led-light-sensor/circuit.json` | 1 | 0 (0/0) | 1442 | 2 (2/0) | 506 | 2 (2/0) | 12097 | 56% | 86% | 52% |
| `lab-led-threshold/circuit.json` | 1 | 0 (0/0) | 1450 | 2 (1/1) | 1306 | 3 (3/0) | 11811 | 42% | 71% | 43% |
| `lab-liquid-level/circuit.json` | 1 | 0 (0/0) | 1069 | 3 (0/3) | 1677 | 1 (0/1) | 11827 | 63% | 83% | 50% |
| `lab-meter-shunt/circuit.json` | 1 | 0 (0/0) | 1257 | 0 (0/0) | 1262 | 1 (0/1) | 13038 | 50% | 79% | 40% |
| `lab-motor-speed/circuit.json` | 1 | 1 (1/0) | 4249 | 18 (7/11) | 1243 | 14 (8/6) | 17630 | 59% | 74% | 55% |
| `lab-motorboat/circuit.json` | 1 | 1 (1/0) | 5986 | ERR | — | 8 (2/6) | 12100 | 55% | — | 51% |
| `lab-nand-code-lock/circuit.json` | 5 | 2 (2/0) | 3470 | 22 (22/0) | 1790 | 14 (11/3) | 13811 | 71% | 86% | 46% |
| `lab-noise-drum/circuit.json` | 1 | 1 (1/0) | 1531 | 6 (2/4) | 1065 | 8 (2/6) | 15137 | 65% | 72% | 42% |
| `lab-power-matching/circuit.json` | 1 | 0 (0/0) | 503 | 0 (0/0) | 1163 | 2 (0/2) | 10427 | 54% | 98% | 34% |
| `lab-schmitt-clap/circuit.json` | 1 | 3 (3/0) | 3422 | ERR | — | 15 (9/6) | 11527 | 53% | — | 44% |
| `lab-toggle-flip-flop/circuit.json` | 1 | 1 (1/0) | 3868 | 15 (8/7) | 1168 | 5 (3/2) | 12186 | 46% | 77% | 30% |
| `lab-touch-darlington/circuit.json` | 1 | 1 (1/0) | 710 | 1 (1/0) | 1542 | 3 (2/1) | 17519 | 62% | 78% | 59% |
| `lab-touch-paper/circuit.json` | 1 | 0 (0/0) | 1235 | 3 (2/1) | 1323 | 1 (1/0) | 12912 | 50% | 83% | 48% |
| `pc105-instruction-decoder/circuit.json` | 5 | 2 (2/0) | 1888 | ERR | — | 17 (13/4) | 13849 | 77% | — | 65% |
| `pc110-the-machine/circuit.json` |  | 47 (47/0) | 37191 | ERR | — | 259 (167/92) | 32328 | — | — | — |
| `pc114-alu-flags/circuit.json` | 6 | 17 (17/0) | 22225 | ERR | — | 76 (44/32) | 24791 | 62% | — | 65% |
| `pc117-microcoded-machine/circuit.json` |  | 44 (44/0) | 37490 | ERR | — | 218 (155/63) | 45700 | — | — | — |
| `pc118-eight-bit-machine/circuit.json` |  | 78 (75/3) | 23879 | ERR | — | 280 (221/59) | 101171 | — | — | — |
| `pc28-logic-interlock/circuit.json` | 5 | 0 (0/0) | 640 | 0 (0/0) | 2381 | 3 (2/1) | 13420 | 70% | 86% | 65% |
| `pc83-gluecksrad/circuit.json` | 3 | 2 (2/0) | 6681 | ERR | — | 21 (15/6) | 13282 | 74% | — | 55% |
| `pc90-74hc08-and-gate/circuit.json` | 5 | 0 (0/0) | 141 | 2 (2/0) | 855 | 2 (1/1) | 10577 | 70% | 83% | 36% |
| `pc93-nand-is-universal/circuit.json` | 5 | 2 (2/0) | 3271 | 7 (7/0) | 698 | 12 (11/1) | 11883 | 87% | 71% | 52% |
| `pico03-two-tasks/circuit-flat.json` | 2 | 0 (0/0) | 156 | 0 (0/0) | 1211 | 0 (0/0) | 11886 | 87% | 53% | 57% |
| `school-led-people-dog-3aa-220/circuit.json` | 3 | 0 (0/0) | 290 | 2 (0/2) | 999 | 2 (0/2) | 11515 | 58% | 78% | 37% |
| `school-miniorgan-107056/circuit.json` | 1 | 1 (1/0) | 7811 | 11 (4/7) | 1440 | 20 (14/6) | 12856 | 77% | 54% | 54% |
| `z80-bench/circuit.json` | 6 | 3 (3/0) | 8573 | ERR | — | 42 (18/24) | 10318 | 67% | — | 61% |

### Totals

| engine | rows | errors | defect-free | defects | structural | convention | ms total | islands | lonePower | brokenPairs | railLabels | autoNames | crossings | textOnCopper | leaderEndNear | textOnText | textOnBody | truncated | gndHigh | vccLow |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| ours | 53 | 0 | 32 | 214 | 211 | 3 | 241225 | 73 | 0 | 111 | 0 | 0 | 27 | 0 | 3 | 0 | 0 | 0 | 0 | 0 |
| schematizer | 53 | 15 | 17 | 130 | 85 | 45 | 49522 | 0 | 0 | 0 | 0 | 0 | 85 | 30 | 0 | 3 | 12 | 0 | 0 | 0 |
| tscircuit | 53 | 0 | 3 | 1218 | 810 | 408 | 869366 | 400 | 2 | 349 | 11 | 0 | 61 | 233 | 9 | 145 | 8 | 0 | 0 | 0 |

### Engine failures (rows with `error`, never skipped)

| circuit | engine | ms | error (first line) |
|---|---|---:|---|
| `60-retro-console/circuit-flat.json` | schematizer | 1887 | exit 1: schematizer: error: the drawing couldn't be routed (Switchbox routing failure). Try --auto-stub, more --tries, another --seed, or --mode labels. |
| `arduino-05-arrays/circuit.json` | schematizer | 1570 | exit 1: schematizer: error: the drawing couldn't be routed (NET_2 wire runs over pin r2.2 of NET_11). Try --auto-stub, more --tries, another --seed, or --mode labels. |
| `eater6502-blink/circuit.json` | schematizer | 1156 | exit 1: schematizer: error: the drawing couldn't be routed (Switchbox routing failure). Try --auto-stub, more --tries, another --seed, or --mode labels. |
| `i2c-scanner/circuit.arduino-nano.json` | schematizer | 523 | exit 1: schematizer: error: the drawing couldn't be routed (Switchbox routing failure). Try --auto-stub, more --tries, another --seed, or --mode labels. |
| `lab-2bit-dac/circuit.json` | schematizer | 1058 | exit 1: schematizer: error: the drawing couldn't be routed (NET_4 wire runs over pin lm324_13.10 of NET_7). Try --auto-stub, more --tries, another --seed, or --mode labels. |
| `lab-counter-timer/circuit.json` | schematizer | 692 | exit 1: schematizer: error: the drawing couldn't be routed (NET_14 wire runs over pin done.1 of NET_13). Try --auto-stub, more --tries, another --seed, or --mode labels. |
| `lab-motorboat/circuit.json` | schematizer | 1225 | exit 1: schematizer: error: the drawing couldn't be routed (Switchbox routing failure). Try --auto-stub, more --tries, another --seed, or --mode labels. |
| `lab-schmitt-clap/circuit.json` | schematizer | 823 | exit 1: schematizer: error: the drawing couldn't be routed (NET_5 wire runs over pin led.2 of NET_4). Try --auto-stub, more --tries, another --seed, or --mode labels. |
| `pc105-instruction-decoder/circuit.json` | schematizer | 920 | exit 1: schematizer: error: the drawing couldn't be routed (Switchbox routing failure). Try --auto-stub, more --tries, another --seed, or --mode labels. |
| `pc110-the-machine/circuit.json` | schematizer | 1363 | exit 1: schematizer: error: the drawing couldn't be routed (Global routing failure: NET_74). Try --auto-stub, more --tries, another --seed, or --mode labels. |
| `pc114-alu-flags/circuit.json` | schematizer | 1693 | exit 1: schematizer: error: the drawing couldn't be routed (Switchbox routing failure). Try --auto-stub, more --tries, another --seed, or --mode labels. |
| `pc117-microcoded-machine/circuit.json` | schematizer | 1524 | exit 1: schematizer: error: the drawing couldn't be routed (Global routing failure: NET_84). Try --auto-stub, more --tries, another --seed, or --mode labels. |
| `pc118-eight-bit-machine/circuit.json` | schematizer | 2290 | exit 1: schematizer: error: the drawing couldn't be routed (Global routing failure: NET_141). Try --auto-stub, more --tries, another --seed, or --mode labels. |
| `pc83-gluecksrad/circuit.json` | schematizer | 829 | exit 1: schematizer: error: the drawing couldn't be routed (Switchbox routing failure). Try --auto-stub, more --tries, another --seed, or --mode labels. |
| `z80-bench/circuit.json` | schematizer | 805 | exit 1: schematizer: error: the drawing couldn't be routed (Switchbox routing failure). Try --auto-stub, more --tries, another --seed, or --mode labels. |

### Circuits where another engine beats ours by 3 or more defects

Sorted by total-defect gap (ours − baseline). `S gap` / `C gap` split the gap into structural (islands, brokenPairs, crossings) and convention classes.

None.

## Review PNGs

Rendered by `scripts/baselines/render-png.mjs` (SVG → PNG via resvg, 2000 px wide) into `/mnt/storage/schem-baselines/png/` — 29 PNGs.

| circuit | ours | schematizer | tscircuit | golden reference |
|---|---|---|---|---|
| `01-blink.circuit.arduino-uno` | `01-blink.circuit.arduino-uno.ours.png` | `01-blink.circuit.arduino-uno.schematizer.png` | `01-blink.circuit.arduino-uno.tscircuit.png` | `01-blink.circuit.arduino-uno.golden.png` |
| `38-npn-switch.circuit` | `38-npn-switch.circuit.ours.png` | `38-npn-switch.circuit.schematizer.png` | `38-npn-switch.circuit.tscircuit.png` | `38-npn-switch.circuit.golden.png` |
| `55-oled-hello.circuit.arduino-uno` | `55-oled-hello.circuit.arduino-uno.ours.png` | `55-oled-hello.circuit.arduino-uno.schematizer.png` | `55-oled-hello.circuit.arduino-uno.tscircuit.png` | `55-oled-hello.circuit.arduino-uno.golden.png` |
| `disp-sevenseg.circuit` | `disp-sevenseg.circuit.ours.png` | `disp-sevenseg.circuit.schematizer.png` | `disp-sevenseg.circuit.tscircuit.png` | `disp-sevenseg.circuit.golden.png` |
| `pc110-the-machine` | `pc110-the-machine.ours.png` | — (failed to route) | `pc110-the-machine.tscircuit.png` | — (failed to route) |
| `pc117-microcoded-machine` | `pc117-microcoded-machine.ours.png` | — (failed to route) | `pc117-microcoded-machine.tscircuit.png` | — (failed to route) |
| `pc118-eight-bit-machine` | `pc118-eight-bit-machine.ours.png` | — (failed to route) | `pc118-eight-bit-machine.tscircuit.png` | — (failed to route) |
| `pc28-logic-interlock.circuit` | `pc28-logic-interlock.circuit.ours.png` | `pc28-logic-interlock.circuit.schematizer.png` | `pc28-logic-interlock.circuit.tscircuit.png` | `pc28-logic-interlock.circuit.golden.png` |
| `z80-bench.circuit` | `z80-bench.circuit.ours.png` | — (failed to route) | `z80-bench.circuit.tscircuit.png` | `z80-bench.circuit.golden.png` |

The three big machines: schematizer returned a routing error with the fixed seed/options (recorded as `error` rows in the sample JSONL too), so no schematizer PNG exists for them. The six goldens are one per stratum (1: 38-npn-switch, 2: 01-blink, 3: disp-sevenseg, 4: 55-oled-hello, 5: pc28-logic-interlock, 6: z80-bench).

## Orientation / vertical-order follow-up

See [`docs/SCHEMATIC-BASELINES-ORIENT.md`](SCHEMATIC-BASELINES-ORIENT.md) for the O3 orientation and vertical-order analysis requested by the Mac review.
