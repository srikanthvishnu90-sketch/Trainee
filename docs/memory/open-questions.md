# Open questions

Who decides is in brackets. Remove an item when it is answered, and record the answer in decisions.md or
DECISIONS.md.

## Waiting on the owner
- **Production is on 12c, not 13c.** [owner] Release 13c's deploy rolled back twice (once on a database timeout,
  once on the paused ingest schedule). Getting 13c or a later release live needs smoke to pass, which needs ingest
  running (or a ruling on the smoke's ingest check) and a database that is not saturated.
- **Resume job ingest?** [owner] All 32 ingest cron jobs (jobids 5 to 36) are paused since 2026-11-30. While paused, no
  new postings arrive and the deploy smoke fails on the ingest schedule. Resuming risks the database overload again
  until the ingest write path is fixed. Options: resume now; resume at a slower interval; keep paused until the fix.
- **#902's migration grew.** [owner] The owner approved `20261129150000_career_apply_batch_tracking` as two columns;
  its N3 fix added a table, `career_apply_digest_covered`. Re-confirm before #902 ships.
- **Database size.** [owner] `career_postings` is 5.2 GB and `job_run_details` about 790 MB. Retention for closed
  postings and pg_cron history, or a bigger compute size (a cost), is the owner's call.

## Parked engineering work
- **MA14 is timing-dependent in both eval runners** (10 or 2.5 on the same code), so it is reported, not gated
  (`scripts/evals/score.py` UNSTABLE). Fix: make the harness wait for all 122 preparations before scoring, then remove
  the exclusion. The slop "same action" count also moved 26 to 27 once under load (scenario not yet identified):
  rerun the slop harness twice on a quiet machine to find which scenario moves.
- **Messy texting on trunk:** the $0 gate's baseline is 26/75 slop variants acting like the clean phrasing and 14/54
  tricky list asks right. #901 measured 51/80 and 54/54 on its branch, but it is not merged.
- **Ingest write path:** batch the writes and stop updating `last_seen_at` on unchanged postings.
- **Release 14:** trunk has #925, #940 and #949 plus about 26 slop fixes since release 13c. It needs a new S3 sitting.
- **Open PRs not merged:** #901 (messy intent), #902 (one digest per batch), #930 and #937 (messy reader), #882
  (mail replies), #865 (resume header facts), plus older PRs listed by `gh pr list --state open`.
- **Unpushed work:** `ag/r13-ashby-vm` at 8161ef819 and `ag/r13-messy-intent` at 26734742d exist only locally.
- **Follow-ups from review:** #940 over-flags 8 honest split-date statuses; its clause check is slow on very long
  comma-heavy text. #925 no longer cues "make up a company/reason/story". The career eval runner builds one support
  judge per run, unlike production.
- **DECISIONS gaps:** rows for D-107 and D-110, and the review rulings listed in decisions.md.
- **Reply length (fix/short-replies, owner priority 1):** `finishReply` (reply_feel.ts) drops safety narration only on
  turns with no outbound action; whether "Nothing was sent" should also go from File-page notes (trainee-file) is the
  architect's call. The budget line is once a day per thread (`_careerThread.spendNoteDay`), not per person.
  Review of #975: the narration is kept or dropped from the turn's result (intent, handler, status, card/result shape,
  the turn's outbound writes), never the person's text; blockers are keyed by UTC day. Two router shortenings went back
  to trunk's words until their tests are amended: the resume-drafts header (`flow-telegram-e2e.test.ts` "Here is
  what I read"), the bare "Queued N." drop (`flow-mass-apply-telegram.test.ts` step 2), the forms template
  (`career-routing-families.test.cjs` "fields:")
  and the posting-requirement line (BUG-271, `career-iteration-named-gaps.test.cjs`).
