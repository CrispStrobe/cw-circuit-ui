#!/usr/bin/env bash
# The schematic gate: one command that says whether a projection change may land.
#
#   EXAMPLES_DIR=<example corpus> GATE_OUT=<scratch dir> [GOLDEN_DIR=<app examples>] scripts/schematic-gate.sh BASE NEW [--suite]
#
# BASE and NEW name readability rows (<GATE_OUT>/<name>.jsonl). NEW is written
# now from this checkout; BASE must exist (write it once from the commit you
# compare against: check it out and run this script with BASE=NEW=<name>).
# Steps, in order of cost:
#   ratchet   corpus readability totals per defect class, and every sheet that
#             got worse (scripts/schematic-readability.mjs; rewrites
#             docs/schematic-readability-ratchet.json -- commit it only if no
#             class rose)
#   audit     the truth classes (scripts/schematic-audit.mjs) -- must not change
#   goldens   every reference drawing still electrically equivalent
#   compare   O3: agreement with the reference drawings (and the hand-drawn floor)
#   --suite   baselines re-rendered + the schematic test files
# Run it from the checkout under test and do not edit that checkout while it runs.
set -u
BASE=${1:?usage: schematic-gate.sh BASE NEW [--suite]}; NEW=${2:?usage: schematic-gate.sh BASE NEW [--suite]}
: "${EXAMPLES_DIR:?set EXAMPLES_DIR to the example corpus}"; : "${GATE_OUT:?set GATE_OUT to a scratch directory}"
export EXAMPLES_DIR
mkdir -p "$GATE_OUT"
{
echo "== ratchet"
nice -n 5 node scripts/schematic-readability.mjs --top 0 --out "$GATE_OUT/$NEW.jsonl" \
  --write-ratchet docs/schematic-readability-ratchet.json 2>&1 | grep -E "defect-free|^defects "
node - "$GATE_OUT/$BASE.jsonl" "$GATE_OUT/$NEW.jsonl" <<'JS'
const fs = require('fs');
const rows = f => new Map(fs.readFileSync(f, 'utf8').trim().split('\n').map(l => JSON.parse(l)).map(r => [r.file, r]));
const [a, b] = process.argv.slice(2).map(rows);
const K = ['islands', 'brokenPairs', 'crossings', 'railLabels', 'leaderEndNear', 'lonePower', 'textOnCopper', 'textOnLeader', 'textOnText', 'textOnBody'];
const sum = (m, k) => [...m.values()].reduce((s, r) => s + (r[k] || 0), 0);
if ([...b.values()].some(r => 'fixable' in r)) console.log('fixable', [...a.values()].some(r => 'fixable' in r) ? sum(a, 'fixable') : '?', '->', sum(b, 'fixable'),
  'structural', sum(b, 'structural'), `(bank crossings ${sum(b, 'structCrossings')}, bus label pairs ${sum(b, 'structPairs')})`);
console.log('total', sum(a, 'defects'), '->', sum(b, 'defects'), K.map(k => `${k} ${sum(a, k)}->${sum(b, k)}`).join(', '));
const worse = [...b.entries()].filter(([f, r]) => a.has(f) && r.defects > a.get(f).defects).map(([f, r]) => `${f} ${a.get(f).defects}->${r.defects}`);
const better = [...b.entries()].filter(([f, r]) => a.has(f) && r.defects < a.get(f).defects).length;
console.log('worse', worse.length, 'better', better); for (const w of worse.slice(0, 40)) console.log('  ' + w);
JS
# --rows-only: the readability rows and ratchet, nothing else (a candidate
# budget survey needs only the rows)
if [ "${3:-}" = "--rows-only" ]; then exit 0; fi
echo "== audit"; nice -n 5 node scripts/schematic-audit.mjs 2>&1 | grep -E "^[A-Z]" | grep -v " 0 / " | grep -v "^Worst"
# The goldens were drawn from the app's own examples (each records its
# source's sha256), not from the corpus copy: checked against EXAMPLES_DIR
# every golden whose example later changed fails on [sha]. GOLDEN_DIR
# overrides golden-check's default (the app's examples).
echo "== goldens"; env -u EXAMPLES_DIR node scripts/golden-check.mjs ${GOLDEN_DIR:+--dir "$GOLDEN_DIR"} 2>&1 | tail -1
GD=(${GOLDEN_DIR:+--dir "$GOLDEN_DIR"})
echo "== compare"; env -u EXAMPLES_DIR node scripts/golden-compare.mjs ${GD[@]+"${GD[@]}"} 2>&1 | tail -1; env -u EXAMPLES_DIR node scripts/golden-compare.mjs --floor ${GD[@]+"${GD[@]}"} 2>&1 | tail -1
if [ "${3:-}" = "--suite" ]; then
  echo "== baselines"; nice -n 5 node scripts/render-schematic.mjs --baselines 2>&1 | tail -1
  git checkout -q -- docs/schematic-baselines/CORPUS.json 2>/dev/null
  echo "== suite"
  nice -n 10 node --test --test-concurrency=2 test/schematic-*.test.js test/easyeda-junction-rule.test.js \
    test/wire-endpoint-adoption.test.js test/circuitikz-export.test.js test/test-registration.test.js \
    test/exact-hypot.test.js > "$GATE_OUT/suite-$NEW.log" 2>&1
  grep -E "^ℹ (tests|pass|fail)" "$GATE_OUT/suite-$NEW.log"; grep "✖" "$GATE_OUT/suite-$NEW.log" | head -8
fi
} 2>&1 | tee "$GATE_OUT/gate-$NEW.log"
