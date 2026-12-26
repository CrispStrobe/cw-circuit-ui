#!/usr/bin/env bash
# Run in a frozen checkout. BASE and NEW name rows in GATE_OUT.
# Bootstrap with BASE=NEW. A --rows-only survey reports trade-offs and
# never changes the ratchet. The normal gate lowers it only after success.
set -euo pipefail
BASE=${1:?usage: schematic-gate.sh BASE NEW [--suite|--rows-only]}
NEW=${2:?usage: schematic-gate.sh BASE NEW [--suite|--rows-only]}
: "${EXAMPLES_DIR:?set EXAMPLES_DIR to the example corpus}" "${GATE_OUT:?set GATE_OUT to a scratch directory}"
export EXAMPLES_DIR
case "${3:-}" in
  --rows-only) mode=survey ;;
  --suite|'') mode=gate ;;
  *) echo "unknown option: $3" >&2; exit 2 ;;
esac
mkdir -p "$GATE_OUT"
base="$GATE_OUT/$BASE.jsonl"
rows="$GATE_OUT/$NEW.jsonl"
if [[ $BASE != "$NEW" && ! -s $base ]]; then echo "missing base: $base" >&2; exit 2; fi
ratchet=docs/schematic-readability-ratchet.json
work=$(mktemp -d "$GATE_OUT/gate.XXXXXXXX")
pending=''
trap 'rm -rf "$work"; if [[ -n $pending ]]; then rm -f "$pending"; fi' EXIT

run_golden() {
  local script=$1
  shift
  if [[ -n ${GOLDEN_DIR:-} ]]; then set -- "$@" --dir "$GOLDEN_DIR"; fi
  env -u EXAMPLES_DIR node "$script" "$@"
}

# Keep one unfiltered log. All pipeline stages, including tee, must
# succeed before the tracked ceilings are replaced.
{
  echo "== ratchet"
  nice -n 5 node scripts/schematic-readability.mjs --top 0 --out "$work/rows.jsonl"
  mv "$work/rows.jsonl" "$rows"
  node scripts/schematic-gate.mjs "$mode" "$base" "$rows" "$work/candidate.json"
  if [[ $mode == gate ]]; then
    echo "== audit"
    nice -n 5 node scripts/schematic-audit.mjs --json > "$GATE_OUT/audit-$NEW.json"
    node scripts/schematic-gate.mjs audit "$GATE_OUT/audit-$NEW.json" "$rows"

    # Goldens bind the app's examples by source hash, not the corpus copy.
    echo "== goldens"
    run_golden scripts/golden-check.mjs | tee "$work/goldens"
    awk '/^[0-9]+ \/ [0-9]+ goldens electrically equivalent$/ && $1 == $3 && $1 >= 50 { ok=1 } END { exit !ok }' "$work/goldens"
    echo "== compare"
    run_golden scripts/golden-compare.mjs | tee "$work/compare"
    grep -Eq '^mean[[:space:]]+[0-9]+' "$work/compare"
    run_golden scripts/golden-compare.mjs --floor | tee "$work/floor"
    grep -Eq '^total[[:space:]]+[0-9]+' "$work/floor"

    if [[ ${3:-} == --suite ]]; then
      echo "== baselines"
      # A copied corpus has no git revision. Preserve its reviewed source stamp.
      (
        stamp=docs/schematic-baselines/CORPUS.json
        cp "$stamp" "$work/stamp"
        trap 'cp "$work/stamp" "$stamp"' EXIT
        nice -n 5 node scripts/render-schematic.mjs --baselines
      )
      echo "== suite"
      nice -n 10 node --test --test-concurrency=2 test/schematic-*.test.js test/easyeda-junction-rule.test.js \
        test/wire-endpoint-adoption.test.js test/circuitikz-export.test.js test/test-registration.test.js \
        test/exact-hypot.test.js 2>&1 | tee "$GATE_OUT/suite-$NEW.log"
    fi
  fi
} 2>&1 | tee "$GATE_OUT/gate-$NEW.log"
if [[ $mode == gate ]]; then
  # GATE_OUT may be a different filesystem. Rename on the target disk.
  pending=$(mktemp "$ratchet.XXXXXXXX")
  cp "$work/candidate.json" "$pending"
  mv "$pending" "$ratchet"
fi
