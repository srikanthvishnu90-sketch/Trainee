-- One-time backfill (owner decision 2026-12-04): open postings unseen for 14+ days (82,930 on the live project that day)
-- are marked inactive, not closed and not deleted. Run by the OWNER only, after 20261204120000_career_ingest_writes.sql is
-- live:  psql "$SUPABASE_DB_URL" -f scripts/launch/backfill-career-inactive.sql
-- The exact statement, in batches of 5,000 rows (each its own transaction; the loop stops when a batch marks none).
-- It is the same function the hourly job runs: career_postings_mark_inactive(5000), whose body is
--   update public.career_postings p set inactive_at = now() from (
--     select p.job_id from public.career_postings p left join public.career_postings_seen s on s.job_id = p.job_id
--     where p.closed_at is null and p.inactive_at is null and p.last_seen_at < now() - interval '14 days'
--       and coalesce(s.seen_at, p.last_seen_at) < now() - interval '14 days'
--     order by p.last_seen_at limit 5000 for update of p skip locked) c
--   where p.job_id = c.job_id;
-- Check first (read-only):
--   select count(*) from public.career_postings where closed_at is null and inactive_at is null and last_seen_at < now() - interval '14 days';
\set ON_ERROR_STOP on
select public.career_postings_mark_inactive(5000) as marked \gset
\echo batch :marked
select :marked > 0 as more \gset
\if :more
  \ir backfill-career-inactive.sql
\endif
