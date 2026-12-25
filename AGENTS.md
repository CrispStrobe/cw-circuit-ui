# AGENTS.md: how the schematic and interop work is done here

This file is the method, written so that another agent can pick up and
continue the circuit→schematic and import/export work without the
conversation that produced it. It holds no machine paths: where the corpora,
scratch folders, worktrees and remote sessions live on a given machine is in
`DEV.md` (gitignored, one per machine; ask the owner if yours is missing).

- **Current state and open lanes:** `PLAN.md`. **Done work:** `HISTORY.md`.
- **Schematic ledger** (every stage, its numbers, what was tried and dropped):
  `docs/SCHEMATIC-READABILITY-PLAN.md`. **Truth audit:** `docs/SCHEMATIC-AUDIT.md`.
- **Repo rules:** claim a lane in `PLAN.md` before starting; done items move
  from `PLAN.md` to `HISTORY.md`; docs-only edits go to master with `[skip ci]`;
  everything else goes through a PR that merges only on a real green `test`.

---

## 1. What is being improved

`projectSchematic(parts, nets)` in `src/model/schematic-projection.js` turns
a circuit (parts plus the ENGINE's resolved nets, so breadboard strips are
already merged) into a drawing: placed symbols, wires, junctions, net labels,
power ports. The panel (`SchematicPanel.jsx`), the SVG export
(`schematic-svg.js`) and the KiCad schematic export all draw from it.

Shape of the pipeline, in order:

1. **Candidate layouts** (`bestFlatLayout`). A layout is placement + routing;
   several option sets (`CANDIDATES`, `FLOW_CANDIDATES`, `machineSweep` for
   70+ symbols) are laid out in full and the cheapest wins. The cost is the
   readability scorer's own defect count (`layoutCost`), never a proxy: a
   weighted proxy once made drawings worse by the scorer's count.
2. **Passes inside one layout** (`projectOnce`), roughly: columns and rows;
   pendants beside the pin they serve; partner-facing for boxes; upright
   two-lead parts (stage 6b/10) and decoupling banks (11c); input-pair flip;
   drop chains to ground (7c); blank-band compaction (8c); routing (trunks
   in gaps, L- and U-routes, obstacle routes with an A* fallback (11b),
   detour trees and forests for nets that collide); labels for what cannot
   be wired; name placement last.
3. **Upright variant** tried last on the chosen layout and kept unless the
   cost rises.

Everything is deterministic: the same circuit draws the same bytes, and the
reviewed baselines (`docs/schematic-baselines/`) hold that.

## 2. The oracles: what "better" means

Never judge a change by looking at one drawing. Each oracle answers a
different question; a change must not make any of them worse.

| Oracle | Script | Question | Rule |
|---|---|---|---|
| Readability (O1) | `scripts/schematic-readability.mjs` | How many readability defects per sheet, by class? | Ratchet: no class total may rise (`docs/schematic-readability-ratchet.json`), and every sheet that got worse is listed and looked at |
| Truth audit (O2) | `scripts/schematic-audit.mjs` | Is the drawing electrically true (no conductor through a foreign pin, no lead reaching no pin, ...)? | Must not change |
| Golden check | `scripts/golden-check.mjs` | Is each reference drawing still electrically equivalent to its circuit? | 50/50 |
| Golden compare (O3) | `scripts/golden-compare.mjs` | How close is our layout to a person's drawing of the same netlist (left/right, above/below, copper vs label, ports, orientation)? | Report; must not drop. `--floor` scores the hand drawings themselves: the realistic floor |
| External human panel | `golden-compare` + `scripts/golden-panel-stats.mjs` on converted open-hardware KiCad sheets | Does a convention hold in real human practice? | Evidence for new rules, never a ratchet (see 4.3) |

Readability defect classes (`DEFECT_KEYS`): `islands` (a non-power part
whose every connection is a label), `brokenPairs` (a two-pin net drawn only
as labels), `crossings`, `railLabels` (a supply drawn as a text label, not a
port), `lonePower`, `textOnCopper`, `textOnText`, `textOnBody`,
`leaderEndNear`, `textOnLeader` (a leader crossing another net's label
text), `autoNames`. Their definitions are in the scorer's header; read them
before arguing with a number.

**Fixable vs structural** (owner ruling 2026-12-22, #298). Two kinds of
defect have been shown to be unavoidable:
- `structCrossings`: crossings between two non-power nets that share at
  least two multi-pin symbols where one of them is a shunt. A pull-down
  bank on DIP-pitch bus lines costs 0+1+…+(n−1) crossings in ANY
  arrangement.
- `structPairs`: label pairs on a bus (at least 4 labelled nets with a
  common prefix). Labels are the textbook way to draw a bus.

Both stay counted and ratcheted, but each row and the summary report
`fixable` and `structural` apart ("defects X = fixable Y + structural Z").
Work on `fixable`. Never shrink either number by editing the scorer.

**The corpus** is the example gallery (2,547 circuit files at the time of
writing), found through `EXAMPLES_DIR` or the walk-up in
`test/corpus-root.mjs`. Scripts and tests take it from there; never hard-code
a path.

**Reference drawings ("goldens")** live in `docs/schematic-goldens/`, 50 of
them, in a stratified sample (small analog, digital, MCU benches, machines).
They are drafted by a subagent and refereed by the main agent: the owner
does not review them (standing ruling). A golden must pass `golden-check`
before it counts.

### 2.1 Where the defects are (2026-12-22, after 11i: 257 = 241 fixable + 16 structural)

- **Machine sheets** (70+ symbols; before 11i pc118 40, pc117 33, pc110 22,
  pc109 19; after it 25, 19, 18, 16; pc114 15). Their two-pin nets drawn as labels are point-to-point gate
  wires, NOT bus practice; that claim was made once and was wrong when
  measured. Causes, in order of size:
  1. The pin faces away from its partner. On an overflowing generic box,
     bus pins (many partners, large pull) won the side over single inputs.
     Fixed by `pairFirst` (stage 11i): pins facing away on pc117 15 -> 2.
  2. The two pins are about 330–390 px apart with a small dy, and every
     route crosses something. Dense sheets keep a two-pin net as copper only
     within `PAIR_REACH` (2·COL_W) and with 0 crossings
     (`PAIR_MAX_CROSSINGS`). Sweeping the reach from 300 to 900 changed
     NOTHING (134 on six sheets each time), so the reach is not the limit.
     The crossing rule and the pin sides are.
  3. Single gates as islands.
- **Mid-size sheets** (11–60 symbols): about 160 defects on 73 sheets
  (islands 68, brokenPairs 39, crossings 50). Many are island/crossing
  trades, the way the goldens themselves draw them.
- **Candidate choice uses `layoutCost`**, which approximates the scorer's
  text classes. A candidate the scorer rates better can lose: pc106's
  `pairFirst` scores 4, but the chosen layout has 5.

### 2.2 Tools for finding a cause

`scripts/schematic-probe.mjs` prints the scorer's detail records: one score
line per sheet, then one block per defect class with one line per record
(island pins, broken-pair pin sides and positions, crossing nets and pins,
text boxes and what they hit). `--layout '<json opts>'` probes another
candidate, `--only islands,crossings,...` selects classes, `--json` emits the
records for scripts. Paths are relative to `EXAMPLES_DIR` (or absolute).

For a question the probe does not yet answer, keep throwaway probes in scratch
(`DEV.md` says where they are kept). Each imports `test/_setup.js` and
`loadCircuit` from `scripts/golden-check.mjs` (it returns `{proj}` for a
corpus circuit) and prints one thing:
- broken pairs with both pins' side and position;
- the labels on a sheet, with leader coordinates;
- leaders whose end lies within 6 px of another net's segment;
- per-symbol pin sides;
- one candidate's layout (`projectSchematic(parts, nets, {layout: opts})`).

That has always been quicker than reading a render.

## 3. The loop

One stage = one idea, measured, landed or dropped. In order:

1. **Measure where the defects are.** Score the corpus into a jsonl
   (`schematic-readability.mjs --out`), then group: by class, by sheet size
   (machines above 60 symbols behave differently), by example family. A
   handful of sheets often holds a third of the total.
2. **Classify the cause on real sheets.** Pick the sheets, render them
   (`scripts/render-schematic.mjs --circuit`), and instrument the
   projection temporarily (an env-guarded `console.error` at the decision
   point: which pass gave up, which candidate won, why a route was refused).
   Remove the instrumentation before measuring. Typical findings: a route
   refused only because a shape search was too narrow (→ 11b), a rule that
   never fires because its precondition is too strict (7c's driver-in-row),
   a trade-off that is genuine (pull-downs on 18 px-pitch bus lines: an
   island against crossings; leave it, and do not edit the scorer to hide it).
3. **Check the idea against human practice before building it** when it is
   a drawing convention (orientation, ordering): `golden-panel-stats.mjs`
   gives the table and how many sheets each row comes from (see 4.3).
4. **Implement** as a pass or a candidate. Prefer a candidate (judged per
   sheet by the cost) to a global switch: a placement decision that is better
   for some sheets and worse for others must be chosen per sheet. Give every
   new behaviour an `opts.noX` switch so tests can compare with and without.
5. **Quick loop:** `scripts/schematic-sheets.mjs` on the target sheets and on
   a filtered list (`--from rows.jsonl --where '...'`).
6. **Full gate:** `scripts/schematic-gate.sh BASE NEW --suite` from the
   checkout under test (see 4.1). Read every "worse" sheet.
7. **Test that fails without the change.** Write it against the real
   behaviour, then mutate (switch the pass off, or revert the line) and see
   it fail. A test that passes either way is deleted, not kept.
8. **Ledger entry** in `docs/SCHEMATIC-READABILITY-PLAN.md`: what, why, the
   gate numbers before/after per class, sheets better/worse, goldens, O3,
   timing on the largest sheets. Ideas tried and dropped get an entry too,
   with the number that killed them.
9. **PR, then merge on a real green** (`scripts/merge-on-green.sh`), see 4.4.

## 4. Rules learned the hard way

### 4.1 Gating
- While working on a stage, judge changes with `scripts/schematic-quick.mjs
  --base <rows of the last gate>` (the sentinel set: every sheet with
  defects, past regressions, every 20th clean sheet; `--max-symbols 60`
  skips the machines; `--shard i/n` splits a whole-corpus run over
  workers). It takes minutes; the gate (scoring, audit, goldens, the ~4 h
  suite) is for the PR head only.
- Look at drawings, not only numbers: `scripts/schematic-contact-sheet.mjs
  --files ... --compare '{"noX":true}'` renders a change against its switch
  side by side. A spur, a backwards column or a lopsided sheet scores 0.
- After each stage, look at 8-20 random sheets that score 0 on a contact
  sheet; write what reads wrong into PLAN.md as a task with its sheets.
- Idioms: `scripts/schematic-idioms.mjs --shape` reports how much textbook
  shape the drawings keep; a template must not raise the defect count (it is
  a candidate the cost judges) and should raise the shape figure.
- Twins and post-variants multiply layouts: count them per sheet before and
  after (11q tripled board-prechin's until twins were limited to the
  TWIN_TRIES cheapest candidates).
- Full gates run on a Kaggle CPU kernel, not on a shared machine (owner
  ruling 2026-12-22; inputs go in as private datasets because the worker
  has no internet; `DEV.md` says which). The kernel must make the unpacked
  code a git checkout: the gate restores `CORPUS.json` with `git checkout`,
  and without it the Q2 census tests fail.
- Run the gate in the checkout that holds the change. A gate script with a
  hard-coded checkout once measured the base twice and reported "no
  effect" for a change worth 26 defects.
- Do not edit the checkout while a gate runs: every step starts a new
  process that loads whatever the files hold at that moment, so the steps
  test a mixture. Gate from a frozen worktree at a commit (`git worktree add
  --detach <dir> <sha>`, link node_modules) and keep editing elsewhere.
  Before reusing a gate worktree, `git checkout -- .` (the gate writes the
  ratchet and baselines) and chain the gate after the checkout with `&&`:
  a failed checkout followed by `;` gated the old commit once.
- Compare like with like after a scorer change: re-score the base code with
  the new scorer (a frozen worktree at the base, the new scorer file copied
  in) before reading per-class differences.
- A switch tried through an env var that spreads a key into `opts` can
  change which candidate wins on its own; measure switches through
  candidate options, and remove such hooks before committing.
- A WIP commit is the unit you gate: commit, then gate that sha from the
  frozen worktree. Edits to the working checkout do not touch the run.
- A machine sheet (70+ symbols) runs no candidates: an option enabled
  there is a plain default for those sheets, and only the gate shows which
  of them it hurts. For 31–100 symbols, add it to the short candidate list
  instead.
- Rebaseline when master moves: write BASE from the merge base you compare
  against, not from an old run.
- Before blaming nondeterminism, test it: re-score the whole corpus with and
  without the suspected cause and diff per sheet. (Id-order dependence was
  suspected once, measured, and was zero.)
- Local-only failures are not regressions, but say which: the dialect check
  needs a sibling `sb3-creator` checkout, corpus tests need `EXAMPLES_DIR`.
- Goldens are checked against the app's own examples (each golden records
  its source's sha256), never the corpus copy; the gate does this itself.
  CI has both.

### 4.1a Ideas measured and dropped (do not retry without a new reason)
- Growing a box away from its neighbour (`growShift`) for all sheets:
  15 sheets worse (retro-console 0→4, pc110 22→26). It is a candidate only.
- A cap on how far a vertical leader may be nudged: lab-break-loop-alarm
  and pc114 got worse.
- A longer `PAIR_REACH` on dense sheets: no effect at all (2.1).
- Standing generic boxes upright (divider pass): Q2 77/101. Generic boxes
  cannot stand, hence `!s.generic`.
- New candidates sharing the old candidates' forest slots: they took them
  (lab-electronic-fuse 0→2). New candidate families get their own slots.
- A cost for wires through the strip where a part's name goes (11j): it
  bought crossings (lab-diff-pair, lab-phase-shift, school-intercom) to
  save names that a second ring of name spots places anyway.
- Stepping shunts out along their row (`stagger`) on machine sheets: pc117
  16 -> 18; a corridor check on top made it 22. As a default on small
  sheets it helped nine and cost four, so it runs as a twin candidate.
- A post-variant tried only on the chosen layout: candidates often tie,
  and the variant can win only with another one (ttl-clock-module:
  `noSelfPair` with `above`). Small sheets try it on every candidate.
- 11i side effect, fixed in the same stage: snapping only the pins was not
  enough. The machine sweep's fractional heights put a foreign wire 4.7 px
  from a pin row, so heights are snapped to the 9 px half-pitch.

### 4.2 Performance
- Every search gets a budget (`FOREST_ROUTE_BUDGET`, `MAZE_BUDGET`) and a size
  cap (`*_MAX_SYMBOLS`). Report projection time for the largest sheets
  (pc118, pc117, pc110) in every ledger entry; the panel recomputes on edit.

### 4.3 Using human drawings as evidence
- **One sheet is not a convention.** A 32-pin bus sheet once supplied 496 of
  726 vertical pairs and produced an "85 % of pairs below" bias that was not
  real; 21 "upright capacitors" were one sheet's unconnected parts. Always
  look at how many sheets a row comes from and the largest per-sheet share;
  exclude nets with more than 8 parts from the vertical-order table.
- **Not every drawing is textbook.** CircuitJS examples draw every loop as a
  rectangle, so their orientation is grid geometry. Only real schematic
  sheets (KiCad open hardware) count as evidence for orientation and order
  (owner ruling).
- **A real finding looks like this:** decoupling capacitors (both leads on
  rails) stand upright in 70 of 89 cases, on 19 sheets, flat on 5. That
  became stage 11c and moved orientation agreement 50.6 → 60 %.
- **Licences.** External corpora are tiered (permissive / copyleft /
  unclear) with their upstream LICENSE and a provenance record. Their
  content never enters a product repo: only scripts, counts and verdicts do.
  Converted references stay where the corpora are (see `DEV.md`).

### 4.4 Landing
- `gh pr merge --auto` is unsafe here: a SKIPPED `test` (draft PRs,
  labelled events) satisfies the required check. `merge-on-green.sh` waits for
  a `test` run that concluded SUCCESS on the head (a skipped twin beside it is
  fine) and merges with `--match-head-commit`.
- A conflicting PR gets no CI at all. Two PRs that both append to the
  `test` list in `package.json` conflict with each other: land them in
  sequence and merge master into the second (the resolution is the union of
  both lists).
- Every new test file must be registered (`test/test-registration.test.js`
  fails otherwise). Every kind named in code needs a catalogue entry or a
  reasoned exception in `test/slug-coverage.test.js`.
- Resolve merge conflicts per hunk, never by taking a whole file from one
  side; recheck hard-coded counts after an additive merge.
- Fold PRs that touch the same files; close the superseded one with a pointer.

### 4.5 Working with remote/parallel sessions
- Big or parallelisable drafts (a placement stage, an importer, a reference
  panel) go to a remote session with a written brief (goal, branch, what
  counts as done, the exact status line to print, e.g. `STATUS: B ready
  <sha>`, and "do not push to master, do not open PRs" unless that is the
  job). Deliver a long brief as a file, not inline through several shells.
- The main agent referees: merge the draft locally onto current master,
  resolve per hunk, run the full gate, read the worse sheets, write the
  ledger entry, open the PR crediting the drafter, tell the drafter.
- Claim lanes in `PLAN.md` first so sessions do not overlap.

## 5. Import / export method

### 5.1 The interop oracle
`scripts/interop-roundtrip.mjs` asks the question every file depends on:
our circuit → export format F → import F → the same nets? Nets compare as a
multiset of sorted `kind.terminal` lists (`exact`, `noPower`, `classed`).
Measured on every Nth corpus circuit (`--step`) with a held-out sample;
ratchet in `docs/interop-roundtrip-ratchet.json`, test
`test/interop-roundtrip.test.js`. New formats are added to its `PAIRS`.

### 5.2 Rules that got every format to 100 % exact
- **Exporters take the resolved nets** (`exportNets`), never the wire list:
  breadboard-seated connections exist only after net resolution.
- **Symbols are read back before they are trusted:** a KiCad/EAGLE symbol is
  used for a part only if our own importer maps it back to the same kind
  and terminals (`readsBack`); otherwise the exporter writes our own generic
  box whose pins are named after the terminals (`genericFor`, `bw:` /
  `BW_` library), which the importers map back exactly.
- **Lossy formats carry an identity sidecar** (`identity-sidecar.js`: a
  comment line in SPICE / LTspice, a key in Wokwi) with our own circuit.
  Simulators ignore it; an importer uses it only while the body is unedited
  (fingerprint). The format's BARE vocabulary is measured separately
  (`--bare`) so the sidecar cannot hide a weak writer.
- **Simulator equivalence:** the exported SPICE deck gives the same ngspice
  results with and without the sidecar.

### 5.3 Adding an importer
1. Parser in `src/importers/<format>.js` returning
   `{parts, wires, warnings, unmapped}` (plus `generic` where it applies).
2. Content detection in `detect.js`, registry entry in `index.js`; the
   reachability test (`test/import-reachability.test.js`) must see it.
3. Tests with small fixtures that a reader can check by hand; for logic
   formats, simulate the result (truth tables), do not only count parts.
4. Round-trip pair in the interop oracle when we also export the format.
5. Copyleft formats (CircuitJS is GPL-2.0) are implemented clean-room: from
   the published format and behaviour, no code copied, and the file header
   says so.
6. **Never drop a part silently.** A symbol no rule recognises becomes a
   `generic_ic` (schematic-only chip with its own pins: drawn, wired,
   exported, not simulated, Circuit Check says so). A RECOGNISED symbol
   whose value we refuse (a voltage source with a waveform) stays
   `unmapped`: it is a known part we will not guess, not an unknown chip.

### 5.4 Generic chips (`generic_ic`)
Terminals come from `params.pins` (`genericChipFor`: pin name lower-cased,
`~{RESET}` → `reset_n`, repeats `gnd_<n>`, unnamed `p<n>`). The engine is
never given the part (`NOT_ENGINE_KINDS` in `circuit.js`); its terminals are
dropped from the engine's nets quietly, while `resolvedNets` keep them for the
schematic and exporters. KiCad and EAGLE re-import rebuild its pins from our
own generic box.

## 6. Housekeeping
- Disk: check free space before corpus-wide runs; keep scratch output out
  of the repo; remove worktrees once their branch is pushed.
- Never put machine paths, host names or private corpus content in tracked
  files. They go in `DEV.md`.
