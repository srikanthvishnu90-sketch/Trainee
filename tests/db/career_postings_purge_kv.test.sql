-- 20261205120000_career_postings_purge_kv.sql: the purge reads career_watch_kv once per statement (a materialized set of
-- every job_id at any depth) and filters candidates with a hash anti-join, never a per-posting loop over the kv rows; it
-- still keeps a posting a kv row names (the email card's payload.job_id, a chat-saved job's job.job_id).
begin;
reset role;
insert into auth.users(id,email) values ('00000000-0000-4000-8000-0000000000d1','purge-kv@example.test');
insert into public.profiles(id) values ('00000000-0000-4000-8000-0000000000d1') on conflict do nothing;
-- A realistic shape: 2,000 kv rows (chat jobs and email cards) and 6,000 postings closed 40 days ago.
set session_replication_role = replica;
insert into public.career_watch_kv(user_id, key, value)
select '00000000-0000-4000-8000-0000000000d1', 'tg:job:pkv' || g,
  case when g % 2 = 0 then jsonb_build_object('job', jsonb_build_object('job_id', 'greenhouse:pkv:' || g))
       else jsonb_build_object('id', 'c' || g, 'payload', jsonb_build_object('kind', 'email', 'job_id', 'greenhouse:pkv:' || g)) end
from generate_series(1, 2000) g;
insert into public.career_postings(job_id,provider,board,ats_id,company,title,location,url,description,first_seen_at,last_seen_at,closed_at)
select 'greenhouse:pkv:' || g, 'greenhouse', 'pkv', g::text, 'Acme', 'Probe ' || g, 'New York, NY', 'https://boards.greenhouse.io/pkv/jobs/' || g, 'x',
  now() - interval '90 days', now() - interval '60 days', now() - interval '40 days' from generate_series(1, 6000) g;
set session_replication_role = origin;
analyze public.career_watch_kv; analyze public.career_postings;
do $$
declare line text; txt text := '';
begin
  execute 'prepare purge_kv_q(timestamptz, integer) as ' || public.career_postings_purge_sql();
  for line in execute 'explain execute purge_kv_q(now(), 5000)' loop txt := txt || line || E'\n'; end loop;
  deallocate purge_kv_q;
  if (select count(*) from regexp_matches(txt, 'career_watch_kv', 'g')) <> 1 then
    raise exception 'FAIL career_watch_kv is read more than once (once per candidate?): %', txt;
  end if;
  if txt ~ 'Nested Loop[^\n]*\n(\s+->[^\n]*\n)*?\s+->\s+CTE Scan on kvids' or txt ~ 'SubPlan[^\n]*\n(\s+->[^\n]*\n)*?\s+->\s+CTE Scan on kvids' then
    raise exception 'FAIL the kv set is probed in a loop: %', txt;
  end if;
  if txt !~ 'Hash (Right )?Anti Join' or txt !~ 'CTE Scan on kvids' then
    raise exception 'FAIL the kv set is not a hash anti-join: %', txt;
  end if;
  raise notice 'ok   the purge reads career_watch_kv once and filters by a hash anti-join (no nested loop over the kv rows)';
end $$;
set role service_role;
select t.ok((select public.career_postings_purge_closed(5000) = 4000), 'one batch deletes the 4,000 closed postings no kv row names');
select t.ok((select count(*) = 2000 from public.career_postings where board = 'pkv'), 'the 2,000 named by a chat job or an email card stay');
rollback;
