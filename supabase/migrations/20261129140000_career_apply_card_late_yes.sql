-- D-109 (owner, 2026-11-29: "Yes, up to 24 hours if unchanged"): a texted yes to an application card counts for up to 24 hours,
-- not 10 minutes, when nothing on the card changed: every application's payload hash is the one the card showed, each is still
-- ready, and no posting on it is closed on record. A late yes to a card where anything changed approves nothing and the person
-- gets a fresh card. The yes still approves exactly the set shown, each by its own payload hash (D-MS-1); the VM still checks
-- the posting is open when it drives it.
-- Function body only: 20261116140000's career_apply_card_answer_for with the one window check replaced. No table, column,
-- policy or grant changes; the revoke and grant are restated as 20261116140000 left them.
-- Rollback: supabase/rollbacks/20261129140000_career_apply_card_late_yes.down.sql (20261116140000's body).
create or replace function public.career_apply_card_answer_for(p_user uuid, p_card uuid, p_approve int[], p_now timestamptz)
returns jsonb language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare c public.career_apply_cards; it jsonb; p public.career_apply_prepared; out jsonb := '[]'; res text; n int;
begin
 if p_user is null or p_card is null or p_now is null then raise exception 'invalid card answer'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_user::text, 1));
 select * into c from public.career_apply_cards where id = p_card and user_id = p_user for update;
 if not found then raise exception 'invalid card answer'; end if;
 if c.state <> 'open' then raise exception 'card_answered'; end if;
 if c.shown_at < p_now - interval '24 hours' then raise exception 'card_expired'; end if;
 -- D-109 (owner, 2026-11-29, "Yes, up to 24 hours if unchanged"; amends D-031 / SERIAL-1451's 10 minutes): a yes counts up to
 -- 24 hours after the card was shown (card_expired above), and one given more than 10 minutes after it only while every
 -- application on the card is exactly the one shown (its payload hash) and its posting is not closed on record. Anything
 -- changed refuses the whole yes ('card_stale'): the person gets a fresh card, and nothing is approved from the old one.
 if cardinality(coalesce(p_approve, '{}')) > 0 and c.shown_at < p_now - interval '10 minutes' and (
   exists (select from jsonb_array_elements(c.items) i left join public.career_apply_prepared q on q.id = (i->>'prepared_id')::uuid and q.user_id = p_user
           where q.id is null or q.payload_hash is distinct from i->>'payload_hash' or q.state not in ('ready', 'shown'))
   or exists (select from jsonb_array_elements(c.items) i join public.career_apply_prepared q on q.id = (i->>'prepared_id')::uuid and q.user_id = p_user
              join public.career_postings cp on cp.job_id = q.job_id where cp.closed_at is not null)
 ) then raise exception 'card_stale'; end if;
 -- R9-G2 (D-MS-1, paged): a card pushed in pages is approved only when every page of it was delivered, and only while the
 -- set of applications it showed is still exactly that set: the hash over every item's payload hash, in order.
 if cardinality(coalesce(p_approve, '{}')) > 0 and c.pages is not null then
  if (select count(*) from public.career_apply_card_pages g where g.card_id = c.id and g.delivered_at is not null) <> c.pages then
   raise exception 'card_pages_undelivered'; end if;
  if public.career_apply_card_set_hash(c.id) is distinct from c.set_hash then raise exception 'APPROVAL_SET_CHANGED'; end if;
 end if;
 -- D-094: a card shown as a summary plus a File approves only while the File is exactly the File shown.
 if cardinality(coalesce(p_approve, '{}')) > 0 and c.file_id is not null
  and public.career_apply_batch_file_sha(p_user, c.file_id) is distinct from c.file_sha then raise exception 'FILE_CHANGED'; end if;
 if exists (select from unnest(coalesce(p_approve, '{}')) a where a not between 1 and jsonb_array_length(c.items)) then
  raise exception 'not_on_card'; end if;
 for it in select * from jsonb_array_elements(c.items) loop
  n := (it->>'n')::int;
  select * into p from public.career_apply_prepared where id = (it->>'prepared_id')::uuid and user_id = p_user for update;
  if p.payload_hash is distinct from it->>'payload_hash' then res := 'changed';
  elsif n = any(coalesce(p_approve, '{}')) then
   begin
    perform public.career_apply_enqueue(p.payload, p.payload_hash, p.payload_hash, public.career_apply_daily_limit(p_user));
    res := 'queued';
   exception when others then
    res := case when sqlerrm like '%pace_unreadable%' then 'pace_unreadable' when sqlerrm like '%daily_cap%' then 'daily_cap'
     when sqlerrm like '%company_cooldown%' then 'company_cooldown'
     when sqlerrm like '%duplicate_job%' then 'duplicate' when sqlerrm like '%no_resume%' then 'no_resume' when sqlerrm like '%stale%' then 'stale' else 'refused' end;
   end;
  else res := 'declined'; end if;
  update public.career_apply_prepared set state = case res when 'queued' then 'approved' when 'stale' then 'expired' else 'declined' end, updated_at = p_now where id = p.id;
  out := out || jsonb_build_object('n', n, 'company', p.company, 'result', res);
 end loop;
 update public.career_apply_cards set state = 'answered', answered_at = p_now, answer = jsonb_build_object('approve', to_jsonb(coalesce(p_approve, '{}')), 'results', out) where id = c.id;
 return out;
end $$;


revoke all on function public.career_apply_card_answer_for(uuid, uuid, int[], timestamptz) from public, anon, authenticated, service_role;
