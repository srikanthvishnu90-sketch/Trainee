-- 20261129130000 (D-108, owner 2026-11-29: "Yes, gather per batch"): the questions the apply VM finds while filling are gathered
-- per original batch into ONE preparation (one numbered ask, one card), not a batch of one per posting. A job no card approved is
-- asked at once, as before. Only the re-prepare trigger runs here: every other trigger on the table is set aside inside this
-- transaction, which rolls back.
begin;
reset role;
insert into auth.users(id,email) values ('00000000-0000-4000-8000-0000010800a1','gather-a@example.test');
insert into profiles(id) values ('00000000-0000-4000-8000-0000010800a1');
alter table career_apply_jobs disable trigger user;
alter table career_apply_jobs enable trigger career_apply_reprepare_on_needs_answers;
-- The card's own resume guard is set aside too (this test seeds cards directly; the cards are fixtures, not shown to anyone).
alter table career_apply_cards disable trigger career_apply_cards_resume_guard;
-- Four postings of one batch card (answered: the person said yes to all four), and one approved outside any card.
insert into career_apply_jobs(user_id,job_id,company,url,payload,payload_hash,approval_hash,state)
 select '00000000-0000-4000-8000-0000010800a1', 'lever:ga:'||n, 'GA Employer '||n, 'https://jobs.lever.co/ga/'||n,
  jsonb_build_object('job_id','lever:ga:'||n), md5('ga'||n)||md5('ga'||n), md5('ga'||n)||md5('ga'||n), 'queued' from generate_series(1,5) n;
insert into career_apply_cards(user_id,items,state,shown_at,answered_at)
 select '00000000-0000-4000-8000-0000010800a1', jsonb_agg(jsonb_build_object('n',n,'payload_hash',md5('ga'||n)||md5('ga'||n)) order by n), 'answered', now() - interval '1 hour', now() - interval '50 minutes'
 from generate_series(1,4) n;
create temp table card as select id from career_apply_cards where user_id='00000000-0000-4000-8000-0000010800a1';
create temp table reqs(n int);

-- Two of the batch's four end needs_answers while two are still being sent: nothing is asked yet; both wait, under the card.
update career_apply_jobs set state='not_submitted', reason='needs_answers' where job_id in ('lever:ga:1','lever:ga:2');
select t.ok((select count(*)=0 from career_apply_prepare_requests where user_id='00000000-0000-4000-8000-0000010800a1'),'two found questions, two still running: no preparation yet');
select t.ok((select count(*)=2 and bool_and(batch_key='card:'||(select id from card)) from career_apply_reprepare_pending where user_id='00000000-0000-4000-8000-0000010800a1'),'both wait under their batch card');
select t.ok((select count(*)=2 from career_apply_wanted where user_id='00000000-0000-4000-8000-0000010800a1' and state='waiting'),'both are back in the queue, as before');
-- A third ends needs_answers; the fourth is sent. With none of the batch still running, the last finish asks for all three at once.
update career_apply_jobs set state='not_submitted', reason='needs_answers' where job_id='lever:ga:3';
select t.ok((select count(*)=0 from career_apply_prepare_requests where user_id='00000000-0000-4000-8000-0000010800a1'),'one still running: still waiting');
update career_apply_jobs set state='submitted_unconfirmed' where job_id='lever:ga:4';
-- (a send is not a needs_answers finish: the batch is asked by the window flush, or by the next needs_answers finish)
select t.ok((select career_apply_reprepare_flush(now()) = 1),'none of the batch still running: the flush asks it now, before the window');
select t.ok((select count(*)=1 and bool_and(job_ids @> array['lever:ga:1','lever:ga:2','lever:ga:3'] and cardinality(job_ids)=3)
 from career_apply_prepare_requests where user_id='00000000-0000-4000-8000-0000010800a1'),'ONE preparation of the three, not three batches of one');
select t.ok((select count(*)=0 from career_apply_reprepare_pending where user_id='00000000-0000-4000-8000-0000010800a1'),'nothing left waiting');
select t.ok((select career_apply_reprepare_flush(now()) = 0),'a second flush asks nothing');

-- A job no card approved is its own batch: asked at once, as before (20261101130000).
update career_apply_jobs set state='not_submitted', reason='needs_answers' where job_id='lever:ga:5';
select t.ok((select count(*)=1 from career_apply_prepare_requests where user_id='00000000-0000-4000-8000-0000010800a1' and job_ids=array['lever:ga:5']),'outside a card: asked at once');
select t.ok((select count(*)=0 from career_apply_reprepare_pending where job_id='lever:ga:5'),'and never kept waiting');

-- The window: a batch whose first one has waited it is asked even while part of it is still running.
insert into career_apply_jobs(user_id,job_id,company,url,payload,payload_hash,approval_hash,state)
 select '00000000-0000-4000-8000-0000010800a1', 'lever:gw:'||n, 'GW Employer '||n, 'https://jobs.lever.co/gw/'||n,
  jsonb_build_object('job_id','lever:gw:'||n), md5('gw'||n)||md5('gw'||n), md5('gw'||n)||md5('gw'||n), 'queued' from generate_series(1,2) n;
insert into career_apply_cards(user_id,items,state,shown_at,answered_at)
 select '00000000-0000-4000-8000-0000010800a1', jsonb_agg(jsonb_build_object('n',n,'payload_hash',md5('gw'||n)||md5('gw'||n)) order by n), 'answered', now(), now()
 from generate_series(1,2) n;
update career_apply_jobs set state='not_submitted', reason='needs_answers' where job_id='lever:gw:1';
select t.ok((select career_apply_reprepare_flush(now()) = 0),'inside the window, one still running: not yet');
select t.ok((select career_apply_reprepare_flush(now() + interval '11 minutes') = 1),'after the window: asked, though one is still running');
select t.ok((select count(*)=1 from career_apply_prepare_requests where user_id='00000000-0000-4000-8000-0000010800a1' and job_ids=array['lever:gw:1']),'the waiting one is asked');
select t.must_fail($$select career_apply_reprepare_flush(now(), interval '2 days')$$,'invalid reprepare flush','a window over a day is refused');

-- Review of #902 (L1): a preparation request that fails keeps the batch's rows (its questions are not lost); the next flush asks
-- them. A batch whose postings were taken meanwhile (nothing_to_prepare) is dropped: nothing is left to ask.
insert into career_apply_jobs(user_id,job_id,company,url,payload,payload_hash,approval_hash,state)
 select '00000000-0000-4000-8000-0000010800a1', 'lever:gf:'||n, 'GF Employer '||n, 'https://jobs.lever.co/gf/'||n,
  jsonb_build_object('job_id','lever:gf:'||n), md5('gf'||n)||md5('gf'||n), md5('gf'||n)||md5('gf'||n), 'queued' from generate_series(1,3) n;
insert into career_apply_cards(user_id,items,state,shown_at,answered_at)
 select '00000000-0000-4000-8000-0000010800a1', jsonb_agg(jsonb_build_object('n',n,'payload_hash',md5('gf'||n)||md5('gf'||n)) order by n), 'answered', now(), now()
 from generate_series(1,2) n;
create function pg_temp.fail_prepare() returns trigger language plpgsql as $f$ begin raise exception 'simulated outage'; end $f$;
create trigger gather_fail before insert on career_apply_prepare_requests for each row execute function pg_temp.fail_prepare();
update career_apply_jobs set state='not_submitted', reason='needs_answers' where job_id in ('lever:gf:1','lever:gf:2');
select t.ok((select count(*)=2 from career_apply_reprepare_pending where job_id in ('lever:gf:1','lever:gf:2')),'the request failed: both are still waiting');
select t.ok((select career_apply_reprepare_flush(now() + interval '11 minutes') = 0),'a flush whose request fails asks nothing');
select t.ok((select count(*)=2 from career_apply_reprepare_pending where job_id in ('lever:gf:1','lever:gf:2')),'and keeps both rows');
select t.ok((select count(*)=0 from career_apply_prepare_requests where job_ids && array['lever:gf:1','lever:gf:2']),'no preparation was made');
drop trigger gather_fail on career_apply_prepare_requests;
select t.ok((select career_apply_reprepare_flush(now() + interval '11 minutes') = 1),'the next flush asks them');
select t.ok((select count(*)=1 from career_apply_prepare_requests where job_ids @> array['lever:gf:1','lever:gf:2'] and cardinality(job_ids)=2),'ONE preparation of both');
select t.ok((select count(*)=0 from career_apply_reprepare_pending where job_id in ('lever:gf:1','lever:gf:2')),'nothing left waiting');
-- Taken meanwhile: the posting is no longer waiting in the queue, so there is nothing to prepare and its row is dropped.
insert into career_apply_reprepare_pending(user_id,job_id,batch_key,first_at) values ('00000000-0000-4000-8000-0000010800a1','lever:gf:3','card:'||gen_random_uuid(),now() - interval '1 hour');
delete from career_apply_wanted where user_id='00000000-0000-4000-8000-0000010800a1' and posting_key='lever:gf:3';
select t.ok((select career_apply_reprepare_flush(now()) = 0),'nothing_to_prepare: nothing asked');
select t.ok((select count(*)=0 from career_apply_reprepare_pending where job_id='lever:gf:3'),'and its row dropped, nothing left to ask');

-- RLS on, the person reads nothing of the gather table; the flush is the service's.
select t.ok((select relrowsecurity from pg_class where relname='career_apply_reprepare_pending'),'RLS on the gather table');
set role authenticated;
select t.must_fail($$select * from career_apply_reprepare_pending$$,'permission denied','the person cannot read the gather table');
select t.must_fail($$select career_apply_reprepare_flush(now())$$,'permission denied','the flush is the service''s');
reset role;
rollback;
