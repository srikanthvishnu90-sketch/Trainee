---
name: trainee-telegram-flows
description: Run Trainee's end-to-end chat flows locally (Telegram acceptance and the flow-* architect tests on a real local Postgres, with Playwright where needed). Use to prove a change to chat, apply, or mass-apply flows works end to end before review or release.
---

# Telegram and end-to-end flows (local)

## Setup (macOS, this machine)
```bash
export PGBIN=/opt/homebrew/opt/postgresql@16/bin
export TMPDIR=/tmp/flows-$$ && mkdir -p "$TMPDIR"     # your own temp dir: clean up only what you started
env -u ANTHROPIC_API_KEY -u ANTHROPIC_AUTH_TOKEN ...  # flows make no model calls; keep keys out anyway
```
Playwright flows also need `UPMORE_PLAYWRIGHT_PATH` (and `UPMORE_CHROMIUM_PATH` for some); see `docs/launch/CLOUD-WORKER.md`.

## Commands (one file at a time)
- Telegram acceptance (S4 in the deploy standard): `deno test -A --no-check tests/architect/telegram-acceptance.test.ts`
- Mass apply over Telegram: `deno test -A --no-check tests/architect/flow-mass-apply-telegram.test.ts`
- Apply from chat / many / hosted: `tests/architect/flow-apply-from-chat.test.ts`, `flow-apply-many.test.ts`, `flow-hosted-apply.test.ts`
- Whole journeys (50 seeded journeys per slice, 8 slices in CI = 400; invariants after each step): `tests/architect/journeys-r2-*.test.ts`
- Integrated: `tests/architect/flow-integrated.test.ts`

## Checks
- Step counts and run times show the flow really ran (a skipped flow finishes in milliseconds with 0 steps).
- Compare any failure against trunk in a separate worktree before calling it a regression; several flows
  (flow-telegram-e2e, direct-answers Q06) fail on trunk too.
- Journey invariant I5 ("a broken reply") means `undefined`, `null`, `NaN` or `[object Object]` appeared in a reply; the
  log shows only the first 200 characters.

## Cleanup
- Stop only the Postgres instances under your own `$TMPDIR`. Never kill processes by a broad name pattern.
