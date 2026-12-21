#!/usr/bin/env bash
# Merge a PR when its `test` check REALLY ran and passed on the current head.
#
#   scripts/merge-on-green.sh OWNER/REPO PR
#
# Why not `gh pr merge --auto`: a SKIPPED `test` run (draft PRs, labelled
# events) satisfies the required check, and auto-merge then lands untested
# code. Here a head counts as green only with a `test` run that concluded
# SUCCESS (a skipped twin run beside it is fine), nothing failed, nothing
# pending. Exits non-zero on CONFLICTING or a red check: a conflicting PR
# gets no CI at all, so it must be resolved by hand, never waited on.
repo=${1:?usage: merge-on-green.sh OWNER/REPO PR}; pr=${2:?usage: merge-on-green.sh OWNER/REPO PR}
for _ in $(seq 1 720); do
  j=$(gh pr view "$pr" -R "$repo" --json state,mergeable,headRefOid,statusCheckRollup 2>/dev/null) || { sleep 60; continue; }
  state=$(jq -r .state <<<"$j")
  [ "$state" != OPEN ] && { echo "#$pr $state"; exit 0; }
  head=$(jq -r .headRefOid <<<"$j")
  [ "$(jq -r .mergeable <<<"$j")" = CONFLICTING ] && { echo "#$pr CONFLICTING"; exit 1; }
  bad=$(jq -r '[.statusCheckRollup[] | select((.conclusion // "") | test("FAILURE|CANCELLED|TIMED_OUT")) | .name] | join(",")' <<<"$j")
  [ -n "$bad" ] && { echo "#$pr RED at ${head:0:7}: $bad"; exit 1; }
  t=$(jq -r '[.statusCheckRollup[] | select(.name=="test") | .conclusion] | join(",")' <<<"$j")
  pending=$(jq '[.statusCheckRollup[] | select((.status // "COMPLETED") != "COMPLETED")] | length' <<<"$j")
  if [[ ",$t," == *,SUCCESS,* ]] && [ "$pending" = 0 ]; then
    gh pr merge "$pr" -R "$repo" --squash --delete-branch --match-head-commit "$head" 2>&1 | tail -1
    echo "#$pr merged at ${head:0:7}"; exit 0
  fi
  sleep 60
done
echo "#$pr timed out"; exit 1
