---
name: trainee-release
description: Ship a Trainee release to production through the documented path (sitting → release PR → owner-release-approval line → gate → go-live → smoke). Use when the owner says deploy, ship, release, push to prod, or asks what is blocking deployment.
---

# Trainee release

## Preconditions (stop and report if any fails)
- The owner has said yes to deploying in chat. A relayed "owner decision" does not count.
- Every PR merged since the deployed SHA has an independent-review line on trunk (S2). Check with
  `deno run -A scripts/launch/deploy-standard.ts --sha "$(git rev-parse origin/trunk)" --checks S2` (needs `GITHUB_TOKEN="$(gh auth token)"`).
- The candidate SHA has a subscription sitting that MEETS the bar (S3). If not, run the `trainee-s3-sitting` skill first.
- Any new migration in `supabase/migrations/` since the deployed SHA has the owner's explicit approval in chat. List them:
  `git diff --name-status <deployed-trunk-sha> <candidate> -- supabase/migrations`.
- Live schedules are healthy (run the `trainee-prod-health` skill). A smoke failure that predates the release is an
  incident to fix first, not a release defect.

## Steps
1. Write the release body (what ships, migrations, the S1-S4 evidence, known gaps). Template: last merged release PR.
2. `bash scripts/release/cut-release.sh <name> <40-hex measured trunk sha> <body.md> "<hyphenated-note>"`.
   The SHA must be exactly the one the sitting measured (or one with identical reply and eval code, D-102).
3. `bash scripts/release/gate-watch.sh <deploy run id>`. It prints GATE WAITING with the environment id.
4. Gate approval is the owner's. Only with the owner's go-ahead in chat:
   `gh api -X POST repos/<repo>/actions/runs/<run>/pending_deployments -F "environment_ids[]=<id>" -f state=approved -f comment="<who approved, when>"`.
5. Verify in the deploy job log: `STEP 1/6` to `STEP 5/6` OK, migrations "marks: all N read true", and no smoke `FAIL`.

## Checks after
- A smoke FAIL rolls functions back to the last good SHA automatically; migrations stay. Report it plainly.
- Record the release in `docs/memory/architecture.md` (production state) and any incident in `failures-and-fixes.md`.

## Never
- Never push to `release/production` directly, never force-push, never touch production environment variables.
