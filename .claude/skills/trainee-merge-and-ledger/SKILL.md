---
name: trainee-merge-and-ledger
description: Merge approved Trainee PRs at their reviewed heads and land their S2 approval lines in docs/architect/approvals.txt through a ledger-only PR. Use after an independent reviewer APPROVES a PR, or when a release's S2 check reports missing approval lines.
---

# Merge and ledger

## Steps
1. Put each reviewer's ledger line, verbatim, in a file (one per line). Never write or edit a reviewer's line yourself.
2. `LEDGER_LINES=lines.txt bash scripts/release/merge-prs.sh <PR>:<40-hex head> [...]`
   - waits for CI per PR, skips any PR with a failing check, merges with `--match-head-commit`;
   - then runs `scripts/release/ledger.sh` with only the lines of PRs that merged, on a fresh ledger branch.
3. If a merge failed on a network error, run the script again for that PR; it is safe to repeat.
4. A release line is added by `cut-release.sh` (RELEASE_LINE), not here.

## Checks
- `git show origin/trunk:docs/architect/approvals.txt | grep "^<PR> "` shows the line at the merged head.
- `DRY_RUN=1 LEDGER_LINES=lines.txt bash scripts/release/ledger.sh` verifies lines without committing.

## Failure modes seen
- "stale info" push rejection: the ledger branch name was reused. ledger.sh now names a fresh branch per run.
- A line naming an older head: the PR was pushed after review. Get a delta review and a new line.
- A ledger PR conflicts with another open ledger PR: merge one, then re-run; ledger.sh skips lines already on trunk.
