-- Rollback of 20261129130000 (D-108): every pending re-preparation is asked now (as 20261101130000 asked it, per posting), then
-- 20261101130000's trigger body, and the gather table and its flush removed.
do $$ declare p record; begin
 for p in select * from public.career_apply_reprepare_pending loop
  begin perform public.career_apply_prepare_request_put(p.user_id, array[p.job_id], public.career_apply_daily_limit(p.user_id));
  exception when others then raise warning 'reprepare rollback: %', sqlerrm; end;
 end loop;
end $$;
create or replace function public.career_apply_reprepare_on_needs_answers() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
 if new.state = 'not_submitted' and coalesce(new.reason, '') = 'needs_answers' and old.state is distinct from 'not_submitted' then
  begin
   insert into public.career_apply_wanted (user_id, posting_key, url, company, title, state, queued_at)
   values (new.user_id, new.job_id, new.url, left(coalesce(new.company, ''), 200), left(coalesce(new.payload->>'title', ''), 200), 'waiting', clock_timestamp())
   on conflict (user_id, posting_key) do update set state = 'waiting', taken_at = null, queued_at = clock_timestamp();
   perform public.career_apply_prepare_request_put(new.user_id, array[new.job_id], public.career_apply_daily_limit(new.user_id));
  exception when others then
   -- Never lose the finish over the re-queue: the posting can still be asked for again in chat.
   raise warning 'reprepare: % (job %)', sqlerrm, new.id;
  end;
 end if;
 return new;
end $$;
revoke all on function public.career_apply_reprepare_on_needs_answers() from public, anon, authenticated;
drop function if exists public.career_apply_reprepare_flush(timestamptz, interval);
drop function if exists public.career_apply_reprepare_flush_batch(uuid, text, timestamptz, boolean);
drop table if exists public.career_apply_reprepare_pending;
