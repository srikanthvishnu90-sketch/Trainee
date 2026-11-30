-- Rollback of 20261130120000 (D-095 review): career_apply_profile_for as 20261026120018 defines it (header facts read as any other fact).
create or replace function public.career_apply_profile_for(p_user uuid)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
 with p as (
  select s.state->'career'->'stores'->'profile' as prof from public.agent_flow_state s
  left join public.career_resume_record rr on rr.user_id = p_user and rr.state = 'confirmed'
  where s.user_id = p_user and jsonb_typeof(s.state->'career'->'stores'->'profile') = 'object'
   and (s.state->'career'->'stores'->'profile' ? 'facts' or s.state->'career'->'stores'->'profile' ? 'basics')
   and coalesce(s.state->'career'->'stores'->'profile'->>'user_id', p_user::text) = p_user::text
  order by (rr.sha256 is not null and exists (select from jsonb_array_elements(case when jsonb_typeof(s.state->'career'->'stores'->'profile'->'facts') = 'array'
    then s.state->'career'->'stores'->'profile'->'facts' else '[]'::jsonb end) f where f->'source_ref'->>'upload_sha256' = rr.sha256)) desc,
   s.updated_at desc, s.thread_id
  limit 1
 )
 select case when not public.career_resume_rule_on(p_user) then p.prof
  else jsonb_set(p.prof, '{facts}', coalesce((select jsonb_agg(f order by n) from jsonb_array_elements(
    case when jsonb_typeof(p.prof->'facts') = 'array' then p.prof->'facts' else '[]'::jsonb end) with ordinality as x(f, n)
   where (r.state = 'confirmed' and f->'source_ref'->>'upload_sha256' = r.sha256)
    or (coalesce(f->'source_ref'->>'upload_sha256', '') = ''
     and coalesce(f->>'kind', '') not in ('experience', 'education', 'project', 'leadership', 'certification'))), '[]'::jsonb)) end
 from p left join public.career_resume_record r on r.user_id = p_user
$$;
revoke all on function public.career_apply_profile_for(uuid) from public, anon, authenticated;
grant execute on function public.career_apply_profile_for(uuid) to service_role;
