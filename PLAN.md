# cw-circuit-ui — plan

Open, scoped work only. Read this whole file before starting. Finished work
goes to `HISTORY.md`; background is in `docs/PROJECT.md`; the method for the
schematic and interop lanes (oracles, gate, landing rules) is `AGENTS.md`;
machine paths are in the gitignored `DEV.md`. Claim a lane here before you
start; move it to `HISTORY.md` when it lands.

## State (2026-12-22)

- **Schematics:** 2,547 corpus sheets, 293 readability defects on master
  (1,976 on 2026-12-19), 2,458 sheets defect-free. Truth audit clean,
  50/50 goldens equivalent, O3 agreement 73 %. On the 50 golden circuits
  ours have 33 defects, the hand drawings 38. Per-stage ledger:
  `docs/SCHEMATIC-READABILITY-PLAN.md` (stages 1 to 11h).
- **Interop:** every exporter round-trips the sample exactly (KiCad sch/net,
  EAGLE, EasyEDA, SPICE, LTspice, Wokwi, Circuit JSON); importers never drop
  an unknown part (`generic_ic`).

## Lanes in progress

- **SCHEM-MACHINE-PAIRS (stage 11i)** — branch `feat/schematic-machine-pairs`
  (WIP commit, not yet a PR). Two changes:
  - `opts.pairFirst`: when a generic box overflows a side, pins of two-pin
    nets keep the side facing their partner before bus pins. On by default
    for machine sheets (70+ symbols), a candidate for 31–100.
  - The stage-9 machine sweep places boxes on the half-pitch grid (9 px,
    `opts.noGridY` switches it off). Fractional heights put a wire 4.7 px
    from a pin row (`leaderEndNear` on pc110).

  Measured so far: pc110 22→18, pc117 33→19, pc118 40→25, pc109 19→16. The
  full gate (against master's rows scored with the structural scorer) was
  running at handoff.

  **Remaining:**
  1. Read the gate (worse sheets, audit, goldens, suite).
  2. Write a test that fails with `pairFirst` off: a generic box whose
     overflow pins face away.
  3. Ledger entry "Stage 11i".
  4. PR, then merge on green.
- **SCHEM-STRUCTURAL** — PR #298 (merge-on-green watcher). The scorer
  reports `structural` (pull-down bank crossings, bus label pairs) apart from
  `fixable`. Master: 293 = 277 fixable + 16 structural. When it has landed,
  move it to `HISTORY.md`.
- **SCHEM-EXT-GOLDENS** *(oracle only, done)* — 58 open-hardware KiCad
  sheets as reference drawings in the private oracle corpus (never in this
  repo). Use them as evidence for conventions, via
  `scripts/golden-panel-stats.mjs`.

## Next schematic tasks, in order

Each task is one stage of the `AGENTS.md` loop: measure, gate, test, ledger.

1. **Machine sheets after 11i** (pc118, pc117, pc110, pc109: still about
   80 defects).
   - What is left: point-to-point gate wires drawn as labels (`inv2.3Y` →
     `or1.1A`), islands of single gates, crossings on pc118 (8).
   - Start by listing each broken pair's two pins: side, position,
     distance. Then find which routing step refused it.
   - Done when: the gate shows fewer defects and no sheet worse.
2. **Candidate choice sees only `layoutCost`, an approximation of the
   scorer.**
   - Its text classes are approximate; for example pc106's `pairFirst`
     candidate scores 4 but is not chosen (5).
   - Make `layoutCost` count `textOnCopper`, `textOnLeader` and
     `leaderEndNear` exactly as the scorer does.
   - Done when: the candidates chosen on the corpus equal the scorer-best
     candidate on at least 95 % of the sheets that have candidates.
3. **Mid-size sheets (11–60 symbols, about 160 defects).** Shunts still
   placed away from their net (`board-prechin`: two dividers on adjacent ADC
   pins), island/crossing trades. List them by class with
   `scripts/schematic-sheets.mjs --from <rows> --where 'r.symbols > 10 && r.symbols <= 60'`.
4. **Circuit idioms (owner decision needed before building).** An astable
   multivibrator (`lab-astable-tone`) scores 2 but has no recognisable
   shape.
   - It needs templates for known topologies, plus a new oracle to judge
     them; the scorer cannot see shape.
   - Ask the owner (interview style, with options) before starting.
5. **Textbook conventions from the KiCad panel:** connector/header
   orientation, op-amp feedback drawn above the amp. Each must hold on
   several sheets first (`AGENTS.md` 4.3).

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
