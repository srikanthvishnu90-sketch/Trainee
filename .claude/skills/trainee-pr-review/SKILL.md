---
name: trainee-pr-review
description: Brief and run an independent adversarial review of a Trainee PR, ending in APPROVE with an S2 ledger line or REJECT with exact failing inputs. Use when a PR is ready for review, when re-reviewing after fixes, or when a delta review is needed after a push.
---

# Independent PR review

## The brief (give the reviewer all of this; it knows nothing else)
- PR number, branch, the exact 40-hex head SHA, base, and what the PR claims to fix.
- The rulings it implements (quote them) and the earlier blockers it must have fixed.
- Attacks to try in BOTH directions: what must now be caught, and what honest text must not be blocked.
- The bar. For pattern detectors: no regression against trunk; every agreed blocker fixed; no over-blocking of common
  honest flows. New misses that trunk also has are follow-ups, not blockers.
- Test integrity: no existing test weakened; an amendment must be labelled `Architect amendment (<ruling>, <date>)`.
- Runs: in fresh worktrees (`git -C ~/repos/Trainee worktree add ~/trainee-rv<N> <sha>`), one file at a time, no model
  calls, no pushes, comments or merges; remove the worktrees after.
- Output: verdict at the exact head; blockers with file:line and exact inputs; non-blocking notes; tests with counts;
  if APPROVE, exactly one ledger line:
  `<PR> <40-hex head> independent-review-<yyyymmdd> risk=<low|medium|high> note=<findings-with-hyphens>`.

## After the verdict
- APPROVE: merge with `scripts/release/merge-prs.sh` (`LEDGER_LINES=<file with the line>`).
- REJECT: send the blockers to the builder verbatim, with a ruling when the same kind of blocker has come back twice
  (change the structure, not the word list). Add the inputs as tests.
- A push after approval needs a delta review (reviewed head..new head) and a new ledger line.

## Common blockers seen in this repo
- A claim or fact credited that trunk refuses (D-007, D-024).
- Held-out eval text quoted in product code (`tests/architect/wo-059-heldout*`).
- A code-built line stripped by a model-claim detector.
