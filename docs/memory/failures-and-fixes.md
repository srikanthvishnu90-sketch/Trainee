# Failures and fixes

What broke, why, and the rule it produced. Newest first. Eval-case root causes in depth live in
`evals/career/ROOT-CAUSES.md`; this file is the cross-cutting list.

## 2026-12-04: release tooling lived outside the repo and was partly lost
- **What:** the sitting, pack and merge scripts used for releases 12c to 13c lived in a session's scratch folder. When
  it was cleaned, three of them were gone; they were recovered only from the session transcript.
- **Fix:** they are versioned now in `scripts/release/`, with skills in `.claude/skills/` that name them.
- **Rule:** any script used twice for a release or a review goes into the repo the same day.

## 2026-12-04: MA14 (122-posting scale scenario) is not deterministic
- **What:** the slop harness scored MA14's clean run 10 and then 2.5 on the same commit; later the mass-apply runner
  did the same (10, 10, then 2.5 on a slower run). Every other mass-apply scenario matched exactly across three runs.
  The slop "same action" count also read 26, 26 and then 27 on the same code, under load.
- **Fix:** MA14 is reported but not gated in either runner (`scripts/evals/score.py` UNSTABLE). The baseline keeps the
  lower slop count (26), so the drift seen so far cannot fail a PR. A downward drift on a slow CI runner still could.
- **Rule:** before gating on an eval, run it at least twice on the same commit, once under load; only numbers that
  repeat can be a hard gate.

## 2026-11-30: production database saturated by job ingest; release 13c smoke failed and rolled back
- **What:** release 13c deployed, then smoke failed: the newest `career_proactive_runs` row was an error. The workflow
  rolled the functions back to 12c.
- **Why:** 32 ingest cron jobs (every 5 minutes) wrote `career_postings` (1.25M rows, 5.2 GB) so heavily that
  unrelated reads timed out ("read open questions: canceling statement due to statement timeout"), and new database
  logins timed out too. The proactive job had been failing intermittently since about 19:21 UTC, on 12c, before the
  release.
- **Fix attempted:** the owner chose to pause the ingest jobs (jobids 5 to 36) and redeploy. The redeploy failed smoke
  on the paused ingest schedule itself and rolled back to 12c again. 13c is not live (architecture.md).
- **Reporting mistake:** the architect told the owner 13c was live after the second attempt, having read "STEP 4/6
  deploy: OK" and "nothing was rolled back" (the go-live script's own line) but not the workflow's rollback step after
  it. Rule: a deploy is live only when the workflow run concludes success; read the run's conclusion, not a step.
- **Rule:** before a deploy, check that the live schedules are healthy (`career_proactive_runs`, `cron.job_run_details`);
  a smoke failure that predates the candidate is an incident, not a release defect. Open: the ingest write path needs
  batching and must stop re-touching unchanged postings.

## 2026-11-30: release 14 sitting fell below the bar (37, 37, 38, 36)
- **Why:** after today's slop fixes, a "Saved: X." sentence was never supported, so it was dropped, and the
  confirmation question "Is that right?" survived alone at the top of the reply. "I'd" was read as an employer name,
  which dropped every later sentence. The H022 skills mapping without "your" never reached the D-100 pair.
- **Fix:** #949. A bare confirmation stands only while its sentence stands; "I'd/I'm/I've/I'll" are never employers;
  saved facts are an echo-only unit; strict own-skill gate; exact question shapes for later messages.
- **Rule:** the first sitting recorded for a reply-code tree decides. Never sit a tree the reviewers have not finished.

## 2026-11-30: release 13b failed S3 on a comparable-baseline rule
- **Why:** #890 added a file to the reply-code list and changed the eval runner, so the deployed 12c sitting no longer
  matched any candidate's reply-code and eval-code trees.
- **Fix:** D-111, a one-time ruling bound to the deployed SHA, recorded in code and in DECISIONS.
- **Rule:** a change to `reply-code.ts` or the eval runner can strand the deployed baseline. Check S3 comparability
  before cutting a release.

## 2026-11-30: detector PRs looped through review (regex arms races)
- **What:** #940, #925 and #949 needed 12, 15 and 11 commits to pass review (`gh pr view <n> --json commits`). Each fix closed listed phrasings and
  opened new ones, or newly blocked honest text.
- **Fix:** structural rulings (judge per clause; negation scoped to its own clause; any later non-question cancels a
  credit; exact question shapes) plus a fixed acceptance bar: no regression against trunk, agreed blockers fixed, no
  over-blocking of common honest text.
- **Rule:** when a pattern detector keeps reopening, change the structure or the bar, not the word list.

## 2026-11-29: release 13 sitting fell below the bar (37, 37, 38, 37, 36)
- **Why:** H010, a real bug (the mock interview's next question repeated an asked opener), plus H022 judge drift.
- **Fix:** #905 (next question never repeats an asked topic; D-100 pair source explained to the judge).

## Process incidents
- **Machine overload starved a sitting** (load average up to 97). Rule: no full suites, load tests or Playwright sweeps
  while a sitting runs; agents run single test files, one at a time.
- **The sitting packer did not push a below-bar record.** Rule: every sitting is pushed to `ci/brain-eval` whatever
  its verdict.
- **A ledger push was rejected** ("stale info") because the ledger branch name was reused after its PR merged. Rule:
  use a fresh `owner-ledger/<release>-<pr>` branch per ledger run.
- **Two ledger runs collided** when one PR's CI failed and its line was in the shared list. Rule: a ledger run carries
  only the lines for PRs already merged.
- **A smoke 403** came from GitHub failing to download Deno, not from a test. Rule: read the failing step before
  treating a red check as a regression.
- **An agent killed test processes by name pattern**, which could match another session's runs. Rule: stop only
  processes you started (by PID or by your own temp directory).
- **A migration timestamp collided** with another branch's. Rule: check `supabase/migrations/` on trunk before naming
  a new migration.
- **A blunt reply finaliser broke exact-wording tests** (#975: splitting a first line over 160 characters, and dropping
  "Nothing was sent" by a word list on the person's text). Rule: a finaliser keys off the handler's result, not the
  person's words, and never re-breaks lines that architect tests pin.
- **The regress slop runner cannot run in a cloud session** whose network blocks esm.sh (it imports supabase-js from
  there at run time). Rule: run the mass-apply half and `scripts/evals/feel.ts` locally, and let CI run the full gate.
