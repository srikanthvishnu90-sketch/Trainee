-- D-095 review (architect rulings, 2026-11-30, items L1 and (c)): a resume header fact (id resume-header:*; the confirmed
-- resume's name, email and phone, career_router_evidence.ts evidenceResumeHeader) is read only while it is bound, by its
-- upload's sha256, to the person's confirmed resume record.
-- Before: with no resume record and CAREER_ONE_RESUME off, career_apply_profile_for returned the stored profile unfiltered,
-- header facts included, bound to nothing; with the rule on, a header fact with an empty upload hash passed as an unbound
-- fact. Now a header fact passes only when the record is confirmed and its upload_sha256 is the record's, in both cases.
-- Everything else is exactly 20261026120018's definition. Rollback: supabase/rollbacks/20261130120000_*.down.sql.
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
 select case when not public.career_resume_rule_on(p_user) then
   case when jsonb_typeof(p.prof->'facts') = 'array' then jsonb_set(p.prof, '{facts}', coalesce((select jsonb_agg(f order by n)
     from jsonb_array_elements(p.prof->'facts') with ordinality as x(f, n) where coalesce(f->>'id', '') not like 'resume-header:%'), '[]'::jsonb))
   else p.prof end
  else jsonb_set(p.prof, '{facts}', coalesce((select jsonb_agg(f order by n) from jsonb_array_elements(
    case when jsonb_typeof(p.prof->'facts') = 'array' then p.prof->'facts' else '[]'::jsonb end) with ordinality as x(f, n)
   where (r.state = 'confirmed' and f->'source_ref'->>'upload_sha256' = r.sha256)
    or (coalesce(f->'source_ref'->>'upload_sha256', '') = '' and coalesce(f->>'id', '') not like 'resume-header:%'
     and coalesce(f->>'kind', '') not in ('experience', 'education', 'project', 'leadership', 'certification'))), '[]'::jsonb)) end
 from p left join public.career_resume_record r on r.user_id = p_user
$$;
revoke all on function public.career_apply_profile_for(uuid) from public, anon, authenticated;
grant execute on function public.career_apply_profile_for(uuid) to service_role;
