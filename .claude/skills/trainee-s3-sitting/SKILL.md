---
name: trainee-s3-sitting
description: Run the S3 release quality sitting (5 passes of the 38-case dev set on the owner's Claude subscription, every pass ≥37/38) on one trunk SHA, then pack and push the record. Use before any release, or when asked whether a candidate meets the quality bar.
---

# S3 subscription sitting (D-091)

## Before you start
- Pick the SHA you will release. The FIRST sitting recorded for a reply-code and eval-code tree decides; a failed
  sitting cannot be retried on the same tree. Only sit a tree whose reviews are done.
- Check billing: `env -u ANTHROPIC_API_KEY -u ANTHROPIC_AUTH_TOKEN claude -p --model haiku --output-format stream-json --verbose --tools "" --strict-mcp-config <<< "ok"`
  must show `apiKeySource: none`.
- Quiet the machine: tell every agent to run single test files only. Check `sysctl -n vm.loadavg` (below about 12).

## Run
1. `bash scripts/release/sitting.sh <40-hex sha> > sitting.log 2>&1 &` (about 60-90 minutes for 5 passes).
2. Read results as they land: `grep -E "RESULT|BELOW" sitting.log`.
3. When `=== SITTING DONE` appears: `bash scripts/release/pack-sitting.sh <sha>`. It pushes to `ci/brain-eval` even
   when the sitting is below the bar; that is required.

## Reading a failure
- Per-case transcripts: `evals/career/results/s3sub-<sha>-p<n>.json` (`items[].replies`, `items[].judges`).
- A "judge split" (one judge passes, one fails) on a correct reply is noise; a failure both judges agree on is a bug.
- Write each real cause in `evals/career/ROOT-CAUSES.md` and `docs/memory/failures-and-fixes.md`.

## Never
- Never re-sit the same tree hoping for a pass. Change the reply code (with review) and sit the new tree.
- Never run the sitting with an API key in the environment.
