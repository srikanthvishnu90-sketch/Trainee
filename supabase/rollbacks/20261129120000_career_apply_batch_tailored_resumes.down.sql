-- Reverses 20261129120000: the per-posting put, read and posting read exactly as 20261108110000 and 20261026230017 left them;
-- the map dropped (each posting then reads its own row or the kept resume, as before).
create or replace function public.career_apply_posting_resume_put(p_user uuid, p_posting text, p_filename text, p_b64 text) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare b bytea; h text; ep bigint; fname text;
begin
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
 -- The same bytes as their kept resume stay their kept resume (that file is what goes either way).
 on conflict (user_id, sha256) do update set posting_job_id = excluded.posting_job_id, filename = excluded.filename,
  privacy_epoch = excluded.privacy_epoch, payload_hash = null, created_at = now()
  where public.career_apply_cloud_resumes.posting_job_id is not null;
 return h;
end $$;
create or replace function public.career_apply_cloud_resume_for_posting(p_user uuid, p_posting text) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
 select coalesce((
  select jsonb_build_object('filename', r.filename, 'sha256', r.sha256, 'b64', encode(r.bytes, 'base64'), 'posting', r.posting_job_id)
  from public.career_apply_cloud_resumes r left join public.career_watch_kv k on k.user_id = r.user_id and k.key = 'career:account'
  where r.user_id = p_user and r.posting_job_id = p_posting and r.privacy_epoch = coalesce((k.value->>'epoch')::bigint, 0)
   and encode(sha256(r.bytes), 'hex') = r.sha256
  order by r.created_at desc limit 1), public.career_apply_cloud_resume_kept_for(p_user))
$$;
create or replace function public.career_apply_prepare_request_posting(p_id uuid, p_lease uuid, p_posting text) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
 select jsonb_build_object('job_id', p.job_id, 'url', p.url, 'company', p.company)
 from public.career_apply_prepare_requests r join public.career_postings p on p.job_id = p_posting
 where r.id = p_id and r.state = 'running' and p_lease is not null and r.lease_token = p_lease and p_posting = any(r.job_ids)
$$;
drop function if exists public.career_apply_posting_resume_put_batch(uuid, text, text, text);
drop function if exists public.career_apply_posting_resume_put_as(uuid, text, text, text, text);
drop table if exists public.career_apply_posting_resume_map;
revoke all on function public.career_apply_posting_resume_put(uuid, text, text, text), public.career_apply_cloud_resume_for_posting(uuid, text),
 public.career_apply_prepare_request_posting(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.career_apply_posting_resume_put(uuid, text, text, text), public.career_apply_cloud_resume_for_posting(uuid, text),
 public.career_apply_prepare_request_posting(uuid, uuid, text) to service_role;
