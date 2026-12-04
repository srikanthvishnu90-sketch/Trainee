---
name: trainee-prod-health
description: Read-only health check and incident triage for Trainee production (Supabase project, pg_cron schedules, database load, deploy-run logs, smoke failures). Use when a deploy's smoke fails, a scheduled job errors, replies are slow, or before cutting a release.
---

# Production health (read-only)

Everything here only reads. Changing a schedule, data, or compute size is the owner's call in chat.

## Commands (Supabase CLI, linked to project `mrwngntwmnaqrqhupvlt`; retry on "connection timeout")
```bash
supabase db query --linked -o table "<sql>"
```
- Latest runs of each job:
  - `select run_at, left(coalesce(error,''),120) from public.career_proactive_runs order by run_at desc limit 12`
  - `select start_time, status, left(return_message,120) from cron.job_run_details where jobid=<id> order by start_time desc limit 10`
- Schedules: `select jobid, jobname, schedule, active from cron.job order by jobid`
- Load: `select count(*) conns, (select setting from pg_settings where name='max_connections') from pg_stat_activity`
- What is eating the database: `select calls, round(mean_exec_time) ms, round(total_exec_time/1000) s, left(query,110) from extensions.pg_stat_statements order by total_exec_time desc limit 8`
- Biggest tables: `select relname, pg_size_pretty(pg_total_relation_size(relid)) from pg_stat_user_tables order by pg_total_relation_size(relid) desc limit 8`

## Deploy-run triage
```bash
gh run view <run> -R srikanthvishnu90-sketch/Trainee --json jobs --jq '.jobs[]|.name+": "+.conclusion'
gh api repos/srikanthvishnu90-sketch/Trainee/actions/jobs/<job>/logs | grep -E "^STEP|PASS|FAIL|roll"
```
- Read the failing step's text before calling it a regression (a "403" can be GitHub failing to download Deno).
- A smoke FAIL on a row older than the deploy means production was already failing.

## Known incident pattern (2026-11-30)
Ingest's writes to `career_postings` (1.25M rows) saturated the database; the proactive job's reads timed out and
new logins failed. Mitigation, with owner approval only: `select cron.alter_job(<id>, active := false)` for the ingest
jobs; save their ids first so they can be restored with `active := true`.
