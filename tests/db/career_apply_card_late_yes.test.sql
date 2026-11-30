-- 20261129140000 (D-109, owner 2026-11-29: "Yes, up to 24 hours if unchanged"): a yes to an application card counts up to 24
-- hours after the card was shown; after the first 10 minutes, only while every application on it is exactly the one shown
-- (payload hash, still ready or shown) and no posting on it is closed on record. Anything changed: card_stale, nothing approved.
begin;
reset role;
insert into auth.users(id,email) values('00000000-0000-4000-8000-0000000109a1','lateyes-w@example.test');
insert into profiles(id) select id from auth.users where email like 'lateyes-%@example.test';
-- The card's resume guard is set aside inside this transaction (the cards here are seeded directly as fixtures); the yes then
-- answers each item as usual, and an item whose enqueue is refused (no resume on file) is recorded by its own result.
alter table career_apply_cards disable trigger career_apply_cards_resume_guard;
-- The prepared applications are fixtures too (their resume rules are tested in their own files): their triggers are set aside here.
alter table career_apply_prepared disable trigger user;
insert into career_apply_prepared(user_id,job_id,company,url,payload,payload_hash,card_lines,state)
 select '00000000-0000-4000-8000-0000000109a1', 'lever:ly:'||n, 'LY Employer '||n, 'https://jobs.lever.co/ly/'||n, jsonb_build_object('n',n),
  md5('ly'||n)||md5('ly'||n), array['LY Employer '||n], 'shown' from generate_series(1,3) n;
insert into career_postings(job_id, provider, board, url, company, title, first_seen_at, last_seen_at)
 select 'lever:ly:'||n, 'lever', 'ly', 'https://jobs.lever.co/ly/'||n, 'LY Employer '||n, 'Operations Associate', now() - interval '2 days', now() from generate_series(1,3) n
 on conflict do nothing;
create temp table c as with p as (select id, row_number() over (order by job_id) n, payload_hash from career_apply_prepared where user_id='00000000-0000-4000-8000-0000000109a1')
 select gen_random_uuid() id, jsonb_agg(jsonb_build_object('n',n,'prepared_id',id,'payload_hash',payload_hash) order by n) items from p;
insert into career_apply_cards(id,user_id,items,state,shown_at) select id,'00000000-0000-4000-8000-0000000109a1',items,'open',now() - interval '3 hours' from c;

-- A no is still taken at any time; it is a yes that the window binds. A late yes to an unchanged card is not refused as stale.
select t.ok((select prosrc like '%interval ''10 minutes''%' and prosrc like '%closed_at is not null%' and prosrc like '%card_stale%' from pg_proc where proname='career_apply_card_answer_for'),'the late-yes rule is in place');
-- Changed: one application's payload hash differs from the card's.
update career_apply_prepared set payload_hash = md5('changed')||md5('changed') where job_id='lever:ly:2' and user_id='00000000-0000-4000-8000-0000000109a1';
select t.must_fail($$select career_apply_card_answer_for('00000000-0000-4000-8000-0000000109a1',(select id from c),array[1,2,3],now())$$,'card_stale','three hours late, one application changed: nothing approved');
select t.ok((select state='open' from career_apply_cards where id=(select id from c)),'the refused yes answered nothing');
update career_apply_prepared set payload_hash = md5('ly2')||md5('ly2') where job_id='lever:ly:2' and user_id='00000000-0000-4000-8000-0000000109a1';
-- Changed: a posting on the card closed.
update career_postings set closed_at = now() where job_id='lever:ly:3';
select t.must_fail($$select career_apply_card_answer_for('00000000-0000-4000-8000-0000000109a1',(select id from c),array[1],now())$$,'card_stale','three hours late, a posting on it closed: nothing approved, even for the others');
update career_postings set closed_at = null where job_id='lever:ly:3';
-- Unchanged, three hours late: the yes is taken (each item then goes by its own payload hash, as before).
create temp table ans as select career_apply_card_answer_for('00000000-0000-4000-8000-0000000109a1',(select id from c),array[1,2,3],now()) a;
select t.ok((select jsonb_array_length(a)=3 from ans),'three hours late, nothing changed: the yes answers the card');
select t.ok((select state='answered' from career_apply_cards where id=(select id from c)),'the card is answered once');
-- More than 24 hours: expired, whatever changed.
insert into career_apply_cards(user_id,items,state,shown_at) select '00000000-0000-4000-8000-0000000109a1',items,'open',now() - interval '25 hours' from c;
select t.must_fail($$select career_apply_card_answer_for('00000000-0000-4000-8000-0000000109a1',(select id from career_apply_cards where user_id='00000000-0000-4000-8000-0000000109a1' and state='open'),array[1],now())$$,'card_expired','after 24 hours: expired');
-- Within 10 minutes the rule is the old one: a changed item is refused by name, the rest go on (no card_stale).
update career_apply_prepared set state='shown' where user_id='00000000-0000-4000-8000-0000000109a1';
insert into career_apply_cards(user_id,items,state,shown_at) select '00000000-0000-4000-8000-0000000109a1',items,'open',now() - interval '2 minutes' from c;
update career_apply_prepared set payload_hash = md5('changed')||md5('changed') where job_id='lever:ly:2' and user_id='00000000-0000-4000-8000-0000000109a1';
create temp table fresh as select career_apply_card_answer_for('00000000-0000-4000-8000-0000000109a1',(select id from career_apply_cards where user_id='00000000-0000-4000-8000-0000000109a1' and state='open' and shown_at > now() - interval '5 minutes'),array[1,2,3],now()) a;
select t.ok((select (e->>'result')='changed' from fresh, jsonb_array_elements(a) e where (e->>'n')::int=2),'a fresh card: the changed one is refused by name, as before');
rollback;
