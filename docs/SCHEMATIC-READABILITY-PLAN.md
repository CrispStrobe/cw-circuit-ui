# Schematic readability — plan

Filed 2026-12-18. Companion to `docs/SCHEMATIC-AUDIT.md`.

## Why the audit did not catch this

The audit gates electrical TRUTH: no invented, dropped or merged connection,
sixteen classes, all 0 / 2,098. That is necessary and it is done. But the owner
keeps saying the drawings are bad, and they are, because a truthful drawing can
still be a useless explanation. **No gate measures readability**, so every
layout change so far was judged only by "did truth stay at 0".

Examples, rendered from the Crispwright (formerly brickwright) corpus (`overlay/scratch-gui/examples`):

- `10-motor-speed/circuit.pico` — motor, flyback diode and driver transistor
  are one physical loop, drawn as three islands joined by the label `N04`.
- `74-ammeter/circuit` — **zero copper**. Eight symbols stacked in one column,
  every connection a label (`N01`, `N02`, `N04`, `VCC`, `GND`). It is a parts
  list, not a schematic. It has 5 nets, so it is not the >18-net "dense"
  fallback: every route was blocked by the one-column stack and fell to labels.
- every circuit — the VCC and GND parts sit alone in corners, each connected to
  nothing but its own label; the "ground" is at the top of the sheet.
- generic boxes cut kind names to 9 chars (`char_lcd_`, `arduino_n`); part
  names sit on wires (`pot`, `load1`, `pico1`).

## Measured baseline

`scripts/schematic-readability.mjs` (new) counts nameable defects, so a change
becomes a number. bw-circuit-ui `origin/master` e57ae507, Crispwright examples
at lite-work `origin/main`, 2,902 circuits:

| metric | circuits | total | meaning |
|---|---|---|---|
| islands | 1,471 | 10,688 | non-power symbol with no copper at all, only labels |
| lonePower | 2,642 | 4,641 | VCC/GND symbol whose only connection is its own label |
| brokenPairs | 444 | 4,013 | two-pin net drawn as two labels instead of one wire |
| railLabels | 2,642 | 24,782 | supply/ground drawn as labels instead of power ports |
| autoNames | 1,639 | 26,332 | `N04`-style labels a reader cannot interpret |
| crossings | 1,137 | 5,828 | X crossings between nets |
| textOnCopper | 1,592 | 2,691 | part name or label sitting on a wire |
| truncated | 1,342 | 1,662 | kind name cut to 9 characters |
| gndHigh | 2,186 | 2,186 | ground symbol in the upper half of the sheet |
| **defect-free** | **11 / 2,902** | | |

The detectors were checked against drawings inspected by eye.
`10-motor-speed` reports islands 2 (diode, motor), autoNames 3 (`N04`×3) and
textOnCopper 3, all of which match the image. `74-ammeter` reports islands 6,
which looked wrong against the old checked-in baseline PNG. The cause was the
baseline: the corpus circuit has since gained I²C pull-ups, and a fresh render
showed 6 islands and no copper.

## Root cause: a hypothesis that was wrong, and the actual one

**Disproved:** "VCC/GND rails put every part at BFS rank 1, so the grid is
flat." Excluding the rails from the rank BFS makes it worse: rank-1-dominated
circuits go from 11% to 38%, and mean distinct ranks are ~2 either way
(2,365 circuits with ≥3 non-power parts).

**Actual:** the placement model is wrong for this corpus. The layout is
"rank columns from the sources, rows by barycenter", which suits a signal
chain. Brickwright circuits are mostly **stars**: one MCU, every peripheral one
hop away. A star has two ranks, so everything stacks into one wrapped column
around the MCU. Then routing can't find clear paths and falls back to labels.
Labels are hiding a placement failure, not solving density.

## Oracles

Each one catches what the others cannot. Only O1 is a hard zero gate.

| | oracle | answers | status |
|---|---|---|---|
| O1 | electrical correspondence (audit classes A–S) | is it true? | exists, keep at 0 |
| O2 | readability defect counts (this script) | is it legible? | **new**; ratchet: per-metric totals may only shrink |
| O3 | human-drawn references | does it look like what a person would draw? | to build |
| O4 | pairwise visual judgement | is B better than A? | to build; calibrates O2 |
| O5 | competitor layout (netlistsvg / ELK layered) on the same netlist, scored by O2 | do we at least beat a generic tool? | to build |

**O3 is the key one, and the parts already exist.** `src/importers/kicad-sch.js`
and `ltspice-asc.js` turn a human-drawn schematic into (parts, nets). So:
import a human file → `projectSchematic` on its nets → compare **structural
relations**, not pixels, against the human placement:

- for each pair of directly connected parts, does left/right/above/below agree?
- per net: copper vs label agreement with the human drawing;
- supply drawn as power ports? two-terminal parts in a series chain collinear?
- rotation: vertical between rail and node, as people draw pull-ups and LEDs?

**O4** is rendered A/B pairs (old vs new layout) for the panel below, judged by
the owner, or by an LLM with a fixed rubric checked against the owner on a
sample, and stored as receipts. If O2 says "better" and the judges say
"worse", **the metric is wrong**. This is the same discipline the audit's
second pass applied to its detectors.

## Corpora

| | corpus | size | use |
|---|---|---|---|
| C1 | Crispwright examples (+ sb3-creator) | 2,902 | O1 hard gate, O2 ratchet |
| C2 | **quality panel**: stratified sample with a reviewed golden reference each | ~40 | O3, O4, visual baselines |
| C3 | foreign human-drawn files: KiCad demos, open-hardware `.kicad_sch`, LTspice examples | 100s | O3 at scale |
| C4 | synthetic topologies with a known ideal shape (series chain of N, star of N, divider, bridge, ladder, H-bridge, pull-up bank) | generated | one property test per layout rule |

C2 strata, chosen by topology rather than at random, because the defects
follow topology: two-terminal analog loops; MCU + 1–3 peripherals; MCU + LED or
segment banks; I²C/SPI modules with pull-ups; discrete logic; dense bus
machines (6502/Z80). Goldens are drawn once in KiCad and committed as
`.kicad_sch`. Our importer reads them, so the golden is also an O1 fixture.

**C3 already exists, collected for the simulation oracle.**
[`circuit-oracle-corpora`](https://github.com/CrispStrobe/circuit-oracle-corpora)
(private; payload on the remote box (location in `DEV.md`); sweep
results in the HF dataset `cstr/circuit-oracle-sweep-results`) was built to
compare our engine with ngspice. Those *verdicts* say nothing about
drawings. But several of its *inputs* are human-drawn schematics, which is
exactly what O3 needs:

| source in its index | items | why it matters here |
|---|---|---|
| Si7li LTspice no-augmentation | 8,280 ASC/SPICE pairs | human `.asc` placement plus the netlist; import with `ltspice-asc.js` |
| Si7li LTspice full | 55,790 pairs | includes augmented variants; use only to check robustness, never as goldens |
| reconstructed schematic set | 92 schematics | small and curated: an early O3 panel |
| original `kicad-refs.tgz` | 26 schematics | `.kicad_sch`, via `kicad-sch.js` |
| EAGLE archive | 254 unique | needs an EAGLE importer; licences `NOASSERTION` |

Its rules carry over unchanged: oracle input only; nothing from tier 2/3 is
ever copied into this repo, Crispwright or sb3-creator; measurements run on
the VPS and only counts and verdicts come back. One caveat: those corpora are
mostly analog and SPICE-flavoured, unlike our MCU-star circuits. So they test
signal-chain layout (O3 for strata 1 and 5), and C2 goldens still have to
cover the MCU strata.

**Licensing for C3.** LTspice examples are Analog Devices copyright: fetch
them locally for measurement, never commit them. KiCad demos and
open-hardware designs vary (GPL, CC-BY-SA, CERN-OHL): commit only CC0/CC-BY or
self-drawn files, fetch the rest at test time with a pinned sha (the way the
sb3 corpus is already pinned).

## Fix, staged so each stage is measured

Each stage must keep O1 at 0, move named O2 metrics down, and win O4 on the panel.

1. **Power ports** — draw a local GND/VCC symbol at every rail pin and stop
   drawing the standalone vcc/gnd parts with label stubs. Targets railLabels,
   lonePower and gndHigh, about 31k of the counts. This is the conventional
   way to draw supplies, and the cheapest large win.
2. **Names that mean something** — derive net names from pins (`SDA`, `A0`,
   `D3`, `OUT`) and use `N04` only as a last resort. Show the full kind name
   under the part name instead of a cut caption. Place text with collision
   avoidance. Targets autoNames, truncated and textOnCopper.
3. **Copper before labels (3a, done) and motif recognition (3b)** — 3a:
   short pairs in dense sheets and collided nets become detours instead of
   labels (see the Ledger). 3b: series chains (nets of exactly two pins between
   two-terminal parts) become one straight string. Templates for LED+R,
   pull-up, divider, flyback diode across a load, and decoupling caps. Targets
   brokenPairs and islands.
4. **Placement by topology (done for hubs; see Ledger)** — hub-and-spoke for MCU-centric circuits: each
   peripheral string sits on the side and in the order of the MCU pin it
   connects to, which removes most crossings by construction. Layered
   left-to-right for signal chains with no hub. Supply at the top, ground at
   the bottom, and two-terminal parts rotated vertically between rail and
   node. Targets islands and crossings.
5. **Routing last** — once placement is sane, orthogonal routing is the easy
   part. Labels become a deliberate choice for real buses (`D0..D7` from pin
   names), not a fallback.

## Ledger

Each stage records its measured effect at the pinned corpus (sb3-creator
`de3c53c8`, 2,547 circuits), with the SAME scorer run on the tree before and
after. A rise is allowed only when it is written down here with its cause.

### Stage 1, power ports

| metric | before | after | |
|---|---|---|---|
| defect-free drawings | 11 | **254** | |
| railLabels | 19,983 | 364 | the rest are labels on battery nets, which are not ports |
| lonePower | 4,011 | 127 | the rest are batteries whose connections are all labels |
| gndHigh | 1,862 | 0 | the ground glyph always points down |
| crossings | 5,237 | 4,012 | |
| textOnCopper | 2,232 | 1,962 | |
| islands | 6,727 | 6,714 | |
| **brokenPairs** | 3,004 | **3,244** | **+240, a trade** |
| **autoNames** | 17,472 | **17,538** | **+66, a trade** |

The two rises have one cause. Taking the VCC/GND symbols out of the rank
grid re-packs its columns, and the grid router (unchanged) then collides
differently: a few hundred two-pin nets that used to route now fall back to
`N0x` labels. Example: `disp-sevenseg/circuit.pico`, 3 more labelled pairs.
Stage 4 replaces this placement. Not fixed here, because a local nudge
would only move the churn somewhere else.

**Truth (O1) stayed at 0.** Two contract changes went with it, both
mutation-proved:
- class D: a `vcc`/`gnd` part counts as drawn when a port of its OWN kind sits
  on its net. Drawing ground with a supply glyph turns D red: 2,427 hits.
- correspondence: the same rule on the drawing side. The same mutation gives
  2,402 red circuits.

**New ink the audit could not see.** A port glyph is drawn ink, and no
detector read it. The audit's class P now treats any foreign conductor
meeting a glyph, crossings included, as contact. Its first run found **137
real hits in 65 circuits**: routes committed before the port reserved its
box. Placing ports before any routing brings that to 0. While fixing it,
`labelPin`'s fallback was found to keep a leader that touched copper
(classes P and W, 1 + 2 cases exposed by the moved symbols). It now gives up
text clearance before leader clearance, and leader clearance never.

Two mutation proofs in `schematic-geometry-corpus` (W, G) used the first
matching corpus circuit as their fixture, and that circuit lost its material
when the GND trunk became ports. They now walk the corpus until a circuit has
the material. A used-up example is not a weak detector, but it fails like one.

### Stage 2, names that mean something

| metric | stage 1 | stage 2 | |
|---|---|---|---|
| defect-free drawings | 254 | **831** | |
| autoNames | 17,538 | 3,372 | the rest are nets with only lead names (`a`, `anode`) |
| textOnCopper | 1,962 | 31 | |
| truncated | 1,306 | 0 | |
| crossings | 4,012 | 4,001 | |
| **textOnText** | 0 | **13** | **a trade**: 10 of them in `pc114-alu-flags` |
| **islands** | 6,714 | **6,721** | **+7, a trade** |
| **brokenPairs** | 3,244 | **3,246** | **+2, a trade** |

What changed:
- **Net names from pins.** Protocol/function names (`SDA`, `CLK`, `Q3`)
  first, then port names (`D13`, `P1.0`), then single letters. Lead names
  (`a`, `anode`, `collector`) are never used. A name two nets would share is
  qualified by its part (`xor_hi.2Y`), not suffixed into what looks like a
  different pin (`2Y2`).
- **Net labels avoid other labels' text and symbols' own text.** Longer names
  first produced 122 text-on-text overlaps. Checking text against text brings
  that to 13, all in dense label sheets with columns 150 px apart.
- **Routes do not avoid part names.** Tried and reverted: it cost 773 islands
  and 743 broken pairs, losing wires to save words. Instead, part names move
  **after** routing to the first clear spot (above, sideways, below, beside),
  carried as `symbol.labelAt` and drawn by both renderers.
- **Full kind captions.** Shrunk to fit the box, wrapped once below 4.5 px,
  never cut (`kindCaption`, shared by both renderers). The scorer checks the
  width independently instead of trusting the helper.

The rises: longer label texts reserve bigger boxes, so a few later routes
fall back to labels (islands, brokenPairs). Qualified names in dense sheets
are long enough to meet across a column gap (textOnText). Both live in the
grid placement that stage 4 replaces. Truth (O1) unchanged: every class 0,
Q2 at its ratchet.

### Stage 3a, copper before labels

Measured first: the 151 circuits that switch to all-label routing (more than
18 nets; median only 18 parts) held **77% of brokenPairs and half the
islands**. And in the other 2,396 circuits, 2,460 nets became labels because
one straight trunk hit a body. Both are routing, not placement, so this went
ahead of the motif templates (now 3b).

| metric | stage 2 | stage 3a | |
|---|---|---|---|
| defect-free drawings | 831 | **1,014** | |
| islands | 6,721 | 4,654 | |
| brokenPairs | 3,246 | 2,736 | |
| autoNames | 3,372 | 2,165 | fewer nets drawn as labels at all |
| railLabels | 364 | 243 | |
| lonePower | 127 | 93 | |
| crossings | 4,001 | 3,958 | |
| textOnCopper | 31 | 2 | |
| leaderEndNear (new) | 131 | 30 | |
| **textOnText** | 13 | **14** | **+1, a trade**: a label pushed one tier down by a reserved slot |

What changed:
- **Dense sheets keep short pairs as wires.** A two-pin net whose pins are
  within 300 px is routed as a detour before any label is placed, and only if
  the detour crosses nothing. Allowing crossings added 366 of them for 800
  fewer broken pairs; refusing them keeps the pairs that read well.
- **A collided net becomes a detour tree, not labels.** Up to 6 pins, joined
  nearest-first by detours that cross nothing and meet their own tree only at
  a pin (which gets a junction dot). All or nothing, so class K holds.
- **Collided nets go last.** Every clean trunk is on the sheet first, so a
  detour sees it and pays for crossing it. A crossing costs 400 px of extra
  length (60 and 150 measured worse on every count).
- **Labels of collided nets go after all copper**, and search further
  (nudges ±27, leaders to 52 px) before they give anything up. Without the
  longer search five 555 sheets put `THRESHOLD` on a trunk (class W).
- **Leader ends stay clear.** A wire passing 2 px beyond a label leader's free
  end reads as that leader continuing into it (`76-multimeter`: `dp`'s detour
  past `COM0`). The scorer had no metric for it, so `leaderEndNear` is new:
  131 on the stage-2 tree, **286** with the new detours before this rule, 30
  after. Detours keep 6 px from foreign leader ends; labels avoid ending
  beside foreign copper, giving that up first in their fallback tiers.
- **Reserved label slots.** In a dense sheet, pins of nets that will surely
  be labelled keep their default leader-and-text slot free of other nets'
  detours. Without it `COM0` was pushed onto `COM1`.

Truth (O1) unchanged: every class 0, Q2 at its ratchet. The panel goldens
still pass 12/12. Placement is untouched, which is why the remaining
drawings still show long loops (`disp-sevenseg`: seven resistors stacked in
one column): that is stage 4.

### Stage 4, placement around a hub

| metric | stage 3a | stage 4 | |
|---|---|---|---|
| defect-free drawings | 1,014 | **1,793** | of 2,547 |
| crossings | 3,958 | 461 | |
| islands | 4,654 | 1,644 | |
| brokenPairs | 2,736 | 1,136 | |
| autoNames | 2,165 | 1,033 | |
| railLabels | 243 | 240 | |
| lonePower | 93 | 86 | |
| leaderEndNear | 30 | 29 | |
| textOnText | 14 | 7 | |
| textOnCopper | 2 | 2 | |

No metric rose. What changed:
- **Hub and spokes.** The most-connected part sits in the middle. Every
  other part reached from it is placed by BFS depth: depth 1 beside the hub
  pin it connects to, at that pin's height; deeper parts one column further
  out, in line with their parent. Parts the hub does not reach keep the rank
  grid's order in columns to the right. Thresholds measured at 6/3, 4/2,
  4/1, 3/1 and 2/1 (pins/neighbours); every step down improved the corpus
  (defect-free 1,236 → 1,801), so the rank grid is now only the fallback.
- **Non-polar two-terminal parts turn** (resistor, capacitor, inductor,
  fuse, switch, button, crystal, ldr, ntc) so the lead facing the hub points
  at it. A resistor fan into an MCU no longer loops round itself. Polar parts
  never turn: an LED drawn backwards would be false. The symbol carries
  `flipped`; `golden-check` reads it as a 180° turn.
- **Slot order inside a gap** is chosen from nine orders by counting
  stub-over-trunk crossings (crossings 1,832 → 1,212 at the time). It applies
  to every sheet, hub or not.
- **Dense hub sheets keep clean copper.** A dense sheet (more than 18 nets)
  placed around a hub no longer labels every net. A trunk or detour is kept
  only if it crosses nothing; anything else is labelled. Islands 3,247 →
  2,195 for no added crossings.
- **Sources keep the textbook convention.** When the hub is a source (a
  battery loop), the source wins ties and everything goes to its right.
  Measured cost against no source rule: 8 fewer defect-free drawings, 14
  more crossings. Kept, because the measure cannot see the convention and a
  reader can; the projection test asserts it.
- **Tried and dropped: one side per sub-circuit.** Putting a whole
  sub-circuit on the side with more of its hub pins (a display behind seven
  resistors) cost 63 crossings and 6 text overlaps. The real fix is to
  reorder the hub's own pins, which moves pin geometry that the goldens pin,
  so that is left for a separate step.

Truth (O1) unchanged: every class 0, Q2 at its ratchet. Goldens 12/12. The
readability ratchet test was not registered in any npm script, so CI never
ran it; `test-registration` caught that and it is now in `npm test`.

### Stage 4b, a scorer correction and two placement fixes

**Scorer correction first, measured on the unchanged stage-4 tree.** An
island was "a symbol whose every connection is a label", and power ports
counted as labels. So a lone MCU whose only joined pins were `gnd` and
`gnd2` (both ports) scored as an island: a port IS the conventional
connection. Pins on port nets no longer count. On the stage-4 tree: islands
1,644 → 1,549, lonePower 86 → 59, defect-free 1,793 → 1,843. Nothing in
the drawing changed; the ratchet moved because the ruler did.

Then, with the corrected scorer:

| metric | stage 4 (corrected scorer) | stage 4b | |
|---|---|---|---|
| defect-free drawings | 1,843 | **1,970** | |
| islands | 1,549 | 1,131 | |
| brokenPairs | 1,136 | 1,126 | |
| autoNames | 1,033 | 1,022 | |
| **crossings** | 461 | **514** | **+53, a trade** |
| **leaderEndNear** | 29 | **31** | **+2, a trade** |
| **textOnText** | 7 | **8** | **+1, a trade** |

- **The turned lead is the one on the SIGNAL net.** An LDR from VCC to
  `PB2` meets the hub on both leads (its `vcc` too), and the first match
  turned the VCC lead toward the hub. The PB2 net then could not be routed
  and became labels (`arduino-05-switch-case`, all three parts islands).
- **Hub tie-break by declared terminals.** An I2C display and an Arduino
  wired to the same four nets tied, and `LCD` sorted before `uno1`. The
  part declaring more terminals now wins.

The trades have one cause: about 400 more parts are now joined by copper
instead of labels, and a few of those wires cross. The largest single rise
is 3 (`lab-counter-timer`). Polar parts still cannot turn, so an
active-low LED (cathode to the MCU) still loops round itself; mirroring a
polar symbol needs all three renderers, a separate step.

The class N mutation proof chose its fixture as the first corpus circuit
with two nets running vertically over a shared span. After hub placement
the segment it moved there was a trunk, whose ref is synthesised, so the
mutation moved nothing. It now picks a stored segment.

### Stage 4c, polar parts turn too, and a polarity class

| metric | stage 4b | stage 4c | |
|---|---|---|---|
| defect-free drawings | 1,970 | **2,027** | |
| islands | 1,131 | 1,007 | |
| brokenPairs | 1,126 | 1,051 | |
| autoNames | 1,022 | 819 | |
| railLabels | 240 | 212 | |
| crossings | 514 | 426 | |
| lonePower | 59 | 50 | |
| leaderEndNear | 31 | 18 | |
| textOnCopper | 2 | 1 | |
| bends | 19,830 | 15,705 | (reported only) |
| **textOnText** | 8 | **10** | **+2, a trade** |

LEDs, diodes, zeners, electrolytics, buzzers, piezos and motors may now turn
end for end like resistors. A polar one is drawn **mirrored**: the symbol
carries `flipped`, and `placedShape(sym)` (schematic-symbols.js) mirrors its
paths, circles, text positions and anchors about x = 0. Both renderers draw
through it; circuitikz needs nothing, it already draws `to[led]` from
`pins[0]` (the anode) to `pins[1]`. An active-low LED (cathode to the MCU)
is now one straight run instead of a loop.

**New truth class Y: a polar part drawn backwards.** Turning a polar part
made a defect possible that no class could see: an anode pin on the bar end
is on copper (Q), on the right net (T), and every wire still meets it.
Y reads the positive end from the symbol table as written and applies
`flipped` itself; the audit mirrors strokes with its own code, not the fix's
`mirrorShape`. Corpus: 0. Mutation: a turned LED that loses its flag is red.
Unit tests: every table path mirrors back to itself, the mirrored LED's bar
moves to the other lead, and both renderers call `placedShape`.

Two mutation proofs lost their material to the new layout and now search
for it: class R needed another net's real vertical run (the first fixture's
"vertical" was a zero-length trunk, two pins on one row) and the dot's own
net taken from the junction, not from `segments`.

### Stage 4d, the hub's pins face their parts

| metric | stage 4c | stage 4d | |
|---|---|---|---|
| defect-free drawings | 2,027 | **2,081** | |
| islands | 1,007 | 991 | |
| brokenPairs | 1,051 | 1,002 | |
| autoNames | 819 | 731 | |
| railLabels | 212 | 201 | |
| crossings | 426 | 409 | |
| lonePower | 50 | 47 | |
| leaderEndNear | 18 | 9 | |
| **textOnCopper** | 1 | **5** | **+4, a trade** |
| **textOnText** | 10 | **19** | **+9, a trade**: 12 of them in `60-retro-console` and `61-console-pong` |

- **Pin sides chosen for the hub** (generic box only, never a source). The
  hub's signal pins are grouped by the sub-circuit they lead to (parts joined
  by signal nets, not through the hub); groups go largest first onto the
  emptier side, in terminal order within a side. Supply pins go to the top
  (VCC, and a battery's +) or the bottom (GND, a battery's −) of the emptier
  side, where the port glyph points away from the box. Measured first without
  the battery rule: rail labels rose 212 → 233 because a battery's + pin was
  grouped as a signal; with it, 201.
- **Facing pin names that cannot share a row** (more than 16 characters at
  the smallest pin-name size, 555 `threshold` + `discharge`) move the right
  one down a row. The first run put that pair face to face (class V, 1).
- **Labels search further** (nudges to ±45, leaders to 74 px). Three labels
  fell through to a body (class X) in dense chip sheets without it.
- **Label text keeps 1.5 px from foreign copper**, not 0.75: a label 0.3 px
  from a bus trunk (`pc118`) reads as on it.

The trades: two console sheets put a column of long labels (`dis2.COL5`) on
the MCU's left face, opposite the displays' own labels, in a 90 px gap that
cannot hold both. The goldens draw their own `pinLayout`, so they still pass
unchanged (12/12) and did not need redrawing. The L, M mutation fixtures now
only use stored segments.

### Stage 4e, fewer nets drawn as labels

| metric | stage 4d | stage 4e | |
|---|---|---|---|
| defect-free drawings | 2,081 | **2,117** | |
| islands | 991 | 748 | |
| brokenPairs | 1,002 | 820 | |
| autoNames | 731 | 616 | |
| railLabels | 201 | 172 | |
| lonePower | 47 | 39 | |
| textOnCopper | 5 | 4 | |
| textOnText | 19 | 17 | |
| **crossings** | 409 | **547** | **+138, a trade**: labels became wires that cross one other wire |
| **leaderEndNear** | 9 | **12** | **+3, a trade** |

Three changes, each measured alone (defect-free / islands / crossings):
- **A detour tree may cross one wire** (it crossed none before): 2,107 /
  803 / 492. Two crossings: same defect-free, text-on-text 19 → 31, so 1.
- **In a dense hub sheet a blocked two-pin net may cross one wire**: 2,124
  / 753 / 584. Allowing trunks there one crossing as well gained 50 islands
  for 78 crossings and a label over a body (class X), so trunks stay clean.
- **A part goes to the free spot nearest its target height**, above or below,
  not only under the last part in its column. In `pc109` every
  `led_addrN` / `rlaN` and `led_tN` / `rltN` pair now sits side by side and
  is drawn as one wire; before, the resistors were stacked a screen below
  and joined by labels. 2,117 / 748 / 547: crossings and every label count
  fall, autoNames rises 25 and defect-free falls 7 against the step before.

The judgement behind the crossing trade: a net drawn as copper with one
crossing is read by following a line; the same net as labels must be read
by matching text across the sheet. Both count as defects here, one each for
a crossing and one or more for labels, so the totals cannot settle it alone.

### Stage 4f, label text measured with descenders; every box faces its partners

| metric | stage 4e | stage 4f |
|---|---|---|
| defect-free drawings | 2,117 | **2,153** |
| islands | 748 | 561 |
| brokenPairs | 820 | 622 |
| autoNames | 616 | 607 |
| textOnText | 17 | **0** |
| leaderEndNear | 12 | 21 (+9, a trade) |
| crossings | 547 | 558 (+11, a trade) |
| textOnCopper | 4 | 5 (+1, a trade) |

- **Label boxes include descenders.** The projection measured net-label
  text from cap height to baseline; the scorer (and the screen) from
  0.75 em above to 0.2 em below. Labels 0.5 px apart by the first box
  touched on screen: all 17 text-on-text overlaps were this. A planned
  second pass that widens crowded gaps was built, measured and dropped:
  with true boxes it never fired.
- **Every generic box faces its partners**, not just the hub. After
  placement each pin goes to the side whose column holds its partners,
  each side sorted by the partners' heights, supply pins neutral (drawn as
  ports, so their rail's other ends say nothing) and placed top (VCC) or
  bottom (GND). A side holds at most its old count, so the box keeps its
  height and nothing around it moves. First run counted supply pins'
  partners: a DS3231's VCC and GND took the MCU-facing side and pushed SDA
  and SCL away (20 drawings lost their clean state); with supply neutral,
  1 drawing is worse and 37 better. Gains by sheet size were positive in
  every band.
- **Labels search further before covering a body** (nudges to ±72, leaders
  to 104 px, only before the last tier): pc114's XOR outputs now all face
  one gap and two labels fell onto a box (class X) without it.

### Stage 4g, a box beside the hub runs in the hub's pin order

| metric | stage 4f | stage 4g |
|---|---|---|
| defect-free drawings | 2,153 | **2,165** |
| brokenPairs | 622 | 554 |
| crossings | 558 | 468 |
| leaderEndNear | 21 | 14 |
| islands | 561 | 560 |

- **Partner height is the hub's pin row**, not the hub's centre, when the
  partner is the hub. Every pin of a box wired to an MCU sat at the same
  partner height before, so the side kept terminal order; now it follows
  the MCU's rows. 12 drawings became clean, none got worse.

Measured and dropped (kept here so they are not tried again blind):
- **Placing a part above the hub's top row.** An I2C pull-up pair below a
  two-wire bus always crosses once; above the bus, the SDA pull-up would
  not. Allowing any part above: defect-free 2,153 → 1,983. Only to dodge a
  hub-row crossing, at 60 or 300 px of cost: 2,047 or 2,117. The crossing
  cost alone, without going above: 2,152, nothing gained. The I2C sheets
  (`49-lcd-hello`, `55-oled-hello`, `i2c-scanner`, `eeprom-start-counter`,
  `disp-lcd`, `disp-mono-lcd`, `disp-oled`) keep their one crossing; they are 76 of the 125 drawings whose
  only defect is crossings.
- **Shifting a box so its pins share the hub's rows.** It fired almost
  nowhere (no free room in the column) and added 5 crossings.

### Stage 4h, transistors on the hub's left are drawn mirrored

| metric | stage 4g | stage 4h |
|---|---|---|
| defect-free drawings | 2,165 | **2,185** |
| islands | 560 | 505 |
| autoNames | 607 | 501 |
| crossings | 468 | 480 (+12, a trade) |

A part with fixed lead positions (transistor: base left; collector and
emitter right) on the hub's left side is mirrored when the lead toward its
parent is on the far side, as two-lead parts already were. The base then
faces the hub, and the motor and diode on the collector sit beyond it, wired
(`arduino-sk-p10-zoetrope`). The art is mirrored by `placedShape`, as for
LEDs; the emitter arrow keeps its direction relative to the base.

Also tried on the hub's right side, by whichever lead meets the parent:
same 2,185, but crossings 494, and half of one column of transistors
turned (`lab-transistor-two-diodes`, 1 → 9 crossings). Left side only.

### Stage 4i, a box may put every pin on the side it faces

| metric | stage 4h | stage 4i |
|---|---|---|
| defect-free drawings | 2,185 | **2,217** |
| brokenPairs | 554 | 438 |
| crossings | 480 | 464 |

A side held at most half a box's pins, so its height never changed. When
no other part in the box's column is in the way, it may now hold all of
them. `blinkenrocket-pendant`'s 8×8 matrix, every pin wired to the MCU on
its right, put its rows on the far side as six labels (`D30`–`D35`); now
all sixteen pins run to the MCU as one crossing-free staircase. 32 drawings
became clean, none got worse, and the largest sheet did not grow.

### Stage 5a, channel routing: trunks search their gap, crowded gaps widen

Why the big sheets (pc109–pc118, 60-retro-console, 61-console-pong) were mostly labels: room was not the problem. Of the nets that fell back to labels there, 172 of 344 were blocked by a FOREIGN obstacle on their one planned slot, most often another net's label text or a VCC/GND port glyph in the gap. Another 172 would have crossed copper there. 66+53 of them ran between two adjacent, facing columns.

- **Track search.** A trunk tries its planned slot first. Then it tries every track across the gap, `TRACK_PITCH` 4 px apart and at least `TRACK_EDGE` 8 px from the pin tips, nearest first.
- **Text clearance.** Route checks now grow label boxes by `TEXT_CLEAR`, as label placement already did. With the search alone, a trunk ran along a label edge 0 px from its text: textOnCopper rose to 46, then fell to 1 with this rule.
- **Corner clearance.** Every turn of a search-placed trunk keeps `DOT_CLEAR` 3 px from foreign copper. A junction dot is a 2.4 px disc: pc106 had two corners of different nets 1.35 px apart on one row, and audit class R fired.
- **Gap widening.** A gap whose nets found no track gets 24 px per starved net, up to 240 px, and the sheet is laid out again with every column right of it shifted. The second layout is kept only if fewer nets fall back to labels.

| metric | 4i | 5a |
|---|---|---|
| defect-free | 2217 | 2249 |
| islands | 505 | 432 |
| brokenPairs | 438 | 335 |
| textOnCopper | 5 | 1 |
| leaderEndNear | 14 | 8 |
| crossings | 464 | 493 |
| textOnText | 0 | 1 |

Audit A–Y stays at 0, Q2 at 89; goldens 12/12.

**Accepted regressions:**
- crossings +29: label pairs became wires, and a few of those cross.
- textOnText +1 (60-retro-console): the routed wires take the space a label used, and placement falls back to its designed tier (text over text before text over a body).

**Tried and set:**
- `TRACK_EDGE` 4: trunks took the label lanes beside the pins. 12: 5 fewer clean drawings than 8.
- `GAP_WIDEN_PER_NET` 12: 3 fewer clean drawings than 24.

### Stage 5b, candidate layouts judged per sheet

After 5a, 128 of the 298 defective drawings had crossings as their only defect, 106 of them a single crossing. Most were I²C sheets (LCD, OLED, EEPROM, scanner). The hub's SDA row sits above its SCL row, both pull-ups were placed below the bus, and SDA's wire down to its resistor must cross SCL's row. No route avoids that; only placement does.

Several placement rules lose for the corpus as a whole but win on some sheets: a part above the hub row (stage 4g, dropped), and the source-left, box-facing and lead-flip rules. A defective sheet is now also laid out with each of these variants: `above`, `noSource`, `noFace`, `noFlip`, `above+noSource`, `above+noFace`. The layout with the fewest defects is kept. "Defects" here means the scorer's own definitions, restricted to what placement changes: crossings, islands, two-pin label-only nets and auto-named labels. A clean sheet is never re-laid out.

The first cost tried was a proxy, labelled nets × 1000 + crossings. It let lab-2bit-adc trade 3 fewer label texts for 12 more crossings. At × 3 it still left 7 drawings worse by the scorer's count. With the scorer's definitions, no drawing is worse in total.

| metric | 5a | 5b |
|---|---|---|
| defect-free | 2249 | 2327 |
| total defects | 1976 | 1717 |
| crossings | 493 | 358 |
| islands | 432 | 423 |
| autoNames | 495 | 424 |
| railLabels | 172 | 143 |
| textOnCopper | 1 | 0 |

Audit A–Y stays at 0 and Q2 at 89; goldens 12/12.

Each candidate, measured alongside `above` (defect-free): `noSource` +5; `noFace` and `noFlip` +0, but fewer crossings (387, 386).

**Size cap and speed.** Every drawing the candidates made clean has at most 20 symbols. Uncapped, the candidates also saved 103 defects on sheets above 30 symbols, but a 100-symbol computer sheet then took 14 full layouts: pc118 took 348 s. So candidates run only on sheets of at most `CANDIDATE_MAX_SYMBOLS` 30.

The routing hot spots were also made cheaper, with byte-identical output on a 170-circuit sample:
- `bodyBounds` is cached per symbol (`placedShape` re-mirrored the art on every test: 26%).
- Pins are indexed by row and column for the foreign-pin test (13%).
- `obstacleRoute` memoises segment clearance per call and skips a candidate whose length and bends alone already reach the best cost (exact, since crossings only add cost).

| sheet (symbols) | 4i | 5a | 5b |
|---|---|---|---|
| pc118 (100+) | 17.9 s | 28.6 s | 6.3 s |
| pc107-the-bus (28) | | 0.34 s | 1.08 s |
| pc111-diode-keypad (30) | | 0.18 s | 0.48 s |

### Stage 5c, one pin per terminal; hub pins in runs per partner

**Duplicate pins (a truth bug).** A part may declare one terminal in two spellings: the STC12/15 MCUs list every port pin as `P0.0` and `p0.0`. Nets match terminals case-blind, so both spellings were drawn, as two pins of the same net. In 60-retro-console and 61-console-pong every MCU port pin appeared twice and the box stood twice its height. `declaredAndWired` now keeps the first spelling of each terminal.

**Pin runs.** At its true height, the console's MCU showed the next problem. Its two LED matrices and the 7-segment display share their row nets, so they form one sub-circuit, one hub pin group, and that group kept MCU terminal order: dis2's `col0..2` (`P4.5`, `P2.7`, `P2.6`) sat at the bottom of the box while dis2 sat at the top. Inside a group, the hub's pins are now ordered in runs by the set of parts each pin leads to, in order of first appearance; within a run, terminal order is kept. The box-facing pass then lines each part up with its own run. The console went from 10 defects to 1 crossing.

| metric | 5b | 5c |
|---|---|---|
| total defects | 1717 | 1666 |
| brokenPairs | 329 | 293 |
| islands | 423 | 407 |
| textOnText | 1 | 0 |

17 drawings change and none is worse. Audit A–Y stays at 0 and Q2 at 89; goldens 12/12.

### Stage 5d, candidate `nearEdge`; the I²C single crossing stays

A seventh candidate layout: when a part's target height is blocked, it leaves the blocking span by the edge nearer its target row, not by whichever free spot is nearest. 19 drawings improve and none gets worse. Total defects 1666 → 1616; islands 407 → 384, autoNames 424 → 394, railLabels 143 → 139. Crossings rise 361 → 369, in drawings that each lost more label defects than they gained crossings.

Most remaining single-crossing sheets are not placement problems. In i2c-scanner and its relatives, every device left of the bus offers SDA directly above SCL. With one straight trunk per line, any device whose SDA pin lies within SCL's span crosses SCL. `nearEdge` moved the clock above the MCU, and the crossing moved with it. Removing it needs a different bus drawing (devices hung along two horizontal lines), not a placement rule. Left as is: one crossing per sheet, a common textbook compromise.

Audit A–Y stays at 0 and Q2 at 89; goldens 12/12.

### Stage 5e, boxes with anchor-less art face their partners

The box-facing pass (stage 4f) skipped every part that has art, meant for parts whose leads sit at fixed places. But art without `anchors` cannot reach a box's pins, so such a part is drawn as a generic box anyway (`generic`), and it kept terminal order. disp-sevenseg, the very sheet 4f's comment names, was back at 13 crossings: the display's a..d sat left, e..g right, and every resistor to its right. Only art with anchors now skips the pass.

For 11 drawings the old rule was better (lab-2bit-dac 1 → 8). So every candidate layout also runs with the old rule (`shapeNoFace`), and the layout cost now counts rail labels too, as the scorer does.

| metric | 5d | 5e |
|---|---|---|
| defect-free | 2328 | 2353 |
| total defects | 1616 | 1424 |
| crossings | 369 | 238 |
| brokenPairs | 293 | 262 |
| railLabels | 139 | 119 |

No drawing gets worse. A candidate cap of 20 symbols, instead of 30, would make 7 mid-size drawings worse, so it stays at 30. The slowest capped sheet, pc107 (28 symbols), now takes 1.7 s; pc118 still runs without candidates (6 s).

Audit A–Y stays at 0 and Q2 at 89; goldens 12/12.

### Stage 5f, battery rails, nets named after a pin, golden comparator

**Battery rails.** A DC source's + net was a supply only for placement. Drawing treated only its − side as a rail (implicit ground), so a battery-powered bench without a VCC post drew its + rail as `N08` labels. It counted as rail labels, made-up names, a supply symbol without copper and crossings: 25 sheets, 407 defects (lab-astable-blinker 16 → 2). A + net with three or more pins is now drawn as power ports named for the voltage (`+9V`). A + net joining the source to one part stays a wire: golden 47-battery-led draws that loop as a loop.

**Nets named after a pin.** A net with no usable pin name (only leads such as collector, anode, `1`) was `N02`. It is now named after the pin of its widest part, as KiCad does (`Net-(Q1-C)`): `npn_3.C`. A pin belongs to one net, so the name is unique. This removes the `autoNames` class (389) **by definition**, so the table below lists it apart.

| metric | 5e | 5f |
|---|---|---|
| defect-free | 2353 | 2375 |
| total defects | 1424 | 859 |
| of which autoNames | 389 | 0 |
| total without autoNames | 1035 | 859 |
| railLabels | 119 | 14 |
| lonePower | 25 | 2 |
| crossings | 238 | 175 |

No drawing gets worse.

**Golden comparator (O3).** `scripts/golden-compare.mjs` measures the projection against each golden by structure: left/right and above/below of every pair of parts joined by a signal net, copper vs label per net, supply nets as ports, and the orientation of two-terminal parts. It reports only, for now. On the 12 goldens of batch 1 the mean is 63%. Copper/label and ports agree (98%, 100%). Left/right agrees on only 31% and orientation on 45%: the engine draws a peripheral chain left of an MCU and never stands a part upright. The defect counts cannot see either. `golden-check` accepts vcc ports on a source rail, restating the projection's rule.

Audit A–Y stays at 0 and Q2 at 89; goldens 13/13 (one batch-2 draft included, not yet refereed); suites 145/145.

### Stage 6a, pendants; goldens batch 2

**Pendants.** A two-terminal part with one lead on a supply rail and the other on a net shared with exactly ONE other pin (an LED's series resistor, a pull-down) belongs to that pin. Placed a column away, the dense sheets ran trunks between the two, and the pair became two labels (pc109: `rla1` and `led_addr1`, two islands and a broken pair). After placement such a part now moves beside the pin it serves, facing it 24 px away on the same row, if that space is free. Only parts with the plain two-lead layout move: art with its own anchors has its leads elsewhere (audit class Q caught one). Above the candidate cap (30 symbols) this is the default. Below it, it is a candidate layout, because on some small sheets it cost more than it saved (disp-bargraph 0 → 8 as a default). Allowing a pair two crossings instead was tried and rejected: −10 defects, four sheets worse.

**PWL supplies.** A piecewise-linear source that rises to its peak and holds it is a power-on ramp, so it is a supply (school-miniorgan, 10 rail labels). One that falls back is a signal (lab-phase-shift).

| metric | 5f | 6a |
|---|---|---|
| defect-free | 2375 | 2383 |
| total defects | 859 | 669 |
| islands | 396 | 309 |
| brokenPairs | 262 | 212 |
| crossings | 175 | 137 |
| railLabels | 14 | 4 |

No drawing gets worse.

**Goldens batch 2.** Twelve more goldens (24 in all), drafted by a subagent and refereed here from the PNGs; see `docs/schematic-goldens/README.md`. golden-compare mean over all 24: 61%. Left/right agreement 35%, orientation 39%: the engine still never stands a part upright. That is the next large stage, and the defect counts cannot see it.

Audit A–Y stays at 0 and Q2 at 89; goldens 24/24; suites 145/145.

### Stage 6b, upright parts

The golden comparator (5f) showed what the defect counts cannot: the projection never stood a part up, while the goldens draw two-lead parts between a rail and a node upright. A plain two-lead part with one lead on a supply and the other on a shared signal net (three or more pins: a bus pull-up, a pull-down, a shunt to ground) now stands. Its supply lead points outward, VCC above and GND below, and its name and value sit beside it. It stands only where the standing part, its port and its name fit.

Rotation (`rot` 90 or 270) lives in one place, `rotateShape` in `placedShape`, so both renderers and the body bounds follow it. CircuiTikZ draws two-lead parts pin to pin and needed nothing. The audit got its own turn (`artToPage`), not the fix's, for strokes, glyph texts, the polarity check (now by point, not x) and the body box. golden-check turns an upright part's pins back before applying the golden's own rotation. Both renderers place the value at `valueAt`.

Standing a part up is tried LAST, on the layout the candidates chose, and kept only if the sheet's cost does not rise. Folded into every candidate it lost the sheets where a flat variant was the clean one (5 drawings worse). For that judgement the layout cost now skips broken pairs on any power part's net, as the scorer does (a signal vsource's net counted in one and not the other). Sheets above 60 symbols are skipped: one more layout of pc118 costs 4 s.

| metric | 6a | 6b |
|---|---|---|
| defect-free | 2383 | 2383 |
| total defects | 669 | 668 |
| golden-compare orientation | 39% | 46% |
| golden-compare mean | 61% | 62% |

No drawing gets worse. Also: capacitor and resistor values print with six significant digits (`3.3nF`, not `3.3000000000000003nF`; the panel printed `3nF`).

Audit A–Y stays at 0 and Q2 at 89; goldens 24/24, and the rotate-symbol mutation is caught 24/24; suites 145/145.

### Stage 6c, chip-to-chip bundles routed first

On the machine sheets about 40% of the broken pairs are 4-bit bundles between two chips in neighbouring columns (pc110: `breg` q0..q3 to `xorb`, `pc` to `buf_pc`). Routed in net-id order, they came after long trunks had filled the gap, and the dense-sheet rule (strictTrunks) labels a net that would cross one. `shortFirst` routes two-pin nets that span at most one gap first. It is judged per sheet: a candidate up to 30 symbols, and one alternative layout from 31 to 100. pc118 (117 symbols, 6 s a layout) does not try it; it got 4 worse there in trial.

| metric | 6b | 6c |
|---|---|---|
| total defects | 668 | 637 |
| islands | 307 | 301 |
| brokenPairs | 212 | 203 |
| crossings | 138 | 126 |

pc110 66 → 52. No drawing gets worse. Audit A–Y stays at 0 and Q2 at 89; goldens 24/24; suites 145/145.

### Stage 7a, partly wired nets; the hand-drawn floor

**The floor first.** `golden-compare.mjs --floor` scores each hand-drawn golden with the readability scorer's font-independent classes (islands, lonePower, brokenPairs, railLabels, crossings), beside the projection. It also reports a stricter reach: `apart` counts parts whose signal pins share no copper with any other part (a label on a stub does not count), and `split` counts two-pin nets not joined by copper. Before this stage the 24 hand drawings scored 30 and the engine 38. The gap was not the big bus sheets in general. pc114 (47 parts) is drawn by hand with 0 apart and 0 split, while the engine had 13 and 7. The z80/6502 hand drawings use labels more than the engine does. So islands on big sheets are not a floor, and the scorer measures something people avoid.

**The fix.** A net of 3+ pins that got neither a trunk nor a detour tree used to become labels at every pin. Now it is joined as far as clean legs reach (`detourForest`): candidate legs between each pin and its 3 nearest partners, shortest first, each kept only if it crosses nothing and does not run over the net's own copper. Each leftover piece carries the net's label, one label per piece. The text of those labels also clears the net's own copper. Forests are laid after every whole tree and pair detour, so they take only space no whole net wanted; laid earlier, they pushed later detours into crossings (lab-astable-tone 2 → 11). At most 120 obstacle routes per layout.

**Audit class K.** K forbade any net drawn with both copper and a label, because "nothing tells the reader the two halves are the same net". It now checks exactly that: a labelled net fails K if any of its copper pieces carries none of its labels. A labelled piece is the ordinary convention, a net name on a wire. The check is computed independently in the audit (its own piece finder) and tested both ways in `test/schematic-forest.test.js`. Before this stage, no drawing had copper and a label on one net, so on the old projection the new K gives the same 0.

**Per sheet.** Every candidate layout is built without forests first. Up to 20 symbols, every candidate also gets a forest version; from 21 to 60, only the 3 cheapest do. A forest version wins ties against its own plain version. Above 60 symbols every layout simply has forests, with no plain twin. The layout cost now also counts the scorer's leaderEndNear, because forest labels made it a placement matter.

| metric | 6c | 7a |
|---|---|---|
| total defects | 637 | 471 |
| islands | 301 | 173 |
| brokenPairs | 203 | 204 |
| crossings | 126 | 90 |
| defect-free drawings | 2383 | 2432 |
| goldens, engine vs hand (floor classes) | 38 vs 30 | 24 vs 30 |

No drawing gets worse. Audit A–Y stays at 0 and Q2 at 89; goldens 24/24; suites 145/145. Time per sheet: pc118 3.6 → 5.5 s, pc110 3.3 → 5.7 s, pc107 1.4 → 2.0 s, small sheets +0.2 to 0.8 s. Trial without the size limits reached 460 at up to 12 s a sheet.

### Stage 7b, signal flow out of the microcontroller

O3 found the engine agreeing with the hand drawings on left/right placement only 35% of the time: an MCU's LED chain went off to its left, and a 4-pin display tied an Uno on wired pins and became the hub on its id ("OLED" < "uno1"). Two rules:

- **Hub.** On a tie in wired pins, a microcontroller (`MCU_KIND`) is the hub, ahead of the declared-terminal tie-break.
- **Sides.** The hub's pin groups lean by the sub-circuit each reaches: `OUTPUT_KINDS` (LEDs, buzzers, motors, displays, relays, ...) to the right, `INPUT_KINDS` (buttons, switches, pots, sensors) to the left. Even or unknown groups take the emptier side, the right on a tie. A side may run at most 4 pins ahead of the other. Supply pins then fill the emptier side, as before.

Flow is a variant, not a rule. The plain layout and `above` get a flow version, and the other candidates run as before. A flow layout wins ties, because flow is what people draw; it loses when it costs a defect. Sheets above 30 symbols keep their 7a layout (in trial, flow on them made pc110 4 worse with no candidate to fall back on).

| metric | 7a | 7b |
|---|---|---|
| total defects | 471 | 464 |
| islands | 173 | 168 |
| brokenPairs | 204 | 202 |
| O3 h (left/right agreement) | 35% | 49% |
| O3 mean score | 62% | 65% |

No drawing gets worse. A naive version (flow inside every candidate, no fallback) gave 473 with 20 drawings worse. Goldens still disagree where people chose otherwise: 60-retro-console puts its matrices left of the MCU, and i2c-scanner its LED left. Audit A–Y stays at 0 and Q2 at 89; goldens 24/24.

### Stage 7c, chains dropping to ground

The 01-blink golden draws D13 → resistor → LED → GND the way every textbook does: the wire leaves the pin, the resistor stands below it, the LED below that, ground last. The projection drew the three in one row. In the upright pass (6b's final step, so judged per sheet by cost), a two-lead part that has no supply lead, a driver pin within one pin pitch of its row, and a two-pin net to a part whose other lead is GND now stands with that part in its own column: first lead `DROP_GAP` below the driver's row, then the second part. Only where both boxes are free. The router draws two leads that face each other in one column as one straight wire, not a trunk out in the gap and back.

Defects 464 → 464 (the scorer counts nothing a horizontal chain does wrong). The comparator measures what changed: v 41 → 45%, orient 47 → 50%, mean 65 → 66%; 01-blink matches its golden on every metric. No drawing gets worse. Audit A–Y stays at 0 and Q2 at 89; goldens 24/24.

### Stage 8 (2026-12-21): big sheets, L-routes, blank bands, goldens to 50

First stage judged by LOOKING as well as by counts: 20 circuits rendered
before (5e) and after side by side. Two flaws the scorer cannot see showed up,
one of them on 01-blink.

- **8a, pin-aligned candidate for 31-100 symbol sheets** (`baryPins`): each
  part's target row is the median row that lines its two-pin nets up with
  pins already placed. One more candidate beside `shortFirst`; pc117 57 -> 49.
- **8b, L-routes**: a side pin meeting an upright part's end lead (a hub pin
  into a dropped resistor) is one L, not a Z through a gap trunk. Taken only
  when collision-, crossing- and dot-clean. The corner is two point objects:
  the final sheet shift moves every point, and a shared one moved twice (a
  diagonal wire, caught in review).
- **8c, blank bands closed**: after all placement passes (the pendant pass
  empties rows), a horizontal strip with no symbol taller than 2 rows shrinks
  to half a row before routing. school-miniorgan's source rose from y 1287 to
  782.
- **Goldens 24 -> 50** (C2): 26 drafted by a subagent, refereed here (7 sent
  back for text collisions, wiring accepted as drawn). 11 MCU sheets.

| | before | after |
|---|---|---|
| corpus defects | 464 | 459 (0 sheets worse) |
| islands / brokenPairs / crossings | 168 / 202 / 90 | 170 / 197 / 89 |
| audit A-Y, Q2 | 0, 89 | 0, 89 |
| goldens | 24/24 | 50/50, every mutation caught |
| O3 mean (50 goldens) | -- | 67% (h 52, v 46, copper 91, ports 98, orient 46) |
| floor (50 goldens) | -- | hand 38 vs auto 45 |

The class S mutation test picked its victim pin and wire by "first one";
since 7c/8b those can be upright, and a 2 px sideways nudge then lands off
the lead. It now picks a sideways pin and a wire ending horizontally.

- **Speed**: `SchematicPanel` projected on EVERY React render -- each pan,
  zoom and resize step re-ran the whole layout (pc110 ~5 s per step). It is
  now `useMemo`ed on the circuit's content (`JSON.stringify([parts, nets])`,
  the designer passes fresh arrays each render). Layout time itself is
  unchanged; it is now paid once per circuit edit, not per frame.

Still open: SCHEM-BIG placement (pc118/pc117/pc110, 160+ defects), handed to
the VPS session as stage 9 (draft) on `feat/schematic-big-placement`.

### Stage 10 (2026-12-21): upright supply parts, partner swap, U-routes

Goal: the series loop a textbook draws -- source standing with + up, a wire
over the top, the load hanging below -- instead of everything lying flat on
one row.

- **10a, upright supply parts widened**: light two-pin parts (R, C, L, LED,
  diode, sources) bridging a supply and a signal stand up, supply end toward
  its rail; parts in pairs too; candidates centred on the signal lead; room is
  made when a column is taken. A source stands with + up.
- **10b, partner-row swap**: an upright part whose top and bottom pins each go
  to exactly one partner, stacked the wrong way round, swaps those partners'
  rows when that collides with nothing (the loop's R above its LED).
- **10c, U-routes**: a two-pin net whose pins both face down (or both up) goes
  out, across and back as one U at 14/28/42 px reach; taken only when
  collision-, crossing- and dot-clean.
- **10d, name and value as one block** beside an upright part, on whichever
  side is free of wires (right, left, then higher); the old name candidates
  are the fallback.
- Tried and reverted: LED cathode-to-GND turned upright. Orientation
  agreement with the goldens dropped 60 -> 58 %.
- The legibility test "stubs never cross a foreign symbol body" now measures
  an upright part's real body (12 x 30), not the flat box. Text on a wire is
  the scorer's job (textOnCopper), not this test's.

- **10e, input pairs**: a pull-up and a switch to GND on one input, stood in
  one column from their own rows, came out inverted (19-logic-or-gate: the
  switch above, reaching down past the pull-up). They are flipped to hang
  from one point on the signal, pull-up above, switch below.
- A name with no clear spot now counts in `layoutCost`, so a candidate layout
  with room for every name wins (text on copper 25 -> 2 across the corpus
  while this stage was developed).
- Tried and dropped: chains rising to VCC as a mirror of 7c. Nothing changed,
  because 10a had already stood those parts. A voltage-ordered layout is the
  real fix (stage 11).

Gate (vs stage 8 baseline l2): corpus defects 459 -> 449 (islands 170 -> 158,
crossings 89 -> 87; brokenPairs 197 -> 199 on pc111 and pc114, textOnCopper
1 -> 2 on lab-superregen-fm, leaderEndNear 0 -> 1 on lab-applause-meter;
those floors are raised in the ratchet). 2,436 / 2,547 sheets defect-free
(was 2,432). Audit Q2 unchanged at 89, goldens 50/50 electrically
equivalent, O3 golden match 72 -> 73 (vertical 52 -> 54, orientation
64 -> 66). Tests: the loop draws as the textbook, an upright decoupling cap
puts its supply end up, a pull-up hangs above its button (each fails on the
stage 8 engine).

Seen side by side with NetlistDraw on 8 circuits: 3 clearly better (47, 06,
38), 19 fixed by 10e, 4 unchanged. Transistor drivers (10, 33) still lie in
one row: stage 11.
Still open after stage 8: SCHEM-BIG placement (pc118/pc117/pc110) — now
stage 9 below.

### Stage 9: big-machine placement (SCHEM-BIG; drafted on the VPS by clbw1, refereed here)

Candidate `machineSweep` is promoted for dense sheets with >=70 electrical
parts, which reaches exactly pc118-eight-bit-machine, pc110-the-machine and
pc117-microcoded-machine in the 2,547-circuit pinned corpus. It starts from
the stage-8 hub layout and:

- **balances columns by weighted connectivity** (a 2-pin net wants adjacent
  columns, a shared n-pin bus counts 1/(n-2), and a squared occupancy term
  keeps one giant column from winning);
- **orders each column by barycentre** and packs rows with pool-adjacent-
  violators isotonic spacing (45px minimum gap) so boxes never overlap;
- **aligns pins by median pin-offset** after a provisional side assignment,
  then re-runs the normal facing rule. Median keeps a lone clock net from
  dragging a 4-bit bus off the rows of its partner pins.

One layout is evaluated per big sheet instead of the old multiple
candidates, so projection time does not grow.

| | before | after |
|---|---|---|
| pc118-eight-bit-machine | 65 | 40 |
| pc110-the-machine | 48 | 22 |
| pc117-microcoded-machine | 49 | 33 |
| big-three total | 162 | 95 |
| corpus defects | 459 | 392 (2,547 files, 0 sheets worse) |
| islands / brokenPairs / crossings | 170 / 197 / 89 | 159 / 142 / 88 |
| audit A-Y, Q2 | 0, 89 | 0, 89 (Q2 unchanged) |
| goldens | 50/50 | 50/50 equivalent |
| floor | hand 38 vs auto 45 | unchanged (hand 38 vs auto 45) |
| pc118 projection time | 27.8 s VPS (5.5 s Mac) | 29.7 s VPS under load ~10 (~+7%; still under 8 s on Mac) |

Worse-sheet list: **none** (only the three big sheets changed; every other
sheet is byte-for-byte unchanged). `docs/schematic-readability-ratchet.json`
is lowered to the after totals; `pc118` / `pc110` / `pc117` reviewed SVG
baselines are refreshed. Goldens and floor are measured on the lite-work
corpus; the readability corpus remains pinned by `CORPUS.json`.

## Gate policy

- O1 stays a hard 0 (unchanged).
- O2: `docs/schematic-readability-ratchet.json` holds per-metric totals and
  `test/schematic-readability-ratchet.test.js` fails if any of them rises.
  Lowering a total is part of the PR that earns it. A rise needs a Ledger
  entry giving its cause, in the same PR.
- Panel goldens (C2) are reviewed as PNGs before any baseline update, with the
  O4 receipt linked from the PR.
- cw-circuit-ui (formerly bw-circuit-ui) and Crispwright both carry baselines; a stage that moves the
  drawing regenerates both, reviewed once.

## Reproduce

```
EXAMPLES_DIR=<lite-work>/overlay/scratch-gui/examples \
  node scripts/schematic-readability.mjs --out readability.jsonl --top 15
```

The whole gate in one command (ratchet, audit, goldens, O3, optionally the
schematic suite) is `scripts/schematic-gate.sh BASE NEW [--suite]`; the quick
per-sheet loop is `scripts/schematic-sheets.mjs`; the human-panel tables are
`scripts/golden-panel-stats.mjs`. The full method is in `AGENTS.md`, the
current state in `PLAN.md`.

Stage 9 on top of stage 10, refereed on the Mac (2026-12-21): corpus
defects 449 -> 382 (islands 158 -> 147, brokenPairs 199 -> 144, crossings
87 -> 86), no sheet worse than stage 10, goldens 50/50, O3 73, schematic
tests green. Projection time on the Mac: pc117 7.3 -> 2.6 s, pc110 7.1 ->
2.6 s, pc118 4.8 s unchanged.

### Stage 11b: maze fallback for obstacle routes (2026-12-21)

When no wire shape of up to three bends between two pins is clear, or the
best one crosses foreign copper, an A* search over the same grid lines
(pins plus every body edge +10) finds a path with any number of bends,
under the same clearance rules (bodies, foreign pins and copper, label
text, leader ends), costing 12 per bend and CROSS_COST per crossing. It
replaces the shape only when it is cheaper. Sheets up to 60 symbols, at
most 60,000 node expansions per layout. Corpus 382 -> 356 (islands 147 ->
134, brokenPairs 144 -> 131, crossings 86 -> 90, railLabels 2 -> 0,
textOnCopper 2 -> 1, leaderEndNear 1 -> 0); 25 sheets better, 8 one defect
worse; goldens 50/50, O3 73. `projectSchematic(parts, nets, {noMaze: true})`
switches it off for comparison.

Gate lesson: the gate script hard-coded one worktree's path, so two gates
"of" this stage measured stage 9 instead (382 -> 382). It now runs in its
own working directory.

### Stage 11c: decoupling banks (2026-12-21)

Evidence first, from the external panel (58 open-hardware KiCad sheets drawn
by people, `scripts/golden-panel-stats.mjs`): two-lead parts with both leads
on rails (decoupling capacitors) stand upright in 70 of 89 cases, on 19
sheets (largest share from one sheet: 11), flat in 16 on 5 sheets. Master drew
50 of those 70 flat: one per row in a column, so none could stand, each
blocked by the next.

The pass: two or more flat parts across the rails in one column are re-laid
as a grid of upright parts, VCC up and GND down, in the column's own width
(fenced by the nearest box of another column); parts below in the column
move down by what the bank grew; nothing changes if the grid would touch
anything. Every pin is a power port, so no wire moves. `opts.noBank` (and
`noShunt`) switch it off.

| | master (after 11b) | 11c |
|---|---|---|
| corpus defects (2,547 sheets) | 356 | 356, no sheet worse |
| truth audit | Q2 71 / 89 | same |
| goldens / O3 (ours, 50) | 50/50, 73 | 50/50, 73 |
| KiCad panel O3 mean | 62.6 | 65 |
| KiCad panel orientation agreement | 50.6 % | 60 % |

The corpus does not move because its benches rarely carry banks of
decoupling caps; the human sheets do. The test (`schematic-projection`,
"decoupling caps across the rails stand upright in a row") caught a
floating-point bug before landing: with a 44.8 px pitch, `3 * px / px`
floored to 2 and broke a row of three.

**Measured and not built** (same panel, same tool): resistors with one
supply lead are upright 52 / flat 28 in people's sheets and 58 / 22 in ours,
and which ones a person stands up is not predictable from the netlist;
two-pin connectors are "upright" 26 / 15 because KiCad's connector symbol
stacks its pins, not because of placement; capacitors with no supply lead
lean upright only because of one sheet (21 of 26); op-amp feedback has one
sheet. Vertical order between parts on a signal net stays at chance level
(pairs on nets of up to 8 parts: 427 agree, 491 disagree, 199 level on
one side). No further orientation or ordering rule is supported by this
panel.

### Stages 11d-11f: shunts beside their pin, dividers, parts behind a bank (2026-12-22)

After 11c, 105 of the corpus's 112 non-machine islands had one shape: a
two-lead part with one rail end (pull-up, pull-down, sensor resistor) on a
signal net of three or more pins, placed a column away from that net, so its
pin got a label and no copper.

- **11d, shunts on 3+-pin nets.** The pendant pass (6a) only took nets of
  two pins. With `multiPendant` it also takes larger nets: the shunt moves
  beside the nearest free pin of its net. As the default this fixed 36
  defects and added 104 (the 70-calculator family went from 1 to 10), so it is a
  set of candidate layouts (four for small sheets, three for 31-100,
  counting the `noDivider` twins below). The new
  candidates get forest slots of their own (`bestFlatLayout`): sharing the
  three slots, they pushed an older candidate out and lab-electronic-fuse
  went from 0 to 2. Now every layout tried before is still tried.
- **11e, dividers.** A net with two shunts, one to VCC and one to GND, is a
  divider: both stand beside the pin they feed, VCC over GND, the node
  level with the pin (or stacked above/below and further out when two
  dividers feed adjacent pins). `noDivider` twins keep the old choice
  available. Generic boxes are skipped: they cannot stand, and standing
  them drew leads ending beside their pins (audit Q2 77 / 101 until fixed).
- **11f, parts behind a series bank.** A chip that three or more series
  two-lead parts connect to the hub (a display behind its segment
  resistors) stands one column beyond the bank, even when some of its
  pins (digit commons) run to the hub directly. Seeded at depth 1 it
  shared the resistors' column and every segment net became two labels.
  It changes 46 corpus sheets, 33 defects to 20, none worse. `noBehind`
  switches it off.

| | master (11c) | 11d-11f |
|---|---|---|
| corpus defects (2,547 sheets) | 356 | 300, 27 better, none worse |
| islands / brokenPairs / crossings | 134 / 131 / 90 | 102 / 121 / 75 |
| textOnCopper | 1 | 2 (lab-2bit-adc trades a crossing for it, total 2 -> 2) |
| truth audit | Q2 71 / 89 | same |
| goldens / O3 (ours, 50) | 50/50, 73 | 50/50, 73 |
| defects on the golden circuits (hand 38) | 41 | 34 |

The textOnCopper rise comes from `layoutCost` approximating the scorer's text checks;
counting text exactly in the cost is a follow-up.

Tests (`schematic-projection`): a pull-down on a 3-pin line is a pendant
with copper; a divider stands VCC over GND level with its pin; a chip fed
through three series resistors stands beyond them. Each fails with its rule
switched off.

The gate script checked goldens against `EXAMPLES_DIR` (the corpus copy),
where every golden whose example changed since it was drawn fails on its
source checksum (38 / 50). Goldens and the compare step now use the app's
examples (`GOLDEN_DIR` overrides).

**Measured and not built:** multi-pin pendants on the machine sheets
(pc109/110/117/118: 114 -> 115, plus text defects); ten times the maze
budget (217 -> 216 on the mid sheets); strict trunks on all dense sheets
(217 -> 217). What is left on the machines is broken pairs between far chip
pins (58 of the 131) and DIP-pitch pull-down banks (lines 18 px apart).

### Stages 11g-11h: boxes grow away from a neighbour; leaders clear of text (2026-12-22)

**Scorer first.** A label's text lying on another net's label LEADER reads
as that leader joining the text's net (z80-bench: "A12" drawn across A11's
leader, "A1" across WEB's). Leaders are not copper, so `textOnCopper` never
saw it. New class `textOnLeader` (scorer and ratchet): 33 on the corpus at
master, unseen until now. Base rows were re-scored with the new scorer
before comparing.

- **11h, leaders clear of text.** Leaders are registered as conductors, so
  text placed later avoids them; a leader placed later was checked against
  copper only and ran through text already there. Now a leader may not
  cross another net's label text, and a side pin whose text turns up or
  down keeps clear of its neighbours' label lanes (they have no label yet
  when it is placed, and theirs then had nowhere to go). Both give way in
  the same fallback tier as text-on-text. `noLeaderText` switches them off.
- **11g, grow away from a neighbour** (candidate `growShift`, sheets up to
  30 symbols). A generic box that faces its partners may grow to hold all
  its pins on one side only if its column has room about its centre; a
  PS/2 port under an OLED, left of the VIA, could not, and d5..d7 and da
  went to the far side (aurora65: two labels and three loops). It now grows
  down (else up) when that side is free. As a default it made 15 sheets
  worse (60-retro-console 0 -> 4, pc110 22 -> 26): a candidate only.

| | master (11f, new scorer) | 11g-11h |
|---|---|---|
| corpus defects | 333 | 293, 30 better, none worse |
| textOnLeader | 33 | 0 |
| brokenPairs / crossings | 121 / 75 | 116 / 73 |
| truth audit | Q2 71 / 89 | same |
| goldens / O3 | 50/50, 73 | 50/50, 73 |
| defects on the golden circuits (hand 38) | 34 | 33 |

**Measured and dropped:** keeping a vertical leader's text over the leader's
end (no sideways nudge past half its width). It looked tidier on z80-bench
but pushed labels onto worse spots elsewhere (lab-break-loop-alarm: q2.B on
the GND port's leader, 0 -> 1; pc114 15 -> 16).

Tests: the scorer class (`schematic-readability-ratchet`); aurora65 and
z80-bench join the pinned baselines (`LABEL_PLACEMENT_EXEMPLAR`), so a
change to either rule moves a pinned drawing.

### Structural defects reported apart (2026-12-22, owner ruling)

Some defects no placement can remove. A DIP-switch pull-down bank (switch
on one side, chip on the other, a pull-down on every line) costs
0+1+...+(n-1) crossings in every arrangement: lines straight to the chip
with the resistors hanging below cross the lines beneath; resistors below
the bank make every line entering from the switch cross the trunks left
of it; a nested staircase is crossing-free only until the resistors join
it. People draw these banks with plain crossings. Owner ruling: such
defects stay counted and ratcheted, but are reported as `structural`,
apart from `fixable` (= defects - structural), so further work aims at
what layout can still change.

- `structCrossings`: a crossing between two non-supply nets that both join
  the same two multi-pin parts, one of them carrying a shunt to a supply.
- `structPairs`: a labelled two-pin net whose name is a bus member (four
  or more labelled nets share its prefix plus an index).

On master (2,547 sheets): defects 293 = fixable 277 + structural 16 (bank
crossings 11: pc96 6 of its 8, one each on four calculator sheets; bus
label pairs 5: pc109 4, 60-retro-console 1).

The measurement also corrected an earlier assumption:
the machine sheets' label pairs are mostly NOT bus labels but
point-to-point gate wires drawn as labels (pc110: `inv2.3Y` to `or1.1A`,
`and1.2Y`, the clock lines). They stay fixable.

Test: `schematic-readability-ratchet` ("structural defects"), with the
boundary of each rule (no shunt, three nets) asserted as well.

### Stage 11i: pair pins face their partner; machine rows on the grid (2026-12-22)

The machine sheets' remaining label pairs were point-to-point wires whose
pin sat on the far side of its box. `assignGenericPins` sorts a box's pins
by how strongly they pull to one side and pushes the weakest across when a
side is full; a bus output with many partners outranked a single input, so
`buf_sum.1a1..1a3` faced away from the adder driving them, and every route
round the box crossed something (pc117: 20 label pairs).

- `pairFirst`: on overflow the pins of two-pin nets keep their side first.
  Default on machine sheets (70+ symbols, which run no candidates), and a
  candidate (with and without `shortFirst`) for 31-100 symbols.
- The stage-9 sweep snaps box heights to the half pitch (9 px, `noGridY`).
  With fractional heights a foreign wire ran 4.7 px from `areg.D2`'s pin
  row on pc110 and its leader ended beside it (`leaderEndNear` 0 -> 2
  without the snap).

Measured and not the cause: a longer `PAIR_REACH` (300/450/600/900 px) on
the six densest sheets left them at 134 every time.

Gate (2,547 sheets, base = master with the structural scorer): defects
293 -> 257 (fixable 277 -> 241, structural 16 unchanged), brokenPairs
116 -> 86, crossings 73 -> 66, islands 102 -> 103. 4 sheets better, none
worse: pc118 40 -> 25, pc117 33 -> 19, pc110 22 -> 18, pc109 19 -> 16.
The island is a trade on pc109 (islands 3 -> 6 against crossings 9 -> 1);
undoing it there would need a second full layout of every machine sheet
(pc109 alone takes 11 s). The ratchet records islands 103. Audit Q2
unchanged (71/89), goldens 50/50, O3 73. On pc117, pins of two-pin nets
between boxes that face away from their partner: 15 -> 2.

Test: `schematic-projection` ("stage 11i"), on pc117 with `pairFirst` on
and off; it fails (15 -> 15) with the sort switched off.

### Stages 11j-11n: machine shunts, same-package nets, pull-down banks, exact cost (2026-12-22)

One PR, five ideas, each tried as a default first and moved to a per-sheet
candidate where the gate showed a sheet it hurt.

- **11j, machines.** Machine sheets (70-100 symbols) seat shunts on 3+-pin
  nets beside their pin (`multiPendant`) and use the maze fallback (11b);
  the machine sweep with shunts is a candidate for 31-100 symbols
  (pc117 19 -> 16, pc110 18 -> 13). Label boxes get a 0.6 px pad in the
  detour clearance (`noTextPad`), and names of flat parts get a second ring
  of spots (`noNameRing`: pc110's `rbus3`).
- **11k, same-package nets.** A net whose every pin is on one chip (a gate
  driving the next gate of the same 74HC00) keeps both ends on one side, in
  neighbouring rows (`assignGenericPins`, default; `noSelfPair` is tried on
  the chosen layout and gives ttl-clock-module its crossing back). On the
  hub the same grouping is the candidate `selfGroup` (pc93 2 -> 0; as a
  default it cost lab-nand-code-lock 2 crossings). The gap order counts a
  pin on the row where another trunk ends (`noSpanEnds`): a bus shifted by
  one row no longer crosses itself (disp-bargraph 2 -> 0, pc104 2 -> 0).
- **11l, banks first try.** Shunts step out along their row when the spot
  beside the pin is a neighbour's (`stagger`); pendant legs are copper in
  label mode (`noPendantLeg`); forests route pendant nets first. As a
  default `stagger` helped nine small sheets and cost four
  (lab-metal-detector 0 -> 2, pc105 0 -> 1); every `multiPendant`
  candidate now runs with and without it, but only where a shunt found its
  row taken (the twin is otherwise the same layout).
- **11m, exact cost.** The scorer moved to `src/model/schematic-score.js`
  (the script re-exports it) and `layoutCost` is its defect total, every
  ratcheted class. The old restatement missed text on copper, text on text,
  on bodies and on leaders, so a candidate the scorer rated better could
  lose (pc106: 4 against the chosen 5, before 11k/11l changed its
  candidates). `options.approxCost` keeps the old cost for comparison. On
  the 70 non-machine sheets that still have defects the two costs now
  choose layouts with the same count, so 11m has no test: it is kept
  because the cost is the scorer by definition, not a copy that drifts.
- **11n, switch banks (candidate `bank`).** A box whose every signal pin
  carries a pull-down (a DIP switch with VCC on its other side) is planned
  at twice its height and puts its pins on every other slot, 36 px apart;
  each pull-down takes its line's row (bank pins before nearer pins of the
  same net), with name and value on one line above it, as the golden draws
  pc114. At 18 px the pendant box (name above, value below: 56 px) let only
  the first of a bank seat. The audit reads `labelAt`/`valueAt` for flat
  parts that set them (only bank shunts do), so it models the text where
  it is drawn. pc114 7 -> 4, pc109 16 -> 9.

Dropped, with the number that killed it:
- A cost for wires through the strip above a part where its name goes
  ("name band"): it bought crossings (lab-diff-pair, lab-phase-shift,
  school-intercom +1 each) to save names that the second name ring places
  anyway.
- `stagger` on machines: pc117 16 -> 18 (links ran beside other parts'
  rows); a corridor check on top made it 22.
- The hub `selfGroup` as a default: lab-nand-code-lock 2 -> 3.
- A larger maze budget: no sheet changed.

Cost: variants run only where a layout says they can change something
(`_flags`: a bank on the sheet, a shunt whose row was taken, a same-package
net). Layouts per sheet against 11i: pc114 17 -> 24, pc109 11 -> 16, small
sheets +1 to +7 (milliseconds each).

Gate (2,547 sheets, base = master after 11i; run on a Kaggle CPU worker, the
first gate run there): defects 257 -> 192 (fixable 241 -> 185, structural
16 -> 7), islands 103 -> 69, brokenPairs 86 -> 70, crossings 66 -> 50,
textOnCopper 2 -> 0, leaderEndNear 0 -> 3. 33 sheets better, 2 worse
(ttl-clock-module, both files 0 -> 1: the same-package pairing; fixed after
the run by trying the `noSelfPair` variant on every candidate of a small
sheet, where it wins only together with `above`). Defect-free drawings
2473 of 2547 (2475 with the fix). Audit Q2 unchanged (71/89),
goldens 50/50, O3 73. Suite 170/173 on the worker: the two Q2 census tests
failed only because the worker's code was not a git checkout, so the gate
could not restore the `CORPUS.json` it rewrites (the kernel now makes one).

The leaderEndNear rise is a trade, accepted with this entry: pc108 drew two
pull-downs as islands and now draws them on copper (2 islands -> 2 leader
ends); pc117 gains one while its total falls 19 -> 16. The cause was found
in 11p: a detour ran along `mar.d1`'s row and turned 6 px before the pin, so
d1's label had no clear end (not wires drawn after the labels, as first
assumed; re-placing labels late changed nothing).

Tests: `schematic-projection` "stage 11k" (pc93 `selfGroup`, eater6502-bench
`noSelfPair`, disp-bargraph `noSpanEnds`), "stage 11l" (pc103 `stagger`),
"stage 11n" (pc114 `bank`: islands 7 -> 0, pins 36 px apart, names and
values on one line); each fails with its switch off.

### Stages 11o-11q: keep-out strips, tree legs, pin rows, shunt order, retry order (2026-12-23)

What changed, each judged by the sheet's own cost where it can lose:
- 11o, pendant strips: the strip between a seated shunt and the pin it sits
  beside belongs to their net; other nets' trunks treat it as a collision
  (z80-pd-bench: lr6's trunk ran between dip1 and pd0..pd3). A net whose
  trunk still fails keeps its pendant legs before falling back to labels.
- 11o, tree legs: a tree leg that crosses another net tries the next nearest
  pins first (lab-delay-off-timer: the LED joins the Darlington at npn_8's
  collector, not npn_7's). Because the moved leg can cost a later net,
  every candidate whose trees moved a leg also runs without the move
  (lab-phase-shift went 0 -> 1 at the first gate; fixed).
- 11p, pin rows: no trunk stub or detour run may stop within 12 px of
  another net's pin on its own row (pc108 leaderEndNear 2 -> 0, pc117
  16 -> 13).
- 11q, shunt order: two like shunts stacked in one column swap places when
  their nets interleave and the swap nests them (the OLED's SDA and SCL
  pull-ups: rpu_scl was an island on the 70-calculator family). A twin
  candidate and a post-variant, also with `upright`, since the span test
  misjudges some layouts (70-calculator/circuit.json 1 -> 2 as a default).
- 11q, retry order: nets whose trunk failed are retried compact first, as
  a post-variant (lab-push-pull, lab-astable-tone, lab-counter-timer,
  lab-steam-train, lab-2bit-adc, lab-solar-cell; as a default it cost
  board-prechin one).
- 11q, big machines: past SHORT_FIRST_MAX_SYMBOLS the 11j pendant layout is
  a candidate (pc118 25 -> 15; at 11j it only reshuffled the bus
  pull-downs, after 11n-11p it seats them).

Tried and dropped:
- Re-placing labels after all wires (leader ends): nothing changed, the
  cause was the detour above.
- Facing pin pairs farther than PAIR_REACH, in label and trunk mode: on
  76-multimeter each would cross three wires; on pc110 they took other
  nets' space (10 -> 11).
- Pairwise swaps of trunk slots in a gap: no sheet changed its total.

Gate (Kaggle, b5d93e4, the 11q head): defects 257 -> 117 (fixable 109 +
structural 8), islands 103 -> 12, label pairs 86 -> 64, crossings 66 -> 40,
defect-free 2,458 -> 2,504 of 2,547; 0 sheets worse, 63 better. Audit Q2
71/89 unchanged; goldens 50/50 equivalent. The suite did not finish inside
Kaggle's 12 h (scoring, audit and goldens now take most of it); it runs in
the PR's CI.

Tests: `schematic-projection` "stage 11o" (z80-pd-bench `noPendGap`;
lab-delay-off-timer `noTreeRetry`), "stage 11p" (pc108 `noPinRow`), "stage
11q" (70-calculator attiny88 `shuntSwap`; lab-solar-cell and lab-2bit-adc
clean only with the compact-first retry); each fails with its switch off.

### Stage 11r: designators, idiom templates, per-sheet ceilings (2026-12-23)

Owner rulings of 2026-12-23: designators where the id is generic; a
recognised idiom is placed from its template as one more candidate, judged
by the sheet's cost; idiom shape is reported beside the defect classes.

- **Designators.** A part whose id is only `<kind>_<n>` (`resistor_11`,
  `npn_5`, `timer_555_3`) is drawn as R2, Q1, U1; authored ids and declared
  names stay. Numbered per prefix in id order, skipping designators an
  authored name already uses. Net names follow (`npn_5.C` -> `Q1.C`). The
  data model and exports keep the ids; instruments and ports have none.
- **Idioms** (`src/model/schematic-idioms.js`): astable multivibrator, 555
  astable, transistor switch, divider. In the corpus: switch 193, divider
  79, 555 astable 42, astable 3, on 236 sheets.
- **Idiom shape** (`scripts/schematic-idioms.mjs --shape`): the share of
  textbook relations a drawing keeps (divider stacked in one column; 555
  timing parts Ra, Rb, Ct top to bottom; load above the switching
  transistor, base resistor left of it). 45.0% -> 64.3% on the 236 sheets.
- **Templates** (`opts.idioms`, tried last in `projectChosen`, a tie goes to
  the template; `noIdioms` turns them off): a divider stands in one column;
  a 555's timing parts stand in one column on the discharge side, leads
  meeting end to end, and on a generic 555 box the timing pins are put in
  datasheet order (discharge, threshold, trigger) so the column does not
  cross itself; a switch's load stands over the collector. Defects on the
  236 sheets 5 -> 5 (lab-level-crossing 1 -> 0; lab-steam-train 0 -> 1 is
  the TWIN_TRIES cap, it is 1 on master too).
- **Level pairs.** Two pins on one row, a side pin facing the other, get one
  straight wire: the trunk route put its trunk past both and left a spur
  ending in nothing (lab-level-crossing's 555 control capacitor). Found on
  the contact sheet, invisible to every metric.
- **Per-sheet ceilings.** The ratchet file now holds `sheets` (each sheet's
  defect count, absent = 0) and the ratchet test fails when any sheet draws
  worse, so CI's required test catches what only the gate log showed.
- **Visual check** (`scripts/schematic-contact-sheet.mjs --compare JSON`):
  side-by-side drawings with and without a switch, HTML plus PNGs via
  rsvg-convert. Sampling for a reviewer, not a gate.

Gate (Kaggle, cdb62f6, 11r up to the level pairs): defects 117 -> 117, 64
sheets better than master, 1 worse: school-miniorgan-107056 0 -> 1. The
designators made its labels shorter, the placement moved R1, and the wiper
bus must now cross the transistor net's trunk once (the other trunk order
costs three). A ripple of label widths, accepted and held by the sheet's
ceiling. Golden compare mean 73 -> 75.

Later in 11r/11s (each checked on the sheets it touches, 0 worse):
- Templates tried on the plain upright candidate and two runners-up
  (pc82-mini-roulette 2 -> 0).
- Op-amp art with anchors (inn/inp/out) and `opamp_pwr` (V+ / V- leads) for
  multi-section chips wired on section 1 only; `boundAnchors`: anchors bind
  only where they cover every wired terminal, else the box keeps its pin
  planning (lab-2bit-adc went 0 -> 2 before that rule).
- `stackSide` post-variant: a bundle between two stacked chips faces one
  side, the lower chip in reverse partner order, so the U wires nest
  (pc106 5 -> 4).
- 555 boxes show datasheet pin names (TRIG, THR, DIS, CV); the long names
  ran together on every row (found on the contact sheet).
- `light_path` drawn as a dashed arrow from emitter to receiver.
- Sentinel set 73 -> 70, the six large defective sheets 50 -> 49.

### Stage 11t: multi-unit chips per unit, op-amp idioms (2026-12-24)

- `src/model/schematic-units.js`: a dual op-amp or quad gate is split at
  the projection's input into one symbol per FULLY wired section (every
  lead of the art reaches a pin; a terminal alone on its net does not
  count), named after the chip (U1A, U1B). An op-amp's supply rides on unit
  A (`opamp_pwr`); a gate chip's supply and any unused section go on a rest
  box `<id>:P`. `restoreUnits` gives the symbols `part` / `unit` and the
  chip's own terminal names back, so the audit and the read-back gates map
  `s.part ?? s.id` and the pin name onto the solver unchanged.
- A candidate, not a default: forced on every sheet the units cost 80 ->
  102 on the 66 sheets with such chips (machines' glue gates scatter,
  pc118 15 -> 28); judged against the boxes by the cost, 80 -> 73, 0 worse.
- Op-amp idioms (inverting, non-inverting) recognised on the units and
  templated: the feedback resistor over the triangle lead to lead from -
  to OUT, the input resistor level with - or the ground resistor
  continuing the feedback row; a mirrored triangle is turned back. The
  group tries ten offsets; on crowded sheets all collide (PLAN task 5).
- The goldens (drawn with whole chips) and both exporters (one component
  per part) project with `noUnits` (lifted in 11x-units-export).
- 73 sheets with multi-unit chips or op-amps against the 11r gate rows:
  defects 81 -> 63, label pairs 51 -> 33, 0 worse, 7 better (pc109 7 -> 1,
  pc106 5 -> 1, pc110 10 -> 6); part of that is 11s.
- Idiom survey (recognises on the units now): on the 35 op-amp sheets 4
  inverting and 4 non-inverting stages; idiom shape kept 38.2% -> 79.4%
  with the templates.
- A divider feeding exactly one side pin of a chip or amplifier (a
  comparator's reference) stands beside that pin, its leads meeting at the
  tap level with it (`noDividerBeside` switches it off). On the 35 op-amp
  sheets: tap level with the fed pin 5 -> 7 of 16 dividers, defects 6 -> 6;
  one divider (lab-opamp-blinker) lost its column to another candidate.
- `earth` drawn as the earth sign (8 radio sheets, 0 -> 0).
- `alignParallel`: two-lead parts on the same two nets stacked in one
  column (or standing in one row) face the same way; tried on the final
  drawing, kept if the cost falls.
- Sentinel set (170 sheets, <= 60 symbols) against the 11s gate rows:
  70 -> 63, 0 worse (pc106 4 -> 1, pc112 1 -> 0, z80-bench 3 -> 2).

### Stage 11u: candidate budgets (2026-12-25)

The PR of 11j-11t ran CI past GitHub's six hours: the baselines test took
11,046 s (master 304 s), electrical correspondence 11,941 s (master 866 s).
A single layout costs what it did on master (pc109: 7 s vs 8 s); the sheets
draw many more of them (pc109: 28 layouts, 15 s each; master 2-3), and the
11t units candidate first ran a whole search of its own (lab-opamp-gain 2 ->
64 layouts). `layoutCount` (exported) and the readability rows' new
`layouts` / `opts` / `units` fields measure this without the machine's load.
- Units: on sheets up to CANDIDATE_MAX_SYMBOLS a full search of their own;
  above it they are drawn with the boxes' winning options plus three
  template bases; none past 70 symbols. pc109: 4 units layouts, 7 -> 1
  defect. 35 op-amp sheets: idiom shape 76.5%, defects 6 (unchanged).
- Sheets past FOREST_DIRECT_SYMBOLS try post-variants on the chosen layout
  only (pc109 28 -> 22 box layouts).
- Op-amp templates on a crowded sheet make room below, or seat the group
  below its columns (both judged by cost; the textbook drawing of
  lab-opamp-gain exists now but costs one crossing elsewhere).
- golden-check accepts a light path drawn as an optical arrow (lab-liquid-
  level: the 3c91364 gate's 49/50).
- Gate on 3c91364 (11t): 257 -> 97 defects, 2,506 defect-free, 1 worse
  (school-miniorgan, accepted in 11r).
- Rows-only gate on 1ef1a74 (budget everywhere): 105 defects in 8,055 s
  (3c91364: 97 in 16,234 s). Of the 8 lost, the big-sheet post-variant
  budget cost pc110 and pc117 (reverted), the units budget z80-bench and
  pc112 (small sheets now get a full units search).
- The test harness caches projections across the five test files that
  draw the corpus (`setProjectionCache`, test/_setup.js).

### Stage 11v (2026-12-25)

- `pairFirst` (11i) also as a small-sheet candidate: a display's common
  lines were pushed off the side facing their MCU by its segment lines.
  Sentinels <= 30 symbols vs the 1ef1a74 rows: 57 -> 51, 0 worse
  (60-retro-console 3 -> 2, 61-console-pong 1 -> 0, eater6502-full-build
  2 -> 1; z80-bench 3 -> 2 from the small-sheet units search).
- Rows-only gate on 812488f (master after #305 + pairFirst): 98 defects,
  2,506 / 2,547 defect-free, worse 1 (school-miniorgan, accepted in 11r),
  13,116 s. Ratchet rebuilt from these rows (41 sheets). Baselines
  unchanged.

### Stage 11w (2026-12-26)

- `faceChain`: a two-lead part whose pins face away from their partners
  (more partner pins than 30 px behind the pin's facing) swaps ends:
  mirrored when flat, rot 90 <-> 270 when upright. A supply pin counts 0
  (a port glyph has no wire); parallel groups keep alignParallel's choice.
  Tried on the final drawing, kept on cost <= (the cost cannot see a wire
  looping round a part). Backtracks on the 75 sheets of 21-60 symbols
  29 -> 25; sentinels <= 60 symbols 59 -> 59, 0 worse.
- Mostly rejected for one extra defect: pc98 turned has 0 backtracks and
  12 fewer bends, but one new crossing (rb1's pull-down leg over rb3's).
- When turning all costs a defect, chains are tried one at a time (flagged
  parts sharing a signal net, longest first, up to 4), then the ones that
  cost nothing together. pc98 1 -> 0 (led1 + rl1 turn); backtracks
  29 -> 23; sentinels <= 60 symbols 59 -> 58, 0 worse.
- Rows-only gate on 84d9d46: 97 defects, 2,507 / 2,547 defect-free; the
  only per-sheet change vs 11v is pc98 1 -> 0. Ratchet rebuilt (40 sheets).
  Baseline pc114-alu-flags changed at equal cost, a trade: led_carry faces
  its resistor (a loop gone), but sw0 -> r_sw0 became a label pair and
  led_s0 gained a jog. Kept on cost <= means such trades pass; a
  bends/backtrack tie-break would sort them: done in eff5a34 (at equal
  cost a turn may not add labels or bends; pc114 now keeps sw0's wire and
  led_carry's turn). eff5a34 also turns a part only where the turned art
  meets the swapped pins (a slide switch with one lead unused failed Q in
  CI). Gate on eff5a34: 97, per sheet identical to 84d9d46.

### Stage 11x (2026-12-26): two lanes, gated together

Two subagent lanes (sections below), merged and gated as one: 97 -> 56
defects, 2,524 / 2,547 defect-free, worse 1 (school-miniorgan, accepted in
11r), no sheet above its ceiling; ratchet rebuilt (23 sheets). On master
after its lineRules router (66c7665): per sheet identical, and the gate
took 1,810 s instead of 15,347 s. Baselines changed and looked at:
76-multimeter (both; com lines wired, not labels), 78-a2-calculator,
aurora65-workstation, pc110 (drawn per unit, 10 -> 6; the chips' supply
boxes stand apart, PLAN task 4), pc117, pc118.

### Stage 11x-small: lane variants and crossing repair (2026-12-26)

Lane: the 35 sheets of up to 60 symbols with defects in the 84d9d46 rows
(58 defects). Cause classes seen on the renders: a display's or matrix's
lines labelled because their wires had no free track between two close
columns (trunk order in a gap by net id; jogs only on box edges); a
display's common lines wired straight to the MCU behind a column of
segment resistors; single crossings where one two-lead part or switch is
drawn the wrong way round; like parts in each other's place.

- `channelOrder` (candidate): the trunks of a gap in the order their
  stubs ask for (a net with a pin left of the gap at row y goes left of
  every net spanning y, one with a pin on the right goes right of them),
  tried first in the gap-order search, so it wins ties; also in gaps of
  more than 24 nets, where the sort keys never ran. pc97 1 -> 0,
  60-retro-console (stc) 2 -> 0, pc112 1 -> 0.
- `farFirst` (candidate): inside an MCU's group, pins whose partner is
  also reached through many of the group's other partners (com lines
  past the segment resistors) lead the run, so their wires pass over the
  resistor column. Flag: some group has pins with different such counts.
- `fineGrid` (candidate): obstacle routes may also jog halfway between two
  foreign wires inside the pins' span (lanes at least 16 px wide), and a
  run closer than 9 px beside foreign copper costs 60 there (without it
  com0 slid 4 px under com1). Flag: an obstacle route found no clear
  shape or only a crossing one. As a default it costs many sheets (pc97
  0 -> 2, z80-pd-bench 2 -> 4): only as a candidate.
- `laneVariants`: the three, where flagged, tried on the FINAL drawing:
  each alone, each with `pairFirst`, in pairs, all three; kept if the cost
  falls. (In the variant loop before the upright pass they won less.)
- `crossFlipped`: on a final drawing with crossings, each part with a pin
  on a crossing's nets (up to 6) is tried mirrored (`toggleFlip`, the
  placement's flip toggled before the pins are laid out, so art and pins
  agree), and two like parts (same kind and pin count, one on each net)
  trade places (`swapPos`, up to 4); the cheapest kept if the cost falls.
- 35 sheets vs head-11w-84d9d46 rows (on bd9f83b = this lane + eff5a34):
  defects 58 -> 29 (islands 8 -> 5, label pairs 30 -> 10, crossings
  20 -> 14), worse 0, better 21: 76-multimeter x2 3 -> 0, 61-console-pong
  3 -> 0, 78-a2-calculator 4 -> 2, 60-retro-console 2 -> 0 / 2 -> 1,
  70-calculator x6 1 -> 0 (four of them a structural I²C crossing),
  i8086-blink 4 -> 3, pc96 2 -> 1, pc97, pc112, 77-keypad, lab-beats,
  lab-hum-finder, lab-push-pull, lab-steam-train 1 -> 0.
  Layouts 4,890 -> 5,242 (+7%; a clean drawing draws none of them).
- Not fixed: glue-logic chip-select pairs on the machine-like benches
  (aurora65, eater6502, z80-bench, i8086: long pairs between units placed
  far apart), the keypad pull-up islands of 78-a2 (the keypad's column has
  no room for all eight pins on the MCU side), board-prechin, pc102,
  school-miniorgan, lab-astable-tone. Swapping two gate units of z80-bench
  costs two crossings elsewhere.

### Stage 11x-small-2 (2026-12-26): glue parts beside the pin they serve

Lane: the 18 sheets of up to 60 symbols with defects in the head-11x-2707e63
rows (29 defects). The biggest shared class on the CPU benches: a glue gate
(a unit of a 74hc00) placed a column or a chip away from the chip select it
drives, its wire crossing another select line or falling back to labels.

- `moveNear` (layout option): `[[part, partner, pin, dist]]` moves a part,
  after every placement pass and before the bands close, so that its pin on
  the partner pin's net stands `dist` px out from that pin, level with it
  (else up to two pin pitches up or down), where its box hits no other part.
- `nearMoved` (final try): on a drawing with defects, a small part (a gate
  unit of up to three pins, a flat two-lead part, not a pendant) at one end
  of a label pair, of a crossing's two-pin net, or an island (to the nearest
  side pin of each of its nets) is moved beside its partner's pin, mirrored
  first (`toggleFlip`) where its pin faces the same way as the partner's.
  Up to 6 tries, kept if the cost falls; a second round on the kept drawing.
  z80-bench: glue1D beside ram.csb (the crossing with glue1C's rom.ceb wire
  goes); eater6502-blink: glue2A beside glue2P.3a (the pair goes);
  aurora65: glue2A beside glue2C (the crossing goes); 78-a2-calculator:
  rp_c1 beside kp1.c1, and both keypad pull-up islands get copper.
- `pinSide` (layout option, nearMoved's last tries): `[[box, pin, side]]`
  sends a generic box's pin to its other side (the weakest plain pin there
  trades places if the side is full); nearMoved tries it with the part
  moved beside the pin there. pc99: u1.cout faced left, its OR gate u4B a
  column away, the wire crossed s2's trunk; cout on the right with u4B
  beside it, 1 -> 0.
- `unwired` (stage 11x-machines) also as a final try on sheets up to 60
  symbols: the multi-pin nets a wire crosses drawn as labels, kept if the
  cost falls (pc96: b3's loop round swb crossed b0's trunk, 1 -> 0).
- The units drawing of a 31-60 symbol sheet (one layout per base, no
  projectChosen) gets crossFlipped, unwired and nearMoved too (pc99).

Quick check, sheets <= 60 symbols with defects + canaries (152 sheets)
against head-11x-2707e63: defects 29 -> 20 (islands 5 -> 3, label pairs
10 -> 8, crossings 14 -> 9), worse 0, better 8: 78-a2-calculator 2 -> 0,
eater6502-blink x2 1 -> 0, pc96 1 -> 0, pc99 1 -> 0, z80-bench x2 2 -> 1,
aurora65 2 -> 1. Layouts 5,456 -> 5,504 (+0.9%; only drawings with a
defect left draw them: pc99 +6, aurora65 +10, z80-bench +6 each).

Tried and dropped:
- A part above (below) a top (bottom) pin, its lead turned toward the
  pin's column (lab-astable-tone: SW1 beside V1's + lead): 1 -> 2 / 3.
- `pinSide` on box-to-box label pairs (z80-bench cpu.clk / acia.e, the
  sr1 -> matrix row pairs of board-prechin): no gain; sr1's side is full
  and its column has no room to grow (rtc above it).
- Unwiring the trunk a chip-select wire crosses (eater6502-full-build:
  ram.csb from glue1C over a4): the next address trunk takes the slot
  (a4 -> a7 -> a9); glue1C moved to the left of the RAM meets a0's trunk.

Open on these sheets (cause classes, not fixed):
- Structural on the CPU benches: a chip select between memory chips
  stacked in one column and a glue gate beside them; whichever side the
  pin faces, a bus trunk joining the chips above and below passes it
  (eater6502-full-build, z80-pd-bench's data/address crossing). Box-to-box
  pairs across the bus (z80-bench cpu.clk -> acia.e, z80-pd ior1.1y ->
  latch1.clk, i8086 ppi86.csb -> deci.y3b, rom86.ceb -> decm.y7b; the
  last nests if ram86 and rom86 trade places, but then deci.g1 -> inv86A
  goes to labels across both select trunks: 3 -> 3).
- 60-retro-console (mega): com1/com2 interleave on the display's side; a
  nesting route needs com2's wire outermost (a track past the box edge
  lane), i.e. a router change.
- board-prechin (4): sr1's q pins split over both sides, r_ntc a pendant
  island; pc102 rd2 a pendant island (no free spot beside ram.d2);
  school-miniorgan and lab-astable-tone as in 11x-small.

Test: `schematic-projection` "stage 11x-small-2" (z80-bench: glue1D moved
beside ram.csb drops the crossing; pc99: cout on u4B's side, no crossing).

### Stage 11x-machines (2026-12-26): the machine sheets (> 60 symbols)

Three changes, each a variant judged by the sheet's cost, each only on
sheets past FOREST_DIRECT_SYMBOLS (60), so no smaller sheet can change.

- **Units on 70-100 symbols.** 11u stopped drawing multi-unit chips per
  unit past 70 symbols, and pc110 lost 11t's 10 -> 6. Now a sheet of 71-100
  symbols gets ONE units layout with the boxes' winning options (no
  template bases; `UNITS_PLAIN_SYMBOLS`); it wins ties as before. pc110
  10 -> 6; pc117 draws 22 with units and keeps its boxes; pc118 (117
  symbols) is past the cap (22 with units, too). `noMachineUnits` turns it
  off.
- **`levelFirst`** (post-variant, flag `levelCrossed`, the chosen layout
  only): straight wires between facing pins on one row are laid before
  any trunk. In net order a strict trunk took the gap first and each of
  them crossed it once (pc118: ram_l o0..o3 -> inv3 over mar.q0's address
  trunk, four crossings). The flag is set where such a wire was refused
  only for a crossing.
- **`unwire`** (`unwired()`): the multi-pin nets that a wire crosses on
  the chosen drawing are drawn as labels (a 3+-pin net in labels is no
  defect, each crossing is one), up to two rounds, each kept only if the
  cost falls. One round alone moved the crossings to the next address
  line (pc118 15 -> 14, a1 instead of a0); after `levelFirst` it labels a
  ROM address line and the RAM data pull-down bank. Then one more try:
  the multi-pin nets with copper inside the box spanned by a label pair's
  two pins, the room a pair route would need (pc117 12 -> 9: an island
  and a leader end go, a crossing too; the seven pairs stay).

| sheet | before | after | layouts |
|---|---|---|---|
| pc118-eight-bit-machine | 15 (isl 2, pairs 6, cross 7) | 10 (isl 2, pairs 6, cross 2) | 18 -> 22 |
| pc117-microcoded-machine | 12 (isl 1, pairs 7, cross 3, leader 1) | 9 (pairs 7, cross 2) | 15 -> 18 |
| pc110-the-machine | 10 (pairs 9, cross 1) | 6 (units: isl 2, pairs 2, cross 2) | 10 -> 13 |
| pc109-fetch-cycle | 1 | 1 | 32 -> 32 |
| pc106-control-matrix | 1 | 1 | 43 -> 43 |
| five sheets > 60 symbols | 39 | 27 (islands 3 -> 4, pairs 23 -> 16, crossings 12 -> 7, leader ends 1 -> 0) | +10 |

Quick check (the five sheets) against the head-11w-84d9d46 rows: worse 0,
better 3. Sheets up to 60 symbols cannot change (every new path is behind
`isBig` or past 70 symbols); the sentinel run <= 60 symbols (167 sheets)
confirms it: 58 -> 58, worse 0. Search time on the Mac under load ~95: pc118 1,089 s for the whole
search, pc117 579 s, pc110 488 s (base run 3,949 s for pc118 at a similar
load; the load varies too much to compare). +10 layouts at ~15 s on an
idle CI worker is ~2.5 min.

Tried and dropped:
- `growCap` (a generic box grows by the rows its column has room for,
  45 px machine gaps leave one row each way): pc117 12 -> 19 as a default
  (the provisional pin sides change the sweep; pins still faced away).
- Unwiring the crossed nets without `levelFirst` on pc118: 15 -> 14 only.
- The unwire tries on pc110's winning units layout: no candidate nets
  (its crossings are pair against pair, its islands unit glue gates), 6 -> 6.

Open on these sheets (cause classes seen, not fixed):
- pc117/pc118 `inv2`: a 74HC04 between the ROMs and the bus buffers drives
  the buffers' /OE lines 1,000+ px down the column (long pairs, labels) and
  takes 7+ right-facing nets on a 7-row side (5a overflows to the left).
- pc110 add.b0/b3 <- xorb.1y/4y: a bundle that nests without crossings
  (trunks outermost-first) but loses its gap to earlier trunks.

Test: `schematic-projection` "stage 11x" (pc118: levelFirst lowers the
crossings; the unwire of the crossed nets lowers islands + pairs + crossings).

### Stage 11y (2026-12-26): round-2 lanes, gated together

Machine lane 2 alone (2a77857): 56 -> 51. Both lanes (24d9d0c): 56 -> 42,
2,530 / 2,547 defect-free, structural 0, worse 1 (school-miniorgan,
accepted in 11r), no sheet above its ceiling, 1,207 s; ratchet rebuilt
(17 sheets). Better: 78-a2-calculator 2 -> 0, eater6502-blink x2 1 -> 0,
pc109 1 -> 0, pc96 1 -> 0, pc99 1 -> 0, z80-bench x2 2 -> 1, aurora65
2 -> 1, pc110 6 -> 5, pc117 9 -> 7, pc118 10 -> 9. Baselines changed and
looked at: z80-bench (glue1D beside ram.csb; the clock became a label
pair and d6 loops ROM -> ACIA, fewer defects overall), 78-a2, aurora65,
pc109, pc110 (boxes again: 5 vs 6 per unit), pc117, pc118.

### Stage 11x-machines-2 (2026-12-26): final-drawing variants on the machine sheets

Lane: the five sheets past FOREST_DIRECT_SYMBOLS (27 of the 56 defects in
the head-11x-2707e63 rows). Every change runs only where `isBig(parts)`,
so no sheet of up to 60 symbols can change (sentinel run below).

- **Final variants on big sheets** (`finalVariants`): 11x-small's
  `laneVariants` (channelOrder / farFirst / fineGrid, each alone, with
  pairFirst, in pairs) and `crossFlipped` (a part mirrored, two like parts
  swapped) were capped at 60 symbols, and the big-sheet path returned
  before them. Now the chosen drawing of a big sheet gets them too, after
  `unwired`. pc117 9 -> 7 (`channelOrder`: the ROM data lines to and3/inv2
  in row order, two label pairs wired), pc110 6 -> 5 (`channelOrder` and
  led_bus3 mirrored, on the BOXES: pc110 is now drawn as boxes, 5 against
  the units' 6).
- **`pairsFirst`** (`crossPairsFirst`, first of the final variants): the
  two-pin nets of a crossing are routed before any trunk, crossing-free or
  not at all (the trunk they crossed then finds another track, a tree, or
  labels: a 3+-pin net in labels is no defect). All of them, then each
  alone (up to 4), then one more round with the new drawing's crossings;
  kept if the cost falls. pc118 10 -> 9: rom_hi.d2/d3 crossed the ROM
  address line a5 (after `unwire` had taken a4, the crossings moved to the
  next line each round); laid first they cross nothing, and ir_h becomes an
  island (its q lines in labels): crossings 2 -> 1, pairs 6 -> 5, islands
  2 -> 3.
- **Units from the pre-variant options** (`_preFinal`): a big sheet's units
  layout is drawn with the boxes' options BEFORE the final variants (they
  name the boxes' parts and nets, and what helped the boxes need not help
  the units: pc109 went 1 -> 2 when its units inherited `pairsFirst`), and
  gets the final variants itself when it is within UNITS_VARIANT_MARGIN (3)
  of the boxes (pc117's units are 22 against 7: no variants). pc109 1 -> 0
  (units + `pairsFirst` on ir.clk and inv_b:A.1y).
- `opts.noBigVariants` switches all of it off.

| sheet | before | after | layouts |
|---|---|---|---|
| pc118-eight-bit-machine | 10 (isl 2, pairs 6, cross 2) | 9 (isl 3, pairs 5, cross 1) | 22 -> 33 |
| pc117-microcoded-machine | 9 (pairs 7, cross 2) | 7 (pairs 5, cross 2) | 18 -> 30 |
| pc110-the-machine | 6 (units: isl 2, pairs 2, cross 2) | 5 (boxes: pairs 5) | 13 -> 40 |
| pc109-fetch-cycle | 1 (cross 1) | 0 | 32 -> 42 |
| pc106-control-matrix | 1 (pair 1) | 1 | 53 -> 53 |
| five sheets > 60 symbols | 27 | 22 | 138 -> 198 |

Quick check against head-11x-2707e63 rows: the five sheets worse 0,
better 4; the sentinel run <= 60 symbols (152 sheets) 29 -> 29, worse 0,
and every sheet's layout count unchanged. +60 layouts on five sheets (on
the lineRules router a machine layout is a few seconds). Search time on
the Mac at load ~60: pc118 ~290 s, pc110 ~240 s, pc117 ~140 s.

Tried and dropped (numbers on the chosen options unless said):
- Units for one chip only (`unitsOnly`, the glue chip with the label
  pairs): pc117 inv2 alone 12 -> 12 on the base options, 10 after a full
  search (boxes 9); and4, and3, xorb alone 15-26; pc118 inv2 alone 17.
  A gate unit between a ROM line and a far /OE pin keeps one long wire
  either way.
- `growSide` (a generic box gets as many rows per side as its partners
  pull to one side, decided after the column balance, so the y packing
  knows the height): inv2's 5a moves to the ROM side, but pc117 7 -> 12,
  pc118 10 -> 22 on the chosen options, and as a post-variant it won
  nowhere (pc109's units inherited it: 1 -> 2).
- `pairsFirst` for the broken pairs (not the crossing ones): every pc117
  pair alone 7 -> 8..12, all at once 31: a long pair route laid first
  takes the gap from a bundle.
- `partnerOrder` (two pins whose partners sit in one box ordered by the
  partner's pin row): pc118's last crossing goes, a leader end comes;
  pc117 7 -> 13 on the chosen options; as a post-variant 0 wins.
- A second `unwired` round after the final variants: no candidate nets
  on pc117, no gain elsewhere.
- Routing a listed net's trunk first (`netsFirst`) on pc118: a long pair
  wired (pairs 5 -> 4) labels three LED/resistor nets (islands 3 -> 6).
- More machine candidates (shortFirst, bank, selfGroup, multiPendant
  combinations): pc117 7 -> 9, pc118 9 -> 11. A candidate that is
  cheaper before the post-variants is not cheaper after them.
- Sweep parameter grid (column balance, long-column cost, same-column
  cost, row gap): the defaults are best or near it on pc117; on pc118 and
  pc110 a few settings were 1-3 cheaper before the post-variants, too
  noisy to keep as candidates.
- The final variants also on the first runner-up (its own `unwired` and
  variants, the cheaper kept): no sheet better, pc109 1 again (the boxes
  then start the units from the runner-up's options), +12..35 layouts.
- `unitsNear` (PLAN task 4: a chip's supply box moved beside its first
  unit after placement, nothing else moved): pc110's units sheet shrinks
  3334 -> 2614 px and the supply boxes stand by their chips, but the
  routing changes (6 -> 7; pc109's units 1 -> 3). Not kept; it costs.

Open: pc118's and pc117's glue (inv2/and3/and4) between the ROMs and the
buffers' /OE and the registers' clocks: long pairs whatever the order;
pc118's carry add_l.cout -> add_h.cin (1,500 px, one column); pc110's
clock gating (and3, or1, or2) to pc/mar clk.

Baselines that change: pc110 (boxes again, 5; the units drawing is 6),
pc109 (units, ir.clk and inv_b:A.1y laid first), pc117 (channelOrder),
pc118 (pairsFirst). Looked at: no spur, no loop round a box.

Test: `schematic-projection` "stage 11x-machines-2" (pc118: pairsFirst
lowers the crossings and the total).

### Stage 11z (2026-12-26): round-3 lanes, gated together; watch counts

Both lanes (a6e2f47e): 42 -> 18 defects, 2,540 / 2,547 defect-free, worse
0 (school-miniorgan fixed), no sheet above its ceiling, 2,172 s; ratchet
rebuilt (7 sheets). Watch counts recorded for the first time
(`totals.watch`; not defects, never in the layout cost): backtracks 247
(254 on master), longPairs 41 (40), unitsApart 45 (45). The new long pair
is pc117's inv2 -> buf_pc /OE, a wire down the whole left edge since the
glue chips moved beside the ROMs (7 -> 5 defects). Baselines changed and
looked at: pc117 (that loop), pc110, pc118, aurora65, z80-pd-bench-flat.
Oracles on master b92cdb1 before this stage: 50 / 50 goldens, O3 75 %,
golden circuits 6 defects vs 38 hand-drawn, op-amp idiom shape 76.5 %.

### Stage 11x-small-3 (2026-12-26): boxes trade places, strict trees, stacked faces

Lane: the 13 sheets of up to 60 symbols with defects in the head-11y-24d9d0c
rows (20 defects). Every change is a try on the final drawing of a sheet of
up to 60 symbols (`smallVariants`, after finalTries' passes, and on the
units drawing of a 31-60 symbol sheet), flagged where it can change
something and kept only if the cost falls; no sheet past
FOREST_DIRECT_SYMBOLS can change. They run last, so a sheet they cannot
improve keeps its drawing (run before unwired/nearMoved, the box swap took
z80-bench's ROM/RAM at equal cost: the clock wired round the sheet, cpu.wrb
-> ram.web a label pair instead).

- `boxSwapped` (`swapPos`): two chip boxes of one height (pinsPerSide), or
  two flat two-lead parts, one on each net of a crossing, trade places,
  whatever their kind or pin count (crossFlipped's swaps need the same
  kind and pins, and stop after one). One of them may be on both nets.
  The nearest pairs first, up to 4; composes with the drawing's own swaps,
  a second round on a win. i8086-blink: the two 74HC138s, then the RAM and
  the ROM, so the two select lines nest (3 -> 1); eater6502-full-build: the
  RAM below the ROM, its select under the last address stub (1 -> 0);
  school-miniorgan: R1 and C2, R1's wire to the wipers above C2's trunk
  (1 -> 0, the sheet accepted as worse in 11r).
- `treeStrict` (`strictTrees`): a 3+-pin net's tree took one crossing
  (TREE_MAX_CROSSINGS, stage 4e), which the cost counts while labels cost
  nothing. Where a tree crossed (flag `treeCrossed`), the drawing is tried
  with crossing-free trees (forest or labels). `unwire` there moved the
  crossing to the next bus line (z80-pd-bench: a12, then a3, then d0 over
  d2 on the memory chips' right side); strict trees leave none.
- `pairSided`: a label pair between two chip boxes is tried with both pins,
  then each alone, sent to the other side (`pinSide`), up to two pairs.
  z80-pd-bench: ior1.1y -> latch1.clk faced the LED lines on the left;
  on the right side the clock is one wire.
- `stackFace` (flag `stackFaceable`): two boxes stacked in one column,
  wired pin to pin (sr1 over the LED matrix it drives), had those pins
  split over both sides by the side balance: label pairs and a loop round
  the box. Such a pin faces the side the partner's pin is on (opposite the
  partner's other partners), sorted before the single-pull pins; the lower
  box runs in the reverse of the upper one's terminal order, so the U wires
  nest. `farEnd` (flag `farPins`): a two-pin net's pin pushed to the side
  facing away from its partner goes to the end of that side nearer the
  partner, so its wire wraps round the box (sr1.oe over the top to j24).
  board-prechin 4 -> 0 (the r_ntc island went with the new drawing).
- `shortLegs`: nearMoved's moves found the forest budget (120 obstacle
  routes) spent on the bus nets before the moved part's net came; a move
  that does not lower the cost is retried with forest legs of up to 90 px
  free of the budget, where the budget ran out (flag `forestStarved`).
  aurora65: glue1D's A14 input joined to glue1B's, the island goes
  (1 -> 0). (pc102's rd2 island went with `treeStrict`, 1 -> 0.)
- `laneVariants` also tries all of its flagged variants with `pairFirst`,
  last (small sheets only). 60-retro-console (mega): dis1's com lines on
  the MCU's side, channelOrder keeping their trunks clear of the MCU's
  labels (1 -> 0; 11x-small-2 thought it needed a router change).

| sheet | before | after |
|---|---|---|
| board-prechin-a2-learning-board | 4 (isl 1, pairs 2, cross 1) | 0 (stackFace, farEnd) |
| i8086-blink | 3 (pairs 2, cross 1) | 1 (swapPos x2; ppi86.csb -> deci.y3b stays a pair) |
| z80-pd-bench (both) | 2 (pair, cross) | 0 (treeStrict, pinSide) |
| eater6502-full-build (both) | 1 (cross) | 0 (swapPos ram/rom) |
| aurora65-workstation | 1 (isl) | 0 (shortLegs) |
| 60-retro-console mega | 1 (cross) | 0 (lane variants + pairFirst) |
| pc102-ram-16x4 | 1 (isl) | 0 (treeStrict) |
| school-miniorgan | 1 (cross) | 0 (swapPos R1/C2) |
| z80-bench (both) | 1 (pair) | 1 (unchanged) |
| lab-astable-tone | 1 (cross) | 1 (unchanged) |

Quick check, sheets <= 60 symbols with defects + canaries (147 sheets)
against head-11y-24d9d0c: defects 20 -> 4 (islands 3 -> 0, label pairs
8 -> 3, crossings 9 -> 1), worse 0, better 10; no clean sheet's drawing
changed (options identical). Layouts 4,623 -> 4,719 (+2.1%; only sheets
with a defect left after the old passes draw them, z80-bench +17 each,
i8086 +16).

Tried and dropped:
- `farReverse` (pins pushed to the side facing away from their partners in
  the reverse of the partners' order, so wrapping wires nest): on
  60-retro-console the com lines then split over and under the display
  (1 -> 3); the lane variants with pairFirst fixed it instead.
- Swapping the RAM with the ROM on z80-pd-bench (the data/address
  crossing): rom.ceb becomes a pair (2 -> 3). `unwire` of d2 / a12 moved
  the crossing to the next bus line; strict trees did not.
- pinSide on ppi86.csb / deci.y3b (i8086, each, both): another pair
  breaks (pb7 -> rl7) or the pair stays (1 -> 1).
- pinSide cpu.clk on z80-bench: the CPU is the hub, its sides are fixed
  by the hub planner (no-op); acia.e alone: 1 -> 1.
- lab-astable-tone: SW1 swapped to the top of its column 1 -> 3.

Open: z80-bench's clock (cpu.clk -> acia.e across the select trunks of
glue1A/glue2A below the ACIA), i8086's ppi86.csb -> deci.y3b (the decoder
at the bottom of the memory column, the PPI at the top), lab-astable-tone's
V1 + rail into SW1 across the column's b12 trunk.

Baselines that change: aurora65-workstation (glue1D wired to glue1B's
A14), z80-pd-bench-flat (strict trees, clock on the boxes' right). Looked
at: no spur, no loop round a box.

Test: `schematic-projection` "stage 11x-small-3" (one per option, single
layouts).

### Stage 11x-machines-3 (2026-12-26): chip-pair bases, crossing pins swapped, moved parts bring their chain

Lane: the four sheets past 60 symbols with defects in the head-11y-24d9d0c
rows (22 of the 42 defects). Every change runs only past
FOREST_DIRECT_SYMBOLS, so no sheet of up to 60 symbols can change (sentinel
run below: per sheet identical, layout counts identical).

- **Machine bases** (`MACHINE_ALTS`, option `chipWeight`): a machine
  (MACHINE_MIN_SYMBOLS = 70+) whose drawing keeps a defect is searched again
  from the machine-sweep base with `chipWeight: 4`, then `3`: a two-pin net
  between two chips (more than three wired pins each: a carry, a ROM line
  into a glue chip, a glue output into a buffer's /OE or a register's
  clock) pulls its chips together that many times harder in the column
  balance and both row-order passes, so a glue chip stands beside the
  chips its single wires go to, not between the LEDs and buses that
  outweighed them. Each base is the WHOLE search (candidates, twins,
  post-variants, units, final variants) and the cheapest final drawing
  wins; the plain search wins ties. Judged on the final drawing because
  the pre-variant cost does not predict it (11x-machines-2). pc117 (cw4):
  inv2 sits beside buf_ram/buf_a and the ROMs, ram -> inv3 -> buf_ram
  reads left to right. pc118 (cw3): the three islands go (ir_h's q lines
  and the RAM pull-downs get copper), the crossing goes.
- **`crossSwapped`** (final variant on big sheets, option `pinSwap`): two
  two-pin nets that join the same two boxes and cross each other trade
  their pins' rows on one box (rom_hi.d0/d2 -> inv2.5a/4a on pc117 and
  pc118: the box's order disagreed with the ROM's). Up to 4 tries, kept if
  the cost falls.
- **`nearMoved` on 61-69 symbols, with followers** (pc106 alone in the
  corpus): the 11x-small-2 final try now also runs on a big sheet short of
  a machine (boxes and units drawings), and there each try is also made
  with the small parts hanging off the moved part's other pins brought
  along (two-pin nets, depth 2): pc106's or2:B beside and1:B.y alone moved
  the label pair to its LED; with led_ce beside or2:B.y and rl_ce (an
  upright resistor, new `moveNear` entry flag `'hang'`: hung under the
  stub's end) it is 0. A plain `moveNear` entry still skips upright parts.

| sheet | before | after | layouts |
|---|---|---|---|
| pc118-eight-bit-machine | 9 (isl 3, pairs 5, cross 1) | 5 (pairs 5) | 33 -> 106 |
| pc117-microcoded-machine | 7 (pairs 5, cross 2) | 5 (pairs 5) | 30 -> 92 |
| pc110-the-machine | 5 (pairs 5) | 4 (pairs 3, cross 1) | 40 -> 104 |
| pc106-control-matrix | 1 (pair 1) | 0 | 53 -> 56 |
| pc109-fetch-cycle | 0 | 0 | 42 -> 42 |
| five sheets > 60 symbols | 22 | 14 (islands 3 -> 0, pairs 16 -> 13, crossings 3 -> 1) | 198 -> 400 |

Quick check against head-11y-24d9d0c rows: the five sheets worse 0,
better 4; the sentinel run <= 60 symbols (147 sheets) 20 -> 20, worse 0,
better 0, every layout count unchanged. Corpus estimate 42 -> 34. The
machine bases cost +202 layouts on three sheets (each base is a full
search); `noMachineAlts` turns them off. Search time on the Mac at load
40-80 (other lanes running): pc118 906 s, pc110 604 s, pc117 483 s (at
load ~2 the plain search was 47 / 38 / 25 s).

Tried and dropped:
- `glueWeight` (the same pull, only for two-pin nets with an end on a gate
  chip, 74hc04/08/32/86/00 or a unit) at 1.5/2/3/4/5/8/12, on both passes,
  only the column balance or only the row order: pc110 5 -> 4 at 2 and 5,
  pc117 and pc118 never better (7..20, 10..21); `chipWeight` 4 beat or tied
  every setting, and the combination cw4 + glue 2 ties cw4.
- `chipWeight` 2/6/8: pc118 11/14/17, pc110 7/5/6; only 3 and 4 kept.
- `growBox` (a box at a pair whose pin faces away from its partner gets
  one more row a side; pc110's inv3 has 4 + 4 signal pins and 7 rows):
  the taller box re-packs the column and the sweep re-orders the sheet,
  pc110 4 -> 6 on the chosen options.
- Manual moves on pc106 without the resistor following: 1 -> 1 (the pair
  moves to the LED, or a crossing with the resistor's wire).

Open on these sheets (cause classes, not fixed):
- pc117 / pc118: the glue outputs to far consumers (inv2.1y -> buf_pc.1oeb,
  inv2.3y -> buf_ir.1oeb, and4 -> breg/oreg clk, and3 -> pc.clk) and
  rom_lo.d7 -> and4.1a stay label pairs: each glue gate feeds a consumer in
  another block, and a box seats all six gates in one place. On pc117 one
  such wire (inv2.1y -> buf_pc.1oeb) is now copper looping round the left
  of the sheet: no defect, but long.
- pc118: the carry add_l.cout -> add_h.cin (the h and l blocks stacked with
  the glue chips between them in one column), breg_h.q3 -> xorb_h.4a.
- pc110: inv3's fourth inverter overflows to the far side (ram.o3 ->
  inv3.4a, inv3.4y -> buf_ram.1a3); or1.4y -> inv2.2a; one crossing
  breg.clk / buf_ram.1oeb.

Test: `schematic-projection` "stage 11x-machines-3" (pc106: the gate with
its LED and resistor moved; pc118: pinSwap removes the ROM/inv2 crossing).

### Stage 11x-watch (2026-12-27): fixing by the watch counts

Lane: the watch counts of stage 11z (`backtracks`, `longPairs`,
`unitsApart`; no defects, never in the layout cost). Every change is a try
on the final drawing of a sheet of up to 60 drawn symbols (`watchVariants`,
after smallVariants; on a mid sheet's units drawing as well), flagged where
it can change something, and kept only if the defect cost does not rise AND
the watch count falls (backtracks + longPairs, or unitsApart): a tie-break,
not a cost. A drawing without a watch count draws no extra layout, so no
clean sheet's drawing changes.

Survey of the 301 backtracking pin ends on the 182 sheets of up to 60
symbols with a watch count (head-11z rows): wipers 47 (a wiper pointing up
at a pin below it), LED/resistor chains 27 + 22 + 10 + 9 (the series
resistor a column away from its LED), transistor collectors 17 (the load
left of the transistor), labelled one- and two-lead boxes 16 (ammeter,
antenna, earphone: no art, so faceChain skipped them), whole chips 14,
gate units 12 + 12 + 8, op-amp feedback 8 + 7.

- `faceTurn` (facedTurns): a part of three or more leads drawn from its art
  (potentiometer, op-amp unit, gate, transistor) whose pins face away from
  their partners is mirrored left to right, top to bottom (new:
  `vflipped`, `mirrorShapeY` in schematic-symbols; placedShape applies it,
  so the panel, the SVG and every art check see it) or both, whichever
  leaves the fewest partner pins behind a pin's facing; only where every
  pin has an anchor in the turned art. A labelled box of one or two leads
  trades its pins' sides. All flagged parts together, then each alone (up
  to 4). arduino-04: pot1's wiper points down to a0 instead of looping
  over the pot.
- `nearWatched` (moveNear on a watched net): a small part (a flat two-lead
  part, a gate unit) at one end of a backtracking or long two-pin wire is
  moved beside its partner's pin, facing it, alone and with the small parts
  hanging off its other pins (`chain`, not through a supply rail); an
  upright two-lead part stands in line above (below) a pin facing up
  (down), turned end for end where needed (moveNear mode `stack`).
  38-npn-switch: r1 over the LED's anode; pc24-light-gate: the LED and its
  resistor at q1's collector; lab-battery-threshold: two of the three
  resistors beside their LEDs. Up to 8 tries, two rounds.
- `unitsNear` (nearUnits): a split chip's supply box (`<chip>:P`) more than
  400 px from every unit moves to the nearest free spot by the chip's first
  unit, in the unit's own column first (`unitsNearCol`), then anywhere
  within two half columns; all boxes at once, then box by box (up to 4) and
  the ones that cost nothing together. lab-2bit-adc: all four boxes above
  their units (anywhere: one box across two wires, 0 -> 2 defects); pc90:
  u1P beside u1A, not a sheet's width away. (The lab patch did this in the
  machine sweep's placement; as a post-pass kept on cost it costs nothing.)
- schematic-quick prints the watch totals and layouts of base and run.

Watch counts on the 182 sheets of up to 60 symbols with one (vs head-11z
rows): backtracks 239 -> 106 (<= 20 symbols 210 -> 89, 21-60 29 -> 17),
longPairs 38 -> 20, unitsApart 37 -> 7; defects 4 -> 4, worse 0, no
sheet's watch count rose. Backtracking pin ends by class: wipers 47 -> 5,
LED anode 27 -> 6, resistor 32 -> 18, collector 17 -> 9, labelled boxes
16 -> 4, diode cathode 5 -> 0; chips 14 -> 14, op-amp feedback 15 -> 14.
Sentinels <= 60 symbols (139 sheets): defects 4 -> 4, worse 0, backtracks
22 -> 13, unitsApart 5 -> 0. Layouts 10,328 -> 10,882 on the 182 sheets
(+5.4 %; about +2 % of the corpus's 26,081), none on sheets without a
watch count.

Baselines changed and looked at: pc114-alu-flags (led_zero beside
zero.pqb, a long pair gone; the a_hi pull-downs drawn otherwise at equal
cost), aurora65-workstation (glue1P beside glue1A), z80-bench (glue1P and
glue2P under the glue gates). Tests: schematic-projection (new: faceTurn on
a wiper), -units, -svg, -forest pass.

Left, and why:
- Loops that are the circuit, not the drawing: an op-amp follower's or
  integrator's feedback (out -> its own inverting input), a cross-coupled
  NAND latch (pc71), a D flip-flop's q_bar -> d (ttl-clock-module): about
  12 of the 106. The scorer could skip a net whose two pins are on one
  symbol; not changed here (the ratchet's definition is the coordinator's).
- Whole chips (14 pin ends: an MCU's analog pin on the side away from its
  pot, a latch's clock): the hub planner fixes their sides.
- The glue gates of the 6502/Z80 benches (gate -> gate inside one package,
  900 px apart): moving one costs a defect; those sheets also take 100 s+
  each.
- A collector whose LED sits a column left (lab-two-band-light-organ): a
  flat LED cannot hang under a pin facing sideways; the move would need the
  LED stood upright.
- Machines (> 60 drawn symbols) get none of these tries (layout budget).

### Designer connectivity and gate reliability (2026-12-26)

The gallery scorer already used `Circuit.resolvedNets`. The panel used
`board.getNets()`, after simulator filtering. A wire from a generic IC's
SDA to a 12-pin header's p12 vanished completely. The old panel showed
the first two pins of each box instead. Comparing terminal membership on
2,547 gallery circuits did not expose this. The research panel did.

On fresh imports of 58 KiCad sheets, 50 contained header or generic IC
pins on multi-terminal nets. For each such endpoint, look for a drawn
pin with the same part, terminal and resolved net. With board nets,
1,052 of 1,666 endpoints failed this check across 42 sheets. With
resolved nets, all 1,666 matched. A Chromium run on the 58 inputs also
found all 1,666 in the worker projections and matched the on-screen
symbol counts to all 744 projected symbols. These counts check the
projection against the imported circuit. They do not prove source
fidelity, visible copper continuity, simulation or physical behavior.

The designer now projects on demand in a module worker. A replacement
cancels the old job. Pending results cannot be downloaded for a different
circuit. The SVG writer can serialize an existing projection, so image
saves do not lay out the sheet again. Hosts without usable workers still
run the same projection locally. Layout options, budgets, scores and
reviewed drawings did not change. The 42 defects in stage 11y remain
the last gallery measurement.

The gate used to return the status of `tee` and overwrite the ratchet
before checking regressions. It now checks the pinned corpus by content,
compares each sheet and class with the base and reviewed ceilings, reads
the audit JSON including the Q2 census, and publishes the ratchet only
after the requested steps succeed. `--rows-only` is a survey and cannot
update it. The quick runner also rejects missing results without a base.
A historical 257 to 218 survey still reports one worse sheet. The gate
rejects that comparison. Failure controls include bad JSON, an absent
sheet, duplicate results, missing goldens and a failing command that
prints a convincing success summary. Review O3 agreement and visual
changes separately when changing layout.

### Stage 11x-units-export (2026-12-27): multi-unit chips in the exporters and goldens

No layout change (`schematic-projection.js` untouched); no sheet's defect
count can move.
- Exporters draw what the app draws: `noUnits` dropped in
  `exporters/circuitikz.js` and `exporters/circuit-json.js`. circuitikz
  draws an op-amp (a unit or a whole single op-amp) as an `op amp` node and
  a gate as an `american <and|nand|or|nor|xor|not> port`, turned to its
  output pin and mirrored when its first input lies on the other side, one
  stub from each projected pin to its node anchor (so the projection's
  wires land exactly) and the chip's terminal name at each unit pin; the
  rest box `U1P` stays a labelled box. Circuit JSON keeps one
  source_component per chip with all its ports and emits one
  schematic_component per unit pointing at it; label leaders are now
  exported as traces (a label's anchor floated 13 px off its pin, so the
  drawing read back as split nets).
- `test/units-export.test.js` reads both exports back from the exported
  text alone (copper, T joins, labels by text, ports) and compares the
  partition with resolvedNets: an lm324 sheet and a 74hc00 sheet in-repo,
  lab-2bit-dac and pc93 from the corpus. Run locally on all ten corpus
  sheets below: no merged, no dropped connection (pc114: the app keeps
  the 74hc86 boxes there, so its exports are boxes). golden-check
  `--mutate` on the ten redrawn goldens: rotate-symbol, short,
  move-wire-end, drop-junction 10 / 10 caught, relabel 4 / 4.
- Goldens: the 10 with multi-unit chips are redrawn per unit
  (lab-led-light-sensor, lab-led-threshold, lab-2bit-dac, lab-motor-speed,
  pc90, pc93, lab-nand-code-lock, z80-bench, eater6502-blink, pc114).
  Unit symbols carry `part` and `unit`; README documents it. golden-check
  takes the unit pins from a projection that splits every such chip
  (`splitUnits` -> projectSchematic -> `restoreUnits`), whatever the
  app's cost picks: 50 / 50 electrically equivalent. golden-compare
  measures the app's own drawing (`loadCircuit(f, {app: true})`) and pairs
  a golden unit with the app symbol drawing the same chip terminal (two
  units of one app box are no h/v pair).
- O3 on the ten redrawn sheets, sum of per-sheet scores: master
  (old goldens against the noUnits drawing) 7.073; old goldens against the
  app's actual drawing 6.931; redrawn goldens against it 7.013. Mean over
  the 50: 75 -> 75 (exactly -0.12 pt against master's noUnits measurement,
  +0.16 pt like for like; the -0.28 pt is the app's drawing on these
  sheets, which master did not measure).
- Layout count: golden-check projects the 10 unit sheets once each (the
  units, as before the boxes); golden-compare projects them as the app
  does (boxes and the units candidate). Exports run the app's projection.

### Stage 11x-idioms (2026-12-27): op-amp idioms seated during placement

Lane: PLAN task 5. The 11t templates move an op-amp stage's parts AFTER
placement; on a crowded sheet every offset collides (lab-opamp-gain: the
plain template draws both stages only at the price of a crossing, so the
cost kept the drawing without either).

- `idiomCluster` (a candidate of its own, tried in projectChosen after the
  plain templates, on the same bases): with it, an inverting or
  non-inverting stage is seated in the hub grid as ONE cluster. The unit's
  slot reaches up over the feedback row (`topOf`: the column packing and
  the hub's own row leave it free), and the feedback and input / ground
  resistors take the template's offsets beside the unit (`xShift`) instead
  of slots of their own; the pendant, divider, upright and drop passes leave
  them there, and the 11t template then lands at its first offset. A
  cluster the hub does not reach, or whose resistor is the hub, is drawn the
  old way; machine sweeps get none.
- Owner ruling 2026-12-25 kept as a rule of the candidate: it wins a cost
  tie only if the watch count (backtracks + longPairs) does not rise
  (lab-opamp-gain's first cluster drawing tied on defects with one more
  backtrack; the base it now wins on has none more).
- New idioms (`schematic-idioms.js`): `follower` (OUT tied to -, the
  signal on +; a unit with + on a supply is an unused section, not a
  follower; source and load are referred to, not taken) with shape
  "source left of the unit, load right of it", and `comparator` (no
  feedback, one input fed by a VCC/GND resistor pair; before `divider`,
  so it takes the pair) with shape "divider stacked, left of the unit".
  Templates: a comparator's divider is seated in the cluster beside the
  input it feeds and drawn by the 11t divider-beside code (unchanged); a
  follower's mirrored triangle is turned back and a load to a supply rail
  hangs off OUT on its right (lab-opamp-follower), only in the cluster
  candidate. `flags.idioms` is not raised by a follower, so follower-only
  sheets get no plain-template layouts; `flags.opampIdiom` gates the
  cluster tries.
- In the cluster candidate an op-amp idiom's unit that is the hub hangs its
  parts off the sides its ART puts the pins on (OUT's first, so a
  follower's load, on the net OUT shares with -, goes right), not off the
  generic box's halves the hub planner uses for art-less boxes
  (lab-led-threshold: the follower's four LED chains stood left of it;
  lab-thermocouple: the meter left of the amplifier, the input wire looping
  round it).

Measured on the 35 sheets with an op-amp or comparator (the only sheets the
change can reach) against the master rows (head-11xw drawings):
- Idiom survey (`scripts/schematic-idioms.mjs --shape` definition): op-amp
  shape 26 / 34 (76.5 %) -> 32 / 34 (94.1 %) with the 11t idioms
  (lab-opamp-gain 0/4 -> 4/4, lab-2bit-dac 0/2 -> 2/2); with follower and
  comparator counted, 41 / 55 (74.5 %) -> 52 / 55 (94.5 %). Corpus shape,
  by difference (only op-amp sheets move): 409 / 605 (67.6 %) -> 415 / 605
  (68.6 %); with the new idioms 435 / 626 (69.5 %).
- Defects 0 -> 0, backtracks 21 -> 20 (lab-opamp-gain 1 -> 0), longPairs
  0 -> 0, unitsApart 0 -> 0; no sheet's defect or watch count rose.
  Layouts 3,413 -> 3,427 (+0.4 %, at most 4 more per op-amp sheet; none
  elsewhere). schematic-quick on the 35 sheets against the head-11xw rows:
  worse 0.
- Drawings changed (18 of the 35, all looked at): lab-opamp-gain (both
  stages textbook, the pot's input.W label pair wired), lab-2bit-dac (U1B's
  feedback over the triangle, the U1A.OUT label pairs gone),
  lab-thermocouple and lab-two-led-monostable (signal left to right, the
  output's parts on the right), lab-led-threshold, lab-virtual-ground,
  lab-v-to-f, lab-opamp-follower (the follower's loads right of OUT),
  lab-crossfade (the same, its LED chains now reached by a label pair
  instead of a loop round the unit), lab-log-amp, pc40, pc48, pc54 (small
  shifts), 76-multimeter and -flat (baselines: amp1A seated beside the MCU,
  the P1.0 label pair wired).
- Left: lab-precision-rectifier's follower (its output joins the other
  unit's input and a diode: the load stays left); lab-opamp-blinker's
  divider and lab-window-comparator's switch (no op-amp template).

### Machine pins and optical paths (2026-12-27)

Two different faults called for different checks.

* When a bus has more signals for one face than there are pin rows,
  assigning all the pins before placement can send the last pair around
  the package. Wait until shunts have moved and the machine search has
  selected a drawing. Add just the missing rows in available space,
  keeping the order of the opposite pins. In a vertical stack a clock
  can instead trade rows with a corner power port. Try at most two
  layouts, only on machines of at least 70 symbols with a remaining
  defect. Require a strictly cheaper drawing and guard each defect
  class, backtracks and long pairs. Split units are excluded.
  `noMachinePins` disables the pass. Explicit layouts stay single unless
  the probe opts in.
* A dashed light path can pass through several parts on a sheet with a
  zero defect score. For the 13 links on 12 optical sheets, testing the
  actual SVG lines (including arrowheads) against other bodies found
  five blocked paths through seven bodies. The panel and export now use
  the same one-bend search around bodies, names, net labels and power
  glyphs. The same check found zero blocked paths. Clear links keep their
  straight shafts. If a sheet has no clear candidate the old arrow remains.
  `noOpticalDetour` gives the original geometry. There is no electrical
  routing or scoring change for these links.

| Machine | Broken pairs | Crossings | Extra layouts | Restored connection |
| --- | ---: | ---: | ---: | --- |
| pc110 | 3 → 2 | 1 | 1 | ram.o3 to inv3.4a |
| pc117 | 5 → 4 | 0 | 2 | and4.2y to oreg.clk |
| pc118 | 5 → 4 | 0 | 1 | breg_h.q3 to xorb_h.4a |

The three reviewed exports have no symbol overlaps or through-body wires.
The fourth RAM line jogs around a shunt label, the clock comes around the
right of the stack and all four register lines run straight. Both machine
tests fail with the pass off. The optical test fails with detours off.

A review of ten zero-defect optical sheets found a remaining interaction
between two light paths on lab-led-heat-light. On the landed watch layout,
pc98 led1 to rl1 runs straight and the pc98 and pc99 ra1 leads face the
switch rows. No switch-bank override was needed.

The complete default searches on pc110, pc117 and pc118 reproduced the
reviewed SVGs byte for byte in 310, 235 and 557 seconds respectively
(single low-priority CPU, shared load). The independent SVG readback
matched all 474, 461 and 675 connected non-port pins.

The first full run stopped at 46 / 50 electrical comparisons. For a
generic meter the projection kept the exchanged leads but dropped the
mirror flag. The reference reader also missed vertical reflection and
undid rotation and reflection in the wrong order. Preserve the mirror
and map pins and directions back into the symbol's local frame. Both
regressions have tests. The four saved drawings also passed independent
SVG readback. The reference files are unchanged.

Full gate on `54d395ae` against the post-#322 rows (2,547 sheets):

- Three sheets improved, none worsened. Just four extra layouts across
  the gallery. The other 2,544 score rows are identical.
- Broken pairs 16 → 13, crossings 2 → 2, all other classes zero.
  Fixable defects 18 → 15, structural defects zero, 2,540 sheets clear.
  Backtracks 113, long pairs 23 and separated units 15, all unchanged.
- Truth audit clean with the same Q2 census (89 leads on 71 sheets).
  Electrical comparison 50 / 50, O3 agreement 75%. The floor comparison
  counted 40 defects on the hand drawings and two on the generated ones.
- All regenerated baselines matched the reviewed files byte for byte.
  The schematic suite passed 219 tests with zero skips.

### Dense imports, machine rows and optical leads (2026-12-27)

A connector sheet with nine symbols and 288 visible pins tried 116
layouts. Many candidates produced the same placed pins. Keep every
candidate and tie break. Within a search of at most 30 symbols, reuse
routes for drawings above 52 pins when the ordered symbol geometry,
hub mode, gap widths and routing options match. The parts and nets are
fixed for that search. Keep the candidate's placement flags separate
from the shared routing result. Stop retaining results at 192 drawings
or 4,194,304 key characters. The synthetic 57-pin control took
17 routing passes instead of 48 for the same 38 layout attempts,
including widenings. The control checks the chosen options and flags
as well as the drawing. `noRouteReuse` disables the optimization.

The first version only showed previews above 52 pins. One 42-pin
import then waited almost ten seconds. The worker now sends the first
full-package layout as it searches. The panel waits 160 ms for a possible
quick finish before displaying the preview. Only the final result can
reach SVG, PNG or the report. Tests hold actual worker messages and
exercise cancellation, late delivery and 42- and 54-pin saves.

In a single-CPU Chromium check of 58 imports, all final SVGs matched the
previous version byte for byte. Independent readback matched 3,364
connected pins. The first drawing appeared within 2.33 s on every sheet.
The slowest final result fell from 47.1 to 30.9 s, while the median
increased from 1.52 to 1.76 s. These were separate runs under shared
load. Forty sheets showed a preview. The other 18 finished first.

For a machine that still has defects, try one last layout after packing
the parts. Slide a bundle over an adjacent supply port, face both ends
of a stacked pair outwards or fit the row from the other end. Restore
local legs when the forest routing budget ran out. Accept only if the
defect classes, watch counts and label count on each net do not rise
and a defect class or backtrack count falls. A candidate that restored
one extra pair on pc118 split a seven-pin control wire and was rejected.
`noMachineRoutes` turns off this pass.

| Sheet | Defects | Backtracks | Labels | First layout | Full search |
| --- | ---: | ---: | ---: | ---: | ---: |
| pc110 | 3 → 2 | 0 → 0 | 305 → 294 | 5.0 s | 271 s |
| pc117 | 4 → 3 | 2 → 0 | 303 → 296 | 7.8 s | 209 s |
| pc118 | 4 → 4 | 2 → 1 | 434 → 426 | 7.6 s | 410 s |

Each full search on one low-priority CPU reproduced the reviewed winning
SVG byte for byte. The independent reader matched 474, 461 and 675
connected pins respectively. The three controls fail with the pass off.

The SVG check used horizontal bounds for upright artwork. It reported a
false crossing on lab-colour-sensor and missed wires near the long end.
Use the same rotated box for the router, SVG checks and optical paths.
One pitch is enough to separate the light paths on lab-led-heat-light.
Keep arrowheads clear of pins and wire corners where possible and clip
diagonals at the edge of a boxed sensor. On lab-fibre-tone the old
approach followed the receiver's electrical lead. The optical changes
leave electrical wiring alone.

The full schematic gate compared the #321 drawings (`54d395ae`) to
`c06cfa4c` over 2,547 sheets. Broken pairs fell from 13 to 11,
crossings held at two and all other defect classes stayed at zero.
Two sheets improved and none regressed. The 2,540 clear sheets stayed
clear. Only the three rows above changed, each with one extra trial.
Backtracks fell from 113 to 110. Long pairs (23) and separated units
(15) stayed level. The audit passed with the same 89 Q2 leads on 71
sheets. All 50 electrical checks passed, O3 agreement was 75% and the
floor comparison found 40 hand and two generated defects. All 227
schematic tests passed. The follow-up in `15565cad` changed preview
delivery and browser coverage only. All five browser export tests
passed with the final timing policy.

### Relay terminals and serialized SVG checks (2026-12-27)

Replaying all 2,547 winners from `c06cfa4c` reproduced every score.
The independent SVG reader still flagged 13 leads on four sheets.
On lab-led-shunt, adding the origin back to the local path endpoint
gives exactly the pin coordinate. Subtracting the origin first had
introduced a rounding error. Match in drawing order and retain exact
equality. Moving an endpoint by 0.001 still fails.

The other twelve leads were on lab-ring-relay and both pc25 drawings.
The old art ended a pixel away from the pin rows, inside the ordinary
stroke check's 1.5 px allowance. A nearby stroke can belong to the wrong
terminal. On lab-ring-relay the coil connections landed on opposite
sides of the relay, one on the switch. On pc25 the apparent spare lead
was the armature. Draw both winding connections opposite common and
the two throws. The arm touches NC at rest. The spare lead is now NC
on all three drawings. Keep terminal names on a box for a fully wired relay, a
coil alone or an unfamiliar layout. The `noRelayArt` layout option forces
the box.

The audit now serializes each winning layout once and reads it back
against a key with no wire groups or projected net IDs. A missing
readback result or a single error fails the gate. The three added
drawing tests fail on the prior version. Eight Chromium downloads
equalled local SVGs byte for byte. The panel showed every saved symbol
path and readback matched all 213 connected pins. On one CPU the
slowest of these was lab-nand-code-lock at 5.51 s, with a preview at
0.67 s.

The first candidate also replaced the five-terminal box. It passed
SVG readback but changed the contact positions of lab-nand-code-lock,
leaving 49 of 50 electrical comparisons passing. Both pc38 sheets grew
from 243,360 to 289,440 square pixels. Keep their original pin-labelled
boxes. All three of those drawings then matched #326 byte for byte.
With one throw open, the correct relay leads cost two more bends on
lab-ring-relay and one each on the two pc25 drawings.

The full gate compared `c06cfa4c` and `255dab07` across 2,547 sheets.
All 48,285 connected non-port pins passed SVG readback. Eleven broken
pairs, two crossings and zero defects in every other class stayed
unchanged. No sheet gained or lost a scored defect. The watch counts
held at 110 backtracks, 23 long pairs and 15 separated units. The only
three changed score rows were the relay sheets above. Lab-ring-relay
took two extra layout trials. The 89 unused leads, tracked baseline
drawings and ratchet held. All 50 electrical comparisons passed,
O3 agreement stayed at 75% and the floor comparison found 40 hand
and two generated defects. All 230 schematic tests passed.

### Direct connections on the last seven sheets (2026-12-28)

The machine search chose good places for individual chips but left
too little space to join every pair. On pc118, an inverter and its
buffers sat more than 900 pixels apart. The two adders were seven
chip heights apart. Moving one pin at a time could also break a shared
control line.

Try a bounded placement on flat logic sheets of 70–128 symbols before
running the hub search. A chip and its direct neighbours occupy adjacent
cells. Place the most constrained chip first and reject intersecting
diagonals. Seat bundles together, nest turns between stacked packages
and leave room for the indicators. Give each short connection a track
before routing long buses. Only a drawing with zero defects **and** zero
watch counts can finish early. Otherwise keep the normal search, as on
pc109. Use `noMachineGrid` to isolate the older router.

| Machine | Defects | Layouts | Bends | Labels | One grid layout |
| --- | ---: | ---: | ---: | ---: | ---: |
| pc110 | 2 → 0 | 106 → 1 | 128 → 104 | 294 → 283 | 1.38 s |
| pc117 | 3 → 0 | 95 → 1 | 118 → 87 | 296 → 283 | 0.66 s |
| pc118 | 4 → 0 | 108 → 1 | 167 → 145 | 426 → 412 | 3.22 s |

Times are for the winning grid alone on one shared CPU. The earlier
full searches took 271, 209 and 410 seconds under different load.
The grid shrank all three drawing areas. An early pc118 trial left 13
islands. Another reached zero defects but replaced a seven-pin wire
with five labelled pieces. Grouping common inputs on adjacent corners
and placing the driver beside them keeps it continuous. Tests also
protect the shared enable on pc110 and check both tips of the recovered
wires. Nine multi-pin nets across the three machines use more labels
than in the old placements. The total falls by 38. The local pin-swap
pass still rejects any increase on an individual net.

On small drawings, try moving the upright source towards its switch,
trading labelled rows on opposing boxes or extending a crowded face
by two rows. Keep only a strict improvement with no increase in any
defect class, watch count or label count per net. This repairs
lab-astable-tone, both z80-bench files and i8086-blink respectively.
Use `noSmallRouteRescue` to compare.

The Z80 reference draws the clock as labels. Connecting it cost one
copper agreement out of 34. Rerouting with the processor on the left
left two pairs open. Reflecting the successful layout with the gates,
ports and wire bends instead keeps the letters readable and the pins
connected. Left/right agreement rose from 1/18 to 12/18. The overall
sheet score rose from 66.4% to 78.0%. Use `noAddressFlow` to compare.

In a single-CPU Chromium check of Circuits Designer, all seven final
SVG downloads matched the focused drawings. Independent readback
checked 2,023 connected pins. The three machine workers finished in
2.48–3.13 seconds. The i8086 and Z80 drawings still took 37.6–55.9
seconds to finish, with previews visible in 0.93–1.07 seconds. No
download controls appeared on a preview.

Two failures surfaced during qualification. The first run passed
49/50 electrical comparisons. Reflecting the Z80 drawing moved four
supply pins on two generic boxes without marking the boxes as flipped.
Recording their transform restores the pins in symbol coordinates.
The second run passed 50/50, but three mutation tests could no longer
find a proper crossing between nets anywhere in the gallery. Use the
astable's pre-rescue layout for these mutations. The tests still turn
a crossing into a false tap, corner or junction and require each fault
to disappear after restoring the drawing.

Full gate on `0ae770ed` against `255dab07` with the same corpus and
scorer. All 2,547 sheets loaded. Seven improved and no others changed
score rows. Broken pairs fell from 11 to zero and crossings from two to
zero. Every other defect class stayed at zero. Backtracks fell from
110 to 107, long pairs from 23 to 20 and separated units held at 15.
No individual watch count rose on any sheet. The gallery took 272
fewer layout trials. Only the three machines and z80-bench changed
among the tracked drawings. Each matched its browser download.

The truth audit passed, including SVG readback of 48,285 connected
pins. The unused lead census held at 89 on 71 sheets. All 50 electrical
comparisons passed and O3 stayed at 75%. The separate floor comparison
on the app inputs counted 40 defects in the hand drawings and one in
the generated drawings, down from two. The remaining pair is on the
app version of pc114-alu-flags, whose source differs from the gallery.
All 238 schematic tests passed without skips.

### The carry between adders on the app's pc114 (2026-12-28)

The app and gallery versions of pc114-alu-flags have the same 54
terminal groups. Moving five packages to different breadboard rows
changes column IDs. Sorting by those IDs gave earlier signals the
tracks that join the low adder's carry out to the high adder's carry
in. Reordering the input array alone made no difference. Routing the
carry first cost two extra labels. Swapping the rows of the two ends
also left shared lines split.

For a 31–69 symbol machine sweep using whole packages, retry the final
placement once when a pair remains broken. Order routes by their
sorted part and terminal names. Accept only with fewer broken pairs,
fewer labelled signals, fewer signal labels and no higher defect or
watch count. Use `noTerminalOrder` to compare. An explicit layout
still runs alone unless the caller asks for the retry.

On the app drawing the carry is now continuous. Three signals lose
their labels and two gain them. The number of labelled signals falls
from 16 to 15 and the total label count from 103 to 101. Bends rise
from 60 to 70. Both saved SVGs passed readback on 188 connected pins.
The regression test changes the seating, checks all terminal groups
and fails on the previous router. Copper agreement rises from 76% to
78%, taking the sheet from 65% to 66%.

Full gate on `2971a484` against `0ae770ed`. The app floor comparison
now counts 40 hand and **zero generated** defects across 50 references.
All 50 electrical checks pass. Mean O3 holds at 75%. The 2,547 gallery
score rows, ratchet and baseline drawings are byte-identical. Every
defect class stays at zero, with 107 backtracks, 20 long pairs and
15 separated units. The truth audit passes with 48,285 connected pins
and 89 unused leads on 71 sheets. All 239 schematic tests pass.
The one-layout checks on pc110, pc117 and pc118 took 2.48, 2.27 and
4.54 seconds respectively, including assertions.

### Other engines on our circuits (study of 2026-12-21, recorded 2026-12-28)

A study on branch `feat/schematic-baselines` (now the tag
`archive/feat/schematic-baselines`; never merged: its reports
name host paths; the raw tables and adapters stay there) drew our circuits
with other schematic engines and scored them with OUR scorer and O3. The
engines are yardsticks, never a dependency (the same rule as elkjs).

- Round 1 (structural defects, 2,547 sheets, projection of 12-21): ours
  459, schematizer 2,615 (328 errors), tscircuit 11,471. No engine beat
  ours by 3 or more defects on any sheet.
- Round 2, fair input (exact values, typed parts, a conversion guard that
  re-renders every converted drawing and checks its wires against the
  engine's own): on the 53 golden and machine sheets ours had 4.04 mean
  defects (60 % clean); schematizer 18.8, tscircuit 24 to 256 by mode,
  tscircuit's trace solver on our placement 13.8, NetlistDraw 207 / 565,
  netlistsvg huge (overlapping wires), circuitgen 0.4 but on 34 of 53
  sheets and 0 % power ports, wirewright 6 of 53, ASG none (does not run).
- But on O3, agreement with the hand-drawn goldens, three engines beat our
  12-21 projection (67 %): schematizer 72 % (orient 70 % vs our 46 %),
  NetlistDraw-elk 74 %, netlistsvg 73 % (75 % on the 31-sheet common
  panel). They draw nets as straight runs in reading order and stand
  parts the way people do; they lose on crossings and overlaps, which our
  scorer counts and O3 does not.

Since then ours reached O3 75 % (orient 70 %), so orientation caught up;
left-right and top-bottom order (h and v, both about 56 %) did not. That
is the open lever now that the defect count is near zero (see PLAN).

### Stage 12a/12b (2026-12-28): how people draw, past the defect count

With 13 defects left and another lane on them, the target is agreement with
the hand-drawn goldens (O3). Master: score 75.1 %, but pair-weighted h
50.8 %, v 54.8 %, orient 65.3 % (three-way signs: left / level / right).

Measured on the goldens first (conventions a rule can use):
- Flow: sources (inputs, batteries, probes) left of sinks (LEDs, meters,
  motors) in 34 of the 35 goldens that have both.
- Rail parts: of 240 two-lead parts with one lead on a supply net, 180
  stand upright with the supply end outward, none reversed, 60 flat.
- Depth: between neighbours at different signal distance from the sources,
  the farther part is right in 78 % (283 / 362). Ours already does this
  (232 vs the goldens' 246 on the same pairs): not where h is lost.

Where O3 is lost (858 pairs): h 243 reversed, 88 + 88 level mismatches;
v 182 reversed, 117 where we draw a row and people a column, 89 the other
way. Reversals are spread over every kind pair (resistor-LED, resistor-cap,
switch-gate): local, mostly between parts at the same depth.

- 12a `flowMirrored`: a drawing whose sinks stand left of its sources is
  reflected as a whole (`mirrorProjection`: every x, art mirrored, upright
  parts top to bottom in their own frame, pin sides and text anchors);
  kept unless the cost rises. Gate: 13 defects, worse 0, backtracks
  113 -> 110. O3 75.1 -> 75.7 (lab-meter-shunt 55 -> 67, pico03 67 -> 80,
  lab-touch-paper 48 -> 55, lab-counter-timer 59 -> 66; lab-noise-drum
  77 -> 68). The source list is right: the battery stands left of the
  outputs in all 17 goldens with one (signal inputs 27 left, 3 level,
  3 right). lab-noise-drum loses because its stages are out of order
  (golden npn_4 200, npn_6 480, npn_10 800; ours 182, 902, 506): mirroring
  a scrambled chain cannot fix it. That is sibling order, not flow.
- 12b `conventionOf`: candidates of equal cost ranked by rail parts upright
  (supply out) and flow. Changed nothing on the goldens tried (no
  candidate stood a rail chain) and changed 78-a2-calculator's drawing for
  the worse (display left of its MCU, long button wires, for two standing
  pull-ups: `sevenseg8` is no known sink). Dropped before landing; 12c
  judges its own candidate with `uprightOf`.

### Stage 11x-rail-chains: rail chains stand upright (stage 12c, 2026-12-28)

In the hand-drawn goldens a series chain of two-lead parts from a supply
port to a node (+9V -> r1 -> led1 -> q1's collector on
lab-touch-darlington) is a vertical column directly above (VCC) or below
(GND) the pin it feeds: 238 such chains on the 50 goldens, 167 in one
upright column, 180 with the rail end outward and none reversed. Stage 6b
stands a single part between a rail and a shared net, after placement;
it never covered a chain, and ours lay in rows.

Stage 12c (`railChains`, a candidate) finds the chains on the placed
symbols (each part a plain flat two-lead part, every inner net a two-pin
net, at most four parts, no source in it) and seats each as one column of
standing parts before stage 6b runs:

- into a pin facing the rail (or a sideways pin offset toward the rail, a
  collector): the column straight over (under) the pin or one to three
  pitches beside it, its node lead 30 to 66 px from the pin;
- into a sideways pin level with its part's centre (a base, a gate
  output): round a corner, the part at the node lying in line with the pin
  and the rest standing from its far lead (38-npn-switch's base resistor,
  pc90's LED); a single part there is left to stages 6a/6b;
- several chains into one shared node hang side by side off one pin, a
  column each (lab-led-threshold's four LED branches off the op-amp);
- a chip feeding three or more chains is a bank people draw in rows
  (pc105, lab-counter-timer): left as it is.

Only where every column, its names and its port glyph miss every other
part; nothing else moves. Without the option the pass is a dry run that
flags the sheets where a chain would seat (and which groups), so the
candidate costs a layout only there. In projectChosen it is drawn on the
chosen options, the plain upright base and the first runner-up, and where
all chains at once lose, each group alone (up to three). A drawing is kept
only if the cost does not rise, no watch count (backtracks + longPairs,
unitsApart) and no count of text-labelled nets rises, and on a tie it
stands more parts upright (`uprightOf`: stage 12b's convention without its
flow term, which misjudged drawings stage 12a mirrors afterwards; chain
parts standing in their rail part's column count too). `noRailChains`
turns the candidate off. mirrorProjection now pivots columns over the
columns in use (a sheet whose column 0 emptied mirrored onto other columns
and back off them).

O3 (golden-compare, 50 goldens; base = feat/schematic-flow-mirror):

| metric | before | after | pair-weighted before | after |
| --- | ---: | ---: | ---: | ---: |
| score | 76.2 % | 79.6 % | | |
| h | 60.9 % | 63.8 % | 51.6 % | 52.9 % |
| v | 57.4 % | 62.8 % | 55.2 % | 58.5 % |
| copper | 93.5 % | 94.2 % | 90.6 % | 91.3 % |
| ports | 98.0 % | 98.0 % | 96.9 % | 96.9 % |
| orient | 71.2 % | 79.2 % | 67.6 % | 74.9 % |

Sixteen goldens changed, fourteen better (lab-touch-darlington 60 -> 77,
lab-touch-paper 55 -> 74, lab-led-threshold 56 -> 77, lab-schmitt-clap
52 -> 75, 06-active-low-high 65 -> 100, pico03-two-tasks 80 -> 100),
two worse: lab-battery-threshold 85 -> 80 (its chain stands, but the
sheet then reads the other way: h 73 -> 33, stage 12a's choice) and
lab-amp-horn 76 -> 74 (SW1 -> R2 hangs as a column under C1's node; the
golden lays the switch flat). No golden gained a defect.

Quick checks against head-11xi rows (base and lane both run): the 139
sentinels up to 60 symbols worse 0, defects 4 -> 4, watch counts equal
on every sheet, layouts 3,018 -> 3,150; a sample of 200 of the 1,607
sheets with a chain (every 8th up to 40 symbols) worse 0, defects 0,
backtracks 13 -> 10 and longPairs 1 -> 1 (no sheet rises), layouts
2,238 -> 2,504. The candidate won on 22 sentinels and 49 sampled sheets.
The geometry audit on the 27 circuits of the changed goldens (flat twins
included) is identical before and after (one Q2 lead, no polar part
backwards).
The schematic-projection, -svg and -units tests pass with the corpus (86,
one new: the chain stands in one column over the collector, VCC on top,
art meeting pins). The baselines test reports three changed drawings
(pc110-the-machine, z80-pd-bench-flat, 78-a2-calculator); each renders
byte for byte the same on the base branch, so they come from stages
12a/12b, not from 12c. Reviewed by the coordinator: z80-pd-bench-flat
is mirrored whole (every part and wire kept, sources left); pc110 was
too until master's machine grid, whose drawings 12a never mirrors;
78-a2-calculator came from 12b and returned to its baseline when 12b was
dropped.

### Stage 11x-pipeline-columns: stages drawn as columns (stage 12d, 2026-12-28)

Left-right order (O3 h) was the weakest metric: 52.7 % pair-weighted on
the goldens, 28.7 % on the 58-sheet KiCad panel. One golden held most of
the loss: pc114-alu-flags (120 of the h pairs, 33 %) is a pipeline people
draw in columns (DIP switches with their pull-downs | XOR units | adders |
zero compare | LEDs). Ours drew it hub and spokes round the 74hc688, the
switches on both sides. Forcing stage 7b's flow (`noFlow: false`) only
changed which side the hub's pins lean to, not the hub drawing: +5
defects. Why a flow drawing failed there:

- no layering: every placement is hub and spokes (BFS depth from the
  biggest chip); the rank grid (depth from VCC) never survives it;
- breadth-first depth puts the XOR units and the adders at one depth (both
  touch the switches), so even a layered drawing had no XOR column;
- a dense sheet without a hub labels every net up front
  (`labelledRouting`), so any non-hub drawing of pc114 was all labels;
- the pull-downs (shunts) stood in the column packing, 85 px a row against
  a bank's 36 px pin pitch, and blocked each other's pendant spot.

Stage 12d (`pipeline`, a candidate on flagged sheets):

- `pipelineLayers`: distance d from the flow sources (inputs, sources) and
  b back from the sinks (LEDs, displays) over signal nets; a net's members
  with the least d - b drive it, the others follow it; a part's column is
  the longest such path. A shunt (two leads, one on a supply) takes a half
  column right of the part that drives its net; a split chip's supply box
  stands under its units. Flagged (`_flags.pipeline`, a dry run in every
  layout) where parts of 3+ wired pins stand in 3+ columns and chips of 4+
  pins (or units) in 2+: a transistor ladder is no pipeline (the panel's
  VCF feedback VCA lost h 53 -> 31 % before that rule).
- With the option: the columns replace hub and spokes; each column starts
  in its partners' order and stage 9's row sweep (without its column
  balance) lines the pins up; shunts are no column members and stand level
  with their driver's pin (a bank's pins at two pitches), and the pendant
  pass does not treat a pipeline shunt not yet seated as an obstacle. A
  two-lead part turns its lead toward the earlier stage left (led_zero's
  cathode toward the compare chip). Copper where clean (`strictTrunks`) as
  on a hub sheet; a sink pulls no box pin (the compare chip's inputs face
  the adders, not the LEDs on the same sums).
- In projectChosen, after stage 12c, on flagged sheets only: two or three
  layouts (pendants on, bank where flagged, with `above`, `stagger` where a
  pendant found its spot taken), each finished with the final tries and
  judged against the finished winner (stage 12c's finished drawing where it
  won). Kept where the cost falls, or ties with no watch count, unitsApart
  or count of text-labelled nets rising and fewer pairs drawn against the
  flow (`flowReversals`: the farther of two parts on one net left of the
  nearer, by distance from the sources on the drawing). A mid sheet's
  units are drawn from the boxes' options: the options before the pipeline
  won stay a base for them (pc99 gained a broken pair without it).
  `noPipeline` turns the candidate off.

Wins: pc114-alu-flags (golden copy 1 -> 0 defects; corpus copy ties and
keeps its drawing) and lab-counter-timer (0 -> 0, backtracks 1 -> 0). The
SVG readback of both (scripts/schematic-audit.mjs `analyse`) has no
svgErrors; pipeline coordinates are on the half-pitch grid of the sweep.

O3 (golden-compare; base = feat/schematic-12 at 80193e53):

| | score | h | v | copper | ports | orient |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| goldens, base | 79.2 % | 63.5 % | 62.4 % | 94.2 % | 98.0 % | 77.9 % |
| goldens, 12d | 79.6 % | 64.9 % | 62.5 % | 94.4 % | 98.0 % | 78.0 % |
| pair-weighted, base | | 52.7 % | 58.2 % | 91.3 % | 96.9 % | 72.8 % |
| pair-weighted, 12d | | 60.6 % | 57.1 % | 91.9 % | 96.9 % | 73.1 % |
| panel (58), base | 64.0 % | 38.2 % | 40.4 % | 79.9 % | 96.7 % | 55.6 % |
| panel (58), 12d | 64.0 % | 38.2 % | 40.4 % | 79.9 % | 96.7 % | 55.6 % |

Two goldens changed, both better: pc114-alu-flags 64 -> 73 (h 33 -> 87,
v 57 -> 46: the LEDs stand in the compare chip's column, the golden lays
them in a row under it), lab-counter-timer 66 -> 75 (h 58 -> 75, v 29 ->
46). The panel is unchanged: none of its sheets is flagged now.

Quick checks against head-11xi rows, base and lane both run: the 139
sentinels up to 60 symbols worse 0, defects 4 -> 4, watch counts equal on
every sheet, layouts 3,164 -> 3,170; the 40 flagged sheets of the 952 up
to 60 symbols (every pipeline the dry run finds, 38 after the chip rule)
worse 0, defects 0 -> 0, backtracks 15 -> 14 (lab-counter-timer), no watch
count rises, layouts 3,217 -> 3,334 (pc99 72 -> 97: its units retried on
the old options).

Not done / tried and dropped: shunts parked in a column of their own past
the last stage (the sweep then pulled every switch toward them, 19
defects); breadth-first edges between parts at one depth (no XOR column).
lab-motor-speed and lab-nand-code-lock are flagged but are feedback
loops: the columns cost 2 crossings there and lose. eater6502-blink,
lab-motorboat, lab-schmitt-clap and z80-bench are no pipelines by the
flag (one chip column or none); their h reversals are sibling order at
one depth, still open.

### Stage 11x-stage-chains: transistor stages in chain order (stage 12e, 2026-12-28)

Discrete amplifier chains were drawn out of order: lab-motorboat's golden
reads V1 / SW1 / R1 | R2 / C1 / SW2 | Q1 -C2- Q2 -C3- Q3 - LS1, ours stood
Q2, Q3, Q1 with the supply section on the right; lab-noise-drum's golden
has npn_4 / npn_6 / npn_10 at x 200 / 480 / 800, ours 182 / 902 / 506.

Stage 12e (`stageChain`, a candidate on flagged sheets):

- `stageColumns`: a stage is a transistor (npn, pnp, nmos, pmos, tip120);
  stage A feeds stage B where A's collector / emitter / drain / source net
  reaches B's base / gate directly or through at most two two-lead parts
  in series (not an emitter straight into a base: a Darlington pair is one
  compound stage, lab-touch-darlington). The chain is the longest path; of
  equally long ones the one ending nearer a sink (speaker, earphone, LED)
  runs forward (a feedback path closes the chain into a ring:
  lab-noise-drum read Q3 Q1 Q2). Columns: the supply section (sources,
  switches and what only they reach) first, each stage with the parts that
  touch only it, the coupling parts touching two stages between them, the
  rest by signal nets from there. Flag `stageChain` (and the chain's ids)
  where a chain has two stages or more.
- The columns are placed by stage 12d's machinery (partner order, stage
  9's row sweep without its column balance, copper where clean). A part
  across one stage (a collector-base bias resistor) has its base lead left.
- In projectChosen, after stage 12d, only where the finished winner draws
  two consecutive stages of the chain right to left (`stageReversals`):
  three layouts (pendants on; upright with rail chains; plain), each
  finished with the final tries and kept where the cost falls, or ties
  with no watch count, unitsApart or text-labelled count rising, fewer
  stage reversals and no fewer rail parts upright (`uprightOf`; without it
  lab-touch-darlington lost its LED columns, 77 -> 69 %). `noStageChains`
  turns the candidate off.

O3 (golden-compare; base = lane/pipeline-columns at 8cfdac6c):

| | score | h | v | copper | ports | orient |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| goldens, base | 79.6 % | 64.9 % | 62.5 % | 94.4 % | 98.0 % | 78.0 % |
| goldens, 12e | 80.6 % | 67.3 % | 63.7 % | 95.2 % | 98.0 % | 78.8 % |
| pair-weighted, base | | 60.6 % | 57.1 % | 91.9 % | 96.9 % | 73.1 % |
| pair-weighted, 12e | | 63.4 % | 58.6 % | 92.5 % | 96.9 % | 73.7 % |
| panel (58), base and 12e | 64.0 % | 38.2 % | 40.4 % | 79.9 % | 96.7 % | 55.6 % |

Four goldens changed, all better: lab-noise-drum 71 -> 84 (h 24 -> 76),
lab-motorboat 64 -> 74 (h 36 -> 64, orient 77 -> 62: its bias resistors
lie flat beside the stages, the golden's under them), lab-touch-paper
74 -> 84 (h 50 -> 88), lab-ce-vs-follower 59 -> 77 (orient 13 -> 63). The
panel's VCF feedback VCA (the sheet stage 12d had to exclude) is 68 % on
both sides. lab-schmitt-clap, lab-astable-blinker and lab-toggle-flip-flop
have their chain (two stages) already in order: no try.

Quick checks against head-11xi rows, base and lane both run: the 139
sentinels up to 60 symbols worse 0, defects 4 -> 3 (lab-astable-tone 1 ->
0, one of the last defects), backtracks 12 -> 8, no watch count rises,
layouts 3,170 -> 3,194; the 35 flagged sheets of the 952 up to 60 symbols
worse 0, defects 1 -> 0, backtracks 13 -> 8, longPairs 0 -> 0, no watch
count rises, layouts 2,397 -> 2,523. The candidate wins on 8 of them
(lab-motorboat, lab-astable-tone, lab-noise-drum, lab-noise-hiss,
lab-ce-vs-follower, lab-diff-pair, lab-transistor-flip-flop,
lab-touch-paper; lab-astable-tone and lab-diff-pair are also
sentinels); the SVG readback
(`analyse`) of every winner has no svgErrors and every coordinate is a
whole number.

## 2026-12-29 · Switched supplies

The previous layout treated both sides of a supply switch as ports.
Every pin could pass electrical readback while the switch appeared
detached. The final candidate tries a wire from the switched side to
its load or from the positive source to the switch and common contact.
The incoming and switched supplies remain distinct. The option
`noSupplyFeed` provides a control. The change leaves large sheets alone.

The private CPU gate compared 80183dc4 with the 6f5b93da reference rows.
All 2,547 circuits loaded, the truth audit passed and Q2 was unchanged.
Defects remained at zero. Backtracks, long pairs and separate unit boxes
held at 86, 15 and 11. The search tried 28,987 layouts, up from 28,973.
Twelve sheets used fewer labels. Alarm Sounder fell from nine to five
and each calculator variant from 26 to 25. Fourteen rows changed overall.
All 50 goldens remained electrically equivalent. Mean agreement was 81%.
The baseline files and ratchet were unchanged. The suite passed 245
tests with zero failures. The copy lacked a Git revision, so the duplicate
revision-dependent ratchet test skipped. The standalone comparison ran.

Independent exported SVG checks covered 322 connected pins across six app
inputs, including both calculator layouts. Cutting the supply wire in
the saved Alarm Sounder drawing produced an open circuit. The two-bit
DAC uses both switch throws and its SVG was byte-identical to the control.

One uncached run on a loaded Mac at low priority took 28.28 s for pc118,
8.13 s for pc117 and 21.09 s for pc110. Process CPU times were 4.13,
1.96 and 1.68 s respectively. The three reference rows did not change.

## 2026-12-29 · Supply leads, bank spacing and translated SVG leads

### Switch clearance and indicator placement

The board-free Z80 bench has 36 px between rows and 44 px resistor
bodies. The old bank placement reserved room only for the short labels.
Trying the adjacent column on the same net removed three body overlaps.
All 246 connected pins passed independent SVG readback. The trial at
d59b4914 used the alternate layout on five sheets. PC106 lost three
labels and gained four bends. PC99 gained thirteen bends. Total layouts
rose from 28,973 to 28,981.

The pin balancer moved one LED across the controller to even out the
sides. Trial 061c82d4 keeps independent resistor and LED branches
together. The search tried 29,124 layouts and selected the bank on
150 sheets. Labels held at 20,203. Bends rose from 17,731 to 17,836
with 103 sheets gaining bends and 25 losing them. The 14 changed
reference drawings put the outlying LED back with its neighbours.
All 474 connected pins passed SVG readback. The same 14 files rendered
identically at f5f46ca4. No source connections were reordered.

Each trial used the 2,547 reference sheets from the 6f5b93da comparison.
Both kept structural and fixable defects at zero on every sheet.
Backtracks, long pairs and distant units held at 86, 15 and 11. The
truth audit passed and Q2 was unchanged. All 50 goldens remained
electrically equivalent with 81% mean agreement. Each suite passed
243 tests with one skip because the copied corpus lacked a Git revision.
The standalone comparison against the committed thresholds passed.

Two shunts at a single pipeline output shared a fallback position on
the VHF receiver. Giving each its own packed row separated R6 and C6.
All 73 connected pins passed SVG readback. For residual crowding we
tried opening a strip before routing. This lost direct wires on the
two-bit DAC. Retrying just one row retained the wires. On 20 affected
app drawings the retry removed 27 overlaps with all 986 connected pins
verified. In a separate check all six switched supply and DAC inputs
passed readback on 322 connected pins. Both DAC throws remained wired.

One uncached low-priority run of f5f46ca4 on the Mac took 3.57 s on
pc118, 1.97 s on pc117 and 2.18 s on pc110. Process CPU times were
2.88, 1.41 and 1.17 s.

The combined trial at 6d1564b1 scored all 2,547 sheets. No defects
appeared. The three watch counts stayed at 86, 15 and 11. The search
tried 29,148 layouts. Labels fell by 32 on 13 sheets, with no increases.
Bends rose by 145 overall. All 34 SVGs matched the previously reviewed
switch and LED trials. All 50 goldens remained electrically equivalent
with 81% agreement. The suite passed 248 tests with one skip because
the copied corpus lacked a Git revision. The standalone comparison
against the committed thresholds passed.

### Split supply placement

In the nine flagged layouts, the 11 distant sections held supply pins
or spare gate inputs tied to the supply rails. They had power ports on
every pin and no routed wires on those nets. The trial at 5f5b7a8d
checked the space around each logic section after routing. It moved
each eligible supply box and its ports as one object. No wire or
junction moved, the number of labels stayed fixed and all 1,457
connected pins passed independent SVG readback. The distance to the
nearest section fell from 408–1,362 px to 72–150 px. This trial used
the saved layout choices from the switch bank audit.

### Registered gallery and source paths

A rail symbol alone gave correct connectivity but left V1 detached on
IR Beam Alarm. Try the whole positive rail, then a short feed to a load.
For a crowded loop, try the return or extend an exposed load pin into
free space after routing. Preserve the rail label on the battery.
Moving a source already wired at a labelled junction opened the return
on Leaky Integrator. The final pass excludes wired terminals. A tap to
another battery left two split supplies visually isolated in the DAC
and op-amp sheets. Partial taps now target non-source pins. Disabling
the pass failed both the IR and split-supply tests.

The full app gallery at 56a612c38d covers 3,023 inputs with registered
devices. The first run exposed rounding at two translated symbol leads
and a crowded resistor bank. At 08095980 all 68,710 connected pins
passed saved SVG readback with no body overlaps or wire/body hits.
Tracing actual wire segments in 528 drawings found paths from all 565
sources to component pins, including the AM detector series chain.
Separately, 20 generated calculator variants put both switch contacts
on one net. The renderer preserves that input for the generator to fix.

### Reference gate

Compared with 6f5b93da, all 2,547 sheets stayed at zero defects in
every scored class. No sheet worsened. Backtracks stayed at 86 and
long pairs at 15. Distant units fell from 11 to zero on nine sheets.
Labels fell from 20,203 to 19,987 on 113 sheets with no increases.
The extra wires cost bends (17,731 to 18,244, 27 sheets lower and
210 higher) and layouts (28,973 to 29,410). The 50 goldens retained
electrical equivalence and O3 averaged 81%. The truth audit passed
with unchanged Q2 and 48,285 pins checked. All 34 baseline images
matched the e888684c run. The suite passed 256 tests and skipped the
Git revision check on the unpacked corpus. A separate comparison of
all 2,547 rows passed the committed limits.

One cold local projection with the cache disabled took 6,648 ms on
pc118, 2,639 ms on pc117 and 3,088 ms on pc110. Process CPU times
were 3,626, 1,768 and 1,470 ms respectively.

## 2026-12-30 · Switch leads on crowded keypad supplies

Retargeting a Pico had joined both contacts of the calculator switch.
The gallery generator separates them in sb3-creator #337. That exposed
a second problem. With 17 extra pull-downs, the normal supply router
could leave both contacts attached only to rail glyphs. Extend a free
load pin to such a switch after routing. A shorted switch is ineligible.
The synthetic keypad test failed on 5d739ef0 and passed on 2a194299.

The registered gallery at 32edfa73 passed all 3,023 default layouts
and 68,714 connected pins, with no wire/body hits or overlapping symbols.
All 565 supply paths reached loads and the port-only switch count fell
from 20 to zero. Against 08095980 all 2,547 reference sheets stayed at
zero defects in every class. No sheet worsened. Watch counts stayed
at 86 backtracks, 15 long pairs and zero separated units. All 34 SVGs
and the ratchet were unchanged. The truth audit passed with unchanged
Q2 and all 50 goldens retained electrical equivalence. O3 averaged 81%.
The suite passed 257 tests. The unpacked corpus skipped the Git revision
check and the independent per-sheet ratchet passed. Cold local projection
times for pc118, pc117 and pc110 were 2,003, 841 and 874 ms respectively.
