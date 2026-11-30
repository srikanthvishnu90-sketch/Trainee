-- Rollback of 20261129150000 (D-107 batch tracking): the digest goes back to reading the cards answered in its window.
drop index if exists public.career_apply_cards_tracked;
alter table public.career_apply_cards drop constraint if exists career_apply_cards_closeout_seen_check;
alter table public.career_apply_cards drop column if exists closeout_done_at;
alter table public.career_apply_cards drop column if exists closeout_seen;
