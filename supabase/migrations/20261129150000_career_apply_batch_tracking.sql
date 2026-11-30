-- D-107 (owner, 2026-11-29: "One digest per batch"; review of #897, B4 and B5): a batch's digest tracks the batch until every
-- application in it is final, with no day window, and keeps what each digest said, so an outcome that comes late (a hand-off
-- finished on day 9, an employer's confirmation email on day 10, a worker offline for a week) is never lost between windows, and
-- each application's timeline receipt is written once per outcome.
--   closeout_seen     what the last digest of this batch said: each application's state (":e" once its employer's email confirmed
--                     it) and "_at", when it was queued (batch_closeout.ts trackedCloseout). Written by the service only.
--   closeout_done_at  when the batch stopped being tracked: every item final, or still unsettled 14 days after the yes (its digest
--                     names what is still running). Null while tracked. An application of a tracked batch gets no receipt text of
--                     its own; after the close, a later outcome gets its own receipt and an employer's confirmation goes in one
--                     update digest for 45 days (the confirmation reader's window).
-- Two columns on career_apply_cards and one partial index. Non-destructive: no row is removed or rewritten but for the backfill
-- below; RLS and grants on the table are unchanged (the owner's read policy covers the new columns as it covers the rest).
-- Backfill: a card answered more than 7 days ago was already outside the digest's old reader (7 days), so it is closed as of its
-- answer; a newer one stays tracked and its digest, if already sent, is read back from the outbox (batch_closeout.ts).
-- Rollback: supabase/rollbacks/20261129150000_career_apply_batch_tracking.down.sql (drops the two columns and the index).
alter table public.career_apply_cards add column if not exists closeout_seen jsonb not null default '{}'::jsonb;
alter table public.career_apply_cards drop constraint if exists career_apply_cards_closeout_seen_check;
alter table public.career_apply_cards add constraint career_apply_cards_closeout_seen_check
  check (jsonb_typeof(closeout_seen) = 'object' and octet_length(closeout_seen::text) <= 65536);
alter table public.career_apply_cards add column if not exists closeout_done_at timestamptz;
update public.career_apply_cards set closeout_done_at = answered_at
 where state = 'answered' and closeout_done_at is null and answered_at < now() - interval '7 days';
create index if not exists career_apply_cards_tracked on public.career_apply_cards (answered_at) where state = 'answered' and closeout_done_at is null;
