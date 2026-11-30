-- Architect ruling (2026-11-16, round 2 of ag/runner-strict; recorded as D-106, owner approval 2026-11-29): the apply VM also drives Ashby (jobs.ashbyhq.com, exact host),
-- which reaches the instant before Submit on about half of sampled postings once the person's answers are in (the strict bench's
-- answered column; the figures and their runs are in D-106). SmartRecruiters (DataDome) and Workday (sign-in) stay on the hand-off path. Real submission still needs the
-- person's yes to the exact payload, as for every board. workers/career-browser/apply-vm.cjs atsOf holds the same pattern
-- (tests/career-apply-vm-boards.test.cjs). Additive and idempotent (create or replace).
-- Rollback: supabase/rollbacks/20261116150000_career_apply_vm_ashby.down.sql (the 20261110120000 bodies).
create or replace function public.career_apply_vm_family(p_url text) returns text
language sql immutable set search_path = pg_catalog, public as $$
 with h as (select regexp_replace(coalesce(public.career_apply_host(p_url), ''), ':[0-9]+$', '') as bare, public.career_apply_host(p_url) as full)
 select case
  when bare ~ '(^|\.)(linkedin\.com|lnkd\.in|indeed\.com|joinhandshake\.com|handshake\.com)$' then 'refused'
  when "full" in ('boards.greenhouse.io', 'job-boards.greenhouse.io') then 'greenhouse'
  when "full" = 'jobs.lever.co' then 'lever'
  when "full" ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.jobs\.personio\.de$' then 'personio'
  when "full" ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.breezy\.hr$' then 'breezy'
  when "full" = 'jobs.ashbyhq.com' then 'ashby'
  when bare ~ '(^|\.)(myworkdayjobs\.com|myworkdaysite\.com|workday\.com|icims\.com|taleo\.net|successfactors\.com|successfactors\.eu|oraclecloud\.com|ultipro\.com|dayforcehcm\.com|brassring\.com|adp\.com|paycomonline\.net)$' then 'account_gated'
  when bare in ('127.0.0.1', 'localhost') then 'local'
  else 'unsupported' end
 from h
$$;
create or replace function public.career_apply_vm_claimable(p_url text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
 select case public.career_apply_vm_family(p_url)
  when 'greenhouse' then true when 'lever' then true when 'personio' then true when 'breezy' then true when 'ashby' then true
  when 'local' then coalesce((select value = 'on' from public.career_cloud_settings where key = 'APPLY_VM_ALLOW_LOCAL'), false)
  else false end
$$;
-- Launch readiness B1: a SECURITY DEFINER function's file revokes it from public and anon (tests/career-definer-revoke.test.cjs).
-- Postgres keeps the earlier service_role grant (20261028180000) on replace; this re-states the revoke only.
revoke all on function public.career_apply_vm_claimable(text) from public, anon, authenticated;
