-- D-108 (owner, 2026-11-29: "Yes, gather per batch"): the questions the apply VM finds while filling are gathered per original
-- batch over a short window, into ONE preparation of every such posting of that batch, so the person gets one numbered ask and
-- one card for the re-prepared applications, not a batch of one per posting.
-- Before, 20261101130000's trigger asked a preparation of array[new.job_id] the moment a job ended not_submitted / needs_answers:
-- each posting became its own batch of one, with its own questions, card, yes and closeout.
-- Now the trigger keeps the posting back in the person's queue exactly as before (career_apply_wanted 'waiting') and records it in
-- career_apply_reprepare_pending under its batch: the answered card whose items carry its payload hash, or the job alone when no
-- card does (that one is asked at once, as before). The batch's last item to finish asks ONE preparation of every pending posting
-- of that batch; career_apply_reprepare_flush (the proactive run, every run) asks any batch whose first one has waited the window
-- (10 minutes by default) even if part of it is still running. career_apply_prepare_request_put does the rest unchanged (parts of 25, one batch id, D-094).
-- Nothing is approved, queued or sent here; the re-prepared applications go only on a NEW card and a NEW yes (20261101130000).
-- Additive: one table (RLS on, no policy: the service's only), the trigger body, two functions. The history predicate, the
-- live-posting index and the approval guard of 20261101130000 are unchanged.
-- Rollback: supabase/rollbacks/20261129130000_career_apply_reprepare_gather.down.sql (asks every pending one, then 20261101130000's trigger).
create table if not exists public.career_apply_reprepare_pending (
 user_id uuid not null references public.profiles(id) on delete cascade,
 job_id text not null check (length(job_id) between 1 and 400),
 batch_key text not null check (length(batch_key) between 1 and 80),
 first_at timestamptz not null default now(),
 primary key (user_id, job_id)
);
alter table public.career_apply_reprepare_pending enable row level security;
revoke all on public.career_apply_reprepare_pending from public, anon, authenticated;
grant all on public.career_apply_reprepare_pending to service_role;
create index if not exists career_apply_reprepare_pending_batch on public.career_apply_reprepare_pending (user_id, batch_key, first_at);

create or replace function public.career_apply_reprepare_on_needs_answers() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare b text;
begin
 if new.state = 'not_submitted' and coalesce(new.reason, '') = 'needs_answers' and old.state is distinct from 'not_submitted' then
  begin
   insert into public.career_apply_wanted (user_id, posting_key, url, company, title, state, queued_at)
   values (new.user_id, new.job_id, new.url, left(coalesce(new.company, ''), 200), left(coalesce(new.payload->>'title', ''), 200), 'waiting', clock_timestamp())
   on conflict (user_id, posting_key) do update set state = 'waiting', taken_at = null, queued_at = clock_timestamp();
   -- D-108: its batch is the answered card that approved this exact payload. A job no card approved is its own batch, and
   -- is asked at once, exactly as before.
   select 'card:' || c.id into b from public.career_apply_cards c, jsonb_array_elements(c.items) i
    where c.user_id = new.user_id and c.state = 'answered' and i->>'payload_hash' = new.payload_hash order by c.answered_at desc nulls last limit 1;
   if b is null then
    perform public.career_apply_prepare_request_put(new.user_id, array[new.job_id], public.career_apply_daily_limit(new.user_id));
   else
    insert into public.career_apply_reprepare_pending (user_id, job_id, batch_key, first_at)
    values (new.user_id, new.job_id, b, clock_timestamp())
    on conflict (user_id, job_id) do update set batch_key = excluded.batch_key;
    -- The batch's last item to finish asks for all of them now; earlier ones wait for it, or for the window (the flush).
    perform public.career_apply_reprepare_flush_batch(new.user_id, b, clock_timestamp(), false);
   end if;
  exception when others then
   -- Never lose the finish over the re-queue: the posting can still be asked for again in chat.
   raise warning 'reprepare: % (job %)', sqlerrm, new.id;
  end;
 end if;
 return new;
end $$;
revoke all on function public.career_apply_reprepare_on_needs_answers() from public, anon, authenticated;

-- One batch: asks ONE preparation of every pending posting of it, when none of the batch is still queued or driving, or when
-- p_force (its window passed). true when it asked.
create or replace function public.career_apply_reprepare_flush_batch(p_user uuid, p_key text, p_now timestamptz, p_force boolean)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare ids text[];
begin
 if not p_force and p_key like 'card:%' and exists (
   select from public.career_apply_cards c cross join lateral jsonb_array_elements(c.items) i join public.career_apply_jobs j
     on j.user_id = c.user_id and j.payload_hash = i->>'payload_hash' and j.state in ('queued', 'driving')
   where c.id = substr(p_key, 6)::uuid and c.user_id = p_user) then return false; end if;
 ids := array(select job_id from public.career_apply_reprepare_pending where user_id = p_user and batch_key = p_key order by job_id);
 if cardinality(ids) = 0 then return false; end if;
 begin
  perform public.career_apply_prepare_request_put(p_user, ids, public.career_apply_daily_limit(p_user));
 exception when others then
  if sqlerrm = 'nothing_to_prepare' then
   -- The postings were taken or removed meanwhile: nothing is left to ask, so nothing is kept.
   delete from public.career_apply_reprepare_pending where user_id = p_user and job_id = any(ids);
   return false;
  end if;
  -- Review of #902 (L1): any other failure keeps the batch's rows, so its questions are not lost: the next proactive run's
  -- flush asks them again (once per run, never in a loop here).
  raise warning 'reprepare flush: % (batch %)', sqlerrm, p_key;
  return false;
 end;
 delete from public.career_apply_reprepare_pending where user_id = p_user and job_id = any(ids);
 return true;
end $$;
revoke all on function public.career_apply_reprepare_flush_batch(uuid, text, timestamptz, boolean) from public, anon, authenticated;

-- Every batch whose first pending posting has waited p_window (the proactive run, every run): asked even if part of the batch is
-- still running, so a slow drive never holds the others' questions longer than the window.
create or replace function public.career_apply_reprepare_flush(p_now timestamptz, p_window interval default interval '10 minutes')
returns integer language plpgsql security definer set search_path = public, pg_temp as $$
declare g record; n integer := 0;
begin
 if p_now is null or p_window is null or p_window < interval '0' or p_window > interval '1 day' then raise exception 'invalid reprepare flush'; end if;
 for g in select user_id, batch_key, min(first_at) first_at from public.career_apply_reprepare_pending group by user_id, batch_key loop
  if public.career_apply_reprepare_flush_batch(g.user_id, g.batch_key, p_now, g.first_at <= p_now - p_window) then n := n + 1; end if;
 end loop;
 return n;
end $$;
revoke all on function public.career_apply_reprepare_flush(timestamptz, interval) from public, anon, authenticated;
grant execute on function public.career_apply_reprepare_flush(timestamptz, interval) to service_role;
