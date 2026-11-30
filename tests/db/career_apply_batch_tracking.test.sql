-- 20261129150000 (D-107 batch tracking): a card carries what its digest said and whether it is still tracked; the backfill closes
-- only cards the old 7-day reader had already left; the owner reads the new columns as the rest; nothing else changes.
begin;
reset role;
select t.ok((select count(*)=2 from information_schema.columns where table_schema='public' and table_name='career_apply_cards' and column_name in ('closeout_seen','closeout_done_at')),'both columns are there');
select t.ok((select relrowsecurity from pg_class where relname='career_apply_cards'),'RLS still on');
insert into auth.users(id,email) values('00000000-0000-4000-8000-0000010700a1','track-a@example.test');
insert into profiles(id) values('00000000-0000-4000-8000-0000010700a1');
alter table career_apply_cards disable trigger career_apply_cards_resume_guard;
insert into career_apply_cards(user_id,items,state,shown_at,answered_at) values
 ('00000000-0000-4000-8000-0000010700a1','[{"n":1,"payload_hash":"a"}]','answered',now()-interval '9 days',now()-interval '9 days'),
 ('00000000-0000-4000-8000-0000010700a1','[{"n":1,"payload_hash":"b"}]','answered',now()-interval '1 day',now()-interval '1 day');
select t.ok((select closeout_seen='{}'::jsonb and closeout_done_at is null from career_apply_cards where items->0->>'payload_hash'='b'),'a new card starts tracked, with nothing said');
select t.must_fail($$update career_apply_cards set closeout_seen='[1]' where items->0->>'payload_hash'='b'$$,'closeout_seen_check','what a digest said is an object');
select t.as_user('00000000-0000-4000-8000-0000010700a1');set role authenticated;
select t.ok((select count(*)=2 from career_apply_cards),'the owner reads their cards, the new columns with them');
select t.must_fail($$update career_apply_cards set closeout_done_at=now()$$,'permission denied','the person cannot close a batch');
reset role;
rollback;
