# How Trainee is built: prompts, memory, skills and eval loops

Trainee is a career agent that works over text (Telegram, WhatsApp, iMessage). It finds roles, tailors a resume per
role, and applies after the person says yes to the exact application. One founder runs it with Claude as the architect
and a team of Claude agents as builders and reviewers. Every number below was produced by a command run on
2026-12-04 against this repository (commands in brackets).

## 1. Prompts and specs: every change starts from a written brief
- **18 feature specs** in `docs/architect/specs/` (mass apply, networking, resume templates, task universe …) and
  **77 work orders** in `docs/architect/work-orders/`, each with why, exact files, acceptance tests written first, a demo
  and a size cap. [`ls docs/architect/specs/*.md | wc -l`; `ls docs/architect/work-orders/WO-*.md | wc -l`]
- **Versioned, paste-ready prompts** for each agent role (builder, independent reviewer, sitting-failure fixer, eval
  improver) and each major feature, in `prompts/`. The product's own prompts (brain, support judge, eval judges) are
  indexed in `prompts/runtime/INDEX.md` and versioned by git.

## 2. Memory: decisions survive across sessions and agents
- **121 recorded rulings** in `docs/architect/DECISIONS.md`, each quoting who decided and when.
  [`grep -cE '^\| D-[0-9]' docs/architect/DECISIONS.md`]
- `docs/memory/`, loaded at the start of every session by `CLAUDE.md`: decisions, architecture and live infrastructure
  facts, conventions, failures-and-fixes (each incident with the rule it produced), and open questions with who decides.
- Updating memory is part of the definition of done for every task.

## 3. Skills: repeated workflows are scripted, not remembered
- Six project skills in `.claude/skills/`: release, S3 sitting, independent PR review, merge-and-ledger, end-to-end
  Telegram flows, and production health. Each has a trigger, steps, commands and checks.
- The release tooling (sitting, pack, merge, ledger, cut, gate watch) is versioned in `scripts/release/`. It used to live
  in a session's scratch folder, and part of it was lost when that folder was cleaned (see failures-and-fixes.md).

## 4. Eval loops: nothing ships on a feeling
- **Release gate (S3):** 5 passes of a 38-case dev set on the owner's Claude subscription, two model judges, and every
  pass must score at least 37/38. The first sitting recorded for a code version decides; it cannot be re-rolled.
  **13 sittings recorded; 3 met the bar.** [`python3 scripts/metrics/shipping-log.py`]
- **Per-PR regression gate ($0, deterministic, in CI):** 15 mass-apply conversation scenarios plus 80 texting-slop
  variants run through the real handler with a scripted model (75 variants are gated: MA14 is left out of both runners'
  gated numbers because it is timing-dependent). The current baseline on trunk:
  mass-apply 8.79/10 over the 14 gated scenarios (MUST checks 105/117; MA14 is reported, not gated, because it is
  timing-dependent); slop variants that act like the clean phrasing 26/75; at most one question
  75/75; the reviewer's tricky list inputs queued right 14/54. On the same commit, two runs gave identical numbers; a third, under load, moved MA14
  (now reported, not gated) and one slop count by one.
  [`bash scripts/evals/regress.sh`] A PR that lowers any number fails CI (`.github/workflows/eval-regress.yml`).
- **Feel check ($0, code only, in the same gate):** every mass-apply reply is read against the owner's S-caps
  (2026-12-05: at most one question, 25 words for a first reply and 20 after, a one-line close of 12 words with no menu,
  one next step, assume instead of asking, no filler, a File only past ~5 lines) and a scenario simplicity score, plus the
  earlier reported checks (`supabase/functions/_shared/reply_feel.ts`, `scripts/evals/feel.ts`). Most replies fail the
  caps today (56 of 58), so the gate is the regression direction: no reply gains words or questions over
  `feel_reply_wq` (per reply, keyed by scenario and turn intent; a new reply is held to its S-cap) and `feel_scenario_wq` (per-scenario totals), `feel_reply_sids` (no reply gains an S-id) and `feel_simplicity` (no scenario score drops), and `feel_s_failing` and `feel_over` may not rise. A fenced block or a "Draft:" tail is copyable only when it reads as a message to send (a greeting, sign-off or recipient line, and no question put to the person). Over 400 characters: 23 of 58 before (longest
  24,424), 2 after.
- **Improve loop:** `scripts/evals/improve-loop.sh` runs the eval, summarizes failing checks, asks Claude for one
  product-code fix, reruns, and keeps the change only if nothing drops and something improves. Kept changes go to review.
- **Independent review on every merge:** 478 approval lines in `docs/architect/approvals.txt`, 338 of them independent
  reviews pinned to the exact commit reviewed. [`grep -cE '^[0-9]+ [0-9a-f]{40} ' docs/architect/approvals.txt`]
- **Tests:** 1,826 test files; 764 architect acceptance test files at the top level of `tests/architect/` (836 including
  its subfolders). [`find tests -name '*.test.*' | wc -l`; `ls tests/architect/*.test.ts | wc -l`]

## 5. Shipping cadence (from git, `docs/metrics/shipping-log.md`)
| ISO week | product PRs merged | releases | production deploy runs (succeeded) |
|---|---|---|---|
| 2026-W43 | 107 | 0 | 0 (0) |
| 2026-W44 | 155 | 0 | 30 (5) |
| 2026-W45 | 183 | 13 | 18 (5) |
| 2026-W46 | 181 | 1 | 1 (0) |
| 2026-W47 | 17 | 0 | 0 (0) |
| 2026-W48 | 16 | 4 | 3 (1) |
| 2026-W49 | 27 | 1 | 2 (0) |

5,357 commits on trunk since 2026-09-27. [`git rev-list --count origin/trunk`]

## What the numbers say, plainly
- Throughput was very high in W43 to W46. It fell when the bar rose: from W46, every merge needs an independent review
  line, and every release needs a 5-pass sitting at 95%. Most recent weeks are spent in review rounds (the three
  safety PRs from 2026-11-30 took 15, 12 and 11 commits each to pass review), not in typing code.
  [`gh pr view <n> --json commits`]
- Only 3 of 13 sittings met the bar, and 11 of 54 production deploy runs in these weeks succeeded. The bar is strict
  on purpose: the sitting caught a reply that opened with an orphaned "Is that right?", and independent review caught a
  change that would have credited a skill from "I used to know Tableau". Neither reached users.
- The biggest open product gap the $0 gate shows: messy texting. Only 26 of 75 slop variants act like their clean
  phrasing on trunk, and only 14 of 54 tricky list asks queue the right batch.
