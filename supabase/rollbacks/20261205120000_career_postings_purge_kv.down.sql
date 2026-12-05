-- Rollback of 20261205120000_career_postings_purge_kv.sql: the purge as 20261204120000 made it (the per-row kv check).
drop function if exists public.career_postings_purge_sql();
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
