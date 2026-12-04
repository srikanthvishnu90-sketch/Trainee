#!/usr/bin/env bash
# Cuts a release from the exact trunk SHA a sitting measured, opens the release PR, lands its owner-release-approval
# line, waits for CI, merges, and prints the production deploy run. It does NOT approve the production gate.
#
#   bash scripts/release/cut-release.sh <name> <40-hex trunk sha> <body.md> "<release note for the ledger, hyphenated>"
#
# Run it only after the owner has said yes to this release in chat (that is what the owner-release-approval line
# records). Then watch the gate with scripts/release/gate-watch.sh and have the owner approve it.
set -uo pipefail
NAME="${1:?name}"; T="${2:?40-hex trunk sha}"; BODY="${3:?release body file}"; NOTE="${4:?ledger note}"
# The owner's go-ahead, as said in chat with its date (e.g. OWNER_YES="deploy-as-soon-as-possible-2026-11-30"). It goes into
# the ledger note so the owner-release-approval line records what it rests on.
: "${OWNER_YES:?set OWNER_YES to the owner chat go-ahead and its date, hyphenated}"
REPO="${REPO:-srikanthvishnu90-sketch/Trainee}"
REPO_DIR="${REPO_DIR:-$HOME/repos/Trainee}"
HERE="$(cd "$(dirname "$0")" && pwd)"
[[ "$T" =~ ^[0-9a-f]{40}$ ]] || { echo "need a full 40-hex SHA" >&2; exit 2; }
git -C "$REPO_DIR" fetch -q origin
git -C "$REPO_DIR" merge-base --is-ancestor "$T" origin/trunk || { echo "STOP: $T is not on trunk"; exit 1; }
git -C "$REPO_DIR" push -q origin "$T:refs/heads/release-cut/$NAME" || { echo "STOP: push of release-cut/$NAME failed"; exit 1; }
PR=$(gh pr create -R "$REPO" --base release/production --head "release-cut/$NAME" \
  --title "Release $NAME: trunk ${T:0:9} to release/production" --body-file "$BODY" | grep -oE '[0-9]+$')
[ -n "$PR" ] || { echo "STOP: the release PR was not created"; exit 1; }
echo "RELEASE PR #$PR"
RELEASE_LINE="$PR $T owner-release-approval risk=high note=$NOTE-owner-yes-$OWNER_YES" BRANCH="owner-ledger/release-$NAME-$PR" \
  bash "$HERE/ledger.sh" 2>&1 | grep -E "^==|ERROR" | tail -6
# The S2 hygiene check may have failed before the line landed; re-run it once the line is on trunk.
HR=$(gh pr checks "$PR" -R "$REPO" 2>&1 | awk -F'\t' '$1 ~ /^hygiene/ && $2=="fail" {print $4}' | grep -oE "runs/[0-9]+" | head -1 | cut -d/ -f2)
[ -n "$HR" ] && { gh run rerun "$HR" -R "$REPO" --failed; sleep 60; }
until ! gh pr checks "$PR" -R "$REPO" 2>&1 | awk -F'\t' '$2=="pending"' | grep -q .; do sleep 45; done
if gh pr checks "$PR" -R "$REPO" 2>&1 | awk -F'\t' '$2=="fail"' | grep .; then echo "RELEASE PR CI FAIL"; exit 1; fi
gh pr merge "$PR" -R "$REPO" --merge --match-head-commit "$T" && echo "RELEASE MERGED"
sleep 40; gh run list -R "$REPO" --workflow=deploy-production.yml -L 1
