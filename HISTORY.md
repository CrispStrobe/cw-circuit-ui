# cw-circuit-ui — history

Finished work moved out of `PLAN.md` (newest first within each section).
`PLAN.md` holds only what is open; `docs/SCHEMATIC-READABILITY-PLAN.md`
keeps the full per-stage schematic ledger.

## Wired 386DX CGA boot (2026-12-29)

The scheduled CGA PC boots an interactive color diskette when both
drives are empty. It leaves the diskette box untouched. An NE2000
still starts its network demo when there is no user media. Both PCs
offer their own color diskette in the drive controls, independently of
the Ethernet panel. The low-level CGA board builder still needs media.

The wired PC checks the boot diskette format before reading a replacement
file. A late file read cannot replace a newer drive selection or follow a
restart. Fifteen focused boot and media tests passed on the pinned engine.

Both PC displays now offer 30 guest keys and shortcuts beside the drives.
The queue reserves space for the entire press and release. Tests on the
pinned engine exercised Enter on VGA and Esc on both color demos. The
34 input tests passed, including a stalled controller and a full queue.

All 22 selected drive and boot tests passed on the pinned engine.
Three new checks reproduced the empty-drive failure or missing controls
on the parent. Eight server-rendered English and German combinations
checked the buttons and disk labels for CGA and VGA with and without
Ethernet. See the [wired PC guide](docs/I80386DX-WIRED-LESSON.md).

## Wired 386DX Controller input (2026-12-29)

The screen carries fractional movement between events, uses client positions
when relative movement reads zero, and follows a drag outside the canvas
when capture fails. Returning after hover, blur or a pointer change starts
with fresh coordinates. A stopped guest leaves Tab and shortcuts to the host.
A running guest still owns repeats of a held key while its queue is busy.

All 32 pc-input tests passed with cw-board 3f884c85. The port check reads
the combined drag and release as separate PS/2 packets through port 60h.

## Wired 386DX Controller subscriptions (2026-12-29)

The PC and CGA runners defer screen reads while their Controller has no
subscribers. The first viewer refreshes the latest frame before replay,
including on pause and halt. Removing a drive preserves a stopped board's
last display without retaining the board. A display that loses its picture
clears the old image, and a failed deferred read reports a machine fault.
Direct consumers without a visibility callback still receive each change.

The Controller detaches on document hide, page cache entry and canvas
context loss. It resubscribes when the page and surface are both ready.
The canvas wraps the original RGBA byte range for synchronous painting.
For a 720 × 400 frame this avoids a 1,152,000-byte JavaScript copy.
Canvas transfer and browser compositing still have their own costs.

In deterministic tests each of the three display profiles advanced ten
slices with zero hidden reads. The first viewer caused one read. A second
viewer received the cached frame. These counts measure work avoided in
the runner and do not measure browser or guest throughput.

## Wired 386DX serial and frame pacing (2026-12-29)

The compiled COM1 lesson samples every 16 phases in the Board and hands
control back after up to 16 replies or 6 ms between replies. A fixed-clock
18-byte UTF-8 echo took two scheduled callbacks, down from 91, ending at
phase 1,457 in both cases. Run now accounts for guest work in each PC
frame timer. The display reuses unchanged CGA pictures and the network
panel consumes the frame's device state. CPU shutdown ends the run.

## Wired 386DX frame scheduling (2026-12-28)

When the Board provides a phase count, a scheduled frame takes one snapshot
at yield. Manual phase and event paths still publish the same detailed state.
The older Board API remains supported. Six focused tests passed on the pinned
Board. The new Board ran three batches with one snapshot and produced the
same state and COM1 echo as the existing batch API.

## Wired 386DX hard disks (2026-12-28)

The Controller can eject, restore, swap and download a previous drive across
wiring edits. One detached image stays in memory until explicitly discarded.
If saving either drive fails, the editor keeps the stopped PC for retry.
Run and Step wait for recovery, including after a wiring edit.

## Circuit Designer packaging (2026-12-28)

[Host #3068](https://github.com/CrispStrobe/crispwright/pull/3068)
adopted `1779a6a5`, including the dense import changes in #326.
The package reproduced all eight reviewed SVGs. Independent readback
on the five changed drawings checked 326 connected pins across the
Z80 bench, two optical circuits and two relay circuits. The assembled
app kept all seven Alarm Sounder nets through a round trip between
schematic and breadboard views. The open latency work stays in
`PLAN.md`.

## Schematic gallery and app reference drawings (2026-12-28)

- #331 routes eleven broken pairs and two crossings across seven sheets.
  The gallery ratchet holds every defect class at zero. The false-contact
  tests use the astable's pre-rescue layout to keep a real crossing.
- #333 connects the carry on the app's second seating of pc114-alu-flags.
  The generated drawings in the reference comparison now score zero too.
  All 239 schematic tests passed. The [ledger](docs/SCHEMATIC-READABILITY-PLAN.md)
  records the checks, label changes and remaining latency.

## Wired 386DX screen input, 28 December 2026

The Controller accepts Print Screen and Pause. It releases held keys
and mouse buttons on focus loss, tab hiding and screen replacement.
If pointer capture fails, the owning window can still end the click.
The PC queues complete scan sequences, reserves room for releases and
retries refused input on later slices.

Five keyboard controls reproduced failures on the previous code.
The focused checks read the emulated AT data port, exercise keyboard
and mouse backpressure, and step the drawn PC twice while paused.
The browser and a full DOS boot were outside this check.

## Wired 386DX disk retention (2026-12-28)

Controller keeps one copy per committed ATA revision and PC run. Read-only
guests can reuse the original disk without a full image export. Older boards
continue exporting on each save. The same BIOS write guest passed with both
the previous board and the revision-aware engine.

## Wired 386DX boot media (2026-12-28)

Run starts the offline network demo on a drawn CGA or VGA PC with a
wired NE2000 and empty drives in the editor. User media keep their boot
priority. The Controller offers the VGA color disk on the network PC.
The automatic demo stays out of the drive box across drawing changes.

## Wired 386DX cable timing (2026-12-28)

The wired CLI can replay cable changes at fixed guest phases and reports
the frame counters for each change. A late disconnect leaves an accepted
reply intact. A failed run also detaches the simulated card.

## Wired 386DX Ethernet cable (2026-12-28)

The offline peer now answers even without a packet viewer. Controller
keeps the cable setting across runs and can disconnect or reconnect a
paused or running PC. The CLI uses the actual card on saved drawings,
including with user media. See the [wired lesson](docs/I80386DX-WIRED-LESSON.md)
for creating a PC with `--ne2000` and testing with `--unplugged`.

## Wired 386DX printer interrupts (2026-12-27)

- **UI-20** added [IRQ7 printing](docs/I80386DX-WIRED-LESSON.md#print-by-interrupt)
  to both PC displays and `bwc wired386`. The guest distinguishes a missing
  interrupt, a missing acknowledgement and an unavailable printer. Rewiring
  keeps both demo disks and any user images in the drive box.
- The CLI assembles an editable boot sector with `--boot-asm`. The printer
  demo test compares the Controller disk with the assembled lesson. The
  wiring probe checks the accepted bytes and POST on edited drawings.
- Board #991 fixes delivery of a pending LPT1 edge with a 387 present.

## Wired 386DX bus and Ethernet (2026-12-28)

- **UI-20** adopted Board #991, preserving the 387 and printer changes.
  The editor and CLI offer accelerated and clock-stepped runs. The
  [bus experiments](docs/lessons/bus.md) verify electrical faults with
  both net solvers. The optional NE2000 exchanges frames with a local peer.
- The [execution comparison](docs/I80386DX-WIRED-LESSON.md#choose-how-the-bus-runs)
  checks the same loop in a functional CPU and both wired modes.
  A candidate cache for declined real-mode instructions reduced repeated
  code reads but cost more CPU time in seven of nine local pairs. It was
  discarded. Repeat profiling on a quiet machine before changing dispatch.

## Wired 386DX from the terminal (2026-12-27)

- **UI-20** added [bwc wired386](docs/I80386DX-WIRED-LESSON.md#run-a-drawing-from-the-terminal)
  for all six lessons and saved breadboard wiring. Run a guest with a phase
  budget, trace the first transfers, send COM1 bytes or keyboard taps, test
  POST and LPT1, and capture the screen. Swapping POST lines changes the
  observed byte. Disconnecting ROM D0 on a seated chip stops the boot.
- Controller shows hard disk controls only for drawings with IDE. Detaching
  the adapter keeps the image available for undo. File size checks now run
  before reading media into memory.

## Wired 386DX parallel printer (2026-12-27)

- **UI-20** added the Board #989 LPT1 adapter and printer to both new
  PC drawings. Controller exposes paper, online, raw export and a boot
  disk that prints keyboard input. Saved PCs without LPT1 still run.
- The guest sent nine bytes. Cutting STROBE# produced none. Exchanging
  PD0 and PD1 changed the header and control bytes on the printer.
  The editor now bounds work between yields when wiring changes take the
  PC off its optimized bus path. See the [lesson and CLI check](docs/I80386DX-WIRED-LESSON.md#print-from-the-cga-or-vga-pc).

## Wired 386DX phase controls (2026-12-27)

- **UI-20** added Pause, Resume, single-phase stepping and Next event
  across the six editor lessons. The first step resets the actual drawn
  board. A paused run retains its disks and queues input. Stop cancels it,
  and rewiring or changing the supply invalidates it. A drawing move alone
  preserves the run. The PC discards elapsed host time on resume.
- The memory, IRQ0 and COM1 lessons offer the compiled and reference net
  solvers. Display lessons use the compiled solver. The memory program
  completed seven instructions in 135 phases with POST 5A on each solver.
  Both timer runs reached vector 08 and POST 86 in 433 phases.

## Visible schematic connections (2026-12-27)

- **SCHEM-LEADS** (#327) connects the winding and switch contacts by
  name on relays with one open throw. The existing five-terminal layout
  is preserved. The full gallery gate now checks the
  [serialized SVG](docs/SCHEMATIC-AUDIT.md#saved-svg-readback) independently.
- **SCHEM-DENSITY** (#326) shows a worker preview during slow layouts
  and reserves downloads and reports for the final drawing. It reuses
  identical routing work, separates the two light paths on
  lab-led-heat-light and restores two machine pairs. Thirteen gallery
  defects remain. See [measurements](docs/SCHEMATIC-READABILITY-PLAN.md#dense-imports-machine-rows-and-optical-leads-2026-12-27).
- **SCHEM-VISIBLE** restored one wired pair each on pc110, pc117 and
  pc118. The panel and SVG now route obstructed optical links around
  symbols. Generic meters retain their reflection, and the reference
  reader handles rotated and mirrored pins. The full gallery check
  found 15 remaining defects. See [the ledger](docs/SCHEMATIC-READABILITY-PLAN.md#machine-pins-and-optical-paths-2026-12-27).

## Computer ladder C18 (2026-12-27)

- The nested-return bench runs three calls from a program ROM. Each
  return reads an incremented PC from a wired 74LS189. The gallery and
  seated pc119 tests read the PC and stack-pointer LEDs. Changing the
  program, grounding D0 and removing the RET increment bit distinguish
  the instruction, data and control paths. See [Ladders](docs/LADDERS.md).

## KiCad placement and saved connectivity (2026-12-27)

- **SCHEM-IMPORT** separates repeated placements while retaining distinct
  units of an annotated package. Incompatible pin mappings use a
  schematic-only part. See the [SVG readback](docs/SCHEMATIC-AUDIT.md#saved-svg-readback)
  for what was measured and how to repeat it.

## Wired VGA PC (2026-12-27)

- Adopted cw-board #986 for the editable VGA PC alongside the existing
  CGA PC. A guest boot sector draws eight bands and reads the keyboard.
  A saved circuit boots again and cutting W/R# faults the guest.
- Hosts can put the display in Controller. The screen restores its last
  frame on remount and releases keys and mouse buttons when detached.
  Diskette eject preserves edits. Restarting keeps user media and skips
  the untouched placeholder hard drive on the VGA PC.

## Schematic connections and validation (2026-12-26)

- **SCHEM-PARITY** uses the full circuit connections in the panel, image
  saves and design report. Browser tests cover a wire whose two terminals
  are both absent from the simulation, and a late drawing after an edit.
- **SCHEM-GATE** rejects incomplete scores, failed subprocesses and
  regressions before installing a new readability ratchet. The ledger
  includes the controls and distinguishes surveys from qualifying runs.

## Schematic readability and interop lanes (2026-12-19 .. 2026-12-22)

- **Schematics 11j–11z** *(DONE 2026-12-24 .. 12-26, #305 #306 #307 #311
  #314, 11z pending)* — 257 -> 42 readability defects on master (about 18
  with 11z): multi-unit chips per unit as a candidate (11t), op-amp idiom
  templates, earth glyph, optical links, divider beside its pin, parallel
  parts aligned, candidate budgets and a projection cache that keep CI
  under an hour (11u), pairFirst on small sheets (11v), two-lead parts
  facing their partners (11w), then two subagent lanes per round, gated
  together (11x, 11y, 11z): lane orders and crossing repair, glue parts
  moved beside the pin they serve, crossed bus nets as labels, boxes
  trading places, weighted machine searches. Oracles held: 50 / 50
  goldens, O3 73 -> 75 %, golden-circuit defects 16 -> 6 (hand 38),
  op-amp idiom shape 76.5 %. Ledger: docs/SCHEMATIC-READABILITY-PLAN.md.
- **Faster detour router** *(DONE 2026-12-26)* — `obstacleRoute` and its
  maze collect what a segment may meet once per row or column (`lineRules`)
  instead of asking every box, label and conductor for each candidate, and
  rule a candidate out before making its points. Same drawings, byte for
  byte; the machine sheets take a fraction of the time (pc114, pc109: over
  230 s -> about 30 and 40 s on a loaded 4-core host).
- **SCHEM-MACHINE-PAIRS (stage 11i) + SCHEM-STRUCTURAL** *(DONE 2026-12-22,
  #298, one PR)* — on an overflowing box, pins of two-pin nets keep the side
  facing their partner; machine rows on the half-pitch grid; the scorer
  reports structural defects (pull-down bank crossings, bus label pairs)
  apart from fixable ones (owner ruling): 293 -> 257 = 241 fixable + 16
  structural, 4 machine sheets better, none worse (islands +1: a trade
  on pc109 against 8 crossings).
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
- **386DX-PC** *(DONE 2026-12-26, with cw-board #976)* — lessons
  `?lesson=386dx-cga` and `?lesson=386dx-pc`: the wired 386DX draws on a color
  graphics adapter and boots a diskette or hard-disk image in real time,
  with keyboard, mouse and speaker. The follow-up (cw-board #977) adds 2 MB of
  extended memory and an 80387DX, and keeps written diskettes when they are
  changed. See `docs/I80386DX-WIRED-LESSON.md`.
- **LAND-386-IRQ** *(DONE 2026-12-19, #263 + cw-board #919)* —
  `integrate/wired-386dx-irq-pico2` landed in both repos; `bw-board` pinned to
  cw-board `78719c94` (package now named `cw-board`, key kept). ENG-22 itself
  stays unclaimed.

## Moved from PLAN.md on 2026-12-22 (record; open items are in PLAN.md)

PLAN.md was cut to scoped tasks. The longer write-ups it held are kept here
verbatim so their numbers and reasoning are not lost; anything still open
from them is a one-line task under "Blocked" or "Other lanes" in PLAN.md.

### Real-parts and instrument campaign notes (to 2026-12)

**Current campaign: [five ordered circuit/instrument tasks](docs/CIRCUIT-INSTRUMENT-NEXT.md).**
The LM741 precision CLI audit and landing are complete. Next: coordinated Lite
adoption, current-pinned stratified regressions, cause-level repairs, and a bounded
instrument-realism closure, then a user review. `ROADMAP.md` retains the detailed
engineering backlog; its older scopes are not a fresh list of unimplemented work.

The current real-parts campaign is `ROADMAP.md` X1.7. It ranks candidates from
all 8,280 fixed LTspice rows and requires each promoted name to arrive as one
engine + physical face + exact importer + package-honest UI slice. OP07, OP27,
ADP151, LT1006, LT1014, ADTL082, OP747, LT1007, AD711, LT1678, AD8541,
AD8602 and ADA4522-1 are complete. LT1014 is a genuine shared-rail
four-channel package rather than four aliased single amplifiers; its official
five-terminal source symbols remain package-neutral LT1013 macro-model
substitutions. ADTL082 similarly separates the real shared-rail dual SOIC-8
from the official package-neutral five-terminal channel and retains its
`ADI.lib` substitution blocker. OP747 adds the same honest separation for an
unusually pinned shared-rail quad SOIC-14; its nine-row fixed-corpus replay is
structural reach only because the official channel still delegates to `ADI.lib`.
LT1007 adds a truthful N8 PDIP face and a bounded precision-amplifier card, while
the official five-terminal LTspice symbols remain package-neutral channels and
retain their `LTC.lib` / `LT1007` substitution blocker. AD711 adds a truthful
J-grade N-8 PDIP face and a bounded asymmetric JFET-input amplifier card. Its
official five-terminal LTspice symbol is package-neutral and actually delegates
to AD712 in `ADI1.lib`, so that substitution remains an explicit blocker. LT1678 adds a truthful
production SOIC-8 dual and a separate five-terminal logical channel; the latter retains the official
`LTC2.lib` / `LT1678` substitution blocker. AD8541 adds the production R-8
SOIC face and bounded rail-to-rail single-amplifier card while keeping its
five-terminal source identity package-neutral and blocked on `AD8541.lib`.
AD8602 adds a truthful production R-8 dual SOIC and bounded shared-rail engine
card. Its official five-terminal symbol identifies neither channel nor package,
so it remains a separate logical channel blocked on `AD8602.lib` and cannot be
bound to the whole dual. ADA4522-1 adds a production R-8 SOIC face and a
bounded high-voltage zero-drift amplifier card. Its official five-pin source
symbol remains package-neutral, blocked on `ADA4522-1.sub`, and can acquire the
R-8 face only through an explicit `ADA4522-1ARZ` selection; RM-8 stays distinct.
Every later choice is re-ranked after the preceding exact
fixed-corpus replay. Generic op-amp/switch/behavioral-source
symbols stay a separate abstraction lane and never receive fake purchasable faces.
The first such abstraction is now bounded: official LTspice UniversalOpamp2 Level 2
maps its deterministic parameters to a package-neutral native model, while nonzero
noise and unresolved/unknown attributes refuse by name. The first ROADMAP X2.7
instrument slice now gives the scope an explicit shared reference plus ideal/debug,
10x and 1x electrical probes; finite presets load the simulated circuit rather than
decorating the trace. Precision batch/finite CLI capture has separate bounded
passive, ADP7118 startup and explicit LM741 linear-pole domains. Current task 5
audits the actual instrument surface before selecting a bounded realism repair;
the remaining front-end, ADC and triggered-burst backlog is detailed in X2.7.
The official OP07 symbol actually netlists LT1001, the official OP27 symbol
delegates to `OP27` in `ADI.lib`, every accepted ADP151 fixed-output symbol
delegates to the proprietary `ADP151-x.x.sub`, and LT1006 delegates to
`LT1006` in `LTC.lib`; all retain named
source-model-substitution blockers instead of becoming false numerical passes.

### Schematic audit — open items (2026-08-23)

*Re-verified at bw-circuit-ui `0a3ec00e…`, bw-board `a7338cdcdd5d54122bdc5be44c02908bdb6a4fd6`,
sb3-creator `3c4973b08034a25f1e1e7edda64e600282459804` (2,098 circuit files).
All eleven classes still measure as `docs/SCHEMATIC-AUDIT.md` records; the
corpus lost nine files upstream, none of them among the ten worst.*

The end-to-end audit is in `docs/SCHEMATIC-AUDIT.md`. Class I (a conductor
drawn through a pin on another net, 799 of 2,107 circuits) is FIXED here. Three
things it turned up are NOT fixed here, each with what blocks it:

**1. `pico01-blink` ships an unwired circuit.** `circuit.json` has three parts
and zero wires; `circuit-flat.json` has two and zero. The schematic draws two
symbols and no connections, which is the honest rendering of an empty netlist —
the defect is upstream in the corpus, not in the viewer. **Blocked on
sb3-creator**: authoring the wiring is a content decision (which Pico pin, which
resistor), not a mechanical repair, and inventing it would be fabricating a
circuit. Recorded in `KNOWN_UNCONNECTED_PINS` so it cannot grow quietly.

**2. `eater6502-full-build` seats `kbd` d0/d1 and `bargraph` a0/k0 on empty
breadboard columns.** Six dangling pins across two variants. Same disposition:
the drawing is faithful, the circuit is incomplete. **Blocked on sb3-creator**
for the same reason — someone has to decide where those data lines go.

**3. brickwright-lite's vendored copy is behind.** Lite renders its schematic
baselines from `overlay/scratch-gui/src/lib/bw-circuit-ui/`, a vendored copy of
this repo, and holds four reviewed SVGs in `docs/schematic-baselines/`. Its
copy still has the pre-fix router, so its four baselines still show conductors
running through foreign pins. **Blocked on a vendor sync** from this repo at the
sha carrying the fix; the four baselines must then be re-rendered and LOOKED at,
not accepted blind. Lite's own `test/schematic-projection.test.mjs` and
`test/schematic-visual-baselines.test.mjs` should also take the corpus-discovery
widening, or lite will keep measuring half the gallery.

**Not a defect, worth knowing:** the projection falls back to net labels for
dense drawings (`>18 nets` or `>52 pins`) and for any route it cannot draw
without crossing a symbol. After the class-I fix, 33 more label stubs and 15
fewer trunk routes across the corpus. That is a legitimate schematic convention
and the rendered-netlist gate treats repeated labels as connectivity, but it
does mean a denser drawing shows fewer wires. If the owner would rather see
copper there, the lever is the routing band (`COL_W` / `PIN_HALF`), not the
pin-clearance rule.

### Schematic audit, second pass — open items (2026-08-24)

*Rig: bw-circuit-ui branch point `1b854032a7c38159bea3b919e5341e233b6d1e6f`,
bw-board `a7338cdcdd5d54122bdc5be44c02908bdb6a4fd6`, sb3-creator
`4a0826ae492d4b6b4f00d90528074e31c510c16d` (2,098 circuit files).*

The second pass audited the DETECTORS rather than the drawing, on the grounds
that ten classes reporting zero from detectors written by the same hand is an
untested claim. Five more real classes came out of it (L, M, N, O, P in
`docs/SCHEMATIC-AUDIT.md`), all fixed here and all mutation-proved. What is NOT
fixed here:

**1. The engine pin in this repo's local rig is older than the palette.**
`test/palette-engine-coverage.test.js` fails at bw-board
`a7338cdcdd5d54122bdc5be44c02908bdb6a4fd6` because `ay8912` — added to the
designer in bw-circuit-ui `410f8ce` — has no engine device at that sha. CI is
unaffected: it clones bw-board's main, which has it. This is a rig-pinning
artefact and not a defect, but it means **a local `npm test` is only meaningful
against a bw-board new enough for the palette**. Worth a `vendor-pins.json`-style
floor so the mismatch fails loudly instead of looking like a viewer defect.

**2. Label text can overlap a conductor.** The leader LINE is now gated
(class P), but the label's rendered TEXT is not: in
`arduino-05-arrays/circuit.pico.json` a `GND` glyph sits across a wire. This is
a legibility defect, not a correctness one — the text is anchored to the right
pin and the leader touches nothing — so it is deliberately not gated as a false
connection. **Blocked on a text-metrics decision**: measuring glyph boxes needs
a font metric the projection does not currently carry, and guessing one would
produce a gate that fires on the wrong things. Fix is either a label-placement
pass that tries the other side, or accepting it.

**3. The label fallback grew.** Refusing to let two nets touch costs 1,385 more
label stubs and 551 fewer drawn segments corpus-wide (§8 of the audit). That is
standard schematic practice and the rendered-netlist gate treats repeated labels
as connectivity, but a denser drawing now shows fewer wires than before. If the
owner would rather see copper, the lever is the routing band (`COL_W`,
`PIN_HALF`, the `>18 nets` / `>52 pins` label threshold) — **not** the contact
rule, because loosening that buys wires by drawing shorts.

**4. brickwright-lite's vendored copy is now two fixes behind**, not one. It
still has the pre-class-I router AND the pre-L/M/N/O/P projection, so its four
reviewed baselines show both defect families. **Blocked on a vendor sync** from
this repo at the sha carrying these commits; the baselines must then be
re-rendered and LOOKED at.

**5. Items 1 and 2 from the first pass still stand** — `pico01-blink` ships a
circuit with zero wires and `eater6502-full-build` seats four leads on empty
columns. Both blocked on sb3-creator; both are corpus facts the viewer renders
honestly, and both are held by the class-C ratchet.

### attiny88 footprint — fixed, and what is NOT fixed (2026-08-24)

*Rig: bw-circuit-ui `9461c7f7caa2390f40ecab8df814170c9af481d4` (branch point),
bw-board `1dac64c7ac38ea030b2760a8b221ef4cce4f5bd5`, sb3-creator
`4a0826ae492d4b6b4f00d90528074e31c510c16d`.*

The fixes themselves (footprint row order, pin 22 renamed `gnd2`, the
leadMap migration) are in `HISTORY.md`; what is still open:

#### NOT done: the corpus re-seat — and here is its size

Measured 2026-08-25 against the audited footprint, holding one lead fixed and
asking where the corrected table puts the rest:

| anchor | circuits needing a re-seat | legs |
|---|---|---|
| pin 1 (`pc6`) | **70 of 70 seated** | 980 (14 per circuit) |
| the footprint's own `refTerminal` (`pc5`) | 70 of 70 | 1,890 (27 per circuit) |

Both are correct at their anchor, and the anchor is the whole difference — the
earlier note's "13 of 28 legs, the whole top row" was the pin-1 figure. Quote
one without the other and the number means nothing.

`scripts/gen-device-benches.mjs seat` in sb3-creator seats only UNSEATED
benches, so these 70 need their seats dropped first. That is sb3-creator's
corpus to regenerate, per rule 5, and it is now a number rather than a debt.

135 shipped circuits seat an attiny88. Correcting the column order moves **13 of
28 legs** — the whole top row — into different breadboard columns, which changes
which strips they join and therefore the netlist. Measured on
`01-blink/circuit.attiny88.json`, holding pin 1 at its current hole (refHole e3):

```
pc5  e15 -> e3     pc0  e10 -> e8      pb4  e6 -> e13
pc4  e14 -> e4     pc7  e16 -> e10     pb3  e5 -> e14
pc3  e13 -> e5     avcc e8  -> e11     pb2  e4 -> e15
pc2  e12 -> e6     pb5  e7  -> e12     pb1  e3 -> e16
pc1  e11 -> e7
```

`node scripts/gen-device-benches.mjs batch --only <id>` then `seat` then `index`,
**in sb3-creator**. Not run here: this repo's standing rule is that everything
in a sibling checkout outside cw-circuit-ui is a read-only reference mirror,
and re-seating rewrites 135 files in a sibling that has several active branches.
**Wants an explicit go-ahead**, and it should happen AFTER the rename above so
the corpus is regenerated once rather than twice. `assert-physics` and
`kcl-residual` must be measured either side of it; a move in either is a finding,
not something to absorb.

Until it runs, the shipped circuits keep their old leg positions (their saved
`leadMap` is authoritative for an already-seated part) and only NEWLY seated
attiny88s get the corrected geometry. That is a knowingly inconsistent state and
it is why this entry exists.

#### The survey, with denominators

`test/footprint-chirality.test.js` is the gate. Chirality is the invariant the
three withdrawn designs were reaching for: a DIP may legitimately be seated
rotated 180°, but never MIRRORED, and the sign of the cross product spanned by
any three non-collinear leads is invariant under rotation and flips under
reflection.

| | count |
|---|---|
| built-in footprints | 78 |
| of those, multi-row (have a handedness at all) | 25 |
| single-row (no handedness — 2-pin passives) | 53 |
| kinds with BOTH a built-in and a sidecar footprint | 54 |
| of those, chirality-comparable | 17 |
| **MIRRORED between the two** | **14** |

The 14: `62256 w65c02 z80 28c256 w65c22 w65c51 mc6850 74hc00 74hc595 attiny85
attiny2313 attiny13 at24c64 mcu`. They are latent, not active — the sidecar is
inert for a built-in kind — so they are a ratchet that may only shrink, not a
build break. attiny88 was the 15th until this commit.

**Second-supply candidates for datasheet review** (mechanical criterion: a
multi-row footprint with exactly ONE ground-ish lead — 17 of the 25). This is a
candidate list, not a defect list: most of these genuinely have one ground.
`w65c02` is the one worth checking first, since the 65C02 DIP-40 is commonly
documented with VSS on two pins. **Not asserted here** — no datasheet was
available on this machine, and the attiny88 case is exactly what guessing from
memory produces.

### Next-wave specs (2026-12)

The "Done when" definitions for the instrument and UI-wiring lanes listed in
PLAN.md.

### Next wave: Instruments, PinViewer HUD, canvas ergonomics & `cw-*` rename

- **SCOPE-VCD-DEC — Logic-analyzer protocol decoders & VCD export in `ScopePanel`:** Add a Digital/Bus decode lane (UART, I2C, SPI, 1-Wire) over engine sample/edge data and an **Export `.vcd`** action alongside CSV export.
  *Done when:* a circuit running an I2C/UART exchange displays decoded hex frames/ACKs in `ScopePanel` and downloads a valid IEEE-1364 `.vcd` file accepted by `bw-board`'s VCD parser test.
- **HUD-PINVIEW — Live `PinViewer` HUD & functional pin-alias overlay:** Add a toggleable compact pin-matrix HUD showing live direction, voltage, PWM duty, and functional pin aliases (`SDA`, `TX1`, `SCK`) for the active MCU/board.
  *Done when:* stepping or running a board updates pin mode/duty live in the HUD and shows correct aliases for Uno, Pico, STM32F103, and ESP32-C3.
- **UI-ANNOTATE — Canvas note card & parameterized multi-gang parts:** Add a non-electrical `note_card` canvas annotation part (text + safe link) and N-element bank sizing (`N = 1..8`) for LEDs, switches, buttons, and pots.
  *Done when:* `circuit.json` round-trips note cards and N-gang parts cleanly through save/load, schematic exclusion, and DRC.
- **UI-MAKER-PARTS — Physical faces & footprints for `mcp23017`, `pcd8544`, `adxl345`, `sht3x`, `ds1621`, `w5500`, `blue_pill`, `esp32_devkit`, `esp32_c3`:** Author SVG art, terminal coordinates, breadboard footprints, and BOM entries for the newly modeled `bw-board` parts.
  *Done when:* every new part passes seat/footprint/DRC tests and wires cleanly onto a breadboard.
- **RENAME-CW — Final repository & package prefix rename (`bw-*` → `cw-*`):** Rename `bw-circuit-ui` → `cw-circuit-ui` and update sibling pins/imports atomically in the coordinated rename wave.

### Next wave: Live Energy Canvas, GPU Scope, Tolerance Bands, Calculators & Portable Reports

- **UI-ENERGY-CANVAS** *(models merged in #257; React UI panel wiring CLAIMED by antigravity, 2026-12-19)* **— Perceptual live voltage/current rendering & Energy/Power-Flow overlay:** Implement a fixed logarithmic voltage color scale (1 mV–1 kV) with compact legend, current-proportional wire dashes, live over-rating pulse indicators, and a toggleable Energy overlay displaying wire power bands plus a live source/load/loss efficiency ledger synced to scope scrubbing.
  *Done when:* toggling Energy view renders balanced source/load/loss totals matching `cw-board` branch power and flags over-rated parts visually.
- **UI-SCOPE-GPU** *(models merged in #259; React UI wiring CLAIMED by antigravity, 2026-12-19)* **— WebGL2 min/max scope, smart offset axes & solver-notes chip:** Add WebGL2 pixel-column min/max trace rendering (with Canvas2D fallback), incremental live-scope column updates, offset-base axis formatting (showing large DC biases once in the corner and ticks as small deltas), a 3–9 significant-digit selector, and a deduplicated solver-notes legend chip.
  *Done when:* 1M-point transient traces pan/zoom smoothly at 60 fps and small ripples on large DC biases render with legible delta ticks.
- **UI-SIGNALS-SPECTRUM** *(models merged in #257; React UI panel wiring CLAIMED by antigravity, 2026-12-19)* **— All-Signals drawer, waveform math & Spectrum/THD tab:** Build a filterable signal browser (hover-to-highlight net on canvas, drag-to-pane, dashed reference-run overlays), waveform math expressions, one-click empty-scope probe suggestions, and an FFT/THD/SNR/SINAD/SFDR/ENOB spectrum tab.
  *Done when:* users can drag signals onto panes, compare against a pinned reference run, evaluate math traces, and read accurate THD/SNR/ENOB on a sine test fixture.
- **UI-TOLERANCE-BANDS** *(models merged in #258; React UI wiring CLAIMED by antigravity, 2026-12-19)* **— Live tolerance-band envelope shading:** Add an optional live tolerance-band toggle that runs background corner workers behind the active schematic and shades min/max trace envelopes in real time as component values are edited.
  *Done when:* toggling tolerance bands renders bounded min/max envelopes around active scope traces without blocking UI interaction.
- **UI-INSPECTOR-CALC** *(models merged in #257; React UI modal wiring CLAIMED by antigravity, 2026-12-19)* **— Grouped inspector ergonomics, curve editor & engineering calculators:** Group inspector parameters with reset-to-default, `Alt+Wheel` E24/E96 value stepping, non-destructive Open/Short bypass toggle, an inline datasheet curve table/plot editor (with CSV paste), and keyboard-invoked bidirectional engineering calculators (divider, RC/LC filter, op-amp, buck/boost, LED, thermal, IPC-2152 trace) that stamp circuits + `.measure` limits onto the canvas in one undo step.
  *Done when:* calculator stamping creates a valid simulatable circuit + pass/fail `.measure` limits undoable in a single step and E24/E96 stepping snaps cleanly.
- **UI-REPORTS-SHARE** *(models merged in #258; React UI modal wiring CLAIMED by antigravity, 2026-12-19)* **— Self-contained HTML verification reports & zero-backend sharing:** Add a selectable-section HTML design report generator (schematic SVG, derating table, analyses, tolerance yield, pass/fail verdicts, diagnostics) with progress/cancel, plus URL-fragment share links and single-file interactive HTML export.
  *Done when:* generated HTML reports open offline with zero external dependencies and URL-fragment links round-trip a circuit losslessly.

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

## Moved from PLAN.md on 2026-12-22, after stages 11j-11n

- **Candidate choice sees only `layoutCost`** — done in stage 11m: the cost
  is the scorer's own defect total (`src/model/schematic-score.js`). On the
  70 non-machine sheets with defects the exact and the old approximate cost
  now choose layouts with the same count.
- **Machine sheets after 11i** — continued as task 2 of PLAN.md with the
  numbers after 11n (pc117 19 -> 16, pc110 18 -> 11, pc109 16 -> 9, pc114
  15 -> 4; pc118 25 unchanged).
- **Heavy runs:** full gates moved to a Kaggle CPU kernel (owner ruling
  2026-12-22); the first gate there ran stages 11j-11n.

## Moved from PLAN.md on 2026-12-23, after stages 11o-11q

- **Leader ends beside late wires** — done in 11p. The cause was a detour
  stopping 6 px short of a foreign pin on its row, not wires drawn after the
  labels; no wire may now stop within 12 px of one (pc108 2 -> 0).
- **Machine sheets after 11n** — continued as task 1 with the numbers after
  11q (pc118 25 -> 15, pc117 16 -> 12, pc110 11 -> 10, pc109 9 -> 7).
