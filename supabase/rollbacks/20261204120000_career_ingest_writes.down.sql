-- Rollback of 20261204120000_career_ingest_writes.sql. Removes what the migration added
-- (career_postings_known was never changed). The career-ingest of this change falls back by itself once these functions are gone.
-- inactive_at is dropped: inactive postings become open-and-listed again, as before. Idempotent.
drop function if exists public.career_postings_mark_seen(text[], timestamptz);
drop function if exists public.career_postings_stale_for_board(text, text, timestamptz);
drop function if exists public.career_postings_mark_inactive(integer, timestamptz);
drop function if exists public.career_postings_purge_closed(integer, timestamptz);
drop function if exists public.career_postings_references();
drop function if exists public.career_cron_history_prune(interval);
drop table if exists public.career_postings_seen;
drop index if exists public.career_postings_open_unseen;
drop index if exists public.career_postings_closed_old;
drop function if exists public.career_postings_known_seen(text[]);
alter table public.career_postings drop column if exists inactive_at;
