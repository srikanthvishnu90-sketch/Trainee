# Feature: networking and cold outreach

Version: v1 (2026-12-04). Spec: `docs/architect/specs/NETWORKING-SPEC-2026-10-27.md` (NET ids; scale section 1.2).
Release flags: `CAREER_CONTACT_OUTREACH`, `CAREER_OUTREACH_SEND`, `CAREER_NETWORKING_DRAFT`, `CAREER_PEOPLE_SEARCH`,
`CAREER_OUTREACH_FOLLOWUPS` in `supabase/functions/agent-chat/release_config.ts`.

## Prompt
```
Change Trainee's networking: <the change, e.g. "draft and send intro emails to alumni at 20 companies">.
Rules:
- Every email is shown as a draft; nothing is sent without the person's yes to that exact payload. Status goes
  shown -> approved -> sending -> sent -> replied / bounced / failed / skipped (career_outreach_drafts).
- Never automate LinkedIn. Contacts come only from sources the spec allows; never invent a person, title or email.
- Scale: every send is a job row claimed with FOR UPDATE SKIP LOCKED and a lease; a person with 5,000 queued emails
  must not delay a person with 5; the per-mailbox ceiling is the hard limit (spec 1.2).
Must hold: <inputs -> behaviour>. Prove scale with a CI-runnable load test on Postgres 16 (spec 1.2 "Proof").
```

## Expected output
- Drafts shown with the exact recipients and text; a yes approves exactly those; sends end with proof.
- A load test result for the change at the spec's scale.

## Changelog
- v1: first version.
