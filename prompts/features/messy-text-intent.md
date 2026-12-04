# Feature: understanding messy texting ("word slop")

Version: v1 (2026-12-04). Owner's words (2026-11-29): "if they are speaking in terms of word slop, similar to how I
prompt, without technical terms, to rearrange the wording and do as much as you can". Ruling family: D-110 (restate and
act); its row is not yet in DECISIONS.md (see `docs/memory/decisions.md`). Merged parts: #918, #919, #920.
Eval: `evals/career/mass-apply-conversations/slop.ts` ($0, seed 20261129, 5 variants per scenario).

## Prompt
```
Make Trainee read this kind of message correctly: <examples, typed exactly as people text>.
Behaviour:
- Restate the goal in one line ("I read that as: ..."), naming each exclusion, then do every safe step.
- Ask at most one question.
- Act only on command-shaped asks (imperative, or yes/sure/let's/"i want you to"). Hedges ("thinkin bout applying"),
  statements, cancels ("nvm", "nah", "forget it") and pauses ("hold on", "lmk first") queue nothing.
- A trailing clause is a place only if it is a known place; "in chi, nvm" is a cancel, not a second city.
- Misspelled employers in an exclusion are matched with their real name said back; equally close matches are asked.
Must hold after: <inputs -> behaviour>.  Must not break: the clean phrasing of every MA scenario.
Run the slop benchmark (TMPDIR=/tmp/sl PGBIN=... deno run -A evals/career/mass-apply-conversations/slop.ts --label <label>)
and bash scripts/evals/regress.sh.
```

## Expected output
- Slop scores: clean mean, variant mean, "same action and card as clean" count, and "at most one question" count,
  each at or above the baseline.
- Every reviewer input from the PR as a test.

## Changelog
- v1: from #901/#918-#920 review rounds (2026-11-29/30).
