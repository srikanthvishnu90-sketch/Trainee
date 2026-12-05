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
--   7. career_postings_purge_closed(limit): postings closed 30+ days that nothing references (career_postings_references(),
--      the reviewed list), one bounded batch a call. Not scheduled yet (review of #961).
--   8. career_cron_history_prune(): pg_cron's run history older than 7 days.
-- Schedules for 6 and 8 (7 waits for review): scripts/launch/schedule-career-retention.sql (the owner runs it). The one-time backfill of 6:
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
-- A short lock wait: the add column needs a brief exclusive lock on career_postings; behind a long ingest statement it
-- fails fast (rerun it) instead of queueing every reader behind it. Its two indexes are built concurrently, outside this
-- transaction: scripts/launch/indexes-career-ingest.sql (go-live runs it after the migrations; tests/db/run.sh too).
set lock_timeout = '3s';
alter table public.career_postings add column if not exists inactive_at timestamptz;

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

-- 7. closed 30+ days and referenced by nothing: deleted, one bounded batch a call (review of #961, B1)
-- Every place a posting is referenced, by kind, listed and reviewed here; tests/db/career_ingest_writes.test.sql fails when
-- a public column whose name says it holds a posting (job_id, job_ids, posting_*) is neither on this list nor excluded with
-- a reason, and probes each kind with a row that must survive the purge.
--   id           a text column holding the posting's job_id
--   ids          a text[] column holding job_ids
--   kv_job       a job_id at any depth of career_watch_kv.value, any key (tg:job:/tg:saved: value.job.job_id; the email
--                apply card, career:email-card, value.payload.job_id; re-review of #961)
--   outbox_key   career_outbox.key = 'alert:' || job_id
--   outbox_url   a posting URL on its own line in career_outbox.text (a report's links, channel_store.ts freshText)
--   url          a text column holding the posting's URL
--   posting_key  a text column holding career_apply_posting_key(url)
--   excluded     not a posting reference (the reason says why)
create or replace function public.career_postings_references()
returns table (tbl text, col text, kind text, reason text) language sql immutable set search_path = pg_catalog, public as $$
  values
    ('career_apply_jobs', 'job_id', 'id', 'an application to the posting'),
    ('career_apply_batch_approvals', 'job_id', 'id', 'an approval for the posting'),
    ('career_apply_prepared', 'job_id', 'id', 'a prepared application'),
    ('career_apply_reprepare_pending', 'job_id', 'id', 'a pending re-preparation'),
    ('career_apply_cloud_resumes', 'posting_job_id', 'id', 'a hosted resume for the posting'),
    ('career_apply_posting_resume_map', 'posting_job_id', 'id', 'the resume chosen for the posting'),
    ('career_apply_prepare_attempts', 'posting_job_id', 'id', 'a preparation attempt'),
    ('career_material_versions', 'role_job_id', 'id', 'materials made for the role'),
    ('career_apply_prepare_requests', 'job_ids', 'ids', 'a preparation request'),
    ('career_apply_questions', 'job_ids', 'ids', 'a question asked for these postings'),
    ('career_watch_kv', 'value', 'kv_job', 'a job shown or saved in chat (tg:job:, tg:saved:), the email apply card'),
    ('career_outbox', 'key', 'outbox_key', 'a queued or sent job alert (alert:<job_id>)'),
    ('career_outbox', 'text', 'outbox_url', 'a report listing the posting''s link'),
    ('extension_submission_reports', 'posting_url', 'url', 'an extension report for the posting'),
    ('extension_submission_reports', 'posting_key', 'posting_key', 'an extension report for the posting'),
    ('career_apply_wanted', 'posting_key', 'posting_key', 'the person wants this posting'),
    ('career_postings', 'job_id', 'excluded', 'the posting itself'),
    ('career_postings_seen', 'job_id', 'excluded', 'its seen mark (deleted with it)'),
    ('career_apply_cloud_events', 'job_id', 'excluded', 'uuid: an application id, not a posting'),
    ('career_apply_cloud_text_claims', 'job_id', 'excluded', 'uuid: an application id, not a posting'),
    ('career_provider_waiters', 'job_id', 'excluded', 'bigint: a provider job, not a posting'),
    ('career_apply_prepare_attempts', 'engine_job_id', 'excluded', 'the preparation engine''s own job id'),
    ('career_apply_erased', 'posting_hash', 'excluded', 'a one-way hash kept after an erase'),
    ('career_kb_postings', 'posting_key', 'excluded', 'the knowledge-base corpus, its own table'),
    ('career_reminder_outbox', 'payload', 'excluded', 'chat reminders: no posting in them'),
    ('career_message_approval_private.bound_approvals', 'job_id', 'excluded', 'test-only approval binding, expires in 24 hours')
$$;
revoke all on function public.career_postings_references() from public, anon, authenticated;
grant execute on function public.career_postings_references() to service_role;

create or replace function public.career_postings_purge_closed(p_limit integer default 1000, p_now timestamptz default now())
returns integer language plpgsql set search_path = pg_catalog, public as $$
declare n integer; r record; refs text := ''; urls text := '';
begin
  for r in select * from public.career_postings_references() where kind <> 'excluded' loop
    if to_regclass(format('public.%I', r.tbl)) is null then continue; end if; -- a table this project does not have yet
    refs := refs || case r.kind
      when 'id' then format(' and not exists (select 1 from public.%I x where x.%I = p.job_id)', r.tbl, r.col)
      when 'ids' then format(' and not exists (select 1 from public.%I x where p.job_id = any(x.%I))', r.tbl, r.col)
      -- a job_id at any depth (value.job.job_id, the email card's value.payload.job_id, and any later shape)
      when 'kv_job' then format(' and not exists (select 1 from public.%I x where jsonb_path_exists(x.%I, ''strict $.**.job_id ? (@ == $id)'', jsonb_build_object(''id'', p.job_id)))', r.tbl, r.col)
      when 'outbox_key' then format(' and not exists (select 1 from public.%I x where x.%I = ''alert:'' || p.job_id)', r.tbl, r.col)
      when 'outbox_url' then ' and not exists (select 1 from linked l where l.u = p.url)'
      when 'url' then format(' and not exists (select 1 from public.%I x where x.%I = p.url)', r.tbl, r.col)
      when 'posting_key' then format(' and not exists (select 1 from public.%I x where x.%I = public.career_apply_posting_key(p.url))', r.tbl, r.col)
      else '' end;
    if r.kind = 'outbox_url' then
      urls := format('select m[1] as u from public.%I x, regexp_matches(x.%I, ''^ {2}(https://\S+)$'', ''gm'') m', r.tbl, r.col);
    end if;
  end loop;
  if urls = '' then urls := 'select null::text as u where false'; end if;
  execute format('with linked as materialized (%s),
    c as (select p.job_id from public.career_postings p where p.closed_at < $1 - interval ''30 days''%s
      order by p.closed_at limit $2 for update of p skip locked),
    d as (delete from public.career_postings p using c where p.job_id = c.job_id returning p.job_id),
    s as (delete from public.career_postings_seen s using d where s.job_id = d.job_id)
    select count(*) from d', urls, refs) into n using p_now, least(greatest(p_limit, 1), 5000);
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
