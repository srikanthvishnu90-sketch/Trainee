-- career-ingest writes (2026-12-04, after release 13c was rolled back twice at the smoke check on a database overloaded
-- by ingest). Measured on a local Postgres 16 with the real ingestBoards + supabasePostingsDb (3,000 postings, 30 boards,
-- descriptions 2-8 KB, a second read 7 hours later with ~2% changed): 3,000 rows rewritten for 75 real changes, 76% of
-- them not HOT, 14.6 MB of WAL. A career_postings row is ~2.5 KB inline (the description compresses but stays in the
-- row), so the 15% fill-factor room rarely holds another version: each last_seen_at touch copied the whole row and, not
-- HOT, wrote every index (the GIN search index included). Every read of a board (once per window) touched every
-- unchanged posting it listed. Additive and idempotent (applies cleanly twice); rollback:
-- supabase/rollbacks/20261204120000_career_ingest_writes.down.sql.
--   1. career_postings_seen: the cheap seen mark. One narrow row per posting (job_id, seen_at), fill factor 50, only its
--      primary key indexed: a mark is a HOT update of ~60 bytes. The ingest marks every unchanged posting it sees here;
--      the wide row's last_seen_at (read by the File's "Postings checked" stamp, the search judge) is moved only when it is
--      ROW_SEEN_DAYS (3) old, so it stays a real time the posting was seen, at most 3 days behind.
--   2. career_postings.inactive_at (owner, 2026-12-04): an open posting unseen for 14 days is inactive, not closed
--      ("closed" is a claim to the person, D-109 / D-024): search and alerts leave it out; the ingest clears it when it
--      sees the posting again. Nothing is deleted.
--   3. career_postings_mark_seen(ids, at): one statement per batch: the seen marks, plus the wide row only where it is
--      3 days old or inactive (inactive_at cleared).
--   4. career_postings_known_seen(ids): career_postings_known (unchanged) with last_seen_at the later of the row and its
--      seen mark, and inactive_at.
--   5. career_postings_stale_for_board(provider, board, before): the end of a pass read in parts, on the same later time.
--   6. career_postings_mark_inactive(limit): open postings unseen (row and mark) for 14 days, a batch at a time.
--   7. career_postings_purge_closed(limit): postings closed 30+ days that no table references by job_id, a batch at a time.
--   8. career_cron_history_prune(): pg_cron's run history older than 7 days.
-- Schedules for 6-8: scripts/launch/schedule-career-retention.sql (the owner runs it). The one-time backfill of 6:
-- scripts/launch/backfill-career-inactive.sql (the owner approves that exact statement).

-- 1. the seen mark
create table if not exists public.career_postings_seen (
  job_id text primary key,
  seen_at timestamptz not null
) with (fillfactor = 50);
alter table public.career_postings_seen enable row level security;
revoke all on public.career_postings_seen from public, anon, authenticated;
grant select, insert, update, delete on public.career_postings_seen to service_role;

-- 2. inactive, not closed
alter table public.career_postings add column if not exists inactive_at timestamptz;
create index if not exists career_postings_open_unseen on public.career_postings (last_seen_at) where closed_at is null and inactive_at is null;
create index if not exists career_postings_closed_old on public.career_postings (closed_at) where closed_at is not null;

-- 3. one statement per batch
create or replace function public.career_postings_mark_seen(p_ids text[], p_at timestamptz)
returns integer language plpgsql set search_path = pg_catalog, public as $$
declare n integer;
begin
  if coalesce(cardinality(p_ids), 0) > 1000 then
    raise exception 'career_postings_mark_seen: at most 1000 ids a call (got %)', cardinality(p_ids);
  end if;
  insert into public.career_postings_seen as s (job_id, seen_at)
    select distinct i, p_at from unnest(p_ids) i
  on conflict (job_id) do update set seen_at = excluded.seen_at where s.seen_at < excluded.seen_at;
  update public.career_postings p set last_seen_at = greatest(p.last_seen_at, p_at), inactive_at = null
    where p.job_id = any(p_ids) and (p.inactive_at is not null or p.last_seen_at < p_at - interval '3 days');
  get diagnostics n = row_count;
  return n; -- wide rows written
end $$;
revoke all on function public.career_postings_mark_seen(text[], timestamptz) from public, anon, authenticated;
grant execute on function public.career_postings_mark_seen(text[], timestamptz) to service_role;

-- 4. the rows a run compares, on the later seen time
create or replace function public.career_postings_known_seen(p_ids text[])
returns table (job_id text, provider text, board text, ats_id text, company text, title text, location text, url text,
  department text, posted_at timestamptz, remote text, role_family text, seniority_band text, apply_email text, pay text,
  first_seen_at timestamptz, last_seen_at timestamptz, closed_at timestamptz, description_sha text, inactive_at timestamptz)
language plpgsql stable set search_path = pg_catalog, public as $$
begin
  if coalesce(cardinality(p_ids), 0) > 1000 then
    raise exception 'career_postings_known_seen: at most 1000 ids a call (got %)', cardinality(p_ids);
  end if;
  return query
    select p.job_id, p.provider, p.board, p.ats_id, p.company, p.title, p.location, p.url, p.department, p.posted_at, p.remote,
      p.role_family, p.seniority_band, p.apply_email, p.pay, p.first_seen_at, greatest(p.last_seen_at, s.seen_at), p.closed_at,
      encode(sha256(convert_to(p.description, 'UTF8')), 'hex'), p.inactive_at
    from public.career_postings p left join public.career_postings_seen s on s.job_id = p.job_id
    where p.job_id = any(p_ids);
end $$;
revoke all on function public.career_postings_known_seen(text[]) from public, anon, authenticated;
grant execute on function public.career_postings_known_seen(text[]) to service_role;

-- 5. a pass read in parts: what no part saw
create or replace function public.career_postings_stale_for_board(p_provider text, p_board text, p_before timestamptz)
returns setof text language sql stable set search_path = pg_catalog, public as $$
  select p.job_id from public.career_postings p left join public.career_postings_seen s on s.job_id = p.job_id
  where p.provider = p_provider and p.board = p_board and p.closed_at is null and greatest(p.last_seen_at, s.seen_at) < p_before
  order by p.job_id
$$;
revoke all on function public.career_postings_stale_for_board(text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.career_postings_stale_for_board(text, text, timestamptz) to service_role;

-- 6. inactive at 14 days unseen, a batch at a time
create or replace function public.career_postings_mark_inactive(p_limit integer default 5000, p_now timestamptz default now())
returns integer language plpgsql set search_path = pg_catalog, public as $$
declare n integer;
begin
  with c as (
    select p.job_id from public.career_postings p left join public.career_postings_seen s on s.job_id = p.job_id
    where p.closed_at is null and p.inactive_at is null and p.last_seen_at < p_now - interval '14 days'
      and coalesce(s.seen_at, p.last_seen_at) < p_now - interval '14 days'
    order by p.last_seen_at limit least(greatest(p_limit, 1), 50000)
    for update of p skip locked)
  update public.career_postings p set inactive_at = p_now from c where p.job_id = c.job_id;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.career_postings_mark_inactive(integer, timestamptz) from public, anon, authenticated;
grant execute on function public.career_postings_mark_inactive(integer, timestamptz) to service_role;

-- 7. closed 30+ days and referenced by no table's job_id: deleted, a batch at a time
create or replace function public.career_postings_purge_closed(p_limit integer default 5000, p_now timestamptz default now())
returns integer language plpgsql set search_path = pg_catalog, public as $$
declare n integer; t record; refs text := '';
begin
  -- pg_catalog, not information_schema: every table counts, whatever the caller may read (one it may not read fails the
  -- call instead of being skipped).
  for t in select n.nspname as table_schema, c.relname as table_name from pg_catalog.pg_attribute a
           join pg_catalog.pg_class c on c.oid = a.attrelid join pg_catalog.pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public' and c.relkind in ('r', 'p') and a.attname = 'job_id' and a.atttypid = 'text'::regtype
             and not a.attisdropped and c.relname not in ('career_postings', 'career_postings_seen') loop
    refs := refs || format(' and not exists (select 1 from %I.%I r where r.job_id = p.job_id)', t.table_schema, t.table_name);
  end loop;
  execute format('with c as (select p.job_id from public.career_postings p where p.closed_at < $1 - interval ''30 days''%s
      order by p.closed_at limit $2 for update skip locked),
    d as (delete from public.career_postings p using c where p.job_id = c.job_id returning p.job_id),
    s as (delete from public.career_postings_seen s using d where s.job_id = d.job_id)
    select count(*) from d', refs) into n using p_now, least(greatest(p_limit, 1), 50000);
  return n;
end $$;
revoke all on function public.career_postings_purge_closed(integer, timestamptz) from public, anon, authenticated;
grant execute on function public.career_postings_purge_closed(integer, timestamptz) to service_role;

-- 8. pg_cron's history: 7 days
create or replace function public.career_cron_history_prune(p_keep interval default interval '7 days')
returns integer language plpgsql set search_path = pg_catalog, public as $$
declare n integer := 0;
begin
  if to_regclass('cron.job_run_details') is not null then
    execute 'delete from cron.job_run_details where end_time < now() - $1' using p_keep;
    get diagnostics n = row_count;
  end if;
  return n;
end $$;
revoke all on function public.career_cron_history_prune(interval) from public, anon, authenticated;
