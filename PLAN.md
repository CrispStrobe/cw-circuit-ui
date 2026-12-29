# cw-circuit-ui — plan

Open, scoped work only. Read this whole file before starting. Finished work
goes to `HISTORY.md`; background is in `docs/PROJECT.md`; the method for the
schematic and interop lanes (oracles, gate, landing rules) is `AGENTS.md`;
machine paths are in the gitignored `DEV.md`. Claim a lane here before you
start; move it to `HISTORY.md` when it lands.

## State (2026-12-28)

- **Schematics** have zero scored readability defects on all 2,547
  gallery sheets. The full gate on `2971a484` checked 48,285 connected
  pins in exported SVGs. It passed the truth audit with the same Q2
  census (89 leads on 71 sheets) and all 50 electrical comparisons.
  O3 agreement was 75%. The floor comparison counted zero defects on
  generated drawings and 40 on the hand drawings. The watch counts
  are 107 backtracks, 20 long pairs and 15 separated units.
  The #322 survey included followers and comparators. It found
  52 / 55 op-amp shapes and
  435 / 626 shapes overall. See the [ledger](docs/SCHEMATIC-READABILITY-PLAN.md)
  for measurements and the [SVG readback](docs/SCHEMATIC-AUDIT.md#saved-svg-readback)
  for checking imports separately.
- **Interop:** every exporter round-trips the sample exactly (KiCad sch/net,
  EAGLE, EasyEDA, SPICE, LTspice, Wokwi, Circuit JSON); importers never drop
  an unknown part (`generic_ic`).

## Lanes in progress

- **SCHEM visible DC rails** Codex from e888684c, fix/visible-source-1229.
  Audit every app circuit for sources drawn only with ports. Attach DC
  supplies visibly to real loads and verify saved electrical connectivity.

- **SCHEM app gallery leads and clearance** Codex from 8d0fdec2,
  fix/gallery-leads-1229. Check translated lead endpoints on Night Light
  and CP1 and separate resistor bodies on the four-bit adder. Verify
  both the reference corpus and the registered app examples.

- **SCHEM shift-register inputs** Codex from 5f5b7a8d,
  fix/bank-input-side-1229. Check whether a controller between LED
  branches can sit on the input side of a shift register. Measure
  signal order, direct wires and exported connections on both layouts.

- **SCHEM split chip supply placement** Codex from f5f46ca4,
  fix/power-unit-distance-1229. Bring isolated supply sections closer
  to a matching gate. Check saved connections, label counts, clearance
  and time on the nine flagged sheets and the full reference set.

- **Wired CGA PC boot** Codex from 96aa54ec in /private/tmp/cw-cga-boot-1229.
  Add an interactive empty-drive CGA boot in scheduled PC execution,
  expose the CGA and VGA demos from the drive controls, verify user media
  priority, and update the wired PC guide.

- **SCHEM indicator banks** Codex from 888cb281, fix/indicator-banks-1229.
  Keep parallel LED outputs together where a controller can drive the
  whole bank on one side. Preserve direct wires and check both layouts.

- **SCHEM bank clearance** Codex from e8575d35, fix/bank-clearance-1229.
  Separate pull-down resistor bodies in dense switch banks, including
  the board-free Z80 bench. Preserve the mechanical overlap check.
  Integration follow-up in integration/schematic-1229 includes shunts
  sharing a pipeline driver terminal on the VHF tracking receiver.
  Measure residual symbol clearance in fix/shunt-spacing-1229 on app
  sheets including feedback resistors, banks and detector capacitors.

- **SCHEM-EXT-GOLDENS** *(oracle only, done)* — 58 open-hardware KiCad
  sheets as reference drawings in the private oracle corpus (never in this
  repo). Use them as evidence for conventions, via
  `scripts/golden-panel-stats.mjs`.

## Next schematic tasks, in order

Each task is one stage of the `AGENTS.md` loop: measure, gate, test, ledger.

1. **Watch counts: score what the defect count misses.** Three rounds
   tuned one metric; the contact sheets show faults it cannot see. Count
   them (`schematic-score.js` `WATCH_KEYS`, never in the layout cost) and
   ratchet their corpus totals (`totals.watch`): `backtracks` (a wire
   looping round its part), `longPairs` (a two-pin wire over 800 px: glue
   far from its pin), `unitsApart` (a split chip's supply box over 400 px
   from its units). Then fix by them, each a candidate judged on cost.
   Stage 11x-watch (#319): faceTurn, nearWatched,
   unitsNear as final-drawing tries kept on cost <= and a falling watch
   count; on the 182 sheets <= 60 symbols with a watch count backtracks
   239 -> 106, longPairs 38 -> 20, unitsApart 37 -> 7, defects unchanged.
   Left: loops that are the circuit (followers, latches), whole chips, the
   6502/Z80 glue gates, the machines (> 60 symbols get no tries).
2. **Keep indicator banks together.** In a sample of 12 clean drawings,
   arduino-05-arrays, arduino-05-for-loop-flat.pico and
   arduino-05-switch-case-2.pico each put one LED on the opposite side
   of the controller from the rest of the bank. Compare a single bank
   against the existing drawing. Preserve direct wires, zero defects
   and watch counts. Check bus shapes and label changes as well.
3. **How people draw: agreement with the hand drawings (O3).** The
   defect count is near zero; O3 is not. Stage 12a mirrors a sheet drawn
   backwards; stage 12c stands rail chains as columns over the pin they
   feed (O3 on the goldens 76.2 -> 79.6, orient 71 -> 79 %). Stage 12b,
   a convention tie-break, was dropped (no golden gained, one sheet worse).
   Measured on the goldens: rail parts upright with the supply end outward
   (180 / 240, none reversed), flow left to right (34 / 35), batteries
   left of the outputs (17 / 17), depth already matched.
   Stage 12d draws a pipeline sheet (chips in 3+ stage columns) in
   columns by signal depth (pc114 h 33 -> 87 %, lab-counter-timer 58 ->
   75 %; goldens pair-weighted h 52.7 -> 60.6 %, panel unchanged).
   Stage 12e seats chains of transistor stages left to right in chain
   order (lab-noise-drum h 24 -> 76 %, lab-motorboat 36 -> 64 %; goldens
   O3 79.6 -> 80.6, lab-astable-tone 1 -> 0 defects).
   Open: sibling order at one depth (lab-schmitt-clap's input network);
   motorboat's bias resistors under their transistors (orient). Judge
   every change on the 58 external KiCad sheets too (SCHEM-EXT-GOLDENS:
   O3 64 %, h only 26-29 %), so the 50 goldens are not overfitted.
4. **Dense imports.** Worker previews are live. Reduce time to the
   final drawing for wide connectors. Compare median and tail latency
   separately and keep checking [saved connections](docs/SCHEMATIC-AUDIT.md#saved-svg-readback).
5. **Multi-unit chips: the rest (stage 11t landed the split).**
   `src/model/schematic-units.js` draws each fully wired section as its own
   triangle or gate (U1A, U1B), the supply on unit A of an op-amp or on a
   rest box `:P` of a gate chip, as a candidate the cost judges. Open:
   - Machines over 100 symbols keep their boxes; 71-100 get one units
     layout (11x) if the grid does not finish first. A chip's supply box
     stands apart from its units (`unitsApart`); a patch that seats it by
     its first unit is in the lab (`unitsNear`: pc110 reads better, but
     costs a defect on pc110's units drawing and two on pc109).
   - Done (11x-units-export): both exporters and the goldens draw units.
     circuitikz draws op-amps / gates as `op amp` / logic-port nodes, Circuit
     JSON one schematic_component per unit on the chip's source_component;
     the 10 goldens with such chips are redrawn per unit and golden-check
     projects them per unit. Open: golden-panel-stats still pairs by id.
6. **Op-amp idioms: seat them during placement.** The inverting /
   non-inverting templates (11t) work where there is room (lab-opamp-gain
   u1A); on a crowded sheet every offset collides (its u1B). Seat an
   idiom's parts as one cluster in the grid instead of moving them after;
   add follower and comparator-with-reference.
   Stage 11x-idioms landed the cluster (`idiomCluster`) and the follower and
   comparator idioms: op-amp shape 26/34 -> 32/34 (with the new idioms
   41/55 -> 52/55), full gate 18 defects, worse 0, backtracks 114 -> 113.
   Left: lab-precision-rectifier's follower load; lab-crossfade's LED
   chains now hang off a `u1A.-` label pair instead of the feedback loop
   (0 defects either way, but the label reads worse: count label pairs
   that a short wire could replace).
7. **More idiom templates where the survey shows misses**: 555 astable
   without Rb or with a potentiometer as Ra (lab-hearing-sweep,
   lab-pitch-probe); the switch's load above the collector costs a defect
   on most sheets, so look at which route it costs first (contact sheet).

8. **Found on the contact sheet, scored 0 by every metric** (visual review
   of 8 random clean sheets, 2026-12-24):
   - `earth` now has its glyph (11t), but on the ground net it also gets a
     GND port on its own lead. Dropping that port needs the three read-back
     checks (audit, rendered-netlist, electrical-correspondence) to count an
     earth glyph as its net's ground sign; they join by label text today.
   - Series chains double back (pc98: led1 -> rl1, the resistor on the side
     its LED faces away from, so the wire loops round both). Scored 0.
     Measured 2026-12-25 (a two-pin unlabelled net whose partner lies more
     than 30 px behind the pin's facing): 0 on 400 sheets of <= 20 symbols,
     29 on 18 of the 75 sheets of 21-60 symbols, no dominant pair (LED ->
     resistor 3+2, gate -> gate 2+2+1, wiper 2+1). A general rule is wanted
     (a two-lead part flips to face its partner after placement, kept on
     cost <=), not a per-kind case. A 10 px threshold counts ordinary jogs
     (68 on the small sheets): keep 30.
     Stage 11w added the rule (`faceChain`, kept on cost <=, chain by
     chain when all at once costs a defect): 29 -> 23. Left: 23 on 16
     sheets, mostly gate -> gate inside a package (a gate unit is a box,
     not a two-lead part) and wipers (three pins).
   - On lab-led-heat-light two dashed arrows cross each other. Check
     conflicts between optical paths as well as intervening bodies.
     On lab-lens-focus check the short arrow beside the sensor name.
   - Measure each with a new scorer class first (count per sheet), then fix.

Known structural limits (do not chase them):
- DIP-switch pull-down banks cost 0+1+…+(n−1) crossings in any placement
  (pc96: 6 of its 8 crossings).
- Bus labels: `structPairs`.

## Interop tasks

- Logisim `.circ` import (clean-room).
- Widen the bare LTspice writer: 11 % of circuits classed without the
  identity sidecar.
- Verilog import.
- A header seated on a breadboard still takes the 8-hole footprint;
  `params.pins` should size it (17 call sites).

## Other lanes of this repo (owned elsewhere; read their docs first)


- **Breadboard computers:** `docs/BREADBOARD-ROADMAP.md` UI-01..UI-20.
  Start with DIP-16 seating and the missing stack lessons.
- **Circuit/instrument campaign:** `docs/CIRCUIT-INSTRUMENT-NEXT.md`, five
  ordered tasks.
- **Real parts:** `ROADMAP.md` X1.7. Re-rank from the 8,280 LTspice rows;
  one engine + face + importer + UI slice per part.
- **Manufacturing loop:** `ROADMAP.md` X1.8.
- **Scope realism:** `ROADMAP.md` X2.7.
- **Instruments wave** (unclaimed): SCOPE-VCD-DEC (protocol decode + `.vcd`
  export), HUD-PINVIEW (live pin HUD with aliases), UI-ANNOTATE (note cards,
  N-gang parts), UI-MAKER-PARTS (faces/footprints for mcp23017, pcd8544,
  adxl345, sht3x, ds1621, w5500, blue_pill, esp32_devkit, esp32_c3),
  RENAME-CW (`bw-*` → `cw-*` in one coordinated wave). "Done when" for each
  is in `HISTORY.md` under "Next-wave specs (2026-12)".
- **UI wiring wave (CLAIMED by antigravity, 2026-12-19):** UI-ENERGY-CANVAS,
  UI-SCOPE-GPU, UI-SIGNALS-SPECTRUM, UI-TOLERANCE-BANDS, UI-INSPECTOR-CALC,
  UI-REPORTS-SHARE (models merged in #257–#259). Specs are in `HISTORY.md`
  under the same heading.

## Blocked (needs someone else)

- **sb3-creator corpus:**
  - `pico01-blink` has no wires.
  - `eater6502-full-build` seats `kbd` d0/d1 and `bargraph` a0/k0 on
    empty columns.
  - 70 seated attiny88 benches need a re-seat after the footprint fix
    (980 legs; wants an explicit owner go-ahead, after the rename).
- **brickwright-lite** vendors an old copy of this repo. Sync it, then
  re-render its four baselines and look at them.
- **Datasheet check:** does `w65c02` have VSS on two pins? (A candidate from
  the footprint survey, `HISTORY.md`.)
- **Engine pin floor:** a local `npm test` needs a cw-board at least as new
  as the palette (`palette-engine-coverage`). Make the mismatch fail loudly.
