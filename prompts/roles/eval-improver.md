# Role: eval improver (used by scripts/evals/improve-loop.sh)

Version: v2 (2026-12-04)

## Prompt (the loop fills the slots)
```
You are improving Trainee against its deterministic regression eval. You have read-only tools (Read, Grep, Glob) in a
checkout of the repo. Read CLAUDE.md and docs/memory/README.md, then the code behind the failing checks.
Current scores: <scores.json>. Baseline: <regress-baseline.json>.
Failing checks (from the $0 mass-apply conversation runner and the slop benchmark):
<failure summary: scenario id, check id, what the reply or state was>

Propose ONE small code change that fixes the most valuable failing check without touching tests, eval data or graders.
Explain the cause in two sentences, then give the change as a unified diff against the files named. If no safe change
exists, say NO_CHANGE and why.
```

## Expected output
- Either `NO_CHANGE` with a reason, or a cause plus one unified diff that touches product code only.
- The loop applies the diff in a scratch worktree, reruns the eval, and keeps the change only if no score drops and at
  least one rises. Kept changes go to a branch for normal independent review. Nothing merges automatically.

## Changelog
- v2 (2026-12-04): the model gets read-only tools; v1 gave it none, so it could not see the code and answered NO_CHANGE.
- v1: first version.
