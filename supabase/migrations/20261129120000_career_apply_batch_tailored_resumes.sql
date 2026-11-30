-- R13 (tailor-batch, 2026-11-29): every posting of a batch gets its own tailored resume. A file is kept per posting by
-- career_apply_posting_resume_put (20261108110000), but its table is keyed by the file (user, sha256): two postings of
-- one role family get byte-identical files (same confirmed record, same requirements), and the second put moved the
-- file's posting to itself, so the first posting's lookup fell back to the kept resume and its card named another file.
--   1. career_apply_posting_resume_map (user, posting) -> sha256: which tailored file each posting sends. Many postings may
--      name one file; the bytes stay once in career_apply_cloud_resumes.
--   2. career_apply_posting_resume_put: as before (the same checks: a confirmed resume on file, a kept cloud resume, a PDF
--      of 1 byte to 5 MB), then records the posting's file in the map. A file already kept for another posting stays as it
--      is (it is not moved); the person's kept resume stays their kept resume.
--   3. career_apply_cloud_resume_for_posting: the map's file for that posting first (its bytes, under the person's current
--      privacy epoch, hash checked), then the old per-posting row, then the kept resume, as before.
--   4. career_apply_prepare_request_posting also returns the posting's title and description: the bridge derives what a
--      tailored resume shows for the posting's own requirements from the kept file itself, never from the sandbox.
--   The map is erased with the person: it is a career_ table with user_id, so career_erase_tables() names it and
--   career_erase_person deletes its rows (tests/db/career_apply_posting_resume_map.test.sql checks it).
--   5. (review of #899, D-007) a map row says who made it: origin 'person' (the person's own "tailor ... and apply with it",
--      career_apply_posting_resume_put, as before) or 'batch' (a batch's per-role tailoring, career_apply_posting_resume_put_batch,
--      the bridge's "tailored" only). The per-posting read returns the origin, so a batch-made file is never taken for the
--      person's own; the bridge also re-checks any posting file against the CURRENT confirmed record before it is used.
-- The send side is unchanged: it reads the approved payload's resume_sha256 (career_apply_cloud_resume).
-- Idempotent. NOT APPLIED: the owner applies migrations. Rollback: supabase/rollbacks/20261129120000_career_apply_batch_tailored_resumes.down.sql.

create table if not exists public.career_apply_posting_resume_map (
  user_id uuid not null references public.profiles(id) on delete cascade,
  posting_job_id text not null check (length(posting_job_id) between 1 and 300),
  sha256 text not null check (sha256 ~ '^[a-f0-9]{64}$'),
  origin text not null default 'person' check (origin in ('person', 'batch')),
  created_at timestamptz not null default now(),
  primary key (user_id, posting_job_id)
);
alter table public.career_apply_posting_resume_map add column if not exists origin text not null default 'person';
alter table public.career_apply_posting_resume_map drop constraint if exists career_apply_posting_resume_map_origin_check;
alter table public.career_apply_posting_resume_map add constraint career_apply_posting_resume_map_origin_check check (origin in ('person', 'batch'));
alter table public.career_apply_posting_resume_map enable row level security;
revoke all on table public.career_apply_posting_resume_map from public, anon, authenticated;
grant select, insert, update, delete on table public.career_apply_posting_resume_map to service_role;

create or replace function public.career_apply_posting_resume_put_as(p_user uuid, p_posting text, p_filename text, p_b64 text, p_origin text) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare b bytea; h text; ep bigint; fname text;
begin
 if p_origin is null or p_origin not in ('person', 'batch') then raise exception 'invalid posting resume'; end if;
 if p_user is null or nullif(p_posting, '') is null or length(p_posting) > 300 or p_b64 is null or length(p_b64) > 7200000 then
  raise exception 'invalid posting resume'; end if;
 b := decode(p_b64, 'base64');
 if octet_length(b) not between 1 and 5242880 or substring(b from 1 for 5) <> '\x255044462d'::bytea then raise exception 'invalid posting resume'; end if;
 fname := nullif(left(regexp_replace(coalesce(p_filename, ''), '[/\\\r\n]', ' ', 'g'), 200), '');
 if fname is null or fname like '.%' then raise exception 'invalid posting resume'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_user::text, 0));
 if not public.career_resume_on_file(p_user) or public.career_apply_cloud_resume_kept_for(p_user) is null then return null; end if;
 h := encode(sha256(b), 'hex');
 select coalesce((value->>'epoch')::bigint, 0) into ep from public.career_watch_kv where user_id = p_user and key = 'career:account';
 insert into public.career_apply_cloud_resumes (user_id, sha256, filename, bytes, privacy_epoch, posting_job_id)
 values (p_user, h, fname, b, coalesce(ep, 0), p_posting)
 -- Kept once: the same bytes for another posting (or the kept resume itself) are not moved; only the epoch is renewed
 -- for a tailored copy, so the current one is read.
 on conflict (user_id, sha256) do update set privacy_epoch = excluded.privacy_epoch
  where public.career_apply_cloud_resumes.posting_job_id is not null;
 insert into public.career_apply_posting_resume_map (user_id, posting_job_id, sha256, origin) values (p_user, p_posting, h, p_origin)
 on conflict (user_id, posting_job_id) do update set sha256 = excluded.sha256, origin = excluded.origin, created_at = now();
 return h;
end $$;
-- The person's own tailored file for a posting (as before) and a batch's per-role file (the bridge's "tailored" only).
create or replace function public.career_apply_posting_resume_put(p_user uuid, p_posting text, p_filename text, p_b64 text) returns text
language sql security definer set search_path = public, pg_temp as $$ select public.career_apply_posting_resume_put_as(p_user, p_posting, p_filename, p_b64, 'person') $$;
create or replace function public.career_apply_posting_resume_put_batch(p_user uuid, p_posting text, p_filename text, p_b64 text) returns text
language sql security definer set search_path = public, pg_temp as $$ select public.career_apply_posting_resume_put_as(p_user, p_posting, p_filename, p_b64, 'batch') $$;

create or replace function public.career_apply_cloud_resume_for_posting(p_user uuid, p_posting text) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
 select coalesce((
  select jsonb_build_object('filename', r.filename, 'sha256', r.sha256, 'b64', encode(r.bytes, 'base64'), 'posting', m.posting_job_id, 'origin', m.origin)
  from public.career_apply_posting_resume_map m
  join public.career_apply_cloud_resumes r on r.user_id = m.user_id and r.sha256 = m.sha256
  left join public.career_watch_kv k on k.user_id = r.user_id and k.key = 'career:account'
  where m.user_id = p_user and m.posting_job_id = p_posting and r.privacy_epoch = coalesce((k.value->>'epoch')::bigint, 0)
   and encode(sha256(r.bytes), 'hex') = r.sha256
  limit 1), (
  select jsonb_build_object('filename', r.filename, 'sha256', r.sha256, 'b64', encode(r.bytes, 'base64'), 'posting', r.posting_job_id, 'origin', 'person')
  from public.career_apply_cloud_resumes r left join public.career_watch_kv k on k.user_id = r.user_id and k.key = 'career:account'
  where r.user_id = p_user and r.posting_job_id = p_posting and r.privacy_epoch = coalesce((k.value->>'epoch')::bigint, 0)
   and encode(sha256(r.bytes), 'hex') = r.sha256
  order by r.created_at desc limit 1), public.career_apply_cloud_resume_kept_for(p_user))
$$;

create or replace function public.career_apply_prepare_request_posting(p_id uuid, p_lease uuid, p_posting text) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
 select jsonb_build_object('job_id', p.job_id, 'url', p.url, 'company', p.company, 'title', p.title, 'description', p.description)
 from public.career_apply_prepare_requests r join public.career_postings p on p.job_id = p_posting
 where r.id = p_id and r.state = 'running' and p_lease is not null and r.lease_token = p_lease and p_posting = any(r.job_ids)
$$;

revoke all on function public.career_apply_posting_resume_put(uuid, text, text, text), public.career_apply_posting_resume_put_batch(uuid, text, text, text),
 public.career_apply_posting_resume_put_as(uuid, text, text, text, text), public.career_apply_cloud_resume_for_posting(uuid, text),
 public.career_apply_prepare_request_posting(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.career_apply_posting_resume_put_as(uuid, text, text, text, text) from service_role;
grant execute on function public.career_apply_posting_resume_put(uuid, text, text, text), public.career_apply_posting_resume_put_batch(uuid, text, text, text),
 public.career_apply_cloud_resume_for_posting(uuid, text), public.career_apply_prepare_request_posting(uuid, uuid, text) to service_role;
