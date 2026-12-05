-- career_postings_purge_closed, the chat kv check as one hash anti-join (review of #961, after merge). The check from
-- 20261204120000 ran a jsonpath search of every career_watch_kv row for each candidate posting (a nested loop: on the live
-- project's 2,727 kv rows, ~13.6M jsonpath checks per 5,000-row batch). Here the job_ids found at any depth of every kv
-- value are collected once per statement (a materialized CTE) and the candidates are filtered by `not exists` against
-- that set, so the planner hashes it. Same references, same result; still one bounded batch a call; still not scheduled.
-- The statement is built by career_postings_purge_sql() so tests/db can EXPLAIN it. Idempotent (create or replace).
-- Rollback: supabase/rollbacks/20261205120000_career_postings_purge_kv.down.sql (the 20261204120000 body back).

-- The purge statement ($1 the time, $2 the batch size), from the reviewed reference list.
create or replace function public.career_postings_purge_sql()
returns text language plpgsql stable set search_path = pg_catalog, public as $$
declare r record; refs text := ''; urls text := ''; kv text := '';
begin
  for r in select * from public.career_postings_references() where kind <> 'excluded' loop
    if to_regclass(format('public.%I', r.tbl)) is null then continue; end if; -- a table this project does not have yet
    refs := refs || case r.kind
      when 'id' then format(' and not exists (select 1 from public.%I x where x.%I = p.job_id)', r.tbl, r.col)
      when 'ids' then format(' and not exists (select 1 from public.%I x where p.job_id = any(x.%I))', r.tbl, r.col)
      -- a job_id at any depth (value.job.job_id, the email card's value.payload.job_id, any later shape): the set below
      when 'kv_job' then ''
      when 'outbox_key' then format(' and not exists (select 1 from public.%I x where x.%I = ''alert:'' || p.job_id)', r.tbl, r.col)
      when 'outbox_url' then ' and not exists (select 1 from linked l where l.u = p.url)'
      when 'url' then format(' and not exists (select 1 from public.%I x where x.%I = p.url)', r.tbl, r.col)
      when 'posting_key' then format(' and not exists (select 1 from public.%I x where x.%I = public.career_apply_posting_key(p.url))', r.tbl, r.col)
      else '' end;
    if r.kind = 'outbox_url' then
      urls := format('select m[1] as u from public.%I x, regexp_matches(x.%I, ''^ {2}(https://\S+)$'', ''gm'') m', r.tbl, r.col);
    elsif r.kind = 'kv_job' then
      kv := kv || case when kv = '' then '' else ' union all ' end
        || format('select v #>> ''{}'' as id from public.%I x, jsonb_path_query(x.%I, ''strict $.**.job_id'') v', r.tbl, r.col);
    end if;
  end loop;
  if urls = '' then urls := 'select null::text as u where false'; end if;
  if kv = '' then kv := 'select null::text as id where false'; end if;
  return format('with linked as materialized (%s),
    kvids as materialized (%s),
    c as (select p.job_id from public.career_postings p where p.closed_at < $1 - interval ''30 days''%s
      and not exists (select 1 from kvids k where k.id = p.job_id)
      order by p.closed_at limit $2 for update of p skip locked),
    d as (delete from public.career_postings p using c where p.job_id = c.job_id returning p.job_id),
    s as (delete from public.career_postings_seen s using d where s.job_id = d.job_id)
    select count(*) from d', urls, kv, refs);
end $$;
revoke all on function public.career_postings_purge_sql() from public, anon, authenticated;
grant execute on function public.career_postings_purge_sql() to service_role;

create or replace function public.career_postings_purge_closed(p_limit integer default 1000, p_now timestamptz default now())
returns integer language plpgsql set search_path = pg_catalog, public as $$
declare n integer;
begin
  execute public.career_postings_purge_sql() into n using p_now, least(greatest(p_limit, 1), 5000);
  return n;
end $$;
revoke all on function public.career_postings_purge_closed(integer, timestamptz) from public, anon, authenticated;
grant execute on function public.career_postings_purge_closed(integer, timestamptz) to service_role;
