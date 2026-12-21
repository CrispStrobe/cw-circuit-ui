# Schematic baselines — schematizer and tscircuit against our scorer

Branch: `feat/schematic-baselines` (never merged; for review by the Mac session)

This measures two other schematic engines on OUR circuits with OUR scorer
(`scripts/schematic-readability.mjs`), so we can see where another engine beats
`src/model/schematic-projection.js`. The engines are yardsticks only.

> **Round-1 tscircuit numbers are invalid: untyped input.** Round 1 gave tscircuit only generic `<chip>` symbols and ordinary trace chains for supplies, never its component templates or rail nets. Those columns are kept below for history only; the fair rerun is in the Round 2 section at the end of this file.

## Tools, versions, where they live

- **schematizer** 0.3.0 (devbisme, MIT), Python 3.12, installed in the venv
  `/mnt/volume1/tools/schem-baselines/venv` (`pip install --no-cache-dir schematizer`).
  Compile engine (`_engine.abi3.so`) is used by default. Invoked as a CLI with
  `--tool kicad9 --format kicad --top-name circuit --seed 1 --no-progress`.
  (The `--format svg` path is used only for the review PNGs.)
- **tscircuit** `@tscircuit/core` 0.0.2548 (MIT), Node v24.22.1, installed (round-1 tscircuit numbers are **invalid: untyped input**; see Round 2)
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
2,547 paths) and copied to tmpfs for the batch run. The full run was executed
after the sample because schematizer beat us on O3 orientation on the sample
and on three circuits by one defect. Only circuits the app draws (a non-empty
projection) are listed in the sample table; a missing circuit or an engine
failure is still a row with `error`.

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
  source sha256s. The 2,547-circuit pinned corpus is the separate `sb3-creator`
  `de3c53c8` manifest; its circuits differ from the current lite-work tree for
  some files (12 of the 50 golden source paths had a different sha there), so
  the full-corpus table is not a superset of the sample table.

## Sample results

> Round-1 `tscircuit` columns in this section are **invalid: untyped input**; ignore them and use the Round 2 section.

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

## Full-corpus results

> Round-1 `tscircuit` columns in this section are **invalid: untyped input**; ignore them and use the Round 2 section.

All 2,547 circuits have 3 engine rows (7,641 rows, no skipped circuit). The full run took 12:32:28–12:58:56 UTC (26.5 min) with persistent workers under `nice -n 15`, two half-manifests at a time and one engine phase at a time: ours 9.5 min, schematizer 1 min, tscircuit 16 min. Full native per-circuit intermediates were discarded after conversion to keep shared storage light; full JSONL is `/mnt/storage/schem-baselines/jsonl/full.jsonl` (halves `full-1.jsonl` + `full-2.jsonl`), and sample native outputs remain under `/mnt/storage/schem-baselines/work/`.

No circuit meets the ≥3-defect beat threshold: ours totals 459 defects across 2,547 (2,432 clean), schematizer 2,615 plus 328 routing-error rows, tscircuit 11,471. Three circuits have schematizer one defect fewer than ours (the only positive gaps in either engine): `lab-applause-meter/circuit.json`, `lab-ce-vs-follower/circuit.json`, `lab-static-detector/circuit.json` (ours 1 structural vs 0).

Defect column is `total (structural/convention)`; structural = islands + brokenPairs + crossings. O3 is the golden structural match score (mean of agreeing h/v/copper/ports/orient). Time is wall-clock ms of the engine phase.

| circuit | stratum | ours defects | ours ms | schematizer defects | schematizer ms | tscircuit defects | tscircuit ms | O3 ours | O3 schem | O3 tsc |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `01-blink/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 100 | 0 (0/0) | 109 | 1 (1/0) | 2277 | — | — | — |
| `01-blink/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 60 | 0 (0/0) | 20 | 1 (1/0) | 983 | — | — | — |
| `01-blink/circuit-flat.arduino-uno.json` |  | 0 (0/0) | 74 | 0 (0/0) | 11 | 1 (1/0) | 769 | — | — | — |
| `01-blink/circuit-flat.atmega168p.json` |  | 0 (0/0) | 12 | 0 (0/0) | 10 | 1 (1/0) | 518 | — | — | — |
| `01-blink/circuit-flat.attiny85.json` |  | 0 (0/0) | 16 | 0 (0/0) | 4 | 1 (1/0) | 1028 | — | — | — |
| `01-blink/circuit-flat.attiny88.json` |  | 0 (0/0) | 12 | 0 (0/0) | 12 | 1 (1/0) | 580 | — | — | — |
| `01-blink/circuit-flat.pico.json` |  | 0 (0/0) | 16 | 0 (0/0) | 4 | 1 (1/0) | 909 | — | — | — |
| `01-blink/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 39 | 0 (0/0) | 17 | 0 (0/0) | 633 | — | — | — |
| `01-blink/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 26 | 0 (0/0) | 14 | 0 (0/0) | 624 | — | — | — |
| `01-blink/circuit-flat.stc89c52rc.json` |  | 0 (0/0) | 7 | 0 (0/0) | 7 | 0 (0/0) | 437 | — | — | — |
| `01-blink/circuit.arduino-mega.json` |  | 0 (0/0) | 26 | 0 (0/0) | 14 | 1 (1/0) | 700 | — | — | — |
| `01-blink/circuit.arduino-nano.json` |  | 0 (0/0) | 19 | 0 (0/0) | 14 | 1 (1/0) | 1371 | — | — | — |
| `01-blink/circuit.arduino-uno.json` | 2 | 0 (0/0) | 20 | 0 (0/0) | 12 | 1 (1/0) | 1317 | — | — | — |
| `01-blink/circuit.atmega168p.json` |  | 0 (0/0) | 20 | 0 (0/0) | 7 | 1 (1/0) | 514 | — | — | — |
| `01-blink/circuit.attiny85.json` |  | 0 (0/0) | 19 | 0 (0/0) | 8 | 1 (1/0) | 354 | — | — | — |
| `01-blink/circuit.attiny88.json` |  | 0 (0/0) | 19 | 0 (0/0) | 7 | 2 (1/1) | 350 | — | — | — |
| `01-blink/circuit.pico.json` |  | 0 (0/0) | 23 | 0 (0/0) | 18 | 1 (1/0) | 386 | — | — | — |
| `01-blink/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 9 | 0 (0/0) | 14 | 0 (0/0) | 466 | — | — | — |
| `01-blink/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 17 | 0 (0/0) | 9 | 0 (0/0) | 457 | — | — | — |
| `01-blink/circuit.stc89c52rc.json` |  | 0 (0/0) | 22 | 0 (0/0) | 8 | 0 (0/0) | 424 | — | — | — |
| `01-blink/circuit.stm32f030.json` |  | 0 (0/0) | 21 | 0 (0/0) | 6 | 1 (1/0) | 409 | — | — | — |
| `02-dimmer/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 24 | 1 (1/0) | 10 | 4 (3/1) | 411 | — | — | — |
| `02-dimmer/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 15 | 1 (1/0) | 8 | 3 (2/1) | 358 | — | — | — |
| `02-dimmer/circuit-flat.arduino-uno.json` |  | 0 (0/0) | 10 | 1 (1/0) | 7 | 4 (3/1) | 755 | — | — | — |
| `02-dimmer/circuit-flat.atmega168p.json` |  | 0 (0/0) | 8 | 1 (1/0) | 6 | 4 (3/1) | 651 | — | — | — |
| `02-dimmer/circuit-flat.pico.json` |  | 0 (0/0) | 5 | 1 (1/0) | 12 | 3 (2/1) | 610 | — | — | — |
| `02-dimmer/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 13 | 0 (0/0) | 10 | 0 (0/0) | 1658 | — | — | — |
| `02-dimmer/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 12 | 0 (0/0) | 7 | 2 (2/0) | 755 | — | — | — |
| `02-dimmer/circuit.arduino-mega.json` |  | 0 (0/0) | 6 | 1 (1/0) | 16 | 4 (3/1) | 897 | — | — | — |
| `02-dimmer/circuit.arduino-nano.json` |  | 0 (0/0) | 11 | 1 (1/0) | 18 | 3 (2/1) | 374 | — | — | — |
| `02-dimmer/circuit.arduino-uno.json` |  | 0 (0/0) | 8 | 1 (1/0) | 8 | 4 (3/1) | 334 | — | — | — |
| `02-dimmer/circuit.atmega168p.json` |  | 0 (0/0) | 8 | 1 (1/0) | 18 | 4 (3/1) | 355 | — | — | — |
| `02-dimmer/circuit.attiny85.json` |  | 0 (0/0) | 19 | 1 (1/0) | 23 | 3 (2/1) | 390 | — | — | — |
| `02-dimmer/circuit.attiny88.json` |  | 0 (0/0) | 14 | 0 (0/0) | 10 | 5 (4/1) | 513 | — | — | — |
| `02-dimmer/circuit.pico.json` |  | 0 (0/0) | 9 | 1 (1/0) | 15 | 3 (2/1) | 412 | — | — | — |
| `02-dimmer/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 36 | 0 (0/0) | 17 | 0 (0/0) | 372 | — | — | — |
| `02-dimmer/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 19 | 0 (0/0) | 10 | 2 (1/1) | 312 | — | — | — |
| `02-dimmer/circuit.stm32f030.json` |  | 0 (0/0) | 17 | 1 (1/0) | 13 | 4 (3/1) | 390 | — | — | — |
| `03-night-light/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 16 | 0 (0/0) | 11 | 1 (0/1) | 483 | — | — | — |
| `03-night-light/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 11 | 0 (0/0) | 16 | 0 (0/0) | 322 | — | — | — |
| `03-night-light/circuit-flat.arduino-uno.json` |  | 0 (0/0) | 17 | 0 (0/0) | 19 | 1 (0/1) | 479 | — | — | — |
| `03-night-light/circuit-flat.atmega168p.json` |  | 0 (0/0) | 23 | 0 (0/0) | 26 | 1 (0/1) | 629 | — | — | — |
| `03-night-light/circuit-flat.pico.json` |  | 0 (0/0) | 8 | 0 (0/0) | 10 | 0 (0/0) | 444 | — | — | — |
| `03-night-light/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 22 | 0 (0/0) | 17 | 0 (0/0) | 422 | — | — | — |
| `03-night-light/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 6 | 0 (0/0) | 8 | 0 (0/0) | 282 | — | — | — |
| `03-night-light/circuit.arduino-mega.json` |  | 0 (0/0) | 18 | 0 (0/0) | 17 | 1 (0/1) | 373 | — | — | — |
| `03-night-light/circuit.arduino-nano.json` |  | 0 (0/0) | 32 | 0 (0/0) | 19 | 0 (0/0) | 418 | — | — | — |
| `03-night-light/circuit.arduino-uno.json` |  | 0 (0/0) | 16 | 0 (0/0) | 18 | 1 (0/1) | 341 | — | — | — |
| `03-night-light/circuit.atmega168p.json` |  | 0 (0/0) | 18 | 0 (0/0) | 16 | 1 (0/1) | 343 | — | — | — |
| `03-night-light/circuit.attiny85.json` |  | 0 (0/0) | 10 | 0 (0/0) | 13 | 0 (0/0) | 301 | — | — | — |
| `03-night-light/circuit.attiny88.json` |  | 0 (0/0) | 18 | 0 (0/0) | 13 | 0 (0/0) | 311 | — | — | — |
| `03-night-light/circuit.pico.json` |  | 0 (0/0) | 24 | 0 (0/0) | 8 | 0 (0/0) | 441 | — | — | — |
| `03-night-light/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 20 | 0 (0/0) | 6 | 0 (0/0) | 339 | — | — | — |
| `03-night-light/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 28 | 0 (0/0) | 8 | 0 (0/0) | 315 | — | — | — |
| `03-night-light/circuit.stm32f030.json` |  | 0 (0/0) | 11 | 0 (0/0) | 10 | 1 (0/1) | 338 | — | — | — |
| `04-thermostat/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 25 | 0 (0/0) | 9 | 3 (1/2) | 316 | — | — | — |
| `04-thermostat/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 26 | 0 (0/0) | 16 | 1 (1/0) | 546 | — | — | — |
| `04-thermostat/circuit-flat.arduino-uno.json` |  | 0 (0/0) | 12 | 0 (0/0) | 16 | 3 (1/2) | 496 | — | — | — |
| `04-thermostat/circuit-flat.atmega168p.json` |  | 0 (0/0) | 12 | 0 (0/0) | 18 | 3 (1/2) | 367 | — | — | — |
| `04-thermostat/circuit-flat.pico.json` |  | 0 (0/0) | 8 | 0 (0/0) | 17 | 1 (1/0) | 365 | — | — | — |
| `04-thermostat/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 17 | 0 (0/0) | 10 | 0 (0/0) | 376 | — | — | — |
| `04-thermostat/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 30 | 0 (0/0) | 9 | 0 (0/0) | 348 | — | — | — |
| `04-thermostat/circuit.arduino-mega.json` |  | 0 (0/0) | 15 | 0 (0/0) | 19 | 3 (1/2) | 338 | — | — | — |
| `04-thermostat/circuit.arduino-nano.json` |  | 0 (0/0) | 13 | 0 (0/0) | 10 | 1 (1/0) | 292 | — | — | — |
| `04-thermostat/circuit.arduino-uno.json` |  | 0 (0/0) | 7 | 0 (0/0) | 12 | 3 (1/2) | 294 | — | — | — |
| `04-thermostat/circuit.atmega168p.json` |  | 0 (0/0) | 5 | 0 (0/0) | 10 | 3 (1/2) | 305 | — | — | — |
| `04-thermostat/circuit.attiny85.json` |  | 0 (0/0) | 9 | 0 (0/0) | 14 | 1 (1/0) | 345 | — | — | — |
| `04-thermostat/circuit.attiny88.json` |  | 0 (0/0) | 28 | 0 (0/0) | 12 | 1 (1/0) | 480 | — | — | — |
| `04-thermostat/circuit.pico.json` |  | 0 (0/0) | 29 | 0 (0/0) | 9 | 1 (1/0) | 328 | — | — | — |
| `04-thermostat/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 17 | 0 (0/0) | 7 | 0 (0/0) | 290 | — | — | — |
| `04-thermostat/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 26 | 0 (0/0) | 9 | 0 (0/0) | 322 | — | — | — |
| `04-thermostat/circuit.stm32f030.json` |  | 0 (0/0) | 22 | 0 (0/0) | 21 | 4 (1/3) | 552 | — | — | — |
| `05-counter/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 5 | 0 (0/0) | 26 | 1 (1/0) | 388 | — | — | — |
| `05-counter/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 17 | 0 (0/0) | 17 | 1 (0/1) | 327 | — | — | — |
| `05-counter/circuit-flat.arduino-uno.json` |  | 0 (0/0) | 6 | 0 (0/0) | 15 | 1 (1/0) | 427 | — | — | — |
| `05-counter/circuit-flat.atmega168p.json` |  | 0 (0/0) | 16 | 0 (0/0) | 12 | 1 (1/0) | 351 | — | — | — |
| `05-counter/circuit-flat.attiny85.json` |  | 0 (0/0) | 8 | 0 (0/0) | 15 | 2 (1/1) | 513 | — | — | — |
| `05-counter/circuit-flat.attiny88.json` |  | 0 (0/0) | 7 | 0 (0/0) | 21 | 1 (1/0) | 267 | — | — | — |
| `05-counter/circuit-flat.pico.json` |  | 0 (0/0) | 10 | 0 (0/0) | 16 | 1 (0/1) | 274 | — | — | — |
| `05-counter/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 10 | 0 (0/0) | 11 | 0 (0/0) | 356 | — | — | — |
| `05-counter/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 5 | 0 (0/0) | 13 | 0 (0/0) | 480 | — | — | — |
| `05-counter/circuit-flat.stc89c52rc.json` |  | 0 (0/0) | 14 | 0 (0/0) | 7 | 0 (0/0) | 491 | — | — | — |
| `05-counter/circuit.arduino-mega.json` |  | 0 (0/0) | 22 | 0 (0/0) | 15 | 1 (1/0) | 357 | — | — | — |
| `05-counter/circuit.arduino-nano.json` |  | 0 (0/0) | 19 | 0 (0/0) | 14 | 1 (0/1) | 258 | — | — | — |
| `05-counter/circuit.arduino-uno.json` |  | 0 (0/0) | 6 | 0 (0/0) | 21 | 1 (1/0) | 329 | — | — | — |
| `05-counter/circuit.atmega168p.json` |  | 0 (0/0) | 15 | 0 (0/0) | 8 | 1 (1/0) | 315 | — | — | — |
| `05-counter/circuit.attiny85.json` |  | 0 (0/0) | 32 | 0 (0/0) | 5 | 2 (1/1) | 623 | — | — | — |
| `05-counter/circuit.attiny88.json` |  | 0 (0/0) | 24 | 0 (0/0) | 22 | 2 (1/1) | 407 | — | — | — |
| `05-counter/circuit.pico.json` |  | 0 (0/0) | 15 | 0 (0/0) | 7 | 1 (0/1) | 354 | — | — | — |
| `05-counter/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 8 | 0 (0/0) | 10 | 0 (0/0) | 364 | — | — | — |
| `05-counter/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 13 | 0 (0/0) | 8 | 0 (0/0) | 411 | — | — | — |
| `05-counter/circuit.stc89c52rc.json` |  | 0 (0/0) | 34 | 0 (0/0) | 8 | 0 (0/0) | 253 | — | — | — |
| `05-counter/circuit.stm32f030.json` |  | 0 (0/0) | 33 | 0 (0/0) | 13 | 1 (1/0) | 445 | — | — | — |
| `06-active-low-high/circuit-flat.json` |  | 0 (0/0) | 41 | 0 (0/0) | 7 | 0 (0/0) | 315 | — | — | — |
| `06-active-low-high/circuit.json` | 2 | 0 (0/0) | 22 | 0 (0/0) | 7 | 0 (0/0) | 331 | — | — | — |
| `07-buzzer-siren/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 7 | 0 (0/0) | 4 | 0 (0/0) | 258 | — | — | — |
| `07-buzzer-siren/circuit.arduino-mega.json` |  | 0 (0/0) | 7 | 0 (0/0) | 5 | 0 (0/0) | 364 | — | — | — |
| `07-buzzer-siren/circuit.arduino-nano.json` |  | 0 (0/0) | 7 | 0 (0/0) | 7 | 1 (1/0) | 236 | — | — | — |
| `07-buzzer-siren/circuit.arduino-uno.json` |  | 0 (0/0) | 5 | 0 (0/0) | 6 | 0 (0/0) | 294 | — | — | — |
| `07-buzzer-siren/circuit.atmega168p.json` |  | 0 (0/0) | 3 | 0 (0/0) | 8 | 0 (0/0) | 233 | — | — | — |
| `07-buzzer-siren/circuit.attiny85.json` |  | 0 (0/0) | 7 | 0 (0/0) | 10 | 1 (1/0) | 328 | — | — | — |
| `07-buzzer-siren/circuit.attiny88.json` |  | 0 (0/0) | 16 | 0 (0/0) | 4 | 1 (0/1) | 254 | — | — | — |
| `07-buzzer-siren/circuit.pico.json` |  | 0 (0/0) | 5 | 0 (0/0) | 6 | 1 (1/0) | 831 | — | — | — |
| `07-buzzer-siren/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 5 | 0 (0/0) | 6 | 0 (0/0) | 379 | — | — | — |
| `07-buzzer-siren/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 20 | 0 (0/0) | 5 | 0 (0/0) | 401 | — | — | — |
| `07-buzzer-siren/circuit.stc89c52rc.json` |  | 0 (0/0) | 7 | 0 (0/0) | 30 | 0 (0/0) | 312 | — | — | — |
| `07-buzzer-siren/circuit.stm32f030.json` |  | 0 (0/0) | 3 | 0 (0/0) | 15 | 0 (0/0) | 260 | — | — | — |
| `08-led-chaser-595/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 69 | ERR | — | 31 (25/6) | 875 | — | — | — |
| `08-led-chaser-595/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 60 | ERR | — | 20 (16/4) | 793 | — | — | — |
| `08-led-chaser-595/circuit-flat.arduino-uno.json` |  | 0 (0/0) | 41 | ERR | — | 20 (16/4) | 614 | — | — | — |
| `08-led-chaser-595/circuit-flat.atmega168p.json` |  | 0 (0/0) | 38 | ERR | — | 20 (16/4) | 689 | — | — | — |
| `08-led-chaser-595/circuit-flat.attiny85.json` |  | 0 (0/0) | 31 | ERR | — | 35 (30/5) | 653 | — | — | — |
| `08-led-chaser-595/circuit-flat.attiny88.json` |  | 0 (0/0) | 34 | ERR | — | 18 (14/4) | 689 | — | — | — |
| `08-led-chaser-595/circuit-flat.pico.json` |  | 0 (0/0) | 29 | ERR | — | 19 (16/3) | 1029 | — | — | — |
| `08-led-chaser-595/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 35 | ERR | — | 19 (17/2) | 656 | — | — | — |
| `08-led-chaser-595/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 22 | ERR | — | 25 (22/3) | 605 | — | — | — |
| `08-led-chaser-595/circuit-flat.stc89c52rc.json` |  | 0 (0/0) | 23 | ERR | — | 18 (18/0) | 805 | — | — | — |
| `08-led-chaser-595/circuit.arduino-mega.json` |  | 0 (0/0) | 32 | ERR | — | 30 (26/4) | 822 | — | — | — |
| `08-led-chaser-595/circuit.arduino-nano.json` |  | 0 (0/0) | 22 | ERR | — | 20 (16/4) | 629 | — | — | — |
| `08-led-chaser-595/circuit.arduino-uno.json` |  | 0 (0/0) | 29 | ERR | — | 30 (26/4) | 631 | — | — | — |
| `08-led-chaser-595/circuit.atmega168p.json` |  | 0 (0/0) | 40 | ERR | — | 30 (26/4) | 596 | — | — | — |
| `08-led-chaser-595/circuit.attiny85.json` |  | 0 (0/0) | 28 | ERR | — | 35 (30/5) | 574 | — | — | — |
| `08-led-chaser-595/circuit.attiny88.json` |  | 0 (0/0) | 26 | ERR | — | 12 (11/1) | 634 | — | — | — |
| `08-led-chaser-595/circuit.pico.json` |  | 0 (0/0) | 38 | ERR | — | 20 (17/3) | 775 | — | — | — |
| `08-led-chaser-595/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 27 | ERR | — | 19 (17/2) | 731 | — | — | — |
| `08-led-chaser-595/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 51 | ERR | — | 25 (22/3) | 521 | — | — | — |
| `08-led-chaser-595/circuit.stc89c52rc.json` |  | 0 (0/0) | 30 | ERR | — | 18 (18/0) | 487 | — | — | — |
| `08-led-chaser-595/circuit.stm32f030.json` |  | 0 (0/0) | 26 | 17 (12/5) | 59 | 16 (10/6) | 616 | — | — | — |
| `09-relay-clicker/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 46 | 1 (1/0) | 19 | 2 (1/1) | 342 | — | — | — |
| `09-relay-clicker/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 28 | 1 (1/0) | 16 | 3 (2/1) | 325 | — | — | — |
| `09-relay-clicker/circuit-flat.arduino-uno.json` |  | 0 (0/0) | 32 | 1 (1/0) | 30 | 2 (1/1) | 344 | — | — | — |
| `09-relay-clicker/circuit-flat.atmega168p.json` |  | 0 (0/0) | 15 | 1 (1/0) | 20 | 2 (1/1) | 678 | — | — | — |
| `09-relay-clicker/circuit-flat.attiny85.json` |  | 0 (0/0) | 29 | 1 (1/0) | 29 | 3 (2/1) | 385 | — | — | — |
| `09-relay-clicker/circuit-flat.attiny88.json` |  | 0 (0/0) | 33 | 0 (0/0) | 18 | 4 (4/0) | 305 | — | — | — |
| `09-relay-clicker/circuit-flat.pico.json` |  | 0 (0/0) | 18 | 1 (1/0) | 16 | 4 (2/2) | 329 | — | — | — |
| `09-relay-clicker/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 23 | 1 (1/0) | 40 | 1 (0/1) | 297 | — | — | — |
| `09-relay-clicker/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 28 | 1 (1/0) | 19 | 0 (0/0) | 303 | — | — | — |
| `09-relay-clicker/circuit-flat.stc89c52rc.json` |  | 0 (0/0) | 33 | 1 (1/0) | 22 | 1 (0/1) | 303 | — | — | — |
| `09-relay-clicker/circuit.arduino-mega.json` |  | 0 (0/0) | 35 | 1 (1/0) | 29 | 2 (1/1) | 327 | — | — | — |
| `09-relay-clicker/circuit.arduino-nano.json` |  | 0 (0/0) | 28 | 1 (1/0) | 29 | 3 (2/1) | 318 | — | — | — |
| `09-relay-clicker/circuit.arduino-uno.json` |  | 0 (0/0) | 42 | 1 (1/0) | 11 | 2 (1/1) | 283 | — | — | — |
| `09-relay-clicker/circuit.atmega168p.json` |  | 0 (0/0) | 31 | 1 (1/0) | 15 | 2 (1/1) | 323 | — | — | — |
| `09-relay-clicker/circuit.attiny85.json` |  | 0 (0/0) | 33 | 1 (1/0) | 10 | 3 (2/1) | 319 | — | — | — |
| `09-relay-clicker/circuit.attiny88.json` |  | 0 (0/0) | 30 | 0 (0/0) | 20 | 2 (2/0) | 322 | — | — | — |
| `09-relay-clicker/circuit.pico.json` |  | 0 (0/0) | 80 | 1 (1/0) | 26 | 4 (2/2) | 406 | — | — | — |
| `09-relay-clicker/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 51 | 1 (1/0) | 23 | 1 (0/1) | 368 | — | — | — |
| `09-relay-clicker/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 34 | 1 (1/0) | 18 | 0 (0/0) | 550 | — | — | — |
| `09-relay-clicker/circuit.stc89c52rc.json` |  | 0 (0/0) | 59 | 1 (1/0) | 8 | 1 (0/1) | 435 | — | — | — |
| `09-relay-clicker/circuit.stm32f030.json` |  | 0 (0/0) | 55 | 1 (1/0) | 9 | 4 (2/2) | 430 | — | — | — |
| `10-motor-speed/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 27 | 0 (0/0) | 34 | 4 (3/1) | 335 | — | — | — |
| `10-motor-speed/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 14 | 0 (0/0) | 28 | 2 (2/0) | 1303 | — | — | — |
| `10-motor-speed/circuit-flat.arduino-uno.json` |  | 0 (0/0) | 10 | 0 (0/0) | 17 | 4 (3/1) | 556 | — | — | — |
| `10-motor-speed/circuit-flat.atmega168p.json` |  | 0 (0/0) | 13 | 0 (0/0) | 13 | 4 (3/1) | 516 | — | — | — |
| `10-motor-speed/circuit-flat.pico.json` |  | 0 (0/0) | 21 | 0 (0/0) | 16 | 4 (2/2) | 388 | — | — | — |
| `10-motor-speed/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 10 | 0 (0/0) | 12 | 3 (3/0) | 564 | — | — | — |
| `10-motor-speed/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 16 | 1 (0/1) | 7 | 1 (0/1) | 422 | — | — | — |
| `10-motor-speed/circuit.arduino-mega.json` |  | 0 (0/0) | 12 | 0 (0/0) | 11 | 4 (3/1) | 433 | — | — | — |
| `10-motor-speed/circuit.arduino-nano.json` |  | 0 (0/0) | 11 | 0 (0/0) | 15 | 2 (2/0) | 361 | — | — | — |
| `10-motor-speed/circuit.arduino-uno.json` | 2 | 0 (0/0) | 16 | 0 (0/0) | 10 | 4 (3/1) | 553 | — | — | — |
| `10-motor-speed/circuit.atmega168p.json` |  | 0 (0/0) | 10 | 0 (0/0) | 19 | 4 (3/1) | 481 | — | — | — |
| `10-motor-speed/circuit.attiny85.json` |  | 0 (0/0) | 11 | 0 (0/0) | 22 | 2 (2/0) | 448 | — | — | — |
| `10-motor-speed/circuit.attiny88.json` |  | 0 (0/0) | 22 | 0 (0/0) | 13 | 3 (3/0) | 461 | — | — | — |
| `10-motor-speed/circuit.pico.json` |  | 0 (0/0) | 30 | 0 (0/0) | 17 | 4 (2/2) | 370 | — | — | — |
| `10-motor-speed/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 22 | 0 (0/0) | 9 | 3 (3/0) | 762 | — | — | — |
| `10-motor-speed/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 23 | 1 (0/1) | 10 | 0 (0/0) | 437 | — | — | — |
| `10-motor-speed/circuit.stm32f030.json` |  | 0 (0/0) | 19 | 1 (0/1) | 13 | 4 (3/1) | 434 | — | — | — |
| `11-toggle-button/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 4 | 0 (0/0) | 16 | 1 (1/0) | 449 | — | — | — |
| `11-toggle-button/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 4 | 0 (0/0) | 24 | 1 (0/1) | 409 | — | — | — |
| `11-toggle-button/circuit-flat.arduino-uno.json` |  | 0 (0/0) | 9 | 0 (0/0) | 14 | 1 (1/0) | 342 | — | — | — |
| `11-toggle-button/circuit-flat.atmega168p.json` |  | 0 (0/0) | 13 | 0 (0/0) | 6 | 1 (1/0) | 309 | — | — | — |
| `11-toggle-button/circuit-flat.attiny85.json` |  | 0 (0/0) | 12 | 0 (0/0) | 11 | 2 (1/1) | 313 | — | — | — |
| `11-toggle-button/circuit-flat.attiny88.json` |  | 0 (0/0) | 6 | 0 (0/0) | 10 | 1 (1/0) | 294 | — | — | — |
| `11-toggle-button/circuit-flat.pico.json` |  | 0 (0/0) | 12 | 0 (0/0) | 17 | 1 (0/1) | 371 | — | — | — |
| `11-toggle-button/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 8 | 0 (0/0) | 20 | 0 (0/0) | 364 | — | — | — |
| `11-toggle-button/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 24 | 0 (0/0) | 10 | 0 (0/0) | 270 | — | — | — |
| `11-toggle-button/circuit-flat.stc89c52rc.json` |  | 0 (0/0) | 12 | 0 (0/0) | 16 | 0 (0/0) | 319 | — | — | — |
| `11-toggle-button/circuit.arduino-mega.json` |  | 0 (0/0) | 12 | 0 (0/0) | 7 | 1 (1/0) | 364 | — | — | — |
| `11-toggle-button/circuit.arduino-nano.json` |  | 0 (0/0) | 27 | 0 (0/0) | 6 | 1 (0/1) | 530 | — | — | — |
| `11-toggle-button/circuit.arduino-uno.json` |  | 0 (0/0) | 15 | 0 (0/0) | 11 | 1 (1/0) | 354 | — | — | — |
| `11-toggle-button/circuit.atmega168p.json` |  | 0 (0/0) | 6 | 0 (0/0) | 19 | 1 (1/0) | 361 | — | — | — |
| `11-toggle-button/circuit.attiny85.json` |  | 0 (0/0) | 13 | 0 (0/0) | 10 | 2 (1/1) | 782 | — | — | — |
| `11-toggle-button/circuit.attiny88.json` |  | 0 (0/0) | 16 | 0 (0/0) | 9 | 2 (1/1) | 661 | — | — | — |
| `11-toggle-button/circuit.pico.json` |  | 0 (0/0) | 26 | 0 (0/0) | 10 | 1 (0/1) | 519 | — | — | — |
| `11-toggle-button/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 45 | 0 (0/0) | 19 | 0 (0/0) | 382 | — | — | — |
| `11-toggle-button/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 16 | 0 (0/0) | 12 | 0 (0/0) | 434 | — | — | — |
| `11-toggle-button/circuit.stc89c52rc.json` |  | 0 (0/0) | 54 | 0 (0/0) | 7 | 0 (0/0) | 327 | — | — | — |
| `11-toggle-button/circuit.stm32f030.json` |  | 0 (0/0) | 14 | 0 (0/0) | 22 | 1 (1/0) | 414 | — | — | — |
| `12-dual-blink/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 21 | 0 (0/0) | 15 | 4 (4/0) | 378 | — | — | — |
| `12-dual-blink/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 66 | 0 (0/0) | 22 | 3 (2/1) | 359 | — | — | — |
| `12-dual-blink/circuit-flat.arduino-uno.json` |  | 0 (0/0) | 4 | 0 (0/0) | 12 | 4 (4/0) | 354 | — | — | — |
| `12-dual-blink/circuit-flat.atmega168p.json` |  | 0 (0/0) | 9 | 0 (0/0) | 14 | 4 (4/0) | 353 | — | — | — |
| `12-dual-blink/circuit-flat.attiny85.json` |  | 0 (0/0) | 5 | 0 (0/0) | 11 | 3 (2/1) | 321 | — | — | — |
| `12-dual-blink/circuit-flat.attiny88.json` |  | 0 (0/0) | 20 | 0 (0/0) | 13 | 2 (2/0) | 298 | — | — | — |
| `12-dual-blink/circuit-flat.pico.json` |  | 0 (0/0) | 13 | 0 (0/0) | 5 | 3 (2/1) | 352 | — | — | — |
| `12-dual-blink/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 12 | 0 (0/0) | 6 | 0 (0/0) | 289 | — | — | — |
| `12-dual-blink/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 13 | 0 (0/0) | 15 | 0 (0/0) | 452 | — | — | — |
| `12-dual-blink/circuit-flat.stc89c52rc.json` |  | 0 (0/0) | 13 | 0 (0/0) | 5 | 0 (0/0) | 317 | — | — | — |
| `12-dual-blink/circuit.arduino-mega.json` |  | 0 (0/0) | 5 | 0 (0/0) | 7 | 4 (4/0) | 525 | — | — | — |
| `12-dual-blink/circuit.arduino-nano.json` |  | 0 (0/0) | 7 | 0 (0/0) | 17 | 3 (2/1) | 389 | — | — | — |
| `12-dual-blink/circuit.arduino-uno.json` |  | 0 (0/0) | 8 | 0 (0/0) | 16 | 4 (4/0) | 319 | — | — | — |
| `12-dual-blink/circuit.atmega168p.json` |  | 0 (0/0) | 20 | 0 (0/0) | 9 | 4 (4/0) | 371 | — | — | — |
| `12-dual-blink/circuit.attiny85.json` |  | 0 (0/0) | 40 | 0 (0/0) | 13 | 3 (2/1) | 380 | — | — | — |
| `12-dual-blink/circuit.attiny88.json` |  | 0 (0/0) | 11 | 0 (0/0) | 12 | 3 (3/0) | 378 | — | — | — |
| `12-dual-blink/circuit.pico.json` |  | 0 (0/0) | 28 | 0 (0/0) | 17 | 3 (2/1) | 328 | — | — | — |
| `12-dual-blink/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 29 | 0 (0/0) | 7 | 0 (0/0) | 331 | — | — | — |
| `12-dual-blink/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 29 | 0 (0/0) | 10 | 0 (0/0) | 390 | — | — | — |
| `12-dual-blink/circuit.stc89c52rc.json` |  | 0 (0/0) | 12 | 0 (0/0) | 10 | 0 (0/0) | 286 | — | — | — |
| `12-dual-blink/circuit.stm32f030.json` |  | 0 (0/0) | 22 | 0 (0/0) | 16 | 4 (4/0) | 337 | — | — | — |
| `13-sos-morse/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 4 | 0 (0/0) | 11 | 1 (1/0) | 381 | — | — | — |
| `13-sos-morse/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 4 | 0 (0/0) | 7 | 1 (1/0) | 350 | — | — | — |
| `13-sos-morse/circuit-flat.arduino-uno.json` |  | 0 (0/0) | 12 | 0 (0/0) | 6 | 1 (1/0) | 635 | — | — | — |
| `13-sos-morse/circuit-flat.atmega168p.json` |  | 0 (0/0) | 5 | 0 (0/0) | 13 | 1 (1/0) | 425 | — | — | — |
| `13-sos-morse/circuit-flat.attiny85.json` |  | 0 (0/0) | 3 | 0 (0/0) | 10 | 1 (1/0) | 373 | — | — | — |
| `13-sos-morse/circuit-flat.attiny88.json` |  | 0 (0/0) | 17 | 0 (0/0) | 9 | 1 (1/0) | 815 | — | — | — |
| `13-sos-morse/circuit-flat.pico.json` |  | 0 (0/0) | 11 | 0 (0/0) | 4 | 1 (1/0) | 638 | — | — | — |
| `13-sos-morse/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 5 | 0 (0/0) | 10 | 0 (0/0) | 409 | — | — | — |
| `13-sos-morse/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 11 | 0 (0/0) | 13 | 0 (0/0) | 314 | — | — | — |
| `13-sos-morse/circuit-flat.stc89c52rc.json` |  | 0 (0/0) | 10 | 0 (0/0) | 13 | 0 (0/0) | 274 | — | — | — |
| `13-sos-morse/circuit.arduino-mega.json` |  | 0 (0/0) | 23 | 0 (0/0) | 8 | 1 (1/0) | 418 | — | — | — |
| `13-sos-morse/circuit.arduino-nano.json` |  | 0 (0/0) | 16 | 0 (0/0) | 5 | 1 (1/0) | 308 | — | — | — |
| `13-sos-morse/circuit.arduino-uno.json` |  | 0 (0/0) | 8 | 0 (0/0) | 11 | 1 (1/0) | 322 | — | — | — |
| `13-sos-morse/circuit.atmega168p.json` |  | 0 (0/0) | 6 | 0 (0/0) | 8 | 1 (1/0) | 303 | — | — | — |
| `13-sos-morse/circuit.attiny85.json` |  | 0 (0/0) | 3 | 0 (0/0) | 8 | 1 (1/0) | 392 | — | — | — |
| `13-sos-morse/circuit.attiny88.json` |  | 0 (0/0) | 6 | 0 (0/0) | 13 | 2 (1/1) | 320 | — | — | — |
| `13-sos-morse/circuit.pico.json` |  | 0 (0/0) | 30 | 0 (0/0) | 15 | 1 (1/0) | 460 | — | — | — |
| `13-sos-morse/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 46 | 0 (0/0) | 13 | 0 (0/0) | 344 | — | — | — |
| `13-sos-morse/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 18 | 0 (0/0) | 4 | 0 (0/0) | 342 | — | — | — |
| `13-sos-morse/circuit.stc89c52rc.json` |  | 0 (0/0) | 19 | 0 (0/0) | 8 | 0 (0/0) | 337 | — | — | — |
| `13-sos-morse/circuit.stm32f030.json` |  | 0 (0/0) | 14 | 0 (0/0) | 7 | 1 (1/0) | 414 | — | — | — |
| `14-traffic-light/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 24 | 0 (0/0) | 14 | 7 (5/2) | 433 | — | — | — |
| `14-traffic-light/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 20 | 0 (0/0) | 15 | 5 (5/0) | 666 | — | — | — |
| `14-traffic-light/circuit-flat.arduino-uno.json` |  | 0 (0/0) | 24 | 0 (0/0) | 11 | 7 (5/2) | 473 | — | — | — |
| `14-traffic-light/circuit-flat.atmega168p.json` |  | 0 (0/0) | 16 | 0 (0/0) | 31 | 7 (5/2) | 444 | — | — | — |
| `14-traffic-light/circuit-flat.attiny85.json` |  | 0 (0/0) | 19 | 0 (0/0) | 18 | 5 (5/0) | 373 | — | — | — |
| `14-traffic-light/circuit-flat.attiny88.json` |  | 0 (0/0) | 28 | 0 (0/0) | 9 | 5 (5/0) | 435 | — | — | — |
| `14-traffic-light/circuit-flat.pico.json` |  | 0 (0/0) | 22 | 0 (0/0) | 21 | 5 (5/0) | 408 | — | — | — |
| `14-traffic-light/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 20 | 0 (0/0) | 7 | 0 (0/0) | 464 | — | — | — |
| `14-traffic-light/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 19 | 0 (0/0) | 27 | 0 (0/0) | 418 | — | — | — |
| `14-traffic-light/circuit-flat.stc89c52rc.json` |  | 0 (0/0) | 24 | 0 (0/0) | 9 | 0 (0/0) | 282 | — | — | — |
| `14-traffic-light/circuit.arduino-mega.json` |  | 0 (0/0) | 12 | 0 (0/0) | 10 | 7 (5/2) | 389 | — | — | — |
| `14-traffic-light/circuit.arduino-nano.json` |  | 0 (0/0) | 30 | 0 (0/0) | 22 | 5 (5/0) | 383 | — | — | — |
| `14-traffic-light/circuit.arduino-uno.json` |  | 0 (0/0) | 23 | 0 (0/0) | 15 | 7 (5/2) | 510 | — | — | — |
| `14-traffic-light/circuit.atmega168p.json` |  | 0 (0/0) | 6 | 0 (0/0) | 18 | 7 (5/2) | 329 | — | — | — |
| `14-traffic-light/circuit.attiny85.json` |  | 0 (0/0) | 9 | 0 (0/0) | 19 | 5 (5/0) | 370 | — | — | — |
| `14-traffic-light/circuit.attiny88.json` |  | 0 (0/0) | 8 | 0 (0/0) | 16 | 8 (6/2) | 381 | — | — | — |
| `14-traffic-light/circuit.pico.json` |  | 0 (0/0) | 26 | 0 (0/0) | 33 | 5 (5/0) | 421 | — | — | — |
| `14-traffic-light/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 29 | 0 (0/0) | 12 | 0 (0/0) | 779 | — | — | — |
| `14-traffic-light/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 16 | 0 (0/0) | 9 | 0 (0/0) | 332 | — | — | — |
| `14-traffic-light/circuit.stc89c52rc.json` |  | 0 (0/0) | 22 | 0 (0/0) | 12 | 0 (0/0) | 363 | — | — | — |
| `14-traffic-light/circuit.stm32f030.json` |  | 0 (0/0) | 9 | 0 (0/0) | 15 | 5 (5/0) | 644 | — | — | — |
| `15-voltage-divider/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 16 | 0 (0/0) | 17 | 4 (3/1) | 448 | — | — | — |
| `15-voltage-divider/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 4 | 0 (0/0) | 7 | 3 (2/1) | 371 | — | — | — |
| `15-voltage-divider/circuit-flat.arduino-uno.json` |  | 0 (0/0) | 13 | 0 (0/0) | 13 | 4 (3/1) | 353 | — | — | — |
| `15-voltage-divider/circuit-flat.atmega168p.json` |  | 0 (0/0) | 7 | 0 (0/0) | 11 | 4 (3/1) | 403 | — | — | — |
| `15-voltage-divider/circuit-flat.pico.json` |  | 0 (0/0) | 3 | 0 (0/0) | 7 | 3 (2/1) | 337 | — | — | — |
| `15-voltage-divider/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 10 | 1 (1/0) | 7 | 0 (0/0) | 300 | — | — | — |
| `15-voltage-divider/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 11 | 1 (1/0) | 18 | 2 (2/0) | 409 | — | — | — |
| `15-voltage-divider/circuit.arduino-mega.json` |  | 0 (0/0) | 5 | 0 (0/0) | 7 | 4 (3/1) | 355 | — | — | — |
| `15-voltage-divider/circuit.arduino-nano.json` |  | 0 (0/0) | 15 | 0 (0/0) | 6 | 3 (2/1) | 322 | — | — | — |
| `15-voltage-divider/circuit.arduino-uno.json` |  | 0 (0/0) | 10 | 0 (0/0) | 20 | 4 (3/1) | 353 | — | — | — |
| `15-voltage-divider/circuit.atmega168p.json` |  | 0 (0/0) | 14 | 0 (0/0) | 13 | 4 (3/1) | 376 | — | — | — |
| `15-voltage-divider/circuit.attiny85.json` |  | 0 (0/0) | 15 | 0 (0/0) | 14 | 3 (2/1) | 337 | — | — | — |
| `15-voltage-divider/circuit.attiny88.json` |  | 0 (0/0) | 10 | 0 (0/0) | 10 | 7 (6/1) | 441 | — | — | — |
| `15-voltage-divider/circuit.pico.json` |  | 0 (0/0) | 8 | 0 (0/0) | 16 | 3 (2/1) | 404 | — | — | — |
| `15-voltage-divider/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 31 | 1 (1/0) | 7 | 0 (0/0) | 439 | — | — | — |
| `15-voltage-divider/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 12 | 1 (1/0) | 11 | 2 (1/1) | 441 | — | — | — |
| `15-voltage-divider/circuit.stm32f030.json` |  | 0 (0/0) | 11 | 0 (0/0) | 20 | 4 (3/1) | 625 | — | — | — |
| `16-ldr-bargraph/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 8 | 0 (0/0) | 23 | 4 (3/1) | 462 | — | — | — |
| `16-ldr-bargraph/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 10 | 0 (0/0) | 13 | 6 (5/1) | 431 | — | — | — |
| `16-ldr-bargraph/circuit-flat.arduino-uno.json` |  | 0 (0/0) | 10 | 0 (0/0) | 12 | 4 (3/1) | 368 | — | — | — |
| `16-ldr-bargraph/circuit-flat.atmega168p.json` |  | 0 (0/0) | 18 | 0 (0/0) | 22 | 4 (3/1) | 391 | — | — | — |
| `16-ldr-bargraph/circuit-flat.pico.json` |  | 0 (0/0) | 24 | 0 (0/0) | 12 | 6 (5/1) | 459 | — | — | — |
| `16-ldr-bargraph/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 19 | 1 (0/1) | 18 | 0 (0/0) | 435 | — | — | — |
| `16-ldr-bargraph/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 17 | 1 (0/1) | 11 | 0 (0/0) | 475 | — | — | — |
| `16-ldr-bargraph/circuit.arduino-mega.json` |  | 0 (0/0) | 19 | 0 (0/0) | 18 | 4 (3/1) | 442 | — | — | — |
| `16-ldr-bargraph/circuit.arduino-nano.json` |  | 0 (0/0) | 28 | 0 (0/0) | 16 | 6 (5/1) | 466 | — | — | — |
| `16-ldr-bargraph/circuit.arduino-uno.json` |  | 0 (0/0) | 15 | 0 (0/0) | 25 | 4 (3/1) | 443 | — | — | — |
| `16-ldr-bargraph/circuit.atmega168p.json` |  | 0 (0/0) | 19 | 0 (0/0) | 17 | 4 (3/1) | 485 | — | — | — |
| `16-ldr-bargraph/circuit.attiny85.json` |  | 0 (0/0) | 19 | 0 (0/0) | 12 | 6 (5/1) | 589 | — | — | — |
| `16-ldr-bargraph/circuit.attiny88.json` |  | 0 (0/0) | 20 | ERR | — | 3 (2/1) | 648 | — | — | — |
| `16-ldr-bargraph/circuit.pico.json` |  | 0 (0/0) | 29 | 0 (0/0) | 13 | 6 (5/1) | 415 | — | — | — |
| `16-ldr-bargraph/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 30 | 1 (0/1) | 20 | 0 (0/0) | 491 | — | — | — |
| `16-ldr-bargraph/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 17 | 1 (0/1) | 14 | 2 (2/0) | 404 | — | — | — |
| `16-ldr-bargraph/circuit.stm32f030.json` |  | 0 (0/0) | 21 | 0 (0/0) | 17 | 5 (3/2) | 441 | — | — | — |
| `168p01-blink/circuit-flat.json` |  | 0 (0/0) | 6 | 0 (0/0) | 6 | 0 (0/0) | 376 | — | — | — |
| `168p01-blink/circuit.json` |  | 0 (0/0) | 9 | 0 (0/0) | 7 | 0 (0/0) | 686 | — | — | — |
| `17-comparator/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 11 | 1 (1/0) | 13 | 6 (4/2) | 487 | — | — | — |
| `17-comparator/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 7 | 1 (1/0) | 19 | 4 (4/0) | 388 | — | — | — |
| `17-comparator/circuit-flat.arduino-uno.json` |  | 0 (0/0) | 10 | 3 (3/0) | 20 | 6 (4/2) | 371 | — | — | — |
| `17-comparator/circuit-flat.atmega168p.json` |  | 0 (0/0) | 8 | 3 (3/0) | 7 | 6 (4/2) | 358 | — | — | — |
| `17-comparator/circuit-flat.pico.json` |  | 0 (0/0) | 10 | 1 (1/0) | 11 | 4 (4/0) | 403 | — | — | — |
| `17-comparator/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 18 | 4 (2/2) | 11 | 1 (1/0) | 452 | — | — | — |
| `17-comparator/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 14 | 4 (2/2) | 16 | 1 (1/0) | 435 | — | — | — |
| `17-comparator/circuit.arduino-mega.json` |  | 0 (0/0) | 6 | 1 (1/0) | 12 | 6 (4/2) | 362 | — | — | — |
| `17-comparator/circuit.arduino-nano.json` |  | 0 (0/0) | 22 | 1 (1/0) | 14 | 4 (4/0) | 340 | — | — | — |
| `17-comparator/circuit.arduino-uno.json` |  | 0 (0/0) | 11 | 3 (3/0) | 13 | 6 (4/2) | 370 | — | — | — |
| `17-comparator/circuit.atmega168p.json` |  | 0 (0/0) | 7 | 3 (3/0) | 20 | 6 (4/2) | 260 | — | — | — |
| `17-comparator/circuit.attiny85.json` |  | 0 (0/0) | 14 | 1 (1/0) | 19 | 5 (4/1) | 384 | — | — | — |
| `17-comparator/circuit.attiny88.json` |  | 0 (0/0) | 22 | 1 (1/0) | 13 | 4 (4/0) | 367 | — | — | — |
| `17-comparator/circuit.pico.json` |  | 0 (0/0) | 8 | 1 (1/0) | 14 | 4 (4/0) | 362 | — | — | — |
| `17-comparator/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 13 | 4 (2/2) | 45 | 1 (1/0) | 1542 | — | — | — |
| `17-comparator/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 25 | 4 (2/2) | 14 | 1 (1/0) | 676 | — | — | — |
| `17-comparator/circuit.stm32f030.json` |  | 0 (0/0) | 19 | 3 (3/0) | 9 | 4 (4/0) | 827 | — | — | — |
| `18-logic-and-gate/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 14 | 0 (0/0) | 17 | 1 (1/0) | 561 | — | — | — |
| `18-logic-and-gate/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 15 | 0 (0/0) | 24 | 0 (0/0) | 648 | — | — | — |
| `18-logic-and-gate/circuit-flat.arduino-uno.json` |  | 0 (0/0) | 10 | 0 (0/0) | 10 | 1 (1/0) | 567 | — | — | — |
| `18-logic-and-gate/circuit-flat.atmega168p.json` |  | 0 (0/0) | 9 | 0 (0/0) | 11 | 1 (1/0) | 629 | — | — | — |
| `18-logic-and-gate/circuit-flat.attiny85.json` |  | 0 (0/0) | 13 | 0 (0/0) | 16 | 0 (0/0) | 526 | — | — | — |
| `18-logic-and-gate/circuit-flat.attiny88.json` |  | 0 (0/0) | 14 | 0 (0/0) | 9 | 1 (0/1) | 512 | — | — | — |
| `18-logic-and-gate/circuit-flat.pico.json` |  | 0 (0/0) | 12 | 0 (0/0) | 19 | 4 (2/2) | 499 | — | — | — |
| `18-logic-and-gate/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 31 | 0 (0/0) | 17 | 1 (1/0) | 498 | — | — | — |
| `18-logic-and-gate/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 15 | 0 (0/0) | 9 | 4 (2/2) | 538 | — | — | — |
| `18-logic-and-gate/circuit-flat.stc89c52rc.json` |  | 0 (0/0) | 13 | 0 (0/0) | 8 | 1 (1/0) | 661 | — | — | — |
| `18-logic-and-gate/circuit.arduino-mega.json` |  | 0 (0/0) | 14 | 0 (0/0) | 7 | 1 (1/0) | 618 | — | — | — |
| `18-logic-and-gate/circuit.arduino-nano.json` |  | 0 (0/0) | 16 | 0 (0/0) | 20 | 0 (0/0) | 532 | — | — | — |
| `18-logic-and-gate/circuit.arduino-uno.json` |  | 0 (0/0) | 11 | 0 (0/0) | 13 | 1 (1/0) | 376 | — | — | — |
| `18-logic-and-gate/circuit.atmega168p.json` |  | 0 (0/0) | 4 | 0 (0/0) | 12 | 1 (1/0) | 434 | — | — | — |
| `18-logic-and-gate/circuit.attiny85.json` |  | 0 (0/0) | 14 | 0 (0/0) | 11 | 0 (0/0) | 799 | — | — | — |
| `18-logic-and-gate/circuit.attiny88.json` |  | 0 (0/0) | 10 | 0 (0/0) | 32 | 4 (2/2) | 863 | — | — | — |
| `18-logic-and-gate/circuit.pico.json` |  | 0 (0/0) | 17 | 0 (0/0) | 9 | 4 (2/2) | 368 | — | — | — |
| `18-logic-and-gate/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 12 | 0 (0/0) | 26 | 1 (1/0) | 413 | — | — | — |
| `18-logic-and-gate/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 26 | 0 (0/0) | 14 | 3 (2/1) | 395 | — | — | — |
| `18-logic-and-gate/circuit.stc89c52rc.json` |  | 0 (0/0) | 9 | 0 (0/0) | 12 | 1 (1/0) | 433 | — | — | — |
| `18-logic-and-gate/circuit.stm32f030.json` |  | 0 (0/0) | 13 | 0 (0/0) | 13 | 1 (1/0) | 514 | — | — | — |
| `19-logic-or-gate/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 27 | 0 (0/0) | 18 | 1 (1/0) | 419 | — | — | — |
| `19-logic-or-gate/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 7 | 0 (0/0) | 17 | 0 (0/0) | 391 | — | — | — |
| `19-logic-or-gate/circuit-flat.arduino-uno.json` | 2 | 0 (0/0) | 16 | 0 (0/0) | 12 | 1 (1/0) | 387 | — | — | — |
| `19-logic-or-gate/circuit-flat.atmega168p.json` |  | 0 (0/0) | 26 | 0 (0/0) | 21 | 1 (1/0) | 829 | — | — | — |
| `19-logic-or-gate/circuit-flat.attiny85.json` |  | 0 (0/0) | 12 | 0 (0/0) | 10 | 0 (0/0) | 556 | — | — | — |
| `19-logic-or-gate/circuit-flat.attiny88.json` |  | 0 (0/0) | 36 | 0 (0/0) | 12 | 1 (0/1) | 475 | — | — | — |
| `19-logic-or-gate/circuit-flat.pico.json` |  | 0 (0/0) | 21 | 0 (0/0) | 16 | 4 (2/2) | 361 | — | — | — |
| `19-logic-or-gate/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 16 | 0 (0/0) | 11 | 1 (1/0) | 299 | — | — | — |
| `19-logic-or-gate/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 30 | 0 (0/0) | 8 | 4 (2/2) | 449 | — | — | — |
| `19-logic-or-gate/circuit-flat.stc89c52rc.json` |  | 0 (0/0) | 22 | 0 (0/0) | 10 | 1 (1/0) | 460 | — | — | — |
| `19-logic-or-gate/circuit.arduino-mega.json` |  | 0 (0/0) | 7 | 0 (0/0) | 9 | 1 (1/0) | 322 | — | — | — |
| `19-logic-or-gate/circuit.arduino-nano.json` |  | 0 (0/0) | 49 | 0 (0/0) | 9 | 0 (0/0) | 356 | — | — | — |
| `19-logic-or-gate/circuit.arduino-uno.json` |  | 0 (0/0) | 14 | 0 (0/0) | 28 | 1 (1/0) | 387 | — | — | — |
| `19-logic-or-gate/circuit.atmega168p.json` |  | 0 (0/0) | 11 | 0 (0/0) | 17 | 1 (1/0) | 411 | — | — | — |
| `19-logic-or-gate/circuit.attiny85.json` |  | 0 (0/0) | 18 | 0 (0/0) | 16 | 0 (0/0) | 351 | — | — | — |
| `19-logic-or-gate/circuit.attiny88.json` |  | 0 (0/0) | 6 | 0 (0/0) | 12 | 4 (2/2) | 730 | — | — | — |
| `19-logic-or-gate/circuit.pico.json` |  | 0 (0/0) | 25 | 0 (0/0) | 8 | 4 (2/2) | 713 | — | — | — |
| `19-logic-or-gate/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 20 | 0 (0/0) | 27 | 1 (1/0) | 644 | — | — | — |
| `19-logic-or-gate/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 13 | 0 (0/0) | 11 | 3 (2/1) | 587 | — | — | — |
| `19-logic-or-gate/circuit.stc89c52rc.json` |  | 0 (0/0) | 15 | 0 (0/0) | 19 | 1 (1/0) | 407 | — | — | — |
| `19-logic-or-gate/circuit.stm32f030.json` |  | 0 (0/0) | 14 | 0 (0/0) | 11 | 1 (1/0) | 511 | — | — | — |
| `20-shift-register-binary/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 42 | 18 (12/6) | 64 | 19 (19/0) | 829 | — | — | — |
| `20-shift-register-binary/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 32 | 18 (12/6) | 74 | 16 (16/0) | 1095 | — | — | — |
| `20-shift-register-binary/circuit-flat.arduino-uno.json` |  | 0 (0/0) | 34 | 15 (12/3) | 51 | 19 (19/0) | 874 | — | — | — |
| `20-shift-register-binary/circuit-flat.atmega168p.json` |  | 0 (0/0) | 24 | 15 (12/3) | 63 | 19 (19/0) | 1094 | — | — | — |
| `20-shift-register-binary/circuit-flat.attiny85.json` |  | 0 (0/0) | 38 | 18 (12/6) | 57 | 16 (16/0) | 913 | — | — | — |
| `20-shift-register-binary/circuit-flat.attiny88.json` |  | 0 (0/0) | 22 | 18 (12/6) | 41 | 19 (19/0) | 754 | — | — | — |
| `20-shift-register-binary/circuit-flat.pico.json` |  | 0 (0/0) | 21 | 18 (12/6) | 56 | 20 (19/1) | 696 | — | — | — |
| `20-shift-register-binary/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 19 | 18 (12/6) | 38 | 25 (22/3) | 1102 | — | — | — |
| `20-shift-register-binary/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 23 | 15 (12/3) | 36 | 23 (22/1) | 1041 | — | — | — |
| `20-shift-register-binary/circuit-flat.stc89c52rc.json` |  | 0 (0/0) | 34 | 18 (12/6) | 38 | 25 (22/3) | 1103 | — | — | — |
| `20-shift-register-binary/circuit.arduino-mega.json` |  | 0 (0/0) | 31 | 18 (12/6) | 41 | 19 (19/0) | 828 | — | — | — |
| `20-shift-register-binary/circuit.arduino-nano.json` |  | 0 (0/0) | 27 | 18 (12/6) | 42 | 16 (16/0) | 939 | — | — | — |
| `20-shift-register-binary/circuit.arduino-uno.json` |  | 0 (0/0) | 32 | 15 (12/3) | 48 | 19 (19/0) | 859 | — | — | — |
| `20-shift-register-binary/circuit.atmega168p.json` |  | 0 (0/0) | 31 | 15 (12/3) | 36 | 19 (19/0) | 817 | — | — | — |
| `20-shift-register-binary/circuit.attiny85.json` |  | 0 (0/0) | 31 | 18 (12/6) | 47 | 16 (16/0) | 797 | — | — | — |
| `20-shift-register-binary/circuit.attiny88.json` |  | 0 (0/0) | 30 | 18 (12/6) | 49 | 20 (19/1) | 665 | — | — | — |
| `20-shift-register-binary/circuit.pico.json` |  | 0 (0/0) | 38 | 18 (12/6) | 45 | 20 (19/1) | 771 | — | — | — |
| `20-shift-register-binary/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 36 | 18 (12/6) | 45 | 25 (22/3) | 720 | — | — | — |
| `20-shift-register-binary/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 63 | 15 (12/3) | 47 | 23 (22/1) | 1007 | — | — | — |
| `20-shift-register-binary/circuit.stc89c52rc.json` |  | 0 (0/0) | 28 | 18 (12/6) | 35 | 25 (22/3) | 1039 | — | — | — |
| `20-shift-register-binary/circuit.stm32f030.json` |  | 0 (0/0) | 45 | 15 (12/3) | 86 | 16 (10/6) | 719 | — | — | — |
| `21-resistor-led/circuit-flat.json` |  | 0 (0/0) | 5 | 0 (0/0) | 80 | 0 (0/0) | 508 | — | — | — |
| `21-resistor-led/circuit.json` |  | 0 (0/0) | 9 | 0 (0/0) | 12 | 0 (0/0) | 318 | — | — | — |
| `22-series-parallel/circuit-flat.json` |  | 0 (0/0) | 11 | 0 (0/0) | 13 | 2 (1/1) | 438 | — | — | — |
| `22-series-parallel/circuit.json` |  | 0 (0/0) | 12 | 0 (0/0) | 8 | 2 (1/1) | 411 | — | — | — |
| `23-voltage-regulator/circuit-flat.json` |  | 0 (0/0) | 23 | 0 (0/0) | 13 | 0 (0/0) | 380 | — | — | — |
| `23-voltage-regulator/circuit.json` |  | 0 (0/0) | 7 | 0 (0/0) | 7 | 0 (0/0) | 368 | — | — | — |
| `24-pwm-fade/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 3 | 0 (0/0) | 9 | 1 (1/0) | 368 | — | — | — |
| `24-pwm-fade/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 5 | 0 (0/0) | 5 | 1 (1/0) | 472 | — | — | — |
| `24-pwm-fade/circuit-flat.arduino-uno.json` |  | 0 (0/0) | 4 | 0 (0/0) | 7 | 1 (1/0) | 570 | — | — | — |
| `24-pwm-fade/circuit-flat.atmega168p.json` |  | 0 (0/0) | 4 | 0 (0/0) | 5 | 1 (1/0) | 307 | — | — | — |
| `24-pwm-fade/circuit-flat.attiny85.json` |  | 0 (0/0) | 3 | 0 (0/0) | 5 | 1 (1/0) | 467 | — | — | — |
| `24-pwm-fade/circuit-flat.attiny88.json` |  | 0 (0/0) | 3 | 0 (0/0) | 5 | 1 (1/0) | 800 | — | — | — |
| `24-pwm-fade/circuit-flat.pico.json` |  | 0 (0/0) | 9 | 0 (0/0) | 17 | 1 (1/0) | 418 | — | — | — |
| `24-pwm-fade/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 3 | 0 (0/0) | 6 | 0 (0/0) | 281 | — | — | — |
| `24-pwm-fade/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 11 | 0 (0/0) | 5 | 0 (0/0) | 359 | — | — | — |
| `24-pwm-fade/circuit-flat.stc89c52rc.json` |  | 0 (0/0) | 5 | 0 (0/0) | 7 | 0 (0/0) | 350 | — | — | — |
| `24-pwm-fade/circuit.arduino-mega.json` |  | 0 (0/0) | 6 | 0 (0/0) | 6 | 1 (1/0) | 344 | — | — | — |
| `24-pwm-fade/circuit.arduino-nano.json` |  | 0 (0/0) | 9 | 0 (0/0) | 10 | 1 (1/0) | 255 | — | — | — |
| `24-pwm-fade/circuit.arduino-uno.json` |  | 0 (0/0) | 20 | 0 (0/0) | 13 | 1 (1/0) | 343 | — | — | — |
| `24-pwm-fade/circuit.atmega168p.json` |  | 0 (0/0) | 7 | 0 (0/0) | 6 | 1 (1/0) | 412 | — | — | — |
| `24-pwm-fade/circuit.attiny85.json` |  | 0 (0/0) | 8 | 0 (0/0) | 4 | 1 (1/0) | 293 | — | — | — |
| `24-pwm-fade/circuit.attiny88.json` |  | 0 (0/0) | 26 | 0 (0/0) | 7 | 2 (1/1) | 390 | — | — | — |
| `24-pwm-fade/circuit.pico.json` |  | 0 (0/0) | 18 | 0 (0/0) | 7 | 1 (1/0) | 285 | — | — | — |
| `24-pwm-fade/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 23 | 0 (0/0) | 12 | 0 (0/0) | 399 | — | — | — |
| `24-pwm-fade/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 15 | 0 (0/0) | 17 | 0 (0/0) | 414 | — | — | — |
| `24-pwm-fade/circuit.stc89c52rc.json` |  | 0 (0/0) | 10 | 0 (0/0) | 13 | 0 (0/0) | 405 | — | — | — |
| `24-pwm-fade/circuit.stm32f030.json` |  | 0 (0/0) | 10 | 0 (0/0) | 11 | 1 (1/0) | 652 | — | — | — |
| `25-reaction-timer/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 8 | 0 (0/0) | 8 | 3 (1/2) | 678 | — | — | — |
| `25-reaction-timer/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 8 | 0 (0/0) | 11 | 2 (1/1) | 410 | — | — | — |
| `25-reaction-timer/circuit-flat.arduino-uno.json` |  | 0 (0/0) | 12 | 0 (0/0) | 14 | 2 (1/1) | 300 | — | — | — |
| `25-reaction-timer/circuit-flat.atmega168p.json` |  | 0 (0/0) | 15 | 0 (0/0) | 9 | 2 (1/1) | 383 | — | — | — |
| `25-reaction-timer/circuit-flat.attiny85.json` |  | 0 (0/0) | 13 | 0 (0/0) | 9 | 1 (1/0) | 416 | — | — | — |
| `25-reaction-timer/circuit-flat.attiny88.json` |  | 0 (0/0) | 7 | 0 (0/0) | 10 | 1 (1/0) | 353 | — | — | — |
| `25-reaction-timer/circuit-flat.pico.json` |  | 0 (0/0) | 8 | 0 (0/0) | 19 | 2 (1/1) | 480 | — | — | — |
| `25-reaction-timer/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 6 | 0 (0/0) | 13 | 0 (0/0) | 355 | — | — | — |
| `25-reaction-timer/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 11 | 0 (0/0) | 9 | 0 (0/0) | 419 | — | — | — |
| `25-reaction-timer/circuit-flat.stc89c52rc.json` |  | 0 (0/0) | 5 | 0 (0/0) | 16 | 0 (0/0) | 690 | — | — | — |
| `25-reaction-timer/circuit.arduino-mega.json` |  | 0 (0/0) | 13 | 0 (0/0) | 12 | 3 (1/2) | 500 | — | — | — |
| `25-reaction-timer/circuit.arduino-nano.json` |  | 0 (0/0) | 24 | 0 (0/0) | 15 | 2 (1/1) | 485 | — | — | — |
| `25-reaction-timer/circuit.arduino-uno.json` |  | 0 (0/0) | 93 | 0 (0/0) | 7 | 2 (1/1) | 700 | — | — | — |
| `25-reaction-timer/circuit.atmega168p.json` |  | 0 (0/0) | 9 | 0 (0/0) | 17 | 2 (1/1) | 1031 | — | — | — |
| `25-reaction-timer/circuit.attiny85.json` |  | 0 (0/0) | 13 | 0 (0/0) | 8 | 0 (0/0) | 545 | — | — | — |
| `25-reaction-timer/circuit.attiny88.json` |  | 0 (0/0) | 12 | 0 (0/0) | 22 | 1 (1/0) | 553 | — | — | — |
| `25-reaction-timer/circuit.pico.json` |  | 0 (0/0) | 24 | 0 (0/0) | 10 | 2 (1/1) | 677 | — | — | — |
| `25-reaction-timer/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 32 | 0 (0/0) | 11 | 0 (0/0) | 564 | — | — | — |
| `25-reaction-timer/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 18 | 0 (0/0) | 7 | 0 (0/0) | 265 | — | — | — |
| `25-reaction-timer/circuit.stc89c52rc.json` |  | 0 (0/0) | 24 | 0 (0/0) | 11 | 0 (0/0) | 419 | — | — | — |
| `25-reaction-timer/circuit.stm32f030.json` |  | 0 (0/0) | 19 | 0 (0/0) | 22 | 0 (0/0) | 572 | — | — | — |
| `26-debounce/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 16 | 0 (0/0) | 5 | 1 (1/0) | 483 | — | — | — |
| `26-debounce/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 26 | 0 (0/0) | 14 | 1 (0/1) | 500 | — | — | — |
| `26-debounce/circuit-flat.arduino-uno.json` |  | 0 (0/0) | 9 | 0 (0/0) | 16 | 1 (1/0) | 484 | — | — | — |
| `26-debounce/circuit-flat.atmega168p.json` |  | 0 (0/0) | 15 | 0 (0/0) | 20 | 1 (1/0) | 338 | — | — | — |
| `26-debounce/circuit-flat.attiny85.json` |  | 0 (0/0) | 19 | 0 (0/0) | 24 | 2 (1/1) | 299 | — | — | — |
| `26-debounce/circuit-flat.attiny88.json` |  | 0 (0/0) | 6 | 0 (0/0) | 16 | 1 (1/0) | 347 | — | — | — |
| `26-debounce/circuit-flat.pico.json` |  | 0 (0/0) | 4 | 0 (0/0) | 16 | 1 (0/1) | 468 | — | — | — |
| `26-debounce/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 11 | 0 (0/0) | 28 | 0 (0/0) | 640 | — | — | — |
| `26-debounce/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 71 | 0 (0/0) | 9 | 0 (0/0) | 382 | — | — | — |
| `26-debounce/circuit-flat.stc89c52rc.json` |  | 0 (0/0) | 5 | 0 (0/0) | 9 | 0 (0/0) | 369 | — | — | — |
| `26-debounce/circuit.arduino-mega.json` |  | 0 (0/0) | 6 | 0 (0/0) | 29 | 1 (1/0) | 397 | — | — | — |
| `26-debounce/circuit.arduino-nano.json` |  | 0 (0/0) | 8 | 0 (0/0) | 19 | 1 (0/1) | 416 | — | — | — |
| `26-debounce/circuit.arduino-uno.json` |  | 0 (0/0) | 4 | 0 (0/0) | 9 | 1 (1/0) | 434 | — | — | — |
| `26-debounce/circuit.atmega168p.json` |  | 0 (0/0) | 3 | 0 (0/0) | 27 | 1 (1/0) | 428 | — | — | — |
| `26-debounce/circuit.attiny85.json` |  | 0 (0/0) | 5 | 0 (0/0) | 13 | 2 (1/1) | 382 | — | — | — |
| `26-debounce/circuit.attiny88.json` |  | 0 (0/0) | 14 | 0 (0/0) | 26 | 2 (1/1) | 426 | — | — | — |
| `26-debounce/circuit.pico.json` |  | 0 (0/0) | 19 | 0 (0/0) | 15 | 1 (0/1) | 487 | — | — | — |
| `26-debounce/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 25 | 0 (0/0) | 10 | 0 (0/0) | 508 | — | — | — |
| `26-debounce/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 14 | 0 (0/0) | 10 | 0 (0/0) | 514 | — | — | — |
| `26-debounce/circuit.stc89c52rc.json` |  | 0 (0/0) | 9 | 0 (0/0) | 13 | 0 (0/0) | 664 | — | — | — |
| `26-debounce/circuit.stm32f030.json` |  | 0 (0/0) | 7 | 0 (0/0) | 13 | 1 (1/0) | 548 | — | — | — |
| `27-led-dice/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 29 | 0 (0/0) | 30 | 1 (1/0) | 614 | — | — | — |
| `27-led-dice/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 10 | 0 (0/0) | 10 | 1 (0/1) | 1041 | — | — | — |
| `27-led-dice/circuit-flat.arduino-uno.json` |  | 0 (0/0) | 15 | 0 (0/0) | 19 | 1 (1/0) | 640 | — | — | — |
| `27-led-dice/circuit-flat.atmega168p.json` |  | 0 (0/0) | 4 | 0 (0/0) | 12 | 1 (1/0) | 696 | — | — | — |
| `27-led-dice/circuit-flat.attiny85.json` |  | 0 (0/0) | 4 | 0 (0/0) | 14 | 2 (1/1) | 483 | — | — | — |
| `27-led-dice/circuit-flat.attiny88.json` |  | 0 (0/0) | 5 | 0 (0/0) | 20 | 1 (1/0) | 520 | — | — | — |
| `27-led-dice/circuit-flat.pico.json` |  | 0 (0/0) | 5 | 0 (0/0) | 14 | 1 (0/1) | 768 | — | — | — |
| `27-led-dice/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 27 | 0 (0/0) | 19 | 0 (0/0) | 376 | — | — | — |
| `27-led-dice/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 12 | 0 (0/0) | 10 | 0 (0/0) | 521 | — | — | — |
| `27-led-dice/circuit-flat.stc89c52rc.json` |  | 0 (0/0) | 7 | 0 (0/0) | 13 | 0 (0/0) | 450 | — | — | — |
| `27-led-dice/circuit.arduino-mega.json` |  | 0 (0/0) | 6 | 0 (0/0) | 13 | 1 (1/0) | 295 | — | — | — |
| `27-led-dice/circuit.arduino-nano.json` |  | 0 (0/0) | 33 | 0 (0/0) | 6 | 1 (0/1) | 325 | — | — | — |
| `27-led-dice/circuit.arduino-uno.json` |  | 0 (0/0) | 7 | 0 (0/0) | 16 | 1 (1/0) | 702 | — | — | — |
| `27-led-dice/circuit.atmega168p.json` |  | 0 (0/0) | 7 | 0 (0/0) | 16 | 1 (1/0) | 838 | — | — | — |
| `27-led-dice/circuit.attiny85.json` |  | 0 (0/0) | 18 | 0 (0/0) | 20 | 2 (1/1) | 517 | — | — | — |
| `27-led-dice/circuit.attiny88.json` |  | 0 (0/0) | 9 | 0 (0/0) | 28 | 2 (1/1) | 1536 | — | — | — |
| `27-led-dice/circuit.pico.json` |  | 0 (0/0) | 34 | 0 (0/0) | 15 | 1 (0/1) | 723 | — | — | — |
| `27-led-dice/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 16 | 0 (0/0) | 13 | 0 (0/0) | 837 | — | — | — |
| `27-led-dice/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 12 | 0 (0/0) | 7 | 0 (0/0) | 705 | — | — | — |
| `27-led-dice/circuit.stc89c52rc.json` |  | 0 (0/0) | 54 | 0 (0/0) | 19 | 0 (0/0) | 551 | — | — | — |
| `27-led-dice/circuit.stm32f030.json` |  | 0 (0/0) | 7 | 0 (0/0) | 18 | 1 (1/0) | 530 | — | — | — |
| `28-diode-polarity/circuit-flat.json` |  | 0 (0/0) | 10 | 0 (0/0) | 32 | 0 (0/0) | 505 | — | — | — |
| `28-diode-polarity/circuit.json` |  | 0 (0/0) | 47 | 0 (0/0) | 27 | 0 (0/0) | 440 | — | — | — |
| `29-capacitor-charge/circuit-flat.json` |  | 0 (0/0) | 6 | 0 (0/0) | 5 | 0 (0/0) | 372 | — | — | — |
| `29-capacitor-charge/circuit.json` |  | 0 (0/0) | 12 | 0 (0/0) | 4 | 0 (0/0) | 355 | — | — | — |
| `30-multi-led-pattern/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 30 | 1 (1/0) | 16 | 9 (7/2) | 671 | — | — | — |
| `30-multi-led-pattern/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 7 | 1 (1/0) | 25 | 7 (5/2) | 1164 | — | — | — |
| `30-multi-led-pattern/circuit-flat.arduino-uno.json` |  | 0 (0/0) | 6 | 1 (1/0) | 16 | 9 (7/2) | 641 | — | — | — |
| `30-multi-led-pattern/circuit-flat.atmega168p.json` |  | 0 (0/0) | 11 | 1 (1/0) | 16 | 9 (7/2) | 630 | — | — | — |
| `30-multi-led-pattern/circuit-flat.attiny85.json` |  | 0 (0/0) | 29 | 1 (1/0) | 21 | 7 (5/2) | 562 | — | — | — |
| `30-multi-led-pattern/circuit-flat.attiny88.json` |  | 0 (0/0) | 25 | ERR | — | 7 (5/2) | 489 | — | — | — |
| `30-multi-led-pattern/circuit-flat.pico.json` |  | 0 (0/0) | 31 | 1 (1/0) | 16 | 7 (5/2) | 634 | — | — | — |
| `30-multi-led-pattern/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 59 | 0 (0/0) | 20 | 0 (0/0) | 446 | — | — | — |
| `30-multi-led-pattern/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 29 | 0 (0/0) | 15 | 0 (0/0) | 540 | — | — | — |
| `30-multi-led-pattern/circuit-flat.stc89c52rc.json` |  | 0 (0/0) | 16 | 0 (0/0) | 13 | 0 (0/0) | 623 | — | — | — |
| `30-multi-led-pattern/circuit.arduino-mega.json` |  | 0 (0/0) | 11 | 1 (1/0) | 26 | 9 (7/2) | 558 | — | — | — |
| `30-multi-led-pattern/circuit.arduino-nano.json` |  | 0 (0/0) | 11 | 1 (1/0) | 18 | 7 (5/2) | 948 | — | — | — |
| `30-multi-led-pattern/circuit.arduino-uno.json` |  | 0 (0/0) | 10 | 1 (1/0) | 17 | 9 (7/2) | 734 | — | — | — |
| `30-multi-led-pattern/circuit.atmega168p.json` |  | 0 (0/0) | 17 | 1 (1/0) | 45 | 9 (7/2) | 723 | — | — | — |
| `30-multi-led-pattern/circuit.attiny85.json` |  | 0 (0/0) | 21 | 1 (1/0) | 25 | 6 (6/0) | 654 | — | — | — |
| `30-multi-led-pattern/circuit.attiny88.json` |  | 0 (0/0) | 48 | ERR | — | 9 (6/3) | 868 | — | — | — |
| `30-multi-led-pattern/circuit.pico.json` |  | 0 (0/0) | 34 | 1 (1/0) | 12 | 7 (5/2) | 914 | — | — | — |
| `30-multi-led-pattern/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 16 | 0 (0/0) | 15 | 0 (0/0) | 533 | — | — | — |
| `30-multi-led-pattern/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 18 | 0 (0/0) | 12 | 0 (0/0) | 539 | — | — | — |
| `30-multi-led-pattern/circuit.stc89c52rc.json` |  | 0 (0/0) | 27 | 0 (0/0) | 14 | 0 (0/0) | 577 | — | — | — |
| `30-multi-led-pattern/circuit.stm32f030.json` |  | 0 (0/0) | 10 | 1 (1/0) | 30 | 9 (7/2) | 564 | — | — | — |
| `31-no-resistor-led/circuit-flat.json` |  | 0 (0/0) | 20 | 0 (0/0) | 10 | 0 (0/0) | 707 | — | — | — |
| `31-no-resistor-led/circuit.json` |  | 0 (0/0) | 13 | 0 (0/0) | 13 | 0 (0/0) | 384 | — | — | — |
| `32-source-vs-sink/circuit-flat.json` |  | 0 (0/0) | 5 | 0 (0/0) | 10 | 0 (0/0) | 747 | — | — | — |
| `32-source-vs-sink/circuit.json` |  | 0 (0/0) | 29 | 0 (0/0) | 23 | 0 (0/0) | 1094 | — | — | — |
| `33-inductive-no-flyback/circuit-flat.stc12c5a60s2.json` | 2 | 0 (0/0) | 30 | 0 (0/0) | 13 | 1 (1/0) | 1413 | — | — | — |
| `33-inductive-no-flyback/circuit.arduino-mega.json` |  | 0 (0/0) | 15 | 0 (0/0) | 8 | 3 (3/0) | 3592 | — | — | — |
| `33-inductive-no-flyback/circuit.arduino-nano.json` |  | 0 (0/0) | 14 | 0 (0/0) | 13 | 4 (3/1) | 1258 | — | — | — |
| `33-inductive-no-flyback/circuit.arduino-uno.json` |  | 0 (0/0) | 10 | 0 (0/0) | 18 | 3 (3/0) | 1505 | — | — | — |
| `33-inductive-no-flyback/circuit.atmega168p.json` |  | 0 (0/0) | 15 | 0 (0/0) | 9 | 3 (3/0) | 1566 | — | — | — |
| `33-inductive-no-flyback/circuit.attiny85.json` |  | 0 (0/0) | 4 | 0 (0/0) | 16 | 3 (3/0) | 442 | — | — | — |
| `33-inductive-no-flyback/circuit.attiny88.json` |  | 0 (0/0) | 43 | 0 (0/0) | 25 | 3 (3/0) | 682 | — | — | — |
| `33-inductive-no-flyback/circuit.pico.json` |  | 0 (0/0) | 56 | 0 (0/0) | 11 | 3 (3/0) | 418 | — | — | — |
| `33-inductive-no-flyback/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 12 | 0 (0/0) | 10 | 1 (1/0) | 608 | — | — | — |
| `33-inductive-no-flyback/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 24 | 0 (0/0) | 16 | 0 (0/0) | 543 | — | — | — |
| `33-inductive-no-flyback/circuit.stc89c52rc.json` |  | 0 (0/0) | 26 | 0 (0/0) | 6 | 1 (0/1) | 671 | — | — | — |
| `33-inductive-no-flyback/circuit.stm32f030.json` |  | 0 (0/0) | 13 | 0 (0/0) | 10 | 3 (3/0) | 370 | — | — | — |
| `34-ohms-law/circuit-flat.json` |  | 0 (0/0) | 5 | 0 (0/0) | 7 | 0 (0/0) | 723 | — | — | — |
| `34-ohms-law/circuit.json` |  | 0 (0/0) | 13 | 0 (0/0) | 15 | 0 (0/0) | 575 | — | — | — |
| `35-series-resistors/circuit-flat.json` |  | 0 (0/0) | 11 | 0 (0/0) | 4 | 0 (0/0) | 490 | — | — | — |
| `35-series-resistors/circuit.json` |  | 0 (0/0) | 4 | 0 (0/0) | 6 | 0 (0/0) | 483 | — | — | — |
| `36-parallel-leds/circuit-flat.json` |  | 0 (0/0) | 29 | 0 (0/0) | 15 | 0 (0/0) | 385 | — | — | — |
| `36-parallel-leds/circuit.json` |  | 0 (0/0) | 13 | 0 (0/0) | 18 | 0 (0/0) | 295 | — | — | — |
| `37-voltage-divider-basic/circuit-flat.json` |  | 0 (0/0) | 7 | 0 (0/0) | 2 | 0 (0/0) | 534 | — | — | — |
| `37-voltage-divider-basic/circuit.json` |  | 0 (0/0) | 2 | 0 (0/0) | 6 | 0 (0/0) | 641 | — | — | — |
| `38-npn-switch/circuit-flat.json` |  | 0 (0/0) | 18 | 0 (0/0) | 13 | 2 (1/1) | 566 | — | — | — |
| `38-npn-switch/circuit.json` | 1 | 0 (0/0) | 32 | 0 (0/0) | 6 | 2 (1/1) | 374 | — | — | — |
| `39-zener-clamp/circuit-flat.json` |  | 0 (0/0) | 108 | 0 (0/0) | 6 | 0 (0/0) | 383 | — | — | — |
| `39-zener-clamp/circuit.json` |  | 0 (0/0) | 9 | 0 (0/0) | 8 | 0 (0/0) | 359 | — | — | — |
| `40-led-color-mix/circuit-flat.json` |  | 0 (0/0) | 14 | 0 (0/0) | 11 | 1 (1/0) | 473 | — | — | — |
| `40-led-color-mix/circuit.json` |  | 0 (0/0) | 21 | 0 (0/0) | 19 | 1 (1/0) | 305 | — | — | — |
| `41-pot-as-dimmer/circuit-flat.json` |  | 0 (0/0) | 10 | 0 (0/0) | 5 | 2 (1/1) | 369 | — | — | — |
| `41-pot-as-dimmer/circuit.json` |  | 0 (0/0) | 57 | 0 (0/0) | 6 | 2 (1/1) | 323 | — | — | — |
| `42-diode-rectifier/circuit-flat.json` |  | 0 (0/0) | 35 | 0 (0/0) | 12 | 0 (0/0) | 278 | — | — | — |
| `42-diode-rectifier/circuit.json` |  | 0 (0/0) | 117 | 0 (0/0) | 18 | 0 (0/0) | 342 | — | — | — |
| `43-rc-timing/circuit-flat.json` |  | 0 (0/0) | 3 | 0 (0/0) | 13 | 0 (0/0) | 433 | — | — | — |
| `43-rc-timing/circuit.json` |  | 0 (0/0) | 11 | 0 (0/0) | 6 | 0 (0/0) | 361 | — | — | — |
| `44-darlington-motor/circuit-flat.json` |  | 0 (0/0) | 24 | 0 (0/0) | 7 | 1 (1/0) | 526 | — | — | — |
| `44-darlington-motor/circuit.json` |  | 0 (0/0) | 18 | 0 (0/0) | 6 | 1 (1/0) | 262 | — | — | — |
| `45-led-current-comparison/circuit-flat.json` |  | 0 (0/0) | 46 | 0 (0/0) | 11 | 1 (1/0) | 719 | — | — | — |
| `45-led-current-comparison/circuit.json` |  | 0 (0/0) | 6 | 0 (0/0) | 6 | 1 (1/0) | 428 | — | — | — |
| `46-port-overcurrent/circuit-flat.json` |  | 0 (0/0) | 45 | 0 (0/0) | 21 | 1 (1/0) | 739 | — | — | — |
| `46-port-overcurrent/circuit.json` |  | 0 (0/0) | 47 | 0 (0/0) | 22 | 1 (1/0) | 606 | — | — | — |
| `47-battery-led/circuit-flat.json` |  | 0 (0/0) | 50 | 0 (0/0) | 13 | 3 (0/3) | 341 | — | — | — |
| `47-battery-led/circuit.json` | 1 | 0 (0/0) | 37 | 0 (0/0) | 9 | 3 (0/3) | 326 | — | — | — |
| `48-breadboard-basics/circuit-flat.json` |  | 0 (0/0) | 30 | 0 (0/0) | 10 | 3 (0/3) | 303 | — | — | — |
| `48-breadboard-basics/circuit.json` |  | 0 (0/0) | 12 | 0 (0/0) | 8 | 3 (0/3) | 251 | — | — | — |
| `49-function-generator-sine/circuit-flat.json` |  | 0 (0/0) | 17 | 0 (0/0) | 7 | 0 (0/0) | 261 | — | — | — |
| `49-function-generator-sine/circuit.json` |  | 0 (0/0) | 17 | 0 (0/0) | 10 | 0 (0/0) | 282 | — | — | — |
| `49-lcd-hello/circuit-flat.arduino-mega.json` | 4 | 0 (0/0) | 361 | 1 (1/0) | 14 | 4 (4/0) | 315 | — | — | — |
| `49-lcd-hello/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 193 | 1 (1/0) | 9 | 2 (2/0) | 328 | — | — | — |
| `49-lcd-hello/circuit-flat.arduino-uno.json` |  | 0 (0/0) | 112 | 1 (1/0) | 8 | 4 (4/0) | 336 | — | — | — |
| `49-lcd-hello/circuit-flat.atmega168p.json` |  | 0 (0/0) | 171 | 1 (1/0) | 16 | 4 (4/0) | 374 | — | — | — |
| `49-lcd-hello/circuit-flat.attiny85.json` |  | 0 (0/0) | 65 | 1 (1/0) | 9 | 5 (4/1) | 412 | — | — | — |
| `49-lcd-hello/circuit-flat.attiny88.json` |  | 0 (0/0) | 406 | 3 (3/0) | 18 | 1 (1/0) | 539 | — | — | — |
| `49-lcd-hello/circuit-flat.pico.json` |  | 0 (0/0) | 127 | 1 (1/0) | 11 | 2 (2/0) | 329 | — | — | — |
| `49-lcd-hello/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 214 | 1 (1/0) | 11 | 2 (2/0) | 368 | — | — | — |
| `49-lcd-hello/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 269 | 1 (1/0) | 9 | 3 (2/1) | 462 | — | — | — |
| `49-lcd-hello/circuit-flat.stc89c52rc.json` |  | 0 (0/0) | 98 | 1 (1/0) | 8 | 2 (2/0) | 403 | — | — | — |
| `49-lcd-hello/circuit.arduino-mega.json` |  | 0 (0/0) | 179 | 1 (1/0) | 10 | 4 (4/0) | 363 | — | — | — |
| `49-lcd-hello/circuit.arduino-nano.json` |  | 0 (0/0) | 131 | 1 (1/0) | 6 | 2 (2/0) | 366 | — | — | — |
| `49-lcd-hello/circuit.arduino-uno.json` |  | 0 (0/0) | 133 | 1 (1/0) | 9 | 4 (4/0) | 364 | — | — | — |
| `49-lcd-hello/circuit.atmega168p.json` |  | 0 (0/0) | 100 | 1 (1/0) | 9 | 4 (4/0) | 404 | — | — | — |
| `49-lcd-hello/circuit.attiny85.json` |  | 0 (0/0) | 97 | 1 (1/0) | 7 | 5 (4/1) | 403 | — | — | — |
| `49-lcd-hello/circuit.attiny88.json` |  | 0 (0/0) | 128 | 3 (3/0) | 15 | 4 (3/1) | 389 | — | — | — |
| `49-lcd-hello/circuit.pico.json` |  | 0 (0/0) | 97 | 1 (1/0) | 13 | 2 (2/0) | 337 | — | — | — |
| `49-lcd-hello/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 166 | 1 (1/0) | 14 | 2 (2/0) | 301 | — | — | — |
| `49-lcd-hello/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 139 | 1 (1/0) | 112 | 3 (3/0) | 543 | — | — | — |
| `49-lcd-hello/circuit.stc89c52rc.json` |  | 0 (0/0) | 118 | 1 (1/0) | 5 | 2 (2/0) | 433 | — | — | — |
| `50-7seg-chase/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 25 | ERR | — | 16 (12/4) | 818 | — | — | — |
| `50-7seg-chase/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 90 | ERR | — | 15 (13/2) | 2027 | — | — | — |
| `50-7seg-chase/circuit-flat.arduino-uno.json` |  | 0 (0/0) | 37 | ERR | — | 15 (12/3) | 591 | — | — | — |
| `50-7seg-chase/circuit-flat.atmega168p.json` |  | 0 (0/0) | 13 | ERR | — | 15 (12/3) | 727 | — | — | — |
| `50-7seg-chase/circuit-flat.attiny88.json` |  | 0 (0/0) | 21 | ERR | — | 13 (11/2) | 909 | — | — | — |
| `50-7seg-chase/circuit-flat.pico.json` |  | 0 (0/0) | 21 | ERR | — | 10 (9/1) | 652 | — | — | — |
| `50-7seg-chase/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 10 | ERR | — | 0 (0/0) | 810 | — | — | — |
| `50-7seg-chase/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 162 | 1 (0/1) | 25 | 0 (0/0) | 1284 | — | — | — |
| `50-7seg-chase/circuit-flat.stc89c52rc.json` |  | 0 (0/0) | 30 | 1 (0/1) | 18 | 3 (3/0) | 575 | — | — | — |
| `50-7seg-chase/circuit.arduino-mega.json` |  | 0 (0/0) | 65 | ERR | — | 16 (12/4) | 993 | — | — | — |
| `50-7seg-chase/circuit.arduino-nano.json` |  | 0 (0/0) | 80 | ERR | — | 15 (13/2) | 872 | — | — | — |
| `50-7seg-chase/circuit.arduino-uno.json` |  | 0 (0/0) | 29 | ERR | — | 15 (12/3) | 627 | — | — | — |
| `50-7seg-chase/circuit.atmega168p.json` |  | 0 (0/0) | 9 | ERR | — | 15 (12/3) | 732 | — | — | — |
| `50-7seg-chase/circuit.attiny88.json` |  | 0 (0/0) | 23 | ERR | — | 16 (16/0) | 796 | — | — | — |
| `50-7seg-chase/circuit.pico.json` |  | 0 (0/0) | 17 | ERR | — | 10 (9/1) | 785 | — | — | — |
| `50-7seg-chase/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 183 | ERR | — | 0 (0/0) | 571 | — | — | — |
| `50-7seg-chase/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 42 | 1 (0/1) | 31 | 0 (0/0) | 885 | — | — | — |
| `50-7seg-chase/circuit.stc89c52rc.json` |  | 0 (0/0) | 53 | 1 (0/1) | 24 | 3 (3/0) | 543 | — | — | — |
| `50-7seg-chase/circuit.stm32f030.json` |  | 0 (0/0) | 74 | ERR | — | 18 (15/3) | 592 | — | — | — |
| `50-rc-scope/circuit-flat.json` |  | 0 (0/0) | 24 | 0 (0/0) | 4 | 0 (0/0) | 267 | — | — | — |
| `50-rc-scope/circuit.json` |  | 0 (0/0) | 47 | 0 (0/0) | 5 | 0 (0/0) | 309 | — | — | — |
| `51-555-astable/circuit-flat.json` |  | 0 (0/0) | 41 | ERR | — | 2 (2/0) | 309 | — | — | — |
| `51-555-astable/circuit.json` |  | 0 (0/0) | 39 | ERR | — | 2 (2/0) | 597 | — | — | — |
| `51-tft-pixels/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 9 | 5 (5/0) | 7 | 1 (0/1) | 522 | — | — | — |
| `51-tft-pixels/circuit.arduino-mega.json` |  | 0 (0/0) | 23 | 5 (5/0) | 15 | 5 (4/1) | 548 | — | — | — |
| `51-tft-pixels/circuit.arduino-nano.json` |  | 0 (0/0) | 8 | 5 (5/0) | 15 | 4 (4/0) | 284 | — | — | — |
| `51-tft-pixels/circuit.arduino-uno.json` |  | 0 (0/0) | 5 | 5 (5/0) | 9 | 5 (4/1) | 330 | — | — | — |
| `51-tft-pixels/circuit.atmega168p.json` |  | 0 (0/0) | 94 | 5 (5/0) | 7 | 5 (4/1) | 290 | — | — | — |
| `51-tft-pixels/circuit.attiny85.json` |  | 0 (0/0) | 10 | 6 (5/1) | 10 | 4 (4/0) | 268 | — | — | — |
| `51-tft-pixels/circuit.attiny88.json` |  | 0 (0/0) | 6 | 6 (5/1) | 15 | 4 (3/1) | 273 | — | — | — |
| `51-tft-pixels/circuit.pico.json` |  | 0 (0/0) | 15 | 5 (5/0) | 7 | 3 (3/0) | 235 | — | — | — |
| `51-tft-pixels/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 39 | 5 (5/0) | 16 | 1 (0/1) | 518 | — | — | — |
| `51-tft-pixels/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 11 | 6 (5/1) | 13 | 1 (1/0) | 329 | — | — | — |
| `51-tft-pixels/circuit.stc89c52rc.json` |  | 0 (0/0) | 55 | 5 (5/0) | 7 | 0 (0/0) | 282 | — | — | — |
| `52-battery-voltage-divider/circuit-flat.json` |  | 0 (0/0) | 55 | 0 (0/0) | 5 | 0 (0/0) | 276 | — | — | — |
| `52-battery-voltage-divider/circuit.json` |  | 0 (0/0) | 30 | 0 (0/0) | 8 | 0 (0/0) | 298 | — | — | — |
| `53-servo-sweep/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 130 | 0 (0/0) | 8 | 1 (1/0) | 290 | — | — | — |
| `53-servo-sweep/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 6 | 0 (0/0) | 10 | 0 (0/0) | 269 | — | — | — |
| `53-servo-sweep/circuit-flat.arduino-uno.json` |  | 0 (0/0) | 4 | 0 (0/0) | 6 | 1 (1/0) | 297 | — | — | — |
| `53-servo-sweep/circuit-flat.atmega168p.json` |  | 0 (0/0) | 6 | 0 (0/0) | 3 | 1 (1/0) | 329 | — | — | — |
| `53-servo-sweep/circuit-flat.pico.json` |  | 0 (0/0) | 6 | 0 (0/0) | 10 | 0 (0/0) | 325 | — | — | — |
| `53-servo-sweep/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 3 | 0 (0/0) | 12 | 0 (0/0) | 550 | — | — | — |
| `53-servo-sweep/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 10 | 0 (0/0) | 10 | 0 (0/0) | 357 | — | — | — |
| `53-servo-sweep/circuit.arduino-mega.json` |  | 0 (0/0) | 21 | 0 (0/0) | 13 | 1 (1/0) | 299 | — | — | — |
| `53-servo-sweep/circuit.arduino-nano.json` |  | 0 (0/0) | 22 | 0 (0/0) | 4 | 0 (0/0) | 438 | — | — | — |
| `53-servo-sweep/circuit.arduino-uno.json` |  | 0 (0/0) | 11 | 0 (0/0) | 7 | 1 (1/0) | 410 | — | — | — |
| `53-servo-sweep/circuit.atmega168p.json` |  | 0 (0/0) | 3 | 0 (0/0) | 12 | 1 (1/0) | 539 | — | — | — |
| `53-servo-sweep/circuit.pico.json` |  | 0 (0/0) | 19 | 0 (0/0) | 5 | 0 (0/0) | 355 | — | — | — |
| `53-servo-sweep/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 7 | 0 (0/0) | 12 | 0 (0/0) | 338 | — | — | — |
| `53-servo-sweep/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 11 | 0 (0/0) | 5 | 0 (0/0) | 312 | — | — | — |
| `54-motor-driver/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 13 | 0 (0/0) | 15 | 5 (3/2) | 372 | — | — | — |
| `54-motor-driver/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 28 | 0 (0/0) | 81 | 5 (3/2) | 2017 | — | — | — |
| `54-motor-driver/circuit-flat.arduino-uno.json` |  | 0 (0/0) | 6 | 0 (0/0) | 10 | 5 (3/2) | 700 | — | — | — |
| `54-motor-driver/circuit-flat.atmega168p.json` |  | 0 (0/0) | 22 | 0 (0/0) | 13 | 5 (3/2) | 769 | — | — | — |
| `54-motor-driver/circuit-flat.pico.json` |  | 0 (0/0) | 15 | 0 (0/0) | 15 | 3 (1/2) | 976 | — | — | — |
| `54-motor-driver/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 11 | 0 (0/0) | 22 | 1 (1/0) | 568 | — | — | — |
| `54-motor-driver/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 9 | 0 (0/0) | 9 | 1 (1/0) | 642 | — | — | — |
| `54-motor-driver/circuit.arduino-mega.json` |  | 0 (0/0) | 8 | 0 (0/0) | 15 | 5 (3/2) | 774 | — | — | — |
| `54-motor-driver/circuit.arduino-nano.json` |  | 0 (0/0) | 65 | 0 (0/0) | 16 | 5 (3/2) | 939 | — | — | — |
| `54-motor-driver/circuit.arduino-uno.json` |  | 0 (0/0) | 14 | 0 (0/0) | 25 | 5 (3/2) | 772 | — | — | — |
| `54-motor-driver/circuit.atmega168p.json` |  | 0 (0/0) | 97 | 0 (0/0) | 19 | 5 (3/2) | 636 | — | — | — |
| `54-motor-driver/circuit.pico.json` |  | 0 (0/0) | 17 | 0 (0/0) | 18 | 3 (1/2) | 1276 | — | — | — |
| `54-motor-driver/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 129 | 0 (0/0) | 11 | 1 (1/0) | 716 | — | — | — |
| `54-motor-driver/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 35 | 0 (0/0) | 14 | 1 (1/0) | 637 | — | — | — |
| `55-oled-hello/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 99 | 0 (0/0) | 8 | 1 (1/0) | 731 | — | — | — |
| `55-oled-hello/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 53 | 0 (0/0) | 7 | 1 (0/1) | 1762 | — | — | — |
| `55-oled-hello/circuit-flat.arduino-uno.json` |  | 0 (0/0) | 88 | 2 (2/0) | 12 | 1 (1/0) | 923 | — | — | — |
| `55-oled-hello/circuit-flat.atmega168p.json` |  | 0 (0/0) | 136 | 2 (2/0) | 6 | 1 (1/0) | 481 | — | — | — |
| `55-oled-hello/circuit-flat.attiny85.json` |  | 0 (0/0) | 101 | 0 (0/0) | 8 | 2 (1/1) | 415 | — | — | — |
| `55-oled-hello/circuit-flat.attiny88.json` |  | 0 (0/0) | 60 | 1 (1/0) | 15 | 1 (0/1) | 288 | — | — | — |
| `55-oled-hello/circuit-flat.pico.json` |  | 0 (0/0) | 108 | 2 (2/0) | 10 | 1 (0/1) | 490 | — | — | — |
| `55-oled-hello/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 37 | 0 (0/0) | 12 | 3 (3/0) | 536 | — | — | — |
| `55-oled-hello/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 71 | 2 (2/0) | 20 | 2 (2/0) | 324 | — | — | — |
| `55-oled-hello/circuit-flat.stc89c52rc.json` |  | 0 (0/0) | 19 | 0 (0/0) | 6 | 3 (3/0) | 310 | — | — | — |
| `55-oled-hello/circuit.arduino-mega.json` |  | 0 (0/0) | 104 | 0 (0/0) | 7 | 1 (1/0) | 361 | — | — | — |
| `55-oled-hello/circuit.arduino-nano.json` |  | 0 (0/0) | 41 | 0 (0/0) | 16 | 1 (0/1) | 337 | — | — | — |
| `55-oled-hello/circuit.arduino-uno.json` | 4 | 0 (0/0) | 279 | 2 (2/0) | 7 | 1 (1/0) | 444 | — | — | — |
| `55-oled-hello/circuit.atmega168p.json` |  | 0 (0/0) | 54 | 2 (2/0) | 10 | 1 (1/0) | 437 | — | — | — |
| `55-oled-hello/circuit.attiny85.json` |  | 0 (0/0) | 15 | 0 (0/0) | 16 | 2 (1/1) | 397 | — | — | — |
| `55-oled-hello/circuit.attiny88.json` |  | 0 (0/0) | 37 | 1 (1/0) | 9 | 3 (2/1) | 329 | — | — | — |
| `55-oled-hello/circuit.pico.json` |  | 0 (0/0) | 50 | 2 (2/0) | 8 | 1 (0/1) | 706 | — | — | — |
| `55-oled-hello/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 47 | 0 (0/0) | 8 | 3 (3/0) | 414 | — | — | — |
| `55-oled-hello/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 48 | 2 (2/0) | 10 | 1 (1/0) | 313 | — | — | — |
| `55-oled-hello/circuit.stc89c52rc.json` |  | 0 (0/0) | 59 | 0 (0/0) | 10 | 3 (3/0) | 340 | — | — | — |
| `56-logical-on-pin-level/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 14 | 0 (0/0) | 9 | 1 (1/0) | 391 | — | — | — |
| `56-logical-on-pin-level/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 9 | 0 (0/0) | 7 | 1 (1/0) | 333 | — | — | — |
| `56-logical-on-pin-level/circuit-flat.arduino-uno.json` |  | 0 (0/0) | 8 | 0 (0/0) | 9 | 1 (1/0) | 338 | — | — | — |
| `56-logical-on-pin-level/circuit-flat.atmega168p.json` |  | 0 (0/0) | 19 | 0 (0/0) | 29 | 1 (1/0) | 287 | — | — | — |
| `56-logical-on-pin-level/circuit-flat.attiny85.json` |  | 0 (0/0) | 2 | 0 (0/0) | 5 | 1 (1/0) | 355 | — | — | — |
| `56-logical-on-pin-level/circuit-flat.attiny88.json` |  | 0 (0/0) | 6 | 0 (0/0) | 9 | 1 (1/0) | 283 | — | — | — |
| `56-logical-on-pin-level/circuit-flat.pico.json` |  | 0 (0/0) | 2 | 0 (0/0) | 13 | 1 (1/0) | 332 | — | — | — |
| `56-logical-on-pin-level/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 26 | 0 (0/0) | 15 | 0 (0/0) | 357 | — | — | — |
| `56-logical-on-pin-level/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 20 | 0 (0/0) | 11 | 0 (0/0) | 339 | — | — | — |
| `56-logical-on-pin-level/circuit-flat.stc89c52rc.json` |  | 0 (0/0) | 19 | 0 (0/0) | 11 | 0 (0/0) | 320 | — | — | — |
| `56-logical-on-pin-level/circuit-flat.stm32f030.json` |  | 0 (0/0) | 17 | 0 (0/0) | 13 | 1 (1/0) | 280 | — | — | — |
| `56-logical-on-pin-level/circuit.arduino-mega.json` |  | 0 (0/0) | 18 | 0 (0/0) | 15 | 1 (1/0) | 369 | — | — | — |
| `56-logical-on-pin-level/circuit.arduino-nano.json` |  | 0 (0/0) | 10 | 0 (0/0) | 5 | 1 (1/0) | 331 | — | — | — |
| `56-logical-on-pin-level/circuit.arduino-uno.json` |  | 0 (0/0) | 7 | 0 (0/0) | 7 | 1 (1/0) | 1079 | — | — | — |
| `56-logical-on-pin-level/circuit.atmega168p.json` |  | 0 (0/0) | 26 | 0 (0/0) | 8 | 1 (1/0) | 920 | — | — | — |
| `56-logical-on-pin-level/circuit.attiny85.json` |  | 0 (0/0) | 7 | 0 (0/0) | 11 | 1 (1/0) | 497 | — | — | — |
| `56-logical-on-pin-level/circuit.attiny88.json` |  | 0 (0/0) | 71 | 0 (0/0) | 15 | 2 (2/0) | 456 | — | — | — |
| `56-logical-on-pin-level/circuit.pico.json` |  | 0 (0/0) | 5 | 0 (0/0) | 11 | 1 (1/0) | 340 | — | — | — |
| `56-logical-on-pin-level/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 13 | 0 (0/0) | 7 | 0 (0/0) | 315 | — | — | — |
| `56-logical-on-pin-level/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 9 | 0 (0/0) | 6 | 0 (0/0) | 343 | — | — | — |
| `56-logical-on-pin-level/circuit.stc89c52rc.json` |  | 0 (0/0) | 57 | 0 (0/0) | 5 | 0 (0/0) | 455 | — | — | — |
| `56-logical-on-pin-level/circuit.stm32f030.json` |  | 0 (0/0) | 4 | 0 (0/0) | 8 | 1 (1/0) | 349 | — | — | — |
| `60-retro-console/circuit-flat.arduino-mega.json` |  | 2 (2/0) | 8836 | ERR | — | 85 (70/15) | 2169 | — | — | — |
| `60-retro-console/circuit-flat.json` | 2 | 1 (1/0) | 6909 | ERR | — | 9 (3/6) | 596 | — | — | — |
| `60-retro-console/circuit-flat.stc12c5a60s2.json` |  | 1 (1/0) | 9673 | ERR | — | 9 (3/6) | 765 | — | — | — |
| `60-retro-console/circuit.arduino-mega.json` |  | 1 (1/0) | 6536 | ERR | — | 57 (35/22) | 1836 | — | — | — |
| `60-retro-console/circuit.json` |  | 1 (1/0) | 5286 | ERR | — | 9 (3/6) | 1125 | — | — | — |
| `60-retro-console/circuit.stc12c5a60s2.json` |  | 3 (3/0) | 7372 | ERR | — | 10 (6/4) | 692 | — | — | — |
| `61-console-pong/circuit-flat.arduino-mega.json` |  | 2 (2/0) | 6241 | ERR | — | 76 (62/14) | 2350 | — | — | — |
| `61-console-pong/circuit-flat.json` |  | 1 (1/0) | 4939 | ERR | — | 9 (3/6) | 688 | — | — | — |
| `61-console-pong/circuit-flat.stc12c5a60s2.json` |  | 1 (1/0) | 6936 | ERR | — | 9 (3/6) | 659 | — | — | — |
| `61-console-pong/circuit.arduino-mega.json` |  | 1 (1/0) | 6057 | ERR | — | 57 (35/22) | 1077 | — | — | — |
| `61-console-pong/circuit.json` |  | 1 (1/0) | 4874 | ERR | — | 9 (3/6) | 466 | — | — | — |
| `61-console-pong/circuit.stc12c5a60s2.json` |  | 3 (3/0) | 6440 | ERR | — | 9 (4/5) | 683 | — | — | — |
| `70-calculator-simple/circuit-flat.arduino-mega.json` |  | 1 (1/0) | 1040 | ERR | — | 49 (31/18) | 2265 | — | — | — |
| `70-calculator-simple/circuit-flat.attiny88.json` |  | 1 (1/0) | 850 | ERR | — | 22 (14/8) | 1891 | — | — | — |
| `70-calculator-simple/circuit-flat.json` |  | 1 (1/0) | 2714 | ERR | — | 34 (27/7) | 816 | — | — | — |
| `70-calculator-simple/circuit-flat.stc12c5a60s2.json` |  | 1 (1/0) | 651 | ERR | — | 70 (51/19) | 1659 | — | — | — |
| `70-calculator-simple/circuit-flat.stc15f2k60s2.json` |  | 1 (1/0) | 717 | ERR | — | 67 (50/17) | 2097 | — | — | — |
| `70-calculator-simple/circuit-flat.stc89c52rc.json` |  | 1 (1/0) | 853 | ERR | — | 70 (51/19) | 1701 | — | — | — |
| `70-calculator-simple/circuit.arduino-mega.json` |  | 1 (1/0) | 818 | ERR | — | 39 (23/16) | 3126 | — | — | — |
| `70-calculator-simple/circuit.attiny88.json` |  | 1 (1/0) | 793 | ERR | — | 22 (14/8) | 1735 | — | — | — |
| `70-calculator-simple/circuit.json` |  | 1 (1/0) | 2522 | ERR | — | 34 (27/7) | 1176 | — | — | — |
| `70-calculator-simple/circuit.stc12c5a60s2.json` |  | 1 (1/0) | 636 | ERR | — | 70 (51/19) | 2066 | — | — | — |
| `70-calculator-simple/circuit.stc15f2k60s2.json` |  | 1 (1/0) | 575 | ERR | — | 67 (50/17) | 2112 | — | — | — |
| `70-calculator-simple/circuit.stc89c52rc.json` |  | 1 (1/0) | 842 | ERR | — | 70 (51/19) | 1751 | — | — | — |
| `70-calculator/circuit-flat.arduino-mega.json` |  | 1 (1/0) | 809 | ERR | — | 49 (31/18) | 2261 | — | — | — |
| `70-calculator/circuit-flat.attiny88.json` |  | 1 (1/0) | 741 | ERR | — | 22 (14/8) | 2082 | — | — | — |
| `70-calculator/circuit-flat.json` |  | 1 (1/0) | 2511 | ERR | — | 34 (27/7) | 1209 | — | — | — |
| `70-calculator/circuit-flat.stc12c5a60s2.json` |  | 1 (1/0) | 699 | ERR | — | 70 (51/19) | 1682 | — | — | — |
| `70-calculator/circuit-flat.stc15f2k60s2.json` |  | 1 (1/0) | 586 | ERR | — | 67 (50/17) | 1904 | — | — | — |
| `70-calculator/circuit-flat.stc89c52rc.json` |  | 1 (1/0) | 690 | ERR | — | 70 (51/19) | 1506 | — | — | — |
| `70-calculator/circuit.arduino-mega.json` |  | 1 (1/0) | 655 | ERR | — | 39 (23/16) | 3078 | — | — | — |
| `70-calculator/circuit.attiny88.json` |  | 1 (1/0) | 702 | ERR | — | 22 (14/8) | 1827 | — | — | — |
| `70-calculator/circuit.json` |  | 1 (1/0) | 2525 | ERR | — | 34 (27/7) | 1064 | — | — | — |
| `70-calculator/circuit.stc12c5a60s2.json` |  | 1 (1/0) | 688 | ERR | — | 70 (51/19) | 1900 | — | — | — |
| `70-calculator/circuit.stc15f2k60s2.json` |  | 1 (1/0) | 717 | ERR | — | 67 (50/17) | 1980 | — | — | — |
| `70-calculator/circuit.stc89c52rc.json` |  | 1 (1/0) | 889 | ERR | — | 70 (51/19) | 1752 | — | — | — |
| `71-calculator-pcb/circuit.json` |  | 0 (0/0) | 76 | 14 (12/2) | 74 | 42 (32/10) | 956 | — | — | — |
| `72-pico-oled-hello/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 8 | 1 (1/0) | 6 | 1 (1/0) | 465 | — | — | — |
| `72-pico-oled-hello/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 7 | 0 (0/0) | 7 | 2 (2/0) | 667 | — | — | — |
| `72-pico-oled-hello/circuit-flat.arduino-uno.json` |  | 0 (0/0) | 9 | 0 (0/0) | 6 | 1 (1/0) | 682 | — | — | — |
| `72-pico-oled-hello/circuit-flat.atmega168p.json` |  | 0 (0/0) | 5 | 0 (0/0) | 11 | 1 (1/0) | 758 | — | — | — |
| `72-pico-oled-hello/circuit-flat.attiny85.json` |  | 0 (0/0) | 4 | 1 (1/0) | 13 | 1 (1/0) | 409 | — | — | — |
| `72-pico-oled-hello/circuit-flat.attiny88.json` |  | 0 (0/0) | 8 | 0 (0/0) | 10 | 3 (3/0) | 356 | — | — | — |
| `72-pico-oled-hello/circuit-flat.json` |  | 0 (0/0) | 7 | 0 (0/0) | 11 | 1 (1/0) | 453 | — | — | — |
| `72-pico-oled-hello/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 3 | 1 (1/0) | 8 | 0 (0/0) | 447 | — | — | — |
| `72-pico-oled-hello/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 3 | 1 (1/0) | 6 | 0 (0/0) | 319 | — | — | — |
| `72-pico-oled-hello/circuit-flat.stc89c52rc.json` |  | 0 (0/0) | 3 | 1 (1/0) | 5 | 0 (0/0) | 459 | — | — | — |
| `72-pico-oled-hello/circuit.arduino-mega.json` |  | 0 (0/0) | 14 | 0 (0/0) | 4 | 2 (2/0) | 391 | — | — | — |
| `72-pico-oled-hello/circuit.arduino-nano.json` |  | 0 (0/0) | 15 | 0 (0/0) | 5 | 2 (2/0) | 455 | — | — | — |
| `72-pico-oled-hello/circuit.arduino-uno.json` |  | 0 (0/0) | 12 | 0 (0/0) | 11 | 1 (1/0) | 357 | — | — | — |
| `72-pico-oled-hello/circuit.atmega168p.json` |  | 0 (0/0) | 4 | 0 (0/0) | 10 | 1 (1/0) | 333 | — | — | — |
| `72-pico-oled-hello/circuit.attiny85.json` |  | 0 (0/0) | 5 | 1 (1/0) | 14 | 1 (1/0) | 308 | — | — | — |
| `72-pico-oled-hello/circuit.attiny88.json` |  | 0 (0/0) | 10 | 0 (0/0) | 13 | 3 (3/0) | 362 | — | — | — |
| `72-pico-oled-hello/circuit.json` |  | 0 (0/0) | 12 | 0 (0/0) | 8 | 1 (1/0) | 343 | — | — | — |
| `72-pico-oled-hello/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 12 | 1 (1/0) | 9 | 0 (0/0) | 295 | — | — | — |
| `72-pico-oled-hello/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 10 | 1 (1/0) | 8 | 0 (0/0) | 370 | — | — | — |
| `72-pico-oled-hello/circuit.stc89c52rc.json` |  | 0 (0/0) | 21 | 1 (1/0) | 7 | 0 (0/0) | 700 | — | — | — |
| `72-soldered-key/circuit.json` |  | 0 (0/0) | 11 | 0 (0/0) | 11 | 0 (0/0) | 484 | — | — | — |
| `73-voltmeter/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 14 | 2 (2/0) | 23 | 3 (3/0) | 434 | — | — | — |
| `73-voltmeter/circuit-flat.arduino-uno.json` |  | 0 (0/0) | 4 | 2 (2/0) | 15 | 3 (3/0) | 500 | — | — | — |
| `73-voltmeter/circuit-flat.atmega168p.json` |  | 0 (0/0) | 3 | 2 (2/0) | 11 | 3 (3/0) | 411 | — | — | — |
| `73-voltmeter/circuit-flat.json` |  | 0 (0/0) | 7 | 2 (2/0) | 7 | 3 (3/0) | 439 | — | — | — |
| `73-voltmeter/circuit-flat.pico.json` |  | 0 (0/0) | 11 | 2 (2/0) | 21 | 4 (3/1) | 420 | — | — | — |
| `73-voltmeter/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 6 | 1 (1/0) | 9 | 1 (0/1) | 370 | — | — | — |
| `73-voltmeter/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 13 | 1 (1/0) | 10 | 1 (0/1) | 373 | — | — | — |
| `73-voltmeter/circuit.arduino-mega.json` |  | 0 (0/0) | 9 | 1 (1/0) | 14 | 2 (2/0) | 358 | — | — | — |
| `73-voltmeter/circuit.arduino-uno.json` |  | 0 (0/0) | 4 | 1 (1/0) | 19 | 2 (2/0) | 388 | — | — | — |
| `73-voltmeter/circuit.atmega168p.json` |  | 0 (0/0) | 12 | 1 (1/0) | 18 | 2 (2/0) | 445 | — | — | — |
| `73-voltmeter/circuit.attiny85.json` |  | 0 (0/0) | 12 | 0 (0/0) | 7 | 1 (1/0) | 304 | — | — | — |
| `73-voltmeter/circuit.attiny88.json` |  | 0 (0/0) | 11 | 2 (2/0) | 8 | 5 (5/0) | 373 | — | — | — |
| `73-voltmeter/circuit.json` |  | 0 (0/0) | 24 | 2 (2/0) | 13 | 3 (3/0) | 586 | — | — | — |
| `73-voltmeter/circuit.pico.json` |  | 0 (0/0) | 16 | 2 (2/0) | 6 | 4 (3/1) | 338 | — | — | — |
| `73-voltmeter/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 25 | 1 (1/0) | 7 | 1 (0/1) | 699 | — | — | — |
| `73-voltmeter/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 6 | 1 (1/0) | 9 | 1 (0/1) | 432 | — | — | — |
| `74-ammeter/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 16 | 0 (0/0) | 8 | 1 (1/0) | 493 | — | — | — |
| `74-ammeter/circuit-flat.arduino-uno.json` |  | 0 (0/0) | 7 | 1 (1/0) | 9 | 2 (2/0) | 422 | — | — | — |
| `74-ammeter/circuit-flat.atmega168p.json` |  | 0 (0/0) | 12 | 1 (1/0) | 6 | 2 (2/0) | 322 | — | — | — |
| `74-ammeter/circuit-flat.json` |  | 0 (0/0) | 9 | 1 (1/0) | 6 | 2 (2/0) | 305 | — | — | — |
| `74-ammeter/circuit-flat.pico.json` |  | 0 (0/0) | 15 | 1 (1/0) | 7 | 3 (2/1) | 318 | — | — | — |
| `74-ammeter/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 5 | 0 (0/0) | 11 | 1 (1/0) | 486 | — | — | — |
| `74-ammeter/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 3 | 0 (0/0) | 12 | 2 (2/0) | 431 | — | — | — |
| `74-ammeter/circuit.arduino-mega.json` |  | 0 (0/0) | 5 | 0 (0/0) | 6 | 1 (1/0) | 355 | — | — | — |
| `74-ammeter/circuit.arduino-uno.json` |  | 0 (0/0) | 15 | 0 (0/0) | 12 | 1 (1/0) | 493 | — | — | — |
| `74-ammeter/circuit.atmega168p.json` |  | 0 (0/0) | 19 | 0 (0/0) | 16 | 1 (1/0) | 1238 | — | — | — |
| `74-ammeter/circuit.attiny85.json` |  | 0 (0/0) | 6 | 1 (1/0) | 23 | 3 (3/0) | 860 | — | — | — |
| `74-ammeter/circuit.attiny88.json` |  | 0 (0/0) | 9 | 2 (1/1) | 7 | 5 (5/0) | 1219 | — | — | — |
| `74-ammeter/circuit.json` | 4 | 0 (0/0) | 6 | 1 (1/0) | 15 | 2 (2/0) | 482 | — | — | — |
| `74-ammeter/circuit.pico.json` |  | 0 (0/0) | 16 | 1 (1/0) | 13 | 3 (2/1) | 407 | — | — | — |
| `74-ammeter/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 9 | 0 (0/0) | 17 | 1 (1/0) | 522 | — | — | — |
| `74-ammeter/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 13 | 0 (0/0) | 10 | 2 (2/0) | 665 | — | — | — |
| `75-battery-tester/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 130 | 1 (1/0) | 8 | 3 (3/0) | 442 | — | — | — |
| `75-battery-tester/circuit-flat.arduino-uno.json` |  | 0 (0/0) | 49 | 0 (0/0) | 24 | 1 (1/0) | 332 | — | — | — |
| `75-battery-tester/circuit-flat.atmega168p.json` |  | 0 (0/0) | 47 | 0 (0/0) | 15 | 1 (1/0) | 350 | — | — | — |
| `75-battery-tester/circuit-flat.json` |  | 0 (0/0) | 77 | 0 (0/0) | 8 | 1 (1/0) | 397 | — | — | — |
| `75-battery-tester/circuit-flat.pico.json` |  | 0 (0/0) | 56 | 1 (1/0) | 21 | 3 (2/1) | 386 | — | — | — |
| `75-battery-tester/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 49 | 1 (1/0) | 29 | 0 (0/0) | 1921 | — | — | — |
| `75-battery-tester/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 87 | 1 (1/0) | 18 | 0 (0/0) | 1198 | — | — | — |
| `75-battery-tester/circuit.arduino-mega.json` |  | 0 (0/0) | 49 | 1 (1/0) | 18 | 2 (2/0) | 680 | — | — | — |
| `75-battery-tester/circuit.arduino-uno.json` |  | 0 (0/0) | 43 | 1 (1/0) | 8 | 2 (2/0) | 538 | — | — | — |
| `75-battery-tester/circuit.atmega168p.json` |  | 0 (0/0) | 39 | 1 (1/0) | 15 | 2 (2/0) | 520 | — | — | — |
| `75-battery-tester/circuit.attiny85.json` |  | 0 (0/0) | 43 | 0 (0/0) | 7 | 2 (1/1) | 480 | — | — | — |
| `75-battery-tester/circuit.attiny88.json` |  | 0 (0/0) | 93 | 1 (1/0) | 13 | 3 (2/1) | 553 | — | — | — |
| `75-battery-tester/circuit.json` |  | 0 (0/0) | 64 | 0 (0/0) | 8 | 1 (1/0) | 563 | — | — | — |
| `75-battery-tester/circuit.pico.json` |  | 0 (0/0) | 60 | 1 (1/0) | 16 | 3 (2/1) | 490 | — | — | — |
| `75-battery-tester/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 70 | 1 (1/0) | 17 | 0 (0/0) | 760 | — | — | — |
| `75-battery-tester/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 137 | 1 (1/0) | 12 | 0 (0/0) | 365 | — | — | — |
| `76-multimeter/circuit-flat.json` |  | 7 (7/0) | 3228 | ERR | — | 9 (9/0) | 1419 | — | — | — |
| `76-multimeter/circuit.json` |  | 7 (7/0) | 3356 | ERR | — | 9 (9/0) | 937 | — | — | — |
| `77-keypad-keyshow/circuit.json` |  | 3 (3/0) | 3851 | ERR | — | 10 (9/1) | 632 | — | — | — |
| `77-keypad-keyshow/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 6125 | ERR | — | 10 (9/1) | 905 | — | — | — |
| `77-keypad-keyshow/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 6300 | ERR | — | 23 (19/4) | 875 | — | — | — |
| `78-a2-calculator/circuit.json` |  | 9 (9/0) | 4790 | ERR | — | 11 (11/0) | 629 | — | — | — |
| `79-a2-sampler/circuit.json` |  | 0 (0/0) | 18 | 90 (88/2) | 17 | 0 (0/0) | 273 | — | — | — |
| `79-a2-sampler/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 12 | 90 (88/2) | 26 | 0 (0/0) | 303 | — | — | — |
| `79-a2-sampler/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 34 | 57 (57/0) | 24 | 0 (0/0) | 274 | — | — | — |
| `79-a2-sampler/circuit.stc89c52rc.json` |  | 0 (0/0) | 20 | 90 (88/2) | 30 | 0 (0/0) | 348 | — | — | — |
| `80-a2-lcd-moving-text/circuit.json` |  | 0 (0/0) | 89 | 17 (16/1) | 10 | 2 (2/0) | 258 | — | — | — |
| `80-a2-lcd-moving-text/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 105 | 17 (16/1) | 18 | 2 (2/0) | 238 | — | — | — |
| `80-a2-lcd-moving-text/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 110 | 9 (8/1) | 12 | 2 (2/0) | 355 | — | — | — |
| `80-a2-lcd-moving-text/circuit.stc89c52rc.json` |  | 0 (0/0) | 67 | 17 (16/1) | 8 | 2 (2/0) | 321 | — | — | — |
| `81-8051-lcd1602-parallel/circuit.json` |  | 0 (0/0) | 121 | 12 (11/1) | 17 | 1 (1/0) | 415 | — | — | — |
| `81-8051-lcd1602-parallel/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 101 | 12 (11/1) | 21 | 1 (1/0) | 676 | — | — | — |
| `81-8051-lcd1602-parallel/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 18 | 14 (13/1) | 10 | 4 (2/2) | 632 | — | — | — |
| `81-8051-lcd1602-parallel/circuit.stc89c52rc.json` |  | 0 (0/0) | 122 | 12 (11/1) | 11 | 1 (1/0) | 308 | — | — | — |
| `82-a2-led-row/circuit.json` |  | 0 (0/0) | 32 | 16 (16/0) | 14 | 0 (0/0) | 337 | — | — | — |
| `82-a2-led-row/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 9 | 16 (16/0) | 18 | 0 (0/0) | 285 | — | — | — |
| `82-a2-led-row/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 17 | 20 (19/1) | 10 | 0 (0/0) | 364 | — | — | — |
| `82-a2-led-row/circuit.stc89c52rc.json` |  | 0 (0/0) | 8 | 16 (16/0) | 21 | 0 (0/0) | 333 | — | — | — |
| `arduino-01-analog-read-serial/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 4 | 0 (0/0) | 8 | 1 (1/0) | 321 | — | — | — |
| `arduino-01-analog-read-serial/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 6 | 0 (0/0) | 12 | 0 (0/0) | 364 | — | — | — |
| `arduino-01-analog-read-serial/circuit-flat.atmega168p.json` |  | 0 (0/0) | 5 | 0 (0/0) | 8 | 0 (0/0) | 326 | — | — | — |
| `arduino-01-analog-read-serial/circuit-flat.json` |  | 0 (0/0) | 6 | 0 (0/0) | 8 | 0 (0/0) | 264 | — | — | — |
| `arduino-01-analog-read-serial/circuit-flat.pico.json` |  | 0 (0/0) | 5 | 0 (0/0) | 11 | 0 (0/0) | 391 | — | — | — |
| `arduino-01-analog-read-serial/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 4 | 0 (0/0) | 5 | 0 (0/0) | 344 | — | — | — |
| `arduino-01-analog-read-serial/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 5 | 0 (0/0) | 10 | 0 (0/0) | 433 | — | — | — |
| `arduino-01-analog-read-serial/circuit.arduino-mega.json` |  | 0 (0/0) | 3 | 0 (0/0) | 5 | 0 (0/0) | 378 | — | — | — |
| `arduino-01-analog-read-serial/circuit.arduino-nano.json` |  | 0 (0/0) | 16 | 0 (0/0) | 3 | 0 (0/0) | 546 | — | — | — |
| `arduino-01-analog-read-serial/circuit.atmega168p.json` |  | 0 (0/0) | 5 | 0 (0/0) | 9 | 0 (0/0) | 668 | — | — | — |
| `arduino-01-analog-read-serial/circuit.attiny85.json` |  | 0 (0/0) | 10 | 0 (0/0) | 3 | 0 (0/0) | 317 | — | — | — |
| `arduino-01-analog-read-serial/circuit.attiny88.json` |  | 0 (0/0) | 6 | 0 (0/0) | 8 | 1 (1/0) | 259 | — | — | — |
| `arduino-01-analog-read-serial/circuit.json` |  | 0 (0/0) | 3 | 0 (0/0) | 5 | 0 (0/0) | 377 | — | — | — |
| `arduino-01-analog-read-serial/circuit.pico.json` |  | 0 (0/0) | 6 | 0 (0/0) | 13 | 0 (0/0) | 348 | — | — | — |
| `arduino-01-analog-read-serial/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 6 | 0 (0/0) | 6 | 0 (0/0) | 400 | — | — | — |
| `arduino-01-analog-read-serial/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 4 | 0 (0/0) | 5 | 0 (0/0) | 284 | — | — | — |
| `arduino-01-analog-read-serial/circuit.stm32f030.json` |  | 0 (0/0) | 2 | 0 (0/0) | 8 | 0 (0/0) | 399 | — | — | — |
| `arduino-01-blink/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 9 | 0 (0/0) | 10 | 1 (1/0) | 350 | — | — | — |
| `arduino-01-blink/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 7 | 0 (0/0) | 11 | 1 (1/0) | 522 | — | — | — |
| `arduino-01-blink/circuit-flat.atmega168p.json` |  | 0 (0/0) | 9 | 0 (0/0) | 9 | 1 (1/0) | 303 | — | — | — |
| `arduino-01-blink/circuit-flat.attiny85.json` |  | 0 (0/0) | 14 | 0 (0/0) | 5 | 1 (1/0) | 383 | — | — | — |
| `arduino-01-blink/circuit-flat.attiny88.json` |  | 0 (0/0) | 9 | 0 (0/0) | 6 | 2 (1/1) | 407 | — | — | — |
| `arduino-01-blink/circuit-flat.json` |  | 0 (0/0) | 6 | 0 (0/0) | 5 | 1 (1/0) | 337 | — | — | — |
| `arduino-01-blink/circuit-flat.pico.json` |  | 0 (0/0) | 16 | 0 (0/0) | 10 | 0 (0/0) | 756 | — | — | — |
| `arduino-01-blink/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 70 | 0 (0/0) | 11 | 0 (0/0) | 497 | — | — | — |
| `arduino-01-blink/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 9 | 0 (0/0) | 18 | 0 (0/0) | 333 | — | — | — |
| `arduino-01-blink/circuit-flat.stc89c52rc.json` |  | 0 (0/0) | 10 | 0 (0/0) | 17 | 0 (0/0) | 362 | — | — | — |
| `arduino-01-blink/circuit.arduino-mega.json` |  | 0 (0/0) | 19 | 0 (0/0) | 4 | 1 (1/0) | 419 | — | — | — |
| `arduino-01-blink/circuit.arduino-nano.json` |  | 0 (0/0) | 9 | 0 (0/0) | 12 | 1 (1/0) | 301 | — | — | — |
| `arduino-01-blink/circuit.atmega168p.json` |  | 0 (0/0) | 8 | 0 (0/0) | 5 | 1 (1/0) | 320 | — | — | — |
| `arduino-01-blink/circuit.attiny85.json` |  | 0 (0/0) | 10 | 0 (0/0) | 7 | 1 (1/0) | 311 | — | — | — |
| `arduino-01-blink/circuit.attiny88.json` |  | 0 (0/0) | 23 | 0 (0/0) | 8 | 2 (1/1) | 265 | — | — | — |
| `arduino-01-blink/circuit.json` |  | 0 (0/0) | 6 | 0 (0/0) | 11 | 1 (1/0) | 311 | — | — | — |
| `arduino-01-blink/circuit.pico.json` |  | 0 (0/0) | 19 | 0 (0/0) | 6 | 0 (0/0) | 275 | — | — | — |
| `arduino-01-blink/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 39 | 0 (0/0) | 12 | 0 (0/0) | 399 | — | — | — |
| `arduino-01-blink/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 18 | 0 (0/0) | 6 | 0 (0/0) | 263 | — | — | — |
| `arduino-01-blink/circuit.stc89c52rc.json` |  | 0 (0/0) | 25 | 0 (0/0) | 11 | 0 (0/0) | 521 | — | — | — |
| `arduino-01-blink/circuit.stm32f030.json` |  | 0 (0/0) | 6 | 0 (0/0) | 10 | 1 (1/0) | 358 | — | — | — |
| `arduino-01-digital-read-serial/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 6 | 0 (0/0) | 8 | 1 (1/0) | 400 | — | — | — |
| `arduino-01-digital-read-serial/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 5 | 0 (0/0) | 13 | 0 (0/0) | 640 | — | — | — |
| `arduino-01-digital-read-serial/circuit-flat.atmega168p.json` |  | 0 (0/0) | 9 | 0 (0/0) | 13 | 0 (0/0) | 312 | — | — | — |
| `arduino-01-digital-read-serial/circuit-flat.json` |  | 0 (0/0) | 4 | 0 (0/0) | 9 | 0 (0/0) | 275 | — | — | — |
| `arduino-01-digital-read-serial/circuit-flat.pico.json` |  | 0 (0/0) | 10 | 0 (0/0) | 4 | 0 (0/0) | 335 | — | — | — |
| `arduino-01-digital-read-serial/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 7 | 0 (0/0) | 14 | 0 (0/0) | 353 | — | — | — |
| `arduino-01-digital-read-serial/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 2 | 0 (0/0) | 8 | 0 (0/0) | 343 | — | — | — |
| `arduino-01-digital-read-serial/circuit-flat.stc89c52rc.json` |  | 0 (0/0) | 28 | 0 (0/0) | 5 | 0 (0/0) | 350 | — | — | — |
| `arduino-01-digital-read-serial/circuit.arduino-mega.json` |  | 0 (0/0) | 13 | 0 (0/0) | 10 | 1 (1/0) | 328 | — | — | — |
| `arduino-01-digital-read-serial/circuit.arduino-nano.json` |  | 0 (0/0) | 8 | 0 (0/0) | 5 | 0 (0/0) | 307 | — | — | — |
| `arduino-01-digital-read-serial/circuit.atmega168p.json` |  | 0 (0/0) | 9 | 0 (0/0) | 5 | 1 (1/0) | 400 | — | — | — |
| `arduino-01-digital-read-serial/circuit.attiny85.json` |  | 0 (0/0) | 4 | 0 (0/0) | 16 | 0 (0/0) | 436 | — | — | — |
| `arduino-01-digital-read-serial/circuit.attiny88.json` |  | 0 (0/0) | 16 | 0 (0/0) | 11 | 0 (0/0) | 415 | — | — | — |
| `arduino-01-digital-read-serial/circuit.json` |  | 0 (0/0) | 11 | 0 (0/0) | 10 | 0 (0/0) | 255 | — | — | — |
| `arduino-01-digital-read-serial/circuit.pico.json` |  | 0 (0/0) | 16 | 0 (0/0) | 23 | 0 (0/0) | 341 | — | — | — |
| `arduino-01-digital-read-serial/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 23 | 0 (0/0) | 21 | 0 (0/0) | 474 | — | — | — |
| `arduino-01-digital-read-serial/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 24 | 0 (0/0) | 11 | 0 (0/0) | 797 | — | — | — |
| `arduino-01-digital-read-serial/circuit.stc89c52rc.json` |  | 0 (0/0) | 24 | 0 (0/0) | 15 | 0 (0/0) | 463 | — | — | — |
| `arduino-01-digital-read-serial/circuit.stm32f030.json` |  | 0 (0/0) | 2 | 1 (0/1) | 11 | 0 (0/0) | 606 | — | — | — |
| `arduino-01-fade/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 5 | 0 (0/0) | 5 | 1 (1/0) | 430 | — | — | — |
| `arduino-01-fade/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 6 | 0 (0/0) | 10 | 1 (1/0) | 358 | — | — | — |
| `arduino-01-fade/circuit-flat.atmega168p.json` |  | 0 (0/0) | 4 | 0 (0/0) | 18 | 1 (1/0) | 309 | — | — | — |
| `arduino-01-fade/circuit-flat.attiny85.json` |  | 0 (0/0) | 4 | 0 (0/0) | 8 | 1 (1/0) | 327 | — | — | — |
| `arduino-01-fade/circuit-flat.json` |  | 0 (0/0) | 9 | 0 (0/0) | 8 | 1 (1/0) | 285 | — | — | — |
| `arduino-01-fade/circuit-flat.pico.json` |  | 0 (0/0) | 30 | 0 (0/0) | 7 | 0 (0/0) | 297 | — | — | — |
| `arduino-01-fade/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 11 | 0 (0/0) | 6 | 0 (0/0) | 305 | — | — | — |
| `arduino-01-fade/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 19 | 0 (0/0) | 5 | 0 (0/0) | 334 | — | — | — |
| `arduino-01-fade/circuit.arduino-mega.json` |  | 0 (0/0) | 5 | 0 (0/0) | 15 | 1 (1/0) | 254 | — | — | — |
| `arduino-01-fade/circuit.arduino-nano.json` |  | 0 (0/0) | 7 | 0 (0/0) | 15 | 1 (1/0) | 280 | — | — | — |
| `arduino-01-fade/circuit.atmega168p.json` |  | 0 (0/0) | 5 | 0 (0/0) | 5 | 1 (1/0) | 352 | — | — | — |
| `arduino-01-fade/circuit.attiny85.json` |  | 0 (0/0) | 9 | 0 (0/0) | 16 | 1 (1/0) | 346 | — | — | — |
| `arduino-01-fade/circuit.json` |  | 0 (0/0) | 18 | 0 (0/0) | 11 | 1 (1/0) | 679 | — | — | — |
| `arduino-01-fade/circuit.pico.json` |  | 0 (0/0) | 25 | 0 (0/0) | 15 | 0 (0/0) | 333 | — | — | — |
| `arduino-01-fade/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 13 | 0 (0/0) | 14 | 0 (0/0) | 374 | — | — | — |
| `arduino-01-fade/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 31 | 0 (0/0) | 4 | 0 (0/0) | 271 | — | — | — |
| `arduino-01-fade/circuit.stm32f030.json` |  | 0 (0/0) | 5 | 0 (0/0) | 5 | 1 (1/0) | 279 | — | — | — |
| `arduino-01-read-analog-voltage/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 6 | 0 (0/0) | 7 | 1 (1/0) | 290 | — | — | — |
| `arduino-01-read-analog-voltage/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 6 | 0 (0/0) | 5 | 0 (0/0) | 354 | — | — | — |
| `arduino-01-read-analog-voltage/circuit-flat.atmega168p.json` |  | 0 (0/0) | 27 | 0 (0/0) | 4 | 0 (0/0) | 353 | — | — | — |
| `arduino-01-read-analog-voltage/circuit-flat.json` |  | 0 (0/0) | 4 | 0 (0/0) | 7 | 0 (0/0) | 309 | — | — | — |
| `arduino-01-read-analog-voltage/circuit-flat.pico.json` |  | 0 (0/0) | 5 | 0 (0/0) | 4 | 0 (0/0) | 558 | — | — | — |
| `arduino-01-read-analog-voltage/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 27 | 0 (0/0) | 8 | 0 (0/0) | 351 | — | — | — |
| `arduino-01-read-analog-voltage/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 2 | 0 (0/0) | 4 | 0 (0/0) | 271 | — | — | — |
| `arduino-01-read-analog-voltage/circuit.arduino-mega.json` |  | 0 (0/0) | 2 | 0 (0/0) | 14 | 0 (0/0) | 307 | — | — | — |
| `arduino-01-read-analog-voltage/circuit.arduino-nano.json` |  | 0 (0/0) | 44 | 0 (0/0) | 4 | 0 (0/0) | 431 | — | — | — |
| `arduino-01-read-analog-voltage/circuit.atmega168p.json` |  | 0 (0/0) | 3 | 0 (0/0) | 16 | 0 (0/0) | 363 | — | — | — |
| `arduino-01-read-analog-voltage/circuit.attiny85.json` |  | 0 (0/0) | 5 | 0 (0/0) | 9 | 0 (0/0) | 766 | — | — | — |
| `arduino-01-read-analog-voltage/circuit.attiny88.json` |  | 0 (0/0) | 2 | 0 (0/0) | 10 | 1 (1/0) | 391 | — | — | — |
| `arduino-01-read-analog-voltage/circuit.json` |  | 0 (0/0) | 81 | 0 (0/0) | 13 | 0 (0/0) | 397 | — | — | — |
| `arduino-01-read-analog-voltage/circuit.pico.json` |  | 0 (0/0) | 30 | 0 (0/0) | 10 | 0 (0/0) | 320 | — | — | — |
| `arduino-01-read-analog-voltage/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 18 | 0 (0/0) | 6 | 0 (0/0) | 407 | — | — | — |
| `arduino-01-read-analog-voltage/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 20 | 0 (0/0) | 5 | 0 (0/0) | 224 | — | — | — |
| `arduino-01-read-analog-voltage/circuit.stm32f030.json` |  | 0 (0/0) | 3 | 0 (0/0) | 10 | 0 (0/0) | 389 | — | — | — |
| `arduino-02-blink-without-delay/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 9 | 0 (0/0) | 11 | 3 (2/1) | 331 | — | — | — |
| `arduino-02-blink-without-delay/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 7 | 0 (0/0) | 16 | 2 (2/0) | 269 | — | — | — |
| `arduino-02-blink-without-delay/circuit-flat.atmega168p.json` |  | 0 (0/0) | 5 | 0 (0/0) | 14 | 2 (2/0) | 336 | — | — | — |
| `arduino-02-blink-without-delay/circuit-flat.attiny85.json` |  | 0 (0/0) | 4 | 0 (0/0) | 11 | 3 (3/0) | 308 | — | — | — |
| `arduino-02-blink-without-delay/circuit-flat.attiny88.json` |  | 0 (0/0) | 6 | 0 (0/0) | 19 | 1 (0/1) | 509 | — | — | — |
| `arduino-02-blink-without-delay/circuit-flat.json` |  | 0 (0/0) | 4 | 0 (0/0) | 8 | 2 (2/0) | 439 | — | — | — |
| `arduino-02-blink-without-delay/circuit-flat.pico.json` |  | 0 (0/0) | 13 | 0 (0/0) | 7 | 2 (1/1) | 347 | — | — | — |
| `arduino-02-blink-without-delay/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 4 | 0 (0/0) | 8 | 0 (0/0) | 433 | — | — | — |
| `arduino-02-blink-without-delay/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 6 | 0 (0/0) | 23 | 0 (0/0) | 859 | — | — | — |
| `arduino-02-blink-without-delay/circuit-flat.stc89c52rc.json` |  | 0 (0/0) | 7 | 0 (0/0) | 19 | 0 (0/0) | 446 | — | — | — |
| `arduino-02-blink-without-delay/circuit.arduino-mega.json` |  | 0 (0/0) | 14 | 0 (0/0) | 14 | 3 (2/1) | 410 | — | — | — |
| `arduino-02-blink-without-delay/circuit.arduino-nano.json` |  | 0 (0/0) | 15 | 0 (0/0) | 16 | 2 (2/0) | 386 | — | — | — |
| `arduino-02-blink-without-delay/circuit.atmega168p.json` |  | 0 (0/0) | 9 | 0 (0/0) | 13 | 3 (2/1) | 377 | — | — | — |
| `arduino-02-blink-without-delay/circuit.attiny85.json` |  | 0 (0/0) | 6 | 0 (0/0) | 7 | 3 (3/0) | 375 | — | — | — |
| `arduino-02-blink-without-delay/circuit.attiny88.json` |  | 0 (0/0) | 19 | 0 (0/0) | 9 | 1 (0/1) | 435 | — | — | — |
| `arduino-02-blink-without-delay/circuit.json` |  | 0 (0/0) | 4 | 0 (0/0) | 10 | 3 (2/1) | 478 | — | — | — |
| `arduino-02-blink-without-delay/circuit.pico.json` |  | 0 (0/0) | 18 | 0 (0/0) | 10 | 2 (1/1) | 335 | — | — | — |
| `arduino-02-blink-without-delay/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 17 | 0 (0/0) | 19 | 0 (0/0) | 346 | — | — | — |
| `arduino-02-blink-without-delay/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 18 | 0 (0/0) | 9 | 0 (0/0) | 332 | — | — | — |
| `arduino-02-blink-without-delay/circuit.stc89c52rc.json` |  | 0 (0/0) | 10 | 0 (0/0) | 5 | 0 (0/0) | 280 | — | — | — |
| `arduino-02-blink-without-delay/circuit.stm32f030.json` |  | 0 (0/0) | 5 | 0 (0/0) | 5 | 3 (2/1) | 328 | — | — | — |
| `arduino-02-button/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 12 | 0 (0/0) | 15 | 3 (2/1) | 363 | — | — | — |
| `arduino-02-button/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 4 | 0 (0/0) | 8 | 2 (2/0) | 482 | — | — | — |
| `arduino-02-button/circuit-flat.atmega168p.json` |  | 0 (0/0) | 3 | 0 (0/0) | 16 | 2 (2/0) | 554 | — | — | — |
| `arduino-02-button/circuit-flat.attiny85.json` |  | 0 (0/0) | 6 | 0 (0/0) | 12 | 3 (3/0) | 344 | — | — | — |
| `arduino-02-button/circuit-flat.attiny88.json` |  | 0 (0/0) | 10 | 0 (0/0) | 22 | 0 (0/0) | 286 | — | — | — |
| `arduino-02-button/circuit-flat.json` |  | 0 (0/0) | 6 | 0 (0/0) | 36 | 2 (2/0) | 1444 | — | — | — |
| `arduino-02-button/circuit-flat.pico.json` |  | 0 (0/0) | 11 | 0 (0/0) | 18 | 2 (1/1) | 583 | — | — | — |
| `arduino-02-button/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 6 | 0 (0/0) | 12 | 0 (0/0) | 474 | — | — | — |
| `arduino-02-button/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 5 | 0 (0/0) | 19 | 0 (0/0) | 610 | — | — | — |
| `arduino-02-button/circuit-flat.stc89c52rc.json` |  | 0 (0/0) | 47 | 0 (0/0) | 19 | 0 (0/0) | 550 | — | — | — |
| `arduino-02-button/circuit.arduino-mega.json` |  | 0 (0/0) | 6 | 0 (0/0) | 6 | 3 (2/1) | 621 | — | — | — |
| `arduino-02-button/circuit.arduino-nano.json` |  | 0 (0/0) | 14 | 0 (0/0) | 17 | 2 (2/0) | 518 | — | — | — |
| `arduino-02-button/circuit.atmega168p.json` |  | 0 (0/0) | 8 | 0 (0/0) | 17 | 3 (2/1) | 451 | — | — | — |
| `arduino-02-button/circuit.attiny85.json` |  | 0 (0/0) | 11 | 0 (0/0) | 8 | 3 (3/0) | 488 | — | — | — |
| `arduino-02-button/circuit.attiny88.json` |  | 0 (0/0) | 12 | 0 (0/0) | 9 | 0 (0/0) | 498 | — | — | — |
| `arduino-02-button/circuit.json` |  | 0 (0/0) | 6 | 0 (0/0) | 7 | 3 (2/1) | 459 | — | — | — |
| `arduino-02-button/circuit.pico.json` |  | 0 (0/0) | 8 | 0 (0/0) | 13 | 2 (1/1) | 656 | — | — | — |
| `arduino-02-button/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 9 | 0 (0/0) | 18 | 0 (0/0) | 503 | — | — | — |
| `arduino-02-button/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 11 | 0 (0/0) | 18 | 0 (0/0) | 399 | — | — | — |
| `arduino-02-button/circuit.stc89c52rc.json` |  | 0 (0/0) | 16 | 0 (0/0) | 6 | 0 (0/0) | 483 | — | — | — |
| `arduino-02-button/circuit.stm32f030.json` |  | 0 (0/0) | 13 | 0 (0/0) | 18 | 0 (0/0) | 321 | — | — | — |
| `arduino-02-debounce/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 9 | 0 (0/0) | 8 | 3 (2/1) | 380 | — | — | — |
| `arduino-02-debounce/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 4 | 0 (0/0) | 17 | 2 (2/0) | 474 | — | — | — |
| `arduino-02-debounce/circuit-flat.atmega168p.json` |  | 0 (0/0) | 3 | 0 (0/0) | 16 | 2 (2/0) | 429 | — | — | — |
| `arduino-02-debounce/circuit-flat.attiny85.json` |  | 0 (0/0) | 7 | 0 (0/0) | 12 | 3 (3/0) | 360 | — | — | — |
| `arduino-02-debounce/circuit-flat.attiny88.json` |  | 0 (0/0) | 9 | 0 (0/0) | 10 | 0 (0/0) | 387 | — | — | — |
| `arduino-02-debounce/circuit-flat.json` |  | 0 (0/0) | 7 | 0 (0/0) | 7 | 2 (2/0) | 343 | — | — | — |
| `arduino-02-debounce/circuit-flat.pico.json` |  | 0 (0/0) | 4 | 0 (0/0) | 15 | 2 (1/1) | 316 | — | — | — |
| `arduino-02-debounce/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 11 | 0 (0/0) | 12 | 0 (0/0) | 271 | — | — | — |
| `arduino-02-debounce/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 7 | 0 (0/0) | 16 | 0 (0/0) | 402 | — | — | — |
| `arduino-02-debounce/circuit-flat.stc89c52rc.json` |  | 0 (0/0) | 5 | 0 (0/0) | 15 | 0 (0/0) | 446 | — | — | — |
| `arduino-02-debounce/circuit.arduino-mega.json` |  | 0 (0/0) | 6 | 0 (0/0) | 13 | 3 (2/1) | 685 | — | — | — |
| `arduino-02-debounce/circuit.arduino-nano.json` |  | 0 (0/0) | 24 | 0 (0/0) | 9 | 2 (2/0) | 624 | — | — | — |
| `arduino-02-debounce/circuit.atmega168p.json` |  | 0 (0/0) | 5 | 0 (0/0) | 17 | 3 (2/1) | 515 | — | — | — |
| `arduino-02-debounce/circuit.attiny85.json` |  | 0 (0/0) | 17 | 0 (0/0) | 15 | 3 (3/0) | 399 | — | — | — |
| `arduino-02-debounce/circuit.attiny88.json` |  | 0 (0/0) | 9 | 0 (0/0) | 12 | 0 (0/0) | 373 | — | — | — |
| `arduino-02-debounce/circuit.json` |  | 0 (0/0) | 3 | 0 (0/0) | 7 | 3 (2/1) | 323 | — | — | — |
| `arduino-02-debounce/circuit.pico.json` |  | 0 (0/0) | 23 | 0 (0/0) | 8 | 2 (1/1) | 250 | — | — | — |
| `arduino-02-debounce/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 10 | 0 (0/0) | 7 | 0 (0/0) | 274 | — | — | — |
| `arduino-02-debounce/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 34 | 0 (0/0) | 20 | 0 (0/0) | 398 | — | — | — |
| `arduino-02-debounce/circuit.stc89c52rc.json` |  | 0 (0/0) | 8 | 0 (0/0) | 15 | 0 (0/0) | 380 | — | — | — |
| `arduino-02-debounce/circuit.stm32f030.json` |  | 0 (0/0) | 6 | 0 (0/0) | 12 | 0 (0/0) | 376 | — | — | — |
| `arduino-02-digital-input-pullup/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 3 | 0 (0/0) | 6 | 0 (0/0) | 367 | — | — | — |
| `arduino-02-digital-input-pullup/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 17 | 0 (0/0) | 7 | 0 (0/0) | 360 | — | — | — |
| `arduino-02-digital-input-pullup/circuit-flat.atmega168p.json` |  | 0 (0/0) | 4 | 0 (0/0) | 11 | 0 (0/0) | 270 | — | — | — |
| `arduino-02-digital-input-pullup/circuit-flat.json` |  | 0 (0/0) | 2 | 0 (0/0) | 10 | 0 (0/0) | 367 | — | — | — |
| `arduino-02-digital-input-pullup/circuit-flat.pico.json` |  | 0 (0/0) | 9 | 0 (0/0) | 13 | 1 (1/0) | 716 | — | — | — |
| `arduino-02-digital-input-pullup/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 7 | 0 (0/0) | 8 | 0 (0/0) | 532 | — | — | — |
| `arduino-02-digital-input-pullup/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 47 | 0 (0/0) | 18 | 0 (0/0) | 786 | — | — | — |
| `arduino-02-digital-input-pullup/circuit-flat.stc89c52rc.json` |  | 0 (0/0) | 3 | 0 (0/0) | 11 | 0 (0/0) | 641 | — | — | — |
| `arduino-02-digital-input-pullup/circuit.arduino-mega.json` |  | 0 (0/0) | 5 | 0 (0/0) | 8 | 2 (1/1) | 293 | — | — | — |
| `arduino-02-digital-input-pullup/circuit.arduino-nano.json` |  | 0 (0/0) | 8 | 0 (0/0) | 14 | 0 (0/0) | 350 | — | — | — |
| `arduino-02-digital-input-pullup/circuit.atmega168p.json` |  | 0 (0/0) | 12 | 0 (0/0) | 10 | 2 (1/1) | 301 | — | — | — |
| `arduino-02-digital-input-pullup/circuit.attiny85.json` |  | 0 (0/0) | 9 | 0 (0/0) | 17 | 1 (1/0) | 237 | — | — | — |
| `arduino-02-digital-input-pullup/circuit.attiny88.json` |  | 0 (0/0) | 3 | 0 (0/0) | 10 | 2 (2/0) | 234 | — | — | — |
| `arduino-02-digital-input-pullup/circuit.json` |  | 0 (0/0) | 36 | 0 (0/0) | 12 | 2 (1/1) | 259 | — | — | — |
| `arduino-02-digital-input-pullup/circuit.pico.json` |  | 0 (0/0) | 68 | 0 (0/0) | 16 | 1 (1/0) | 373 | — | — | — |
| `arduino-02-digital-input-pullup/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 10 | 0 (0/0) | 10 | 0 (0/0) | 313 | — | — | — |
| `arduino-02-digital-input-pullup/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 9 | 0 (0/0) | 12 | 0 (0/0) | 380 | — | — | — |
| `arduino-02-digital-input-pullup/circuit.stc89c52rc.json` |  | 0 (0/0) | 12 | 0 (0/0) | 19 | 0 (0/0) | 359 | — | — | — |
| `arduino-02-digital-input-pullup/circuit.stm32f030.json` |  | 0 (0/0) | 36 | 0 (0/0) | 16 | 0 (0/0) | 373 | — | — | — |
| `arduino-02-state-change/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 12 | 0 (0/0) | 17 | 3 (2/1) | 584 | — | — | — |
| `arduino-02-state-change/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 6 | 0 (0/0) | 6 | 2 (2/0) | 535 | — | — | — |
| `arduino-02-state-change/circuit-flat.atmega168p.json` |  | 0 (0/0) | 9 | 0 (0/0) | 16 | 2 (2/0) | 383 | — | — | — |
| `arduino-02-state-change/circuit-flat.json` |  | 0 (0/0) | 9 | 0 (0/0) | 8 | 2 (2/0) | 290 | — | — | — |
| `arduino-02-state-change/circuit-flat.pico.json` |  | 0 (0/0) | 9 | 0 (0/0) | 6 | 2 (1/1) | 235 | — | — | — |
| `arduino-02-state-change/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 8 | 0 (0/0) | 8 | 0 (0/0) | 266 | — | — | — |
| `arduino-02-state-change/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 4 | 0 (0/0) | 9 | 0 (0/0) | 334 | — | — | — |
| `arduino-02-state-change/circuit-flat.stc89c52rc.json` |  | 0 (0/0) | 11 | 0 (0/0) | 6 | 0 (0/0) | 272 | — | — | — |
| `arduino-02-state-change/circuit.arduino-mega.json` |  | 0 (0/0) | 6 | 0 (0/0) | 6 | 3 (2/1) | 352 | — | — | — |
| `arduino-02-state-change/circuit.arduino-nano.json` |  | 0 (0/0) | 5 | 0 (0/0) | 17 | 2 (2/0) | 356 | — | — | — |
| `arduino-02-state-change/circuit.atmega168p.json` |  | 0 (0/0) | 4 | 0 (0/0) | 9 | 3 (2/1) | 366 | — | — | — |
| `arduino-02-state-change/circuit.attiny85.json` |  | 0 (0/0) | 21 | 1 (0/1) | 14 | 0 (0/0) | 396 | — | — | — |
| `arduino-02-state-change/circuit.attiny88.json` |  | 0 (0/0) | 10 | 1 (1/0) | 11 | 0 (0/0) | 320 | — | — | — |
| `arduino-02-state-change/circuit.json` |  | 0 (0/0) | 29 | 0 (0/0) | 20 | 3 (2/1) | 290 | — | — | — |
| `arduino-02-state-change/circuit.pico.json` |  | 0 (0/0) | 91 | 0 (0/0) | 14 | 2 (1/1) | 288 | — | — | — |
| `arduino-02-state-change/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 15 | 0 (0/0) | 8 | 0 (0/0) | 539 | — | — | — |
| `arduino-02-state-change/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 6 | 0 (0/0) | 13 | 0 (0/0) | 373 | — | — | — |
| `arduino-02-state-change/circuit.stc89c52rc.json` |  | 0 (0/0) | 7 | 0 (0/0) | 18 | 0 (0/0) | 580 | — | — | — |
| `arduino-02-state-change/circuit.stm32f030.json` |  | 0 (0/0) | 5 | 0 (0/0) | 21 | 0 (0/0) | 363 | — | — | — |
| `arduino-02-tone-keyboard/circuit-flat.json` |  | 0 (0/0) | 7 | 1 (1/0) | 19 | 2 (1/1) | 460 | — | — | — |
| `arduino-02-tone-keyboard/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 3 | 0 (0/0) | 12 | 0 (0/0) | 345 | — | — | — |
| `arduino-02-tone-keyboard/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 4 | 0 (0/0) | 17 | 0 (0/0) | 303 | — | — | — |
| `arduino-02-tone-keyboard/circuit.arduino-mega.json` |  | 0 (0/0) | 7 | 1 (1/0) | 26 | 5 (4/1) | 334 | — | — | — |
| `arduino-02-tone-keyboard/circuit.arduino-nano.json` |  | 0 (0/0) | 4 | 1 (1/0) | 12 | 2 (1/1) | 323 | — | — | — |
| `arduino-02-tone-keyboard/circuit.atmega168p.json` |  | 0 (0/0) | 5 | 1 (1/0) | 12 | 2 (1/1) | 284 | — | — | — |
| `arduino-02-tone-keyboard/circuit.attiny85.json` |  | 0 (0/0) | 2 | 0 (0/0) | 8 | 3 (3/0) | 327 | — | — | — |
| `arduino-02-tone-keyboard/circuit.attiny88.json` |  | 0 (0/0) | 9 | 1 (1/0) | 8 | 3 (2/1) | 431 | — | — | — |
| `arduino-02-tone-keyboard/circuit.json` |  | 0 (0/0) | 4 | 2 (1/1) | 15 | 1 (0/1) | 369 | — | — | — |
| `arduino-02-tone-keyboard/circuit.pico.json` |  | 0 (0/0) | 4 | 1 (1/0) | 6 | 2 (1/1) | 345 | — | — | — |
| `arduino-02-tone-keyboard/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 8 | 0 (0/0) | 5 | 0 (0/0) | 296 | — | — | — |
| `arduino-02-tone-keyboard/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 11 | 0 (0/0) | 28 | 0 (0/0) | 687 | — | — | — |
| `arduino-02-tone-keyboard/circuit.stm32f030.json` |  | 0 (0/0) | 11 | 2 (1/1) | 21 | 1 (0/1) | 539 | — | — | — |
| `arduino-02-tone-melody/circuit-flat.json` |  | 0 (0/0) | 3 | 0 (0/0) | 6 | 0 (0/0) | 378 | — | — | — |
| `arduino-02-tone-melody/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 3 | 0 (0/0) | 10 | 0 (0/0) | 231 | — | — | — |
| `arduino-02-tone-melody/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 1 | 0 (0/0) | 4 | 0 (0/0) | 263 | — | — | — |
| `arduino-02-tone-melody/circuit-flat.stc89c52rc.json` |  | 0 (0/0) | 2 | 0 (0/0) | 8 | 0 (0/0) | 361 | — | — | — |
| `arduino-02-tone-melody/circuit.arduino-mega.json` |  | 0 (0/0) | 15 | 0 (0/0) | 10 | 1 (1/0) | 266 | — | — | — |
| `arduino-02-tone-melody/circuit.arduino-nano.json` |  | 0 (0/0) | 4 | 0 (0/0) | 10 | 0 (0/0) | 333 | — | — | — |
| `arduino-02-tone-melody/circuit.atmega168p.json` |  | 0 (0/0) | 1 | 0 (0/0) | 5 | 0 (0/0) | 282 | — | — | — |
| `arduino-02-tone-melody/circuit.attiny85.json` |  | 0 (0/0) | 3 | 0 (0/0) | 7 | 1 (1/0) | 322 | — | — | — |
| `arduino-02-tone-melody/circuit.attiny88.json` |  | 0 (0/0) | 4 | 0 (0/0) | 6 | 1 (1/0) | 295 | — | — | — |
| `arduino-02-tone-melody/circuit.json` |  | 0 (0/0) | 3 | 0 (0/0) | 4 | 0 (0/0) | 448 | — | — | — |
| `arduino-02-tone-melody/circuit.pico.json` |  | 0 (0/0) | 3 | 0 (0/0) | 4 | 0 (0/0) | 498 | — | — | — |
| `arduino-02-tone-melody/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 7 | 0 (0/0) | 11 | 0 (0/0) | 273 | — | — | — |
| `arduino-02-tone-melody/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 21 | 0 (0/0) | 4 | 0 (0/0) | 317 | — | — | — |
| `arduino-02-tone-melody/circuit.stc89c52rc.json` |  | 0 (0/0) | 12 | 0 (0/0) | 6 | 0 (0/0) | 361 | — | — | — |
| `arduino-02-tone-melody/circuit.stm32f030.json` |  | 0 (0/0) | 17 | 0 (0/0) | 5 | 0 (0/0) | 455 | — | — | — |
| `arduino-02-tone-multiple/circuit-flat.json` |  | 0 (0/0) | 8 | 0 (0/0) | 9 | 2 (1/1) | 527 | — | — | — |
| `arduino-02-tone-multiple/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 3 | 0 (0/0) | 8 | 0 (0/0) | 411 | — | — | — |
| `arduino-02-tone-multiple/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 3 | 0 (0/0) | 8 | 0 (0/0) | 436 | — | — | — |
| `arduino-02-tone-multiple/circuit-flat.stc89c52rc.json` |  | 0 (0/0) | 4 | 0 (0/0) | 9 | 0 (0/0) | 281 | — | — | — |
| `arduino-02-tone-multiple/circuit.arduino-mega.json` |  | 0 (0/0) | 3 | 0 (0/0) | 15 | 2 (2/0) | 366 | — | — | — |
| `arduino-02-tone-multiple/circuit.arduino-nano.json` |  | 0 (0/0) | 4 | 0 (0/0) | 14 | 2 (1/1) | 345 | — | — | — |
| `arduino-02-tone-multiple/circuit.atmega168p.json` |  | 0 (0/0) | 11 | 0 (0/0) | 14 | 2 (1/1) | 337 | — | — | — |
| `arduino-02-tone-multiple/circuit.attiny85.json` |  | 0 (0/0) | 3 | 0 (0/0) | 20 | 2 (2/0) | 340 | — | — | — |
| `arduino-02-tone-multiple/circuit.attiny88.json` |  | 0 (0/0) | 3 | 0 (0/0) | 14 | 2 (2/0) | 397 | — | — | — |
| `arduino-02-tone-multiple/circuit.json` |  | 0 (0/0) | 11 | 0 (0/0) | 14 | 2 (1/1) | 349 | — | — | — |
| `arduino-02-tone-multiple/circuit.pico.json` |  | 0 (0/0) | 5 | 0 (0/0) | 5 | 3 (2/1) | 327 | — | — | — |
| `arduino-02-tone-multiple/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 7 | 0 (0/0) | 17 | 0 (0/0) | 429 | — | — | — |
| `arduino-02-tone-multiple/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 21 | 0 (0/0) | 15 | 0 (0/0) | 374 | — | — | — |
| `arduino-02-tone-multiple/circuit.stc89c52rc.json` |  | 0 (0/0) | 14 | 0 (0/0) | 12 | 0 (0/0) | 369 | — | — | — |
| `arduino-02-tone-multiple/circuit.stm32f030.json` |  | 0 (0/0) | 3 | 0 (0/0) | 15 | 2 (1/1) | 944 | — | — | — |
| `arduino-02-tone-pitch-follower/circuit-flat.json` |  | 0 (0/0) | 3 | 0 (0/0) | 7 | 2 (1/1) | 456 | — | — | — |
| `arduino-02-tone-pitch-follower/circuit.arduino-mega.json` |  | 0 (0/0) | 5 | 0 (0/0) | 26 | 1 (1/0) | 409 | — | — | — |
| `arduino-02-tone-pitch-follower/circuit.arduino-nano.json` |  | 0 (0/0) | 6 | 0 (0/0) | 7 | 2 (1/1) | 283 | — | — | — |
| `arduino-02-tone-pitch-follower/circuit.atmega168p.json` |  | 0 (0/0) | 8 | 0 (0/0) | 13 | 2 (1/1) | 386 | — | — | — |
| `arduino-02-tone-pitch-follower/circuit.attiny85.json` |  | 0 (0/0) | 5 | 0 (0/0) | 13 | 2 (2/0) | 416 | — | — | — |
| `arduino-02-tone-pitch-follower/circuit.attiny88.json` |  | 0 (0/0) | 6 | 0 (0/0) | 37 | 0 (0/0) | 286 | — | — | — |
| `arduino-02-tone-pitch-follower/circuit.json` |  | 0 (0/0) | 4 | 0 (0/0) | 8 | 0 (0/0) | 390 | — | — | — |
| `arduino-02-tone-pitch-follower/circuit.pico.json` |  | 0 (0/0) | 8 | 0 (0/0) | 6 | 2 (1/1) | 382 | — | — | — |
| `arduino-02-tone-pitch-follower/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 6 | 0 (0/0) | 36 | 0 (0/0) | 391 | — | — | — |
| `arduino-02-tone-pitch-follower/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 5 | 0 (0/0) | 13 | 0 (0/0) | 467 | — | — | — |
| `arduino-02-tone-pitch-follower/circuit.stm32f030.json` |  | 0 (0/0) | 6 | 0 (0/0) | 18 | 0 (0/0) | 417 | — | — | — |
| `arduino-03-analog-in-out-serial/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 9 | 0 (0/0) | 44 | 2 (2/0) | 289 | — | — | — |
| `arduino-03-analog-in-out-serial/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 3 | ERR | — | 2 (1/1) | 398 | — | — | — |
| `arduino-03-analog-in-out-serial/circuit-flat.atmega168p.json` |  | 0 (0/0) | 72 | ERR | — | 2 (1/1) | 566 | — | — | — |
| `arduino-03-analog-in-out-serial/circuit-flat.json` |  | 0 (0/0) | 33 | ERR | — | 2 (1/1) | 510 | — | — | — |
| `arduino-03-analog-in-out-serial/circuit-flat.pico.json` |  | 0 (0/0) | 7 | 2 (2/0) | 7 | 4 (3/1) | 634 | — | — | — |
| `arduino-03-analog-in-out-serial/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 6 | 0 (0/0) | 9 | 0 (0/0) | 451 | — | — | — |
| `arduino-03-analog-in-out-serial/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 7 | 0 (0/0) | 12 | 0 (0/0) | 320 | — | — | — |
| `arduino-03-analog-in-out-serial/circuit.arduino-mega.json` |  | 0 (0/0) | 7 | 0 (0/0) | 7 | 2 (1/1) | 393 | — | — | — |
| `arduino-03-analog-in-out-serial/circuit.arduino-nano.json` |  | 0 (0/0) | 14 | ERR | — | 2 (1/1) | 374 | — | — | — |
| `arduino-03-analog-in-out-serial/circuit.atmega168p.json` |  | 0 (0/0) | 3 | 0 (0/0) | 17 | 2 (1/1) | 329 | — | — | — |
| `arduino-03-analog-in-out-serial/circuit.attiny85.json` |  | 0 (0/0) | 6 | 0 (0/0) | 11 | 1 (1/0) | 415 | — | — | — |
| `arduino-03-analog-in-out-serial/circuit.json` |  | 0 (0/0) | 4 | 0 (0/0) | 5 | 1 (0/1) | 344 | — | — | — |
| `arduino-03-analog-in-out-serial/circuit.pico.json` |  | 0 (0/0) | 7 | 2 (2/0) | 7 | 4 (3/1) | 391 | — | — | — |
| `arduino-03-analog-in-out-serial/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 7 | 0 (0/0) | 13 | 0 (0/0) | 299 | — | — | — |
| `arduino-03-analog-in-out-serial/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 6 | 0 (0/0) | 11 | 0 (0/0) | 368 | — | — | — |
| `arduino-03-analog-in-out-serial/circuit.stm32f030.json` |  | 0 (0/0) | 3 | 0 (0/0) | 11 | 0 (0/0) | 450 | — | — | — |
| `arduino-03-analog-input/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 8 | 0 (0/0) | 7 | 2 (2/0) | 765 | — | — | — |
| `arduino-03-analog-input/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 2 | ERR | — | 2 (1/1) | 451 | — | — | — |
| `arduino-03-analog-input/circuit-flat.atmega168p.json` |  | 0 (0/0) | 2 | ERR | — | 2 (1/1) | 461 | — | — | — |
| `arduino-03-analog-input/circuit-flat.json` |  | 0 (0/0) | 4 | ERR | — | 2 (1/1) | 620 | — | — | — |
| `arduino-03-analog-input/circuit-flat.pico.json` |  | 0 (0/0) | 5 | 2 (2/0) | 11 | 4 (3/1) | 339 | — | — | — |
| `arduino-03-analog-input/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 11 | 1 (1/0) | 21 | 0 (0/0) | 1300 | — | — | — |
| `arduino-03-analog-input/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 8 | 1 (1/0) | 9 | 0 (0/0) | 517 | — | — | — |
| `arduino-03-analog-input/circuit.arduino-mega.json` |  | 0 (0/0) | 8 | 0 (0/0) | 16 | 2 (1/1) | 625 | — | — | — |
| `arduino-03-analog-input/circuit.arduino-nano.json` |  | 0 (0/0) | 13 | ERR | — | 2 (1/1) | 707 | — | — | — |
| `arduino-03-analog-input/circuit.atmega168p.json` |  | 0 (0/0) | 9 | 0 (0/0) | 19 | 2 (1/1) | 512 | — | — | — |
| `arduino-03-analog-input/circuit.attiny85.json` |  | 0 (0/0) | 6 | 0 (0/0) | 15 | 1 (1/0) | 316 | — | — | — |
| `arduino-03-analog-input/circuit.attiny88.json` |  | 0 (0/0) | 4 | 1 (1/0) | 15 | 1 (1/0) | 460 | — | — | — |
| `arduino-03-analog-input/circuit.json` |  | 0 (0/0) | 10 | 0 (0/0) | 7 | 1 (0/1) | 456 | — | — | — |
| `arduino-03-analog-input/circuit.pico.json` |  | 0 (0/0) | 18 | 2 (2/0) | 19 | 4 (3/1) | 434 | — | — | — |
| `arduino-03-analog-input/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 44 | 1 (1/0) | 11 | 0 (0/0) | 346 | — | — | — |
| `arduino-03-analog-input/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 11 | 1 (1/0) | 5 | 0 (0/0) | 457 | — | — | — |
| `arduino-03-analog-input/circuit.stm32f030.json` |  | 0 (0/0) | 4 | 0 (0/0) | 7 | 1 (0/1) | 509 | — | — | — |
| `arduino-03-analog-write-mega/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 6 | 0 (0/0) | 12 | 3 (2/1) | 780 | — | — | — |
| `arduino-03-analog-write-mega/circuit-flat.arduino-uno.json` |  | 0 (0/0) | 6 | 0 (0/0) | 19 | 3 (2/1) | 402 | — | — | — |
| `arduino-03-analog-write-mega/circuit-flat.atmega168p.json` |  | 0 (0/0) | 5 | 0 (0/0) | 17 | 3 (2/1) | 436 | — | — | — |
| `arduino-03-analog-write-mega/circuit-flat.json` |  | 0 (0/0) | 10 | 1 (1/0) | 22 | 4 (3/1) | 764 | — | — | — |
| `arduino-03-analog-write-mega/circuit-flat.pico.json` |  | 0 (0/0) | 5 | 0 (0/0) | 11 | 3 (2/1) | 469 | — | — | — |
| `arduino-03-analog-write-mega/circuit.arduino-nano.json` |  | 0 (0/0) | 7 | 0 (0/0) | 14 | 3 (2/1) | 372 | — | — | — |
| `arduino-03-analog-write-mega/circuit.arduino-uno.json` |  | 0 (0/0) | 4 | 0 (0/0) | 9 | 3 (2/1) | 400 | — | — | — |
| `arduino-03-analog-write-mega/circuit.atmega168p.json` |  | 0 (0/0) | 6 | 0 (0/0) | 20 | 3 (2/1) | 375 | — | — | — |
| `arduino-03-analog-write-mega/circuit.json` |  | 0 (0/0) | 12 | 1 (1/0) | 18 | 4 (3/1) | 387 | — | — | — |
| `arduino-03-analog-write-mega/circuit.pico.json` |  | 0 (0/0) | 11 | 0 (0/0) | 14 | 3 (2/1) | 428 | — | — | — |
| `arduino-03-analog-write-mega/circuit.stm32f030.json` |  | 0 (0/0) | 39 | 0 (0/0) | 9 | 1 (1/0) | 380 | — | — | — |
| `arduino-03-calibration/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 16 | 0 (0/0) | 24 | 2 (2/0) | 413 | — | — | — |
| `arduino-03-calibration/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 5 | ERR | — | 3 (2/1) | 357 | — | — | — |
| `arduino-03-calibration/circuit-flat.atmega168p.json` |  | 0 (0/0) | 6 | ERR | — | 3 (2/1) | 655 | — | — | — |
| `arduino-03-calibration/circuit-flat.json` |  | 0 (0/0) | 11 | ERR | — | 3 (2/1) | 472 | — | — | — |
| `arduino-03-calibration/circuit-flat.pico.json` |  | 0 (0/0) | 15 | ERR | — | 3 (2/1) | 811 | — | — | — |
| `arduino-03-calibration/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 10 | 0 (0/0) | 26 | 0 (0/0) | 461 | — | — | — |
| `arduino-03-calibration/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 23 | 0 (0/0) | 10 | 0 (0/0) | 463 | — | — | — |
| `arduino-03-calibration/circuit.arduino-mega.json` |  | 0 (0/0) | 14 | 0 (0/0) | 10 | 4 (2/2) | 449 | — | — | — |
| `arduino-03-calibration/circuit.arduino-nano.json` |  | 0 (0/0) | 17 | ERR | — | 3 (2/1) | 441 | — | — | — |
| `arduino-03-calibration/circuit.atmega168p.json` |  | 0 (0/0) | 9 | 0 (0/0) | 16 | 4 (2/2) | 410 | — | — | — |
| `arduino-03-calibration/circuit.attiny85.json` |  | 0 (0/0) | 5 | 0 (0/0) | 11 | 4 (3/1) | 349 | — | — | — |
| `arduino-03-calibration/circuit.json` |  | 0 (0/0) | 6 | 0 (0/0) | 9 | 4 (2/2) | 398 | — | — | — |
| `arduino-03-calibration/circuit.pico.json` |  | 0 (0/0) | 19 | ERR | — | 3 (2/1) | 442 | — | — | — |
| `arduino-03-calibration/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 9 | 0 (0/0) | 19 | 0 (0/0) | 390 | — | — | — |
| `arduino-03-calibration/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 29 | 0 (0/0) | 23 | 0 (0/0) | 265 | — | — | — |
| `arduino-03-calibration/circuit.stm32f030.json` |  | 0 (0/0) | 18 | 0 (0/0) | 20 | 3 (2/1) | 411 | — | — | — |
| `arduino-03-fading/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 8 | 0 (0/0) | 15 | 1 (1/0) | 849 | — | — | — |
| `arduino-03-fading/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 4 | 0 (0/0) | 10 | 1 (1/0) | 582 | — | — | — |
| `arduino-03-fading/circuit-flat.atmega168p.json` |  | 0 (0/0) | 8 | 0 (0/0) | 9 | 1 (1/0) | 275 | — | — | — |
| `arduino-03-fading/circuit-flat.attiny85.json` |  | 0 (0/0) | 3 | 0 (0/0) | 8 | 1 (1/0) | 476 | — | — | — |
| `arduino-03-fading/circuit-flat.json` |  | 0 (0/0) | 10 | 0 (0/0) | 7 | 1 (1/0) | 296 | — | — | — |
| `arduino-03-fading/circuit-flat.pico.json` |  | 0 (0/0) | 12 | 0 (0/0) | 13 | 0 (0/0) | 491 | — | — | — |
| `arduino-03-fading/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 3 | 0 (0/0) | 8 | 0 (0/0) | 327 | — | — | — |
| `arduino-03-fading/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 3 | 0 (0/0) | 7 | 0 (0/0) | 393 | — | — | — |
| `arduino-03-fading/circuit.arduino-mega.json` |  | 0 (0/0) | 5 | 0 (0/0) | 6 | 1 (1/0) | 396 | — | — | — |
| `arduino-03-fading/circuit.arduino-nano.json` |  | 0 (0/0) | 8 | 0 (0/0) | 16 | 1 (1/0) | 360 | — | — | — |
| `arduino-03-fading/circuit.atmega168p.json` |  | 0 (0/0) | 5 | 0 (0/0) | 4 | 1 (1/0) | 478 | — | — | — |
| `arduino-03-fading/circuit.attiny85.json` |  | 0 (0/0) | 5 | 0 (0/0) | 6 | 1 (1/0) | 286 | — | — | — |
| `arduino-03-fading/circuit.json` |  | 0 (0/0) | 7 | 0 (0/0) | 7 | 1 (1/0) | 326 | — | — | — |
| `arduino-03-fading/circuit.pico.json` |  | 0 (0/0) | 18 | 0 (0/0) | 13 | 0 (0/0) | 397 | — | — | — |
| `arduino-03-fading/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 12 | 0 (0/0) | 9 | 0 (0/0) | 404 | — | — | — |
| `arduino-03-fading/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 8 | 0 (0/0) | 12 | 0 (0/0) | 960 | — | — | — |
| `arduino-03-fading/circuit.stm32f030.json` |  | 0 (0/0) | 3 | 0 (0/0) | 13 | 1 (1/0) | 366 | — | — | — |
| `arduino-03-smoothing/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 3 | 0 (0/0) | 7 | 1 (1/0) | 309 | — | — | — |
| `arduino-03-smoothing/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 3 | 0 (0/0) | 9 | 0 (0/0) | 347 | — | — | — |
| `arduino-03-smoothing/circuit-flat.atmega168p.json` |  | 0 (0/0) | 4 | 0 (0/0) | 8 | 0 (0/0) | 272 | — | — | — |
| `arduino-03-smoothing/circuit-flat.json` |  | 0 (0/0) | 4 | 0 (0/0) | 9 | 0 (0/0) | 302 | — | — | — |
| `arduino-03-smoothing/circuit-flat.pico.json` |  | 0 (0/0) | 4 | 0 (0/0) | 10 | 0 (0/0) | 276 | — | — | — |
| `arduino-03-smoothing/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 2 | 0 (0/0) | 8 | 0 (0/0) | 345 | — | — | — |
| `arduino-03-smoothing/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 3 | 0 (0/0) | 9 | 0 (0/0) | 263 | — | — | — |
| `arduino-03-smoothing/circuit.arduino-mega.json` |  | 0 (0/0) | 2 | 0 (0/0) | 12 | 0 (0/0) | 349 | — | — | — |
| `arduino-03-smoothing/circuit.arduino-nano.json` |  | 0 (0/0) | 8 | 0 (0/0) | 14 | 0 (0/0) | 324 | — | — | — |
| `arduino-03-smoothing/circuit.atmega168p.json` |  | 0 (0/0) | 8 | 0 (0/0) | 3 | 0 (0/0) | 258 | — | — | — |
| `arduino-03-smoothing/circuit.attiny85.json` |  | 0 (0/0) | 7 | 0 (0/0) | 13 | 0 (0/0) | 251 | — | — | — |
| `arduino-03-smoothing/circuit.attiny88.json` |  | 0 (0/0) | 3 | 0 (0/0) | 13 | 1 (1/0) | 281 | — | — | — |
| `arduino-03-smoothing/circuit.json` |  | 0 (0/0) | 2 | 0 (0/0) | 30 | 0 (0/0) | 383 | — | — | — |
| `arduino-03-smoothing/circuit.pico.json` |  | 0 (0/0) | 8 | 0 (0/0) | 12 | 0 (0/0) | 539 | — | — | — |
| `arduino-03-smoothing/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 6 | 0 (0/0) | 6 | 0 (0/0) | 405 | — | — | — |
| `arduino-03-smoothing/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 15 | 0 (0/0) | 6 | 0 (0/0) | 359 | — | — | — |
| `arduino-03-smoothing/circuit.stm32f030.json` |  | 0 (0/0) | 5 | 0 (0/0) | 13 | 0 (0/0) | 374 | — | — | — |
| `arduino-04-ascii-table/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 6 | 0 (0/0) | 2 | 0 (0/0) | 13 | — | — | — |
| `arduino-04-ascii-table/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 2 | 0 (0/0) | 4 | 0 (0/0) | 13 | — | — | — |
| `arduino-04-ascii-table/circuit-flat.atmega168p.json` |  | 0 (0/0) | 5 | 0 (0/0) | 1 | 0 (0/0) | 8 | — | — | — |
| `arduino-04-ascii-table/circuit-flat.json` |  | 0 (0/0) | 3 | 0 (0/0) | 3 | 0 (0/0) | 8 | — | — | — |
| `arduino-04-ascii-table/circuit-flat.pico.json` |  | 0 (0/0) | 2 | 0 (0/0) | 2 | 0 (0/0) | 273 | — | — | — |
| `arduino-04-ascii-table/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 2 | 0 (0/0) | 4 | 0 (0/0) | 10 | — | — | — |
| `arduino-04-ascii-table/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 1 | 0 (0/0) | 3 | 0 (0/0) | 12 | — | — | — |
| `arduino-04-ascii-table/circuit-flat.stc89c52rc.json` |  | 0 (0/0) | 3 | 0 (0/0) | 8 | 0 (0/0) | 9 | — | — | — |
| `arduino-04-ascii-table/circuit.arduino-mega.json` |  | 0 (0/0) | 5 | 0 (0/0) | 4 | 0 (0/0) | 12 | — | — | — |
| `arduino-04-ascii-table/circuit.arduino-nano.json` |  | 0 (0/0) | 5 | 0 (0/0) | 4 | 0 (0/0) | 17 | — | — | — |
| `arduino-04-ascii-table/circuit.atmega168p.json` |  | 0 (0/0) | 3 | 0 (0/0) | 2 | 0 (0/0) | 8 | — | — | — |
| `arduino-04-ascii-table/circuit.attiny85.json` |  | 0 (0/0) | 4 | 0 (0/0) | 3 | 0 (0/0) | 19 | — | — | — |
| `arduino-04-ascii-table/circuit.attiny88.json` |  | 0 (0/0) | 15 | 0 (0/0) | 2 | 1 (0/1) | 326 | — | — | — |
| `arduino-04-ascii-table/circuit.json` |  | 0 (0/0) | 4 | 0 (0/0) | 1 | 0 (0/0) | 14 | — | — | — |
| `arduino-04-ascii-table/circuit.pico.json` |  | 0 (0/0) | 11 | 0 (0/0) | 5 | 0 (0/0) | 278 | — | — | — |
| `arduino-04-ascii-table/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 9 | 0 (0/0) | 2 | 0 (0/0) | 11 | — | — | — |
| `arduino-04-ascii-table/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 9 | 0 (0/0) | 2 | 0 (0/0) | 22 | — | — | — |
| `arduino-04-ascii-table/circuit.stc89c52rc.json` |  | 0 (0/0) | 7 | 0 (0/0) | 2 | 0 (0/0) | 10 | — | — | — |
| `arduino-04-ascii-table/circuit.stm32f030.json` |  | 0 (0/0) | 10 | 0 (0/0) | 6 | 0 (0/0) | 18 | — | — | — |
| `arduino-04-dimmer/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 10 | 0 (0/0) | 14 | 2 (2/0) | 313 | — | — | — |
| `arduino-04-dimmer/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 9 | ERR | — | 2 (1/1) | 328 | — | — | — |
| `arduino-04-dimmer/circuit-flat.atmega168p.json` |  | 0 (0/0) | 8 | ERR | — | 2 (1/1) | 374 | — | — | — |
| `arduino-04-dimmer/circuit-flat.json` |  | 0 (0/0) | 4 | ERR | — | 2 (1/1) | 369 | — | — | — |
| `arduino-04-dimmer/circuit-flat.pico.json` |  | 0 (0/0) | 6 | 2 (2/0) | 30 | 4 (3/1) | 345 | — | — | — |
| `arduino-04-dimmer/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 4 | 0 (0/0) | 15 | 0 (0/0) | 323 | — | — | — |
| `arduino-04-dimmer/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 4 | 0 (0/0) | 9 | 0 (0/0) | 400 | — | — | — |
| `arduino-04-dimmer/circuit.arduino-mega.json` |  | 0 (0/0) | 9 | 0 (0/0) | 11 | 2 (1/1) | 375 | — | — | — |
| `arduino-04-dimmer/circuit.arduino-nano.json` |  | 0 (0/0) | 40 | ERR | — | 2 (1/1) | 694 | — | — | — |
| `arduino-04-dimmer/circuit.atmega168p.json` |  | 0 (0/0) | 5 | 0 (0/0) | 8 | 2 (1/1) | 364 | — | — | — |
| `arduino-04-dimmer/circuit.attiny85.json` |  | 0 (0/0) | 10 | 0 (0/0) | 14 | 1 (1/0) | 323 | — | — | — |
| `arduino-04-dimmer/circuit.json` |  | 0 (0/0) | 8 | 0 (0/0) | 13 | 1 (0/1) | 288 | — | — | — |
| `arduino-04-dimmer/circuit.pico.json` |  | 0 (0/0) | 11 | 2 (2/0) | 15 | 4 (3/1) | 324 | — | — | — |
| `arduino-04-dimmer/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 10 | 0 (0/0) | 14 | 0 (0/0) | 316 | — | — | — |
| `arduino-04-dimmer/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 17 | 0 (0/0) | 11 | 0 (0/0) | 277 | — | — | — |
| `arduino-04-dimmer/circuit.stm32f030.json` |  | 0 (0/0) | 6 | 0 (0/0) | 16 | 0 (0/0) | 359 | — | — | — |
| `arduino-04-read-ascii-string/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 12 | 10 (9/1) | 35 | 7 (5/2) | 449 | — | — | — |
| `arduino-04-read-ascii-string/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 7 | 9 (9/0) | 16 | 8 (6/2) | 440 | — | — | — |
| `arduino-04-read-ascii-string/circuit-flat.atmega168p.json` |  | 0 (0/0) | 8 | 9 (9/0) | 25 | 8 (6/2) | 462 | — | — | — |
| `arduino-04-read-ascii-string/circuit-flat.json` |  | 0 (0/0) | 9 | 9 (9/0) | 21 | 8 (6/2) | 425 | — | — | — |
| `arduino-04-read-ascii-string/circuit-flat.pico.json` |  | 0 (0/0) | 4 | ERR | — | 6 (5/1) | 612 | — | — | — |
| `arduino-04-read-ascii-string/circuit.arduino-mega.json` |  | 0 (0/0) | 13 | 5 (5/0) | 35 | 10 (7/3) | 512 | — | — | — |
| `arduino-04-read-ascii-string/circuit.arduino-nano.json` |  | 0 (0/0) | 14 | 9 (9/0) | 18 | 8 (6/2) | 683 | — | — | — |
| `arduino-04-read-ascii-string/circuit.atmega168p.json` |  | 0 (0/0) | 8 | 5 (5/0) | 25 | 10 (7/3) | 704 | — | — | — |
| `arduino-04-read-ascii-string/circuit.json` | 2 | 0 (0/0) | 18 | 5 (5/0) | 23 | 14 (10/4) | 513 | — | — | — |
| `arduino-04-read-ascii-string/circuit.pico.json` |  | 0 (0/0) | 17 | ERR | — | 6 (5/1) | 438 | — | — | — |
| `arduino-04-read-ascii-string/circuit.stm32f030.json` |  | 0 (0/0) | 10 | 3 (3/0) | 16 | 11 (6/5) | 376 | — | — | — |
| `arduino-04-serial-call-response/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 12 | 1 (1/0) | 10 | 3 (2/1) | 286 | — | — | — |
| `arduino-04-serial-call-response/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 8 | 1 (1/0) | 15 | 3 (2/1) | 358 | — | — | — |
| `arduino-04-serial-call-response/circuit-flat.atmega168p.json` |  | 0 (0/0) | 9 | 1 (1/0) | 7 | 3 (2/1) | 383 | — | — | — |
| `arduino-04-serial-call-response/circuit-flat.json` |  | 0 (0/0) | 15 | 1 (1/0) | 10 | 3 (2/1) | 399 | — | — | — |
| `arduino-04-serial-call-response/circuit-flat.pico.json` |  | 0 (0/0) | 5 | 1 (1/0) | 23 | 1 (1/0) | 350 | — | — | — |
| `arduino-04-serial-call-response/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 5 | 1 (1/0) | 16 | 0 (0/0) | 355 | — | — | — |
| `arduino-04-serial-call-response/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 9 | 1 (1/0) | 21 | 0 (0/0) | 340 | — | — | — |
| `arduino-04-serial-call-response/circuit.arduino-mega.json` |  | 0 (0/0) | 6 | 1 (1/0) | 9 | 3 (2/1) | 339 | — | — | — |
| `arduino-04-serial-call-response/circuit.arduino-nano.json` |  | 0 (0/0) | 15 | 1 (1/0) | 27 | 3 (2/1) | 404 | — | — | — |
| `arduino-04-serial-call-response/circuit.atmega168p.json` |  | 0 (0/0) | 45 | 1 (1/0) | 7 | 3 (2/1) | 515 | — | — | — |
| `arduino-04-serial-call-response/circuit.attiny85.json` |  | 0 (0/0) | 5 | 1 (1/0) | 9 | 3 (1/2) | 343 | — | — | — |
| `arduino-04-serial-call-response/circuit.attiny88.json` |  | 0 (0/0) | 11 | 0 (0/0) | 18 | 6 (4/2) | 696 | — | — | — |
| `arduino-04-serial-call-response/circuit.json` |  | 0 (0/0) | 4 | 1 (1/0) | 22 | 3 (2/1) | 396 | — | — | — |
| `arduino-04-serial-call-response/circuit.pico.json` |  | 0 (0/0) | 7 | 1 (1/0) | 29 | 1 (1/0) | 409 | — | — | — |
| `arduino-04-serial-call-response/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 16 | 1 (1/0) | 22 | 0 (0/0) | 274 | — | — | — |
| `arduino-04-serial-call-response/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 58 | 1 (1/0) | 9 | 0 (0/0) | 327 | — | — | — |
| `arduino-04-serial-call-response/circuit.stm32f030.json` |  | 0 (0/0) | 9 | 4 (3/1) | 11 | 3 (1/2) | 355 | — | — | — |
| `arduino-04-serial-passthrough/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 6 | 0 (0/0) | 5 | 1 (1/0) | 303 | — | — | — |
| `arduino-04-serial-passthrough/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 19 | 0 (0/0) | 8 | 0 (0/0) | 283 | — | — | — |
| `arduino-04-serial-passthrough/circuit-flat.atmega168p.json` |  | 0 (0/0) | 6 | 0 (0/0) | 8 | 0 (0/0) | 271 | — | — | — |
| `arduino-04-serial-passthrough/circuit-flat.json` |  | 0 (0/0) | 3 | 0 (0/0) | 15 | 0 (0/0) | 271 | — | — | — |
| `arduino-04-serial-passthrough/circuit-flat.pico.json` |  | 0 (0/0) | 4 | 0 (0/0) | 5 | 0 (0/0) | 326 | — | — | — |
| `arduino-04-serial-passthrough/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 19 | 0 (0/0) | 11 | 0 (0/0) | 241 | — | — | — |
| `arduino-04-serial-passthrough/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 3 | 0 (0/0) | 3 | 0 (0/0) | 325 | — | — | — |
| `arduino-04-serial-passthrough/circuit.arduino-mega.json` |  | 0 (0/0) | 4 | 0 (0/0) | 10 | 0 (0/0) | 398 | — | — | — |
| `arduino-04-serial-passthrough/circuit.arduino-nano.json` |  | 0 (0/0) | 8 | 0 (0/0) | 11 | 0 (0/0) | 275 | — | — | — |
| `arduino-04-serial-passthrough/circuit.atmega168p.json` |  | 0 (0/0) | 4 | 0 (0/0) | 4 | 0 (0/0) | 555 | — | — | — |
| `arduino-04-serial-passthrough/circuit.attiny85.json` |  | 0 (0/0) | 4 | 0 (0/0) | 9 | 0 (0/0) | 348 | — | — | — |
| `arduino-04-serial-passthrough/circuit.attiny88.json` |  | 0 (0/0) | 7 | 0 (0/0) | 6 | 1 (1/0) | 340 | — | — | — |
| `arduino-04-serial-passthrough/circuit.json` |  | 0 (0/0) | 6 | 0 (0/0) | 13 | 0 (0/0) | 350 | — | — | — |
| `arduino-04-serial-passthrough/circuit.pico.json` |  | 0 (0/0) | 23 | 0 (0/0) | 3 | 0 (0/0) | 276 | — | — | — |
| `arduino-04-serial-passthrough/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 22 | 0 (0/0) | 42 | 0 (0/0) | 1162 | — | — | — |
| `arduino-04-serial-passthrough/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 10 | 0 (0/0) | 9 | 0 (0/0) | 401 | — | — | — |
| `arduino-04-serial-passthrough/circuit.stm32f030.json` |  | 0 (0/0) | 3 | 0 (0/0) | 9 | 0 (0/0) | 484 | — | — | — |
| `arduino-05-arrays/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 14 | 1 (1/0) | 31 | 7 (6/1) | 942 | — | — | — |
| `arduino-05-arrays/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 26 | 0 (0/0) | 23 | 9 (7/2) | 1009 | — | — | — |
| `arduino-05-arrays/circuit-flat.atmega168p.json` |  | 0 (0/0) | 12 | 0 (0/0) | 32 | 9 (7/2) | 931 | — | — | — |
| `arduino-05-arrays/circuit-flat.attiny88.json` |  | 0 (0/0) | 16 | ERR | — | 7 (6/1) | 690 | — | — | — |
| `arduino-05-arrays/circuit-flat.json` |  | 0 (0/0) | 31 | ERR | — | 8 (6/2) | 732 | — | — | — |
| `arduino-05-arrays/circuit-flat.pico.json` |  | 0 (0/0) | 19 | 0 (0/0) | 22 | 10 (8/2) | 734 | — | — | — |
| `arduino-05-arrays/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 34 | 0 (0/0) | 28 | 0 (0/0) | 684 | — | — | — |
| `arduino-05-arrays/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 57 | 0 (0/0) | 31 | 0 (0/0) | 561 | — | — | — |
| `arduino-05-arrays/circuit-flat.stc89c52rc.json` |  | 0 (0/0) | 21 | 0 (0/0) | 27 | 0 (0/0) | 991 | — | — | — |
| `arduino-05-arrays/circuit.arduino-mega.json` |  | 0 (0/0) | 12 | ERR | — | 7 (6/1) | 934 | — | — | — |
| `arduino-05-arrays/circuit.arduino-nano.json` |  | 0 (0/0) | 18 | 0 (0/0) | 19 | 8 (7/1) | 781 | — | — | — |
| `arduino-05-arrays/circuit.atmega168p.json` |  | 0 (0/0) | 11 | ERR | — | 7 (6/1) | 553 | — | — | — |
| `arduino-05-arrays/circuit.attiny88.json` |  | 0 (0/0) | 10 | ERR | — | 7 (6/1) | 561 | — | — | — |
| `arduino-05-arrays/circuit.json` | 3 | 0 (0/0) | 14 | ERR | — | 7 (6/1) | 443 | — | — | — |
| `arduino-05-arrays/circuit.pico.json` |  | 0 (0/0) | 21 | 0 (0/0) | 30 | 10 (8/2) | 594 | — | — | — |
| `arduino-05-arrays/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 18 | 0 (0/0) | 34 | 0 (0/0) | 468 | — | — | — |
| `arduino-05-arrays/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 17 | 0 (0/0) | 13 | 0 (0/0) | 414 | — | — | — |
| `arduino-05-arrays/circuit.stc89c52rc.json` |  | 0 (0/0) | 33 | 0 (0/0) | 32 | 0 (0/0) | 421 | — | — | — |
| `arduino-05-arrays/circuit.stm32f030.json` |  | 0 (0/0) | 10 | ERR | — | 4 (3/1) | 521 | — | — | — |
| `arduino-05-for-loop/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 19 | 1 (1/0) | 21 | 7 (6/1) | 737 | — | — | — |
| `arduino-05-for-loop/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 16 | 0 (0/0) | 24 | 9 (7/2) | 651 | — | — | — |
| `arduino-05-for-loop/circuit-flat.atmega168p.json` |  | 0 (0/0) | 23 | 0 (0/0) | 24 | 9 (7/2) | 707 | — | — | — |
| `arduino-05-for-loop/circuit-flat.attiny88.json` |  | 0 (0/0) | 11 | ERR | — | 7 (6/1) | 562 | — | — | — |
| `arduino-05-for-loop/circuit-flat.json` |  | 0 (0/0) | 9 | ERR | — | 8 (6/2) | 765 | — | — | — |
| `arduino-05-for-loop/circuit-flat.pico.json` |  | 0 (0/0) | 30 | 0 (0/0) | 20 | 10 (8/2) | 1482 | — | — | — |
| `arduino-05-for-loop/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 14 | 0 (0/0) | 23 | 0 (0/0) | 918 | — | — | — |
| `arduino-05-for-loop/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 15 | 0 (0/0) | 18 | 0 (0/0) | 671 | — | — | — |
| `arduino-05-for-loop/circuit-flat.stc89c52rc.json` |  | 0 (0/0) | 30 | 0 (0/0) | 16 | 0 (0/0) | 610 | — | — | — |
| `arduino-05-for-loop/circuit.arduino-mega.json` |  | 0 (0/0) | 13 | ERR | — | 7 (6/1) | 494 | — | — | — |
| `arduino-05-for-loop/circuit.arduino-nano.json` |  | 0 (0/0) | 10 | 0 (0/0) | 29 | 8 (7/1) | 418 | — | — | — |
| `arduino-05-for-loop/circuit.atmega168p.json` |  | 0 (0/0) | 36 | ERR | — | 7 (6/1) | 495 | — | — | — |
| `arduino-05-for-loop/circuit.attiny88.json` |  | 0 (0/0) | 19 | ERR | — | 7 (6/1) | 448 | — | — | — |
| `arduino-05-for-loop/circuit.json` |  | 0 (0/0) | 7 | ERR | — | 7 (6/1) | 550 | — | — | — |
| `arduino-05-for-loop/circuit.pico.json` |  | 0 (0/0) | 17 | 0 (0/0) | 28 | 10 (8/2) | 588 | — | — | — |
| `arduino-05-for-loop/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 50 | 0 (0/0) | 16 | 0 (0/0) | 402 | — | — | — |
| `arduino-05-for-loop/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 29 | 0 (0/0) | 16 | 0 (0/0) | 414 | — | — | — |
| `arduino-05-for-loop/circuit.stc89c52rc.json` |  | 0 (0/0) | 27 | 0 (0/0) | 25 | 0 (0/0) | 400 | — | — | — |
| `arduino-05-for-loop/circuit.stm32f030.json` |  | 0 (0/0) | 20 | ERR | — | 4 (3/1) | 520 | — | — | — |
| `arduino-05-if-statement/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 6 | 0 (0/0) | 19 | 2 (2/0) | 374 | — | — | — |
| `arduino-05-if-statement/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 8 | ERR | — | 2 (1/1) | 547 | — | — | — |
| `arduino-05-if-statement/circuit-flat.atmega168p.json` |  | 0 (0/0) | 2 | ERR | — | 2 (1/1) | 420 | — | — | — |
| `arduino-05-if-statement/circuit-flat.json` |  | 0 (0/0) | 13 | ERR | — | 2 (1/1) | 321 | — | — | — |
| `arduino-05-if-statement/circuit-flat.pico.json` |  | 0 (0/0) | 5 | 2 (2/0) | 12 | 4 (3/1) | 282 | — | — | — |
| `arduino-05-if-statement/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 8 | 1 (1/0) | 17 | 0 (0/0) | 309 | — | — | — |
| `arduino-05-if-statement/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 5 | 1 (1/0) | 6 | 0 (0/0) | 294 | — | — | — |
| `arduino-05-if-statement/circuit.arduino-mega.json` |  | 0 (0/0) | 5 | 0 (0/0) | 15 | 2 (1/1) | 362 | — | — | — |
| `arduino-05-if-statement/circuit.arduino-nano.json` |  | 0 (0/0) | 6 | ERR | — | 2 (1/1) | 371 | — | — | — |
| `arduino-05-if-statement/circuit.atmega168p.json` |  | 0 (0/0) | 4 | 0 (0/0) | 16 | 2 (1/1) | 372 | — | — | — |
| `arduino-05-if-statement/circuit.attiny85.json` |  | 0 (0/0) | 9 | 0 (0/0) | 15 | 1 (1/0) | 424 | — | — | — |
| `arduino-05-if-statement/circuit.attiny88.json` |  | 0 (0/0) | 24 | 1 (1/0) | 13 | 1 (1/0) | 373 | — | — | — |
| `arduino-05-if-statement/circuit.json` |  | 0 (0/0) | 3 | 0 (0/0) | 22 | 1 (0/1) | 399 | — | — | — |
| `arduino-05-if-statement/circuit.pico.json` |  | 0 (0/0) | 9 | 2 (2/0) | 12 | 4 (3/1) | 309 | — | — | — |
| `arduino-05-if-statement/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 19 | 1 (1/0) | 15 | 0 (0/0) | 412 | — | — | — |
| `arduino-05-if-statement/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 14 | 1 (1/0) | 6 | 0 (0/0) | 343 | — | — | — |
| `arduino-05-if-statement/circuit.stm32f030.json` |  | 0 (0/0) | 5 | 0 (0/0) | 13 | 1 (0/1) | 321 | — | — | — |
| `arduino-05-switch-case-2/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 10 | 1 (1/0) | 24 | 10 (8/2) | 647 | — | — | — |
| `arduino-05-switch-case-2/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 8 | 0 (0/0) | 17 | 9 (7/2) | 479 | — | — | — |
| `arduino-05-switch-case-2/circuit-flat.atmega168p.json` |  | 0 (0/0) | 10 | 0 (0/0) | 20 | 9 (7/2) | 574 | — | — | — |
| `arduino-05-switch-case-2/circuit-flat.attiny88.json` |  | 0 (0/0) | 19 | ERR | — | 7 (6/1) | 628 | — | — | — |
| `arduino-05-switch-case-2/circuit-flat.json` |  | 0 (0/0) | 13 | ERR | — | 8 (6/2) | 671 | — | — | — |
| `arduino-05-switch-case-2/circuit-flat.pico.json` |  | 0 (0/0) | 15 | 0 (0/0) | 11 | 11 (9/2) | 611 | — | — | — |
| `arduino-05-switch-case-2/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 35 | 0 (0/0) | 23 | 0 (0/0) | 462 | — | — | — |
| `arduino-05-switch-case-2/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 18 | 0 (0/0) | 28 | 0 (0/0) | 570 | — | — | — |
| `arduino-05-switch-case-2/circuit-flat.stc89c52rc.json` |  | 0 (0/0) | 12 | 0 (0/0) | 23 | 0 (0/0) | 684 | — | — | — |
| `arduino-05-switch-case-2/circuit.arduino-mega.json` |  | 0 (0/0) | 21 | ERR | — | 7 (6/1) | 612 | — | — | — |
| `arduino-05-switch-case-2/circuit.arduino-nano.json` |  | 0 (0/0) | 36 | 0 (0/0) | 35 | 8 (7/1) | 420 | — | — | — |
| `arduino-05-switch-case-2/circuit.atmega168p.json` |  | 0 (0/0) | 17 | ERR | — | 7 (6/1) | 678 | — | — | — |
| `arduino-05-switch-case-2/circuit.attiny88.json` |  | 0 (0/0) | 24 | ERR | — | 7 (6/1) | 918 | — | — | — |
| `arduino-05-switch-case-2/circuit.json` |  | 0 (0/0) | 11 | ERR | — | 7 (6/1) | 1623 | — | — | — |
| `arduino-05-switch-case-2/circuit.pico.json` |  | 0 (0/0) | 15 | 0 (0/0) | 25 | 11 (9/2) | 1396 | — | — | — |
| `arduino-05-switch-case-2/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 18 | 0 (0/0) | 15 | 0 (0/0) | 800 | — | — | — |
| `arduino-05-switch-case-2/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 213 | 0 (0/0) | 120 | 0 (0/0) | 2346 | — | — | — |
| `arduino-05-switch-case-2/circuit.stc89c52rc.json` |  | 0 (0/0) | 67 | 0 (0/0) | 34 | 0 (0/0) | 1231 | — | — | — |
| `arduino-05-switch-case-2/circuit.stm32f030.json` |  | 0 (0/0) | 62 | ERR | — | 4 (3/1) | 1234 | — | — | — |
| `arduino-05-switch-case/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 19 | 0 (0/0) | 8 | 0 (0/0) | 851 | — | — | — |
| `arduino-05-switch-case/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 13 | 0 (0/0) | 8 | 0 (0/0) | 689 | — | — | — |
| `arduino-05-switch-case/circuit-flat.atmega168p.json` |  | 0 (0/0) | 18 | 0 (0/0) | 8 | 0 (0/0) | 825 | — | — | — |
| `arduino-05-switch-case/circuit-flat.json` |  | 0 (0/0) | 19 | 0 (0/0) | 9 | 0 (0/0) | 384 | — | — | — |
| `arduino-05-switch-case/circuit-flat.pico.json` |  | 0 (0/0) | 39 | 0 (0/0) | 14 | 0 (0/0) | 506 | — | — | — |
| `arduino-05-switch-case/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 19 | 0 (0/0) | 11 | 0 (0/0) | 709 | — | — | — |
| `arduino-05-switch-case/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 8 | 0 (0/0) | 18 | 0 (0/0) | 729 | — | — | — |
| `arduino-05-switch-case/circuit.arduino-mega.json` |  | 0 (0/0) | 7 | 0 (0/0) | 7 | 1 (1/0) | 800 | — | — | — |
| `arduino-05-switch-case/circuit.arduino-nano.json` |  | 0 (0/0) | 9 | 0 (0/0) | 7 | 0 (0/0) | 1988 | — | — | — |
| `arduino-05-switch-case/circuit.atmega168p.json` |  | 0 (0/0) | 8 | 0 (0/0) | 8 | 1 (1/0) | 562 | — | — | — |
| `arduino-05-switch-case/circuit.attiny85.json` |  | 0 (0/0) | 13 | 0 (0/0) | 13 | 1 (1/0) | 387 | — | — | — |
| `arduino-05-switch-case/circuit.attiny88.json` |  | 0 (0/0) | 10 | 0 (0/0) | 10 | 0 (0/0) | 340 | — | — | — |
| `arduino-05-switch-case/circuit.json` |  | 0 (0/0) | 8 | 0 (0/0) | 14 | 0 (0/0) | 369 | — | — | — |
| `arduino-05-switch-case/circuit.pico.json` |  | 0 (0/0) | 26 | 0 (0/0) | 17 | 0 (0/0) | 423 | — | — | — |
| `arduino-05-switch-case/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 27 | 0 (0/0) | 11 | 0 (0/0) | 306 | — | — | — |
| `arduino-05-switch-case/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 30 | 0 (0/0) | 8 | 0 (0/0) | 308 | — | — | — |
| `arduino-05-switch-case/circuit.stm32f030.json` |  | 0 (0/0) | 13 | 0 (0/0) | 8 | 0 (0/0) | 342 | — | — | — |
| `arduino-05-while-statement/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 18 | 1 (0/1) | 18 | 4 (4/0) | 597 | — | — | — |
| `arduino-05-while-statement/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 26 | 0 (0/0) | 21 | 3 (2/1) | 420 | — | — | — |
| `arduino-05-while-statement/circuit-flat.atmega168p.json` |  | 0 (0/0) | 16 | 0 (0/0) | 13 | 3 (2/1) | 576 | — | — | — |
| `arduino-05-while-statement/circuit-flat.json` |  | 0 (0/0) | 15 | 0 (0/0) | 30 | 3 (2/1) | 503 | — | — | — |
| `arduino-05-while-statement/circuit-flat.pico.json` |  | 0 (0/0) | 27 | 2 (2/0) | 25 | 4 (2/2) | 705 | — | — | — |
| `arduino-05-while-statement/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 26 | 0 (0/0) | 23 | 0 (0/0) | 619 | — | — | — |
| `arduino-05-while-statement/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 13 | 0 (0/0) | 12 | 0 (0/0) | 1732 | — | — | — |
| `arduino-05-while-statement/circuit.arduino-mega.json` |  | 0 (0/0) | 23 | 0 (0/0) | 29 | 5 (3/2) | 1041 | — | — | — |
| `arduino-05-while-statement/circuit.arduino-nano.json` |  | 0 (0/0) | 16 | 0 (0/0) | 21 | 3 (2/1) | 657 | — | — | — |
| `arduino-05-while-statement/circuit.atmega168p.json` |  | 0 (0/0) | 9 | 0 (0/0) | 21 | 5 (3/2) | 560 | — | — | — |
| `arduino-05-while-statement/circuit.attiny85.json` |  | 0 (0/0) | 19 | ERR | — | 4 (3/1) | 490 | — | — | — |
| `arduino-05-while-statement/circuit.json` |  | 0 (0/0) | 10 | 0 (0/0) | 15 | 7 (4/3) | 613 | — | — | — |
| `arduino-05-while-statement/circuit.pico.json` |  | 0 (0/0) | 54 | 2 (2/0) | 22 | 4 (2/2) | 446 | — | — | — |
| `arduino-05-while-statement/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 38 | 0 (0/0) | 20 | 0 (0/0) | 340 | — | — | — |
| `arduino-05-while-statement/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 33 | 0 (0/0) | 16 | 0 (0/0) | 415 | — | — | — |
| `arduino-05-while-statement/circuit.stm32f030.json` |  | 0 (0/0) | 15 | 1 (0/1) | 16 | 8 (5/3) | 541 | — | — | — |
| `arduino-06-knock/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 23 | 0 (0/0) | 10 | 1 (1/0) | 342 | — | — | — |
| `arduino-06-knock/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 11 | 0 (0/0) | 15 | 2 (1/1) | 487 | — | — | — |
| `arduino-06-knock/circuit-flat.atmega168p.json` |  | 0 (0/0) | 9 | 0 (0/0) | 11 | 2 (1/1) | 377 | — | — | — |
| `arduino-06-knock/circuit-flat.json` |  | 0 (0/0) | 10 | 0 (0/0) | 21 | 2 (1/1) | 371 | — | — | — |
| `arduino-06-knock/circuit-flat.pico.json` |  | 0 (0/0) | 11 | 0 (0/0) | 16 | 0 (0/0) | 408 | — | — | — |
| `arduino-06-knock/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 21 | 0 (0/0) | 13 | 0 (0/0) | 689 | — | — | — |
| `arduino-06-knock/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 18 | 0 (0/0) | 11 | 0 (0/0) | 437 | — | — | — |
| `arduino-06-knock/circuit.arduino-mega.json` |  | 0 (0/0) | 10 | 0 (0/0) | 14 | 1 (1/0) | 350 | — | — | — |
| `arduino-06-knock/circuit.arduino-nano.json` |  | 0 (0/0) | 22 | 0 (0/0) | 12 | 2 (1/1) | 385 | — | — | — |
| `arduino-06-knock/circuit.atmega168p.json` |  | 0 (0/0) | 48 | 0 (0/0) | 10 | 1 (1/0) | 300 | — | — | — |
| `arduino-06-knock/circuit.attiny85.json` |  | 0 (0/0) | 14 | 1 (0/1) | 10 | 1 (1/0) | 313 | — | — | — |
| `arduino-06-knock/circuit.attiny88.json` |  | 0 (0/0) | 10 | 0 (0/0) | 16 | 2 (1/1) | 325 | — | — | — |
| `arduino-06-knock/circuit.json` |  | 0 (0/0) | 28 | 0 (0/0) | 19 | 1 (1/0) | 361 | — | — | — |
| `arduino-06-knock/circuit.pico.json` |  | 0 (0/0) | 43 | 0 (0/0) | 16 | 0 (0/0) | 354 | — | — | — |
| `arduino-06-knock/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 25 | 0 (0/0) | 11 | 0 (0/0) | 372 | — | — | — |
| `arduino-06-knock/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 24 | 0 (0/0) | 16 | 0 (0/0) | 289 | — | — | — |
| `arduino-06-knock/circuit.stm32f030.json` |  | 0 (0/0) | 6 | 0 (0/0) | 23 | 1 (1/0) | 283 | — | — | — |
| `arduino-06-ping/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 25 | 1 (0/1) | 15 | 1 (1/0) | 286 | — | — | — |
| `arduino-06-ping/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 4 | 1 (0/1) | 7 | 0 (0/0) | 342 | — | — | — |
| `arduino-06-ping/circuit-flat.atmega168p.json` |  | 0 (0/0) | 3 | 0 (0/0) | 7 | 0 (0/0) | 345 | — | — | — |
| `arduino-06-ping/circuit-flat.json` |  | 0 (0/0) | 5 | 0 (0/0) | 5 | 2 (2/0) | 594 | — | — | — |
| `arduino-06-ping/circuit-flat.pico.json` | 2 | 0 (0/0) | 10 | 2 (2/0) | 6 | 2 (2/0) | 396 | — | — | — |
| `arduino-06-ping/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 30 | 1 (1/0) | 5 | 0 (0/0) | 362 | — | — | — |
| `arduino-06-ping/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 21 | 1 (1/0) | 4 | 0 (0/0) | 364 | — | — | — |
| `arduino-06-ping/circuit-flat.stc89c52rc.json` |  | 0 (0/0) | 4 | 1 (1/0) | 9 | 0 (0/0) | 340 | — | — | — |
| `arduino-06-ping/circuit.arduino-mega.json` |  | 0 (0/0) | 14 | 0 (0/0) | 9 | 1 (1/0) | 285 | — | — | — |
| `arduino-06-ping/circuit.arduino-nano.json` |  | 0 (0/0) | 14 | 1 (0/1) | 33 | 0 (0/0) | 308 | — | — | — |
| `arduino-06-ping/circuit.atmega168p.json` |  | 0 (0/0) | 5 | 0 (0/0) | 7 | 1 (1/0) | 318 | — | — | — |
| `arduino-06-ping/circuit.attiny85.json` |  | 0 (0/0) | 5 | 0 (0/0) | 11 | 0 (0/0) | 287 | — | — | — |
| `arduino-06-ping/circuit.attiny88.json` |  | 0 (0/0) | 30 | ERR | — | 2 (2/0) | 261 | — | — | — |
| `arduino-06-ping/circuit.json` |  | 0 (0/0) | 7 | 0 (0/0) | 5 | 2 (2/0) | 352 | — | — | — |
| `arduino-06-ping/circuit.pico.json` |  | 0 (0/0) | 9 | 2 (2/0) | 10 | 2 (2/0) | 285 | — | — | — |
| `arduino-06-ping/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 18 | 1 (1/0) | 4 | 0 (0/0) | 273 | — | — | — |
| `arduino-06-ping/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 28 | 1 (1/0) | 13 | 0 (0/0) | 345 | — | — | — |
| `arduino-06-ping/circuit.stc89c52rc.json` |  | 0 (0/0) | 32 | 1 (1/0) | 7 | 0 (0/0) | 251 | — | — | — |
| `arduino-06-ping/circuit.stm32f030.json` |  | 0 (0/0) | 8 | 0 (0/0) | 15 | 1 (1/0) | 480 | — | — | — |
| `arduino-07-bar-graph/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 51 | ERR | — | 16 (14/2) | 910 | — | — | — |
| `arduino-07-bar-graph/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 48 | 4 (3/1) | 39 | 30 (27/3) | 1342 | — | — | — |
| `arduino-07-bar-graph/circuit-flat.atmega168p.json` |  | 0 (0/0) | 43 | 4 (3/1) | 25 | 30 (27/3) | 747 | — | — | — |
| `arduino-07-bar-graph/circuit-flat.json` |  | 0 (0/0) | 21 | ERR | — | 29 (26/3) | 748 | — | — | — |
| `arduino-07-bar-graph/circuit-flat.pico.json` |  | 0 (0/0) | 35 | ERR | — | 32 (25/7) | 1017 | — | — | — |
| `arduino-07-bar-graph/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 38 | ERR | — | 9 (6/3) | 575 | — | — | — |
| `arduino-07-bar-graph/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 35 | ERR | — | 9 (6/3) | 717 | — | — | — |
| `arduino-07-bar-graph/circuit.arduino-mega.json` |  | 0 (0/0) | 39 | ERR | — | 18 (16/2) | 721 | — | — | — |
| `arduino-07-bar-graph/circuit.arduino-nano.json` |  | 0 (0/0) | 33 | 4 (3/1) | 24 | 30 (27/3) | 872 | — | — | — |
| `arduino-07-bar-graph/circuit.atmega168p.json` |  | 0 (0/0) | 38 | ERR | — | 18 (16/2) | 726 | — | — | — |
| `arduino-07-bar-graph/circuit.attiny88.json` |  | 0 (0/0) | 28 | ERR | — | 22 (19/3) | 1047 | — | — | — |
| `arduino-07-bar-graph/circuit.json` |  | 0 (0/0) | 32 | ERR | — | 26 (24/2) | 958 | — | — | — |
| `arduino-07-bar-graph/circuit.pico.json` |  | 0 (0/0) | 54 | ERR | — | 32 (25/7) | 701 | — | — | — |
| `arduino-07-bar-graph/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 60 | ERR | — | 9 (6/3) | 1045 | — | — | — |
| `arduino-07-bar-graph/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 69 | ERR | — | 9 (6/3) | 1036 | — | — | — |
| `arduino-07-row-column-scanning/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 11 | 0 (0/0) | 13 | 2 (2/0) | 392 | — | — | — |
| `arduino-07-row-column-scanning/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 5 | 0 (0/0) | 20 | 0 (0/0) | 358 | — | — | — |
| `arduino-07-row-column-scanning/circuit-flat.atmega168p.json` |  | 0 (0/0) | 8 | 0 (0/0) | 20 | 0 (0/0) | 318 | — | — | — |
| `arduino-07-row-column-scanning/circuit-flat.json` |  | 0 (0/0) | 6 | 0 (0/0) | 3 | 0 (0/0) | 314 | — | — | — |
| `arduino-07-row-column-scanning/circuit-flat.pico.json` |  | 0 (0/0) | 6 | 0 (0/0) | 15 | 2 (2/0) | 430 | — | — | — |
| `arduino-07-row-column-scanning/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 9 | 0 (0/0) | 5 | 0 (0/0) | 512 | — | — | — |
| `arduino-07-row-column-scanning/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 15 | 0 (0/0) | 11 | 0 (0/0) | 242 | — | — | — |
| `arduino-07-row-column-scanning/circuit.arduino-mega.json` |  | 0 (0/0) | 11 | 0 (0/0) | 15 | 1 (1/0) | 262 | — | — | — |
| `arduino-07-row-column-scanning/circuit.arduino-nano.json` |  | 0 (0/0) | 6 | 0 (0/0) | 9 | 0 (0/0) | 330 | — | — | — |
| `arduino-07-row-column-scanning/circuit.atmega168p.json` |  | 0 (0/0) | 13 | 0 (0/0) | 12 | 1 (1/0) | 316 | — | — | — |
| `arduino-07-row-column-scanning/circuit.attiny85.json` |  | 0 (0/0) | 8 | 0 (0/0) | 11 | 1 (1/0) | 300 | — | — | — |
| `arduino-07-row-column-scanning/circuit.attiny88.json` |  | 0 (0/0) | 9 | 0 (0/0) | 17 | 1 (0/1) | 250 | — | — | — |
| `arduino-07-row-column-scanning/circuit.json` |  | 0 (0/0) | 11 | 0 (0/0) | 19 | 0 (0/0) | 250 | — | — | — |
| `arduino-07-row-column-scanning/circuit.pico.json` |  | 0 (0/0) | 22 | 0 (0/0) | 7 | 2 (2/0) | 566 | — | — | — |
| `arduino-07-row-column-scanning/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 11 | 0 (0/0) | 7 | 0 (0/0) | 412 | — | — | — |
| `arduino-07-row-column-scanning/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 19 | 0 (0/0) | 5 | 0 (0/0) | 336 | — | — | — |
| `arduino-07-row-column-scanning/circuit.stm32f030.json` |  | 0 (0/0) | 16 | 0 (0/0) | 4 | 0 (0/0) | 377 | — | — | — |
| `arduino-08-char-analysis/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 5 | 0 (0/0) | 3 | 0 (0/0) | 19 | — | — | — |
| `arduino-08-char-analysis/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 5 | 0 (0/0) | 4 | 0 (0/0) | 8 | — | — | — |
| `arduino-08-char-analysis/circuit-flat.atmega168p.json` |  | 0 (0/0) | 13 | 0 (0/0) | 8 | 0 (0/0) | 10 | — | — | — |
| `arduino-08-char-analysis/circuit-flat.json` |  | 0 (0/0) | 1 | 0 (0/0) | 8 | 0 (0/0) | 9 | — | — | — |
| `arduino-08-char-analysis/circuit-flat.pico.json` |  | 0 (0/0) | 23 | 0 (0/0) | 3 | 0 (0/0) | 286 | — | — | — |
| `arduino-08-char-analysis/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 13 | 0 (0/0) | 4 | 0 (0/0) | 17 | — | — | — |
| `arduino-08-char-analysis/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 4 | 0 (0/0) | 7 | 0 (0/0) | 35 | — | — | — |
| `arduino-08-char-analysis/circuit-flat.stc89c52rc.json` |  | 0 (0/0) | 21 | 0 (0/0) | 5 | 0 (0/0) | 9 | — | — | — |
| `arduino-08-char-analysis/circuit.arduino-mega.json` |  | 0 (0/0) | 3 | 0 (0/0) | 9 | 0 (0/0) | 18 | — | — | — |
| `arduino-08-char-analysis/circuit.arduino-nano.json` |  | 0 (0/0) | 11 | 0 (0/0) | 5 | 0 (0/0) | 14 | — | — | — |
| `arduino-08-char-analysis/circuit.atmega168p.json` |  | 0 (0/0) | 12 | 0 (0/0) | 6 | 0 (0/0) | 7 | — | — | — |
| `arduino-08-char-analysis/circuit.attiny85.json` |  | 0 (0/0) | 3 | 0 (0/0) | 3 | 0 (0/0) | 7 | — | — | — |
| `arduino-08-char-analysis/circuit.attiny88.json` |  | 0 (0/0) | 4 | 0 (0/0) | 3 | 1 (0/1) | 364 | — | — | — |
| `arduino-08-char-analysis/circuit.json` |  | 0 (0/0) | 2 | 0 (0/0) | 4 | 0 (0/0) | 21 | — | — | — |
| `arduino-08-char-analysis/circuit.pico.json` |  | 0 (0/0) | 7 | 0 (0/0) | 4 | 0 (0/0) | 364 | — | — | — |
| `arduino-08-char-analysis/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 20 | 0 (0/0) | 1 | 0 (0/0) | 19 | — | — | — |
| `arduino-08-char-analysis/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 4 | 0 (0/0) | 2 | 0 (0/0) | 19 | — | — | — |
| `arduino-08-char-analysis/circuit.stc89c52rc.json` |  | 0 (0/0) | 19 | 0 (0/0) | 4 | 0 (0/0) | 16 | — | — | — |
| `arduino-08-char-analysis/circuit.stm32f030.json` |  | 0 (0/0) | 5 | 0 (0/0) | 4 | 0 (0/0) | 12 | — | — | — |
| `arduino-08-string-addition/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 6 | 0 (0/0) | 7 | 1 (1/0) | 393 | — | — | — |
| `arduino-08-string-addition/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 12 | 0 (0/0) | 9 | 0 (0/0) | 294 | — | — | — |
| `arduino-08-string-addition/circuit-flat.atmega168p.json` |  | 0 (0/0) | 6 | 0 (0/0) | 2 | 0 (0/0) | 288 | — | — | — |
| `arduino-08-string-addition/circuit-flat.json` |  | 0 (0/0) | 9 | 0 (0/0) | 2 | 0 (0/0) | 288 | — | — | — |
| `arduino-08-string-addition/circuit-flat.pico.json` |  | 0 (0/0) | 8 | 0 (0/0) | 8 | 0 (0/0) | 254 | — | — | — |
| `arduino-08-string-addition/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 13 | 0 (0/0) | 5 | 0 (0/0) | 280 | — | — | — |
| `arduino-08-string-addition/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 7 | 0 (0/0) | 6 | 0 (0/0) | 217 | — | — | — |
| `arduino-08-string-addition/circuit.arduino-mega.json` |  | 0 (0/0) | 9 | 0 (0/0) | 16 | 0 (0/0) | 288 | — | — | — |
| `arduino-08-string-addition/circuit.arduino-nano.json` |  | 0 (0/0) | 6 | 0 (0/0) | 5 | 0 (0/0) | 320 | — | — | — |
| `arduino-08-string-addition/circuit.atmega168p.json` |  | 0 (0/0) | 5 | 0 (0/0) | 4 | 0 (0/0) | 511 | — | — | — |
| `arduino-08-string-addition/circuit.attiny85.json` |  | 0 (0/0) | 18 | 0 (0/0) | 5 | 0 (0/0) | 311 | — | — | — |
| `arduino-08-string-addition/circuit.attiny88.json` |  | 0 (0/0) | 4 | 0 (0/0) | 7 | 1 (1/0) | 363 | — | — | — |
| `arduino-08-string-addition/circuit.json` |  | 0 (0/0) | 12 | 0 (0/0) | 8 | 0 (0/0) | 233 | — | — | — |
| `arduino-08-string-addition/circuit.pico.json` |  | 0 (0/0) | 11 | 0 (0/0) | 9 | 0 (0/0) | 419 | — | — | — |
| `arduino-08-string-addition/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 19 | 0 (0/0) | 3 | 0 (0/0) | 237 | — | — | — |
| `arduino-08-string-addition/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 21 | 0 (0/0) | 13 | 0 (0/0) | 375 | — | — | — |
| `arduino-08-string-addition/circuit.stm32f030.json` |  | 0 (0/0) | 6 | 0 (0/0) | 7 | 0 (0/0) | 264 | — | — | — |
| `arduino-08-string-append/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 2 | 0 (0/0) | 2 | 0 (0/0) | 15 | — | — | — |
| `arduino-08-string-append/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 2 | 0 (0/0) | 4 | 0 (0/0) | 10 | — | — | — |
| `arduino-08-string-append/circuit-flat.atmega168p.json` |  | 0 (0/0) | 8 | 0 (0/0) | 4 | 0 (0/0) | 17 | — | — | — |
| `arduino-08-string-append/circuit-flat.json` |  | 0 (0/0) | 6 | 0 (0/0) | 3 | 0 (0/0) | 14 | — | — | — |
| `arduino-08-string-append/circuit-flat.pico.json` |  | 0 (0/0) | 12 | 0 (0/0) | 9 | 0 (0/0) | 243 | — | — | — |
| `arduino-08-string-append/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 1 | 0 (0/0) | 5 | 0 (0/0) | 15 | — | — | — |
| `arduino-08-string-append/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 2 | 0 (0/0) | 3 | 0 (0/0) | 8 | — | — | — |
| `arduino-08-string-append/circuit-flat.stc89c52rc.json` |  | 0 (0/0) | 3 | 0 (0/0) | 6 | 0 (0/0) | 12 | — | — | — |
| `arduino-08-string-append/circuit.arduino-mega.json` |  | 0 (0/0) | 2 | 0 (0/0) | 2 | 0 (0/0) | 11 | — | — | — |
| `arduino-08-string-append/circuit.arduino-nano.json` |  | 0 (0/0) | 8 | 0 (0/0) | 3 | 0 (0/0) | 17 | — | — | — |
| `arduino-08-string-append/circuit.atmega168p.json` |  | 0 (0/0) | 4 | 0 (0/0) | 23 | 0 (0/0) | 418 | — | — | — |
| `arduino-08-string-append/circuit.attiny85.json` |  | 0 (0/0) | 3 | 0 (0/0) | 2 | 0 (0/0) | 55 | — | — | — |
| `arduino-08-string-append/circuit.attiny88.json` |  | 0 (0/0) | 11 | 0 (0/0) | 5 | 1 (0/1) | 894 | — | — | — |
| `arduino-08-string-append/circuit.json` |  | 0 (0/0) | 2 | 0 (0/0) | 3 | 0 (0/0) | 33 | — | — | — |
| `arduino-08-string-append/circuit.pico.json` |  | 0 (0/0) | 11 | 0 (0/0) | 8 | 0 (0/0) | 374 | — | — | — |
| `arduino-08-string-append/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 14 | 0 (0/0) | 2 | 0 (0/0) | 36 | — | — | — |
| `arduino-08-string-append/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 20 | 0 (0/0) | 6 | 0 (0/0) | 34 | — | — | — |
| `arduino-08-string-append/circuit.stc89c52rc.json` |  | 0 (0/0) | 10 | 0 (0/0) | 5 | 0 (0/0) | 19 | — | — | — |
| `arduino-08-string-append/circuit.stm32f030.json` |  | 0 (0/0) | 6 | 0 (0/0) | 6 | 0 (0/0) | 12 | — | — | — |
| `arduino-08-string-case/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 3 | 0 (0/0) | 9 | 0 (0/0) | 24 | — | — | — |
| `arduino-08-string-case/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 10 | 0 (0/0) | 6 | 0 (0/0) | 14 | — | — | — |
| `arduino-08-string-case/circuit-flat.atmega168p.json` |  | 0 (0/0) | 2 | 0 (0/0) | 2 | 0 (0/0) | 20 | — | — | — |
| `arduino-08-string-case/circuit-flat.json` |  | 0 (0/0) | 2 | 0 (0/0) | 4 | 0 (0/0) | 14 | — | — | — |
| `arduino-08-string-case/circuit-flat.pico.json` |  | 0 (0/0) | 2 | 0 (0/0) | 9 | 0 (0/0) | 412 | — | — | — |
| `arduino-08-string-case/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 2 | 0 (0/0) | 10 | 0 (0/0) | 35 | — | — | — |
| `arduino-08-string-case/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 2 | 0 (0/0) | 2 | 0 (0/0) | 7 | — | — | — |
| `arduino-08-string-case/circuit-flat.stc89c52rc.json` |  | 0 (0/0) | 5 | 0 (0/0) | 4 | 0 (0/0) | 8 | — | — | — |
| `arduino-08-string-case/circuit.arduino-mega.json` |  | 0 (0/0) | 2 | 0 (0/0) | 11 | 0 (0/0) | 24 | — | — | — |
| `arduino-08-string-case/circuit.arduino-nano.json` |  | 0 (0/0) | 5 | 0 (0/0) | 2 | 0 (0/0) | 15 | — | — | — |
| `arduino-08-string-case/circuit.atmega168p.json` |  | 0 (0/0) | 4 | 0 (0/0) | 5 | 0 (0/0) | 18 | — | — | — |
| `arduino-08-string-case/circuit.attiny85.json` |  | 0 (0/0) | 2 | 0 (0/0) | 2 | 0 (0/0) | 14 | — | — | — |
| `arduino-08-string-case/circuit.attiny88.json` |  | 0 (0/0) | 4 | 0 (0/0) | 8 | 1 (0/1) | 389 | — | — | — |
| `arduino-08-string-case/circuit.json` |  | 0 (0/0) | 3 | 0 (0/0) | 6 | 0 (0/0) | 15 | — | — | — |
| `arduino-08-string-case/circuit.pico.json` |  | 0 (0/0) | 10 | 0 (0/0) | 3 | 0 (0/0) | 358 | — | — | — |
| `arduino-08-string-case/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 4 | 0 (0/0) | 2 | 0 (0/0) | 20 | — | — | — |
| `arduino-08-string-case/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 10 | 0 (0/0) | 4 | 0 (0/0) | 24 | — | — | — |
| `arduino-08-string-case/circuit.stc89c52rc.json` |  | 0 (0/0) | 15 | 0 (0/0) | 1 | 0 (0/0) | 8 | — | — | — |
| `arduino-08-string-case/circuit.stm32f030.json` |  | 0 (0/0) | 6 | 0 (0/0) | 5 | 0 (0/0) | 27 | — | — | — |
| `arduino-08-string-chars/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 5 | 0 (0/0) | 4 | 0 (0/0) | 8 | — | — | — |
| `arduino-08-string-chars/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 3 | 0 (0/0) | 2 | 0 (0/0) | 16 | — | — | — |
| `arduino-08-string-chars/circuit-flat.atmega168p.json` |  | 0 (0/0) | 5 | 0 (0/0) | 1 | 0 (0/0) | 15 | — | — | — |
| `arduino-08-string-chars/circuit-flat.json` |  | 0 (0/0) | 4 | 0 (0/0) | 4 | 0 (0/0) | 13 | — | — | — |
| `arduino-08-string-chars/circuit-flat.pico.json` |  | 0 (0/0) | 5 | 0 (0/0) | 9 | 0 (0/0) | 408 | — | — | — |
| `arduino-08-string-chars/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 11 | 0 (0/0) | 3 | 0 (0/0) | 24 | — | — | — |
| `arduino-08-string-chars/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 1 | 0 (0/0) | 2 | 0 (0/0) | 19 | — | — | — |
| `arduino-08-string-chars/circuit-flat.stc89c52rc.json` |  | 0 (0/0) | 2 | 0 (0/0) | 2 | 0 (0/0) | 15 | — | — | — |
| `arduino-08-string-chars/circuit.arduino-mega.json` |  | 0 (0/0) | 7 | 0 (0/0) | 6 | 0 (0/0) | 10 | — | — | — |
| `arduino-08-string-chars/circuit.arduino-nano.json` |  | 0 (0/0) | 14 | 0 (0/0) | 3 | 0 (0/0) | 16 | — | — | — |
| `arduino-08-string-chars/circuit.atmega168p.json` |  | 0 (0/0) | 10 | 0 (0/0) | 2 | 0 (0/0) | 10 | — | — | — |
| `arduino-08-string-chars/circuit.attiny85.json` |  | 0 (0/0) | 4 | 0 (0/0) | 2 | 0 (0/0) | 16 | — | — | — |
| `arduino-08-string-chars/circuit.attiny88.json` |  | 0 (0/0) | 5 | 0 (0/0) | 3 | 1 (0/1) | 296 | — | — | — |
| `arduino-08-string-chars/circuit.json` |  | 0 (0/0) | 4 | 0 (0/0) | 4 | 0 (0/0) | 12 | — | — | — |
| `arduino-08-string-chars/circuit.pico.json` |  | 0 (0/0) | 11 | 0 (0/0) | 4 | 0 (0/0) | 363 | — | — | — |
| `arduino-08-string-chars/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 5 | 0 (0/0) | 4 | 0 (0/0) | 20 | — | — | — |
| `arduino-08-string-chars/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 6 | 0 (0/0) | 4 | 0 (0/0) | 23 | — | — | — |
| `arduino-08-string-chars/circuit.stc89c52rc.json` |  | 0 (0/0) | 7 | 0 (0/0) | 6 | 0 (0/0) | 35 | — | — | — |
| `arduino-08-string-chars/circuit.stm32f030.json` |  | 0 (0/0) | 7 | 0 (0/0) | 3 | 0 (0/0) | 6 | — | — | — |
| `arduino-08-string-compare/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 5 | 0 (0/0) | 3 | 0 (0/0) | 14 | — | — | — |
| `arduino-08-string-compare/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 5 | 0 (0/0) | 3 | 0 (0/0) | 21 | — | — | — |
| `arduino-08-string-compare/circuit-flat.atmega168p.json` |  | 0 (0/0) | 6 | 0 (0/0) | 6 | 0 (0/0) | 16 | — | — | — |
| `arduino-08-string-compare/circuit-flat.json` |  | 0 (0/0) | 3 | 0 (0/0) | 8 | 0 (0/0) | 10 | — | — | — |
| `arduino-08-string-compare/circuit-flat.pico.json` |  | 0 (0/0) | 14 | 0 (0/0) | 1 | 0 (0/0) | 372 | — | — | — |
| `arduino-08-string-compare/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 3 | 0 (0/0) | 2 | 0 (0/0) | 16 | — | — | — |
| `arduino-08-string-compare/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 2 | 0 (0/0) | 4 | 0 (0/0) | 10 | — | — | — |
| `arduino-08-string-compare/circuit-flat.stc89c52rc.json` |  | 0 (0/0) | 3 | 0 (0/0) | 8 | 0 (0/0) | 18 | — | — | — |
| `arduino-08-string-compare/circuit.arduino-mega.json` |  | 0 (0/0) | 6 | 0 (0/0) | 2 | 0 (0/0) | 9 | — | — | — |
| `arduino-08-string-compare/circuit.arduino-nano.json` |  | 0 (0/0) | 8 | 0 (0/0) | 2 | 0 (0/0) | 10 | — | — | — |
| `arduino-08-string-compare/circuit.atmega168p.json` |  | 0 (0/0) | 9 | 0 (0/0) | 2 | 0 (0/0) | 19 | — | — | — |
| `arduino-08-string-compare/circuit.attiny85.json` |  | 0 (0/0) | 9 | 0 (0/0) | 3 | 0 (0/0) | 18 | — | — | — |
| `arduino-08-string-compare/circuit.attiny88.json` |  | 0 (0/0) | 26 | 0 (0/0) | 5 | 1 (0/1) | 323 | — | — | — |
| `arduino-08-string-compare/circuit.json` |  | 0 (0/0) | 9 | 0 (0/0) | 3 | 0 (0/0) | 19 | — | — | — |
| `arduino-08-string-compare/circuit.pico.json` |  | 0 (0/0) | 36 | 0 (0/0) | 2 | 0 (0/0) | 318 | — | — | — |
| `arduino-08-string-compare/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 36 | 0 (0/0) | 3 | 0 (0/0) | 9 | — | — | — |
| `arduino-08-string-compare/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 28 | 0 (0/0) | 2 | 0 (0/0) | 35 | — | — | — |
| `arduino-08-string-compare/circuit.stc89c52rc.json` |  | 0 (0/0) | 52 | 0 (0/0) | 2 | 0 (0/0) | 10 | — | — | — |
| `arduino-08-string-compare/circuit.stm32f030.json` |  | 0 (0/0) | 36 | 0 (0/0) | 5 | 0 (0/0) | 26 | — | — | — |
| `arduino-08-string-constructors/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 11 | 0 (0/0) | 8 | 0 (0/0) | 31 | — | — | — |
| `arduino-08-string-constructors/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 2 | 0 (0/0) | 3 | 0 (0/0) | 9 | — | — | — |
| `arduino-08-string-constructors/circuit-flat.atmega168p.json` |  | 0 (0/0) | 4 | 0 (0/0) | 5 | 0 (0/0) | 10 | — | — | — |
| `arduino-08-string-constructors/circuit-flat.json` |  | 0 (0/0) | 6 | 0 (0/0) | 4 | 0 (0/0) | 9 | — | — | — |
| `arduino-08-string-constructors/circuit-flat.pico.json` |  | 0 (0/0) | 7 | 0 (0/0) | 3 | 0 (0/0) | 289 | — | — | — |
| `arduino-08-string-constructors/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 4 | 0 (0/0) | 3 | 0 (0/0) | 14 | — | — | — |
| `arduino-08-string-constructors/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 5 | 0 (0/0) | 2 | 0 (0/0) | 24 | — | — | — |
| `arduino-08-string-constructors/circuit-flat.stc89c52rc.json` |  | 0 (0/0) | 16 | 0 (0/0) | 3 | 0 (0/0) | 17 | — | — | — |
| `arduino-08-string-constructors/circuit.arduino-mega.json` |  | 0 (0/0) | 9 | 0 (0/0) | 7 | 0 (0/0) | 15 | — | — | — |
| `arduino-08-string-constructors/circuit.arduino-nano.json` |  | 0 (0/0) | 9 | 0 (0/0) | 2 | 0 (0/0) | 7 | — | — | — |
| `arduino-08-string-constructors/circuit.atmega168p.json` |  | 0 (0/0) | 7 | 0 (0/0) | 3 | 0 (0/0) | 7 | — | — | — |
| `arduino-08-string-constructors/circuit.attiny85.json` |  | 0 (0/0) | 15 | 0 (0/0) | 8 | 0 (0/0) | 17 | — | — | — |
| `arduino-08-string-constructors/circuit.attiny88.json` |  | 0 (0/0) | 20 | 0 (0/0) | 9 | 1 (0/1) | 747 | — | — | — |
| `arduino-08-string-constructors/circuit.json` |  | 0 (0/0) | 48 | 0 (0/0) | 2 | 0 (0/0) | 20 | — | — | — |
| `arduino-08-string-constructors/circuit.pico.json` |  | 0 (0/0) | 11 | 0 (0/0) | 8 | 0 (0/0) | 368 | — | — | — |
| `arduino-08-string-constructors/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 5 | 0 (0/0) | 1 | 0 (0/0) | 14 | — | — | — |
| `arduino-08-string-constructors/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 6 | 0 (0/0) | 2 | 0 (0/0) | 10 | — | — | — |
| `arduino-08-string-constructors/circuit.stc89c52rc.json` |  | 0 (0/0) | 4 | 0 (0/0) | 4 | 0 (0/0) | 19 | — | — | — |
| `arduino-08-string-constructors/circuit.stm32f030.json` |  | 0 (0/0) | 3 | 0 (0/0) | 1 | 0 (0/0) | 17 | — | — | — |
| `arduino-08-string-indexof/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 3 | 0 (0/0) | 2 | 0 (0/0) | 11 | — | — | — |
| `arduino-08-string-indexof/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 6 | 0 (0/0) | 2 | 0 (0/0) | 41 | — | — | — |
| `arduino-08-string-indexof/circuit-flat.atmega168p.json` |  | 0 (0/0) | 2 | 0 (0/0) | 5 | 0 (0/0) | 14 | — | — | — |
| `arduino-08-string-indexof/circuit-flat.json` |  | 0 (0/0) | 4 | 0 (0/0) | 3 | 0 (0/0) | 22 | — | — | — |
| `arduino-08-string-indexof/circuit-flat.pico.json` |  | 0 (0/0) | 3 | 0 (0/0) | 3 | 0 (0/0) | 387 | — | — | — |
| `arduino-08-string-indexof/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 1 | 0 (0/0) | 3 | 0 (0/0) | 21 | — | — | — |
| `arduino-08-string-indexof/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 5 | 0 (0/0) | 2 | 0 (0/0) | 7 | — | — | — |
| `arduino-08-string-indexof/circuit-flat.stc89c52rc.json` |  | 0 (0/0) | 5 | 0 (0/0) | 4 | 0 (0/0) | 14 | — | — | — |
| `arduino-08-string-indexof/circuit.arduino-mega.json` |  | 0 (0/0) | 2 | 0 (0/0) | 2 | 0 (0/0) | 16 | — | — | — |
| `arduino-08-string-indexof/circuit.arduino-nano.json` |  | 0 (0/0) | 7 | 0 (0/0) | 2 | 0 (0/0) | 7 | — | — | — |
| `arduino-08-string-indexof/circuit.atmega168p.json` |  | 0 (0/0) | 22 | 0 (0/0) | 3 | 0 (0/0) | 11 | — | — | — |
| `arduino-08-string-indexof/circuit.attiny85.json` |  | 0 (0/0) | 17 | 0 (0/0) | 5 | 0 (0/0) | 11 | — | — | — |
| `arduino-08-string-indexof/circuit.attiny88.json` |  | 0 (0/0) | 21 | 0 (0/0) | 3 | 1 (0/1) | 420 | — | — | — |
| `arduino-08-string-indexof/circuit.json` |  | 0 (0/0) | 2 | 0 (0/0) | 2 | 0 (0/0) | 15 | — | — | — |
| `arduino-08-string-indexof/circuit.pico.json` |  | 0 (0/0) | 33 | 0 (0/0) | 7 | 0 (0/0) | 323 | — | — | — |
| `arduino-08-string-indexof/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 15 | 0 (0/0) | 2 | 0 (0/0) | 22 | — | — | — |
| `arduino-08-string-indexof/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 11 | 0 (0/0) | 6 | 0 (0/0) | 57 | — | — | — |
| `arduino-08-string-indexof/circuit.stc89c52rc.json` |  | 0 (0/0) | 23 | 0 (0/0) | 6 | 0 (0/0) | 28 | — | — | — |
| `arduino-08-string-indexof/circuit.stm32f030.json` |  | 0 (0/0) | 7 | 0 (0/0) | 5 | 0 (0/0) | 10 | — | — | — |
| `arduino-08-string-length-trim/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 19 | 0 (0/0) | 4 | 0 (0/0) | 12 | — | — | — |
| `arduino-08-string-length-trim/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 12 | 0 (0/0) | 2 | 0 (0/0) | 16 | — | — | — |
| `arduino-08-string-length-trim/circuit-flat.atmega168p.json` |  | 0 (0/0) | 7 | 0 (0/0) | 1 | 0 (0/0) | 32 | — | — | — |
| `arduino-08-string-length-trim/circuit-flat.json` |  | 0 (0/0) | 4 | 0 (0/0) | 1 | 0 (0/0) | 16 | — | — | — |
| `arduino-08-string-length-trim/circuit-flat.pico.json` |  | 0 (0/0) | 10 | 0 (0/0) | 12 | 0 (0/0) | 335 | — | — | — |
| `arduino-08-string-length-trim/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 12 | 0 (0/0) | 5 | 0 (0/0) | 19 | — | — | — |
| `arduino-08-string-length-trim/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 5 | 0 (0/0) | 2 | 0 (0/0) | 10 | — | — | — |
| `arduino-08-string-length-trim/circuit-flat.stc89c52rc.json` |  | 0 (0/0) | 19 | 0 (0/0) | 1 | 0 (0/0) | 23 | — | — | — |
| `arduino-08-string-length-trim/circuit.arduino-mega.json` |  | 0 (0/0) | 2 | 0 (0/0) | 4 | 0 (0/0) | 11 | — | — | — |
| `arduino-08-string-length-trim/circuit.arduino-nano.json` |  | 0 (0/0) | 18 | 0 (0/0) | 2 | 0 (0/0) | 26 | — | — | — |
| `arduino-08-string-length-trim/circuit.atmega168p.json` |  | 0 (0/0) | 3 | 0 (0/0) | 0 | 0 (0/0) | 11 | — | — | — |
| `arduino-08-string-length-trim/circuit.attiny85.json` |  | 0 (0/0) | 12 | 0 (0/0) | 8 | 0 (0/0) | 11 | — | — | — |
| `arduino-08-string-length-trim/circuit.attiny88.json` |  | 0 (0/0) | 5 | 0 (0/0) | 4 | 1 (0/1) | 385 | — | — | — |
| `arduino-08-string-length-trim/circuit.json` |  | 0 (0/0) | 6 | 0 (0/0) | 3 | 0 (0/0) | 67 | — | — | — |
| `arduino-08-string-length-trim/circuit.pico.json` |  | 0 (0/0) | 8 | 0 (0/0) | 2 | 0 (0/0) | 282 | — | — | — |
| `arduino-08-string-length-trim/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 5 | 0 (0/0) | 5 | 0 (0/0) | 10 | — | — | — |
| `arduino-08-string-length-trim/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 21 | 0 (0/0) | 8 | 0 (0/0) | 7 | — | — | — |
| `arduino-08-string-length-trim/circuit.stc89c52rc.json` |  | 0 (0/0) | 11 | 0 (0/0) | 4 | 0 (0/0) | 18 | — | — | — |
| `arduino-08-string-length-trim/circuit.stm32f030.json` |  | 0 (0/0) | 7 | 0 (0/0) | 2 | 0 (0/0) | 20 | — | — | — |
| `arduino-08-string-length/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 4 | 0 (0/0) | 10 | 0 (0/0) | 9 | — | — | — |
| `arduino-08-string-length/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 8 | 0 (0/0) | 3 | 0 (0/0) | 23 | — | — | — |
| `arduino-08-string-length/circuit-flat.atmega168p.json` |  | 0 (0/0) | 3 | 0 (0/0) | 3 | 0 (0/0) | 16 | — | — | — |
| `arduino-08-string-length/circuit-flat.json` |  | 0 (0/0) | 2 | 0 (0/0) | 4 | 0 (0/0) | 7 | — | — | — |
| `arduino-08-string-length/circuit-flat.pico.json` |  | 0 (0/0) | 4 | 0 (0/0) | 5 | 0 (0/0) | 258 | — | — | — |
| `arduino-08-string-length/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 6 | 0 (0/0) | 2 | 0 (0/0) | 24 | — | — | — |
| `arduino-08-string-length/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 2 | 0 (0/0) | 3 | 0 (0/0) | 12 | — | — | — |
| `arduino-08-string-length/circuit-flat.stc89c52rc.json` |  | 0 (0/0) | 2 | 0 (0/0) | 6 | 0 (0/0) | 8 | — | — | — |
| `arduino-08-string-length/circuit.arduino-mega.json` |  | 0 (0/0) | 4 | 0 (0/0) | 1 | 0 (0/0) | 16 | — | — | — |
| `arduino-08-string-length/circuit.arduino-nano.json` |  | 0 (0/0) | 6 | 0 (0/0) | 2 | 0 (0/0) | 12 | — | — | — |
| `arduino-08-string-length/circuit.atmega168p.json` |  | 0 (0/0) | 3 | 0 (0/0) | 7 | 0 (0/0) | 14 | — | — | — |
| `arduino-08-string-length/circuit.attiny85.json` |  | 0 (0/0) | 4 | 0 (0/0) | 1 | 0 (0/0) | 16 | — | — | — |
| `arduino-08-string-length/circuit.attiny88.json` |  | 0 (0/0) | 10 | 0 (0/0) | 22 | 1 (0/1) | 248 | — | — | — |
| `arduino-08-string-length/circuit.json` |  | 0 (0/0) | 3 | 0 (0/0) | 4 | 0 (0/0) | 15 | — | — | — |
| `arduino-08-string-length/circuit.pico.json` |  | 0 (0/0) | 7 | 0 (0/0) | 1 | 0 (0/0) | 305 | — | — | — |
| `arduino-08-string-length/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 4 | 0 (0/0) | 5 | 0 (0/0) | 19 | — | — | — |
| `arduino-08-string-length/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 6 | 0 (0/0) | 6 | 0 (0/0) | 13 | — | — | — |
| `arduino-08-string-length/circuit.stc89c52rc.json` |  | 0 (0/0) | 3 | 0 (0/0) | 1 | 0 (0/0) | 23 | — | — | — |
| `arduino-08-string-length/circuit.stm32f030.json` |  | 0 (0/0) | 4 | 0 (0/0) | 8 | 0 (0/0) | 24 | — | — | — |
| `arduino-08-string-replace/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 2 | 0 (0/0) | 2 | 0 (0/0) | 12 | — | — | — |
| `arduino-08-string-replace/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 1 | 0 (0/0) | 7 | 0 (0/0) | 9 | — | — | — |
| `arduino-08-string-replace/circuit-flat.atmega168p.json` |  | 0 (0/0) | 11 | 0 (0/0) | 2 | 0 (0/0) | 16 | — | — | — |
| `arduino-08-string-replace/circuit-flat.json` |  | 0 (0/0) | 6 | 0 (0/0) | 2 | 0 (0/0) | 14 | — | — | — |
| `arduino-08-string-replace/circuit-flat.pico.json` |  | 0 (0/0) | 4 | 0 (0/0) | 8 | 0 (0/0) | 311 | — | — | — |
| `arduino-08-string-replace/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 2 | 0 (0/0) | 4 | 0 (0/0) | 14 | — | — | — |
| `arduino-08-string-replace/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 1 | 0 (0/0) | 3 | 0 (0/0) | 19 | — | — | — |
| `arduino-08-string-replace/circuit-flat.stc89c52rc.json` |  | 0 (0/0) | 1 | 0 (0/0) | 5 | 0 (0/0) | 13 | — | — | — |
| `arduino-08-string-replace/circuit.arduino-mega.json` |  | 0 (0/0) | 6 | 0 (0/0) | 18 | 0 (0/0) | 334 | — | — | — |
| `arduino-08-string-replace/circuit.arduino-nano.json` |  | 0 (0/0) | 15 | 0 (0/0) | 3 | 0 (0/0) | 113 | — | — | — |
| `arduino-08-string-replace/circuit.atmega168p.json` |  | 0 (0/0) | 2 | 0 (0/0) | 6 | 0 (0/0) | 54 | — | — | — |
| `arduino-08-string-replace/circuit.attiny85.json` |  | 0 (0/0) | 5 | 0 (0/0) | 2 | 0 (0/0) | 31 | — | — | — |
| `arduino-08-string-replace/circuit.attiny88.json` |  | 0 (0/0) | 4 | 0 (0/0) | 2 | 1 (0/1) | 884 | — | — | — |
| `arduino-08-string-replace/circuit.json` |  | 0 (0/0) | 3 | 0 (0/0) | 5 | 0 (0/0) | 20 | — | — | — |
| `arduino-08-string-replace/circuit.pico.json` |  | 0 (0/0) | 4 | 0 (0/0) | 3 | 0 (0/0) | 465 | — | — | — |
| `arduino-08-string-replace/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 7 | 0 (0/0) | 2 | 0 (0/0) | 20 | — | — | — |
| `arduino-08-string-replace/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 16 | 0 (0/0) | 3 | 0 (0/0) | 29 | — | — | — |
| `arduino-08-string-replace/circuit.stc89c52rc.json` |  | 0 (0/0) | 6 | 0 (0/0) | 7 | 0 (0/0) | 41 | — | — | — |
| `arduino-08-string-replace/circuit.stm32f030.json` |  | 0 (0/0) | 6 | 0 (0/0) | 4 | 0 (0/0) | 28 | — | — | — |
| `arduino-08-string-startswith/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 5 | 0 (0/0) | 4 | 0 (0/0) | 24 | — | — | — |
| `arduino-08-string-startswith/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 1 | 0 (0/0) | 10 | 0 (0/0) | 21 | — | — | — |
| `arduino-08-string-startswith/circuit-flat.atmega168p.json` |  | 0 (0/0) | 23 | 0 (0/0) | 6 | 0 (0/0) | 15 | — | — | — |
| `arduino-08-string-startswith/circuit-flat.json` |  | 0 (0/0) | 1 | 0 (0/0) | 9 | 0 (0/0) | 18 | — | — | — |
| `arduino-08-string-startswith/circuit-flat.pico.json` |  | 0 (0/0) | 2 | 0 (0/0) | 1 | 0 (0/0) | 373 | — | — | — |
| `arduino-08-string-startswith/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 1 | 0 (0/0) | 4 | 0 (0/0) | 14 | — | — | — |
| `arduino-08-string-startswith/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 4 | 0 (0/0) | 5 | 0 (0/0) | 29 | — | — | — |
| `arduino-08-string-startswith/circuit-flat.stc89c52rc.json` |  | 0 (0/0) | 2 | 0 (0/0) | 5 | 0 (0/0) | 24 | — | — | — |
| `arduino-08-string-startswith/circuit.arduino-mega.json` |  | 0 (0/0) | 2 | 0 (0/0) | 3 | 0 (0/0) | 13 | — | — | — |
| `arduino-08-string-startswith/circuit.arduino-nano.json` |  | 0 (0/0) | 4 | 0 (0/0) | 2 | 0 (0/0) | 18 | — | — | — |
| `arduino-08-string-startswith/circuit.atmega168p.json` |  | 0 (0/0) | 2 | 0 (0/0) | 6 | 0 (0/0) | 21 | — | — | — |
| `arduino-08-string-startswith/circuit.attiny85.json` |  | 0 (0/0) | 5 | 0 (0/0) | 2 | 0 (0/0) | 11 | — | — | — |
| `arduino-08-string-startswith/circuit.attiny88.json` |  | 0 (0/0) | 7 | 0 (0/0) | 4 | 1 (0/1) | 445 | — | — | — |
| `arduino-08-string-startswith/circuit.json` |  | 0 (0/0) | 4 | 0 (0/0) | 2 | 0 (0/0) | 21 | — | — | — |
| `arduino-08-string-startswith/circuit.pico.json` |  | 0 (0/0) | 21 | 0 (0/0) | 7 | 0 (0/0) | 285 | — | — | — |
| `arduino-08-string-startswith/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 9 | 0 (0/0) | 2 | 0 (0/0) | 11 | — | — | — |
| `arduino-08-string-startswith/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 4 | 0 (0/0) | 13 | 0 (0/0) | 26 | — | — | — |
| `arduino-08-string-startswith/circuit.stc89c52rc.json` |  | 0 (0/0) | 6 | 0 (0/0) | 2 | 0 (0/0) | 38 | — | — | — |
| `arduino-08-string-startswith/circuit.stm32f030.json` |  | 0 (0/0) | 4 | 0 (0/0) | 3 | 0 (0/0) | 11 | — | — | — |
| `arduino-08-string-substring/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 3 | 0 (0/0) | 2 | 0 (0/0) | 10 | — | — | — |
| `arduino-08-string-substring/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 3 | 0 (0/0) | 2 | 0 (0/0) | 11 | — | — | — |
| `arduino-08-string-substring/circuit-flat.atmega168p.json` |  | 0 (0/0) | 5 | 0 (0/0) | 3 | 0 (0/0) | 14 | — | — | — |
| `arduino-08-string-substring/circuit-flat.json` |  | 0 (0/0) | 27 | 0 (0/0) | 1 | 0 (0/0) | 15 | — | — | — |
| `arduino-08-string-substring/circuit-flat.pico.json` |  | 0 (0/0) | 4 | 0 (0/0) | 3 | 0 (0/0) | 366 | — | — | — |
| `arduino-08-string-substring/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 5 | 0 (0/0) | 4 | 0 (0/0) | 9 | — | — | — |
| `arduino-08-string-substring/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 2 | 0 (0/0) | 10 | 0 (0/0) | 15 | — | — | — |
| `arduino-08-string-substring/circuit-flat.stc89c52rc.json` |  | 0 (0/0) | 4 | 0 (0/0) | 3 | 0 (0/0) | 18 | — | — | — |
| `arduino-08-string-substring/circuit.arduino-mega.json` |  | 0 (0/0) | 3 | 0 (0/0) | 3 | 0 (0/0) | 10 | — | — | — |
| `arduino-08-string-substring/circuit.arduino-nano.json` |  | 0 (0/0) | 2 | 0 (0/0) | 3 | 0 (0/0) | 39 | — | — | — |
| `arduino-08-string-substring/circuit.atmega168p.json` |  | 0 (0/0) | 5 | 0 (0/0) | 3 | 0 (0/0) | 14 | — | — | — |
| `arduino-08-string-substring/circuit.attiny85.json` |  | 0 (0/0) | 2 | 0 (0/0) | 4 | 0 (0/0) | 14 | — | — | — |
| `arduino-08-string-substring/circuit.attiny88.json` |  | 0 (0/0) | 4 | 0 (0/0) | 4 | 1 (0/1) | 418 | — | — | — |
| `arduino-08-string-substring/circuit.json` |  | 0 (0/0) | 5 | 0 (0/0) | 2 | 0 (0/0) | 21 | — | — | — |
| `arduino-08-string-substring/circuit.pico.json` |  | 0 (0/0) | 6 | 0 (0/0) | 2 | 0 (0/0) | 287 | — | — | — |
| `arduino-08-string-substring/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 9 | 0 (0/0) | 2 | 0 (0/0) | 11 | — | — | — |
| `arduino-08-string-substring/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 8 | 0 (0/0) | 4 | 0 (0/0) | 19 | — | — | — |
| `arduino-08-string-substring/circuit.stc89c52rc.json` |  | 0 (0/0) | 6 | 0 (0/0) | 2 | 0 (0/0) | 13 | — | — | — |
| `arduino-08-string-substring/circuit.stm32f030.json` |  | 0 (0/0) | 8 | 0 (0/0) | 6 | 0 (0/0) | 23 | — | — | — |
| `arduino-08-string-toint/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 4 | 0 (0/0) | 3 | 0 (0/0) | 15 | — | — | — |
| `arduino-08-string-toint/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 4 | 0 (0/0) | 3 | 0 (0/0) | 16 | — | — | — |
| `arduino-08-string-toint/circuit-flat.atmega168p.json` |  | 0 (0/0) | 3 | 0 (0/0) | 14 | 0 (0/0) | 23 | — | — | — |
| `arduino-08-string-toint/circuit-flat.json` |  | 0 (0/0) | 2 | 0 (0/0) | 2 | 0 (0/0) | 23 | — | — | — |
| `arduino-08-string-toint/circuit-flat.pico.json` |  | 0 (0/0) | 6 | 0 (0/0) | 9 | 0 (0/0) | 284 | — | — | — |
| `arduino-08-string-toint/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 2 | 0 (0/0) | 2 | 0 (0/0) | 39 | — | — | — |
| `arduino-08-string-toint/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 3 | 0 (0/0) | 2 | 0 (0/0) | 20 | — | — | — |
| `arduino-08-string-toint/circuit-flat.stc89c52rc.json` |  | 0 (0/0) | 2 | 0 (0/0) | 4 | 0 (0/0) | 37 | — | — | — |
| `arduino-08-string-toint/circuit.arduino-mega.json` |  | 0 (0/0) | 6 | 0 (0/0) | 10 | 0 (0/0) | 16 | — | — | — |
| `arduino-08-string-toint/circuit.arduino-nano.json` |  | 0 (0/0) | 16 | 0 (0/0) | 4 | 0 (0/0) | 22 | — | — | — |
| `arduino-08-string-toint/circuit.atmega168p.json` |  | 0 (0/0) | 5 | 0 (0/0) | 3 | 0 (0/0) | 14 | — | — | — |
| `arduino-08-string-toint/circuit.attiny85.json` |  | 0 (0/0) | 51 | 0 (0/0) | 3 | 0 (0/0) | 32 | — | — | — |
| `arduino-08-string-toint/circuit.attiny88.json` |  | 0 (0/0) | 11 | 0 (0/0) | 5 | 1 (0/1) | 373 | — | — | — |
| `arduino-08-string-toint/circuit.json` |  | 0 (0/0) | 4 | 0 (0/0) | 2 | 0 (0/0) | 8 | — | — | — |
| `arduino-08-string-toint/circuit.pico.json` |  | 0 (0/0) | 18 | 0 (0/0) | 3 | 0 (0/0) | 347 | — | — | — |
| `arduino-08-string-toint/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 3 | 0 (0/0) | 2 | 0 (0/0) | 15 | — | — | — |
| `arduino-08-string-toint/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 9 | 0 (0/0) | 5 | 0 (0/0) | 7 | — | — | — |
| `arduino-08-string-toint/circuit.stc89c52rc.json` |  | 0 (0/0) | 7 | 0 (0/0) | 3 | 0 (0/0) | 19 | — | — | — |
| `arduino-08-string-toint/circuit.stm32f030.json` |  | 0 (0/0) | 9 | 0 (0/0) | 4 | 0 (0/0) | 6 | — | — | — |
| `arduino-sk-p02-spaceship/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 9 | 0 (0/0) | 15 | 8 (5/3) | 702 | — | — | — |
| `arduino-sk-p02-spaceship/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 16 | 0 (0/0) | 20 | 3 (3/0) | 848 | — | — | — |
| `arduino-sk-p02-spaceship/circuit-flat.atmega168p.json` |  | 0 (0/0) | 18 | 0 (0/0) | 16 | 3 (3/0) | 823 | — | — | — |
| `arduino-sk-p02-spaceship/circuit-flat.attiny85.json` |  | 0 (0/0) | 6 | 1 (0/1) | 29 | 2 (2/0) | 461 | — | — | — |
| `arduino-sk-p02-spaceship/circuit-flat.attiny88.json` |  | 0 (0/0) | 17 | 0 (0/0) | 23 | 6 (6/0) | 684 | — | — | — |
| `arduino-sk-p02-spaceship/circuit-flat.json` |  | 0 (0/0) | 7 | 0 (0/0) | 62 | 3 (3/0) | 903 | — | — | — |
| `arduino-sk-p02-spaceship/circuit-flat.pico.json` |  | 0 (0/0) | 38 | 2 (0/2) | 20 | 3 (2/1) | 792 | — | — | — |
| `arduino-sk-p02-spaceship/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 20 | 0 (0/0) | 12 | 0 (0/0) | 474 | — | — | — |
| `arduino-sk-p02-spaceship/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 24 | 0 (0/0) | 10 | 0 (0/0) | 343 | — | — | — |
| `arduino-sk-p02-spaceship/circuit-flat.stc89c52rc.json` |  | 0 (0/0) | 16 | 0 (0/0) | 12 | 0 (0/0) | 422 | — | — | — |
| `arduino-sk-p02-spaceship/circuit.arduino-mega.json` |  | 0 (0/0) | 11 | 0 (0/0) | 18 | 4 (4/0) | 497 | — | — | — |
| `arduino-sk-p02-spaceship/circuit.arduino-nano.json` |  | 0 (0/0) | 14 | 0 (0/0) | 13 | 3 (2/1) | 641 | — | — | — |
| `arduino-sk-p02-spaceship/circuit.atmega168p.json` |  | 0 (0/0) | 16 | 0 (0/0) | 13 | 4 (4/0) | 434 | — | — | — |
| `arduino-sk-p02-spaceship/circuit.attiny85.json` |  | 0 (0/0) | 46 | 1 (0/1) | 15 | 2 (2/0) | 392 | — | — | — |
| `arduino-sk-p02-spaceship/circuit.attiny88.json` |  | 0 (0/0) | 20 | 0 (0/0) | 13 | 6 (6/0) | 561 | — | — | — |
| `arduino-sk-p02-spaceship/circuit.json` |  | 0 (0/0) | 15 | ERR | — | 3 (2/1) | 536 | — | — | — |
| `arduino-sk-p02-spaceship/circuit.pico.json` |  | 0 (0/0) | 16 | 2 (0/2) | 10 | 3 (2/1) | 934 | — | — | — |
| `arduino-sk-p02-spaceship/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 17 | 0 (0/0) | 21 | 0 (0/0) | 490 | — | — | — |
| `arduino-sk-p02-spaceship/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 13 | 0 (0/0) | 23 | 0 (0/0) | 444 | — | — | — |
| `arduino-sk-p02-spaceship/circuit.stc89c52rc.json` |  | 0 (0/0) | 25 | 0 (0/0) | 20 | 0 (0/0) | 362 | — | — | — |
| `arduino-sk-p02-spaceship/circuit.stm32f030.json` |  | 0 (0/0) | 22 | ERR | — | 3 (2/1) | 444 | — | — | — |
| `arduino-sk-p03-love-o-meter/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 14 | 0 (0/0) | 25 | 6 (5/1) | 499 | — | — | — |
| `arduino-sk-p03-love-o-meter/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 18 | 0 (0/0) | 20 | 8 (6/2) | 511 | — | — | — |
| `arduino-sk-p03-love-o-meter/circuit-flat.atmega168p.json` |  | 0 (0/0) | 54 | 0 (0/0) | 14 | 6 (5/1) | 343 | — | — | — |
| `arduino-sk-p03-love-o-meter/circuit-flat.json` |  | 0 (0/0) | 20 | 0 (0/0) | 16 | 6 (5/1) | 402 | — | — | — |
| `arduino-sk-p03-love-o-meter/circuit-flat.pico.json` |  | 0 (0/0) | 11 | 0 (0/0) | 21 | 6 (5/1) | 369 | — | — | — |
| `arduino-sk-p03-love-o-meter/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 38 | 1 (0/1) | 15 | 0 (0/0) | 337 | — | — | — |
| `arduino-sk-p03-love-o-meter/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 20 | 1 (0/1) | 20 | 0 (0/0) | 458 | — | — | — |
| `arduino-sk-p03-love-o-meter/circuit.arduino-mega.json` |  | 0 (0/0) | 10 | 0 (0/0) | 15 | 6 (5/1) | 475 | — | — | — |
| `arduino-sk-p03-love-o-meter/circuit.arduino-nano.json` |  | 0 (0/0) | 72 | 0 (0/0) | 12 | 8 (6/2) | 444 | — | — | — |
| `arduino-sk-p03-love-o-meter/circuit.atmega168p.json` |  | 0 (0/0) | 23 | 0 (0/0) | 19 | 6 (5/1) | 454 | — | — | — |
| `arduino-sk-p03-love-o-meter/circuit.attiny88.json` |  | 0 (0/0) | 29 | ERR | — | 7 (6/1) | 388 | — | — | — |
| `arduino-sk-p03-love-o-meter/circuit.json` |  | 0 (0/0) | 21 | 0 (0/0) | 21 | 6 (5/1) | 731 | — | — | — |
| `arduino-sk-p03-love-o-meter/circuit.pico.json` |  | 0 (0/0) | 30 | 0 (0/0) | 12 | 6 (5/1) | 418 | — | — | — |
| `arduino-sk-p03-love-o-meter/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 28 | 1 (0/1) | 12 | 0 (0/0) | 399 | — | — | — |
| `arduino-sk-p03-love-o-meter/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 19 | 1 (0/1) | 17 | 0 (0/0) | 431 | — | — | — |
| `arduino-sk-p03-love-o-meter/circuit.stm32f030.json` |  | 0 (0/0) | 17 | 0 (0/0) | 15 | 6 (5/1) | 562 | — | — | — |
| `arduino-sk-p04-color-mixing/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 17 | 5 (5/0) | 17 | 11 (8/3) | 485 | — | — | — |
| `arduino-sk-p04-color-mixing/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 22 | 6 (5/1) | 22 | 6 (5/1) | 496 | — | — | — |
| `arduino-sk-p04-color-mixing/circuit-flat.atmega168p.json` |  | 0 (0/0) | 17 | 5 (5/0) | 19 | 11 (8/3) | 468 | — | — | — |
| `arduino-sk-p04-color-mixing/circuit-flat.json` |  | 0 (0/0) | 12 | 3 (2/1) | 24 | 15 (10/5) | 596 | — | — | — |
| `arduino-sk-p04-color-mixing/circuit-flat.pico.json` |  | 0 (0/0) | 18 | 7 (7/0) | 19 | 9 (6/3) | 542 | — | — | — |
| `arduino-sk-p04-color-mixing/circuit.arduino-mega.json` |  | 0 (0/0) | 15 | 5 (5/0) | 24 | 11 (8/3) | 353 | — | — | — |
| `arduino-sk-p04-color-mixing/circuit.arduino-nano.json` |  | 0 (0/0) | 8 | 6 (5/1) | 40 | 6 (5/1) | 380 | — | — | — |
| `arduino-sk-p04-color-mixing/circuit.atmega168p.json` |  | 0 (0/0) | 9 | 5 (5/0) | 24 | 11 (8/3) | 466 | — | — | — |
| `arduino-sk-p04-color-mixing/circuit.json` |  | 0 (0/0) | 34 | 3 (2/1) | 28 | 15 (10/5) | 459 | — | — | — |
| `arduino-sk-p04-color-mixing/circuit.pico.json` |  | 0 (0/0) | 11 | 7 (7/0) | 23 | 9 (6/3) | 807 | — | — | — |
| `arduino-sk-p04-color-mixing/circuit.stm32f030.json` |  | 0 (0/0) | 13 | 6 (5/1) | 27 | 13 (8/5) | 597 | — | — | — |
| `arduino-sk-p05-servo-mood/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 14 | 0 (0/0) | 8 | 3 (1/2) | 562 | — | — | — |
| `arduino-sk-p05-servo-mood/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 6 | 0 (0/0) | 17 | 1 (1/0) | 497 | — | — | — |
| `arduino-sk-p05-servo-mood/circuit-flat.atmega168p.json` |  | 0 (0/0) | 9 | 0 (0/0) | 15 | 3 (1/2) | 491 | — | — | — |
| `arduino-sk-p05-servo-mood/circuit-flat.json` |  | 0 (0/0) | 7 | 0 (0/0) | 58 | 3 (1/2) | 304 | — | — | — |
| `arduino-sk-p05-servo-mood/circuit-flat.pico.json` |  | 0 (0/0) | 8 | 0 (0/0) | 30 | 1 (1/0) | 254 | — | — | — |
| `arduino-sk-p05-servo-mood/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 18 | 0 (0/0) | 15 | 0 (0/0) | 331 | — | — | — |
| `arduino-sk-p05-servo-mood/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 5 | 0 (0/0) | 12 | 0 (0/0) | 334 | — | — | — |
| `arduino-sk-p05-servo-mood/circuit.arduino-mega.json` |  | 0 (0/0) | 17 | 0 (0/0) | 8 | 3 (1/2) | 312 | — | — | — |
| `arduino-sk-p05-servo-mood/circuit.arduino-nano.json` |  | 0 (0/0) | 11 | 0 (0/0) | 7 | 1 (1/0) | 347 | — | — | — |
| `arduino-sk-p05-servo-mood/circuit.atmega168p.json` |  | 0 (0/0) | 14 | 0 (0/0) | 20 | 3 (1/2) | 323 | — | — | — |
| `arduino-sk-p05-servo-mood/circuit.json` |  | 0 (0/0) | 35 | 0 (0/0) | 9 | 3 (1/2) | 397 | — | — | — |
| `arduino-sk-p05-servo-mood/circuit.pico.json` |  | 0 (0/0) | 11 | 0 (0/0) | 5 | 1 (1/0) | 405 | — | — | — |
| `arduino-sk-p05-servo-mood/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 10 | 0 (0/0) | 12 | 0 (0/0) | 389 | — | — | — |
| `arduino-sk-p05-servo-mood/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 27 | 0 (0/0) | 9 | 2 (1/1) | 439 | — | — | — |
| `arduino-sk-p06-light-theremin/circuit-flat.json` | 2 | 0 (0/0) | 26 | 0 (0/0) | 17 | 1 (1/0) | 363 | — | — | — |
| `arduino-sk-p06-light-theremin/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 13 | 0 (0/0) | 14 | 0 (0/0) | 334 | — | — | — |
| `arduino-sk-p06-light-theremin/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 10 | 0 (0/0) | 15 | 0 (0/0) | 688 | — | — | — |
| `arduino-sk-p06-light-theremin/circuit.arduino-mega.json` |  | 0 (0/0) | 9 | 0 (0/0) | 15 | 2 (2/0) | 432 | — | — | — |
| `arduino-sk-p06-light-theremin/circuit.arduino-nano.json` |  | 0 (0/0) | 12 | 0 (0/0) | 13 | 1 (0/1) | 511 | — | — | — |
| `arduino-sk-p06-light-theremin/circuit.arduino-uno.json` |  | 0 (0/0) | 5 | 0 (0/0) | 5 | 1 (1/0) | 344 | — | — | — |
| `arduino-sk-p06-light-theremin/circuit.atmega168p.json` |  | 0 (0/0) | 15 | 0 (0/0) | 6 | 1 (0/1) | 277 | — | — | — |
| `arduino-sk-p06-light-theremin/circuit.attiny85.json` |  | 0 (0/0) | 15 | 0 (0/0) | 15 | 2 (2/0) | 440 | — | — | — |
| `arduino-sk-p06-light-theremin/circuit.attiny88.json` |  | 0 (0/0) | 18 | 0 (0/0) | 17 | 0 (0/0) | 489 | — | — | — |
| `arduino-sk-p06-light-theremin/circuit.json` |  | 0 (0/0) | 10 | 0 (0/0) | 16 | 1 (1/0) | 432 | — | — | — |
| `arduino-sk-p06-light-theremin/circuit.pico.json` |  | 0 (0/0) | 8 | 0 (0/0) | 10 | 1 (0/1) | 328 | — | — | — |
| `arduino-sk-p06-light-theremin/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 17 | 0 (0/0) | 10 | 0 (0/0) | 335 | — | — | — |
| `arduino-sk-p06-light-theremin/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 27 | 0 (0/0) | 10 | 0 (0/0) | 252 | — | — | — |
| `arduino-sk-p06-light-theremin/circuit.stm32f030.json` |  | 0 (0/0) | 4 | 0 (0/0) | 10 | 1 (1/0) | 359 | — | — | — |
| `arduino-sk-p07-keyboard/circuit-flat.json` |  | 0 (0/0) | 15 | ERR | — | 2 (2/0) | 492 | — | — | — |
| `arduino-sk-p07-keyboard/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 25 | ERR | — | 2 (2/0) | 460 | — | — | — |
| `arduino-sk-p07-keyboard/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 18 | ERR | — | 2 (2/0) | 422 | — | — | — |
| `arduino-sk-p07-keyboard/circuit-flat.stc89c52rc.json` |  | 0 (0/0) | 13 | ERR | — | 2 (2/0) | 425 | — | — | — |
| `arduino-sk-p07-keyboard/circuit.arduino-mega.json` |  | 0 (0/0) | 31 | ERR | — | 8 (6/2) | 839 | — | — | — |
| `arduino-sk-p07-keyboard/circuit.arduino-nano.json` |  | 0 (0/0) | 20 | ERR | — | 5 (2/3) | 681 | — | — | — |
| `arduino-sk-p07-keyboard/circuit.arduino-uno.json` |  | 0 (0/0) | 22 | ERR | — | 2 (2/0) | 1832 | — | — | — |
| `arduino-sk-p07-keyboard/circuit.atmega168p.json` |  | 0 (0/0) | 10 | ERR | — | 5 (2/3) | 1297 | — | — | — |
| `arduino-sk-p07-keyboard/circuit.attiny85.json` |  | 0 (0/0) | 33 | 1 (0/1) | 36 | 9 (4/5) | 934 | — | — | — |
| `arduino-sk-p07-keyboard/circuit.attiny88.json` |  | 0 (0/0) | 10 | ERR | — | 13 (7/6) | 927 | — | — | — |
| `arduino-sk-p07-keyboard/circuit.json` |  | 0 (0/0) | 17 | ERR | — | 2 (2/0) | 653 | — | — | — |
| `arduino-sk-p07-keyboard/circuit.pico.json` |  | 0 (0/0) | 12 | ERR | — | 3 (2/1) | 576 | — | — | — |
| `arduino-sk-p07-keyboard/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 17 | ERR | — | 2 (2/0) | 587 | — | — | — |
| `arduino-sk-p07-keyboard/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 10 | ERR | — | 3 (3/0) | 542 | — | — | — |
| `arduino-sk-p07-keyboard/circuit.stc89c52rc.json` |  | 0 (0/0) | 24 | ERR | — | 2 (2/0) | 673 | — | — | — |
| `arduino-sk-p07-keyboard/circuit.stm32f030.json` |  | 0 (0/0) | 14 | 6 (2/4) | 37 | 12 (7/5) | 938 | — | — | — |
| `arduino-sk-p08-hourglass/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 76 | ERR | — | 11 (10/1) | 761 | — | — | — |
| `arduino-sk-p08-hourglass/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 40 | ERR | — | 9 (9/0) | 547 | — | — | — |
| `arduino-sk-p08-hourglass/circuit-flat.atmega168p.json` |  | 0 (0/0) | 38 | ERR | — | 11 (10/1) | 573 | — | — | — |
| `arduino-sk-p08-hourglass/circuit-flat.attiny88.json` |  | 0 (0/0) | 40 | ERR | — | 9 (6/3) | 1855 | — | — | — |
| `arduino-sk-p08-hourglass/circuit-flat.json` |  | 0 (0/0) | 36 | ERR | — | 11 (10/1) | 903 | — | — | — |
| `arduino-sk-p08-hourglass/circuit-flat.pico.json` |  | 0 (0/0) | 122 | ERR | — | 8 (8/0) | 869 | — | — | — |
| `arduino-sk-p08-hourglass/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 48 | 3 (0/3) | 28 | 1 (1/0) | 732 | — | — | — |
| `arduino-sk-p08-hourglass/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 108 | 3 (0/3) | 19 | 1 (1/0) | 611 | — | — | — |
| `arduino-sk-p08-hourglass/circuit-flat.stc89c52rc.json` |  | 0 (0/0) | 50 | 3 (0/3) | 26 | 1 (1/0) | 568 | — | — | — |
| `arduino-sk-p08-hourglass/circuit.arduino-mega.json` |  | 0 (0/0) | 75 | ERR | — | 11 (10/1) | 805 | — | — | — |
| `arduino-sk-p08-hourglass/circuit.arduino-nano.json` |  | 0 (0/0) | 63 | ERR | — | 9 (9/0) | 793 | — | — | — |
| `arduino-sk-p08-hourglass/circuit.atmega168p.json` |  | 0 (0/0) | 67 | ERR | — | 11 (10/1) | 601 | — | — | — |
| `arduino-sk-p08-hourglass/circuit.attiny88.json` |  | 0 (0/0) | 61 | ERR | — | 9 (8/1) | 598 | — | — | — |
| `arduino-sk-p08-hourglass/circuit.json` |  | 0 (0/0) | 60 | ERR | — | 11 (10/1) | 555 | — | — | — |
| `arduino-sk-p08-hourglass/circuit.pico.json` |  | 0 (0/0) | 74 | ERR | — | 8 (8/0) | 456 | — | — | — |
| `arduino-sk-p08-hourglass/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 97 | 3 (0/3) | 19 | 1 (1/0) | 382 | — | — | — |
| `arduino-sk-p08-hourglass/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 33 | 3 (0/3) | 17 | 1 (1/0) | 567 | — | — | — |
| `arduino-sk-p08-hourglass/circuit.stc89c52rc.json` |  | 0 (0/0) | 67 | 3 (0/3) | 29 | 1 (1/0) | 450 | — | — | — |
| `arduino-sk-p08-hourglass/circuit.stm32f030.json` |  | 0 (0/0) | 32 | ERR | — | 15 (11/4) | 682 | — | — | — |
| `arduino-sk-p09-motorized-pinwheel/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 41 | 0 (0/0) | 11 | 3 (3/0) | 628 | — | — | — |
| `arduino-sk-p09-motorized-pinwheel/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 13 | 0 (0/0) | 15 | 2 (1/1) | 294 | — | — | — |
| `arduino-sk-p09-motorized-pinwheel/circuit-flat.atmega168p.json` |  | 0 (0/0) | 16 | 0 (0/0) | 24 | 3 (3/0) | 879 | — | — | — |
| `arduino-sk-p09-motorized-pinwheel/circuit-flat.attiny85.json` |  | 0 (0/0) | 9 | 0 (0/0) | 11 | 2 (1/1) | 473 | — | — | — |
| `arduino-sk-p09-motorized-pinwheel/circuit-flat.attiny88.json` |  | 0 (0/0) | 19 | 1 (0/1) | 21 | 7 (5/2) | 515 | — | — | — |
| `arduino-sk-p09-motorized-pinwheel/circuit-flat.json` |  | 0 (0/0) | 16 | 0 (0/0) | 13 | 3 (3/0) | 419 | — | — | — |
| `arduino-sk-p09-motorized-pinwheel/circuit-flat.pico.json` |  | 0 (0/0) | 12 | 0 (0/0) | 11 | 2 (1/1) | 516 | — | — | — |
| `arduino-sk-p09-motorized-pinwheel/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 15 | 0 (0/0) | 9 | 1 (1/0) | 518 | — | — | — |
| `arduino-sk-p09-motorized-pinwheel/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 15 | 0 (0/0) | 33 | 1 (1/0) | 428 | — | — | — |
| `arduino-sk-p09-motorized-pinwheel/circuit-flat.stc89c52rc.json` |  | 0 (0/0) | 36 | 0 (0/0) | 15 | 1 (1/0) | 631 | — | — | — |
| `arduino-sk-p09-motorized-pinwheel/circuit.arduino-mega.json` |  | 0 (0/0) | 33 | 0 (0/0) | 11 | 3 (3/0) | 899 | — | — | — |
| `arduino-sk-p09-motorized-pinwheel/circuit.arduino-nano.json` |  | 0 (0/0) | 71 | 0 (0/0) | 28 | 2 (1/1) | 389 | — | — | — |
| `arduino-sk-p09-motorized-pinwheel/circuit.arduino-uno.json` |  | 0 (0/0) | 10 | 0 (0/0) | 14 | 3 (3/0) | 694 | — | — | — |
| `arduino-sk-p09-motorized-pinwheel/circuit.atmega168p.json` |  | 0 (0/0) | 15 | 0 (0/0) | 24 | 3 (3/0) | 435 | — | — | — |
| `arduino-sk-p09-motorized-pinwheel/circuit.attiny85.json` |  | 0 (0/0) | 28 | 0 (0/0) | 11 | 2 (1/1) | 680 | — | — | — |
| `arduino-sk-p09-motorized-pinwheel/circuit.attiny88.json` |  | 0 (0/0) | 20 | 1 (0/1) | 23 | 1 (1/0) | 595 | — | — | — |
| `arduino-sk-p09-motorized-pinwheel/circuit.json` |  | 0 (0/0) | 12 | 0 (0/0) | 16 | 3 (3/0) | 399 | — | — | — |
| `arduino-sk-p09-motorized-pinwheel/circuit.pico.json` |  | 0 (0/0) | 16 | 0 (0/0) | 10 | 2 (1/1) | 519 | — | — | — |
| `arduino-sk-p09-motorized-pinwheel/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 19 | 0 (0/0) | 47 | 1 (1/0) | 426 | — | — | — |
| `arduino-sk-p09-motorized-pinwheel/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 15 | 0 (0/0) | 20 | 1 (1/0) | 512 | — | — | — |
| `arduino-sk-p09-motorized-pinwheel/circuit.stc89c52rc.json` |  | 0 (0/0) | 23 | 0 (0/0) | 16 | 1 (1/0) | 992 | — | — | — |
| `arduino-sk-p09-motorized-pinwheel/circuit.stm32f030.json` |  | 0 (0/0) | 40 | 0 (0/0) | 18 | 4 (3/1) | 456 | — | — | — |
| `arduino-sk-p10-zoetrope/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 42 | ERR | — | 21 (13/8) | 908 | — | — | — |
| `arduino-sk-p10-zoetrope/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 26 | ERR | — | 21 (15/6) | 836 | — | — | — |
| `arduino-sk-p10-zoetrope/circuit-flat.atmega168p.json` |  | 0 (0/0) | 44 | ERR | — | 21 (13/8) | 808 | — | — | — |
| `arduino-sk-p10-zoetrope/circuit-flat.json` |  | 0 (0/0) | 70 | ERR | — | 21 (13/8) | 944 | — | — | — |
| `arduino-sk-p10-zoetrope/circuit-flat.pico.json` |  | 0 (0/0) | 28 | ERR | — | 22 (13/9) | 728 | — | — | — |
| `arduino-sk-p10-zoetrope/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 121 | ERR | — | 8 (4/4) | 758 | — | — | — |
| `arduino-sk-p10-zoetrope/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 27 | ERR | — | 8 (4/4) | 701 | — | — | — |
| `arduino-sk-p10-zoetrope/circuit.arduino-mega.json` |  | 0 (0/0) | 22 | ERR | — | 21 (13/8) | 865 | — | — | — |
| `arduino-sk-p10-zoetrope/circuit.arduino-nano.json` |  | 0 (0/0) | 54 | ERR | — | 14 (11/3) | 935 | — | — | — |
| `arduino-sk-p10-zoetrope/circuit.arduino-uno.json` |  | 0 (0/0) | 83 | ERR | — | 21 (13/8) | 977 | — | — | — |
| `arduino-sk-p10-zoetrope/circuit.atmega168p.json` |  | 0 (0/0) | 90 | ERR | — | 21 (13/8) | 893 | — | — | — |
| `arduino-sk-p10-zoetrope/circuit.json` |  | 0 (0/0) | 104 | ERR | — | 21 (13/8) | 816 | — | — | — |
| `arduino-sk-p10-zoetrope/circuit.pico.json` |  | 0 (0/0) | 70 | ERR | — | 14 (9/5) | 808 | — | — | — |
| `arduino-sk-p10-zoetrope/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 23 | ERR | — | 7 (4/3) | 688 | — | — | — |
| `arduino-sk-p10-zoetrope/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 53 | ERR | — | 8 (4/4) | 737 | — | — | — |
| `arduino-sk-p10-zoetrope/circuit.stm32f030.json` |  | 0 (0/0) | 82 | ERR | — | 22 (15/7) | 1116 | — | — | — |
| `arduino-sk-p11-crystal-ball/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 58 | 0 (0/0) | 19 | 0 (0/0) | 676 | — | — | — |
| `arduino-sk-p11-crystal-ball/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 57 | 0 (0/0) | 13 | 1 (1/0) | 368 | — | — | — |
| `arduino-sk-p11-crystal-ball/circuit-flat.atmega168p.json` |  | 0 (0/0) | 12 | 0 (0/0) | 8 | 0 (0/0) | 421 | — | — | — |
| `arduino-sk-p11-crystal-ball/circuit-flat.json` |  | 0 (0/0) | 49 | 0 (0/0) | 6 | 0 (0/0) | 285 | — | — | — |
| `arduino-sk-p11-crystal-ball/circuit-flat.pico.json` |  | 0 (0/0) | 24 | 0 (0/0) | 15 | 1 (1/0) | 481 | — | — | — |
| `arduino-sk-p11-crystal-ball/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 97 | 0 (0/0) | 10 | 1 (1/0) | 395 | — | — | — |
| `arduino-sk-p11-crystal-ball/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 67 | 0 (0/0) | 5 | 1 (1/0) | 335 | — | — | — |
| `arduino-sk-p11-crystal-ball/circuit-flat.stc89c52rc.json` |  | 0 (0/0) | 47 | 0 (0/0) | 7 | 1 (1/0) | 296 | — | — | — |
| `arduino-sk-p11-crystal-ball/circuit.arduino-mega.json` |  | 0 (0/0) | 13 | 0 (0/0) | 8 | 0 (0/0) | 301 | — | — | — |
| `arduino-sk-p11-crystal-ball/circuit.arduino-nano.json` |  | 0 (0/0) | 10 | 0 (0/0) | 9 | 1 (1/0) | 454 | — | — | — |
| `arduino-sk-p11-crystal-ball/circuit.atmega168p.json` |  | 0 (0/0) | 13 | 0 (0/0) | 7 | 0 (0/0) | 310 | — | — | — |
| `arduino-sk-p11-crystal-ball/circuit.attiny85.json` | 2 | 0 (0/0) | 40 | 0 (0/0) | 6 | 0 (0/0) | 404 | — | — | — |
| `arduino-sk-p11-crystal-ball/circuit.attiny88.json` |  | 0 (0/0) | 22 | 0 (0/0) | 17 | 0 (0/0) | 331 | — | — | — |
| `arduino-sk-p11-crystal-ball/circuit.json` |  | 0 (0/0) | 16 | 0 (0/0) | 10 | 0 (0/0) | 469 | — | — | — |
| `arduino-sk-p11-crystal-ball/circuit.pico.json` |  | 0 (0/0) | 42 | 0 (0/0) | 40 | 1 (1/0) | 468 | — | — | — |
| `arduino-sk-p11-crystal-ball/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 23 | 0 (0/0) | 11 | 1 (1/0) | 581 | — | — | — |
| `arduino-sk-p11-crystal-ball/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 16 | 0 (0/0) | 9 | 0 (0/0) | 483 | — | — | — |
| `arduino-sk-p11-crystal-ball/circuit.stc89c52rc.json` |  | 0 (0/0) | 24 | 0 (0/0) | 5 | 1 (1/0) | 376 | — | — | — |
| `arduino-sk-p11-crystal-ball/circuit.stm32f030.json` |  | 0 (0/0) | 13 | 0 (0/0) | 5 | 0 (0/0) | 262 | — | — | — |
| `arduino-sk-p12-knock-lock/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 15 | 1 (1/0) | 15 | 6 (4/2) | 701 | — | — | — |
| `arduino-sk-p12-knock-lock/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 57 | 1 (1/0) | 16 | 5 (4/1) | 511 | — | — | — |
| `arduino-sk-p12-knock-lock/circuit-flat.atmega168p.json` |  | 0 (0/0) | 11 | 1 (1/0) | 15 | 6 (4/2) | 840 | — | — | — |
| `arduino-sk-p12-knock-lock/circuit-flat.json` |  | 0 (0/0) | 47 | 1 (1/0) | 28 | 6 (4/2) | 1039 | — | — | — |
| `arduino-sk-p12-knock-lock/circuit-flat.pico.json` |  | 0 (0/0) | 20 | 1 (1/0) | 18 | 9 (5/4) | 538 | — | — | — |
| `arduino-sk-p12-knock-lock/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 55 | 1 (1/0) | 25 | 2 (1/1) | 560 | — | — | — |
| `arduino-sk-p12-knock-lock/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 102 | 1 (1/0) | 25 | 2 (1/1) | 637 | — | — | — |
| `arduino-sk-p12-knock-lock/circuit.arduino-mega.json` |  | 0 (0/0) | 17 | 1 (1/0) | 26 | 6 (4/2) | 694 | — | — | — |
| `arduino-sk-p12-knock-lock/circuit.arduino-nano.json` |  | 0 (0/0) | 30 | 1 (1/0) | 27 | 5 (4/1) | 458 | — | — | — |
| `arduino-sk-p12-knock-lock/circuit.atmega168p.json` |  | 0 (0/0) | 11 | 1 (1/0) | 23 | 6 (4/2) | 1105 | — | — | — |
| `arduino-sk-p12-knock-lock/circuit.json` |  | 0 (0/0) | 65 | 1 (1/0) | 20 | 6 (4/2) | 868 | — | — | — |
| `arduino-sk-p12-knock-lock/circuit.pico.json` |  | 0 (0/0) | 24 | 1 (1/0) | 26 | 9 (5/4) | 472 | — | — | — |
| `arduino-sk-p12-knock-lock/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 33 | 1 (1/0) | 39 | 2 (1/1) | 995 | — | — | — |
| `arduino-sk-p12-knock-lock/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 29 | 1 (1/0) | 20 | 1 (1/0) | 662 | — | — | — |
| `arduino-sk-p13-touch-lamp/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 11 | 0 (0/0) | 10 | 1 (1/0) | 416 | — | — | — |
| `arduino-sk-p13-touch-lamp/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 9 | 0 (0/0) | 11 | 1 (1/0) | 387 | — | — | — |
| `arduino-sk-p13-touch-lamp/circuit-flat.atmega168p.json` |  | 0 (0/0) | 3 | 0 (0/0) | 13 | 1 (1/0) | 403 | — | — | — |
| `arduino-sk-p13-touch-lamp/circuit-flat.attiny85.json` |  | 0 (0/0) | 13 | 0 (0/0) | 16 | 1 (1/0) | 392 | — | — | — |
| `arduino-sk-p13-touch-lamp/circuit-flat.attiny88.json` |  | 0 (0/0) | 36 | 0 (0/0) | 13 | 3 (2/1) | 414 | — | — | — |
| `arduino-sk-p13-touch-lamp/circuit-flat.json` |  | 0 (0/0) | 10 | 0 (0/0) | 8 | 1 (1/0) | 390 | — | — | — |
| `arduino-sk-p13-touch-lamp/circuit-flat.pico.json` |  | 0 (0/0) | 90 | 0 (0/0) | 8 | 1 (0/1) | 385 | — | — | — |
| `arduino-sk-p13-touch-lamp/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 40 | 0 (0/0) | 5 | 0 (0/0) | 414 | — | — | — |
| `arduino-sk-p13-touch-lamp/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 13 | 0 (0/0) | 19 | 0 (0/0) | 325 | — | — | — |
| `arduino-sk-p13-touch-lamp/circuit-flat.stc89c52rc.json` |  | 0 (0/0) | 71 | 0 (0/0) | 9 | 0 (0/0) | 691 | — | — | — |
| `arduino-sk-p13-touch-lamp/circuit.arduino-mega.json` |  | 0 (0/0) | 8 | 0 (0/0) | 10 | 1 (1/0) | 505 | — | — | — |
| `arduino-sk-p13-touch-lamp/circuit.arduino-nano.json` |  | 0 (0/0) | 30 | 0 (0/0) | 7 | 1 (1/0) | 429 | — | — | — |
| `arduino-sk-p13-touch-lamp/circuit.arduino-uno.json` |  | 0 (0/0) | 12 | 0 (0/0) | 15 | 1 (1/0) | 350 | — | — | — |
| `arduino-sk-p13-touch-lamp/circuit.atmega168p.json` |  | 0 (0/0) | 48 | 0 (0/0) | 11 | 1 (1/0) | 360 | — | — | — |
| `arduino-sk-p13-touch-lamp/circuit.attiny85.json` |  | 0 (0/0) | 8 | 0 (0/0) | 12 | 1 (1/0) | 833 | — | — | — |
| `arduino-sk-p13-touch-lamp/circuit.attiny88.json` |  | 0 (0/0) | 18 | 0 (0/0) | 23 | 1 (1/0) | 591 | — | — | — |
| `arduino-sk-p13-touch-lamp/circuit.json` |  | 0 (0/0) | 14 | 0 (0/0) | 19 | 1 (1/0) | 484 | — | — | — |
| `arduino-sk-p13-touch-lamp/circuit.pico.json` |  | 0 (0/0) | 40 | 0 (0/0) | 10 | 1 (0/1) | 689 | — | — | — |
| `arduino-sk-p13-touch-lamp/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 19 | 0 (0/0) | 13 | 0 (0/0) | 543 | — | — | — |
| `arduino-sk-p13-touch-lamp/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 13 | 0 (0/0) | 14 | 0 (0/0) | 407 | — | — | — |
| `arduino-sk-p13-touch-lamp/circuit.stc89c52rc.json` |  | 0 (0/0) | 20 | 0 (0/0) | 13 | 0 (0/0) | 390 | — | — | — |
| `arduino-sk-p13-touch-lamp/circuit.stm32f030.json` |  | 0 (0/0) | 26 | 0 (0/0) | 11 | 0 (0/0) | 752 | — | — | — |
| `arduino-sk-p14-serial-pot/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 4 | 0 (0/0) | 5 | 1 (1/0) | 813 | — | — | — |
| `arduino-sk-p14-serial-pot/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 9 | 0 (0/0) | 10 | 1 (1/0) | 363 | — | — | — |
| `arduino-sk-p14-serial-pot/circuit-flat.atmega168p.json` |  | 0 (0/0) | 8 | 0 (0/0) | 6 | 1 (1/0) | 505 | — | — | — |
| `arduino-sk-p14-serial-pot/circuit-flat.json` |  | 0 (0/0) | 6 | 0 (0/0) | 8 | 1 (1/0) | 415 | — | — | — |
| `arduino-sk-p14-serial-pot/circuit-flat.pico.json` |  | 0 (0/0) | 9 | 0 (0/0) | 13 | 1 (1/0) | 379 | — | — | — |
| `arduino-sk-p14-serial-pot/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 4 | 0 (0/0) | 8 | 0 (0/0) | 736 | — | — | — |
| `arduino-sk-p14-serial-pot/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 12 | 0 (0/0) | 4 | 0 (0/0) | 401 | — | — | — |
| `arduino-sk-p14-serial-pot/circuit.arduino-mega.json` |  | 0 (0/0) | 6 | 0 (0/0) | 11 | 1 (1/0) | 318 | — | — | — |
| `arduino-sk-p14-serial-pot/circuit.arduino-nano.json` |  | 0 (0/0) | 8 | 0 (0/0) | 5 | 1 (1/0) | 599 | — | — | — |
| `arduino-sk-p14-serial-pot/circuit.arduino-uno.json` |  | 0 (0/0) | 7 | 0 (0/0) | 12 | 1 (1/0) | 1582 | — | — | — |
| `arduino-sk-p14-serial-pot/circuit.atmega168p.json` |  | 0 (0/0) | 52 | 0 (0/0) | 6 | 1 (1/0) | 379 | — | — | — |
| `arduino-sk-p14-serial-pot/circuit.attiny85.json` |  | 0 (0/0) | 8 | 0 (0/0) | 6 | 0 (0/0) | 337 | — | — | — |
| `arduino-sk-p14-serial-pot/circuit.attiny88.json` |  | 0 (0/0) | 9 | 0 (0/0) | 13 | 1 (1/0) | 336 | — | — | — |
| `arduino-sk-p14-serial-pot/circuit.json` |  | 0 (0/0) | 5 | 0 (0/0) | 10 | 1 (1/0) | 295 | — | — | — |
| `arduino-sk-p14-serial-pot/circuit.pico.json` |  | 0 (0/0) | 7 | 0 (0/0) | 10 | 1 (1/0) | 337 | — | — | — |
| `arduino-sk-p14-serial-pot/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 28 | 0 (0/0) | 7 | 0 (0/0) | 308 | — | — | — |
| `arduino-sk-p14-serial-pot/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 28 | 0 (0/0) | 8 | 0 (0/0) | 431 | — | — | — |
| `arduino-sk-p14-serial-pot/circuit.stm32f030.json` |  | 0 (0/0) | 5 | 0 (0/0) | 12 | 1 (1/0) | 387 | — | — | — |
| `arduino-sk-p15-hacking-buttons/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 110 | 0 (0/0) | 8 | 1 (1/0) | 326 | — | — | — |
| `arduino-sk-p15-hacking-buttons/circuit-flat.arduino-nano.json` |  | 0 (0/0) | 35 | 0 (0/0) | 13 | 0 (0/0) | 443 | — | — | — |
| `arduino-sk-p15-hacking-buttons/circuit-flat.atmega168p.json` |  | 0 (0/0) | 37 | 0 (0/0) | 15 | 1 (1/0) | 351 | — | — | — |
| `arduino-sk-p15-hacking-buttons/circuit-flat.attiny85.json` |  | 0 (0/0) | 47 | 0 (0/0) | 10 | 2 (1/1) | 447 | — | — | — |
| `arduino-sk-p15-hacking-buttons/circuit-flat.attiny88.json` |  | 0 (0/0) | 13 | 0 (0/0) | 13 | 3 (2/1) | 330 | — | — | — |
| `arduino-sk-p15-hacking-buttons/circuit-flat.json` |  | 0 (0/0) | 156 | 0 (0/0) | 17 | 0 (0/0) | 640 | — | — | — |
| `arduino-sk-p15-hacking-buttons/circuit-flat.pico.json` |  | 0 (0/0) | 16 | 0 (0/0) | 7 | 0 (0/0) | 533 | — | — | — |
| `arduino-sk-p15-hacking-buttons/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 24 | 0 (0/0) | 12 | 0 (0/0) | 585 | — | — | — |
| `arduino-sk-p15-hacking-buttons/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 13 | 0 (0/0) | 9 | 0 (0/0) | 716 | — | — | — |
| `arduino-sk-p15-hacking-buttons/circuit-flat.stc89c52rc.json` |  | 0 (0/0) | 25 | 0 (0/0) | 18 | 0 (0/0) | 661 | — | — | — |
| `arduino-sk-p15-hacking-buttons/circuit.arduino-mega.json` |  | 0 (0/0) | 37 | 0 (0/0) | 29 | 1 (1/0) | 1395 | — | — | — |
| `arduino-sk-p15-hacking-buttons/circuit.arduino-nano.json` |  | 0 (0/0) | 35 | 0 (0/0) | 22 | 0 (0/0) | 797 | — | — | — |
| `arduino-sk-p15-hacking-buttons/circuit.atmega168p.json` |  | 0 (0/0) | 21 | 0 (0/0) | 15 | 1 (1/0) | 749 | — | — | — |
| `arduino-sk-p15-hacking-buttons/circuit.attiny85.json` |  | 0 (0/0) | 21 | 0 (0/0) | 6 | 2 (1/1) | 561 | — | — | — |
| `arduino-sk-p15-hacking-buttons/circuit.attiny88.json` |  | 0 (0/0) | 118 | 0 (0/0) | 8 | 3 (2/1) | 513 | — | — | — |
| `arduino-sk-p15-hacking-buttons/circuit.json` |  | 0 (0/0) | 17 | 0 (0/0) | 14 | 0 (0/0) | 448 | — | — | — |
| `arduino-sk-p15-hacking-buttons/circuit.pico.json` |  | 0 (0/0) | 24 | 0 (0/0) | 19 | 0 (0/0) | 540 | — | — | — |
| `arduino-sk-p15-hacking-buttons/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 62 | 0 (0/0) | 18 | 0 (0/0) | 610 | — | — | — |
| `arduino-sk-p15-hacking-buttons/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 13 | 0 (0/0) | 23 | 0 (0/0) | 495 | — | — | — |
| `arduino-sk-p15-hacking-buttons/circuit.stc89c52rc.json` |  | 0 (0/0) | 80 | 0 (0/0) | 12 | 0 (0/0) | 413 | — | — | — |
| `arduino-sk-p15-hacking-buttons/circuit.stm32f030.json` |  | 0 (0/0) | 43 | 0 (0/0) | 15 | 0 (0/0) | 416 | — | — | — |
| `aurora65-workstation/circuit.json` |  | 6 (6/0) | 15852 | ERR | — | 110 (35/75) | 3925 | — | — | — |
| `avr01-blink/circuit-flat.json` |  | 0 (0/0) | 16 | 0 (0/0) | 12 | 0 (0/0) | 756 | — | — | — |
| `avr01-blink/circuit.json` |  | 0 (0/0) | 16 | 0 (0/0) | 13 | 0 (0/0) | 569 | — | — | — |
| `avr02-dimmer/circuit-flat.json` |  | 0 (0/0) | 79 | 0 (0/0) | 12 | 1 (1/0) | 466 | — | — | — |
| `avr02-dimmer/circuit.json` |  | 0 (0/0) | 7 | 0 (0/0) | 15 | 1 (1/0) | 448 | — | — | — |
| `avr03-dual-blink/circuit-flat.json` |  | 0 (0/0) | 17 | 0 (0/0) | 11 | 1 (1/0) | 380 | — | — | — |
| `avr03-dual-blink/circuit.json` |  | 0 (0/0) | 24 | 0 (0/0) | 6 | 1 (1/0) | 465 | — | — | — |
| `avr04-serial-pot/circuit-flat.json` |  | 0 (0/0) | 2 | 0 (0/0) | 7 | 0 (0/0) | 376 | — | — | — |
| `avr04-serial-pot/circuit.json` |  | 0 (0/0) | 5 | 0 (0/0) | 5 | 0 (0/0) | 263 | — | — | — |
| `avr05-button-led/circuit-flat.json` |  | 0 (0/0) | 23 | 0 (0/0) | 21 | 2 (2/0) | 1252 | — | — | — |
| `avr05-button-led/circuit.json` |  | 0 (0/0) | 29 | 0 (0/0) | 18 | 2 (2/0) | 620 | — | — | — |
| `avr06-blink-and-print/circuit-flat.json` |  | 0 (0/0) | 6 | 1 (1/0) | 10 | 1 (1/0) | 450 | — | — | — |
| `avr06-blink-and-print/circuit.json` |  | 0 (0/0) | 7 | 0 (0/0) | 7 | 1 (1/0) | 649 | — | — | — |
| `binary-counter-buttons/circuit.arduino-mega.json` |  | 0 (0/0) | 33 | ERR | — | 6 (5/1) | 1537 | — | — | — |
| `binary-counter-buttons/circuit.arduino-nano.json` |  | 0 (0/0) | 58 | ERR | — | 15 (13/2) | 1740 | — | — | — |
| `binary-counter-buttons/circuit.arduino-uno.json` |  | 0 (0/0) | 25 | ERR | — | 6 (5/1) | 1551 | — | — | — |
| `binary-counter-buttons/circuit.atmega168p.json` |  | 0 (0/0) | 147 | ERR | — | 6 (5/1) | 790 | — | — | — |
| `binary-counter-buttons/circuit.attiny88.json` |  | 0 (0/0) | 173 | ERR | — | 16 (15/1) | 983 | — | — | — |
| `binary-counter-buttons/circuit.pico.json` |  | 0 (0/0) | 93 | ERR | — | 11 (9/2) | 1090 | — | — | — |
| `binary-counter-buttons/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 178 | 3 (2/1) | 18 | 2 (2/0) | 756 | — | — | — |
| `binary-counter-buttons/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 382 | 3 (2/1) | 25 | 2 (2/0) | 727 | — | — | — |
| `binary-counter-buttons/circuit.stc89c52rc.json` |  | 0 (0/0) | 59 | 3 (2/1) | 29 | 2 (2/0) | 798 | — | — | — |
| `binary-counter-buttons/circuit.stm32f030.json` |  | 0 (0/0) | 36 | ERR | — | 8 (6/2) | 1185 | — | — | — |
| `blinkenrocket-pendant/circuit-flat.arduino-mega.json` |  | 0 (0/0) | 176 | 80 (77/3) | 42 | 30 (21/9) | 1727 | — | — | — |
| `blinkenrocket-pendant/circuit-flat.json` |  | 0 (0/0) | 129 | ERR | — | 31 (25/6) | 1298 | — | — | — |
| `blinkenrocket-pendant/circuit-flat.pico.json` |  | 0 (0/0) | 1799 | ERR | — | 26 (20/6) | 49671 | — | — | — |
| `blinkenrocket-pendant/circuit-flat.stc12c5a60s2.json` |  | 0 (0/0) | 68 | ERR | — | 3 (2/1) | 4735 | — | — | — |
| `blinkenrocket-pendant/circuit-flat.stc15f2k60s2.json` |  | 0 (0/0) | 100 | ERR | — | 3 (2/1) | 2470 | — | — | — |
| `blinkenrocket-pendant/circuit-flat.stc89c52rc.json` |  | 0 (0/0) | 153 | ERR | — | 3 (2/1) | 1470 | — | — | — |
| `blinkenrocket-pendant/circuit.arduino-mega.json` |  | 0 (0/0) | 186 | 80 (77/3) | 33 | 30 (21/9) | 1311 | — | — | — |
| `blinkenrocket-pendant/circuit.json` |  | 0 (0/0) | 113 | ERR | — | 31 (25/6) | 1634 | — | — | — |
| `blinkenrocket-pendant/circuit.pico.json` |  | 0 (0/0) | 1544 | ERR | — | 26 (20/6) | 48967 | — | — | — |
| `blinkenrocket-pendant/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 126 | ERR | — | 3 (2/1) | 2094 | — | — | — |
| `blinkenrocket-pendant/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 73 | ERR | — | 3 (2/1) | 1272 | — | — | — |
| `blinkenrocket-pendant/circuit.stc89c52rc.json` |  | 0 (0/0) | 90 | ERR | — | 3 (2/1) | 1422 | — | — | — |
| `board-prechin-a2-learning-board/circuit.json` |  | 9 (9/0) | 21550 | ERR | — | 37 (28/9) | 3520 | — | — | — |
| `chip-thermometer/circuit.arduino-nano.json` |  | 0 (0/0) | 8 | 0 (0/0) | 6 | 1 (1/0) | 1089 | — | — | — |
| `chip-thermometer/circuit.arduino-uno.json` |  | 0 (0/0) | 49 | 0 (0/0) | 12 | 1 (1/0) | 1108 | — | — | — |
| `chip-thermometer/circuit.atmega168p.json` |  | 0 (0/0) | 14 | 0 (0/0) | 11 | 1 (1/0) | 1166 | — | — | — |
| `chip-thermometer/circuit.attiny85.json` |  | 0 (0/0) | 18 | 0 (0/0) | 10 | 1 (1/0) | 870 | — | — | — |
| `chip-thermometer/circuit.attiny88.json` |  | 0 (0/0) | 21 | 0 (0/0) | 9 | 2 (2/0) | 469 | — | — | — |
| `chip-thermometer/circuit.pico.json` |  | 0 (0/0) | 86 | 0 (0/0) | 9 | 1 (1/0) | 1141 | — | — | — |
| `chip-thermometer/circuit.stm32f030.json` |  | 0 (0/0) | 20 | 0 (0/0) | 10 | 1 (1/0) | 1420 | — | — | — |
| `clock-ds3231/circuit.arduino-mega.json` |  | 0 (0/0) | 14 | ERR | — | 1 (1/0) | 866 | — | — | — |
| `clock-ds3231/circuit.arduino-nano.json` |  | 0 (0/0) | 11 | ERR | — | 1 (0/1) | 612 | — | — | — |
| `clock-ds3231/circuit.arduino-uno.json` |  | 0 (0/0) | 8 | ERR | — | 1 (1/0) | 804 | — | — | — |
| `clock-ds3231/circuit.atmega168p.json` |  | 0 (0/0) | 14 | ERR | — | 1 (1/0) | 608 | — | — | — |
| `clock-ds3231/circuit.attiny85.json` |  | 0 (0/0) | 15 | ERR | — | 2 (0/2) | 779 | — | — | — |
| `clock-ds3231/circuit.attiny88.json` |  | 0 (0/0) | 7 | 4 (4/0) | 17 | 5 (4/1) | 477 | — | — | — |
| `clock-ds3231/circuit.pico.json` |  | 0 (0/0) | 25 | ERR | — | 3 (3/0) | 587 | — | — | — |
| `clock-ds3231/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 14 | 4 (2/2) | 13 | 4 (3/1) | 469 | — | — | — |
| `clock-ds3231/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 21 | 4 (2/2) | 23 | 3 (3/0) | 454 | — | — | — |
| `clock-ds3231/circuit.stc89c52rc.json` |  | 0 (0/0) | 13 | 4 (2/2) | 9 | 4 (3/1) | 439 | — | — | — |
| `clock-ds3231/circuit.stm32f030.json` |  | 0 (0/0) | 15 | ERR | — | 1 (1/0) | 397 | — | — | — |
| `dice-pips/circuit.arduino-mega.json` |  | 0 (0/0) | 28 | 4 (3/1) | 20 | 15 (14/1) | 1088 | — | — | — |
| `dice-pips/circuit.arduino-nano.json` |  | 0 (0/0) | 12 | 4 (3/1) | 43 | 15 (12/3) | 1318 | — | — | — |
| `dice-pips/circuit.arduino-uno.json` |  | 0 (0/0) | 73 | 4 (3/1) | 29 | 15 (14/1) | 986 | — | — | — |
| `dice-pips/circuit.atmega168p.json` |  | 0 (0/0) | 17 | 4 (3/1) | 36 | 15 (14/1) | 816 | — | — | — |
| `dice-pips/circuit.attiny88.json` |  | 0 (0/0) | 41 | ERR | — | 14 (11/3) | 628 | — | — | — |
| `dice-pips/circuit.pico.json` |  | 0 (0/0) | 61 | 4 (3/1) | 36 | 15 (13/2) | 625 | — | — | — |
| `dice-pips/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 25 | 3 (2/1) | 24 | 2 (2/0) | 521 | — | — | — |
| `dice-pips/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 32 | 3 (2/1) | 36 | 0 (0/0) | 562 | — | — | — |
| `dice-pips/circuit.stc89c52rc.json` |  | 0 (0/0) | 31 | 3 (2/1) | 38 | 2 (2/0) | 630 | — | — | — |
| `dice-pips/circuit.stm32f030.json` |  | 0 (0/0) | 18 | 4 (3/1) | 33 | 11 (11/0) | 678 | — | — | — |
| `disp-bargraph/circuit.arduino-mega.json` |  | 0 (0/0) | 108 | 18 (16/2) | 32 | 24 (18/6) | 774 | — | — | — |
| `disp-bargraph/circuit.arduino-nano.json` |  | 0 (0/0) | 44 | 27 (25/2) | 28 | 23 (14/9) | 589 | — | — | — |
| `disp-bargraph/circuit.arduino-uno.json` |  | 0 (0/0) | 59 | 22 (20/2) | 25 | 23 (18/5) | 566 | — | — | — |
| `disp-bargraph/circuit.atmega168p.json` |  | 0 (0/0) | 65 | 22 (20/2) | 22 | 23 (18/5) | 591 | — | — | — |
| `disp-bargraph/circuit.attiny88.json` |  | 0 (0/0) | 34 | ERR | — | 22 (13/9) | 952 | — | — | — |
| `disp-bargraph/circuit.json` |  | 2 (2/0) | 397 | 18 (16/2) | 52 | 19 (11/8) | 602 | — | — | — |
| `disp-bargraph/circuit.pico.json` |  | 0 (0/0) | 98 | 22 (22/0) | 31 | 26 (18/8) | 532 | — | — | — |
| `disp-bargraph/circuit.stm32f030.json` |  | 0 (0/0) | 37 | 23 (22/1) | 37 | 36 (19/17) | 781 | — | — | — |
| `disp-lcd/circuit.arduino-mega.json` |  | 0 (0/0) | 31 | 0 (0/0) | 15 | 1 (1/0) | 496 | — | — | — |
| `disp-lcd/circuit.arduino-nano.json` |  | 0 (0/0) | 100 | 1 (1/0) | 12 | 5 (4/1) | 477 | — | — | — |
| `disp-lcd/circuit.arduino-uno.json` |  | 0 (0/0) | 33 | 0 (0/0) | 7 | 1 (1/0) | 339 | — | — | — |
| `disp-lcd/circuit.atmega168p.json` |  | 0 (0/0) | 30 | 0 (0/0) | 15 | 1 (1/0) | 388 | — | — | — |
| `disp-lcd/circuit.attiny85.json` |  | 0 (0/0) | 102 | 1 (1/0) | 11 | 3 (2/1) | 395 | — | — | — |
| `disp-lcd/circuit.attiny88.json` |  | 0 (0/0) | 144 | 1 (1/0) | 20 | 1 (1/0) | 472 | — | — | — |
| `disp-lcd/circuit.json` |  | 0 (0/0) | 120 | 1 (1/0) | 9 | 2 (2/0) | 398 | — | — | — |
| `disp-lcd/circuit.pico.json` |  | 0 (0/0) | 107 | 3 (3/0) | 12 | 2 (2/0) | 411 | — | — | — |
| `disp-lcd/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 143 | 0 (0/0) | 12 | 0 (0/0) | 343 | — | — | — |
| `disp-lcd/circuit.stc89c52rc.json` |  | 0 (0/0) | 165 | 0 (0/0) | 12 | 1 (0/1) | 302 | — | — | — |
| `disp-led-matrix/circuit.json` |  | 0 (0/0) | 23 | 1 (1/0) | 15 | 0 (0/0) | 664 | — | — | — |
| `disp-led-matrix/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 29 | 1 (1/0) | 12 | 0 (0/0) | 437 | — | — | — |
| `disp-led-matrix/circuit.stc89c52rc.json` |  | 0 (0/0) | 14 | 1 (1/0) | 11 | 0 (0/0) | 339 | — | — | — |
| `disp-mono-lcd/circuit.arduino-mega.json` |  | 0 (0/0) | 45 | 1 (1/0) | 15 | 3 (3/0) | 354 | — | — | — |
| `disp-mono-lcd/circuit.arduino-nano.json` |  | 0 (0/0) | 46 | 0 (0/0) | 13 | 1 (1/0) | 636 | — | — | — |
| `disp-mono-lcd/circuit.arduino-uno.json` |  | 0 (0/0) | 124 | 1 (1/0) | 14 | 2 (2/0) | 530 | — | — | — |
| `disp-mono-lcd/circuit.atmega168p.json` |  | 0 (0/0) | 33 | 1 (1/0) | 18 | 2 (2/0) | 340 | — | — | — |
| `disp-mono-lcd/circuit.attiny85.json` |  | 0 (0/0) | 63 | ERR | — | 1 (1/0) | 688 | — | — | — |
| `disp-mono-lcd/circuit.attiny88.json` |  | 0 (0/0) | 102 | 1 (1/0) | 11 | 4 (4/0) | 710 | — | — | — |
| `disp-mono-lcd/circuit.json` |  | 0 (0/0) | 36 | ERR | — | 0 (0/0) | 338 | — | — | — |
| `disp-mono-lcd/circuit.pico.json` |  | 0 (0/0) | 59 | 1 (1/0) | 14 | 1 (0/1) | 545 | — | — | — |
| `disp-mono-lcd/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 89 | 1 (1/0) | 16 | 1 (1/0) | 412 | — | — | — |
| `disp-mono-lcd/circuit.stc89c52rc.json` |  | 0 (0/0) | 38 | 1 (1/0) | 22 | 3 (2/1) | 324 | — | — | — |
| `disp-oled/circuit.arduino-mega.json` |  | 0 (0/0) | 46 | 1 (1/0) | 21 | 3 (3/0) | 327 | — | — | — |
| `disp-oled/circuit.arduino-nano.json` |  | 0 (0/0) | 32 | 0 (0/0) | 5 | 1 (1/0) | 382 | — | — | — |
| `disp-oled/circuit.arduino-uno.json` |  | 0 (0/0) | 28 | 1 (1/0) | 8 | 2 (2/0) | 762 | — | — | — |
| `disp-oled/circuit.atmega168p.json` |  | 0 (0/0) | 34 | 1 (1/0) | 20 | 2 (2/0) | 393 | — | — | — |
| `disp-oled/circuit.attiny85.json` |  | 0 (0/0) | 38 | ERR | — | 1 (1/0) | 353 | — | — | — |
| `disp-oled/circuit.attiny88.json` |  | 0 (0/0) | 31 | 1 (1/0) | 8 | 4 (4/0) | 347 | — | — | — |
| `disp-oled/circuit.json` |  | 0 (0/0) | 35 | ERR | — | 0 (0/0) | 362 | — | — | — |
| `disp-oled/circuit.pico.json` |  | 0 (0/0) | 73 | 1 (1/0) | 14 | 1 (0/1) | 377 | — | — | — |
| `disp-oled/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 58 | 1 (1/0) | 19 | 1 (1/0) | 398 | — | — | — |
| `disp-oled/circuit.stc89c52rc.json` |  | 0 (0/0) | 49 | 1 (1/0) | 12 | 3 (2/1) | 503 | — | — | — |
| `disp-rgb-light/circuit.json` |  | 0 (0/0) | 24 | 0 (0/0) | 19 | 1 (1/0) | 391 | — | — | — |
| `disp-rgb-light/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 8 | 0 (0/0) | 14 | 2 (2/0) | 290 | — | — | — |
| `disp-rgb-light/circuit.stc89c52rc.json` |  | 0 (0/0) | 20 | 0 (0/0) | 16 | 2 (2/0) | 610 | — | — | — |
| `disp-sevenseg/circuit.arduino-mega.json` |  | 0 (0/0) | 26 | 17 (16/1) | 47 | 15 (10/5) | 541 | — | — | — |
| `disp-sevenseg/circuit.arduino-nano.json` |  | 0 (0/0) | 22 | 27 (26/1) | 39 | 10 (9/1) | 583 | — | — | — |
| `disp-sevenseg/circuit.arduino-uno.json` |  | 0 (0/0) | 22 | 16 (16/0) | 39 | 15 (10/5) | 702 | — | — | — |
| `disp-sevenseg/circuit.atmega168p.json` |  | 0 (0/0) | 35 | 16 (16/0) | 32 | 15 (10/5) | 556 | — | — | — |
| `disp-sevenseg/circuit.attiny88.json` |  | 0 (0/0) | 19 | 18 (16/2) | 41 | 17 (13/4) | 769 | — | — | — |
| `disp-sevenseg/circuit.json` | 3 | 0 (0/0) | 8 | 14 (14/0) | 33 | 6 (6/0) | 404 | — | — | — |
| `disp-sevenseg/circuit.pico.json` |  | 0 (0/0) | 18 | ERR | — | 20 (16/4) | 356 | — | — | — |
| `disp-sevenseg/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 28 | 16 (16/0) | 24 | 6 (6/0) | 397 | — | — | — |
| `disp-sevenseg/circuit.stc89c52rc.json` |  | 0 (0/0) | 25 | 16 (16/0) | 43 | 6 (6/0) | 527 | — | — | — |
| `disp-sevenseg/circuit.stm32f030.json` |  | 0 (0/0) | 50 | 16 (15/1) | 50 | 10 (8/2) | 630 | — | — | — |
| `eater6502-bench/circuit-flat.json` |  | 1 (1/0) | 8300 | ERR | — | 43 (8/35) | 1524 | — | — | — |
| `eater6502-bench/circuit.json` |  | 1 (1/0) | 7906 | ERR | — | 43 (8/35) | 1768 | — | — | — |
| `eater6502-blink/circuit-flat.json` |  | 1 (1/0) | 8911 | ERR | — | 68 (27/41) | 3900 | — | — | — |
| `eater6502-blink/circuit.json` | 6 | 1 (1/0) | 8042 | ERR | — | 68 (27/41) | 4532 | — | — | — |
| `eater6502-contention-bug/circuit-flat.json` |  | 1 (1/0) | 7293 | ERR | — | 43 (10/33) | 1465 | — | — | — |
| `eater6502-contention-bug/circuit.json` |  | 1 (1/0) | 8297 | ERR | — | 43 (10/33) | 1845 | — | — | — |
| `eater6502-full-build/circuit-flat.json` |  | 2 (2/0) | 12245 | ERR | — | 75 (27/48) | 2060 | — | — | — |
| `eater6502-full-build/circuit.json` |  | 2 (2/0) | 12149 | ERR | — | 75 (27/48) | 2153 | — | — | — |
| `eater6502-vdp-hello/circuit-flat.json` |  | 3 (3/0) | 9846 | ERR | — | 62 (8/54) | 2989 | — | — | — |
| `eater6502-vdp-hello/circuit.json` |  | 3 (3/0) | 10815 | ERR | — | 62 (8/54) | 1962 | — | — | — |
| `eeprom-start-counter/circuit.arduino-mega.json` |  | 0 (0/0) | 290 | ERR | — | 4 (2/2) | 409 | — | — | — |
| `eeprom-start-counter/circuit.arduino-nano.json` |  | 0 (0/0) | 271 | ERR | — | 4 (2/2) | 351 | — | — | — |
| `eeprom-start-counter/circuit.arduino-uno.json` |  | 0 (0/0) | 198 | ERR | — | 4 (2/2) | 312 | — | — | — |
| `eeprom-start-counter/circuit.atmega168p.json` |  | 0 (0/0) | 240 | ERR | — | 4 (2/2) | 305 | — | — | — |
| `eeprom-start-counter/circuit.attiny85.json` |  | 0 (0/0) | 173 | ERR | — | 4 (2/2) | 433 | — | — | — |
| `eeprom-start-counter/circuit.attiny88.json` |  | 0 (0/0) | 252 | 7 (4/3) | 23 | 5 (3/2) | 499 | — | — | — |
| `eeprom-start-counter/circuit.pico.json` |  | 0 (0/0) | 254 | ERR | — | 2 (1/1) | 427 | — | — | — |
| `eeprom-start-counter/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 203 | 3 (2/1) | 18 | 5 (3/2) | 884 | — | — | — |
| `eeprom-start-counter/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 137 | 3 (2/1) | 17 | 5 (3/2) | 554 | — | — | — |
| `eeprom-start-counter/circuit.stc89c52rc.json` |  | 0 (0/0) | 196 | 3 (2/1) | 19 | 5 (3/2) | 423 | — | — | — |
| `eeprom-start-counter/circuit.stm32f030.json` |  | 0 (0/0) | 153 | ERR | — | 4 (2/2) | 531 | — | — | — |
| `guess-the-number/circuit.arduino-mega.json` |  | 0 (0/0) | 6 | 0 (0/0) | 33 | 1 (1/0) | 1656 | — | — | — |
| `guess-the-number/circuit.arduino-nano.json` |  | 0 (0/0) | 10 | 0 (0/0) | 8 | 1 (1/0) | 754 | — | — | — |
| `guess-the-number/circuit.arduino-uno.json` |  | 0 (0/0) | 4 | 0 (0/0) | 8 | 1 (1/0) | 483 | — | — | — |
| `guess-the-number/circuit.atmega168p.json` |  | 0 (0/0) | 8 | 0 (0/0) | 8 | 1 (1/0) | 382 | — | — | — |
| `guess-the-number/circuit.attiny85.json` |  | 0 (0/0) | 2 | 0 (0/0) | 6 | 1 (1/0) | 430 | — | — | — |
| `guess-the-number/circuit.attiny88.json` |  | 0 (0/0) | 4 | 0 (0/0) | 13 | 2 (2/0) | 434 | — | — | — |
| `guess-the-number/circuit.pico.json` |  | 0 (0/0) | 12 | 0 (0/0) | 16 | 1 (1/0) | 361 | — | — | — |
| `guess-the-number/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 39 | 0 (0/0) | 13 | 0 (0/0) | 412 | — | — | — |
| `guess-the-number/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 12 | 0 (0/0) | 26 | 0 (0/0) | 548 | — | — | — |
| `guess-the-number/circuit.stc89c52rc.json` |  | 0 (0/0) | 12 | 0 (0/0) | 9 | 0 (0/0) | 401 | — | — | — |
| `guess-the-number/circuit.stm32f030.json` |  | 0 (0/0) | 6 | 0 (0/0) | 10 | 1 (1/0) | 427 | — | — | — |
| `i2c-scanner/circuit.arduino-mega.json` |  | 0 (0/0) | 255 | ERR | — | 4 (2/2) | 1335 | — | — | — |
| `i2c-scanner/circuit.arduino-nano.json` | 4 | 0 (0/0) | 266 | ERR | — | 3 (2/1) | 694 | — | — | — |
| `i2c-scanner/circuit.arduino-uno.json` |  | 0 (0/0) | 218 | ERR | — | 4 (2/2) | 676 | — | — | — |
| `i2c-scanner/circuit.atmega168p.json` |  | 0 (0/0) | 860 | ERR | — | 4 (2/2) | 679 | — | — | — |
| `i2c-scanner/circuit.attiny85.json` |  | 0 (0/0) | 234 | ERR | — | 3 (2/1) | 566 | — | — | — |
| `i2c-scanner/circuit.attiny88.json` |  | 0 (0/0) | 334 | 6 (3/3) | 11 | 5 (2/3) | 493 | — | — | — |
| `i2c-scanner/circuit.pico.json` |  | 0 (0/0) | 380 | ERR | — | 3 (2/1) | 426 | — | — | — |
| `i2c-scanner/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 498 | 5 (4/1) | 23 | 2 (1/1) | 667 | — | — | — |
| `i2c-scanner/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 491 | 5 (4/1) | 15 | 3 (1/2) | 502 | — | — | — |
| `i2c-scanner/circuit.stc89c52rc.json` |  | 0 (0/0) | 399 | 5 (4/1) | 22 | 2 (1/1) | 605 | — | — | — |
| `i2c-scanner/circuit.stm32f030.json` |  | 0 (0/0) | 455 | ERR | — | 4 (2/2) | 638 | — | — | — |
| `i8086-blink/circuit.json` |  | 5 (5/0) | 5820 | ERR | — | 45 (30/15) | 2388 | — | — | — |
| `idea-generator/circuit.arduino-mega.json` |  | 0 (0/0) | 6 | 0 (0/0) | 17 | 1 (1/0) | 358 | — | — | — |
| `idea-generator/circuit.arduino-nano.json` |  | 0 (0/0) | 5 | 0 (0/0) | 15 | 1 (1/0) | 425 | — | — | — |
| `idea-generator/circuit.arduino-uno.json` |  | 0 (0/0) | 10 | 0 (0/0) | 11 | 1 (1/0) | 476 | — | — | — |
| `idea-generator/circuit.atmega168p.json` |  | 0 (0/0) | 6 | 0 (0/0) | 14 | 1 (1/0) | 729 | — | — | — |
| `idea-generator/circuit.attiny85.json` |  | 0 (0/0) | 8 | 0 (0/0) | 11 | 1 (1/0) | 367 | — | — | — |
| `idea-generator/circuit.attiny88.json` |  | 0 (0/0) | 12 | 0 (0/0) | 15 | 1 (1/0) | 394 | — | — | — |
| `idea-generator/circuit.pico.json` |  | 0 (0/0) | 10 | 0 (0/0) | 13 | 1 (0/1) | 518 | — | — | — |
| `idea-generator/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 11 | 0 (0/0) | 13 | 0 (0/0) | 396 | — | — | — |
| `idea-generator/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 7 | 0 (0/0) | 24 | 0 (0/0) | 461 | — | — | — |
| `idea-generator/circuit.stc89c52rc.json` |  | 0 (0/0) | 12 | 0 (0/0) | 18 | 0 (0/0) | 332 | — | — | — |
| `idea-generator/circuit.stm32f030.json` |  | 0 (0/0) | 9 | 0 (0/0) | 7 | 0 (0/0) | 352 | — | — | — |
| `lab-2bit-adc/circuit.json` |  | 2 (1/1) | 3064 | 23 (20/3) | 27 | 25 (17/8) | 1172 | — | — | — |
| `lab-2bit-dac/circuit.json` | 1 | 0 (0/0) | 1836 | ERR | — | 4 (3/1) | 1142 | — | — | — |
| `lab-555-inside/circuit.json` |  | 0 (0/0) | 867 | 5 (4/1) | 41 | 13 (8/5) | 777 | — | — | — |
| `lab-555-vco/circuit.json` |  | 0 (0/0) | 39 | 6 (3/3) | 39 | 6 (3/3) | 616 | — | — | — |
| `lab-airflow-sensor/circuit.json` |  | 0 (0/0) | 61 | 5 (4/1) | 33 | 10 (7/3) | 1382 | — | — | — |
| `lab-am-detector/circuit.json` |  | 0 (0/0) | 23 | 0 (0/0) | 14 | 0 (0/0) | 553 | — | — | — |
| `lab-am-music/circuit.json` |  | 0 (0/0) | 40 | 2 (0/2) | 16 | 1 (0/1) | 449 | — | — | — |
| `lab-am-transmitter/circuit.json` |  | 1 (1/0) | 3480 | 5 (2/3) | 34 | 11 (7/4) | 975 | — | — | — |
| `lab-amp-horn/circuit.json` | 1 | 0 (0/0) | 127 | 0 (0/0) | 19 | 8 (3/5) | 418 | — | — | — |
| `lab-applause-meter/circuit.json` | 1 | 1 (1/0) | 842 | 0 (0/0) | 17 | 8 (3/5) | 478 | — | — | — |
| `lab-astable-blinker/circuit.json` | 1 | 0 (0/0) | 869 | 7 (2/5) | 28 | 3 (1/2) | 615 | — | — | — |
| `lab-astable-tone/circuit.json` |  | 2 (2/0) | 1994 | 18 (11/7) | 70 | 7 (4/3) | 666 | — | — | — |
| `lab-attenuator-gain/circuit.json` |  | 0 (0/0) | 101 | 13 (8/5) | 26 | 6 (4/2) | 553 | — | — | — |
| `lab-base-current/circuit.json` |  | 0 (0/0) | 561 | 0 (0/0) | 19 | 8 (6/2) | 531 | — | — | — |
| `lab-battery-threshold/circuit.json` | 1 | 0 (0/0) | 1841 | 3 (0/3) | 28 | 9 (7/2) | 641 | — | — | — |
| `lab-beats/circuit.json` |  | 4 (4/0) | 1414 | ERR | — | 21 (15/6) | 1430 | — | — | — |
| `lab-bicolor-polarity/circuit.json` |  | 0 (0/0) | 22 | 1 (1/0) | 13 | 4 (2/2) | 385 | — | — | — |
| `lab-body-hum/circuit.json` |  | 0 (0/0) | 883 | 6 (2/4) | 15 | 6 (4/2) | 485 | — | — | — |
| `lab-break-loop-alarm/circuit.json` |  | 0 (0/0) | 1205 | 3 (2/1) | 31 | 5 (3/2) | 670 | — | — | — |
| `lab-capacitive-level/circuit.json` |  | 0 (0/0) | 732 | ERR | — | 18 (12/6) | 437 | — | — | — |
| `lab-ce-vs-follower/circuit.json` | 1 | 1 (1/0) | 988 | 0 (0/0) | 30 | 5 (4/1) | 490 | — | — | — |
| `lab-charge-pump/circuit.json` |  | 0 (0/0) | 29 | 3 (2/1) | 42 | 9 (8/1) | 854 | — | — | — |
| `lab-coil-compass/circuit.json` |  | 0 (0/0) | 21 | 1 (0/1) | 15 | 1 (1/0) | 575 | — | — | — |
| `lab-coil-pulse/circuit.json` |  | 2 (2/0) | 1209 | 2 (1/1) | 31 | 11 (9/2) | 743 | — | — | — |
| `lab-coin-toss/circuit.json` |  | 1 (1/0) | 1224 | 5 (4/1) | 25 | 12 (6/6) | 634 | — | — | — |
| `lab-colour-pitch/circuit.json` |  | 0 (0/0) | 360 | 5 (5/0) | 21 | 12 (11/1) | 460 | — | — | — |
| `lab-colour-sensor/circuit.json` |  | 0 (0/0) | 666 | 3 (0/3) | 15 | 2 (2/0) | 478 | — | — | — |
| `lab-counter-timer/circuit.json` | 5 | 4 (4/0) | 2418 | ERR | — | 17 (11/6) | 753 | — | — | — |
| `lab-crossfade/circuit.json` |  | 0 (0/0) | 67 | ERR | — | 1 (1/0) | 457 | — | — | — |
| `lab-crystal-set/circuit.json` |  | 0 (0/0) | 15 | 2 (0/2) | 19 | 1 (0/1) | 403 | — | — | — |
| `lab-dawn-radio/circuit.json` |  | 0 (0/0) | 561 | 1 (0/1) | 21 | 5 (2/3) | 534 | — | — | — |
| `lab-delay-off-timer/circuit.json` |  | 1 (1/0) | 122 | 2 (2/0) | 20 | 3 (2/1) | 816 | — | — | — |
| `lab-diff-pair/circuit.json` |  | 1 (1/0) | 322 | 1 (1/0) | 12 | 12 (9/3) | 509 | — | — | — |
| `lab-direction-finder/circuit.json` |  | 0 (0/0) | 7 | 1 (0/1) | 10 | 5 (3/2) | 443 | — | — | — |
| `lab-discrete-monostable/circuit.json` |  | 0 (0/0) | 1134 | 4 (4/0) | 34 | 6 (5/1) | 498 | — | — | — |
| `lab-electronic-fuse/circuit.json` |  | 0 (0/0) | 1532 | 8 (8/0) | 40 | 19 (9/10) | 642 | — | — | — |
| `lab-electroscope/circuit.json` |  | 0 (0/0) | 387 | 1 (1/0) | 14 | 6 (5/1) | 531 | — | — | — |
| `lab-exposure-timer/circuit.json` |  | 0 (0/0) | 16 | 0 (0/0) | 18 | 1 (1/0) | 745 | — | — | — |
| `lab-feedback-howl/circuit.json` |  | 0 (0/0) | 78 | 4 (3/1) | 22 | 3 (3/0) | 551 | — | — | — |
| `lab-fibre-audio/circuit.json` |  | 0 (0/0) | 49 | ERR | — | 4 (2/2) | 492 | — | — | — |
| `lab-fibre-fm/circuit.json` |  | 0 (0/0) | 2387 | ERR | — | 10 (3/7) | 824 | — | — | — |
| `lab-fibre-gap-gauge/circuit.json` |  | 0 (0/0) | 1347 | 4 (3/1) | 14 | 8 (6/2) | 600 | — | — | — |
| `lab-fibre-tone/circuit.json` |  | 0 (0/0) | 33 | 4 (3/1) | 22 | 5 (3/2) | 516 | — | — | — |
| `lab-first-press-wins/circuit.json` |  | 0 (0/0) | 42 | ERR | — | 3 (2/1) | 512 | — | — | — |
| `lab-flicker-fusion/circuit.json` |  | 1 (1/0) | 720 | 7 (5/2) | 29 | 9 (8/1) | 404 | — | — | — |
| `lab-fm-slope/circuit.json` |  | 1 (1/0) | 1015 | 5 (2/3) | 58 | 11 (5/6) | 583 | — | — | — |
| `lab-function-generator/circuit.json` |  | 0 (0/0) | 2545 | ERR | — | 8 (5/3) | 695 | — | — | — |
| `lab-hall-poles/circuit.json` |  | 0 (0/0) | 1378 | ERR | — | 7 (5/2) | 505 | — | — | — |
| `lab-hearing-sweep/circuit.json` |  | 0 (0/0) | 102 | 4 (3/1) | 16 | 10 (9/1) | 321 | — | — | — |
| `lab-heat-alarm/circuit.json` |  | 0 (0/0) | 295 | 3 (3/0) | 23 | 0 (0/0) | 293 | — | — | — |
| `lab-hum-finder/circuit.json` |  | 1 (1/0) | 207 | 7 (5/2) | 16 | 13 (8/5) | 394 | — | — | — |
| `lab-lamp-monitor/circuit.json` |  | 0 (0/0) | 82 | 0 (0/0) | 23 | 1 (1/0) | 342 | — | — | — |
| `lab-lc-oscillator/circuit.json` | 1 | 0 (0/0) | 865 | 2 (1/1) | 16 | 1 (0/1) | 865 | — | — | — |
| `lab-lc-ringing/circuit.json` |  | 0 (0/0) | 17 | 0 (0/0) | 22 | 0 (0/0) | 459 | — | — | — |
| `lab-led-heat-light/circuit.json` |  | 1 (1/0) | 1304 | 7 (0/7) | 14 | 4 (1/3) | 384 | — | — | — |
| `lab-led-light-sensor/circuit.json` | 1 | 0 (0/0) | 764 | 2 (2/0) | 18 | 2 (2/0) | 394 | — | — | — |
| `lab-led-shunt/circuit.json` |  | 0 (0/0) | 28 | 0 (0/0) | 27 | 5 (3/2) | 429 | — | — | — |
| `lab-led-threshold/circuit.json` | 1 | 0 (0/0) | 867 | 2 (1/1) | 25 | 3 (3/0) | 476 | — | — | — |
| `lab-lens-focus/circuit.json` |  | 0 (0/0) | 18 | 0 (0/0) | 10 | 4 (3/1) | 597 | — | — | — |
| `lab-level-crossing/circuit.json` |  | 0 (0/0) | 3274 | ERR | — | 11 (7/4) | 549 | — | — | — |
| `lab-light-guide/circuit.json` |  | 0 (0/0) | 126 | 0 (0/0) | 12 | 0 (0/0) | 349 | — | — | — |
| `lab-light-guitar/circuit.json` |  | 0 (0/0) | 152 | 1 (0/1) | 16 | 5 (3/2) | 295 | — | — | — |
| `lab-light-link/circuit.json` |  | 0 (0/0) | 49 | ERR | — | 11 (7/4) | 642 | — | — | — |
| `lab-light-tone/circuit.json` |  | 0 (0/0) | 32 | 4 (3/1) | 24 | 0 (0/0) | 355 | — | — | — |
| `lab-liquid-level/circuit.json` | 1 | 0 (0/0) | 447 | 3 (0/3) | 20 | 1 (0/1) | 447 | — | — | — |
| `lab-listening-amp/circuit.json` |  | 0 (0/0) | 1148 | 1 (1/0) | 14 | 6 (0/6) | 528 | — | — | — |
| `lab-log-amp/circuit.json` |  | 0 (0/0) | 1393 | 8 (7/1) | 23 | 6 (3/3) | 552 | — | — | — |
| `lab-magnet-drop/circuit.json` |  | 0 (0/0) | 1783 | 6 (4/2) | 36 | 8 (4/4) | 922 | — | — | — |
| `lab-meissner-am/circuit.json` |  | 2 (2/0) | 3554 | 7 (4/3) | 43 | 10 (7/3) | 939 | — | — | — |
| `lab-metal-detector/circuit.json` |  | 6 (6/0) | 1938 | 9 (6/3) | 55 | 8 (4/4) | 1082 | — | — | — |
| `lab-meter-multiplier/circuit.json` |  | 0 (0/0) | 469 | 1 (1/0) | 24 | 5 (2/3) | 520 | — | — | — |
| `lab-meter-shunt/circuit.json` | 1 | 0 (0/0) | 935 | 0 (0/0) | 16 | 1 (0/1) | 387 | — | — | — |
| `lab-mosfet-field/circuit.json` |  | 0 (0/0) | 27 | 1 (0/1) | 13 | 1 (1/0) | 428 | — | — | — |
| `lab-mosfet-memory/circuit.json` |  | 0 (0/0) | 32 | 0 (0/0) | 18 | 0 (0/0) | 524 | — | — | — |
| `lab-motor-speed/circuit.json` | 1 | 1 (1/0) | 2209 | 18 (7/11) | 42 | 14 (8/6) | 1158 | — | — | — |
| `lab-motorboat/circuit.json` | 1 | 1 (1/0) | 3568 | ERR | — | 8 (2/6) | 579 | — | — | — |
| `lab-nand-code-lock/circuit.json` | 5 | 2 (2/0) | 1770 | 22 (22/0) | 39 | 14 (11/3) | 737 | — | — | — |
| `lab-nand-one-shot/circuit.json` |  | 0 (0/0) | 30 | ERR | — | 11 (9/2) | 569 | — | — | — |
| `lab-nand-pips/circuit.json` |  | 0 (0/0) | 844 | ERR | — | 6 (3/3) | 460 | — | — | — |
| `lab-noise-drum/circuit.json` | 1 | 1 (1/0) | 963 | 6 (2/4) | 22 | 8 (2/6) | 622 | — | — | — |
| `lab-noise-hiss/circuit.json` |  | 0 (0/0) | 512 | 3 (2/1) | 30 | 5 (2/3) | 603 | — | — | — |
| `lab-one-transistor-radio/circuit.json` |  | 0 (0/0) | 13 | 0 (0/0) | 17 | 5 (4/1) | 481 | — | — | — |
| `lab-opamp-blinker/circuit.json` |  | 0 (0/0) | 1061 | 3 (3/0) | 16 | 3 (3/0) | 986 | — | — | — |
| `lab-opamp-follower/circuit.json` |  | 0 (0/0) | 58 | 2 (2/0) | 9 | 1 (1/0) | 388 | — | — | — |
| `lab-opamp-gain/circuit.json` |  | 1 (1/0) | 1630 | 15 (14/1) | 29 | 9 (3/6) | 508 | — | — | — |
| `lab-opamp-integrator/circuit.json` |  | 0 (0/0) | 790 | 3 (3/0) | 15 | 3 (2/1) | 400 | — | — | — |
| `lab-optical-bench/circuit.json` |  | 0 (0/0) | 18 | 0 (0/0) | 10 | 4 (3/1) | 331 | — | — | — |
| `lab-phase-shift/circuit.json` |  | 0 (0/0) | 684 | 6 (5/1) | 25 | 5 (4/1) | 418 | — | — | — |
| `lab-pitch-probe/circuit.json` |  | 0 (0/0) | 34 | 3 (3/0) | 46 | 8 (5/3) | 374 | — | — | — |
| `lab-pnp-npn-relax/circuit.json` |  | 0 (0/0) | 1013 | 3 (3/0) | 27 | 7 (5/2) | 570 | — | — | — |
| `lab-power-matching/circuit.json` | 1 | 0 (0/0) | 383 | 0 (0/0) | 22 | 2 (0/2) | 353 | — | — | — |
| `lab-precision-rectifier/circuit.json` |  | 1 (1/0) | 2022 | 6 (2/4) | 27 | 12 (7/5) | 547 | — | — | — |
| `lab-prism-spectrum/circuit.json` |  | 0 (0/0) | 46 | 0 (0/0) | 8 | 4 (3/1) | 402 | — | — | — |
| `lab-push-pull/circuit.json` |  | 2 (0/2) | 1932 | 7 (4/3) | 32 | 13 (5/8) | 894 | — | — | — |
| `lab-radio-loudspeaker/circuit.json` |  | 0 (0/0) | 50 | 1 (0/1) | 27 | 4 (3/1) | 809 | — | — | — |
| `lab-radio-whistle/circuit.json` |  | 0 (0/0) | 515 | ERR | — | 2 (1/1) | 664 | — | — | — |
| `lab-reflex-radio/circuit.json` |  | 1 (1/0) | 808 | ERR | — | 10 (5/5) | 1373 | — | — | — |
| `lab-regen-receiver/circuit.json` |  | 0 (0/0) | 57 | 5 (3/2) | 30 | 7 (6/1) | 733 | — | — | — |
| `lab-ring-relay/circuit.json` |  | 0 (0/0) | 143 | ERR | — | 15 (10/5) | 754 | — | — | — |
| `lab-rtl-gates/circuit.json` |  | 2 (2/0) | 995 | 6 (5/1) | 45 | 14 (8/6) | 746 | — | — | — |
| `lab-schmitt-clap/circuit.json` | 1 | 3 (3/0) | 2341 | ERR | — | 15 (9/6) | 728 | — | — | — |
| `lab-scr-pair/circuit.json` |  | 0 (0/0) | 1058 | 1 (1/0) | 28 | 7 (4/3) | 524 | — | — | — |
| `lab-shunt-gates/circuit.json` |  | 0 (0/0) | 363 | 2 (0/2) | 13 | 4 (3/1) | 502 | — | — | — |
| `lab-siren-blinker/circuit.json` |  | 0 (0/0) | 1385 | ERR | — | 14 (10/4) | 571 | — | — | — |
| `lab-siren-glide/circuit.json` |  | 0 (0/0) | 19 | ERR | — | 7 (3/4) | 443 | — | — | — |
| `lab-solar-cell/circuit.json` |  | 2 (2/0) | 2299 | 2 (0/2) | 33 | 8 (6/2) | 621 | — | — | — |
| `lab-staircase/circuit.json` |  | 0 (0/0) | 2417 | ERR | — | 13 (10/3) | 545 | — | — | — |
| `lab-static-detector/circuit.json` |  | 1 (1/0) | 169 | 0 (0/0) | 11 | 2 (2/0) | 313 | — | — | — |
| `lab-steady-hand/circuit.json` |  | 0 (0/0) | 9 | 0 (0/0) | 21 | 4 (3/1) | 339 | — | — | — |
| `lab-steam-train/circuit.json` |  | 1 (1/0) | 4947 | ERR | — | 10 (4/6) | 732 | — | — | — |
| `lab-struck-note/circuit.json` |  | 0 (0/0) | 32 | 7 (6/1) | 96 | 7 (5/2) | 678 | — | — | — |
| `lab-superregen-fm/circuit.json` |  | 0 (0/0) | 1586 | 8 (3/5) | 29 | 11 (5/6) | 1135 | — | — | — |
| `lab-thermocouple/circuit.json` |  | 0 (0/0) | 338 | ERR | — | 2 (2/0) | 676 | — | — | — |
| `lab-toggle-flip-flop/circuit.json` | 1 | 1 (1/0) | 1762 | 15 (8/7) | 26 | 5 (3/2) | 581 | — | — | — |
| `lab-tone-keys/circuit.json` |  | 0 (0/0) | 8 | ERR | — | 5 (3/2) | 395 | — | — | — |
| `lab-tongue-battery/circuit.json` |  | 0 (0/0) | 27 | 1 (1/0) | 17 | 0 (0/0) | 369 | — | — | — |
| `lab-touch-darlington/circuit.json` | 1 | 1 (1/0) | 385 | 1 (1/0) | 35 | 3 (2/1) | 1604 | — | — | — |
| `lab-touch-off/circuit.json` |  | 0 (0/0) | 387 | 1 (1/0) | 18 | 3 (1/2) | 1262 | — | — | — |
| `lab-touch-paper/circuit.json` | 1 | 0 (0/0) | 755 | 3 (2/1) | 19 | 1 (1/0) | 601 | — | — | — |
| `lab-transistor-curves/circuit.json` |  | 0 (0/0) | 34 | 2 (1/1) | 9 | 5 (5/0) | 509 | — | — | — |
| `lab-transistor-flip-flop/circuit.json` |  | 0 (0/0) | 982 | ERR | — | 3 (1/2) | 556 | — | — | — |
| `lab-transistor-two-diodes/circuit.json` |  | 0 (0/0) | 347 | 0 (0/0) | 22 | 8 (8/0) | 660 | — | — | — |
| `lab-two-band-light-organ/circuit.json` |  | 0 (0/0) | 52 | 7 (5/2) | 27 | 7 (5/2) | 863 | — | — | — |
| `lab-two-led-monostable/circuit.json` |  | 0 (0/0) | 33 | 1 (1/0) | 30 | 8 (4/4) | 738 | — | — | — |
| `lab-v-to-f/circuit.json` |  | 0 (0/0) | 4457 | 17 (14/3) | 41 | 13 (12/1) | 1104 | — | — | — |
| `lab-virtual-ground/circuit.json` |  | 0 (0/0) | 67 | 2 (0/2) | 32 | 2 (0/2) | 1946 | — | — | — |
| `lab-voice-fm/circuit.json` |  | 0 (0/0) | 80 | 4 (3/1) | 45 | 6 (5/1) | 693 | — | — | — |
| `lab-wet-dry-probe/circuit.json` |  | 0 (0/0) | 526 | 1 (1/0) | 23 | 4 (3/1) | 581 | — | — | — |
| `lab-wheatstone-bridge/circuit.json` |  | 0 (0/0) | 26 | 1 (1/0) | 13 | 3 (2/1) | 461 | — | — | — |
| `lab-window-comparator/circuit.json` |  | 0 (0/0) | 38 | ERR | — | 9 (6/3) | 767 | — | — | — |
| `logic-74c922-keypad/circuit.json` |  | 0 (0/0) | 160 | 13 (13/0) | 45 | 11 (9/2) | 983 | — | — | — |
| `mega01-blink/circuit-flat.json` |  | 0 (0/0) | 9 | 0 (0/0) | 10 | 0 (0/0) | 455 | — | — | — |
| `mega01-blink/circuit.json` |  | 0 (0/0) | 14 | 0 (0/0) | 14 | 0 (0/0) | 416 | — | — | — |
| `mega02-adc-print/circuit-flat.json` |  | 0 (0/0) | 9 | 0 (0/0) | 6 | 1 (1/0) | 527 | — | — | — |
| `mega02-adc-print/circuit.json` |  | 0 (0/0) | 10 | 0 (0/0) | 4 | 1 (1/0) | 363 | — | — | — |
| `mega03-port-current/circuit-flat.json` |  | 0 (0/0) | 20 | ERR | — | 11 (7/4) | 790 | — | — | — |
| `mega03-port-current/circuit.json` |  | 0 (0/0) | 35 | ERR | — | 11 (7/4) | 726 | — | — | — |
| `melody-lists/circuit.arduino-mega.json` |  | 0 (0/0) | 5 | 0 (0/0) | 12 | 0 (0/0) | 337 | — | — | — |
| `melody-lists/circuit.arduino-nano.json` |  | 0 (0/0) | 18 | 0 (0/0) | 16 | 2 (2/0) | 334 | — | — | — |
| `melody-lists/circuit.arduino-uno.json` |  | 0 (0/0) | 5 | 0 (0/0) | 13 | 0 (0/0) | 333 | — | — | — |
| `melody-lists/circuit.atmega168p.json` |  | 0 (0/0) | 7 | 0 (0/0) | 20 | 0 (0/0) | 373 | — | — | — |
| `melody-lists/circuit.attiny85.json` |  | 0 (0/0) | 17 | 0 (0/0) | 6 | 2 (2/0) | 342 | — | — | — |
| `melody-lists/circuit.attiny88.json` |  | 0 (0/0) | 13 | 0 (0/0) | 12 | 1 (0/1) | 385 | — | — | — |
| `melody-lists/circuit.pico.json` |  | 0 (0/0) | 18 | 0 (0/0) | 5 | 0 (0/0) | 288 | — | — | — |
| `melody-lists/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 17 | 0 (0/0) | 5 | 0 (0/0) | 433 | — | — | — |
| `melody-lists/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 6 | 0 (0/0) | 11 | 0 (0/0) | 1231 | — | — | — |
| `melody-lists/circuit.stc89c52rc.json` |  | 0 (0/0) | 9 | 0 (0/0) | 16 | 0 (0/0) | 432 | — | — | — |
| `melody-lists/circuit.stm32f030.json` |  | 0 (0/0) | 11 | 0 (0/0) | 14 | 1 (1/0) | 355 | — | — | — |
| `morse-buzzer-message/circuit.arduino-mega.json` |  | 0 (0/0) | 6 | 0 (0/0) | 13 | 0 (0/0) | 356 | — | — | — |
| `morse-buzzer-message/circuit.arduino-nano.json` |  | 0 (0/0) | 5 | 0 (0/0) | 9 | 1 (1/0) | 461 | — | — | — |
| `morse-buzzer-message/circuit.arduino-uno.json` |  | 0 (0/0) | 3 | 0 (0/0) | 21 | 0 (0/0) | 321 | — | — | — |
| `morse-buzzer-message/circuit.atmega168p.json` |  | 0 (0/0) | 3 | 0 (0/0) | 16 | 0 (0/0) | 322 | — | — | — |
| `morse-buzzer-message/circuit.attiny85.json` |  | 0 (0/0) | 3 | 0 (0/0) | 8 | 1 (1/0) | 320 | — | — | — |
| `morse-buzzer-message/circuit.attiny88.json` |  | 0 (0/0) | 7 | 0 (0/0) | 12 | 1 (0/1) | 318 | — | — | — |
| `morse-buzzer-message/circuit.pico.json` |  | 0 (0/0) | 5 | 0 (0/0) | 19 | 1 (1/0) | 293 | — | — | — |
| `morse-buzzer-message/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 21 | 0 (0/0) | 8 | 0 (0/0) | 326 | — | — | — |
| `morse-buzzer-message/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 16 | 0 (0/0) | 12 | 0 (0/0) | 285 | — | — | — |
| `morse-buzzer-message/circuit.stc89c52rc.json` |  | 0 (0/0) | 15 | 0 (0/0) | 14 | 0 (0/0) | 328 | — | — | — |
| `morse-buzzer-message/circuit.stm32f030.json` |  | 0 (0/0) | 5 | 0 (0/0) | 7 | 0 (0/0) | 324 | — | — | — |
| `nano01-blink/circuit-flat.json` |  | 0 (0/0) | 6 | 0 (0/0) | 10 | 0 (0/0) | 320 | — | — | — |
| `nano01-blink/circuit.json` |  | 0 (0/0) | 17 | 0 (0/0) | 8 | 0 (0/0) | 417 | — | — | — |
| `nano02-pot-print/circuit-flat.json` |  | 0 (0/0) | 9 | 0 (0/0) | 6 | 0 (0/0) | 417 | — | — | — |
| `nano02-pot-print/circuit.json` |  | 0 (0/0) | 18 | 0 (0/0) | 5 | 0 (0/0) | 532 | — | — | — |
| `nano03-two-tasks/circuit-flat.json` |  | 0 (0/0) | 8 | 0 (0/0) | 14 | 0 (0/0) | 296 | — | — | — |
| `nano03-two-tasks/circuit.json` |  | 0 (0/0) | 16 | 0 (0/0) | 6 | 0 (0/0) | 348 | — | — | — |
| `pc01-led-resistor/circuit-flat.json` |  | 0 (0/0) | 4 | 0 (0/0) | 5 | 0 (0/0) | 273 | — | — | — |
| `pc01-led-resistor/circuit.json` |  | 0 (0/0) | 5 | 0 (0/0) | 6 | 0 (0/0) | 296 | — | — | — |
| `pc02-voltage-divider/circuit-flat.json` |  | 0 (0/0) | 10 | 0 (0/0) | 13 | 0 (0/0) | 350 | — | — | — |
| `pc02-voltage-divider/circuit.json` |  | 0 (0/0) | 7 | 0 (0/0) | 7 | 0 (0/0) | 344 | — | — | — |
| `pc03-series-resistors/circuit-flat.json` |  | 0 (0/0) | 5 | 0 (0/0) | 14 | 1 (1/0) | 357 | — | — | — |
| `pc03-series-resistors/circuit.json` |  | 0 (0/0) | 5 | 0 (0/0) | 7 | 1 (1/0) | 323 | — | — | — |
| `pc04-parallel-leds/circuit-flat.json` |  | 0 (0/0) | 30 | 0 (0/0) | 11 | 1 (0/1) | 308 | — | — | — |
| `pc04-parallel-leds/circuit.json` |  | 0 (0/0) | 231 | 0 (0/0) | 17 | 1 (0/1) | 319 | — | — | — |
| `pc05-npn-switch/circuit-flat.json` |  | 0 (0/0) | 28 | 1 (0/1) | 13 | 1 (0/1) | 471 | — | — | — |
| `pc05-npn-switch/circuit.json` |  | 0 (0/0) | 9 | 1 (0/1) | 13 | 1 (0/1) | 410 | — | — | — |
| `pc06-rc-charge/circuit-flat.json` |  | 0 (0/0) | 5 | 1 (0/1) | 7 | 0 (0/0) | 337 | — | — | — |
| `pc06-rc-charge/circuit.json` |  | 0 (0/0) | 5 | 1 (0/1) | 16 | 0 (0/0) | 514 | — | — | — |
| `pc07-pot-dimmer/circuit-flat.json` |  | 0 (0/0) | 9 | 0 (0/0) | 8 | 1 (1/0) | 630 | — | — | — |
| `pc07-pot-dimmer/circuit.json` |  | 0 (0/0) | 14 | 0 (0/0) | 8 | 1 (1/0) | 398 | — | — | — |
| `pc08-diode-polarity/circuit-flat.json` |  | 0 (0/0) | 7 | 0 (0/0) | 6 | 0 (0/0) | 359 | — | — | — |
| `pc08-diode-polarity/circuit.json` |  | 0 (0/0) | 10 | 0 (0/0) | 20 | 0 (0/0) | 407 | — | — | — |
| `pc09-direct-led/circuit-flat.json` |  | 0 (0/0) | 10 | 0 (0/0) | 10 | 0 (0/0) | 363 | — | — | — |
| `pc09-direct-led/circuit.json` |  | 0 (0/0) | 11 | 0 (0/0) | 12 | 0 (0/0) | 338 | — | — | — |
| `pc10-direct-series/circuit-flat.json` |  | 0 (0/0) | 17 | 0 (0/0) | 10 | 0 (0/0) | 385 | — | — | — |
| `pc10-direct-series/circuit.json` |  | 0 (0/0) | 9 | 0 (0/0) | 5 | 0 (0/0) | 391 | — | — | — |
| `pc100-555-clock/circuit.json` |  | 0 (0/0) | 27 | ERR | — | 3 (3/0) | 488 | — | — | — |
| `pc101-program-counter/circuit.json` |  | 0 (0/0) | 181 | 0 (0/0) | 18 | 12 (6/6) | 641 | — | — | — |
| `pc102-ram-16x4/circuit.json` |  | 2 (2/0) | 3770 | ERR | — | 38 (22/16) | 1591 | — | — | — |
| `pc103-accumulator/circuit.json` |  | 1 (1/0) | 8922 | 62 (60/2) | 55 | 38 (26/12) | 983 | — | — | — |
| `pc104-ring-counter/circuit.json` |  | 2 (2/0) | 331 | ERR | — | 21 (16/5) | 694 | — | — | — |
| `pc105-instruction-decoder/circuit.json` | 5 | 3 (3/0) | 1465 | ERR | — | 16 (12/4) | 727 | — | — | — |
| `pc106-control-matrix/circuit.json` |  | 5 (5/0) | 8568 | ERR | — | 70 (48/22) | 7000 | — | — | — |
| `pc107-the-bus/circuit.json` |  | 7 (7/0) | 7965 | ERR | — | 29 (12/17) | 1535 | — | — | — |
| `pc108-memory-walker/circuit.json` |  | 6 (6/0) | 6374 | ERR | — | 53 (34/19) | 4430 | — | — | — |
| `pc109-fetch-cycle/circuit.json` |  | 21 (21/0) | 14025 | ERR | — | 82 (49/33) | 7215 | — | — | — |
| `pc11-direct-parallel/circuit-flat.json` |  | 0 (0/0) | 66 | 0 (0/0) | 5 | 1 (0/1) | 389 | — | — | — |
| `pc11-direct-parallel/circuit.json` |  | 0 (0/0) | 49 | 0 (0/0) | 6 | 1 (0/1) | 376 | — | — | — |
| `pc110-the-machine/circuit.json` |  | 48 (48/0) | 29734 | ERR | — | 259 (167/92) | 24382 | — | — | — |
| `pc111-diode-keypad/circuit.json` |  | 1 (1/0) | 2506 | ERR | — | 15 (11/4) | 1911 | — | — | — |
| `pc112-control-rom/circuit.json` |  | 3 (3/0) | 3495 | ERR | — | 66 (38/28) | 4443 | — | — | — |
| `pc113-conditional-jump/circuit.json` |  | 2 (2/0) | 4807 | ERR | — | 88 (49/39) | 3114 | — | — | — |
| `pc114-alu-flags/circuit.json` | 6 | 23 (23/0) | 14599 | ERR | — | 78 (48/30) | 4206 | — | — | — |
| `pc117-microcoded-machine/circuit.json` |  | 49 (49/0) | 30378 | ERR | — | 218 (155/63) | 26810 | — | — | — |
| `pc118-eight-bit-machine/circuit.json` |  | 65 (65/0) | 18627 | ERR | — | 280 (221/59) | 72007 | — | — | — |
| `pc12-direct-divider/circuit-flat.json` |  | 0 (0/0) | 27 | 0 (0/0) | 8 | 0 (0/0) | 251 | — | — | — |
| `pc12-direct-divider/circuit.json` |  | 0 (0/0) | 16 | 0 (0/0) | 13 | 0 (0/0) | 308 | — | — | — |
| `pc13-direct-diode/circuit-flat.json` |  | 0 (0/0) | 10 | 0 (0/0) | 13 | 0 (0/0) | 344 | — | — | — |
| `pc13-direct-diode/circuit.json` |  | 0 (0/0) | 13 | 0 (0/0) | 6 | 0 (0/0) | 325 | — | — | — |
| `pc14-mini-led/circuit-flat.json` |  | 0 (0/0) | 4 | 0 (0/0) | 8 | 0 (0/0) | 285 | — | — | — |
| `pc14-mini-led/circuit.json` |  | 0 (0/0) | 11 | 0 (0/0) | 8 | 0 (0/0) | 439 | — | — | — |
| `pc15-mini-npn/circuit-flat.json` |  | 0 (0/0) | 25 | 1 (0/1) | 11 | 1 (0/1) | 406 | — | — | — |
| `pc15-mini-npn/circuit.json` |  | 0 (0/0) | 18 | 1 (0/1) | 8 | 1 (0/1) | 320 | — | — | — |
| `pc16-mini-rc/circuit-flat.json` |  | 0 (0/0) | 44 | 1 (0/1) | 7 | 0 (0/0) | 280 | — | — | — |
| `pc16-mini-rc/circuit.json` |  | 0 (0/0) | 35 | 1 (0/1) | 15 | 0 (0/0) | 258 | — | — | — |
| `pc17-current-compare/circuit-flat.json` |  | 0 (0/0) | 77 | 2 (0/2) | 16 | 5 (3/2) | 305 | — | — | — |
| `pc17-current-compare/circuit.json` |  | 0 (0/0) | 58 | 2 (0/2) | 11 | 5 (3/2) | 289 | — | — | — |
| `pc18-zener-clamp/circuit-flat.json` |  | 0 (0/0) | 56 | 0 (0/0) | 11 | 1 (0/1) | 272 | — | — | — |
| `pc18-zener-clamp/circuit.json` |  | 0 (0/0) | 13 | 0 (0/0) | 20 | 1 (0/1) | 279 | — | — | — |
| `pc19-buzzer-direct/circuit-flat.json` |  | 0 (0/0) | 9 | 0 (0/0) | 12 | 0 (0/0) | 316 | — | — | — |
| `pc19-buzzer-direct/circuit.json` |  | 0 (0/0) | 6 | 0 (0/0) | 14 | 0 (0/0) | 326 | — | — | — |
| `pc20-rgb-mix/circuit-flat.json` |  | 0 (0/0) | 78 | 2 (0/2) | 7 | 5 (3/2) | 316 | — | — | — |
| `pc20-rgb-mix/circuit.json` |  | 0 (0/0) | 69 | 2 (0/2) | 15 | 5 (3/2) | 274 | — | — | — |
| `pc21-rc-smoothing/circuit-flat.json` |  | 0 (0/0) | 4 | 0 (0/0) | 12 | 0 (0/0) | 306 | — | — | — |
| `pc21-rc-smoothing/circuit.json` |  | 0 (0/0) | 5 | 0 (0/0) | 14 | 0 (0/0) | 275 | — | — | — |
| `pc22-diode-selector/circuit-flat.json` |  | 0 (0/0) | 12 | 1 (1/0) | 12 | 5 (2/3) | 279 | — | — | — |
| `pc22-diode-selector/circuit.json` |  | 0 (0/0) | 19 | 1 (1/0) | 15 | 5 (2/3) | 321 | — | — | — |
| `pc23-transistor-switch/circuit-flat.json` |  | 0 (0/0) | 23 | 0 (0/0) | 19 | 2 (1/1) | 527 | — | — | — |
| `pc23-transistor-switch/circuit.json` |  | 0 (0/0) | 12 | 0 (0/0) | 6 | 2 (1/1) | 371 | — | — | — |
| `pc24-light-gate/circuit-flat.json` |  | 0 (0/0) | 9 | 0 (0/0) | 10 | 0 (0/0) | 293 | — | — | — |
| `pc24-light-gate/circuit.json` |  | 0 (0/0) | 12 | 0 (0/0) | 14 | 0 (0/0) | 287 | — | — | — |
| `pc25-relay-isolator/circuit-flat.json` |  | 0 (0/0) | 18 | 0 (0/0) | 20 | 5 (2/3) | 268 | — | — | — |
| `pc25-relay-isolator/circuit.json` |  | 0 (0/0) | 18 | 0 (0/0) | 9 | 5 (2/3) | 258 | — | — | — |
| `pc26-motor-clamp/circuit-flat.json` |  | 0 (0/0) | 17 | 0 (0/0) | 10 | 1 (1/0) | 265 | — | — | — |
| `pc26-motor-clamp/circuit.json` |  | 0 (0/0) | 6 | 0 (0/0) | 14 | 1 (1/0) | 272 | — | — | — |
| `pc27-timer-pulse/circuit-flat.json` |  | 0 (0/0) | 23 | ERR | — | 1 (1/0) | 307 | — | — | — |
| `pc27-timer-pulse/circuit.json` |  | 0 (0/0) | 28 | ERR | — | 1 (1/0) | 363 | — | — | — |
| `pc28-logic-interlock/circuit-flat.json` |  | 0 (0/0) | 41 | 0 (0/0) | 18 | 3 (2/1) | 283 | — | — | — |
| `pc28-logic-interlock/circuit.json` | 5 | 0 (0/0) | 15 | 0 (0/0) | 10 | 3 (2/1) | 285 | — | — | — |
| `pc29-capacitor-discharge/circuit-flat.json` |  | 0 (0/0) | 12 | 0 (0/0) | 18 | 1 (1/0) | 287 | — | — | — |
| `pc29-capacitor-discharge/circuit.json` |  | 0 (0/0) | 12 | 0 (0/0) | 15 | 1 (1/0) | 308 | — | — | — |
| `pc30-resistor-ladder/circuit-flat.json` |  | 0 (0/0) | 4 | 0 (0/0) | 7 | 0 (0/0) | 423 | — | — | — |
| `pc30-resistor-ladder/circuit.json` |  | 0 (0/0) | 10 | 0 (0/0) | 6 | 0 (0/0) | 315 | — | — | — |
| `pc31-bridge-rectifier/circuit-flat.json` |  | 0 (0/0) | 12 | 0 (0/0) | 9 | 3 (2/1) | 342 | — | — | — |
| `pc31-bridge-rectifier/circuit.json` |  | 0 (0/0) | 13 | 0 (0/0) | 13 | 3 (2/1) | 567 | — | — | — |
| `pc32-pnp-high-side/circuit-flat.json` |  | 0 (0/0) | 33 | 0 (0/0) | 6 | 7 (3/4) | 307 | — | — | — |
| `pc32-pnp-high-side/circuit.json` |  | 0 (0/0) | 10 | 0 (0/0) | 9 | 7 (3/4) | 413 | — | — | — |
| `pc33-thermistor-divider/circuit-flat.json` |  | 0 (0/0) | 4 | 0 (0/0) | 6 | 0 (0/0) | 311 | — | — | — |
| `pc33-thermistor-divider/circuit.json` |  | 0 (0/0) | 4 | 0 (0/0) | 12 | 0 (0/0) | 256 | — | — | — |
| `pc34-polarity-protector/circuit-flat.json` |  | 0 (0/0) | 9 | 0 (0/0) | 8 | 0 (0/0) | 295 | — | — | — |
| `pc34-polarity-protector/circuit.json` |  | 0 (0/0) | 6 | 0 (0/0) | 13 | 0 (0/0) | 292 | — | — | — |
| `pc35-capacitor-bypass/circuit-flat.json` |  | 0 (0/0) | 7 | 0 (0/0) | 6 | 0 (0/0) | 277 | — | — | — |
| `pc35-capacitor-bypass/circuit.json` |  | 0 (0/0) | 4 | 0 (0/0) | 18 | 0 (0/0) | 336 | — | — | — |
| `pc36-series-interlock/circuit-flat.json` |  | 0 (0/0) | 17 | 0 (0/0) | 7 | 1 (1/0) | 328 | — | — | — |
| `pc36-series-interlock/circuit.json` |  | 0 (0/0) | 12 | 0 (0/0) | 9 | 1 (1/0) | 276 | — | — | — |
| `pc37-selectable-reference/circuit-flat.json` |  | 0 (0/0) | 15 | 1 (1/0) | 14 | 1 (0/1) | 334 | — | — | — |
| `pc37-selectable-reference/circuit.json` |  | 0 (0/0) | 14 | 1 (1/0) | 17 | 1 (0/1) | 334 | — | — | — |
| `pc38-relay-changeover/circuit-flat.json` |  | 0 (0/0) | 262 | 0 (0/0) | 16 | 2 (2/0) | 274 | — | — | — |
| `pc38-relay-changeover/circuit.json` |  | 0 (0/0) | 208 | 0 (0/0) | 20 | 2 (2/0) | 320 | — | — | — |
| `pc39-nmos-switch/circuit-flat.json` |  | 0 (0/0) | 25 | 0 (0/0) | 13 | 0 (0/0) | 262 | — | — | — |
| `pc39-nmos-switch/circuit.json` |  | 0 (0/0) | 28 | 0 (0/0) | 11 | 0 (0/0) | 293 | — | — | — |
| `pc40-opamp-threshold/circuit-flat.json` |  | 0 (0/0) | 16 | 0 (0/0) | 10 | 1 (1/0) | 280 | — | — | — |
| `pc40-opamp-threshold/circuit.json` |  | 0 (0/0) | 17 | 0 (0/0) | 16 | 1 (1/0) | 572 | — | — | — |
| `pc41-zener-reference/circuit-flat.json` |  | 0 (0/0) | 15 | 0 (0/0) | 16 | 0 (0/0) | 380 | — | — | — |
| `pc41-zener-reference/circuit.json` |  | 0 (0/0) | 7 | 0 (0/0) | 15 | 0 (0/0) | 274 | — | — | — |
| `pc42-parallel-paths/circuit-flat.json` |  | 0 (0/0) | 4 | 0 (0/0) | 11 | 1 (0/1) | 309 | — | — | — |
| `pc42-parallel-paths/circuit.json` |  | 0 (0/0) | 4 | 0 (0/0) | 12 | 1 (0/1) | 284 | — | — | — |
| `pc43-bleeder-discharge/circuit-flat.json` |  | 0 (0/0) | 5 | 0 (0/0) | 16 | 0 (0/0) | 1018 | — | — | — |
| `pc43-bleeder-discharge/circuit.json` |  | 0 (0/0) | 8 | 0 (0/0) | 4 | 0 (0/0) | 478 | — | — | — |
| `pc44-push-pull-led/circuit-flat.json` |  | 0 (0/0) | 7 | 0 (0/0) | 34 | 1 (0/1) | 452 | — | — | — |
| `pc44-push-pull-led/circuit.json` |  | 0 (0/0) | 7 | 0 (0/0) | 12 | 1 (0/1) | 370 | — | — | — |
| `pc45-nand-test/circuit-flat.json` |  | 0 (0/0) | 13 | 0 (0/0) | 11 | 3 (2/1) | 404 | — | — | — |
| `pc45-nand-test/circuit.json` |  | 0 (0/0) | 24 | 0 (0/0) | 14 | 3 (2/1) | 386 | — | — | — |
| `pc46-xor-selector/circuit-flat.json` |  | 0 (0/0) | 9 | 0 (0/0) | 7 | 7 (7/0) | 432 | — | — | — |
| `pc46-xor-selector/circuit.json` |  | 0 (0/0) | 6 | 0 (0/0) | 16 | 7 (7/0) | 350 | — | — | — |
| `pc47-555-monostable/circuit-flat.json` |  | 0 (0/0) | 13 | 0 (0/0) | 19 | 2 (1/1) | 366 | — | — | — |
| `pc47-555-monostable/circuit.json` |  | 0 (0/0) | 14 | 0 (0/0) | 12 | 2 (1/1) | 358 | — | — | — |
| `pc48-ldr-comparator/circuit-flat.json` |  | 0 (0/0) | 12 | 0 (0/0) | 9 | 3 (2/1) | 394 | — | — | — |
| `pc48-ldr-comparator/circuit.json` |  | 0 (0/0) | 16 | 0 (0/0) | 16 | 3 (2/1) | 423 | — | — | — |
| `pc49-diode-clamp/circuit-flat.json` |  | 0 (0/0) | 7 | 0 (0/0) | 6 | 1 (0/1) | 527 | — | — | — |
| `pc49-diode-clamp/circuit.json` |  | 0 (0/0) | 10 | 0 (0/0) | 11 | 1 (0/1) | 371 | — | — | — |
| `pc50-two-stage-rc/circuit-flat.json` |  | 0 (0/0) | 6 | 0 (0/0) | 15 | 1 (1/0) | 353 | — | — | — |
| `pc50-two-stage-rc/circuit.json` |  | 0 (0/0) | 5 | 0 (0/0) | 20 | 1 (1/0) | 282 | — | — | — |
| `pc51-series-capacitors/circuit-flat.json` |  | 0 (0/0) | 8 | 0 (0/0) | 13 | 0 (0/0) | 242 | — | — | — |
| `pc51-series-capacitors/circuit.json` |  | 0 (0/0) | 6 | 0 (0/0) | 17 | 0 (0/0) | 281 | — | — | — |
| `pc52-inductor-filter/circuit-flat.json` |  | 0 (0/0) | 9 | 0 (0/0) | 7 | 0 (0/0) | 273 | — | — | — |
| `pc52-inductor-filter/circuit.json` |  | 0 (0/0) | 6 | 0 (0/0) | 14 | 0 (0/0) | 301 | — | — | — |
| `pc53-buzzer-switch/circuit-flat.json` |  | 0 (0/0) | 3 | 0 (0/0) | 11 | 0 (0/0) | 303 | — | — | — |
| `pc53-buzzer-switch/circuit.json` |  | 0 (0/0) | 11 | 0 (0/0) | 16 | 0 (0/0) | 280 | — | — | — |
| `pc54-opamp-follower/circuit-flat.json` |  | 0 (0/0) | 10 | 0 (0/0) | 14 | 0 (0/0) | 311 | — | — | — |
| `pc54-opamp-follower/circuit.json` |  | 0 (0/0) | 11 | 0 (0/0) | 6 | 0 (0/0) | 331 | — | — | — |
| `pc55-ntc-indicator/circuit-flat.json` |  | 0 (0/0) | 7 | 0 (0/0) | 7 | 1 (1/0) | 351 | — | — | — |
| `pc55-ntc-indicator/circuit.json` |  | 0 (0/0) | 12 | 0 (0/0) | 10 | 1 (1/0) | 266 | — | — | — |
| `pc56-inductor-freewheel/circuit-flat.json` |  | 0 (0/0) | 14 | 0 (0/0) | 16 | 0 (0/0) | 298 | — | — | — |
| `pc56-inductor-freewheel/circuit.json` |  | 0 (0/0) | 5 | 0 (0/0) | 5 | 0 (0/0) | 544 | — | — | — |
| `pc57-inverter-lamp/circuit-flat.json` |  | 0 (0/0) | 11 | 0 (0/0) | 9 | 0 (0/0) | 475 | — | — | — |
| `pc57-inverter-lamp/circuit.json` |  | 0 (0/0) | 6 | 0 (0/0) | 5 | 0 (0/0) | 351 | — | — | — |
| `pc58-555-audio-pulse/circuit-flat.json` |  | 0 (0/0) | 17 | ERR | — | 5 (4/1) | 375 | — | — | — |
| `pc58-555-audio-pulse/circuit.json` |  | 0 (0/0) | 43 | ERR | — | 5 (4/1) | 383 | — | — | — |
| `pc59-nor-memory/circuit-flat.json` |  | 0 (0/0) | 470 | 3 (1/2) | 11 | 1 (0/1) | 381 | — | — | — |
| `pc59-nor-memory/circuit.json` |  | 0 (0/0) | 519 | 3 (1/2) | 23 | 1 (0/1) | 349 | — | — | — |
| `pc60-night-lamp-hardware/circuit-flat.json` |  | 0 (0/0) | 29 | 0 (0/0) | 13 | 0 (0/0) | 364 | — | — | — |
| `pc60-night-lamp-hardware/circuit.json` |  | 0 (0/0) | 22 | 0 (0/0) | 8 | 0 (0/0) | 325 | — | — | — |
| `pc61-diode-or/circuit-flat.json` |  | 0 (0/0) | 12 | 0 (0/0) | 9 | 0 (0/0) | 303 | — | — | — |
| `pc61-diode-or/circuit.json` |  | 0 (0/0) | 9 | 0 (0/0) | 11 | 0 (0/0) | 309 | — | — | — |
| `pc62-motor-indicator/circuit-flat.json` |  | 0 (0/0) | 11 | 0 (0/0) | 16 | 1 (0/1) | 297 | — | — | — |
| `pc62-motor-indicator/circuit.json` |  | 0 (0/0) | 11 | 0 (0/0) | 19 | 1 (0/1) | 284 | — | — | — |
| `pc63-555-bistabil/circuit.json` |  | 0 (0/0) | 13 | 2 (1/1) | 20 | 8 (5/3) | 281 | — | — | — |
| `pc64-555-retrigger/circuit.json` |  | 0 (0/0) | 6 | 2 (1/1) | 21 | 1 (1/0) | 353 | — | — | — |
| `pc65-555-metronom/circuit.json` |  | 0 (0/0) | 9 | 0 (0/0) | 13 | 3 (3/0) | 284 | — | — | — |
| `pc66-555-langzeit/circuit.json` |  | 0 (0/0) | 6 | 2 (1/1) | 9 | 1 (1/0) | 620 | — | — | — |
| `pc67-555-tongenerator/circuit.json` |  | 0 (0/0) | 24 | 2 (1/1) | 10 | 2 (1/1) | 411 | — | — | — |
| `pc68-555-sirene/circuit.json` |  | 0 (0/0) | 7 | 0 (0/0) | 17 | 2 (1/1) | 341 | — | — | — |
| `pc69-nand-inverter/circuit.json` |  | 0 (0/0) | 3 | 0 (0/0) | 12 | 1 (0/1) | 316 | — | — | — |
| `pc70-schmitt-trigger/circuit.json` |  | 0 (0/0) | 5 | 0 (0/0) | 11 | 1 (1/0) | 229 | — | — | — |
| `pc71-nand-entpreller/circuit.json` |  | 0 (0/0) | 451 | 1 (1/0) | 8 | 4 (2/2) | 493 | — | — | — |
| `pc72-tagschaltung/circuit.json` |  | 0 (0/0) | 14 | 0 (0/0) | 16 | 0 (0/0) | 236 | — | — | — |
| `pc73-nachtschaltung/circuit.json` |  | 0 (0/0) | 16 | 1 (0/1) | 8 | 0 (0/0) | 326 | — | — | — |
| `pc74-ldr-555-blinker/circuit.json` |  | 0 (0/0) | 13 | 0 (0/0) | 28 | 1 (1/0) | 314 | — | — | — |
| `pc75-alarmgeber/circuit.json` |  | 0 (0/0) | 12 | 0 (0/0) | 14 | 3 (2/1) | 281 | — | — | — |
| `pc76-alarmschaltung/circuit.json` |  | 0 (0/0) | 392 | 1 (1/0) | 21 | 2 (2/0) | 287 | — | — | — |
| `pc77-klemmenspannung/circuit.json` |  | 0 (0/0) | 9 | 0 (0/0) | 20 | 0 (0/0) | 295 | — | — | — |
| `pc78-belastete-quelle/circuit.json` |  | 0 (0/0) | 123 | 0 (0/0) | 9 | 2 (1/1) | 381 | — | — | — |
| `pc79-indirekte-strommessung/circuit.json` |  | 0 (0/0) | 10 | 0 (0/0) | 4 | 2 (1/1) | 311 | — | — | — |
| `pc80-quellen-vergleich/circuit.json` |  | 0 (0/0) | 15 | 0 (0/0) | 13 | 6 (0/6) | 297 | — | — | — |
| `pc81-led-lauflicht/circuit.json` |  | 0 (0/0) | 1170 | ERR | — | 25 (21/4) | 1308 | — | — | — |
| `pc82-mini-roulette/circuit.json` |  | 3 (3/0) | 2247 | ERR | — | 28 (17/11) | 1301 | — | — | — |
| `pc83-gluecksrad/circuit.json` | 3 | 4 (4/0) | 1227 | ERR | — | 17 (14/3) | 1054 | — | — | — |
| `pc84-led-herz/circuit.json` |  | 0 (0/0) | 1276 | ERR | — | 8 (7/1) | 545 | — | — | — |
| `pc85-led-lampe-puls/circuit.json` |  | 0 (0/0) | 914 | 2 (1/1) | 14 | 5 (4/1) | 374 | — | — | — |
| `pc86-led-sanduhr/circuit.json` |  | 0 (0/0) | 46 | ERR | — | 14 (9/5) | 726 | — | — | — |
| `pc87-stroboskop/circuit.json` |  | 0 (0/0) | 23 | 1 (1/0) | 23 | 3 (1/2) | 316 | — | — | — |
| `pc88-lichtorgel/circuit.json` |  | 0 (0/0) | 338 | 0 (0/0) | 48 | 13 (11/2) | 728 | — | — | — |
| `pc89-rl-step/circuit.json` |  | 0 (0/0) | 9 | 0 (0/0) | 7 | 0 (0/0) | 335 | — | — | — |
| `pc90-74hc08-and-gate/circuit.json` | 5 | 0 (0/0) | 12 | 2 (2/0) | 14 | 2 (1/1) | 325 | — | — | — |
| `pc91-74hc04-inverter/circuit.json` |  | 0 (0/0) | 7 | 0 (0/0) | 14 | 2 (2/0) | 288 | — | — | — |
| `pc92-and-or-xor-compared/circuit.json` |  | 0 (0/0) | 682 | ERR | — | 16 (13/3) | 554 | — | — | — |
| `pc93-nand-is-universal/circuit.json` | 5 | 2 (2/0) | 201 | 7 (7/0) | 14 | 12 (11/1) | 462 | — | — | — |
| `pc94-half-adder/circuit.json` |  | 0 (0/0) | 410 | ERR | — | 7 (5/2) | 625 | — | — | — |
| `pc95-full-adder/circuit.json` |  | 1 (1/0) | 895 | ERR | — | 7 (5/2) | 592 | — | — | — |
| `pc96-four-bit-adder-74hc283/circuit.json` |  | 8 (8/0) | 595 | ERR | — | 29 (24/5) | 747 | — | — | — |
| `pc97-logic-calculator/circuit.json` |  | 2 (2/0) | 4291 | ERR | — | 54 (48/6) | 1325 | — | — | — |
| `pc98-adder-subtractor/circuit.json` |  | 5 (5/0) | 4109 | ERR | — | 37 (23/14) | 1006 | — | — | — |
| `pc99-bcd-two-digit-calculator/circuit.json` |  | 13 (13/0) | 5261 | ERR | — | 76 (56/20) | 1967 | — | — | — |
| `pico01-blink/circuit-flat.json` |  | 0 (0/0) | 16 | 0 (0/0) | 8 | 0 (0/0) | 465 | — | — | — |
| `pico01-blink/circuit.json` |  | 0 (0/0) | 29 | 0 (0/0) | 6 | 0 (0/0) | 552 | — | — | — |
| `pico02-pot-print/circuit-flat.json` |  | 0 (0/0) | 9 | 0 (0/0) | 7 | 0 (0/0) | 261 | — | — | — |
| `pico02-pot-print/circuit.json` |  | 0 (0/0) | 14 | 0 (0/0) | 5 | 0 (0/0) | 232 | — | — | — |
| `pico03-two-tasks/circuit-flat.json` | 2 | 0 (0/0) | 10 | 0 (0/0) | 12 | 0 (0/0) | 290 | — | — | — |
| `pico03-two-tasks/circuit.json` |  | 0 (0/0) | 20 | 0 (0/0) | 6 | 0 (0/0) | 277 | — | — | — |
| `pico04-button/circuit-flat.json` |  | 0 (0/0) | 15 | 0 (0/0) | 14 | 0 (0/0) | 291 | — | — | — |
| `pico04-button/circuit.json` |  | 0 (0/0) | 15 | 0 (0/0) | 16 | 0 (0/0) | 381 | — | — | — |
| `random-lucky-light/circuit.arduino-mega.json` |  | 0 (0/0) | 9 | 1 (1/0) | 17 | 8 (7/1) | 557 | — | — | — |
| `random-lucky-light/circuit.arduino-nano.json` |  | 0 (0/0) | 26 | 1 (1/0) | 19 | 7 (5/2) | 747 | — | — | — |
| `random-lucky-light/circuit.arduino-uno.json` |  | 0 (0/0) | 11 | 1 (1/0) | 11 | 8 (7/1) | 454 | — | — | — |
| `random-lucky-light/circuit.atmega168p.json` |  | 0 (0/0) | 34 | 1 (1/0) | 20 | 8 (7/1) | 533 | — | — | — |
| `random-lucky-light/circuit.attiny85.json` |  | 0 (0/0) | 5 | 1 (1/0) | 17 | 9 (7/2) | 447 | — | — | — |
| `random-lucky-light/circuit.attiny88.json` |  | 0 (0/0) | 31 | ERR | — | 2 (2/0) | 376 | — | — | — |
| `random-lucky-light/circuit.pico.json` |  | 0 (0/0) | 27 | 1 (1/0) | 29 | 8 (7/1) | 385 | — | — | — |
| `random-lucky-light/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 18 | 3 (1/2) | 25 | 1 (1/0) | 380 | — | — | — |
| `random-lucky-light/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 20 | 3 (1/2) | 30 | 0 (0/0) | 395 | — | — | — |
| `random-lucky-light/circuit.stc89c52rc.json` |  | 0 (0/0) | 18 | 3 (1/2) | 24 | 1 (1/0) | 295 | — | — | — |
| `random-lucky-light/circuit.stm32f030.json` |  | 0 (0/0) | 19 | 1 (1/0) | 11 | 8 (7/1) | 421 | — | — | — |
| `reaction-duel/circuit.arduino-mega.json` |  | 0 (0/0) | 16 | 0 (0/0) | 25 | 5 (3/2) | 431 | — | — | — |
| `reaction-duel/circuit.arduino-nano.json` |  | 0 (0/0) | 13 | 0 (0/0) | 21 | 8 (6/2) | 378 | — | — | — |
| `reaction-duel/circuit.arduino-uno.json` |  | 0 (0/0) | 7 | 0 (0/0) | 15 | 5 (3/2) | 482 | — | — | — |
| `reaction-duel/circuit.atmega168p.json` |  | 0 (0/0) | 15 | 0 (0/0) | 28 | 5 (3/2) | 707 | — | — | — |
| `reaction-duel/circuit.attiny88.json` |  | 0 (0/0) | 33 | ERR | — | 9 (6/3) | 563 | — | — | — |
| `reaction-duel/circuit.pico.json` |  | 0 (0/0) | 12 | 0 (0/0) | 36 | 5 (3/2) | 458 | — | — | — |
| `reaction-duel/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 25 | 0 (0/0) | 23 | 2 (2/0) | 324 | — | — | — |
| `reaction-duel/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 33 | 0 (0/0) | 15 | 0 (0/0) | 368 | — | — | — |
| `reaction-duel/circuit.stc89c52rc.json` |  | 0 (0/0) | 19 | 0 (0/0) | 18 | 2 (2/0) | 362 | — | — | — |
| `reaction-duel/circuit.stm32f030.json` |  | 0 (0/0) | 16 | 0 (0/0) | 31 | 4 (3/1) | 415 | — | — | — |
| `school-intercom-101455/circuit.json` |  | 1 (1/0) | 2419 | ERR | — | 19 (9/10) | 949 | — | — | — |
| `school-led-people-dog-2aa/circuit.json` |  | 0 (0/0) | 19 | 2 (0/2) | 29 | 2 (0/2) | 595 | — | — | — |
| `school-led-people-dog-2nimh/circuit.json` |  | 0 (0/0) | 34 | 2 (0/2) | 32 | 2 (0/2) | 657 | — | — | — |
| `school-led-people-dog-3aa-220/circuit.json` | 3 | 0 (0/0) | 62 | 2 (0/2) | 29 | 2 (0/2) | 873 | — | — | — |
| `school-led-people-dog-3nimh/circuit.json` |  | 0 (0/0) | 26 | 2 (0/2) | 27 | 2 (0/2) | 762 | — | — | — |
| `school-led-people-dog/circuit.json` |  | 0 (0/0) | 40 | 2 (0/2) | 42 | 2 (0/2) | 561 | — | — | — |
| `school-miniorgan-107056/circuit.json` | 1 | 1 (1/0) | 2183 | 11 (4/7) | 55 | 20 (14/6) | 952 | — | — | — |
| `sense-auto-dimmer/circuit.arduino-mega.json` |  | 0 (0/0) | 9 | 0 (0/0) | 17 | 0 (0/0) | 284 | — | — | — |
| `sense-auto-dimmer/circuit.arduino-nano.json` |  | 0 (0/0) | 21 | 0 (0/0) | 16 | 1 (0/1) | 381 | — | — | — |
| `sense-auto-dimmer/circuit.arduino-uno.json` |  | 0 (0/0) | 13 | 0 (0/0) | 10 | 0 (0/0) | 794 | — | — | — |
| `sense-auto-dimmer/circuit.atmega168p.json` |  | 0 (0/0) | 6 | 0 (0/0) | 11 | 0 (0/0) | 534 | — | — | — |
| `sense-auto-dimmer/circuit.attiny85.json` |  | 0 (0/0) | 9 | 0 (0/0) | 12 | 1 (0/1) | 438 | — | — | — |
| `sense-auto-dimmer/circuit.pico.json` |  | 0 (0/0) | 22 | 0 (0/0) | 17 | 1 (0/1) | 315 | — | — | — |
| `sense-auto-dimmer/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 15 | 0 (0/0) | 8 | 0 (0/0) | 362 | — | — | — |
| `sense-auto-dimmer/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 15 | 0 (0/0) | 16 | 0 (0/0) | 389 | — | — | — |
| `sense-auto-dimmer/circuit.stm32f030.json` |  | 0 (0/0) | 11 | 0 (0/0) | 8 | 0 (0/0) | 288 | — | — | — |
| `sense-clap-switch/circuit.arduino-mega.json` |  | 0 (0/0) | 11 | 0 (0/0) | 7 | 2 (2/0) | 296 | — | — | — |
| `sense-clap-switch/circuit.arduino-nano.json` |  | 0 (0/0) | 9 | 0 (0/0) | 15 | 1 (1/0) | 236 | — | — | — |
| `sense-clap-switch/circuit.arduino-uno.json` |  | 0 (0/0) | 7 | 0 (0/0) | 20 | 2 (2/0) | 272 | — | — | — |
| `sense-clap-switch/circuit.atmega168p.json` |  | 0 (0/0) | 6 | 0 (0/0) | 11 | 2 (2/0) | 333 | — | — | — |
| `sense-clap-switch/circuit.attiny85.json` |  | 0 (0/0) | 8 | 0 (0/0) | 13 | 1 (1/0) | 357 | — | — | — |
| `sense-clap-switch/circuit.attiny88.json` |  | 0 (0/0) | 21 | 0 (0/0) | 21 | 4 (4/0) | 282 | — | — | — |
| `sense-clap-switch/circuit.pico.json` |  | 0 (0/0) | 11 | 0 (0/0) | 10 | 1 (1/0) | 257 | — | — | — |
| `sense-clap-switch/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 9 | 1 (1/0) | 8 | 0 (0/0) | 285 | — | — | — |
| `sense-clap-switch/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 25 | 1 (1/0) | 12 | 0 (0/0) | 304 | — | — | — |
| `sense-clap-switch/circuit.stc89c52rc.json` |  | 0 (0/0) | 20 | 1 (1/0) | 10 | 0 (0/0) | 522 | — | — | — |
| `sense-clap-switch/circuit.stm32f030.json` |  | 0 (0/0) | 14 | 0 (0/0) | 12 | 2 (2/0) | 287 | — | — | — |
| `sense-distance-alarm/circuit.arduino-mega.json` |  | 0 (0/0) | 11 | ERR | — | 7 (6/1) | 382 | — | — | — |
| `sense-distance-alarm/circuit.arduino-nano.json` |  | 0 (0/0) | 15 | ERR | — | 7 (6/1) | 336 | — | — | — |
| `sense-distance-alarm/circuit.arduino-uno.json` |  | 0 (0/0) | 15 | ERR | — | 7 (6/1) | 437 | — | — | — |
| `sense-distance-alarm/circuit.atmega168p.json` |  | 0 (0/0) | 8 | ERR | — | 7 (6/1) | 571 | — | — | — |
| `sense-distance-alarm/circuit.attiny88.json` |  | 0 (0/0) | 8 | ERR | — | 8 (8/0) | 525 | — | — | — |
| `sense-distance-alarm/circuit.pico.json` |  | 0 (0/0) | 14 | ERR | — | 9 (8/1) | 651 | — | — | — |
| `sense-distance-alarm/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 20 | 1 (0/1) | 12 | 0 (0/0) | 475 | — | — | — |
| `sense-distance-alarm/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 18 | 0 (0/0) | 28 | 0 (0/0) | 324 | — | — | — |
| `sense-distance-alarm/circuit.stc89c52rc.json` |  | 0 (0/0) | 11 | 1 (0/1) | 22 | 0 (0/0) | 403 | — | — | — |
| `sense-distance-alarm/circuit.stm32f030.json` |  | 0 (0/0) | 16 | ERR | — | 7 (6/1) | 955 | — | — | — |
| `sense-light-barrier/circuit.arduino-mega.json` |  | 0 (0/0) | 13 | 0 (0/0) | 11 | 1 (1/0) | 544 | — | — | — |
| `sense-light-barrier/circuit.arduino-nano.json` |  | 0 (0/0) | 17 | 0 (0/0) | 15 | 1 (1/0) | 563 | — | — | — |
| `sense-light-barrier/circuit.arduino-uno.json` |  | 0 (0/0) | 10 | 0 (0/0) | 19 | 1 (1/0) | 795 | — | — | — |
| `sense-light-barrier/circuit.atmega168p.json` |  | 0 (0/0) | 8 | 0 (0/0) | 12 | 1 (1/0) | 451 | — | — | — |
| `sense-light-barrier/circuit.attiny85.json` |  | 0 (0/0) | 14 | 0 (0/0) | 35 | 1 (1/0) | 431 | — | — | — |
| `sense-light-barrier/circuit.attiny88.json` |  | 0 (0/0) | 8 | 0 (0/0) | 11 | 1 (1/0) | 404 | — | — | — |
| `sense-light-barrier/circuit.pico.json` |  | 0 (0/0) | 20 | 0 (0/0) | 13 | 1 (1/0) | 396 | — | — | — |
| `sense-light-barrier/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 40 | 1 (0/1) | 30 | 0 (0/0) | 1295 | — | — | — |
| `sense-light-barrier/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 10 | 1 (0/1) | 15 | 0 (0/0) | 635 | — | — | — |
| `sense-light-barrier/circuit.stm32f030.json` |  | 0 (0/0) | 5 | 0 (0/0) | 19 | 1 (1/0) | 436 | — | — | — |
| `sense-noise-counter/circuit.arduino-mega.json` |  | 0 (0/0) | 7 | 0 (0/0) | 11 | 6 (5/1) | 504 | — | — | — |
| `sense-noise-counter/circuit.arduino-nano.json` |  | 0 (0/0) | 17 | 0 (0/0) | 12 | 4 (3/1) | 507 | — | — | — |
| `sense-noise-counter/circuit.arduino-uno.json` |  | 0 (0/0) | 11 | 0 (0/0) | 7 | 6 (5/1) | 353 | — | — | — |
| `sense-noise-counter/circuit.atmega168p.json` |  | 0 (0/0) | 10 | 0 (0/0) | 16 | 6 (5/1) | 346 | — | — | — |
| `sense-noise-counter/circuit.attiny85.json` |  | 0 (0/0) | 22 | 0 (0/0) | 20 | 4 (3/1) | 455 | — | — | — |
| `sense-noise-counter/circuit.attiny88.json` |  | 0 (0/0) | 11 | 0 (0/0) | 17 | 6 (6/0) | 458 | — | — | — |
| `sense-noise-counter/circuit.pico.json` |  | 0 (0/0) | 16 | 0 (0/0) | 21 | 4 (3/1) | 362 | — | — | — |
| `sense-noise-counter/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 13 | 2 (2/0) | 17 | 0 (0/0) | 435 | — | — | — |
| `sense-noise-counter/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 16 | 2 (2/0) | 15 | 1 (0/1) | 410 | — | — | — |
| `sense-noise-counter/circuit.stc89c52rc.json` |  | 0 (0/0) | 13 | 2 (2/0) | 14 | 0 (0/0) | 671 | — | — | — |
| `sense-noise-counter/circuit.stm32f030.json` |  | 0 (0/0) | 13 | 0 (0/0) | 24 | 4 (4/0) | 755 | — | — | — |
| `sense-noise-light/circuit.arduino-mega.json` |  | 0 (0/0) | 10 | 0 (0/0) | 18 | 5 (4/1) | 410 | — | — | — |
| `sense-noise-light/circuit.arduino-nano.json` |  | 0 (0/0) | 7 | 0 (0/0) | 27 | 7 (7/0) | 440 | — | — | — |
| `sense-noise-light/circuit.arduino-uno.json` |  | 0 (0/0) | 5 | 0 (0/0) | 25 | 5 (4/1) | 443 | — | — | — |
| `sense-noise-light/circuit.atmega168p.json` |  | 0 (0/0) | 11 | 0 (0/0) | 34 | 5 (4/1) | 442 | — | — | — |
| `sense-noise-light/circuit.attiny85.json` |  | 0 (0/0) | 16 | 0 (0/0) | 12 | 7 (7/0) | 378 | — | — | — |
| `sense-noise-light/circuit.attiny88.json` |  | 0 (0/0) | 19 | 2 (2/0) | 16 | 8 (8/0) | 311 | — | — | — |
| `sense-noise-light/circuit.pico.json` |  | 0 (0/0) | 9 | 0 (0/0) | 19 | 5 (4/1) | 337 | — | — | — |
| `sense-noise-light/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 41 | 2 (2/0) | 18 | 0 (0/0) | 374 | — | — | — |
| `sense-noise-light/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 27 | 2 (2/0) | 19 | 1 (1/0) | 407 | — | — | — |
| `sense-noise-light/circuit.stm32f030.json` |  | 0 (0/0) | 21 | 0 (0/0) | 19 | 8 (7/1) | 346 | — | — | — |
| `sense-pir-alarm/circuit.arduino-mega.json` |  | 0 (0/0) | 10 | 0 (0/0) | 18 | 2 (2/0) | 354 | — | — | — |
| `sense-pir-alarm/circuit.arduino-nano.json` |  | 0 (0/0) | 8 | 0 (0/0) | 10 | 1 (1/0) | 341 | — | — | — |
| `sense-pir-alarm/circuit.arduino-uno.json` |  | 0 (0/0) | 9 | 0 (0/0) | 15 | 2 (2/0) | 571 | — | — | — |
| `sense-pir-alarm/circuit.atmega168p.json` |  | 0 (0/0) | 6 | 0 (0/0) | 27 | 2 (2/0) | 384 | — | — | — |
| `sense-pir-alarm/circuit.attiny85.json` |  | 0 (0/0) | 14 | 0 (0/0) | 18 | 1 (1/0) | 356 | — | — | — |
| `sense-pir-alarm/circuit.attiny88.json` |  | 0 (0/0) | 11 | 0 (0/0) | 20 | 4 (3/1) | 311 | — | — | — |
| `sense-pir-alarm/circuit.pico.json` |  | 0 (0/0) | 12 | 0 (0/0) | 15 | 1 (1/0) | 312 | — | — | — |
| `sense-pir-alarm/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 14 | 1 (1/0) | 14 | 0 (0/0) | 290 | — | — | — |
| `sense-pir-alarm/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 17 | 1 (1/0) | 17 | 1 (1/0) | 310 | — | — | — |
| `sense-pir-alarm/circuit.stc89c52rc.json` |  | 0 (0/0) | 16 | 1 (1/0) | 17 | 0 (0/0) | 266 | — | — | — |
| `sense-pir-alarm/circuit.stm32f030.json` |  | 0 (0/0) | 11 | 0 (0/0) | 12 | 2 (2/0) | 289 | — | — | — |
| `sense-thermometer-1wire/circuit.arduino-mega.json` |  | 0 (0/0) | 11 | ERR | — | 6 (4/2) | 413 | — | — | — |
| `sense-thermometer-1wire/circuit.arduino-nano.json` |  | 0 (0/0) | 9 | ERR | — | 3 (2/1) | 338 | — | — | — |
| `sense-thermometer-1wire/circuit.arduino-uno.json` |  | 0 (0/0) | 17 | ERR | — | 6 (4/2) | 340 | — | — | — |
| `sense-thermometer-1wire/circuit.atmega168p.json` |  | 0 (0/0) | 10 | ERR | — | 6 (4/2) | 402 | — | — | — |
| `sense-thermometer-1wire/circuit.attiny85.json` |  | 0 (0/0) | 13 | ERR | — | 3 (2/1) | 325 | — | — | — |
| `sense-thermometer-1wire/circuit.attiny88.json` |  | 0 (0/0) | 15 | ERR | — | 5 (5/0) | 418 | — | — | — |
| `sense-thermometer-1wire/circuit.pico.json` |  | 0 (0/0) | 16 | ERR | — | 3 (3/0) | 669 | — | — | — |
| `sense-thermometer-1wire/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 19 | 2 (0/2) | 15 | 0 (0/0) | 445 | — | — | — |
| `sense-thermometer-1wire/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 20 | 2 (0/2) | 10 | 0 (0/0) | 377 | — | — | — |
| `sense-thermometer-1wire/circuit.stc89c52rc.json` |  | 0 (0/0) | 33 | 2 (0/2) | 22 | 0 (0/0) | 348 | — | — | — |
| `sense-thermometer-1wire/circuit.stm32f030.json` |  | 0 (0/0) | 13 | ERR | — | 6 (4/2) | 289 | — | — | — |
| `sense-twilight-switch/circuit.arduino-mega.json` |  | 0 (0/0) | 5 | 0 (0/0) | 15 | 0 (0/0) | 318 | — | — | — |
| `sense-twilight-switch/circuit.arduino-nano.json` |  | 0 (0/0) | 8 | 0 (0/0) | 7 | 1 (0/1) | 348 | — | — | — |
| `sense-twilight-switch/circuit.arduino-uno.json` |  | 0 (0/0) | 7 | 0 (0/0) | 7 | 0 (0/0) | 271 | — | — | — |
| `sense-twilight-switch/circuit.atmega168p.json` |  | 0 (0/0) | 8 | 0 (0/0) | 15 | 0 (0/0) | 284 | — | — | — |
| `sense-twilight-switch/circuit.attiny85.json` |  | 0 (0/0) | 7 | 0 (0/0) | 15 | 1 (0/1) | 280 | — | — | — |
| `sense-twilight-switch/circuit.attiny88.json` |  | 0 (0/0) | 12 | 0 (0/0) | 13 | 0 (0/0) | 366 | — | — | — |
| `sense-twilight-switch/circuit.pico.json` |  | 0 (0/0) | 15 | 0 (0/0) | 19 | 1 (0/1) | 388 | — | — | — |
| `sense-twilight-switch/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 15 | 0 (0/0) | 13 | 0 (0/0) | 306 | — | — | — |
| `sense-twilight-switch/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 18 | 0 (0/0) | 7 | 0 (0/0) | 405 | — | — | — |
| `sense-twilight-switch/circuit.stm32f030.json` |  | 0 (0/0) | 10 | 0 (0/0) | 14 | 0 (0/0) | 759 | — | — | — |
| `ttl-clock-module/circuit-flat.json` |  | 0 (0/0) | 927 | 7 (5/2) | 39 | 8 (5/3) | 686 | — | — | — |
| `ttl-clock-module/circuit.json` |  | 0 (0/0) | 869 | 7 (5/2) | 27 | 8 (5/3) | 586 | — | — | — |
| `two-toggle-keys/circuit.arduino-mega.json` |  | 0 (0/0) | 7 | 0 (0/0) | 15 | 3 (2/1) | 548 | — | — | — |
| `two-toggle-keys/circuit.arduino-nano.json` |  | 0 (0/0) | 15 | 0 (0/0) | 16 | 4 (2/2) | 444 | — | — | — |
| `two-toggle-keys/circuit.arduino-uno.json` |  | 0 (0/0) | 13 | 0 (0/0) | 12 | 3 (2/1) | 332 | — | — | — |
| `two-toggle-keys/circuit.atmega168p.json` |  | 0 (0/0) | 7 | 0 (0/0) | 24 | 3 (2/1) | 412 | — | — | — |
| `two-toggle-keys/circuit.attiny85.json` |  | 0 (0/0) | 13 | 0 (0/0) | 19 | 4 (2/2) | 479 | — | — | — |
| `two-toggle-keys/circuit.attiny88.json` |  | 0 (0/0) | 15 | ERR | — | 8 (6/2) | 697 | — | — | — |
| `two-toggle-keys/circuit.pico.json` |  | 0 (0/0) | 10 | 0 (0/0) | 21 | 3 (2/1) | 357 | — | — | — |
| `two-toggle-keys/circuit.stc12c5a60s2.json` |  | 0 (0/0) | 21 | 0 (0/0) | 13 | 2 (2/0) | 291 | — | — | — |
| `two-toggle-keys/circuit.stc15f2k60s2.json` |  | 0 (0/0) | 17 | 0 (0/0) | 10 | 0 (0/0) | 425 | — | — | — |
| `two-toggle-keys/circuit.stc89c52rc.json` |  | 0 (0/0) | 9 | 0 (0/0) | 24 | 2 (2/0) | 581 | — | — | — |
| `two-toggle-keys/circuit.stm32f030.json` |  | 0 (0/0) | 10 | 0 (0/0) | 27 | 3 (2/1) | 485 | — | — | — |
| `z80-bench/circuit-flat.json` |  | 3 (3/0) | 6322 | ERR | — | 42 (18/24) | 2397 | — | — | — |
| `z80-bench/circuit.json` | 6 | 3 (3/0) | 6020 | ERR | — | 42 (18/24) | 1650 | — | — | — |
| `z80-pd-bench/circuit-flat.json` |  | 8 (8/0) | 8341 | ERR | — | 113 (56/57) | 4814 | — | — | — |
| `z80-pd-bench/circuit.json` |  | 8 (8/0) | 8108 | ERR | — | 113 (56/57) | 4263 | — | — | — |

### Totals

| engine | rows | errors | defect-free | defects | structural | convention | ms total | islands | lonePower | brokenPairs | railLabels | autoNames | crossings | textOnCopper | leaderEndNear | textOnText | textOnBody | truncated | gndHigh | vccLow |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| ours | 2547 | 0 | 2432 | 459 | 456 | 3 | 656047 | 170 | 0 | 197 | 2 | 0 | 89 | 1 | 0 | 0 | 0 | 0 | 0 | 0 |
| schematizer | 2547 | 328 | 1683 | 2615 | 2153 | 462 | 30901 | 0 | 0 | 0 | 0 | 0 | 2153 | 345 | 0 | 26 | 91 | 0 | 0 | 0 |
| tscircuit | 2547 | 0 | 906 | 11471 | 8078 | 3393 | 1508744 | 2865 | 9 | 3820 | 39 | 0 | 1393 | 2598 | 147 | 521 | 79 | 0 | 0 | 0 |

### Engine failures (rows with `error`, never skipped)

| circuit | engine | ms | error (first line) |
|---|---|---:|---|
| `08-led-chaser-595/circuit-flat.arduino-mega.json` | schematizer | 36 | schematizer: Switchbox routing failure |
| `08-led-chaser-595/circuit-flat.arduino-nano.json` | schematizer | 58 | schematizer: Switchbox routing failure |
| `08-led-chaser-595/circuit-flat.arduino-uno.json` | schematizer | 62 | schematizer: Switchbox routing failure |
| `08-led-chaser-595/circuit-flat.atmega168p.json` | schematizer | 39 | schematizer: Switchbox routing failure |
| `08-led-chaser-595/circuit-flat.attiny85.json` | schematizer | 33 | schematizer: Switchbox routing failure |
| `08-led-chaser-595/circuit-flat.attiny88.json` | schematizer | 52 | schematizer: Switchbox routing failure |
| `08-led-chaser-595/circuit-flat.pico.json` | schematizer | 35 | schematizer: Switchbox routing failure |
| `08-led-chaser-595/circuit-flat.stc12c5a60s2.json` | schematizer | 38 | schematizer: Switchbox routing failure |
| `08-led-chaser-595/circuit-flat.stc15f2k60s2.json` | schematizer | 46 | schematizer: Switchbox routing failure |
| `08-led-chaser-595/circuit-flat.stc89c52rc.json` | schematizer | 32 | schematizer: Switchbox routing failure |
| `08-led-chaser-595/circuit.arduino-mega.json` | schematizer | 31 | schematizer: Switchbox routing failure |
| `08-led-chaser-595/circuit.arduino-nano.json` | schematizer | 55 | schematizer: Switchbox routing failure |
| `08-led-chaser-595/circuit.arduino-uno.json` | schematizer | 57 | schematizer: Switchbox routing failure |
| `08-led-chaser-595/circuit.atmega168p.json` | schematizer | 35 | schematizer: Switchbox routing failure |
| `08-led-chaser-595/circuit.attiny85.json` | schematizer | 40 | schematizer: Switchbox routing failure |
| `08-led-chaser-595/circuit.attiny88.json` | schematizer | 37 | schematizer: Switchbox routing failure |
| `08-led-chaser-595/circuit.pico.json` | schematizer | 51 | schematizer: Switchbox routing failure |
| `08-led-chaser-595/circuit.stc12c5a60s2.json` | schematizer | 35 | schematizer: Switchbox routing failure |
| `08-led-chaser-595/circuit.stc15f2k60s2.json` | schematizer | 42 | schematizer: Switchbox routing failure |
| `08-led-chaser-595/circuit.stc89c52rc.json` | schematizer | 36 | schematizer: Switchbox routing failure |
| `16-ldr-bargraph/circuit.attiny88.json` | schematizer | 14 | schematizer: Switchbox routing failure |
| `30-multi-led-pattern/circuit-flat.attiny88.json` | schematizer | 17 | schematizer: NET_5 wire runs over pin R_led1.2 of NET_2 |
| `30-multi-led-pattern/circuit.attiny88.json` | schematizer | 13 | schematizer: NET_5 wire runs over pin R_led1.2 of NET_2 |
| `50-7seg-chase/circuit-flat.arduino-mega.json` | schematizer | 32 | schematizer: NET_14 wire runs over pin mega1.3 of NET_5 |
| `50-7seg-chase/circuit-flat.arduino-nano.json` | schematizer | 28 | schematizer: NET_12 wire runs over pin nano1.3 of NET_11 |
| `50-7seg-chase/circuit-flat.arduino-uno.json` | schematizer | 28 | schematizer: NET_14 wire runs over pin uno1.3 of NET_5 |
| `50-7seg-chase/circuit-flat.atmega168p.json` | schematizer | 35 | schematizer: NET_14 wire runs over pin uno1.3 of NET_5 |
| `50-7seg-chase/circuit-flat.attiny88.json` | schematizer | 24 | schematizer: NET_10 wire runs over pin attiny881.3 of NET_11 |
| `50-7seg-chase/circuit-flat.pico.json` | schematizer | 37 | schematizer: NET_13 wire runs over pin pico1.3 of NET_12 |
| `50-7seg-chase/circuit-flat.stc12c5a60s2.json` | schematizer | 36 | schematizer: NET_10 wire runs over pin MCU.3 of NET_11 |
| `50-7seg-chase/circuit.arduino-mega.json` | schematizer | 33 | schematizer: NET_14 wire runs over pin mega1.3 of NET_5 |
| `50-7seg-chase/circuit.arduino-nano.json` | schematizer | 31 | schematizer: NET_12 wire runs over pin nano1.3 of NET_11 |
| `50-7seg-chase/circuit.arduino-uno.json` | schematizer | 33 | schematizer: NET_14 wire runs over pin uno1.3 of NET_5 |
| `50-7seg-chase/circuit.atmega168p.json` | schematizer | 33 | schematizer: NET_14 wire runs over pin uno1.3 of NET_5 |
| `50-7seg-chase/circuit.attiny88.json` | schematizer | 30 | schematizer: NET_10 wire runs over pin attiny881.3 of NET_11 |
| `50-7seg-chase/circuit.pico.json` | schematizer | 41 | schematizer: NET_13 wire runs over pin pico1.3 of NET_12 |
| `50-7seg-chase/circuit.stc12c5a60s2.json` | schematizer | 24 | schematizer: NET_10 wire runs over pin MCU.3 of NET_11 |
| `50-7seg-chase/circuit.stm32f030.json` | schematizer | 32 | schematizer: NET_11 wire runs over pin stm321.3 of NET_1 |
| `51-555-astable/circuit-flat.json` | schematizer | 10 | schematizer: NET_2 wire runs over pin r3.1 of NET_3 |
| `51-555-astable/circuit.json` | schematizer | 13 | schematizer: NET_2 wire runs over pin r3.1 of NET_3 |
| `60-retro-console/circuit-flat.arduino-mega.json` | schematizer | 60 | schematizer: Switchbox routing failure |
| `60-retro-console/circuit-flat.json` | schematizer | 52 | schematizer: Switchbox routing failure |
| `60-retro-console/circuit-flat.stc12c5a60s2.json` | schematizer | 37 | schematizer: Switchbox routing failure |
| `60-retro-console/circuit.arduino-mega.json` | schematizer | 41 | schematizer: Switchbox routing failure |
| `60-retro-console/circuit.json` | schematizer | 49 | schematizer: Switchbox routing failure |
| `60-retro-console/circuit.stc12c5a60s2.json` | schematizer | 61 | schematizer: Switchbox routing failure |
| `61-console-pong/circuit-flat.arduino-mega.json` | schematizer | 43 | schematizer: Switchbox routing failure |
| `61-console-pong/circuit-flat.json` | schematizer | 67 | schematizer: Switchbox routing failure |
| `61-console-pong/circuit-flat.stc12c5a60s2.json` | schematizer | 37 | schematizer: Switchbox routing failure |
| `61-console-pong/circuit.arduino-mega.json` | schematizer | 33 | schematizer: Switchbox routing failure |
| `61-console-pong/circuit.json` | schematizer | 51 | schematizer: Switchbox routing failure |
| `61-console-pong/circuit.stc12c5a60s2.json` | schematizer | 43 | schematizer: Switchbox routing failure |
| `70-calculator-simple/circuit-flat.arduino-mega.json` | schematizer | 93 | schematizer: Global routing failure: NET_9 |
| `70-calculator-simple/circuit-flat.attiny88.json` | schematizer | 125 | schematizer: Global routing failure: NET_9 |
| `70-calculator-simple/circuit-flat.json` | schematizer | 70 | schematizer: Switchbox routing failure |
| `70-calculator-simple/circuit-flat.stc12c5a60s2.json` | schematizer | 109 | schematizer: Global routing failure: NET_7 |
| `70-calculator-simple/circuit-flat.stc15f2k60s2.json` | schematizer | 125 | schematizer: Global routing failure: NET_7 |
| `70-calculator-simple/circuit-flat.stc89c52rc.json` | schematizer | 81 | schematizer: Global routing failure: NET_7 |
| `70-calculator-simple/circuit.arduino-mega.json` | schematizer | 70 | schematizer: Global routing failure: NET_17 |
| `70-calculator-simple/circuit.attiny88.json` | schematizer | 70 | schematizer: Global routing failure: NET_9 |
| `70-calculator-simple/circuit.json` | schematizer | 39 | schematizer: Switchbox routing failure |
| `70-calculator-simple/circuit.stc12c5a60s2.json` | schematizer | 88 | schematizer: Global routing failure: NET_9 |
| `70-calculator-simple/circuit.stc15f2k60s2.json` | schematizer | 84 | schematizer: Global routing failure: NET_4 |
| `70-calculator-simple/circuit.stc89c52rc.json` | schematizer | 85 | schematizer: Global routing failure: NET_9 |
| `70-calculator/circuit-flat.arduino-mega.json` | schematizer | 98 | schematizer: Global routing failure: NET_9 |
| `70-calculator/circuit-flat.attiny88.json` | schematizer | 64 | schematizer: Global routing failure: NET_9 |
| `70-calculator/circuit-flat.json` | schematizer | 72 | schematizer: Switchbox routing failure |
| `70-calculator/circuit-flat.stc12c5a60s2.json` | schematizer | 74 | schematizer: Global routing failure: NET_7 |
| `70-calculator/circuit-flat.stc15f2k60s2.json` | schematizer | 88 | schematizer: Global routing failure: NET_7 |
| `70-calculator/circuit-flat.stc89c52rc.json` | schematizer | 74 | schematizer: Global routing failure: NET_7 |
| `70-calculator/circuit.arduino-mega.json` | schematizer | 82 | schematizer: Global routing failure: NET_17 |
| `70-calculator/circuit.attiny88.json` | schematizer | 70 | schematizer: Global routing failure: NET_9 |
| `70-calculator/circuit.json` | schematizer | 48 | schematizer: Switchbox routing failure |
| `70-calculator/circuit.stc12c5a60s2.json` | schematizer | 82 | schematizer: Global routing failure: NET_9 |
| `70-calculator/circuit.stc15f2k60s2.json` | schematizer | 151 | schematizer: Global routing failure: NET_4 |
| `70-calculator/circuit.stc89c52rc.json` | schematizer | 90 | schematizer: Global routing failure: NET_9 |
| `76-multimeter/circuit-flat.json` | schematizer | 76 | schematizer: Global routing failure: NET_15 |
| `76-multimeter/circuit.json` | schematizer | 67 | schematizer: Global routing failure: NET_15 |
| `77-keypad-keyshow/circuit.json` | schematizer | 53 | schematizer: Switchbox routing failure |
| `77-keypad-keyshow/circuit.stc12c5a60s2.json` | schematizer | 39 | schematizer: Switchbox routing failure |
| `77-keypad-keyshow/circuit.stc15f2k60s2.json` | schematizer | 43 | schematizer: Switchbox routing failure |
| `78-a2-calculator/circuit.json` | schematizer | 67 | schematizer: Switchbox routing failure |
| `arduino-03-analog-in-out-serial/circuit-flat.arduino-nano.json` | schematizer | 20 | schematizer: NET_1 wire runs over pin led1.1 of NET_3 |
| `arduino-03-analog-in-out-serial/circuit-flat.atmega168p.json` | schematizer | 21 | schematizer: NET_1 wire runs over pin led1.1 of NET_3 |
| `arduino-03-analog-in-out-serial/circuit-flat.json` | schematizer | 5 | schematizer: NET_1 wire runs over pin led1.1 of NET_3 |
| `arduino-03-analog-in-out-serial/circuit.arduino-nano.json` | schematizer | 13 | schematizer: NET_1 wire runs over pin led1.1 of NET_3 |
| `arduino-03-analog-input/circuit-flat.arduino-nano.json` | schematizer | 9 | schematizer: NET_1 wire runs over pin led1.1 of NET_3 |
| `arduino-03-analog-input/circuit-flat.atmega168p.json` | schematizer | 14 | schematizer: NET_1 wire runs over pin led1.1 of NET_3 |
| `arduino-03-analog-input/circuit-flat.json` | schematizer | 4 | schematizer: NET_1 wire runs over pin led1.1 of NET_3 |
| `arduino-03-analog-input/circuit.arduino-nano.json` | schematizer | 12 | schematizer: NET_1 wire runs over pin led1.1 of NET_3 |
| `arduino-03-calibration/circuit-flat.arduino-nano.json` | schematizer | 10 | schematizer: NET_1 wire runs over pin led1.1 of NET_3 |
| `arduino-03-calibration/circuit-flat.atmega168p.json` | schematizer | 14 | schematizer: NET_1 wire runs over pin led1.1 of NET_3 |
| `arduino-03-calibration/circuit-flat.json` | schematizer | 21 | schematizer: NET_1 wire runs over pin led1.1 of NET_3 |
| `arduino-03-calibration/circuit-flat.pico.json` | schematizer | 10 | schematizer: NET_1 wire runs over pin led1.1 of NET_4 |
| `arduino-03-calibration/circuit.arduino-nano.json` | schematizer | 7 | schematizer: NET_1 wire runs over pin led1.1 of NET_4 |
| `arduino-03-calibration/circuit.pico.json` | schematizer | 8 | schematizer: NET_1 wire runs over pin led1.1 of NET_4 |
| `arduino-04-dimmer/circuit-flat.arduino-nano.json` | schematizer | 25 | schematizer: NET_1 wire runs over pin led1.1 of NET_3 |
| `arduino-04-dimmer/circuit-flat.atmega168p.json` | schematizer | 10 | schematizer: NET_1 wire runs over pin led1.1 of NET_3 |
| `arduino-04-dimmer/circuit-flat.json` | schematizer | 17 | schematizer: NET_1 wire runs over pin led1.1 of NET_3 |
| `arduino-04-dimmer/circuit.arduino-nano.json` | schematizer | 14 | schematizer: NET_1 wire runs over pin led1.1 of NET_3 |
| `arduino-04-read-ascii-string/circuit-flat.pico.json` | schematizer | 21 | schematizer: Switchbox routing failure |
| `arduino-04-read-ascii-string/circuit.pico.json` | schematizer | 27 | schematizer: Switchbox routing failure |
| `arduino-05-arrays/circuit-flat.attiny88.json` | schematizer | 29 | schematizer: NET_8 wire runs over pin r2.1 of NET_1 |
| `arduino-05-arrays/circuit-flat.json` | schematizer | 21 | schematizer: NET_9 wire runs over pin r2.2 of NET_6 |
| `arduino-05-arrays/circuit.arduino-mega.json` | schematizer | 39 | schematizer: NET_2 wire runs over pin r2.2 of NET_11 |
| `arduino-05-arrays/circuit.atmega168p.json` | schematizer | 25 | schematizer: NET_2 wire runs over pin r2.2 of NET_11 |
| `arduino-05-arrays/circuit.attiny88.json` | schematizer | 29 | schematizer: NET_8 wire runs over pin r2.1 of NET_1 |
| `arduino-05-arrays/circuit.json` | schematizer | 33 | schematizer: NET_2 wire runs over pin r2.2 of NET_11 |
| `arduino-05-arrays/circuit.stm32f030.json` | schematizer | 18 | schematizer: NET_2 wire runs over pin led2.1 of NET_11 |
| `arduino-05-for-loop/circuit-flat.attiny88.json` | schematizer | 26 | schematizer: NET_8 wire runs over pin r2.1 of NET_1 |
| `arduino-05-for-loop/circuit-flat.json` | schematizer | 29 | schematizer: NET_9 wire runs over pin r2.2 of NET_6 |
| `arduino-05-for-loop/circuit.arduino-mega.json` | schematizer | 20 | schematizer: NET_2 wire runs over pin r2.2 of NET_11 |
| `arduino-05-for-loop/circuit.atmega168p.json` | schematizer | 30 | schematizer: NET_2 wire runs over pin r2.2 of NET_11 |
| `arduino-05-for-loop/circuit.attiny88.json` | schematizer | 30 | schematizer: NET_8 wire runs over pin r2.1 of NET_1 |
| `arduino-05-for-loop/circuit.json` | schematizer | 18 | schematizer: NET_2 wire runs over pin r2.2 of NET_11 |
| `arduino-05-for-loop/circuit.stm32f030.json` | schematizer | 30 | schematizer: NET_2 wire runs over pin led2.1 of NET_11 |
| `arduino-05-if-statement/circuit-flat.arduino-nano.json` | schematizer | 17 | schematizer: NET_1 wire runs over pin led1.1 of NET_3 |
| `arduino-05-if-statement/circuit-flat.atmega168p.json` | schematizer | 6 | schematizer: NET_1 wire runs over pin led1.1 of NET_3 |
| `arduino-05-if-statement/circuit-flat.json` | schematizer | 7 | schematizer: NET_1 wire runs over pin led1.1 of NET_3 |
| `arduino-05-if-statement/circuit.arduino-nano.json` | schematizer | 6 | schematizer: NET_1 wire runs over pin led1.1 of NET_3 |
| `arduino-05-switch-case-2/circuit-flat.attiny88.json` | schematizer | 16 | schematizer: NET_8 wire runs over pin r2.1 of NET_1 |
| `arduino-05-switch-case-2/circuit-flat.json` | schematizer | 38 | schematizer: NET_9 wire runs over pin r2.2 of NET_6 |
| `arduino-05-switch-case-2/circuit.arduino-mega.json` | schematizer | 48 | schematizer: NET_2 wire runs over pin r2.2 of NET_11 |
| `arduino-05-switch-case-2/circuit.atmega168p.json` | schematizer | 40 | schematizer: NET_2 wire runs over pin r2.2 of NET_11 |
| `arduino-05-switch-case-2/circuit.attiny88.json` | schematizer | 31 | schematizer: NET_8 wire runs over pin r2.1 of NET_1 |
| `arduino-05-switch-case-2/circuit.json` | schematizer | 25 | schematizer: NET_2 wire runs over pin r2.2 of NET_11 |
| `arduino-05-switch-case-2/circuit.stm32f030.json` | schematizer | 24 | schematizer: NET_2 wire runs over pin led2.1 of NET_11 |
| `arduino-05-while-statement/circuit.attiny85.json` | schematizer | 28 | schematizer: Switchbox routing failure |
| `arduino-06-ping/circuit.attiny88.json` | schematizer | 4 | schematizer: NET_1 wire runs over pin us.4 of NET_2 |
| `arduino-07-bar-graph/circuit-flat.arduino-mega.json` | schematizer | 36 | schematizer: NET_4 wire runs over pin led10.1 of NET_3 |
| `arduino-07-bar-graph/circuit-flat.json` | schematizer | 55 | schematizer: NET_18 wire runs over pin r2.1 of NET_16 |
| `arduino-07-bar-graph/circuit-flat.pico.json` | schematizer | 38 | schematizer: Switchbox routing failure |
| `arduino-07-bar-graph/circuit-flat.stc12c5a60s2.json` | schematizer | 31 | schematizer: NET_12 wire runs over pin led10.1 of NET_10 |
| `arduino-07-bar-graph/circuit-flat.stc15f2k60s2.json` | schematizer | 33 | schematizer: NET_9 wire runs over pin led10.1 of NET_8 |
| `arduino-07-bar-graph/circuit.arduino-mega.json` | schematizer | 45 | schematizer: Switchbox routing failure |
| `arduino-07-bar-graph/circuit.atmega168p.json` | schematizer | 53 | schematizer: Switchbox routing failure |
| `arduino-07-bar-graph/circuit.attiny88.json` | schematizer | 43 | schematizer: NET_16 wire runs over pin led10.1 of NET_9 |
| `arduino-07-bar-graph/circuit.json` | schematizer | 53 | schematizer: NET_13 wire runs over pin r5.1 of NET_14 |
| `arduino-07-bar-graph/circuit.pico.json` | schematizer | 46 | schematizer: Switchbox routing failure |
| `arduino-07-bar-graph/circuit.stc12c5a60s2.json` | schematizer | 49 | schematizer: NET_12 wire runs over pin led10.1 of NET_10 |
| `arduino-07-bar-graph/circuit.stc15f2k60s2.json` | schematizer | 36 | schematizer: NET_9 wire runs over pin led10.1 of NET_8 |
| `arduino-sk-p02-spaceship/circuit.json` | schematizer | 23 | schematizer: NET_7 wire runs over pin led1.1 of NET_5 |
| `arduino-sk-p02-spaceship/circuit.stm32f030.json` | schematizer | 13 | schematizer: NET_7 wire runs over pin led1.1 of NET_5 |
| `arduino-sk-p03-love-o-meter/circuit.attiny88.json` | schematizer | 22 | schematizer: NET_4 wire runs over pin MCU.4 of NET_2 |
| `arduino-sk-p07-keyboard/circuit-flat.json` | schematizer | 14 | schematizer: NET_2 wire runs over pin MCU.4 of NET_3 |
| `arduino-sk-p07-keyboard/circuit-flat.stc12c5a60s2.json` | schematizer | 19 | schematizer: NET_3 wire runs over pin MCU.4 of NET_4 |
| `arduino-sk-p07-keyboard/circuit-flat.stc15f2k60s2.json` | schematizer | 28 | schematizer: NET_4 wire runs over pin MCU.4 of NET_1 |
| `arduino-sk-p07-keyboard/circuit-flat.stc89c52rc.json` | schematizer | 14 | schematizer: NET_3 wire runs over pin MCU.4 of NET_4 |
| `arduino-sk-p07-keyboard/circuit.arduino-mega.json` | schematizer | 20 | schematizer: Switchbox routing failure |
| `arduino-sk-p07-keyboard/circuit.arduino-nano.json` | schematizer | 40 | schematizer: NET_2 wire runs over pin MCU.2 of NET_1 |
| `arduino-sk-p07-keyboard/circuit.arduino-uno.json` | schematizer | 19 | schematizer: NET_2 wire runs over pin MCU.4 of NET_3 |
| `arduino-sk-p07-keyboard/circuit.atmega168p.json` | schematizer | 43 | schematizer: NET_2 wire runs over pin MCU.2 of NET_1 |
| `arduino-sk-p07-keyboard/circuit.attiny88.json` | schematizer | 23 | schematizer: Switchbox routing failure |
| `arduino-sk-p07-keyboard/circuit.json` | schematizer | 14 | schematizer: NET_2 wire runs over pin MCU.4 of NET_3 |
| `arduino-sk-p07-keyboard/circuit.pico.json` | schematizer | 22 | schematizer: NET_2 wire runs over pin MCU.4 of NET_3 |
| `arduino-sk-p07-keyboard/circuit.stc12c5a60s2.json` | schematizer | 18 | schematizer: NET_3 wire runs over pin MCU.4 of NET_4 |
| `arduino-sk-p07-keyboard/circuit.stc15f2k60s2.json` | schematizer | 16 | schematizer: NET_4 wire runs over pin MCU.4 of NET_1 |
| `arduino-sk-p07-keyboard/circuit.stc89c52rc.json` | schematizer | 13 | schematizer: NET_3 wire runs over pin MCU.4 of NET_4 |
| `arduino-sk-p08-hourglass/circuit-flat.arduino-mega.json` | schematizer | 32 | schematizer: NET_13 wire runs over pin R_led2.2 of NET_12 |
| `arduino-sk-p08-hourglass/circuit-flat.arduino-nano.json` | schematizer | 39 | schematizer: NET_11 wire runs over pin R_led2.2 of NET_3 |
| `arduino-sk-p08-hourglass/circuit-flat.atmega168p.json` | schematizer | 39 | schematizer: NET_13 wire runs over pin R_led2.2 of NET_12 |
| `arduino-sk-p08-hourglass/circuit-flat.attiny88.json` | schematizer | 36 | schematizer: Switchbox routing failure |
| `arduino-sk-p08-hourglass/circuit-flat.json` | schematizer | 33 | schematizer: NET_13 wire runs over pin R_led2.2 of NET_12 |
| `arduino-sk-p08-hourglass/circuit-flat.pico.json` | schematizer | 32 | schematizer: NET_12 wire runs over pin R_led2.2 of NET_2 |
| `arduino-sk-p08-hourglass/circuit.arduino-mega.json` | schematizer | 45 | schematizer: NET_13 wire runs over pin R_led2.2 of NET_12 |
| `arduino-sk-p08-hourglass/circuit.arduino-nano.json` | schematizer | 33 | schematizer: NET_11 wire runs over pin R_led2.2 of NET_3 |
| `arduino-sk-p08-hourglass/circuit.atmega168p.json` | schematizer | 35 | schematizer: NET_13 wire runs over pin R_led2.2 of NET_12 |
| `arduino-sk-p08-hourglass/circuit.attiny88.json` | schematizer | 35 | schematizer: Switchbox routing failure |
| `arduino-sk-p08-hourglass/circuit.json` | schematizer | 39 | schematizer: NET_13 wire runs over pin R_led2.2 of NET_12 |
| `arduino-sk-p08-hourglass/circuit.pico.json` | schematizer | 25 | schematizer: NET_12 wire runs over pin R_led2.2 of NET_2 |
| `arduino-sk-p08-hourglass/circuit.stm32f030.json` | schematizer | 33 | schematizer: NET_5 wire runs over pin LED_led2.1 of NET_12 |
| `arduino-sk-p10-zoetrope/circuit-flat.arduino-mega.json` | schematizer | 38 | schematizer: NET_9 wire runs over pin R_PU_btnRev.2 of NET_7 |
| `arduino-sk-p10-zoetrope/circuit-flat.arduino-nano.json` | schematizer | 22 | schematizer: NET_7 wire runs over pin R_PU_btnRev.2 of NET_11 |
| `arduino-sk-p10-zoetrope/circuit-flat.atmega168p.json` | schematizer | 41 | schematizer: NET_9 wire runs over pin R_PU_btnRev.2 of NET_7 |
| `arduino-sk-p10-zoetrope/circuit-flat.json` | schematizer | 44 | schematizer: NET_9 wire runs over pin R_PU_btnRev.2 of NET_7 |
| `arduino-sk-p10-zoetrope/circuit-flat.pico.json` | schematizer | 32 | schematizer: NET_6 wire runs over pin R_PU_btnRev.2 of NET_11 |
| `arduino-sk-p10-zoetrope/circuit-flat.stc12c5a60s2.json` | schematizer | 26 | schematizer: NET_8 wire runs over pin R_PU_btnRev.2 of NET_2 |
| `arduino-sk-p10-zoetrope/circuit-flat.stc15f2k60s2.json` | schematizer | 38 | schematizer: NET_5 wire runs over pin R_PU_btnRev.2 of NET_9 |
| `arduino-sk-p10-zoetrope/circuit.arduino-mega.json` | schematizer | 52 | schematizer: NET_9 wire runs over pin R_PU_btnRev.2 of NET_7 |
| `arduino-sk-p10-zoetrope/circuit.arduino-nano.json` | schematizer | 73 | schematizer: NET_7 wire runs over pin R_PU_btnRev.2 of NET_11 |
| `arduino-sk-p10-zoetrope/circuit.arduino-uno.json` | schematizer | 41 | schematizer: NET_9 wire runs over pin R_PU_btnRev.2 of NET_7 |
| `arduino-sk-p10-zoetrope/circuit.atmega168p.json` | schematizer | 36 | schematizer: NET_9 wire runs over pin R_PU_btnRev.2 of NET_7 |
| `arduino-sk-p10-zoetrope/circuit.json` | schematizer | 34 | schematizer: NET_9 wire runs over pin R_PU_btnRev.2 of NET_7 |
| `arduino-sk-p10-zoetrope/circuit.pico.json` | schematizer | 32 | schematizer: NET_6 wire runs over pin R_PU_btnRev.2 of NET_11 |
| `arduino-sk-p10-zoetrope/circuit.stc12c5a60s2.json` | schematizer | 37 | schematizer: NET_8 wire runs over pin R_PU_btnRev.2 of NET_2 |
| `arduino-sk-p10-zoetrope/circuit.stc15f2k60s2.json` | schematizer | 37 | schematizer: NET_5 wire runs over pin R_PU_btnRev.2 of NET_9 |
| `arduino-sk-p10-zoetrope/circuit.stm32f030.json` | schematizer | 35 | schematizer: NET_12 wire runs over pin R_PU_btnRev.2 of NET_1 |
| `aurora65-workstation/circuit.json` | schematizer | 50 | schematizer: Switchbox routing failure |
| `binary-counter-buttons/circuit.arduino-mega.json` | schematizer | 26 | schematizer: Switchbox routing failure |
| `binary-counter-buttons/circuit.arduino-nano.json` | schematizer | 26 | schematizer: Switchbox routing failure |
| `binary-counter-buttons/circuit.arduino-uno.json` | schematizer | 31 | schematizer: Switchbox routing failure |
| `binary-counter-buttons/circuit.atmega168p.json` | schematizer | 23 | schematizer: Switchbox routing failure |
| `binary-counter-buttons/circuit.attiny88.json` | schematizer | 29 | schematizer: Switchbox routing failure |
| `binary-counter-buttons/circuit.pico.json` | schematizer | 25 | schematizer: Switchbox routing failure |
| `binary-counter-buttons/circuit.stm32f030.json` | schematizer | 26 | schematizer: Switchbox routing failure |
| `blinkenrocket-pendant/circuit-flat.json` | schematizer | 33 | schematizer: Switchbox routing failure |
| `blinkenrocket-pendant/circuit-flat.pico.json` | schematizer | 34 | schematizer: Switchbox routing failure |
| `blinkenrocket-pendant/circuit-flat.stc12c5a60s2.json` | schematizer | 29 | schematizer: Switchbox routing failure |
| `blinkenrocket-pendant/circuit-flat.stc15f2k60s2.json` | schematizer | 35 | schematizer: Switchbox routing failure |
| `blinkenrocket-pendant/circuit-flat.stc89c52rc.json` | schematizer | 30 | schematizer: Switchbox routing failure |
| `blinkenrocket-pendant/circuit.json` | schematizer | 28 | schematizer: Switchbox routing failure |
| `blinkenrocket-pendant/circuit.pico.json` | schematizer | 35 | schematizer: Switchbox routing failure |
| `blinkenrocket-pendant/circuit.stc12c5a60s2.json` | schematizer | 24 | schematizer: Switchbox routing failure |
| `blinkenrocket-pendant/circuit.stc15f2k60s2.json` | schematizer | 32 | schematizer: Switchbox routing failure |
| `blinkenrocket-pendant/circuit.stc89c52rc.json` | schematizer | 39 | schematizer: Switchbox routing failure |
| `board-prechin-a2-learning-board/circuit.json` | schematizer | 213 | schematizer: Switchbox routing failure |
| `clock-ds3231/circuit.arduino-mega.json` | schematizer | 16 | schematizer: NET_2 wire runs over pin R_tick.2 of NET_3 |
| `clock-ds3231/circuit.arduino-nano.json` | schematizer | 12 | schematizer: NET_3 wire runs over pin R_tick.2 of NET_4 |
| `clock-ds3231/circuit.arduino-uno.json` | schematizer | 17 | schematizer: NET_2 wire runs over pin R_tick.2 of NET_3 |
| `clock-ds3231/circuit.atmega168p.json` | schematizer | 18 | schematizer: NET_2 wire runs over pin R_tick.2 of NET_3 |
| `clock-ds3231/circuit.attiny85.json` | schematizer | 10 | schematizer: NET_4 wire runs over pin R_tick.2 of NET_2 |
| `clock-ds3231/circuit.pico.json` | schematizer | 9 | schematizer: NET_4 wire runs over pin R_tick.2 of NET_2 |
| `clock-ds3231/circuit.stm32f030.json` | schematizer | 9 | schematizer: NET_1 wire runs over pin R_tick.2 of NET_4 |
| `dice-pips/circuit.attiny88.json` | schematizer | 23 | schematizer: Switchbox routing failure |
| `disp-bargraph/circuit.attiny88.json` | schematizer | 32 | schematizer: NET_7 wire runs over pin bar1.1 of NET_13 |
| `disp-mono-lcd/circuit.attiny85.json` | schematizer | 6 | schematizer: NET_2 wire runs over pin oled1.4 of NET_1 |
| `disp-mono-lcd/circuit.json` | schematizer | 7 | schematizer: NET_1 wire runs over pin oled1.4 of NET_2 |
| `disp-oled/circuit.attiny85.json` | schematizer | 23 | schematizer: NET_2 wire runs over pin oled1.4 of NET_1 |
| `disp-oled/circuit.json` | schematizer | 7 | schematizer: NET_1 wire runs over pin oled1.4 of NET_2 |
| `disp-sevenseg/circuit.pico.json` | schematizer | 35 | schematizer: Switchbox routing failure |
| `eater6502-bench/circuit-flat.json` | schematizer | 40 | schematizer: Switchbox routing failure |
| `eater6502-bench/circuit.json` | schematizer | 36 | schematizer: Switchbox routing failure |
| `eater6502-blink/circuit-flat.json` | schematizer | 165 | schematizer: Switchbox routing failure |
| `eater6502-blink/circuit.json` | schematizer | 128 | schematizer: Switchbox routing failure |
| `eater6502-contention-bug/circuit-flat.json` | schematizer | 33 | schematizer: Switchbox routing failure |
| `eater6502-contention-bug/circuit.json` | schematizer | 32 | schematizer: Switchbox routing failure |
| `eater6502-full-build/circuit-flat.json` | schematizer | 85 | schematizer: Switchbox routing failure |
| `eater6502-full-build/circuit.json` | schematizer | 126 | schematizer: Switchbox routing failure |
| `eater6502-vdp-hello/circuit-flat.json` | schematizer | 63 | schematizer: Switchbox routing failure |
| `eater6502-vdp-hello/circuit.json` | schematizer | 45 | schematizer: Switchbox routing failure |
| `eeprom-start-counter/circuit.arduino-mega.json` | schematizer | 19 | schematizer: NET_1 wire runs over pin R_lamp.2 of NET_3 |
| `eeprom-start-counter/circuit.arduino-nano.json` | schematizer | 19 | schematizer: NET_3 wire runs over pin R_lamp.2 of NET_4 |
| `eeprom-start-counter/circuit.arduino-uno.json` | schematizer | 15 | schematizer: NET_1 wire runs over pin R_lamp.2 of NET_3 |
| `eeprom-start-counter/circuit.atmega168p.json` | schematizer | 11 | schematizer: NET_1 wire runs over pin R_lamp.2 of NET_3 |
| `eeprom-start-counter/circuit.attiny85.json` | schematizer | 20 | schematizer: NET_1 wire runs over pin R_lamp.2 of NET_4 |
| `eeprom-start-counter/circuit.pico.json` | schematizer | 12 | schematizer: NET_1 wire runs over pin R_lamp.2 of NET_4 |
| `eeprom-start-counter/circuit.stm32f030.json` | schematizer | 15 | schematizer: NET_1 wire runs over pin R_lamp.2 of NET_4 |
| `i2c-scanner/circuit.arduino-mega.json` | schematizer | 12 | schematizer: Switchbox routing failure |
| `i2c-scanner/circuit.arduino-nano.json` | schematizer | 13 | schematizer: Switchbox routing failure |
| `i2c-scanner/circuit.arduino-uno.json` | schematizer | 22 | schematizer: Switchbox routing failure |
| `i2c-scanner/circuit.atmega168p.json` | schematizer | 18 | schematizer: Switchbox routing failure |
| `i2c-scanner/circuit.attiny85.json` | schematizer | 16 | schematizer: Switchbox routing failure |
| `i2c-scanner/circuit.pico.json` | schematizer | 13 | schematizer: Switchbox routing failure |
| `i2c-scanner/circuit.stm32f030.json` | schematizer | 15 | schematizer: Switchbox routing failure |
| `i8086-blink/circuit.json` | schematizer | 86 | schematizer: Switchbox routing failure |
| `lab-2bit-dac/circuit.json` | schematizer | 20 | schematizer: NET_7 wire runs over pin lm324_13.10 of NET_5 |
| `lab-beats/circuit.json` | schematizer | 44 | schematizer: Global routing failure: NET_6 |
| `lab-capacitive-level/circuit.json` | schematizer | 39 | schematizer: NET_1 wire runs over pin cw1.1 of NET_3 |
| `lab-counter-timer/circuit.json` | schematizer | 43 | schematizer: NET_8 wire runs over pin done.1 of NET_12 |
| `lab-crossfade/circuit.json` | schematizer | 27 | schematizer: Switchbox routing failure |
| `lab-fibre-audio/circuit.json` | schematizer | 26 | schematizer: NET_1 wire runs over pin resistor_8.1 of NET_7 |
| `lab-fibre-fm/circuit.json` | schematizer | 24 | schematizer: NET_1 wire runs over pin resistor_9.1 of NET_4 |
| `lab-first-press-wins/circuit.json` | schematizer | 30 | schematizer: Switchbox routing failure |
| `lab-function-generator/circuit.json` | schematizer | 27 | schematizer: Switchbox routing failure |
| `lab-hall-poles/circuit.json` | schematizer | 29 | schematizer: NET_2 wire runs over pin r_n.2 of NET_5 |
| `lab-level-crossing/circuit.json` | schematizer | 27 | schematizer: Switchbox routing failure |
| `lab-light-link/circuit.json` | schematizer | 26 | schematizer: No wire of NET_8 ends on pin r2.1 |
| `lab-motorboat/circuit.json` | schematizer | 46 | schematizer: Switchbox routing failure |
| `lab-nand-one-shot/circuit.json` | schematizer | 24 | schematizer: Switchbox routing failure |
| `lab-nand-pips/circuit.json` | schematizer | 20 | schematizer: Global routing failure: NET_4 |
| `lab-radio-whistle/circuit.json` | schematizer | 24 | schematizer: NET_3 wire runs over pin slide_switch_4.2 of NET_4 |
| `lab-reflex-radio/circuit.json` | schematizer | 35 | schematizer: Switchbox routing failure |
| `lab-ring-relay/circuit.json` | schematizer | 31 | schematizer: NET_8 wire runs over pin capacitor_6.2 of NET_2 |
| `lab-schmitt-clap/circuit.json` | schematizer | 26 | schematizer: NET_5 wire runs over pin led.2 of NET_4 |
| `lab-siren-blinker/circuit.json` | schematizer | 32 | schematizer: NET_6 wire runs over pin resistor_19.1 of NET_9 |
| `lab-siren-glide/circuit.json` | schematizer | 18 | schematizer: NET_1 wire runs over pin c_ctl.1 of NET_3 |
| `lab-staircase/circuit.json` | schematizer | 33 | schematizer: NET_5 wire runs over pin r_led.2 of NET_3 |
| `lab-steam-train/circuit.json` | schematizer | 33 | schematizer: Switchbox routing failure |
| `lab-thermocouple/circuit.json` | schematizer | 10 | schematizer: NET_1 wire runs over pin thermocouple_3.1 of NET_3 |
| `lab-tone-keys/circuit.json` | schematizer | 22 | schematizer: NET_5 wire runs over pin c_ctl.1 of NET_4 |
| `lab-transistor-flip-flop/circuit.json` | schematizer | 17 | schematizer: NET_3 wire runs over pin npn_3.2 of NET_6 |
| `lab-window-comparator/circuit.json` | schematizer | 19 | schematizer: Switchbox routing failure |
| `mega03-port-current/circuit-flat.json` | schematizer | 28 | schematizer: Switchbox routing failure |
| `mega03-port-current/circuit.json` | schematizer | 18 | schematizer: Switchbox routing failure |
| `pc100-555-clock/circuit.json` | schematizer | 21 | schematizer: NET_2 wire runs over pin led_clk.1 of NET_4 |
| `pc102-ram-16x4/circuit.json` | schematizer | 34 | schematizer: Switchbox routing failure |
| `pc104-ring-counter/circuit.json` | schematizer | 24 | schematizer: NET_14 wire runs over pin led_t1.1 of NET_13 |
| `pc105-instruction-decoder/circuit.json` | schematizer | 25 | schematizer: Switchbox routing failure |
| `pc106-control-matrix/circuit.json` | schematizer | 179 | schematizer: Switchbox routing failure |
| `pc107-the-bus/circuit.json` | schematizer | 51 | schematizer: Global routing failure: NET_13 |
| `pc108-memory-walker/circuit.json` | schematizer | 124 | schematizer: Switchbox routing failure |
| `pc109-fetch-cycle/circuit.json` | schematizer | 164 | schematizer: Switchbox routing failure |
| `pc110-the-machine/circuit.json` | schematizer | 647 | schematizer: Global routing failure: NET_72 |
| `pc111-diode-keypad/circuit.json` | schematizer | 117 | schematizer: Switchbox routing failure |
| `pc112-control-rom/circuit.json` | schematizer | 85 | schematizer: Switchbox routing failure |
| `pc113-conditional-jump/circuit.json` | schematizer | 87 | schematizer: Global routing failure: NET_30 |
| `pc114-alu-flags/circuit.json` | schematizer | 178 | schematizer: Switchbox routing failure |
| `pc117-microcoded-machine/circuit.json` | schematizer | 562 | schematizer: Global routing failure: NET_84 |
| `pc118-eight-bit-machine/circuit.json` | schematizer | 1215 | schematizer: Global routing failure: NET_141 |
| `pc27-timer-pulse/circuit-flat.json` | schematizer | 26 | schematizer: NET_2 wire runs over pin rled.1 of NET_4 |
| `pc27-timer-pulse/circuit.json` | schematizer | 15 | schematizer: NET_2 wire runs over pin rled.1 of NET_4 |
| `pc58-555-audio-pulse/circuit-flat.json` | schematizer | 17 | schematizer: NET_2 wire runs over pin r.1 of NET_3 |
| `pc58-555-audio-pulse/circuit.json` | schematizer | 21 | schematizer: NET_2 wire runs over pin r.1 of NET_3 |
| `pc81-led-lauflicht/circuit.json` | schematizer | 65 | schematizer: Switchbox routing failure |
| `pc82-mini-roulette/circuit.json` | schematizer | 66 | schematizer: Switchbox routing failure |
| `pc83-gluecksrad/circuit.json` | schematizer | 55 | schematizer: NET_15 wire runs over pin decade_counter_4.6 of NET_14 |
| `pc84-led-herz/circuit.json` | schematizer | 34 | schematizer: No wire of NET_1 ends on pin led_18.1 |
| `pc86-led-sanduhr/circuit.json` | schematizer | 38 | schematizer: NET_13 wire runs over pin decade_counter_4.6 of NET_12 |
| `pc92-and-or-xor-compared/circuit.json` | schematizer | 22 | schematizer: NET_1 wire runs over pin led_and.1 of NET_5 |
| `pc94-half-adder/circuit.json` | schematizer | 15 | schematizer: NET_1 wire runs over pin led_carry.1 of NET_3 |
| `pc95-full-adder/circuit.json` | schematizer | 15 | schematizer: Switchbox routing failure |
| `pc96-four-bit-adder-74hc283/circuit.json` | schematizer | 44 | schematizer: Switchbox routing failure |
| `pc97-logic-calculator/circuit.json` | schematizer | 44 | schematizer: Switchbox routing failure |
| `pc98-adder-subtractor/circuit.json` | schematizer | 39 | schematizer: Switchbox routing failure |
| `pc99-bcd-two-digit-calculator/circuit.json` | schematizer | 112 | schematizer: Switchbox routing failure |
| `random-lucky-light/circuit.attiny88.json` | schematizer | 28 | schematizer: NET_5 wire runs over pin R_led4.1 of NET_3 |
| `reaction-duel/circuit.attiny88.json` | schematizer | 22 | schematizer: NET_1 wire runs over pin MCU.4 of NET_4 |
| `school-intercom-101455/circuit.json` | schematizer | 69 | schematizer: Switchbox routing failure |
| `sense-distance-alarm/circuit.arduino-mega.json` | schematizer | 14 | schematizer: NET_4 wire runs over pin R_far.2 of NET_6 |
| `sense-distance-alarm/circuit.arduino-nano.json` | schematizer | 25 | schematizer: NET_2 wire runs over pin R_far.2 of NET_5 |
| `sense-distance-alarm/circuit.arduino-uno.json` | schematizer | 14 | schematizer: NET_4 wire runs over pin R_far.2 of NET_6 |
| `sense-distance-alarm/circuit.atmega168p.json` | schematizer | 27 | schematizer: NET_4 wire runs over pin R_far.2 of NET_6 |
| `sense-distance-alarm/circuit.attiny88.json` | schematizer | 26 | schematizer: NET_5 wire runs over pin R_far.2 of NET_6 |
| `sense-distance-alarm/circuit.pico.json` | schematizer | 25 | schematizer: NET_2 wire runs over pin R_far.2 of NET_6 |
| `sense-distance-alarm/circuit.stm32f030.json` | schematizer | 27 | schematizer: NET_2 wire runs over pin R_far.2 of NET_6 |
| `sense-thermometer-1wire/circuit.arduino-mega.json` | schematizer | 19 | schematizer: NET_2 wire runs over pin R_cold.2 of NET_3 |
| `sense-thermometer-1wire/circuit.arduino-nano.json` | schematizer | 9 | schematizer: NET_2 wire runs over pin R_cold.2 of NET_4 |
| `sense-thermometer-1wire/circuit.arduino-uno.json` | schematizer | 11 | schematizer: NET_2 wire runs over pin R_cold.2 of NET_3 |
| `sense-thermometer-1wire/circuit.atmega168p.json` | schematizer | 17 | schematizer: NET_2 wire runs over pin R_cold.2 of NET_3 |
| `sense-thermometer-1wire/circuit.attiny85.json` | schematizer | 23 | schematizer: NET_2 wire runs over pin R_cold.2 of NET_4 |
| `sense-thermometer-1wire/circuit.attiny88.json` | schematizer | 20 | schematizer: NET_2 wire runs over pin LED_warm.1 of NET_5 |
| `sense-thermometer-1wire/circuit.pico.json` | schematizer | 24 | schematizer: NET_1 wire runs over pin R_cold.2 of NET_4 |
| `sense-thermometer-1wire/circuit.stm32f030.json` | schematizer | 10 | schematizer: NET_1 wire runs over pin R_cold.2 of NET_4 |
| `two-toggle-keys/circuit.attiny88.json` | schematizer | 20 | schematizer: NET_1 wire runs over pin MCU.4 of NET_4 |
| `z80-bench/circuit-flat.json` | schematizer | 23 | schematizer: Switchbox routing failure |
| `z80-bench/circuit.json` | schematizer | 37 | schematizer: Switchbox routing failure |
| `z80-pd-bench/circuit-flat.json` | schematizer | 235 | schematizer: Global routing failure: NET_24 |
| `z80-pd-bench/circuit.json` | schematizer | 223 | schematizer: Global routing failure: NET_24 |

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

The three big machines and `z80-bench`: schematizer returned a routing error with the fixed seed/options (recorded as `error` rows in the sample JSONL too), so no schematizer PNG exists for those four. The six goldens are one per stratum (1: 38-npn-switch, 2: 01-blink, 3: disp-sevenseg, 4: 55-oled-hello, 5: pc28-logic-interlock, 6: z80-bench).

## Orientation / vertical-order follow-up

See [`docs/SCHEMATIC-BASELINES-ORIENT.md`](SCHEMATIC-BASELINES-ORIENT.md) for the O3 orientation and vertical-order analysis requested by the Mac review.

## Round 2 — fair baselines (tscircuit, schematizer) + additional engines

Round 1 above is kept unchanged. **Round 1 tscircuit numbers are invalid: untyped input** — every part was a generic `<chip>` and VCC/GND were ordinary `<trace>` chains, so tscircuit's placement never saw real templates or rail nets. Round 2 gives tscircuit real components/named pins/rail nets (and runs its trace solver alone on our placement), gives schematizer two-pin KiCad-style symbols and SKiDL hints, adds a schematizer retry ladder, and adds netlistsvg (analog skin), ASG, NetlistDraw, circuitgen and wirewright. Same scorer (`scripts/schematic-readability.mjs`), same O3 (`scripts/golden-compare.mjs`), same 53-circuit sample, same rule that an engine failure is still a row with `error`. A separate converted-projection guard is described below.

### Tools, exact versions

| engine | version / commit | license | location |
|---|---|---|---|
| schematizer (fair) | 0.3.0 | MIT | `/mnt/volume1/tools/schem-baselines/venv` |
| tscircuit core | 0.0.2548; `@tscircuit/matchpack` 0.0.100; `@tscircuit/schematic-match-adapt` 0.0.22; `@tscircuit/schematic-trace-solver` 0.0.214 | MIT | `/mnt/volume1/tools/schem-baselines/tscircuit/node_modules` |
| netlistsvg | 1.0.2 (`lib/analog.svg`, ELK layered) | MIT | `/mnt/volume1/tools/schem-baselines/netlistsvg/node_modules/netlistsvg` |
| NetlistDraw | core 0.2.3, commit `708c2f43e7c9c8e8f964bb292b4a9c7537cd65fa` (2026-12-20) | MIT (provenance NOTICE) | `/mnt/volume1/tools/schem-baselines/more/NetlistDraw` |
| circuitgen | 1.1.0 (offline `from_netlist`; no LLM provider) | MIT | `/mnt/volume1/tools/schem-baselines/more/circuitgen-venv` |
| wirewright | 0.2.0, commit `9be0ca53493c9659c90cb8608f1dfa8d30650f65` (2026-11-30); `hola-graph` 0.2.0 | MIT | `/mnt/volume1/tools/schem-baselines/more/wirewright`, `wirewright-venv` |
| ASG | 1.1.0 + `bentley-ottmann` 2.3.0, `numpy`, `lark` in its venv; dropped with reason | — | `/mnt/volume1/tools/schem-baselines/asg-venv` |

Out-of-tree tools only; nothing added to this repo's `package.json`. Round-2 adapters live in `scripts/baselines/` (`part-values.mjs`, `to-spice.mjs`, `to-tscircuit-fair.mjs`, `from-tscircuit-fair.mjs`, `tscircuit-fair-worker.mjs`, `to-schematizer-fair.mjs`, `trace-solver-adapter.mjs`, `trace-solver-worker.mjs`, `to-netlistsvg.mjs`, `from-netlistsvg.mjs`, `to-circuitgen.mjs`, `from-circuitgen.mjs`, `circuitgen-worker.py`, `from-netlistdraw.mjs`, `netlistdraw-worker.mjs`, `from-wirewright.mjs`, `guard.mjs`, `run-round2.mjs`, `summarize-round2.mjs`, `render-round2-contact.mjs`, `make-round2-report.mjs`). Outputs: `/mnt/storage/schem-baselines/jsonl/round2-sample.jsonl`, `round2-schematizer-stages.jsonl`, `round2-sample-summary.json`, `/mnt/storage/schem-baselines/ROUND2.md`, `round2-contact-sheet.png`, native work in `/mnt/storage/schem-baselines/work-r2/`.

### Exact input per engine / mode

#### Common exact values and pin conventions (`part-values.mjs`)
- Every adapter reads the source circuit's real `params`, not fixed placeholders: resistor `ohms` (e.g. `r1=470`, `rb1=10000`), capacitor/polarized_cap `farads`, inductor `henrys`/`henries`, vsource/battery `volts`, diode/LED `vf`/`color`, potentiometer `ohms`, transistor `beta`. Only absent params get a documented fallback (`R=1k`, `C=1u`, `L=1mH`, `V=5`, `LED=red`).
- Two-terminal `button`/`switch`: SPICE uses an ideal 2-terminal `R` card with value `0` (mapping sidecar keeps original kind/pins, so the engine draws a resistor placeholder); circuitgen uses its built-in `switch`; tscircuit uses `pushbutton`/`switch`. Other multi-pin switches (DIP, slide) stay generic named-pin boxes/subcircuits; potentiometers keep all three named pins `a,b,wiper`.
- Transistors with base/collector/emitter names (`npn`, `pnp`, `tip120`) are emitted as `Q` cards in **C B E** order by pin name and mapped by name in every adapter; LEDs/diodes are `D` cards in **anode, cathode** order by pin name. NetlistDraw's hierarchy-block scene omits power-named block pins (`supplyNets` not rendered) — recorded as an engine limitation, not hidden.

#### schematizer-fair (`schematizer-fair:fair-retry`)
- `skidl-generic-netlist` v1; KiCad Device:R-style symbols for two-pin parts (body 2.032 × 5.08 mm, pins (0, ±3.81 mm), length 1.27 mm, top angle 270 / bottom 90); generic labelled boxes for multi-pin parts; SKiDL component/net keys (`symtx`, `orientation_locked`, `fields`, `stub`, `stub_explicit`, `netio`, `implicit`, `attrs`); component `value` carries the displayed exact value.
- CLI `schematizer netlist.json -t kicad9 -f kicad -o out --top-name circuit --no-progress --seed S --tries T [--auto-stub]`. Retry ladder: stage 0 `seed=1 tries=1`; 1 `seed=1 tries=8`; 2 `seeds=2,3,4,5 tries=1`; 3 `auto-stub seed=1 tries=1`; 4 `auto-stub seed=1 tries=4`. A circuit errors only after all stages fail. The winning options are rerun with `-f svg` to produce the engine SVG for the guard.

#### tscircuit-fair (`tscircuit-fair:{default,match-adapt,grid,flex,relative}`)
- Real `<resistor resistance>`, `<capacitor capacitance [polarized]>`, `<led>`, `<diode [variant=zener]>`, `<transistor type=npn|pnp>`, `<pushbutton>`, `<switch>`, `<potentiometer maxResistance pinVariant=three_pin>`, `<battery voltage>`, `<voltagesource voltage>`, `<inductor inductance>` with exact values; other parts/MCUs use `<chip pinLabels>` in our pin order. Pins map by name (anode/cathode, collector/base/emitter, pos/neg, a/b/wiper).
- Supply ports become `net.GND` / `net.VCC` / `net.V5` / ... (one trace from each supply pin to the net); non-supply nets with ≥2 pins use a sorted `<Trace>` chain. Board props: `default {}` (core 0.0.2548 resolves to match-adapt); `match-adapt {schLayout:{matchAdapt:true}}`; `grid {schLayout:{grid:true}}`; `flex {schLayout:{flex:true}}`; `relative {schLayout:{layoutMode:'relative'}}`. Top-level `layoutMode:'grid'|'flex'|'match-adapt'` is ignored by 0.0.2548. Output is circuit-json converted by `from-tscircuit-fair.mjs`; circuit-to-svg makes the engine SVG for the guard.

#### tscircuit trace solver alone (`tscircuit-trace-solver:our-placement`)
- Chips are OUR fixed projection symbols/pins (36×28 px or 52 px generic box, positions ÷90 to solver units). Every 2-pin non-supply net is a `directConnection`; every multi-pin net and supply-port net is a `netConnection` (ground `isGround:true`); orientations follow core (ground `y-`, power `y+`, unnamed signal nets all directions). Output `solver.netLabelToTraceSolver.getOutput()` converted with core's label-skip/rail rules. `solver-output.json` doubles as the guard's native wire geometry (the solver itself has no full schematic SVG).

#### netlistsvg (`netlistsvg:analog`)
- Yosys JSON with analog skin symbols (`r_v`, `c_v`, `l_v`, `d_v`, `d_led_v`, `v`, `i`, `q_npn`, `q_pnp`, and `generic` boxes for multi-pin parts/MCUs), exact value attributes, one `vcc`/`gnd` cell per supply label; rendered by `netlistsvg.render(lib/analog.svg, json)` (ELK layered DOWN). `from-netlistsvg.mjs` parses the rendered SVG and maps bits back through the deterministic plan; scale 0.9 px/unit.

#### ASG (`asg:xschem`) — dropped with reason
- `pip install asg` gave 1.1.0 with empty Requires; importing failed on `bentley_ottmann`, then `numpy`, then `lark`. Those were installed (`bentley-ottmann 2.3.0`, latest `numpy`, `lark`); the CLI starts but fails even on a minimal `.spc` with `ValueError: too many values to unpack (expected 2)` in `asg.generation.constraint_asg`. Its SPICE grammar also lacks `.model`, `V`, `I`, `switch` cards used by our netlists. ASG is dropped with this reason (no ASG source patch); every ASG sample row is that error row.

#### NetlistDraw (`netlistdraw:auto`, `netlistdraw:elk`)
- Shared SPICE (`to-spice.mjs`): exact `R/C/L/V/I` values; `.model DMOD/ZENERMOD/LEDMOD D(IS=1e-14)`, `.model QNPN NPN` / `QPNP PNP`; C-B-E Q and anode-cathode D pin order; 0-ohm R for 2-pin buttons/switches; X subckt instance + empty `.subckt` declaration with named pins for every other part. `generateSchematic(text,{format:'spice',layout:{engine:'auto'|'elk',rails:'auto'},output:{format:'svg'}})`. `auto` tries semantic layout (including hierarchy blocks) then ELK; `elk` forces ELK layered fallbacks. `from-netlistdraw.mjs` uses the scene's own wire net ids (direct name→our net map), positions/pins/template orientation, power nodes→port labels; scale 0.9 px/unit. Engine SVG is the guard reference.

#### circuitgen (`circuitgen:plain`, `circuitgen:optimize`)
- Offline `{components:[{id,type,value,pins?}], nets:[{name,pins}]}` with exact values (`part-values.mjs`), IDs/pins sanitized to circuitgen limits, builtin types (`resistor`, `capacitor`, `inductor`, `diode`, `led`, `switch`, `battery`, `dc_source`, `npn`, `pnp`) omit `pins` when default so its classic two-terminal path accepts them; other parts use `bw_<kind>` custom boxes with explicit pins. `from_netlist(raw, output=None, optimize=False|True)`. Rendered output takes either the classic `engine.py` network layout (23 px grid) or the general router (`placement.py`/`routing.py`, 24 px grid; `optimize=True` widens candidates/`choose_better_layout`). `from-circuitgen.mjs` parses both SVG forms (and pin maps through the plan); SVG is the guard reference.

#### wirewright (`wirewright:hola`)
- Shared SPICE; CLI `wirewright render circuit.sp -o circuit.asc --placer hola` (default `--rails clustered`; no `--use-patterns`). Wirewright 0.2.0 is pre-alpha: parser supports R/C/L/D/Q/V/I/M/S/B/E and opamp/opamp2 subcircuits, and has no generic multi-pin symbol (X subckt bodies are inlined; our IC/MCU/pot/DIP bodies are empty so those parts are dropped). We score only circuits where **every** source part was rendered; otherwise the row is `unsupported-kind: rendered k/n symbols; dropped ...` (which names the dropped parts). `from-wirewright.mjs` parses SYMBOL/SYMATTR/WIRE/FLAG from `.asc` using wirewright's built-in pin offsets/orientations, scale 18/16 px per LTspice grid unit; `.asc` WIRE segments are the guard reference.

### Conversion guard
- `guard.mjs` re-renders every converted `projection.json` with OUR schematic SVG renderer (`renderProjectionSvg` in `src/model/schematic-svg.js`), extracts the rendered wire layer, extracts the engine's own native wire geometry (schematizer teal `#008484` lines; tscircuit `sch-trace-path` paths through circuit-to-svg's transform; trace-solver tracPaths; NetlistDraw 1.3-width polylines; circuitgen `path.wire` / legacy `line.wire`; netlistsvg `line.net_N`; wirewright `WIRE` lines), fits scale/translation and x/y sign (handles tscircuit's y-up circuit coords versus y-down SVG), and requires >= 0.90 wire-segment coverage in BOTH directions at 1.5 px tolerance. Guard failures are `convertError` rows and are never scored; guard pass rate is reported per engine/mode in `ROUND2.md`.
- Timeouts: 120 s per engine job (schematizer per attempt, each tsc mode, trace solver, NetlistDraw mode, netlistsvg render); 45 s per circuitgen mode and 45 s per wirewright render. Timeouts are `error` rows. Every row has `engine`, `mode`, `ms`, and either `guard`+metrics+`matchScore` or `error`/`convertError`.

### Addendum observations — NetlistDraw benchmarks / AMSchem
- `benchmarks/gallery/svg-metrics.mjs` measures crossings, visible wire length, component overlaps, label overlaps, labels touching wires and explicit/dashed bulk routes, alongside electrical-preservation checks; its Gallery references are downloaded CC0-1.0 projects, not AMSchem.
- `examples/amschem/` contains 10 AMSchem Core40 **source Spectre netlists** from `AMSchem-core40-dataset.zip`. The archive has no separate license/attribution manifest; NetlistDraw attributes them to AMSchem and notes they are not relicensed by NetlistDraw's MIT license (consult amschem.com benchmark terms). We did not copy any into this repo. `examples/amschem/canvas-demo/*.icproj.json` are NetlistDraw's own Analog Canvas exports for import/export demos, **not human-drawn reference schematics**; no human-drawn AMSchem references ship in the NetlistDraw checkout, so no extra golden source was added.

### Round-2 sample results

Full report: `/mnt/storage/schem-baselines/ROUND2.md`; contact sheet: `/mnt/storage/schem-baselines/round2-contact-sheet.png`.

Reproduce: `node scripts/baselines/run-round2.mjs --sample --timeout 120000 --cg-timeout 45000 --ww-timeout 45000 --out /mnt/storage/schem-baselines/jsonl/round2-sample.jsonl --work /mnt/storage/schem-baselines/work-r2`, then `node scripts/baselines/summarize-round2.mjs`, `node scripts/baselines/make-round2-report.mjs`, `node scripts/baselines/render-round2-contact.mjs`.

### Round 2 aggregate sample table (all 53 circuits)

Defects are `mean (struct/conv)` per scored circuit; `—` means the engine produced no scored row. O3 is the mean `compareGolden` score on the golden circuits the engine actually drew (`n` of 50); components are mean agreeing fraction.

| engine | mode | scored/err | guard pass | clean % | mean defects (S/C) | median defects | O3 n | O3 mean | h | v | copper | ports | orient | median ms |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| ours | projection | 53/0 | n/a | 60% | 4.04 (3.98/0.06) | 0 | 50 | 67% | 52% | 46% | 91% | 98% | 46% | 590 |
| schematizer-fair | fair-retry | 53/0 | 100% (53/53) | 26% | 18.79 (13.77/5.02) | 4 | 50 | 72% | 43% | 55% | 97% | 97% | 70% | 454 |
| tscircuit-fair | default | 53/0 | 100% (53/53) | 6% | 24.26 (9.09/15.17) | 6 | 50 | 61% | 45% | 27% | 74% | 96% | 63% | 933 |
| tscircuit-fair | match-adapt | 53/0 | 100% (53/53) | 6% | 24.26 (9.09/15.17) | 6 | 50 | 61% | 45% | 27% | 74% | 96% | 63% | 694 |
| tscircuit-fair | grid | 53/0 | 100% (53/53) | 4% | 23.81 (17.55/6.26) | 8 | 50 | 48% | 34% | 40% | 38% | 96% | 34% | 569 |
| tscircuit-fair | flex | 53/0 | 100% (53/53) | 0% | 31.6 (19.96/11.64) | 7 | 50 | 42% | 36% | 21% | 21% | 96% | 34% | 512 |
| tscircuit-fair | relative | 47/6 | 100% (47/47) | 0% | 255.96 (13.77/242.19) | 46 | 45 | 41% | 15% | 21% | 37% | 95% | 35% | 572 |
| tscircuit-trace-solver | our-placement | 53/0 | 100% (53/53) | 8% | 13.77 (8.36/5.42) | 6 | 50 | 59% | 52% | 46% | 55% | 97% | 46% | 141 |
| netlistdraw | auto | 53/0 | 100% (53/53) | 0% | 206.79 (195.02/11.77) | 12 | 50 | 66% | 45% | 55% | 95% | 72% | 66% | 159 |
| netlistdraw | elk | 53/0 | 100% (53/53) | 0% | 564.77 (552.06/12.72) | 12 | 50 | 68% | 50% | 59% | 95% | 72% | 66% | 213 |
| circuitgen | plain | 34/19 | 100% (34/34) | 79% | 0.38 (0/0.38) | 0 | 34 | 42% | 42% | 35% | 100% | 0% | 33% | 3521 |
| circuitgen | optimize | 35/18 | 100% (35/35) | 77% | 0.37 (0/0.37) | 0 | 35 | 42% | 41% | 35% | 100% | 0% | 35% | 4828 |
| netlistsvg | analog | 49/4 | 100% (49/49) | 8% | 545801.71 (545801.02/0.69) | 17 | 46 | 73% | 51% | 53% | 96% | 99% | 64% | 273 |
| wirewright | hola | 6/47 | 100% (6/6) | 0% | 23.83 (9.5/14.33) | 29 | 6 | 48% | 32% | 30% | 0% | 100% | 76% | 863 |
| asg | xschem | 0/53 | n/a | n/a | — | — | 0 | — | — | — | — | — | — | — |

Common both-drew panel (goldens where all 13 comparison engine/modes scored): **31 circuits**. O3 means on that exact panel:

| engine | mode | O3 on common panel |
|---|---|---:|
| ours | projection | 66% (n=31) |
| schematizer-fair | fair-retry | 73% (n=31) |
| tscircuit-fair | default | 60% (n=31) |
| tscircuit-fair | match-adapt | 60% (n=31) |
| tscircuit-fair | grid | 46% (n=31) |
| tscircuit-fair | flex | 38% (n=31) |
| tscircuit-fair | relative | 38% (n=31) |
| tscircuit-trace-solver | our-placement | 57% (n=31) |
| netlistdraw | auto | 72% (n=31) |
| netlistdraw | elk | 74% (n=31) |
| circuitgen | plain | 42% (n=31) |
| circuitgen | optimize | 42% (n=31) |
| netlistsvg | analog | 75% (n=31) |
| wirewright | hola | 48% (n=4) |

### Round 2 defect classes (means per scored circuit; sums in parentheses)

| engine | mode | defects | islands | lonePower | brokenPairs | railLabels | autoNames | crossings | bends | textOnCopper | leaderEndNear | textOnText | textOnBody | truncated | gndHigh | vccLow | area |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| ours | projection | 4.04 (214) | 1.38 (73) | 0 (0) | 2.09 (111) | 0 (0) | 0 (0) | 0.51 (27) | 17.15 (909) | 0 (0) | 0.06 (3) | 0 (0) | 0 (0) | 0 (0) | 0 (0) | 0 (0) | 741915.31 (39321511.2) |
| schematizer-fair | fair-retry | 18.79 (996) | 5.77 (306) | 0 (0) | 4.25 (225) | 0.06 (3) | 0 (0) | 3.75 (199) | 13.06 (692) | 1.47 (78) | 0.6 (32) | 0.77 (41) | 2.11 (112) | 0 (0) | 0 (0) | 0 (0) | 415994.12 (22047688.312) |
| tscircuit-fair | default | 24.26 (1286) | 1.87 (99) | 0.02 (1) | 3.49 (185) | 0.08 (4) | 0 (0) | 3.74 (198) | 38.64 (2048) | 12.53 (664) | 0.3 (16) | 1.85 (98) | 0.4 (21) | 0 (0) | 0 (0) | 0 (0) | 1037596.56 (54992617.77890799) |
| tscircuit-fair | match-adapt | 24.26 (1286) | 1.87 (99) | 0.02 (1) | 3.49 (185) | 0.08 (4) | 0 (0) | 3.74 (198) | 38.64 (2048) | 12.53 (664) | 0.3 (16) | 1.85 (98) | 0.4 (21) | 0 (0) | 0 (0) | 0 (0) | 1037596.56 (54992617.77890799) |
| tscircuit-fair | grid | 23.81 (1262) | 8.4 (445) | 0.08 (4) | 7.43 (394) | 0.21 (11) | 0 (0) | 1.72 (91) | 36.89 (1955) | 3.66 (194) | 0.25 (13) | 1.6 (85) | 0.47 (25) | 0 (0) | 0 (0) | 0 (0) | 999084.09 (52951456.998452) |
| tscircuit-fair | flex | 31.6 (1675) | 11.13 (590) | 0.11 (6) | 8.4 (445) | 0.28 (15) | 0 (0) | 0.43 (23) | 23.25 (1232) | 1.17 (62) | 0.75 (40) | 1.4 (74) | 7.92 (420) | 0 (0) | 0 (0) | 0 (0) | 2233921.12 (118397819.55494995) |
| tscircuit-fair | relative | 255.96 (12030) | 11.15 (524) | 0.13 (6) | 2.47 (116) | 0.38 (18) | 0 (0) | 0.15 (7) | 12.21 (574) | 5.81 (273) | 3.62 (170) | 232.23 (10915) | 0.02 (1) | 0 (0) | 0 (0) | 0 (0) | 47314.13 (2223764.1761) |
| tscircuit-trace-solver | our-placement | 13.77 (730) | 2.42 (128) | 0.04 (2) | 4.02 (213) | 2.4 (127) | 0 (0) | 1.92 (102) | 36.42 (1930) | 1.72 (91) | 0.13 (7) | 0.34 (18) | 0.79 (42) | 0 (0) | 0 (0) | 0 (0) | 620490.28 (32885984.702490006) |
| netlistdraw | auto | 206.79 (10960) | 0 (0) | 0 (0) | 0 (0) | 0 (0) | 0 (0) | 195.02 (10336) | 114.66 (6077) | 11.77 (624) | 0 (0) | 0 (0) | 0 (0) | 0 (0) | 0 (0) | 0 (0) | 954529.02 (50590037.820700005) |
| netlistdraw | elk | 564.77 (29933) | 0 (0) | 0 (0) | 0 (0) | 0 (0) | 0 (0) | 552.06 (29259) | 64.3 (3408) | 11.72 (621) | 0 (0) | 0.58 (31) | 0.42 (22) | 0 (0) | 0 (0) | 0 (0) | 892131.62 (47282976.021400005) |
| circuitgen | plain | 0.38 (13) | 0 (0) | 0 (0) | 0 (0) | 0 (0) | 0 (0) | 0 (0) | 26.29 (894) | 0.38 (13) | 0 (0) | 0 (0) | 0 (0) | 0 (0) | 0 (0) | 0 (0) | 1153847.78 (39230824.410000004) |
| circuitgen | optimize | 0.37 (13) | 0 (0) | 0 (0) | 0 (0) | 0 (0) | 0 (0) | 0 (0) | 26.54 (929) | 0.37 (13) | 0 (0) | 0 (0) | 0 (0) | 0 (0) | 0 (0) | 0 (0) | 1020383.7 (35713429.54) |
| netlistsvg | analog | 545801.71 (26744284) | 0 (0) | 0 (0) | 0 (0) | 0 (0) | 0 (0) | 545801.02 (26744250) | 211.31 (10354) | 0.69 (34) | 0 (0) | 0 (0) | 0 (0) | 0 (0) | 0 (0) | 0 (0) | 4700369.98 (230318129.17000002) |
| wirewright | hola | 23.83 (143) | 0 (0) | 0 (0) | 0 (0) | 0.5 (3) | 6.5 (39) | 9.5 (57) | 47.5 (285) | 7.33 (44) | 0 (0) | 0 (0) | 0 (0) | 0 (0) | 0 (0) | 0 (0) | 1982860 (11897160) |
| asg | xschem | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |

### Round 2 errors per engine/mode

| engine | mode | errors | distinct messages | example |
|---|---|---:|---:|---|
| ours | projection | 0 | 0 | — |
| schematizer-fair | fair-retry | 0 | 0 | — |
| tscircuit-fair | default | 0 | 0 | — |
| tscircuit-fair | match-adapt | 0 | 0 | — |
| tscircuit-fair | grid | 0 | 0 | — |
| tscircuit-fair | flex | 0 | 0 | — |
| tscircuit-fair | relative | 6 | 1 | tscircuit-fair timeout after 120000ms |
| tscircuit-trace-solver | our-placement | 0 | 0 | — |
| netlistdraw | auto | 0 | 0 | — |
| netlistdraw | elk | 0 | 0 | — |
| circuitgen | plain | 19 | 6 | circuitgen timeout after 45000ms |
| circuitgen | optimize | 18 | 2 | circuitgen timeout after 45000ms |
| netlistsvg | analog | 4 | 1 | no SVG output |
| wirewright | hola | 47 | 46 | unsupported-kind: rendered 2/3 symbols; dropped 1 part(s) (uno1) |
| asg | xschem | 53 | 1 | ASG 1.1.0 dropped: installed bentley-ottmann 2.3.0 + numpy + lark (metadata declared no deps); CLI starts but fails on a minimal .spc with ValueError: too many values to unpack (as |

**tscircuit-fair:relative errors (6)**

- 6× `tscircuit-fair timeout after 120000ms` — e.g. `lab-schmitt-clap/circuit.json`, `lab-toggle-flip-flop/circuit.json`, `lab-touch-darlington/circuit.json`, `pc114-alu-flags/circuit.json`, `school-led-people-dog-3aa-220/circuit.json`, `pc118-eight-bit-machine/circuit.json`

**circuitgen:plain errors (19)**

- 12× `circuitgen timeout after 45000ms` — e.g. `60-retro-console/circuit-flat.json`, `disp-sevenseg/circuit.json`, `eater6502-blink/circuit.json`, `lab-counter-timer/circuit.json`, `lab-motor-speed/circuit.json`, `lab-nand-code-lock/circuit.json`
- 1× `NetlistRenderError: No verified layout after routing and spacing retries: Unable to construct an electrically verified schematic. all-wire: No collision-free path for net n2 | all-wire: Wires from n7 and n3 intersect | wide-first: No collision-free path for ne` — e.g. `arduino-04-read-ascii-string/circuit.json`
- 1× `NetlistRenderError: No verified layout after routing and spacing retries: Unable to construct an electrically verified schematic. all-wire: Wires from n1 and n4 intersect | all-wire: Wires from n2 and n3 intersect | wide-first: Wires from n1 and n4 intersect |` — e.g. `i2c-scanner/circuit.arduino-nano.json`
- 1× `NetlistRenderError: No verified layout after routing and spacing retries: Unable to construct an electrically verified schematic. all-wire: No collision-free path for net n2 | all-wire: No collision-free path for net n3 | wide-first: No collision-free path for` — e.g. `lab-2bit-dac/circuit.json`
- 1× `NetlistRenderError: No verified layout after routing and spacing retries: Unable to construct an electrically verified schematic. all-wire: Wires from n5 and n3 intersect | all-wire: Wires from n3 and n4 intersect | wide-first: Wires from n4 and n6 intersect |` — e.g. `lab-amp-horn/circuit.json`
- 3× `NetlistRenderError: No verified layout after routing and spacing retries: Circuit exceeds router grid limits` — e.g. `pc118-eight-bit-machine/circuit.json`, `pc117-microcoded-machine/circuit.json`, `pc110-the-machine/circuit.json`

**circuitgen:optimize errors (18)**

- 15× `circuitgen timeout after 45000ms` — e.g. `60-retro-console/circuit-flat.json`, `arduino-04-read-ascii-string/circuit.json`, `disp-sevenseg/circuit.json`, `eater6502-blink/circuit.json`, `i2c-scanner/circuit.arduino-nano.json`, `lab-2bit-dac/circuit.json`
- 3× `NetlistRenderError: No verified layout after routing and spacing retries: Circuit exceeds router grid limits` — e.g. `pc118-eight-bit-machine/circuit.json`, `pc117-microcoded-machine/circuit.json`, `pc110-the-machine/circuit.json`

**netlistsvg:analog errors (4)**

- 4× `no SVG output` — e.g. `lab-2bit-dac/circuit.json`, `lab-nand-code-lock/circuit.json`, `pc93-nand-is-universal/circuit.json`, `z80-bench/circuit.json`

**wirewright:hola errors (47)**

- 1× `unsupported-kind: rendered 2/3 symbols; dropped 1 part(s) (uno1)` — e.g. `01-blink/circuit.arduino-uno.json`
- 2× `unsupported-kind: rendered 4/5 symbols; dropped 1 part(s) (mcu1)` — e.g. `06-active-low-high/circuit.json`, `33-inductive-no-flyback/circuit-flat.stc12c5a60s2.json`
- 1× `unsupported-kind: rendered 4/6 symbols; dropped 2 part(s) (uno1, POT_pot)` — e.g. `10-motor-speed/circuit.arduino-uno.json`
- 1× `unsupported-kind: rendered 6/7 symbols; dropped 1 part(s) (uno1)` — e.g. `19-logic-or-gate/circuit-flat.arduino-uno.json`
- 1× `unsupported-kind: rendered 2/4 symbols; dropped 2 part(s) (mega1, LCD)` — e.g. `49-lcd-hello/circuit-flat.arduino-mega.json`
- 1× `unsupported-kind: rendered 2/4 symbols; dropped 2 part(s) (uno1, OLED)` — e.g. `55-oled-hello/circuit.arduino-uno.json`
- 1× `unsupported-kind: rendered 7/12 symbols; dropped 5 part(s) (stc151, dis2, dis3, ls1, dis1)` — e.g. `60-retro-console/circuit-flat.json`
- 1× `unsupported-kind: rendered 3/6 symbols; dropped 3 part(s) (nano, lcd1, load1)` — e.g. `74-ammeter/circuit.json`
- 1× `unsupported-kind: rendered 3/8 symbols; dropped 5 part(s) (board, potR, potG, potB, rgb)` — e.g. `arduino-04-read-ascii-string/circuit.json`
- 1× `unsupported-kind: rendered 12/13 symbols; dropped 1 part(s) (board)` — e.g. `arduino-05-arrays/circuit.json`
- 1× `unsupported-kind: rendered 2/4 symbols; dropped 2 part(s) (board, us)` — e.g. `arduino-06-ping/circuit-flat.pico.json`
- 1× `unsupported-kind: rendered 2/4 symbols; dropped 2 part(s) (MCU, BUZZ_speaker)` — e.g. `arduino-sk-p06-light-theremin/circuit-flat.json`
- 1× `unsupported-kind: rendered 2/4 symbols; dropped 2 part(s) (MCU, TILT_tilt)` — e.g. `arduino-sk-p11-crystal-ball/circuit.attiny85.json`
- 1× `unsupported-kind: rendered 7/9 symbols; dropped 2 part(s) (mcu1, dis1)` — e.g. `disp-sevenseg/circuit.json`
- 1× `unsupported-kind: rendered 16/22 symbols; dropped 6 part(s) (cpu, ram, rom, via, glue1, ...)` — e.g. `eater6502-blink/circuit.json`
- 1× `unsupported-kind: rendered 4/7 symbols; dropped 3 part(s) (MCU, RTC_clock, EEPROM_memory)` — e.g. `i2c-scanner/circuit.arduino-nano.json`
- 1× `unsupported-kind: rendered 8/12 symbols; dropped 4 part(s) (slide_switch_6, slide_switch_7, lm324_13, voltmeter_14)` — e.g. `lab-2bit-dac/circuit.json`
- 1× `unsupported-kind: rendered 7/9 symbols; dropped 2 part(s) (lm386_3, oscilloscope_10)` — e.g. `lab-amp-horn/circuit.json`
- 1× `unsupported-kind: rendered 11/12 symbols; dropped 1 part(s) (potentiometer_10)` — e.g. `lab-astable-blinker/circuit.json`
- 1× `unsupported-kind: rendered 7/11 symbols; dropped 4 part(s) (potentiometer_4, voltmeter_10, voltmeter_11, voltmeter_12)` — e.g. `lab-ce-vs-follower/circuit.json`
- 1× `unsupported-kind: rendered 17/19 symbols; dropped 2 part(s) (osc, cnt)` — e.g. `lab-counter-timer/circuit.json`
- 1× `unsupported-kind: rendered 9/10 symbols; dropped 1 part(s) (oscilloscope_11)` — e.g. `lab-lc-oscillator/circuit.json`
- 1× `unsupported-kind: rendered 5/8 symbols; dropped 3 part(s) (u1, meter, pot)` — e.g. `lab-led-light-sensor/circuit.json`
- 1× `unsupported-kind: rendered 9/13 symbols; dropped 4 part(s) (pot, u1, am, vm)` — e.g. `lab-led-threshold/circuit.json`
- 1× `unsupported-kind: rendered 7/8 electrical symbols; dropped 1 part(s) (phototransistor_6)` — e.g. `lab-liquid-level/circuit.json`
- 1× `unsupported-kind: rendered 6/10 symbols; dropped 4 part(s) (shunt_sw, mt_meter, ma_meter, mb_meter)` — e.g. `lab-meter-shunt/circuit.json`
- 1× `unsupported-kind: rendered 15/22 symbols; dropped 7 part(s) (dc_motor_encoder_3, timer_555_7, analog_meter_13, potentiometer_15, lm358_16, ...)` — e.g. `lab-motor-speed/circuit.json`
- 1× `unsupported-kind: rendered 16/18 symbols; dropped 2 part(s) (slide_switch_3, slide_switch_5)` — e.g. `lab-motorboat/circuit.json`
- 1× `unsupported-kind: rendered 11/15 symbols; dropped 4 part(s) (sw, u1, u2, k1)` — e.g. `lab-nand-code-lock/circuit.json`
- 1× `unsupported-kind: rendered 14/15 symbols; dropped 1 part(s) (npn_4)` — e.g. `lab-noise-drum/circuit.json`
- 1× `unsupported-kind: rendered 3/6 symbols; dropped 3 part(s) (am, load, vm_load)` — e.g. `lab-power-matching/circuit.json`
- 1× `unsupported-kind: rendered 17/18 symbols; dropped 1 part(s) (bias)` — e.g. `lab-schmitt-clap/circuit.json`
- 1× `unsupported-kind: rendered 7/8 symbols; dropped 1 part(s) (field_probe_3)` — e.g. `lab-touch-paper/circuit.json`
- 1× `unsupported-kind: rendered 14/17 symbols; dropped 3 part(s) (u1, u2, swi)` — e.g. `pc105-instruction-decoder/circuit.json`
- 1× `unsupported-kind: rendered 37/47 symbols; dropped 10 part(s) (a_lo, a_hi, b_lo, b_hi, swm, ...)` — e.g. `pc114-alu-flags/circuit.json`
- 1× `unsupported-kind: rendered 6/7 symbols; dropped 1 part(s) (gate1)` — e.g. `pc28-logic-interlock/circuit.json`
- 1× `unsupported-kind: rendered 18/21 symbols; dropped 3 part(s) (timer_555_3, decade_counter_4, tilt_sensor_9)` — e.g. `pc83-gluecksrad/circuit.json`
- 1× `unsupported-kind: rendered 4/6 symbols; dropped 2 part(s) (sw1, u1)` — e.g. `pc90-74hc08-and-gate/circuit.json`
- 1× `unsupported-kind: rendered 8/11 symbols; dropped 3 part(s) (sw1, u1, u2)` — e.g. `pc93-nand-is-universal/circuit.json`
- 1× `unsupported-kind: rendered 2/4 symbols; dropped 2 part(s) (pot1, pico1)` — e.g. `pico03-two-tasks/circuit-flat.json`
- 1× `unsupported-kind: rendered 17/19 symbols; dropped 2 part(s) (resistor_4, diode_19)` — e.g. `school-led-people-dog-3aa-220/circuit.json`
- 1× `unsupported-kind: rendered 16/24 symbols; dropped 8 part(s) (potentiometer_27, potentiometer_34, potentiometer_40, potentiometer_46, potentiometer_52, ...)` — e.g. `school-miniorgan-107056/circuit.json`
- 1× `unsupported-kind: rendered 0/6 symbols; dropped 6 part(s) (cpu, ram, rom, acia, glue1, ...)` — e.g. `z80-bench/circuit.json`
- 1× `unsupported-kind: rendered 80/117 symbols; dropped 37 part(s) (step, wrap, rom_lo, rom_hi, pc, ...)` — e.g. `pc118-eight-bit-machine/circuit.json`
- 1× `unsupported-kind: rendered 56/81 symbols; dropped 25 part(s) (step, wrap, rom_lo, rom_hi, pc, ...)` — e.g. `pc117-microcoded-machine/circuit.json`
- 1× `unsupported-kind: rendered 62/89 symbols; dropped 27 part(s) (ring, pc, ram, mar, ir, ...)` — e.g. `pc110-the-machine/circuit.json`

**asg:xschem errors (53)**

- 53× `ASG 1.1.0 dropped: installed bentley-ottmann 2.3.0 + numpy + lark (metadata declared no deps); CLI starts but fails on a minimal .spc with ValueError: too many values to unpack (asg.generation.constraint_asg), and its SPICE grammar lacks .model/V/I/switch used` — e.g. `01-blink/circuit.arduino-uno.json`, `06-active-low-high/circuit.json`, `10-motor-speed/circuit.arduino-uno.json`, `19-logic-or-gate/circuit-flat.arduino-uno.json`, `33-inductive-no-flyback/circuit-flat.stc12c5a60s2.json`, `38-npn-switch/circuit.json`

### Schematizer fair retry ladder — attempts and errors per stage

| stage | label | attempts | routed ok | errors | first-success rows |
|---|---|---:|---:|---:|---:|
| 0 | seed=1 tries=1 | 53 | 37 | 16 | 37 |
| 1 | seed=1 tries=8 | 16 | 6 | 10 | 6 |
| 2 | seeds=2..5 tries=1 | 40 | 0 | 40 | 0 |
| 3 | auto-stub seed=1 tries=1 | 10 | 10 | 0 | 10 |

Circuits still erroring after all stages: **0** of 53.

### Round 2 per-circuit sample tables

Cells are `defects (S/C)`, `O3`, or `ERR`; `—` = no row. Columns are engine:mode.

#### Defects per circuit (structural/convention)

| circuit | ours:projection | schematizer-fair:fair-retry | tscircuit-fair:default | tscircuit-fair:match-adapt | tscircuit-fair:grid | tscircuit-fair:flex | tscircuit-fair:relative | tscircuit-trace-solver:our-placement | netlistdraw:auto | netlistdraw:elk | circuitgen:plain | circuitgen:optimize | netlistsvg:analog | wirewright:hola | asg:xschem |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `01-blink/circuit.arduino-uno.json` | 0 (0/0) | 0 (0/0) | 2 (1/1) | 2 (1/1) | 5 (5/0) | 2 (2/0) | 9 (5/4) | 1 (1/0) | 2 (0/2) | 2 (0/2) | 0 (0/0) | 0 (0/0) | 0 (0/0) | ERR | ERR |
| `06-active-low-high/circuit.json` | 0 (0/0) | 0 (0/0) | 2 (0/2) | 2 (0/2) | 3 (3/0) | 3 (3/0) | 12 (4/8) | 1 (1/0) | 5 (1/4) | 4 (0/4) | 0 (0/0) | 0 (0/0) | 7 (7/0) | ERR | ERR |
| `10-motor-speed/circuit.arduino-uno.json` | 0 (0/0) | 0 (0/0) | 4 (3/1) | 4 (3/1) | 7 (4/3) | 4 (4/0) | 21 (10/11) | 2 (0/2) | 4 (0/4) | 6 (1/5) | 0 (0/0) | 0 (0/0) | 53 (52/1) | ERR | ERR |
| `19-logic-or-gate/circuit-flat.arduino-uno.json` | 0 (0/0) | 0 (0/0) | 5 (3/2) | 5 (3/2) | 2 (2/0) | 9 (8/1) | 36 (10/26) | 1 (1/0) | 8 (2/6) | 10 (2/8) | 0 (0/0) | 0 (0/0) | 19 (19/0) | ERR | ERR |
| `33-inductive-no-flyback/circuit-flat.stc12c5a60s2.json` | 0 (0/0) | 0 (0/0) | 0 (0/0) | 0 (0/0) | 1 (1/0) | 4 (4/0) | 12 (7/5) | 3 (2/1) | 4 (1/3) | 4 (0/4) | 0 (0/0) | 0 (0/0) | 4 (4/0) | ERR | ERR |
| `38-npn-switch/circuit.json` | 0 (0/0) | 0 (0/0) | 3 (1/2) | 3 (1/2) | 1 (1/0) | 4 (4/0) | 27 (9/18) | 2 (1/1) | 4 (0/4) | 5 (0/5) | 0 (0/0) | 0 (0/0) | 1 (1/0) | 14 (4/10) | ERR |
| `47-battery-led/circuit.json` | 0 (0/0) | 0 (0/0) | 1 (0/1) | 1 (0/1) | 1 (1/0) | 3 (0/3) | 12 (3/9) | 0 (0/0) | 3 (0/3) | 3 (0/3) | 0 (0/0) | 0 (0/0) | 0 (0/0) | 5 (0/5) | ERR |
| `49-lcd-hello/circuit-flat.arduino-mega.json` | 0 (0/0) | 1 (1/0) | 4 (3/1) | 4 (3/1) | 0 (0/0) | 3 (3/0) | 5 (2/3) | 4 (2/2) | 4 (2/2) | 3 (1/2) | 0 (0/0) | 0 (0/0) | 17 (17/0) | ERR | ERR |
| `55-oled-hello/circuit.arduino-uno.json` | 0 (0/0) | 1 (1/0) | 4 (3/1) | 4 (3/1) | 1 (1/0) | 3 (3/0) | 7 (4/3) | 4 (2/2) | 4 (2/2) | 3 (1/2) | 0 (0/0) | 0 (0/0) | 17 (17/0) | ERR | ERR |
| `60-retro-console/circuit-flat.json` | 1 (1/0) | 24 (24/0) | 10 (5/5) | 10 (5/5) | 6 (5/1) | 5 (5/0) | 30 (7/23) | 15 (12/3) | 336 (330/6) | 683 (676/7) | ERR | ERR | 768 (768/0) | ERR | ERR |
| `74-ammeter/circuit.json` | 0 (0/0) | 2 (2/0) | 6 (4/2) | 6 (4/2) | 3 (2/1) | 6 (6/0) | 11 (4/7) | 4 (2/2) | 6 (3/3) | 6 (3/3) | 0 (0/0) | 0 (0/0) | 56 (56/0) | ERR | ERR |
| `arduino-04-read-ascii-string/circuit.json` | 0 (0/0) | 5 (5/0) | 9 (7/2) | 9 (7/2) | 10 (10/0) | 11 (11/0) | 46 (17/29) | 9 (7/2) | 18 (15/3) | 8 (5/3) | ERR | ERR | 94 (94/0) | ERR | ERR |
| `arduino-05-arrays/circuit.json` | 0 (0/0) | 15 (13/2) | 6 (0/6) | 6 (0/6) | 18 (16/2) | 23 (23/0) | 167 (20/147) | 3 (3/0) | 27 (15/12) | 17 (5/12) | 1 (0/1) | 1 (0/1) | 7 (7/0) | ERR | ERR |
| `arduino-06-ping/circuit-flat.pico.json` | 0 (0/0) | 0 (0/0) | 5 (2/3) | 5 (2/3) | 6 (5/1) | 6 (6/0) | 13 (6/7) | 2 (1/1) | 4 (2/2) | 2 (0/2) | 0 (0/0) | 0 (0/0) | 27 (26/1) | ERR | ERR |
| `arduino-sk-p06-light-theremin/circuit-flat.json` | 0 (0/0) | 0 (0/0) | 1 (1/0) | 1 (1/0) | 0 (0/0) | 4 (4/0) | 9 (6/3) | 0 (0/0) | 2 (0/2) | 3 (1/2) | 0 (0/0) | 0 (0/0) | 4 (4/0) | ERR | ERR |
| `arduino-sk-p11-crystal-ball/circuit.attiny85.json` | 0 (0/0) | 1 (0/1) | 4 (2/2) | 4 (2/2) | 1 (1/0) | 2 (2/0) | 8 (4/4) | 2 (2/0) | 2 (0/2) | 2 (0/2) | 0 (0/0) | 0 (0/0) | 16 (15/1) | ERR | ERR |
| `disp-sevenseg/circuit.json` | 0 (0/0) | 20 (19/1) | 5 (3/2) | 5 (3/2) | 12 (12/0) | 12 (12/0) | 57 (15/42) | 13 (13/0) | 28 (21/7) | 28 (21/7) | ERR | ERR | 14 (14/0) | ERR | ERR |
| `eater6502-blink/circuit.json` | 1 (1/0) | 21 (20/1) | 51 (5/46) | 51 (5/46) | 40 (38/2) | 37 (36/1) | 247 (28/219) | 21 (10/11) | 2400 (2384/16) | 2400 (2384/16) | ERR | ERR | 12656 (12656/0) | ERR | ERR |
| `i2c-scanner/circuit.arduino-nano.json` | 0 (0/0) | 6 (6/0) | 9 (8/1) | 9 (8/1) | 5 (3/2) | 7 (7/0) | 21 (7/14) | 9 (4/5) | 8 (4/4) | 10 (5/5) | ERR | ERR | 433 (432/1) | ERR | ERR |
| `lab-2bit-dac/circuit.json` | 0 (0/0) | 23 (16/7) | 12 (5/7) | 12 (5/7) | 8 (5/3) | 6 (5/1) | 64 (5/59) | 17 (6/11) | 31 (23/8) | 29 (20/9) | ERR | ERR | ERR | ERR | ERR |
| `lab-amp-horn/circuit.json` | 0 (0/0) | 3 (0/3) | 10 (3/7) | 10 (3/7) | 11 (4/7) | 17 (11/6) | 46 (7/39) | 8 (2/6) | 10 (3/7) | 10 (2/8) | ERR | 1 (0/1) | 124 (122/2) | ERR | ERR |
| `lab-applause-meter/circuit.json` | 1 (1/0) | 2 (2/0) | 5 (3/2) | 5 (3/2) | 8 (5/3) | 10 (4/6) | 137 (11/126) | 6 (5/1) | 12 (0/12) | 14 (1/13) | 1 (0/1) | 1 (0/1) | 1 (1/0) | 29 (9/20) | ERR |
| `lab-astable-blinker/circuit.json` | 0 (0/0) | 7 (4/3) | 8 (4/4) | 8 (4/4) | 13 (5/8) | 4 (4/0) | 125 (12/113) | 6 (3/3) | 15 (4/11) | 16 (5/11) | 1 (0/1) | 1 (0/1) | 7 (6/1) | ERR | ERR |
| `lab-battery-threshold/circuit.json` | 0 (0/0) | 7 (0/7) | 8 (0/8) | 8 (0/8) | 15 (12/3) | 12 (12/0) | 192 (15/177) | 17 (11/6) | 16 (0/16) | 24 (2/22) | 0 (0/0) | 0 (0/0) | 14 (14/0) | 34 (15/19) | ERR |
| `lab-ce-vs-follower/circuit.json` | 1 (1/0) | 0 (0/0) | 6 (3/3) | 6 (3/3) | 10 (8/2) | 7 (7/0) | 54 (8/46) | 7 (1/6) | 14 (7/7) | 12 (4/8) | 2 (0/2) | 1 (0/1) | 49 (48/1) | ERR | ERR |
| `lab-counter-timer/circuit.json` | 4 (4/0) | 20 (19/1) | 21 (9/12) | 21 (9/12) | 23 (20/3) | 19 (17/2) | 244 (24/220) | 16 (12/4) | 31 (14/17) | 52 (35/17) | ERR | ERR | 372 (372/0) | ERR | ERR |
| `lab-lc-oscillator/circuit.json` | 0 (0/0) | 3 (1/2) | 4 (1/3) | 4 (1/3) | 4 (3/1) | 1 (1/0) | 55 (9/46) | 4 (1/3) | 12 (3/9) | 12 (2/10) | 0 (0/0) | 0 (0/0) | 17 (16/1) | ERR | ERR |
| `lab-led-light-sensor/circuit.json` | 0 (0/0) | 2 (2/0) | 5 (1/4) | 5 (1/4) | 4 (4/0) | 7 (7/0) | 39 (11/28) | 12 (6/6) | 6 (1/5) | 7 (2/5) | 0 (0/0) | 0 (0/0) | 48 (48/0) | ERR | ERR |
| `lab-led-threshold/circuit.json` | 0 (0/0) | 2 (0/2) | 12 (5/7) | 12 (5/7) | 10 (8/2) | 12 (12/0) | 88 (11/77) | 5 (2/3) | 12 (3/9) | 9 (0/9) | 0 (0/0) | 0 (0/0) | 347 (347/0) | ERR | ERR |
| `lab-liquid-level/circuit.json` | 0 (0/0) | 2 (0/2) | 4 (0/4) | 4 (0/4) | 7 (7/0) | 8 (8/0) | 39 (8/31) | 7 (4/3) | 8 (1/7) | 7 (0/7) | 0 (0/0) | 0 (0/0) | 0 (0/0) | ERR | ERR |
| `lab-meter-shunt/circuit.json` | 0 (0/0) | 0 (0/0) | 5 (1/4) | 5 (1/4) | 5 (4/1) | 5 (4/1) | 55 (11/44) | 5 (4/1) | 11 (5/6) | 7 (1/6) | 0 (0/0) | 0 (0/0) | 2 (2/0) | ERR | ERR |
| `lab-motor-speed/circuit.json` | 1 (1/0) | 16 (7/9) | 21 (12/9) | 21 (12/9) | 41 (27/14) | 28 (26/2) | 251 (26/225) | 42 (16/26) | 39 (24/15) | 97 (79/18) | ERR | ERR | 4306 (4297/9) | ERR | ERR |
| `lab-motorboat/circuit.json` | 1 (1/0) | 9 (2/7) | 19 (5/14) | 19 (5/14) | 14 (3/11) | 9 (6/3) | 193 (13/180) | 18 (2/16) | 20 (4/16) | 35 (10/25) | 1 (0/1) | 1 (0/1) | 8 (5/3) | ERR | ERR |
| `lab-nand-code-lock/circuit.json` | 2 (2/0) | 20 (20/0) | 20 (10/10) | 20 (10/10) | 12 (10/2) | 16 (15/1) | 119 (20/99) | 13 (7/6) | 42 (32/10) | 54 (44/10) | ERR | ERR | ERR | ERR | ERR |
| `lab-noise-drum/circuit.json` | 1 (1/0) | 4 (1/3) | 8 (1/7) | 8 (1/7) | 9 (6/3) | 10 (10/0) | 128 (15/113) | 10 (5/5) | 16 (2/14) | 18 (0/18) | 0 (0/0) | 0 (0/0) | 8 (7/1) | ERR | ERR |
| `lab-power-matching/circuit.json` | 0 (0/0) | 0 (0/0) | 0 (0/0) | 0 (0/0) | 4 (0/4) | 7 (4/3) | 16 (4/12) | 1 (1/0) | 6 (3/3) | 3 (0/3) | 0 (0/0) | 0 (0/0) | 5 (5/0) | ERR | ERR |
| `lab-schmitt-clap/circuit.json` | 3 (3/0) | 7 (3/4) | 9 (1/8) | 9 (1/8) | 10 (10/0) | 13 (13/0) | ERR | 5 (4/1) | 22 (6/16) | 26 (11/15) | ERR | ERR | 49 (49/0) | ERR | ERR |
| `lab-toggle-flip-flop/circuit.json` | 1 (1/0) | 9 (8/1) | 7 (0/7) | 7 (0/7) | 12 (6/6) | 6 (6/0) | ERR | 6 (4/2) | 15 (2/13) | 23 (5/18) | 4 (0/4) | 4 (0/4) | 8 (8/0) | 29 (14/15) | ERR |
| `lab-touch-darlington/circuit.json` | 1 (1/0) | 4 (3/1) | 5 (1/4) | 5 (1/4) | 8 (7/1) | 13 (13/0) | ERR | 5 (0/5) | 10 (1/9) | 10 (1/9) | 0 (0/0) | 0 (0/0) | 8 (8/0) | 32 (15/17) | ERR |
| `lab-touch-paper/circuit.json` | 0 (0/0) | 3 (2/1) | 3 (0/3) | 3 (0/3) | 4 (4/0) | 7 (7/0) | 36 (8/28) | 4 (4/0) | 7 (0/7) | 9 (0/9) | 0 (0/0) | 0 (0/0) | 9 (9/0) | ERR | ERR |
| `pc105-instruction-decoder/circuit.json` | 2 (2/0) | 28 (25/3) | 25 (15/10) | 25 (15/10) | 28 (21/7) | 22 (22/0) | 183 (15/168) | 19 (13/6) | 40 (26/14) | 70 (56/14) | ERR | ERR | 1270 (1270/0) | ERR | ERR |
| `pc114-alu-flags/circuit.json` | 17 (17/0) | 33 (33/0) | 67 (24/43) | 67 (24/43) | 81 (66/15) | 88 (61/27) | ERR | 30 (22/8) | 433 (396/37) | 607 (570/37) | ERR | ERR | 29895 (29895/0) | ERR | ERR |
| `pc28-logic-interlock/circuit.json` | 0 (0/0) | 0 (0/0) | 5 (2/3) | 5 (2/3) | 1 (1/0) | 6 (6/0) | 33 (7/26) | 0 (0/0) | 8 (2/6) | 7 (1/6) | 0 (0/0) | 0 (0/0) | 2 (2/0) | ERR | ERR |
| `pc83-gluecksrad/circuit.json` | 2 (2/0) | 15 (11/4) | 17 (5/12) | 17 (5/12) | 27 (21/6) | 29 (29/0) | 357 (29/328) | 30 (5/25) | 56 (38/18) | 43 (20/23) | ERR | ERR | 131 (127/4) | ERR | ERR |
| `pc90-74hc08-and-gate/circuit.json` | 0 (0/0) | 6 (6/0) | 6 (3/3) | 6 (3/3) | 5 (4/1) | 5 (5/0) | 24 (8/16) | 1 (0/1) | 5 (1/4) | 5 (1/4) | 0 (0/0) | 0 (0/0) | 292 (292/0) | ERR | ERR |
| `pc93-nand-is-universal/circuit.json` | 2 (2/0) | 15 (15/0) | 11 (8/3) | 11 (8/3) | 12 (10/2) | 14 (14/0) | 71 (11/60) | 7 (7/0) | 27 (19/8) | 32 (24/8) | ERR | ERR | ERR | ERR | ERR |
| `pico03-two-tasks/circuit-flat.json` | 0 (0/0) | 0 (0/0) | 0 (0/0) | 0 (0/0) | 1 (1/0) | 2 (2/0) | 9 (4/5) | 0 (0/0) | 2 (0/2) | 2 (0/2) | 0 (0/0) | 0 (0/0) | 1 (1/0) | ERR | ERR |
| `school-led-people-dog-3aa-220/circuit.json` | 0 (0/0) | 2 (1/1) | 12 (0/12) | 12 (0/12) | 22 (15/7) | 18 (18/0) | ERR | 4 (0/4) | 18 (1/17) | 22 (0/22) | 3 (0/3) | 3 (0/3) | 0 (0/0) | ERR | ERR |
| `school-miniorgan-107056/circuit.json` | 1 (1/0) | 16 (3/13) | 10 (7/3) | 10 (7/3) | 35 (17/18) | 26 (26/0) | 362 (15/347) | 13 (1/12) | 45 (29/16) | 17 (1/16) | 0 (0/0) | 0 (0/0) | 123 (115/8) | ERR | ERR |
| `z80-bench/circuit.json` | 3 (3/0) | 10 (10/0) | 66 (42/24) | 66 (42/24) | 11 (4/7) | 6 (6/0) | 34 (8/26) | 15 (5/10) | 1638 (1638/0) | 1638 (1638/0) | ERR | ERR | ERR | ERR | ERR |
| `pc118-eight-bit-machine/circuit.json` | 78 (75/3) | 249 (190/59) | 304 (103/201) | 304 (103/201) | 276 (205/71) | 461 (221/240) | ERR | 130 (97/33) | 2737 (2657/80) | 10847 (10767/80) | ERR | ERR | 18102510 (18102510/0) | ERR | ERR |
| `pc117-microcoded-machine/circuit.json` | 44 (44/0) | 191 (123/68) | 201 (70/131) | 201 (70/131) | 190 (136/54) | 292 (153/139) | 3727 (80/3647) | 87 (68/19) | 1224 (1168/56) | 5736 (5680/56) | ERR | ERR | 4044092 (4044092/0) | ERR | ERR |
| `pc110-the-machine/circuit.json` | 47 (47/0) | 192 (132/60) | 239 (87/152) | 239 (87/152) | 219 (161/58) | 341 (160/181) | 4599 (84/4515) | 84 (61/23) | 1503 (1441/62) | 7234 (7172/62) | ERR | ERR | 4546393 (4546393/0) | ERR | ERR |

#### O3 per circuit

| circuit | ours:projection | schematizer-fair:fair-retry | tscircuit-fair:default | tscircuit-fair:match-adapt | tscircuit-fair:grid | tscircuit-fair:flex | tscircuit-fair:relative | tscircuit-trace-solver:our-placement | netlistdraw:auto | netlistdraw:elk | circuitgen:plain | circuitgen:optimize | netlistsvg:analog | wirewright:hola | asg:xschem |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `01-blink/circuit.arduino-uno.json` | 100% | 70% | 60% | 60% | 40% | 30% | 30% | 100% | 70% | 90% | 20% | 20% | 80% | ERR | ERR |
| `06-active-low-high/circuit.json` | 55% | 75% | 75% | 75% | 45% | 40% | 50% | 55% | 80% | 100% | 30% | 30% | 90% | ERR | ERR |
| `10-motor-speed/circuit.arduino-uno.json` | 80% | 60% | 63% | 63% | 50% | 48% | 40% | 75% | 80% | 70% | 47% | 47% | 67% | ERR | ERR |
| `19-logic-or-gate/circuit-flat.arduino-uno.json` | 79% | 83% | 73% | 73% | 50% | 30% | 28% | 69% | 90% | 85% | 33% | 33% | 73% | ERR | ERR |
| `33-inductive-no-flyback/circuit-flat.stc12c5a60s2.json` | 72% | 63% | 50% | 50% | 37% | 52% | 47% | 72% | 78% | 78% | 30% | 30% | 72% | ERR | ERR |
| `38-npn-switch/circuit.json` | 60% | 70% | 55% | 55% | 60% | 45% | 35% | 60% | 80% | 80% | 65% | 65% | 75% | 45% | ERR |
| `47-battery-led/circuit.json` | 57% | 63% | 63% | 63% | 77% | 47% | 27% | 57% | 73% | 73% | 63% | 63% | 83% | 53% | ERR |
| `49-lcd-hello/circuit-flat.arduino-mega.json` | 82% | 76% | 66% | 66% | 28% | 24% | 24% | 62% | 70% | 62% | 32% | 32% | 76% | ERR | ERR |
| `55-oled-hello/circuit.arduino-uno.json` | 66% | 84% | 58% | 58% | 44% | 24% | 24% | 46% | 78% | 70% | 32% | 32% | 68% | ERR | ERR |
| `60-retro-console/circuit-flat.json` | 83% | 77% | 66% | 66% | 69% | 61% | 54% | 78% | 45% | 64% | ERR | ERR | 71% | ERR | ERR |
| `74-ammeter/circuit.json` | 70% | 70% | 75% | 75% | 45% | 40% | 30% | 50% | 80% | 83% | 38% | 38% | 63% | ERR | ERR |
| `arduino-04-read-ascii-string/circuit.json` | 89% | 71% | 69% | 69% | 64% | 64% | 47% | 80% | 31% | 33% | ERR | ERR | 64% | ERR | ERR |
| `arduino-05-arrays/circuit.json` | 88% | 80% | 48% | 48% | 62% | 62% | 60% | 73% | 35% | 45% | 55% | 58% | 52% | ERR | ERR |
| `arduino-06-ping/circuit-flat.pico.json` | 58% | 58% | 43% | 43% | 57% | 54% | 34% | 51% | 56% | 64% | 38% | 38% | 54% | ERR | ERR |
| `arduino-sk-p06-light-theremin/circuit-flat.json` | 83% | 78% | 57% | 57% | 40% | 25% | 25% | 73% | 90% | 90% | 40% | 40% | 63% | ERR | ERR |
| `arduino-sk-p11-crystal-ball/circuit.attiny85.json` | 60% | 80% | 43% | 43% | 30% | 23% | 27% | 40% | 73% | 87% | 33% | 33% | 73% | ERR | ERR |
| `disp-sevenseg/circuit.json` | 91% | 73% | 61% | 61% | 61% | 64% | 53% | 79% | 39% | 39% | ERR | ERR | 69% | ERR | ERR |
| `eater6502-blink/circuit.json` | 74% | 61% | 49% | 49% | 64% | 61% | 63% | 73% | 34% | 34% | ERR | ERR | 42% | ERR | ERR |
| `i2c-scanner/circuit.arduino-nano.json` | 56% | 80% | 61% | 61% | 46% | 36% | 30% | 56% | 77% | 73% | ERR | ERR | 71% | ERR | ERR |
| `lab-2bit-dac/circuit.json` | 58% | 41% | 39% | 39% | 35% | 37% | 31% | 51% | 44% | 48% | ERR | ERR | ERR | ERR | ERR |
| `lab-amp-horn/circuit.json` | 65% | 86% | 64% | 64% | 45% | 34% | 37% | 49% | 67% | 58% | ERR | 50% | 65% | ERR | ERR |
| `lab-applause-meter/circuit.json` | 65% | 68% | 62% | 62% | 51% | 52% | 45% | 63% | 68% | 69% | 43% | 43% | 73% | 43% | ERR |
| `lab-astable-blinker/circuit.json` | 55% | 77% | 65% | 65% | 51% | 38% | 43% | 43% | 72% | 76% | 38% | 38% | 80% | ERR | ERR |
| `lab-battery-threshold/circuit.json` | 56% | 72% | 64% | 64% | 36% | 22% | 48% | 43% | 82% | 82% | 38% | 38% | 95% | 52% | ERR |
| `lab-ce-vs-follower/circuit.json` | 54% | 78% | 57% | 57% | 27% | 33% | 40% | 46% | 69% | 66% | 46% | 44% | 77% | ERR | ERR |
| `lab-counter-timer/circuit.json` | 70% | 72% | 59% | 59% | 47% | 44% | 43% | 60% | 65% | 65% | ERR | ERR | 64% | ERR | ERR |
| `lab-lc-oscillator/circuit.json` | 56% | 79% | 62% | 62% | 26% | 27% | 31% | 43% | 82% | 72% | 41% | 43% | 88% | ERR | ERR |
| `lab-led-light-sensor/circuit.json` | 56% | 86% | 54% | 54% | 56% | 36% | 36% | 52% | 80% | 74% | 46% | 46% | 71% | ERR | ERR |
| `lab-led-threshold/circuit.json` | 42% | 88% | 60% | 60% | 42% | 34% | 46% | 39% | 81% | 89% | 28% | 28% | 76% | ERR | ERR |
| `lab-liquid-level/circuit.json` | 63% | 77% | 56% | 56% | 45% | 20% | 40% | 53% | 73% | 80% | 58% | 58% | 87% | ERR | ERR |
| `lab-meter-shunt/circuit.json` | 50% | 80% | 48% | 48% | 44% | 50% | 33% | 34% | 64% | 70% | 35% | 35% | 72% | ERR | ERR |
| `lab-motor-speed/circuit.json` | 59% | 71% | 52% | 52% | 39% | 39% | 39% | 51% | 61% | 60% | ERR | ERR | 67% | ERR | ERR |
| `lab-motorboat/circuit.json` | 55% | 71% | 50% | 50% | 50% | 41% | 48% | 45% | 76% | 77% | 46% | 46% | 72% | ERR | ERR |
| `lab-nand-code-lock/circuit.json` | 71% | 81% | 79% | 79% | 56% | 42% | 34% | 66% | 76% | 81% | ERR | ERR | ERR | ERR | ERR |
| `lab-noise-drum/circuit.json` | 65% | 75% | 61% | 61% | 51% | 41% | 51% | 53% | 66% | 65% | 42% | 42% | 66% | ERR | ERR |
| `lab-power-matching/circuit.json` | 54% | 75% | 74% | 74% | 47% | 53% | 45% | 54% | 63% | 68% | 55% | 55% | 78% | ERR | ERR |
| `lab-schmitt-clap/circuit.json` | 53% | 62% | 72% | 72% | 45% | 37% | ERR | 49% | 71% | 71% | ERR | ERR | 75% | ERR | ERR |
| `lab-toggle-flip-flop/circuit.json` | 46% | 86% | 66% | 66% | 49% | 36% | ERR | 37% | 72% | 72% | 42% | 42% | 82% | 49% | ERR |
| `lab-touch-darlington/circuit.json` | 62% | 73% | 67% | 67% | 43% | 33% | ERR | 60% | 70% | 72% | 44% | 44% | 78% | 44% | ERR |
| `lab-touch-paper/circuit.json` | 50% | 73% | 70% | 70% | 45% | 33% | 35% | 45% | 73% | 83% | 34% | 34% | 90% | ERR | ERR |
| `pc105-instruction-decoder/circuit.json` | 77% | 67% | 70% | 70% | 50% | 57% | 59% | 71% | 58% | 58% | ERR | ERR | 62% | ERR | ERR |
| `pc114-alu-flags/circuit.json` | 62% | 71% | 72% | 72% | 63% | 54% | ERR | 64% | 54% | 61% | ERR | ERR | 57% | ERR | ERR |
| `pc28-logic-interlock/circuit.json` | 70% | 83% | 60% | 60% | 55% | 43% | 25% | 60% | 73% | 68% | 57% | 57% | 89% | ERR | ERR |
| `pc83-gluecksrad/circuit.json` | 74% | 67% | 55% | 55% | 51% | 50% | 50% | 67% | 66% | 59% | ERR | ERR | 66% | ERR | ERR |
| `pc90-74hc08-and-gate/circuit.json` | 70% | 44% | 76% | 76% | 47% | 39% | 28% | 60% | 68% | 68% | 39% | 39% | 72% | ERR | ERR |
| `pc93-nand-is-universal/circuit.json` | 87% | 67% | 56% | 56% | 59% | 55% | 53% | 79% | 50% | 50% | ERR | ERR | ERR | ERR | ERR |
| `pico03-two-tasks/circuit-flat.json` | 87% | 73% | 60% | 60% | 53% | 47% | 47% | 87% | 63% | 70% | 33% | 33% | 87% | ERR | ERR |
| `school-led-people-dog-3aa-220/circuit.json` | 58% | 87% | 70% | 70% | 36% | 33% | ERR | 54% | 80% | 86% | 34% | 34% | 84% | ERR | ERR |
| `school-miniorgan-107056/circuit.json` | 77% | 47% | 46% | 46% | 37% | 37% | 57% | 70% | 54% | 49% | 71% | 71% | 56% | ERR | ERR |
| `z80-bench/circuit.json` | 67% | 61% | 74% | 74% | 66% | 67% | 58% | 68% | 20% | 20% | ERR | ERR | ERR | ERR | ERR |
| `pc118-eight-bit-machine/circuit.json` | — | — | — | — | — | — | ERR | — | — | — | ERR | ERR | — | ERR | ERR |
| `pc117-microcoded-machine/circuit.json` | — | — | — | — | — | — | — | — | — | — | ERR | ERR | — | ERR | ERR |
| `pc110-the-machine/circuit.json` | — | — | — | — | — | — | — | — | — | — | ERR | ERR | — | ERR | ERR |

#### Wall-clock ms per circuit

| circuit | ours:projection | schematizer-fair:fair-retry | tscircuit-fair:default | tscircuit-fair:match-adapt | tscircuit-fair:grid | tscircuit-fair:flex | tscircuit-fair:relative | tscircuit-trace-solver:our-placement | netlistdraw:auto | netlistdraw:elk | circuitgen:plain | circuitgen:optimize | netlistsvg:analog | wirewright:hola | asg:xschem |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `01-blink/circuit.arduino-uno.json` | 81 | 435 | 3976 | 659 | 532 | 515 | 492 | 431 | 600 | 551 | 542 | 561 | 783 | ERR 697 | ERR 0 |
| `06-active-low-high/circuit.json` | 37 | 410 | 570 | 526 | 401 | 459 | 1312 | 322 | 371 | 341 | 1753 | 2854 | 385 | ERR 713 | ERR 0 |
| `10-motor-speed/circuit.arduino-uno.json` | 23 | 419 | 699 | 951 | 754 | 605 | 841 | 219 | 254 | 261 | 2277 | 3750 | 428 | ERR 829 | ERR 0 |
| `19-logic-or-gate/circuit-flat.arduino-uno.json` | 20 | 525 | 699 | 581 | 478 | 744 | 539 | 181 | 326 | 327 | 2030 | 2648 | 262 | ERR 630 | ERR 0 |
| `33-inductive-no-flyback/circuit-flat.stc12c5a60s2.json` | 17 | 371 | 540 | 449 | 432 | 443 | 453 | 119 | 156 | 168 | 1907 | 2528 | 178 | ERR 575 | ERR 0 |
| `38-npn-switch/circuit.json` | 27 | 319 | 444 | 333 | 347 | 359 | 391 | 60 | 76 | 117 | 754 | 1195 | 179 | 672 | ERR 0 |
| `47-battery-led/circuit.json` | 25 | 463 | 320 | 467 | 1044 | 614 | 1612 | 453 | 244 | 203 | 41 | 42 | 285 | 867 | ERR 0 |
| `49-lcd-hello/circuit-flat.arduino-mega.json` | 97 | 425 | 510 | 488 | 415 | 375 | 620 | 114 | 114 | 274 | 1808 | 2454 | 189 | ERR 620 | ERR 0 |
| `55-oled-hello/circuit.arduino-uno.json` | 82 | 452 | 440 | 360 | 386 | 368 | 463 | 103 | 93 | 332 | 1541 | 2049 | 173 | ERR 745 | ERR 0 |
| `60-retro-console/circuit-flat.json` | 4411 | 2729 | 964 | 770 | 584 | 519 | 1008 | 559 | 1308 | 522 | ERR 45017 | ERR 45026 | 619 | ERR 667 | ERR 0 |
| `74-ammeter/circuit.json` | 101 | 356 | 844 | 615 | 456 | 504 | 524 | 140 | 130 | 155 | 4674 | 6995 | 188 | ERR 607 | ERR 0 |
| `arduino-04-read-ascii-string/circuit.json` | 15 | 341 | 556 | 525 | 467 | 453 | 485 | 126 | 142 | 135 | ERR 42481 | ERR 45004 | 482 | ERR 593 | ERR 0 |
| `arduino-05-arrays/circuit.json` | 22 | 2184 | 1155 | 731 | 665 | 440 | 534 | 120 | 132 | 176 | 9793 | 12541 | 232 | ERR 640 | ERR 0 |
| `arduino-06-ping/circuit-flat.pico.json` | 14 | 375 | 410 | 389 | 533 | 446 | 474 | 91 | 123 | 137 | 3499 | 4290 | 201 | ERR 603 | ERR 0 |
| `arduino-sk-p06-light-theremin/circuit-flat.json` | 8 | 354 | 391 | 424 | 542 | 344 | 460 | 83 | 91 | 125 | 692 | 986 | 184 | ERR 621 | ERR 0 |
| `arduino-sk-p11-crystal-ball/circuit.attiny85.json` | 31 | 365 | 509 | 382 | 372 | 458 | 448 | 56 | 91 | 85 | 529 | 745 | 152 | ERR 700 | ERR 0 |
| `disp-sevenseg/circuit.json` | 21 | 512 | 611 | 578 | 549 | 496 | 530 | 99 | 153 | 151 | ERR 45038 | ERR 45037 | 273 | ERR 578 | ERR 0 |
| `eater6502-blink/circuit.json` | 7581 | 2774 | 2607 | 2411 | 1646 | 1208 | 1962 | 1596 | 6826 | 749 | ERR 45061 | ERR 45029 | 1580 | ERR 712 | ERR 0 |
| `i2c-scanner/circuit.arduino-nano.json` | 211 | 698 | 933 | 547 | 536 | 457 | 680 | 134 | 122 | 172 | ERR 41367 | ERR 45014 | 204 | ERR 594 | ERR 0 |
| `lab-2bit-dac/circuit.json` | 1372 | 325 | 972 | 717 | 597 | 523 | 562 | 181 | 214 | 319 | ERR 39757 | ERR 45010 | ERR 320 | ERR 665 | ERR 0 |
| `lab-amp-horn/circuit.json` | 50 | 392 | 506 | 435 | 580 | 448 | 602 | 89 | 106 | 160 | ERR 18821 | 23953 | 347 | ERR 657 | ERR 0 |
| `lab-applause-meter/circuit.json` | 895 | 329 | 1249 | 776 | 1160 | 462 | 561 | 643 | 240 | 195 | 1389 | 2030 | 192 | 754 | ERR 0 |
| `lab-astable-blinker/circuit.json` | 748 | 405 | 559 | 603 | 460 | 448 | 453 | 100 | 120 | 245 | 3968 | 6543 | 220 | ERR 1051 | ERR 0 |
| `lab-battery-threshold/circuit.json` | 1394 | 333 | 595 | 601 | 524 | 665 | 515 | 151 | 132 | 188 | 7401 | 10276 | 252 | 1135 | ERR 0 |
| `lab-ce-vs-follower/circuit.json` | 780 | 430 | 534 | 448 | 538 | 490 | 502 | 167 | 199 | 375 | 19973 | 32382 | 265 | ERR 880 | ERR 0 |
| `lab-counter-timer/circuit.json` | 2300 | 468 | 2286 | 1333 | 874 | 851 | 986 | 329 | 190 | 446 | ERR 45019 | ERR 45071 | 366 | ERR 744 | ERR 0 |
| `lab-lc-oscillator/circuit.json` | 707 | 716 | 951 | 587 | 620 | 503 | 558 | 104 | 123 | 304 | 1902 | 3495 | 325 | ERR 707 | ERR 0 |
| `lab-led-light-sensor/circuit.json` | 674 | 369 | 669 | 491 | 543 | 451 | 617 | 145 | 152 | 281 | 4950 | 6508 | 219 | ERR 658 | ERR 0 |
| `lab-led-threshold/circuit.json` | 819 | 534 | 759 | 792 | 543 | 512 | 677 | 96 | 183 | 155 | 7573 | 14589 | 312 | ERR 978 | ERR 0 |
| `lab-liquid-level/circuit.json` | 436 | 374 | 508 | 460 | 399 | 480 | 580 | 122 | 417 | 277 | 4360 | 4828 | 148 | ERR 652 | ERR 0 |
| `lab-meter-shunt/circuit.json` | 870 | 759 | 478 | 527 | 440 | 423 | 470 | 80 | 159 | 152 | 3543 | 7131 | 152 | ERR 604 | ERR 0 |
| `lab-motor-speed/circuit.json` | 2268 | 375 | 1315 | 1272 | 979 | 841 | 1232 | 162 | 257 | 280 | ERR 45025 | ERR 45040 | 722 | ERR 747 | ERR 0 |
| `lab-motorboat/circuit.json` | 3194 | 785 | 1087 | 864 | 684 | 554 | 733 | 169 | 245 | 264 | 19911 | 25941 | 193 | ERR 1062 | ERR 0 |
| `lab-nand-code-lock/circuit.json` | 1480 | 762 | 902 | 741 | 622 | 530 | 760 | 346 | 190 | 611 | ERR 45020 | ERR 45021 | ERR 274 | ERR 699 | ERR 0 |
| `lab-noise-drum/circuit.json` | 952 | 547 | 934 | 705 | 566 | 564 | 627 | 155 | 130 | 203 | 4315 | 5561 | 216 | ERR 993 | ERR 0 |
| `lab-power-matching/circuit.json` | 287 | 338 | 478 | 383 | 397 | 449 | 399 | 75 | 111 | 130 | 1803 | 2406 | 409 | ERR 579 | ERR 0 |
| `lab-schmitt-clap/circuit.json` | 2196 | 2133 | 994 | 749 | 560 | 492 | ERR 120031 | 141 | 147 | 213 | ERR 45007 | ERR 45048 | 511 | ERR 1447 | ERR 0 |
| `lab-toggle-flip-flop/circuit.json` | 1900 | 385 | 4590 | 852 | 829 | 488 | ERR 120012 | 127 | 194 | 401 | 11928 | 19615 | 350 | 1548 | ERR 0 |
| `lab-touch-darlington/circuit.json` | 412 | 414 | 3892 | 635 | 510 | 621 | ERR 120025 | 126 | 124 | 182 | 6668 | 13457 | 219 | 859 | ERR 0 |
| `lab-touch-paper/circuit.json` | 590 | 344 | 3694 | 586 | 569 | 503 | 752 | 116 | 103 | 137 | 7977 | 10747 | 313 | ERR 689 | ERR 0 |
| `pc105-instruction-decoder/circuit.json` | 1191 | 851 | 1331 | 1065 | 755 | 598 | 742 | 263 | 174 | 175 | ERR 45100 | ERR 45118 | 618 | ERR 723 | ERR 0 |
| `pc114-alu-flags/circuit.json` | 13842 | 3571 | 7182 | 5222 | 4314 | 2448 | ERR 120028 | 3494 | 3337 | 620 | ERR 45044 | ERR 45119 | 3295 | ERR 1056 | ERR 0 |
| `pc28-logic-interlock/circuit.json` | 9 | 557 | 6504 | 735 | 634 | 558 | 498 | 160 | 283 | 197 | 9759 | 11195 | 198 | ERR 744 | ERR 0 |
| `pc83-gluecksrad/circuit.json` | 1829 | 608 | 1578 | 1315 | 1561 | 1260 | 995 | 220 | 258 | 264 | ERR 45028 | ERR 45028 | 561 | ERR 1051 | ERR 0 |
| `pc90-74hc08-and-gate/circuit.json` | 17 | 2184 | 1052 | 737 | 507 | 544 | 572 | 97 | 86 | 126 | 4001 | 6244 | 257 | ERR 697 | ERR 0 |
| `pc93-nand-is-universal/circuit.json` | 255 | 762 | 857 | 694 | 726 | 587 | 564 | 120 | 142 | 150 | ERR 45011 | ERR 45043 | ERR 214 | ERR 609 | ERR 0 |
| `pico03-two-tasks/circuit-flat.json` | 10 | 454 | 863 | 791 | 661 | 460 | 559 | 62 | 76 | 100 | 705 | 827 | 157 | ERR 611 | ERR 0 |
| `school-led-people-dog-3aa-220/circuit.json` | 32 | 417 | 945 | 775 | 630 | 592 | ERR 120023 | 121 | 117 | 150 | 3005 | 3093 | 314 | ERR 790 | ERR 0 |
| `school-miniorgan-107056/circuit.json` | 2411 | 556 | 4712 | 1344 | 1147 | 778 | 971 | 169 | 415 | 250 | 35997 | 35740 | 491 | ERR 1073 | ERR 0 |
| `z80-bench/circuit.json` | 6137 | 2151 | 3141 | 2292 | 954 | 1554 | 1253 | 972 | 4133 | 1229 | ERR 45102 | ERR 45125 | ERR 807 | ERR 542 | ERR 0 |
| `pc118-eight-bit-machine/circuit.json` | 18415 | 12811 | 63933 | 60463 | 24866 | 32705 | ERR 120100 | 86503 | 23896 | 2113 | ERR 230 | ERR 167 | 191787 | ERR 1734 | ERR 0 |
| `pc117-microcoded-machine/circuit.json` | 30407 | 6575 | 30796 | 24026 | 8499 | 18920 | 104610 | 21340 | 10756 | 1575 | ERR 186 | ERR 198 | 84025 | ERR 1942 | ERR 0 |
| `pc110-the-machine/circuit.json` | 31793 | 8676 | 34500 | 25464 | 10511 | 16648 | 93021 | 14828 | 13348 | 3579 | ERR 487 | ERR 156 | 41659 | ERR 1105 | ERR 0 |

