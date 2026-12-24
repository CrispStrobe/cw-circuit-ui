# cw-circuit-ui — plan

Open, scoped work only. Read this whole file before starting. Finished work
goes to `HISTORY.md`; background is in `docs/PROJECT.md`; the method for the
schematic and interop lanes (oracles, gate, landing rules) is `AGENTS.md`;
machine paths are in the gitignored `DEV.md`. Claim a lane here before you
start; move it to `HISTORY.md` when it lands.

## State (2026-12-22)

- **Schematics:** 2,547 corpus sheets, about 190 readability defects after
  stages 11j-11n (192 = 185 fixable + 7 structural at the gate, before the
  ttl-clock-module fix; 257 after 11i, 1,976 on 2026-12-19), 2,475 sheets
  defect-free. Truth audit clean, 50/50 goldens equivalent, O3 agreement
  73 %. On the 50 golden circuits ours have 16 defects, the hand drawings
  38. Per-stage ledger: `docs/SCHEMATIC-READABILITY-PLAN.md` (stages 1 to
  11n). Full gates run on a Kaggle CPU kernel (`DEV.md` says how).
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

1. **Machine sheets after 11q** (pc117 12, pc110 10, pc109 7, pc118 15).
   - Most remaining label pairs are long control lines (100-1300 px), which
     people label too; the fixable part is crossings on bundles between
     stacked chips (pc109: pc.q0..q3 -> buf_pc on alternating sides) and two
     chips driving one LED column.
   - Use `scripts/schematic-probe.mjs` per sheet; judge with
     `scripts/schematic-quick.mjs`, gate only the PR head.
   - Done when: the gate shows fewer defects and no sheet worse.
2. **Upright pendants beside a switch bank** (pc98 ra1, pc99): the
   resistor's signal lead is at its top, so its leg passes the next switch
   pin and is refused. Seat it with the signal lead facing the pin row.
3. **Mid-size sheets (11–60 symbols).** Shunts still
   placed away from their net (`board-prechin`: two dividers on adjacent ADC
   pins), island/crossing trades. List them by class with
   `scripts/schematic-sheets.mjs --from <rows> --where 'r.symbols > 10 && r.symbols <= 60'`.
4. **Multi-unit chips drawn per unit** (op-amps lm358 ×26, lm324, lm339,
   lm393; gates 74hc00/08/04/32/86 on ~80 sheets). A part with sections
   (`1_pos/1_neg/1_out`, `1a/1b/1y`) is one labelled box today; people draw
   one triangle or gate per used section and the supply once.
   - Split at the projection's input: one symbol per wired section (id
     `u1`, `unit: 'A'`, designator U1A), supply pins on unit A's art
     (`opamp_pwr` already draws V+ / V− on the triangle).
   - Every consumer that maps a symbol back to its part must read `part`
     or `unit` (SchematicPanel selection, the read-back gates
     `schematic-rendered-netlist`, `schematic-electrical-correspondence`,
     golden-compare); list them with `git grep "symbols.find\|symById"`.
   - Done when: the read-back gates pass, the gate shows no sheet worse,
     and the idiom survey can recognise op-amp stages on the units.
5. **Op-amp idioms** (after 4): inverting and non-inverting amplifier,
   follower, comparator with a divider reference; feedback resistor drawn
   above the amp. Templates as candidates (11r), measured with
   `scripts/schematic-idioms.mjs --shape`.
6. **More idiom templates where the survey shows misses**: 555 astable
   without Rb or with a potentiometer as Ra (lab-hearing-sweep,
   lab-pitch-probe); the switch's load above the collector costs a defect
   on most sheets, so look at which route it costs first (contact sheet).

7. **Found on the contact sheet, scored 0 by every metric** (visual review
   of 8 random clean sheets, 2026-12-24):
   - A generic 555 box's facing pin names share rows and run together
     (`controldischarge`, `triggerreset`; audit class V, a ratchet). Give
     the 555 a fixed datasheet layout whose two sides never name the same
     row, or stagger the rows. 47 sheets.
   - `earth` (8) and `light_path` (13) are drawn as empty boxes away from
     the circuit (lab-crystal-set, lab-reflex-radio, lab-colour-sensor).
     Earth is a ground connection: draw the earth glyph on its net. A light
     path couples an emitter to a sensor optically: a dashed arrow between
     them, or nothing.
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
