-- 20261129120000 (R13 tailor-batch): one tailored file can serve many postings of one role family. Before it, the second
-- posting's put moved the file's posting to itself and the first posting read the kept resume (its card then named another
-- file). Now each posting reads the file it was given; a different file for a posting replaces only that posting's.
begin;
reset role;
insert into auth.users(id,email) values('00000000-0000-4000-8000-0000000613a1','prm-a@example.test'),('00000000-0000-4000-8000-0000000613a2','prm-b@example.test');
insert into profiles(id) select id from auth.users where email like 'prm-%@example.test';
insert into career_watch_kv(user_id,key,value) select id,'career:account','{"epoch":1,"version":1,"paused":false}' from auth.users where email like 'prm-%@example.test';
-- A: a confirmed resume on file (an entry and its event) and a kept cloud resume. B: a confirmed resume, nothing kept in the cloud.
insert into agent_threads(id,user_id) values ('00000000-0000-4000-8000-0000000613b1','00000000-0000-4000-8000-0000000613a1'),('00000000-0000-4000-8000-0000000613b2','00000000-0000-4000-8000-0000000613a2');
insert into agent_flow_state(thread_id,user_id,state) select t, u::uuid,
 jsonb_build_object('career', jsonb_build_object('stores', jsonb_build_object('profile', jsonb_build_object('facts', jsonb_build_array(
  jsonb_build_object('id','f1','kind','experience','status','confirmed','needs_confirmation',false,'confirmation_event_id','ev-'||right(u,4),'text','PR Intern'))))))
 from (values ('00000000-0000-4000-8000-0000000613b1'::uuid,'00000000-0000-4000-8000-0000000613a1'),('00000000-0000-4000-8000-0000000613b2'::uuid,'00000000-0000-4000-8000-0000000613a2')) v(t,u);
insert into career_events(user_id,kind,subject,detail) values
 ('00000000-0000-4000-8000-0000000613a1','fact_confirmed','PR Intern','{"confirmation_event_id":"ev-13a1"}'),
 ('00000000-0000-4000-8000-0000000613a2','fact_confirmed','PR Intern','{"confirmation_event_id":"ev-13a2"}');
insert into career_apply_cloud_resumes(user_id,sha256,filename,bytes,privacy_epoch)
 values ('00000000-0000-4000-8000-0000000613a1',encode(sha256('%PDF-kept'::bytea),'hex'),'Kept.pdf','%PDF-kept'::bytea,1);

set role service_role;
create temp table fam as select
 career_apply_posting_resume_put('00000000-0000-4000-8000-0000000613a1','greenhouse:amber:1','Jordan_Resume.pdf',encode('%PDF-family-a'::bytea,'base64')) a,
 career_apply_posting_resume_put('00000000-0000-4000-8000-0000000613a1','greenhouse:birch:2','Jordan_Resume.pdf',encode('%PDF-family-a'::bytea,'base64')) b,
 career_apply_posting_resume_put('00000000-0000-4000-8000-0000000613a1','greenhouse:cedar:3','Jordan_Resume.pdf',encode('%PDF-family-b'::bytea,'base64')) c;
select t.ok((select a = b and a = encode(sha256('%PDF-family-a'::bytea),'hex') and c = encode(sha256('%PDF-family-b'::bytea),'hex') from fam),'the same file for two postings has one hash; another family another');
select t.ok((select career_apply_cloud_resume_for_posting('00000000-0000-4000-8000-0000000613a1','greenhouse:amber:1')->>'sha256' = (select a from fam)),'the first posting still reads its file after the second was given the same bytes');
select t.ok((select career_apply_cloud_resume_for_posting('00000000-0000-4000-8000-0000000613a1','greenhouse:birch:2')->>'posting' = 'greenhouse:birch:2'),'the second reads it too, named for itself');
select t.ok((select career_apply_cloud_resume_for_posting('00000000-0000-4000-8000-0000000613a1','greenhouse:cedar:3')->>'sha256' = (select c from fam)),'the third reads its own family''s file');
select t.ok((select career_apply_cloud_resume_for_posting('00000000-0000-4000-8000-0000000613a1','greenhouse:other:9')->>'filename' = 'Kept.pdf'),'a posting with no tailored file reads the kept resume');
select t.ok((select career_apply_cloud_resume_kept_for('00000000-0000-4000-8000-0000000613a1')->>'filename' = 'Kept.pdf'),'the kept resume stays the kept one');
reset role;
select t.ok((select count(*) = 2 from career_apply_cloud_resumes where user_id = '00000000-0000-4000-8000-0000000613a1' and posting_job_id is not null),'each file is kept once');
set role service_role;
select career_apply_posting_resume_put('00000000-0000-4000-8000-0000000613a1','greenhouse:birch:2','Jordan_Resume.pdf',encode('%PDF-family-b'::bytea,'base64'));
select t.ok((select career_apply_cloud_resume_for_posting('00000000-0000-4000-8000-0000000613a1','greenhouse:birch:2')->>'sha256' = encode(sha256('%PDF-family-b'::bytea),'hex')
  and career_apply_cloud_resume_for_posting('00000000-0000-4000-8000-0000000613a1','greenhouse:amber:1')->>'sha256' = encode(sha256('%PDF-family-a'::bytea),'hex')),'a new file for one posting changes that posting only');
-- Who made each file (review of #899, D-007): the person's own put is 'person'; a batch's put is 'batch', and the read says so.
select career_apply_posting_resume_put_batch('00000000-0000-4000-8000-0000000613a1','greenhouse:delta:4','Jordan_Resume.pdf',encode('%PDF-family-c'::bytea,'base64'));
select t.ok((select career_apply_cloud_resume_for_posting('00000000-0000-4000-8000-0000000613a1','greenhouse:delta:4')->>'origin' = 'batch'),'a batch-made file reads as the batch''s');
select t.ok((select career_apply_cloud_resume_for_posting('00000000-0000-4000-8000-0000000613a1','greenhouse:amber:1')->>'origin' = 'person'),'a file put for the person reads as theirs');
select t.ok((select career_apply_cloud_resume_for_posting('00000000-0000-4000-8000-0000000613a1','greenhouse:other:9')->>'origin' is null),'the kept resume names no posting and no origin');
select t.must_fail($$select career_apply_posting_resume_put_as('00000000-0000-4000-8000-0000000613a1','greenhouse:delta:4','R.pdf',encode('%PDF-x'::bytea,'base64'),'batch')$$,'permission denied','the service cannot pick an origin directly');
reset role;
select t.ok(exists (select 1 from pg_proc where proname = 'career_apply_prepare_request_posting' and prosrc like '%''title''%' and prosrc like '%''description''%'),'the posting read returns the title and description');
update career_watch_kv set value=jsonb_set(value,'{epoch}','2') where user_id='00000000-0000-4000-8000-0000000613a1' and key='career:account';
set role service_role;
select t.ok((select career_apply_cloud_resume_for_posting('00000000-0000-4000-8000-0000000613a1','greenhouse:amber:1') is null),'after a privacy reset no tailored or kept copy is read');
reset role;
set role authenticated;
select t.must_fail($$select * from career_apply_posting_resume_map$$,'permission denied','a person cannot read the map directly');
reset role;
set role anon;
select t.must_fail($$select career_apply_cloud_resume_for_posting('00000000-0000-4000-8000-0000000613a1','greenhouse:amber:1')$$,'permission denied','anon cannot call the read');
reset role;
-- The person's erase ("forget everything") deletes their map rows with everything else of theirs.
select t.ok('public.career_apply_posting_resume_map' = any(public.career_erase_tables()),'the erase owns the map');
select t.ok((select count(*) > 0 from career_apply_posting_resume_map where user_id = '00000000-0000-4000-8000-0000000613a1'),'the map has their rows before the erase');
select public.career_erase_person('00000000-0000-4000-8000-0000000613a1');
select t.ok((select count(*) = 0 from career_apply_posting_resume_map where user_id = '00000000-0000-4000-8000-0000000613a1'),'the erase deleted every map row of theirs');
rollback;
