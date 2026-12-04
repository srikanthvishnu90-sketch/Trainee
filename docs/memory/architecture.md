# Architecture (map)

The full design is `docs/architect/ARCHITECTURE.md`. Its sections: 1 What we are building, 2 How we measure,
3 System (3.1 the brain: the model decides, code enforces; 3.2 jobs; 3.3 applying at volume; 3.4 training),
4 What stays, what goes, 5 Roadmap, 6 Archive. This file adds the operational facts a session needs quickly.

## The reply path
- Telegram, WhatsApp and iMessage arrive at `supabase/functions/trainee-inbound`, then `agent-chat`.
- The career brain (`supabase/functions/agent-chat/career_brain.ts`) writes a reply; the reply pipeline
  (`supabase/functions/_shared/agent/reply_pipeline.ts`) checks every sentence against evidence units and drops what
  nothing supports. Code-built lines (searches, cards, statuses) come from records, not from the model.
- `scripts/launch/reply-code.ts` lists the "reply code" paths. Any change to them needs a new S3 sitting.

## The release pipeline (deploy standard, `scripts/launch/deploy-standard.ts`)
1. A PR merges to `trunk` after CI and an independent review line in `docs/architect/approvals.txt` (S2).
2. A subscription sitting measures the candidate: 5 passes of the 38-case dev set, every pass at least 37/38 (S3,
   D-091). The first sitting recorded for a reply-code and eval-code tree decides; it is pushed to `ci/brain-eval`.
3. A release PR from a `release-cut/*` branch (pointing at a trunk SHA) merges into `release/production`, with an
   `owner-release-approval` ledger line.
4. `.github/workflows/deploy-production.yml` re-checks S1 to S4, waits at the `production` environment gate, then runs
   go-live: preflight, migrations (in file order), secrets, deploy, schedules, smoke.
5. A failed smoke rolls the functions back to the last good SHA automatically. Migrations are not rolled back.

## Live infrastructure facts (measured 2026-11-30 with `supabase db query --linked`: pg_stat_user_tables, pg_settings, pg_stat_statements)
- Supabase project `mrwngntwmnaqrqhupvlt`. `career_postings`: about 1.25 million rows, 5.2 GB. `job_run_details`
  (pg_cron history): about 790 MB. `max_connections` 60.
- pg_cron: `trainee-career-ingest` (jobid 5) plus 31 ingest lanes (jobids 6 to 36), every 5 minutes, staggered;
  `trainee-career-proactive`, `trainee-apply-sweep`, `trainee-career-send`, `trainee-deliver`, two cloud dispatchers.
- The ingest jobs' writes dominate database time (about 2.8 million posting-write calls in `pg_stat_statements`).
  Under that load, the proactive job's reads time out. See failures-and-fixes.md, 2026-11-30.

## Production state (2026-12-04)
- **Live functions: release 12c (`b862a7d7d`)**, the last successful deploy run (46227068209, 2026-11-29).
- `release/production` points at `7f16bfd69` (release 13c: 13b's code plus the D-111 deploy-check rule), but 13c is
  NOT live. Both attempts of its deploy run 46506271455 deployed, failed smoke, and rolled the functions back to 12c:
  attempt 1 on a statement timeout reading the schedules, attempt 2 on the paused ingest schedule. The migration attempt 1
  applied (`20261129120000`, tailoring; 186 marks against 12c's 185) stays applied; 12c's code runs on that schema.
- All 32 ingest cron jobs are paused (see open-questions.md).
