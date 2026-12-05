#!/usr/bin/env bash
# Merges approved PRs at their reviewed heads, then lands their S2 ledger lines in one ledger run.
#
#   LEDGER_LINES=approved.txt bash scripts/release/merge-prs.sh 925:<40-hex head> 940:<40-hex head>
#
# For each PR:HEAD it waits for CI, stops that PR on any failing check, and merges with a merge commit pinned to the
# reviewed head (--match-head-commit: a push after review makes the merge fail instead of merging unreviewed code).
# LEDGER_LINES is a file of reviewer lines (one per PR, format in docs/memory/conventions.md). Only lines for PRs that
# actually merged are passed on, so one PR's CI failure cannot block the others' lines.
set -uo pipefail
REPO="${REPO:-srikanthvishnu90-sketch/Trainee}"
REPO_DIR="${REPO_DIR:-$HOME/repos/Trainee}"
HERE="$(cd "$(dirname "$0")" && pwd)"
MERGED=()
for ph in "$@"; do
  PR=${ph%%:*}; HEAD=${ph#*:}
  for i in $(seq 1 30); do gh pr checks "$PR" -R "$REPO" 2>&1 | grep -qi "no checks reported" || break; sleep 10; done
  while :; do
    out=$(gh pr checks "$PR" -R "$REPO" 2>&1)
    p=$(echo "$out" | awk -F'\t' '$2=="pending"' | wc -l); f=$(echo "$out" | awk -F'\t' '$2=="fail"' | wc -l)
    if [ "$f" -gt 0 ]; then echo "CI FAIL #$PR"; echo "$out" | awk -F'\t' '$2=="fail"'; continue 2; fi
    [ "$p" -eq 0 ] && break; sleep 60
  done
  # A merge call can fail on the network after GitHub already merged the PR, so the result is always read back from
  # the PR itself (merged + merge sha's parent is the reviewed head), retried a few times before it is called failed.
  ok=""
  for try in 1 2 3; do
    gh pr merge "$PR" -R "$REPO" --merge --match-head-commit "$HEAD" >/dev/null 2>&1
    state=$(gh api "repos/$REPO/pulls/$PR" --jq '"\(.merged) \(.head.sha)"' 2>/dev/null)
    if [ "${state%% *}" = "true" ] && [ "${state#* }" = "$HEAD" ]; then ok=1; break; fi
    [ "${state#* }" != "$HEAD" ] && [ -n "$state" ] && { echo "MERGE REFUSED #$PR: head moved to ${state#* } (not the reviewed head)"; break; }
    sleep $((try * 15))
  done
  if [ -n "$ok" ]; then echo "MERGED #$PR"; MERGED+=("$PR")
  else echo "MERGE FAILED #$PR (read back after 3 tries: ${state:-no answer})"; fi
done
git -C "$REPO_DIR" fetch -q --prune origin
if [ -n "${LEDGER_LINES:-}" ] && [ "${#MERGED[@]}" -gt 0 ]; then
  sel=$(mktemp)
  for n in "${MERGED[@]}"; do grep -E "^$n [0-9a-f]{40} " "$LEDGER_LINES" >> "$sel" || echo "NOTE: no ledger line for #$n in $LEDGER_LINES"; done
  LEDGER_LINES="$sel" BRANCH="owner-ledger/$(date -u +%Y%m%d%H%M)-$(IFS=-; echo "${MERGED[*]}")" bash "$HERE/ledger.sh" 2>&1 | grep -E "^==|ERROR|^ok  " | tail -8
  rm -f "$sel"
fi
echo "TRUNK $(git -C "$REPO_DIR" log -1 --format='%h %s' origin/trunk)"
