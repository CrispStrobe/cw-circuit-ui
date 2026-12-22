# cw-circuit-ui — history

Finished work moved out of `PLAN.md` (newest first within each section).
`PLAN.md` holds only what is open; `docs/SCHEMATIC-READABILITY-PLAN.md`
keeps the full per-stage schematic ledger.

## Schematic readability and interop lanes (2026-12-19 .. 2026-12-22)

- **SCHEM-LABEL-LANES (stages 11g-11h)** *(DONE 2026-12-22, #297)* — new
  scorer class `textOnLeader` (33 on master); leaders keep clear of label
  text and neighbours' label lanes; boxes grow away from a neighbour
  (candidate): 333 -> 293, none worse.
- **SCHEM-PENDANTS (stages 11d-11f)** *(DONE 2026-12-22, #296)* — shunts on
  3+-pin nets beside their pin, dividers stacked VCC over GND, a chip behind
  a series bank stands beyond it: 356 -> 300, none worse; the gate checks
  goldens against the app's examples.
- **SCHEM-DECAP-BANK (stage 11c)** *(DONE 2026-12-21, #294)* — decoupling
  caps in a row of upright parts; KiCad panel orientation 50.6 -> 60 %.
- **IO-HEADER-PINS + importer fallback** *(DONE 2026-12-22, #295)* — headers
  keep params.pins (1..40; the engine models p1..p8); the KiCad netlist and
  legacy importers fall back to `generic_ic`.
- **IO-GENERIC-IC** *(DONE 2026-12-21, #292)* — unknown symbols import as a
  schematic-only `generic_ic`, captioned with the symbol name.
- **IO-YOSYS + IO-CIRCUITJS** *(DONE 2026-12-21, #291)* — Yosys JSON and
  Falstad/CircuitJS import.
- **SCHEM-LAB-TOOLS** *(DONE 2026-12-21, #293)* — gate, sheet scorer, panel
  stats and merge-on-green scripts.
- **SCHEM-MAZE (stage 11b)** *(DONE 2026-12-21, #290)* — A* maze fallback
  for obstacle routes: corpus 382 -> 356 defects (islands 147 -> 134,
  brokenPairs 144 -> 131, crossings 86 -> 90).
- **SCHEM-BIG placement (stage 9)** *(DONE 2026-12-21, #289; drafted by a
  remote session, refereed here)* — machine-sheet placement: 449 -> 382;
  pc117/pc110 projection 7 s -> 2.6 s.
- **SCHEM-ORIENT (stage 10)** *(DONE 2026-12-21, #288)* — two-lead parts
  with a supply lead stand upright (VCC above, GND below), textbook loops
  and inputs: 459 -> 449; goldens orientation agreement 47 -> 60 %.
- **IO-CIRCUIT-JSON part A** *(DONE 2026-12-21, #286; drafted by a remote
  session)* — tscircuit Circuit JSON import/export with a loss report.
- **SCHEM-BIG stage 8** *(DONE 2026-12-21, #282)* — L-routes, blank
  bands, pin-aligned candidate, goldens 24 -> 50: 464 -> 459.
- **SCHEM-4E-4I** *(DONE 2026-12-19, #262)* — schematic stages 4e–4i:
  defect-free drawings 2,081 → 2,217 of 2,547, text-on-text 0.
- **SCHEM-CHANNEL-ROUTE** *(DONE 2026-12-20, #267–#269)* — stage 5a channel
  routing, 5b–5e candidate layouts (judged per sheet), faster routing, one pin
  per terminal, hub pins in runs, anchor-less art facing its partners:
  defect-free 2,217 → 2,353 of 2,547, total defects 1,976 → 1,424. Ledger:
  `docs/SCHEMATIC-READABILITY-PLAN.md`.
- **SCHEM-O3-GOLDENS** *(DONE 2026-12-20, #270)* — golden comparator
  `scripts/golden-compare.mjs` (structure: relative position, copper vs label,
  ports, orientation; report-only) and goldens batch 2 (24 in all), drafted by a
  subagent and refereed by the agent. It found what the defect counts miss:
  left/right flow agrees 35%, orientation 46% (after stage 6b, from 39%).
- **SCHEM-FLOW / -FLOOR / -ONE** *(DONE 2026-12-21, #272, #280, #278)* —
  7a partly wired nets + hand-drawn floor (`golden-compare --floor`) + audit
  K refined, with engine pin 5c538acf (cw-board #942, fixed master's ne2000
  terminal-parity failure since #271); 7b signal flow out of the MCU; 7c
  chains dropping to ground. Corpus 637 → 464 defects, O3 left/right
  35 → 49%, mean 62 → 66%. SCHEM-ONE measured and stopped: the one-defect
  sheets are island/crossing trades (I²C pull-up across SDA, as the goldens
  draw it).
- **IO-EXPORT-TRUTH** *(DONE 2026-12-21, #285: exact round trips on 255 circuits (849 held out: same), KiCad sch 5 -> 100 %, KiCad netlist 0 -> 100 %, EAGLE 2 -> 100 %, EasyEDA 90 -> 100 %, SPICE 2 -> 100 %, LTspice 2 -> 100 %, Wokwi 0 -> 100 %. The last three via an identity sidecar (`src/model/exporters/identity-sidecar.js`): ignored by simulators, dropped when the body is edited; their bare vocabulary is ratcheted separately (SPICE 12 %, LTspice 11 %, Wokwi 48 % classed). Ratchet `docs/interop-roundtrip-ratchet.json`)* — every exporter takes the
  resolved nets (breadboard-seated connections are lost today: schematic SVG/PNG export drops
  pin links in 142 of 510 sampled circuits) plus an export->import round-trip oracle with a
  ratchet. Measured on 255 circuits: EasyEDA 90 % exact, KiCad sch 5 %, KiCad netlist 0 % (our
  .net is unreadable by our own importer: pin names vs numbers), Wokwi 0 %, SPICE/LTspice 2 %.
- **LANE-PR-SERVO-UNO** *(DONE 2026-12-19, #263)* — `feat/orange-servo-palette`
  and `feat/uno-kit-water-module` landed; their engine halves in cw-board #919.
- **LAND-386-IRQ** *(DONE 2026-12-19, #263 + cw-board #919)* —
  `integrate/wired-386dx-irq-pico2` landed in both repos; `bw-board` pinned to
  cw-board `78719c94` (package now named `cw-board`, key kept). ENG-22 itself
  stays unclaimed.

## Phases 1–5 of the original build (2025)


### Phase 1: dev harness + static render ✓
- `npm init`, install wokwi-elements + @lit/react + react 18 + a dev bundler (vite)
- Hand-written netlist (the active-low LED circuit from bw-board's tests)
- Render parts on an SVG canvas with wokwi-elements, draw wires between terminals
- No interaction, no engine — just a picture
- **Commit checkpoint**

### Phase 2: wire to real Board ✓
- Import `BoardImpl` from `../bw-board/src/index.js` (relative path, no npm publish)
- Drive with the scripted-MCU fixture (same trace as bw-board's led-active-low test)
- LED brightness on screen comes from `board.ledBrightness()` — not invented
- Node voltages shown as labels, updated from `board.nodeVoltage()`
- **Commit checkpoint**

### Phase 3: interaction ✓
- Drag parts from palette onto canvas
- Draw wires by clicking terminals
- Delete parts/wires
- Turn potentiometer → `board.setControl()`
- Press button → `board.setControl()`
- LED brightness rendered from engine (opacity/glow keyed to 0…1 value)
- Buzzer tone → Web Audio oscillator from `board.buzzerTone()`
- **Commit checkpoint**

### Phase 4: inferNetlist (boundary C) ✓
- Import `inferNetlist` from bw-board
- Board starts populated from `project.stc.pins`
- Reverse warnings shown in UI as teaching ("pin P1.2 is driven but nothing is wired to it")
- User can redraw/override the inferred circuit
- **Commit checkpoint**

### Phase 5: multimeter ✓
- Two probes, placed on nodes
- V / A / Ω modes
- Resistance returns `'requires-power-off'` on a live board → UI prompts user to
  switch power off (not an error toast — the meter is behaving correctly)
- **Commit checkpoint**

## attiny88 footprint fixes (2026-08-24/25)

From the PLAN entry "attiny88 footprint — fixed, and what is NOT fixed";
the open part (the corpus re-seat) stays in `PLAN.md`.

### Fixed here

The ATtiny88 PDIP-28 top row ran in the wrong order. At column c the bottom row
is pin c+1 and the top row is pin 28-c, so the top row must read

```
PC5 PC4 PC3 PC2 PC1 PC0 [pin 22] PC7 AVCC PB5 PB4 PB3 PB2 PB1
```

Corrected in BOTH places that carry it, which is the first finding worth
recording: **there were two.** `src/model/footprints.js`'s `BUILTIN_FOOTPRINTS`
(14 of 14 columns wrong — it ran the row backwards) and
`src/parts-data/attiny88.json` (8 of 14 wrong, and mirrored relative to the
built-in). They now agree, and `refTerminal` moved to `pc5` because
`test/footprints.test.js` requires the reference lead to sit at offset (0,0) and
the old `pb1` only sat there because the row was backwards.

**`FOOTPRINTS` is a Proxy that returns the BUILT-IN whenever a kind is built in,
and consults the sidecar only as a fallback.** So for attiny88 — and for 53
other kinds — the sidecar footprint was never read by seating. Fixing only the
JSON, which is what this task originally described, would have changed nothing.

### FIXED 2026-08-25: pin 22 is `gnd2` (was `pa0`)

The PDIP-28 does not bond out port A; pin 22 is a SECOND GND. It keeps the wrong
name because **bw-board is the authority for terminal names** — `circuit.js`'s
`terminalsForKind` calls `engineTerminals(kind)` first, and the canvas then looks
terminal POSITIONS up by name out of the sidecar. Renaming here alone would leave
the engine's `pa0` with no position and render it at the part origin.

Landed in the recorded order, which could not be shortened:

1. **bw-board `e1bda3f`** — `ATTINY88_TERMINALS`: `'pa0'` → `'gnd2'`. CI green.
2. **bw-circuit-ui `be6361d`** — sidecar, footprint, the alias, and the
   migration below.
3. **bw-parts `6eb8706`** — same rename, and it turned out to be a REGRESSION
   TRAP: this repo's `src/parts-data/` is vendored from there, and bw-parts
   still carried the pre-audit attiny88 (9 terminal coordinates from the old
   top-row order, and a sidecar footprint whose rows were swapped against it —
   all 28 leads). `npm run sync:parts` would have silently undone `d422426`.
4. **sb3-creator** — the re-seat, still outstanding. Measured below.

**The migration nobody had written.** A `leadMap` key is a terminal name, so a
rename is a data migration there exactly as it is for a wire endpoint — and
only the wire path had one. 70 of the 135 attiny88 circuits seat the chip and
every one names pin 22 in `seat.leadMap`; without migration the hole stays
occupied and the strip conducts while the leg belongs to a terminal the part no
longer declares. It resolves against the PACKAGE's terminal list, not the
part's DECLARED one: a seated MCU commonly declares only the pin an explicit
wire names (`01-blink/circuit.attiny88.json` declares `["pb0"]` and seats 28
legs), and `resolveTerminal` only accepts an alias whose target is in the list
it is given — passing the declared list migrated 50 of 70 and left 20 holding
`pa0`.

**The rename is electrically NEUTRAL**, measured either side over all 135
attiny88 circuits: 135 solved, 0 refused, 2,430 resolved nets, identical.
Ground comes from a `gnd` PART kind, not a terminal name, so pin 22 does not
become a reference node — the leg sits in the same hole and joins the same
strip, correctly named. That is why this could land ahead of the re-seat.

`gnd2` is the name to use: `arduino_uno`, `arduino_nano` and `arduino_mega`
already spell a primary `gnd` plus numbered extras exactly that way. (`l293d`
uses `gnd1..gnd4` with no bare `gnd`; `pi_pico` uses `gnd_1..gnd_7`. The arduino
form is the one that fits "one primary, one extra".)
