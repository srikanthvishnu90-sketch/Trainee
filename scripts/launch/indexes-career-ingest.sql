-- The two indexes of 20261204120000_career_ingest_writes.sql, built without blocking writes (create index concurrently
-- cannot run inside a transaction, so they are not in the migration). Run by the OWNER, after that migration, with ingest
-- paused (select cron.unschedule ... the trainee-career-ingest lanes, or run between ticks):
--   psql "$SUPABASE_DB_URL" -X -v ON_ERROR_STOP=1 -f scripts/launch/indexes-career-ingest.sql
-- go-live runs it after the migrations; tests/db/run.sh runs it on the local database. Idempotent. A build that failed
-- part way leaves an INVALID index: drop it (drop index concurrently public.<name>) and run this again.
\set ON_ERROR_STOP on
-- the hourly inactive mark: open, active postings by last seen
create index concurrently if not exists career_postings_open_unseen on public.career_postings (last_seen_at) where closed_at is null and inactive_at is null;
-- the purge: closed postings by when they closed
create index concurrently if not exists career_postings_closed_old on public.career_postings (closed_at) where closed_at is not null;
