-- career-ingest writes (20261204120000_career_ingest_writes.sql): an unchanged posting seen again writes only its narrow
-- seen mark, never its posting row (until that row's own last_seen_at is 3 days old); known and the end of a pass read the
-- later of the two times; an open posting unseen 14 days goes inactive (never closed), and seeing it again clears that;
-- only postings closed 30+ days that nothing references are deleted; pg_cron history keeps 7 days; service role only.
begin;
reset role;
set role service_role;
insert into public.career_postings(job_id,provider,board,ats_id,company,title,location,url,description,first_seen_at,last_seen_at,closed_at) values
  ('greenhouse:iwrites:1','greenhouse','iwrites','1','Acme','Data Analyst','New York, NY','https://boards.greenhouse.io/iwrites/jobs/1','SQL and dashboards.','2026-11-01T00:00:00Z','2026-12-01T00:00:00Z',null),
  ('greenhouse:iwrites:2','greenhouse','iwrites','2','Acme','Engineer','New York, NY','https://boards.greenhouse.io/iwrites/jobs/2','Python.','2026-11-01T00:00:00Z','2026-11-25T00:00:00Z',null),
  ('greenhouse:iwrites:3','greenhouse','iwrites','3','Acme','Designer','New York, NY','https://boards.greenhouse.io/iwrites/jobs/3','Figma.','2026-10-01T00:00:00Z','2026-11-01T00:00:00Z',null),
  ('greenhouse:iwrites:4','greenhouse','iwrites','4','Acme','Recruiter','New York, NY','https://boards.greenhouse.io/iwrites/jobs/4','Hiring.','2026-10-01T00:00:00Z','2026-10-20T00:00:00Z',null),
  ('greenhouse:iwrites:5','greenhouse','iwrites','5','Acme','Old Closed','New York, NY','https://boards.greenhouse.io/iwrites/jobs/5','Gone.','2026-09-01T00:00:00Z','2026-10-01T00:00:00Z','2026-10-02T00:00:00Z'),
  ('greenhouse:iwrites:6','greenhouse','iwrites','6','Acme','Old Closed Applied','New York, NY','https://boards.greenhouse.io/iwrites/jobs/6','Gone.','2026-09-01T00:00:00Z','2026-10-01T00:00:00Z','2026-10-02T00:00:00Z'),
  ('greenhouse:iwrites:7','greenhouse','iwrites','7','Acme','Recently Closed','New York, NY','https://boards.greenhouse.io/iwrites/jobs/7','Gone.','2026-09-01T00:00:00Z','2026-11-20T00:00:00Z','2026-11-21T00:00:00Z');
reset role;
-- A real referencing table: any public table with a text job_id keeps a closed posting (here an application to it).
insert into auth.users(id,email) values ('00000000-0000-4000-8000-0000000000c1','ingest-writes@example.test');
insert into public.profiles(id) values ('00000000-0000-4000-8000-0000000000c1') on conflict do nothing;
alter table public.career_apply_jobs disable trigger user;
insert into public.career_apply_jobs(user_id,job_id,company,url,payload,payload_hash,approval_hash,state,attempts) values
 ('00000000-0000-4000-8000-0000000000c1','greenhouse:iwrites:6','Acme','https://boards.greenhouse.io/iwrites/jobs/6','{}',repeat('c',64),repeat('c',64),'not_submitted',0);
alter table public.career_apply_jobs enable trigger user;
create temp table w_before as select job_id, xmin::text x, last_seen_at from public.career_postings;
grant select on w_before to service_role;
set role service_role;

-- 1. an unchanged posting seen again: the seen mark only; the posting row is not written
select t.ok((select public.career_postings_mark_seen(array['greenhouse:iwrites:1'], '2026-12-02T00:00:00Z') = 0), 'mark_seen: a posting row seen 1 day ago is not rewritten');
select t.ok((select p.xmin::text = b.x from public.career_postings p join w_before b using (job_id) where job_id = 'greenhouse:iwrites:1'), 'its posting row is untouched (same row version)');
select t.ok((select seen_at = '2026-12-02T00:00:00Z' from public.career_postings_seen where job_id = 'greenhouse:iwrites:1'), 'its seen mark holds the time');
select t.ok((select last_seen_at = '2026-12-02T00:00:00Z' from public.career_postings_known_seen(array['greenhouse:iwrites:1'])), 'known reads the later of the row and the mark');
select public.career_postings_mark_seen(array['greenhouse:iwrites:1'], '2026-12-01T12:00:00Z');
select t.ok((select seen_at = '2026-12-02T00:00:00Z' from public.career_postings_seen where job_id = 'greenhouse:iwrites:1'), 'a mark never moves back');
-- the row's own time is moved once it is 3 days old (the File's stamp stays a real time, at most 3 days behind)
select t.ok((select public.career_postings_mark_seen(array['greenhouse:iwrites:2'], '2026-12-02T00:00:00Z') = 1), 'mark_seen: a row last seen 7 days ago is rewritten');
select t.ok((select last_seen_at = '2026-12-02T00:00:00Z' from public.career_postings where job_id = 'greenhouse:iwrites:2'), 'with the new time');
select t.must_fail($$select public.career_postings_mark_seen(array(select 'x' || g from generate_series(1, 1001) g), now())$$, 'at most 1000 ids', 'mark_seen refuses more than 1,000 ids a call');

-- 2. the end of a pass read in parts closes on the later time
select t.ok((select array_agg(x order by x) = array['greenhouse:iwrites:3','greenhouse:iwrites:4'] from public.career_postings_stale_for_board('greenhouse','iwrites','2026-11-30T00:00:00Z') x), 'stale_for_board: open postings seen (row or mark) before the time');

-- 3. inactive at 14 days unseen; never closed; seen again clears it
select t.ok((select public.career_postings_mark_inactive(1, '2026-12-04T00:00:00Z') = 1), 'mark_inactive works a batch at a time');
select t.ok((select public.career_postings_mark_inactive(5000, '2026-12-04T00:00:00Z') = 1), 'and the next batch takes the rest');
select t.ok((select array_agg(job_id order by job_id) = array['greenhouse:iwrites:3','greenhouse:iwrites:4'] from public.career_postings where inactive_at is not null), 'exactly the open postings unseen 14 days are inactive');
select t.ok((select bool_and(closed_at is null) from public.career_postings where inactive_at is not null), 'inactive is not closed');
insert into public.career_postings_seen(job_id, seen_at) values ('greenhouse:iwrites:2', '2026-12-03T00:00:00Z') on conflict (job_id) do update set seen_at = excluded.seen_at;
select t.ok((select public.career_postings_mark_inactive(5000, '2026-12-04T00:00:00Z') = 0), 'a recent seen mark keeps a posting active');
select t.ok((select inactive_at is not null from public.career_postings_known_seen(array['greenhouse:iwrites:3'])), 'known returns inactive_at');
select public.career_postings_mark_seen(array['greenhouse:iwrites:3'], '2026-12-04T01:00:00Z');
select t.ok((select inactive_at is null and last_seen_at = '2026-12-04T01:00:00Z' from public.career_postings where job_id = 'greenhouse:iwrites:3'), 'seen again: active again, its row time moved');

-- 4. deletion: closed 30+ days and referenced by nothing (review of #961, B1: every kind of reference on the reviewed list)
-- 4a. the list covers the schema: every column, in any schema, whose name says it holds a posting (job_id, job_ids, posting_*) and
-- every key column a job alert's key (alert:<job_id>) can sit in is on career_postings_references(), as a reference or
-- excluded with a reason. A new one fails here until it is reviewed and listed.
reset role;
select t.ok((select coalesce(string_agg(c.relname || '.' || a.attname, ', '), '') = '' from pg_attribute a
  join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
  where n.nspname not in ('pg_catalog', 'information_schema') and n.nspname !~ '^pg_(toast|temp)' and c.relkind in ('r', 'p') and a.attnum > 0 and not a.attisdropped
    and (a.attname ~ '(^|_)job_ids?$' or a.attname ~ '^posting_(key|url|job_id|hash|id|ids)$'
         or (a.attname = 'key' and exists (select 1 from pg_constraint k where k.conrelid = c.oid and k.contype = 'c' and pg_get_constraintdef(k.oid) ~ 'alert')))
    and not exists (select 1 from public.career_postings_references() r
      where r.tbl = case when n.nspname = 'public' then c.relname else n.nspname || '.' || c.relname end and r.col = a.attname)),
  'every column in any schema that can hold a posting reference is on the reviewed list');
select t.ok((select count(*) = 0 from public.career_postings_references() r, lateral (select case when r.tbl like '%.%' then r.tbl else 'public.' || r.tbl end q) x
  where to_regclass(x.q) is not null
  and not exists (select 1 from pg_attribute a where a.attrelid = x.q::regclass and a.attname = r.col and not a.attisdropped)),
  'every listed column exists (no stale entry)');
select t.ok((select count(*) = 0 from public.career_postings_references() where kind <> 'excluded' and kind not in ('id','ids','kv_job','outbox_key','outbox_url','url','posting_key')), 'every listed kind is one the purge checks');
-- 4b. probes: a closed posting referenced in each way the review found survives; an unreferenced one goes.
set session_replication_role = replica; -- the probe rows only: no foreign keys or triggers in the way
insert into public.career_postings(job_id,provider,board,ats_id,company,title,location,url,description,first_seen_at,last_seen_at,closed_at)
select 'greenhouse:iwrites:' || g, 'greenhouse', 'iwrites', g::text, 'Acme', 'Probe ' || g, 'New York, NY', 'https://boards.greenhouse.io/iwrites/jobs/' || g, 'x',
  '2026-09-01T00:00:00Z', '2026-10-01T00:00:00Z', '2026-10-02T00:00:00Z' from generate_series(8, 15) g;
insert into public.career_apply_prepare_requests(user_id, job_ids, hosts) values ('00000000-0000-4000-8000-0000000000c1', array['greenhouse:iwrites:8'], array['boards.greenhouse.io']);
insert into public.career_apply_questions(user_id, key, kind, label, type, job_ids) values ('00000000-0000-4000-8000-0000000000c1', 'fact:iwrites_probe', 'fact', 'Probe', 'text', array['greenhouse:iwrites:9']);
insert into public.career_watch_kv(user_id, key, value) values ('00000000-0000-4000-8000-0000000000c1', 'tg:saved:iwrites10', '{"job":{"job_id":"greenhouse:iwrites:10"}}'),
  ('00000000-0000-4000-8000-0000000000c1', 'tg:job:iwrites14', '{"job":{"job_id":"greenhouse:iwrites:14"},"shownAs":"text"}'),
  -- the email apply card (career_apply_email.ts): the posting at value.payload.job_id (re-review of #961)
  ('00000000-0000-4000-8000-0000000000c1', 'career:email-card', '{"id":"c1","payload":{"kind":"email","job_id":"greenhouse:iwrites:15","url":"https://boards.greenhouse.io/iwrites/jobs/15"},"state":"shown"}');
insert into public.career_outbox(user_id, key, kind, text, deliver_at) values
  ('00000000-0000-4000-8000-0000000000c1', 'alert:greenhouse:iwrites:11', 'alert', 'A new role.', '2026-12-01T00:00:00Z'),
  ('00000000-0000-4000-8000-0000000000c1', 'report:iwrites-probe', 'report', E'Your roles today:\n1. Probe 12\n  https://boards.greenhouse.io/iwrites/jobs/12\n', '2026-12-01T00:00:00Z');
set session_replication_role = origin;
set role service_role;
select t.ok((select public.career_postings_purge_closed(1, '2026-12-04T00:00:00Z') = 1), 'purge: one bounded batch a call');
select t.ok((select public.career_postings_purge_closed(5000, '2026-12-04T00:00:00Z') = 1), 'purge: the next call takes the rest');
select t.ok((select public.career_postings_purge_closed(5000, '2026-12-04T00:00:00Z') = 0), 'purge: then nothing is left to delete');
select t.ok((select array_agg(job_id order by job_id) = array['greenhouse:iwrites:1','greenhouse:iwrites:10','greenhouse:iwrites:11','greenhouse:iwrites:12','greenhouse:iwrites:14','greenhouse:iwrites:15','greenhouse:iwrites:2','greenhouse:iwrites:3','greenhouse:iwrites:4','greenhouse:iwrites:6','greenhouse:iwrites:7','greenhouse:iwrites:8','greenhouse:iwrites:9'] from public.career_postings where board = 'iwrites'),
  'only the old closed postings nothing references are gone (5, 13); applied (6), recent (7), prepare request (8), question (9), saved (10), shown (14), email card (15), alert (11) and report link (12) stay');
select t.ok((select count(*) = 0 from public.career_postings where inactive_at is not null and closed_at is not null), 'no open posting is deleted or closed by retention');

-- 5. pg_cron history: a no-op where pg_cron is absent
select t.ok((select public.career_cron_history_prune() >= 0), 'cron history prune runs (keeps 7 days)');

-- 6. the two indexes (built concurrently by scripts/launch/indexes-career-ingest.sql, not the migration)
reset role;
select t.ok((select count(*) = 2 from pg_index i join pg_class c on c.oid = i.indexrelid where c.relname in ('career_postings_open_unseen','career_postings_closed_old') and i.indisvalid), 'both indexes exist and are valid');
-- 7. service role only
reset role;
select t.ok((select bool_and(not has_function_privilege('authenticated', f, 'execute') and not has_function_privilege('anon', f, 'execute'))
  from unnest(array['public.career_postings_mark_seen(text[],timestamptz)','public.career_postings_known_seen(text[])','public.career_postings_stale_for_board(text,text,timestamptz)',
    'public.career_postings_mark_inactive(integer,timestamptz)','public.career_postings_purge_closed(integer,timestamptz)','public.career_postings_references()','public.career_cron_history_prune(interval)']) f),
  'no signed-in person or anon can run the ingest and retention functions');
select t.ok((select not has_table_privilege('authenticated', 'public.career_postings_seen', 'select')), 'the seen marks are not readable by a signed-in person');
select t.ok((select has_table_privilege('authenticated', 'public.career_postings', 'select')), 'postings stay readable as before (RLS unchanged)');
rollback;
