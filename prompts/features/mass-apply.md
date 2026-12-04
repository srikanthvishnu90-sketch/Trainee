# Feature: mass apply from one message

Version: v1 (2026-12-04). Spec: `docs/architect/specs/MASS-APPLY-SPEC-2026-10-27.md` (APL-01 to APL-xx).
Rulings: D-092 (no per-message cap), D-093 (all open questions at once, numbered), D-094 (big batch = summary + File,
one yes approves exactly the File), D-108 (VM questions gathered per batch), D-109 (late yes up to 24h if unchanged).
Eval: `evals/career/mass-apply-conversations/` (15 scenarios, MA01 to MA15; $0 runner), E50 set, and the regression gate.

## Prompt
```
Change Trainee's mass-apply behaviour: <the change>.
The person texts one message, like "apply to every data analyst role in chicago that sponsors, skip stripe", then "yes".
Rules that never move:
- Nothing is prepared without a confirmed resume (APL-01); nothing is sent without the person's yes to that exact
  batch (payload hash). A texted yes approves exactly the batch shown.
- Facts come only from what the person confirmed (D-007). Questions only the person can answer are asked once, all
  together, numbered (D-093); known facts (name, email, phone from the confirmed resume, D-095) are never asked.
- Every send ends with proof or says it is unconfirmed (D-024). LinkedIn and Indeed are refused plainly.
Scenarios that must score 10/10 after the change: <MA ids>. Scenarios that must not drop: all others.
Run: TMPDIR=/tmp/ma PGBIN=/opt/homebrew/opt/postgresql@16/bin deno run -A evals/career/mass-apply-conversations/run.ts --label <label>
and bash scripts/evals/regress.sh.
```

## Expected output
- The scorecard for every scenario before and after, by `MUST`/`NICE` check.
- No scenario's score below its baseline in `evals/baselines/regress-baseline.json`.

## Example of a 10/10 conversation (MA04, from the scorecard)
"apply to every data analyst role that's remote, but skip Stripe" then "yes": exactly the remote data analyst
postings minus Stripe on one card, one yes, each application sent once with proof (MUST 15/15, NICE 6/6).

## Changelog
- v1: from the MA rubric and the R13 rulings.
