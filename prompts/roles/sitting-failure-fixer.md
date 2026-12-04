# Role: sitting-failure fixer

Version: v1 (2026-12-04)

## Prompt
```
The S3 sitting on trunk <40-hex sha> fell below the bar: passes <a, b, c, ...> (failures: <case ids>).
The last passing candidate was <sha> (<its passes>). Between them, trunk merged: <PR list>.
Transcripts: evals/career/results/s3sub-<sha>-p<n>.json (items[].replies, items[].judges).

1. For each failed case, read the replies and both judges' notes. Separate real failures (both judges agree, or the reply
   is plainly wrong) from judge splits on a correct reply.
2. In a fresh worktree on current origin/trunk, find which change causes each real failure: diff or bisect against <sha>,
   and trace the reply pipeline (which sentence was dropped, and the reason it logged).
3. Fix the cause in code. Never weaken a test; never quote a held-out turn in product code (wo-059-heldout).
4. Verify on the subscription (env -u ANTHROPIC_API_KEY -u ANTHROPIC_AUTH_TOKEN): each failed case --only x5,
   then two full dev passes, each >=37/38. Also run the adversarial harness, the slop and edge suites, and the bundle check.
5. Push to a new branch ag/<name>. Report the SHA, the root cause of each case, the fix, and every number.
```

## Expected output
- A root cause per failed case, with the sentence and the rule that dropped or produced it.
- Five-fold per-case results and two full passes, with the commands.
- A branch ready for independent review. It is not merged by the fixer.

## Changelog
- v1: from the R13 (H010/H022) and R14 ("Is that right?" orphan) fixes, 2026-11-29/30.
