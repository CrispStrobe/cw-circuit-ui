# cw-circuit-ui — plan

Open, scoped work only. Read this whole file before starting. Finished work
goes to `HISTORY.md`; background is in `docs/PROJECT.md`; the method for the
schematic and interop lanes (oracles, gate, landing rules) is `AGENTS.md`;
machine paths are in the gitignored `DEV.md`. Claim a lane here before you
start; move it to `HISTORY.md` when it lands.

## State (2026-12-26)

- **Schematics:** 2,547 corpus sheets. Master (after #314) has 42
  readability defects, all fixable, 2,530 sheets defect-free (257 before
  stage 11j, 1,976 on 2026-12-19). Stage 11z (two round-3 lanes) is gating
  toward about 18. Oracles on master b92cdb1, full gate 2026-12-26: truth
  audit clean (only Q2, not a defect, 71 / 89 unchanged), 50 / 50 goldens
  equivalent, O3 agreement 75 % (73 % on 12-22); on the 50 golden circuits
  ours have 6 defects, the hand drawings 38 (16 vs 38 on 12-22); op-amp
  idiom shape 26 / 34 (76.5 %, unchanged), corpus idiom shape 409 / 605
  (67.6 %, first measured). Per-stage ledger:
  `docs/SCHEMATIC-READABILITY-PLAN.md` (stages 1 to 11z). Full gates run on
  a Kaggle CPU kernel in about 20 min since the line-rules router (`DEV.md`
  says how). Gallery counts only: check imported pins separately in the
  designer (SCHEM-PARITY, 2026-12-26).
- **Interop:** every exporter round-trips the sample exactly (KiCad sch/net,
  EAGLE, EasyEDA, SPICE, LTspice, Wokwi, Circuit JSON); importers never drop
  an unknown part (`generic_ic`).

## Lanes in progress

- **C18** (Codex, feat/c18-wired-returns). Wire nested CALL and RET through a program ROM, counter and four-bit stack RAM in the computer ladder.

- **SCHEM-VISIBLE** (Codex, 2026-12-27). Check connectivity in saved SVGs
  independently of pin net IDs, including imported chips and long headers.
  Improve machine wiring on sheets above 60 symbols and visually review
  switch banks and awkward routes. Coordinate with the separate watch
  work on smaller sheets. Keep the existing scores and electrical checks.

- **SCHEM-EXT-GOLDENS** *(oracle only, done)* — 58 open-hardware KiCad
  sheets as reference drawings in the private oracle corpus (never in this
  repo). Use them as evidence for conventions, via
  `scripts/golden-panel-stats.mjs`.

- **386DX-VGA** (Codex, feat/wired-386dx-vga-pc). Adopt cw-board #986,
  add a VGA PC lesson alongside the CGA PC and verify boot, display and
  wiring through the saved Circuit Designer document.

## Next schematic tasks, in order

Each task is one stage of the `AGENTS.md` loop: measure, gate, test, ledger.

1. **Watch counts: score what the defect count misses.** Three rounds
   tuned one metric; the contact sheets show faults it cannot see. Count
   them (`schematic-score.js` `WATCH_KEYS`, never in the layout cost) and
   ratchet their corpus totals (`totals.watch`): `backtracks` (a wire
   looping round its part), `longPairs` (a two-pin wire over 800 px: glue
   far from its pin), `unitsApart` (a split chip's supply box over 400 px
   from its units). Then fix by them, each a candidate judged on cost.
   Stage 11x-watch (branch lane/watch-counts, gating): faceTurn, nearWatched,
   unitsNear as final-drawing tries kept on cost <= and a falling watch
   count; on the 182 sheets <= 60 symbols with a watch count backtracks
   239 -> 106, longPairs 38 -> 20, unitsApart 37 -> 7, defects unchanged.
   Left: loops that are the circuit (followers, latches), whole chips, the
   6502/Z80 glue gates, the machines (> 60 symbols get no tries).
2. **The last defects** (about 18 after 11z): glue outputs to other blocks
   on pc117 / pc118 (inv2 -> buffer /OE, and3 / and4 -> register clocks),
   pc118's carry wire between two adders in one column, pc110's inv3
   overflow; z80-bench cpu.clk -> acia.e, i8086 ppi86.csb -> deci.y3b,
   lab-astable-tone. Most are structural in the current placement; see the
   "still open" notes of stages 11x-small-3 and 11x-machines-3.
3. **Check the exported drawing against the imported circuit.** Include
   schematic-only pins and long headers. Compare visible connectivity
   through copper, junctions and labels independently of pin net IDs.
   Keep the private reference sheets outside the repository.
   - Also review the upright resistors on pc98 (ra1) and pc99 visually.
     Both now score zero. Check that the signal lead faces the switch
     row without passing an adjacent pin before changing placement.
4. **Multi-unit chips: the rest (stage 11t landed the split).**
   `src/model/schematic-units.js` draws each fully wired section as its own
   triangle or gate (U1A, U1B), the supply on unit A of an op-amp or on a
   rest box `:P` of a gate chip, as a candidate the cost judges. Open:
   - Machines over 100 symbols keep their boxes; 71-100 get one units
     layout (11x), pc110 now wins with boxes (5 vs 6). A chip's supply box
     stands apart from its units (`unitsApart`); a patch that seats it by
     its first unit is in the lab (`unitsNear`: pc110 reads better, but
     costs a defect on pc110's units drawing and two on pc109).
   - Done (11x-units-export): both exporters and the goldens draw units.
     circuitikz draws op-amps / gates as `op amp` / logic-port nodes, Circuit
     JSON one schematic_component per unit on the chip's source_component;
     the 10 goldens with such chips are redrawn per unit and golden-check
     projects them per unit. Open: golden-panel-stats still pairs by id.
5. **Op-amp idioms: seat them during placement.** The inverting /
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
6. **More idiom templates where the survey shows misses**: 555 astable
   without Rb or with a potentiometer as Ra (lab-hearing-sweep,
   lab-pitch-probe); the switch's load above the collector costs a defect
   on most sheets, so look at which route it costs first (contact sheet).

7. **Found on the contact sheet, scored 0 by every metric** (visual review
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
   - The optical arrow crosses bodies when emitter and receiver sit apart
     (lab-colour-sensor): pull them together in placement.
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
