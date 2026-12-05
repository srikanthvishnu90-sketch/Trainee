-- Postings retention and pg_cron history (20261204120000_career_ingest_writes.sql). Run by the OWNER only, after that
-- migration is live:  psql "$SUPABASE_DB_URL" -f scripts/launch/schedule-career-retention.sql
-- Re-running replaces the jobs. Each call works a bounded batch (5,000 rows), so no statement holds the table for long.
--   hourly at :17   open postings unseen 14 days -> inactive (search and alerts leave them out; ingest clears it on sight)
--   Sundays 03:41   postings closed 30+ days that no table references by job_id -> deleted (20 batches at most)
--   Sundays 03:53   pg_cron's own run history older than 7 days -> deleted
\set ON_ERROR_STOP on
create extension if not exists pg_cron;
select cron.unschedule(j) from unnest(array['trainee-postings-inactive','trainee-postings-purge','trainee-cron-history']) j
  where exists (select 1 from cron.job where jobname = j);
select cron.schedule('trainee-postings-inactive', '17 * * * *', 'select public.career_postings_mark_inactive(5000)');
select cron.schedule('trainee-postings-purge', '41 3 * * 0', $job$
  do $$ begin for i in 1..20 loop exit when public.career_postings_purge_closed(5000) = 0; end loop; end $$
$job$);
select cron.schedule('trainee-cron-history', '53 3 * * 0', 'select public.career_cron_history_prune(interval ''7 days'')');
