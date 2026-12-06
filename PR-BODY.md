# F-024: Lever disability decline fill returns null

Lever's disability select renders its refusal as "I do not want to answer" (OFCCP CC-305 wording), but the portal helper's decline vocabulary only knew the WISH/DECLINE wordings, so the EEO decline fill returned null and the field silently stayed unset while its veteran and gender siblings filled fine. This package widens both decline predicates to the WANT verb family and adds a 10-test permanent guard that drives the real matcher. The guard passes 10/10 on this branch, and the helper still runs unchanged as a script (ready.json written, no-arg still exits 2).

## What changed
- `scripts/career/portal-browser-helper.cjs` — both decline predicates
  (`isDeclineText` and the widget drive's in-page copy) now match
  `do not (wish|want)` / `don t (wish|want)` / `dont (wish|want)`,
  keeping the two literals identical; test seam exports
  `matchOption` / `isDeclineText` added.
- `tests/career-eeo-disability-decline.test.cjs` (new) — 10-test guard:
  disability decline lands, veteran/gender parity, substantive Yes/No
  exact-match, no-refusal returns null, predicate hygiene, and the two
  predicates stay identical.
- `evidence/f-024.md` — source, root cause, verification, and port notes.

## Port notes (please read)
`integration/v2-candidate`'s helper predates the lane branch's
require-safety: it exited the process on `require` and exported
nothing, so the guard test could not run against it. Backported verbatim
from the lane branch (`muse/2026-10-22-fix-f024`): the three
`require.main === module` guards (dir check, Playwright-fatal check,
bottom loop) and the two seam exports. Script-mode behavior verified
unchanged (smoke test: ready.json written, `chromiumSandbox: true`;
no-arg still exits 2 with usage). No other v2-candidate content touched.

## Source
Uncommitted lane work in `~/workspace/fix-f024-wt`
(`muse/2026-10-22-fix-f024`, HEAD `c044c98eb`, already on origin),
packaged by the 2026-12-05 push sweep. No FAILURES.md entry or live
transcript for this F-024 exists in the workspace (see evidence file);
the root-cause record is commit `c044c98eb`'s message.

## Verification
- Guard test in the lane worktree: 10/10 pass.
- Guard test on this branch: 10/10 pass (`node --test
  tests/career-eeo-disability-decline.test.cjs`).
- `node --check` on the helper: clean.
