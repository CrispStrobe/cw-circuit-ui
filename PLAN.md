# cw-circuit-ui — plan

Open, scoped work only. Read this whole file before starting. Finished work
goes to `HISTORY.md`; background is in `docs/PROJECT.md`; the method for the
schematic and interop lanes (oracles, gate, landing rules) is `AGENTS.md`;
machine paths are in the gitignored `DEV.md`. Claim a lane here before you
start; move it to `HISTORY.md` when it lands.

## State (2026-12-26)

- **Schematics.** Stage 11y records 42 readability defects on 17 of 2,547
  sheets. There are 24 broken pairs, 12 crossings and 6 islands. See
  `docs/SCHEMATIC-READABILITY-PLAN.md` for the stage results. These are
  gallery layout counts. Check imported pins separately in the designer.
  Full gates run on a Kaggle CPU kernel as described in `AGENTS.md`.
- **Interop:** every exporter round-trips the sample exactly (KiCad sch/net,
  EAGLE, EasyEDA, SPICE, LTspice, Wokwi, Circuit JSON); importers never drop
  an unknown part (`generic_ic`).

## Lanes in progress

- **SCHEM-EXT-GOLDENS** *(oracle only, done)* — 58 open-hardware KiCad
  sheets as reference drawings in the private oracle corpus (never in this
  repo). Use them as evidence for conventions, via
  `scripts/golden-panel-stats.mjs`.

## Next schematic tasks, in order

Each task is one stage of the `AGENTS.md` loop: measure, gate, test, ledger.

1. **Machine sheets after 11y** (pc118 9, pc117 7, pc110 5, pc109 0).
   - Together the first three account for half the remaining defects.
     Measure long control pairs and single-gate islands first. Review
     the final-variant experiments at the end of the ledger before
     adding search. A worker keeps the editor responsive but each extra
     candidate still delays the drawing.
   - Use `scripts/schematic-probe.mjs` per sheet; judge with
     `scripts/schematic-quick.mjs`, gate only the PR head.
   - Done when: the gate shows fewer defects and no sheet worse.
2. **Check the exported drawing against the imported circuit.** Include
   schematic-only pins and long headers. Compare visible connectivity
   through copper, junctions and labels independently of pin net IDs.
   Keep the private reference sheets outside the repository.
   - Also review the upright resistors on pc98 (ra1) and pc99 visually.
     Both now score zero. Check that the signal lead faces the switch
     row without passing an adjacent pin before changing placement.
3. **Mid-size sheets (11–60 symbols).** Shunts still
   placed away from their net (`board-prechin`: two dividers on adjacent ADC
   pins), island/crossing trades. List them by class with
   `scripts/schematic-sheets.mjs --from <rows> --where 'r.symbols > 10 && r.symbols <= 60'`.
4. **Multi-unit chips: the rest (stage 11t landed the split).**
   `src/model/schematic-units.js` draws each fully wired section as its own
   triangle or gate (U1A, U1B), the supply on unit A of an op-amp or on a
   rest box `:P` of a gate chip, as a candidate the cost judges. Open:
   - Machines keep their boxes (units scatter the glue gates: pc118 15 -> 28
     when forced). Units placed near the pins they serve, then judge again.
   - The goldens and both exporters still draw whole chips (`noUnits`);
     redraw the 10 goldens with multi-unit chips per unit, then drop it there.
5. **Op-amp idioms: seat them during placement.** The inverting /
   non-inverting templates (11t) work where there is room (lab-opamp-gain
   u1A); on a crowded sheet every offset collides (its u1B). Seat an
   idiom's parts as one cluster in the grid instead of moving them after;
   add follower and comparator-with-reference.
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
