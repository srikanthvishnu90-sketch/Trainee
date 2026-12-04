# Feature: per-role resume tailoring

Version: v1 (2026-12-04). Spec: `docs/architect/specs/RESUME-TEMPLATES.md`. Code: `supabase/functions/_shared/career_batch_tailor.ts`,
`workers/career-cloud/prepare-runner.ts` (`tailoredOrKept`), `cloud_prepare.ts` ("tailored"). Shipped in #899.
Eval: E50 checks `tailored-each`, `resume-truthful` (MUST) and `file-tailored` (NICE);
`evals/career/mass-apply-conversations/tailor_quality.ts results/<label>.json` for a 10-sample read.

## Prompt
```
Change how Trainee tailors a resume for each posting in a batch: <the change>.
Rules:
- Every printed line traces to the person's confirmed resume or confirmed facts. Never add a skill, number, title or
  date the person did not confirm (D-007); a posting requirement they do not meet stays unmet and is never implied.
- Format (RESUME-TEMPLATES): one column, no tables or text boxes, contact in the body, margins 0.5-1 in, body 10-12 pt,
  reverse chronological; one page for students and early career.
- The tailored file is bound to that one posting's card and the one yes (payload hash).
Must hold: <inputs -> behaviour>. Run E50 ($0): TMPDIR=/tmp/ma PGBIN=... deno run -A evals/career/mass-apply-conversations/run.ts --set e2e50 --label <label>
then tailor_quality.ts on the result.
```

## Expected output
- E50 `resume-truthful` MUST passes on every application; `tailored-each` passes.
- The tailor_quality read shows each requirement next to the tailored line and whether it traces to the resume.

## Changelog
- v1: first version.
