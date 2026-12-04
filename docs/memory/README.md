# Project memory (read this first)

This folder is the durable memory for anyone working on Trainee: people, Claude sessions and their agents.
Read it at the start of every session. Update it as part of finishing every task (see "Definition of done").

| File | What it holds | Source of truth it points to |
|---|---|---|
| [decisions.md](decisions.md) | The recent owner and architect rulings, one line each, plus known gaps in the log | `docs/architect/DECISIONS.md` (the full table, newest last) |
| [architecture.md](architecture.md) | The system map, the release pipeline, live infrastructure facts | `docs/architect/ARCHITECTURE.md`, `docs/launch/TRAINEE-GO-LIVE.md` |
| [conventions.md](conventions.md) | How work is done here: review, merge, ledger, tests, billing, agents | `CLAUDE.md`, `docs/architect/PROCESS.md` |
| [failures-and-fixes.md](failures-and-fixes.md) | What broke, why, and the rule that came out of it | `evals/career/ROOT-CAUSES.md` (eval failures in depth) |
| [open-questions.md](open-questions.md) | Decisions waiting on the owner, and work that is parked | — |

## Definition of done (every task)

A task is done only when all of these hold:
1. The change is merged through a PR with an independent review line in `docs/architect/approvals.txt` (S2).
2. Tests were added or a labelled "Architect amendment" was made under a recorded ruling; no test was weakened.
3. If a ruling was made, it is a row in `docs/architect/DECISIONS.md` and a line in `decisions.md` here.
4. If something broke on the way, it is a line in `failures-and-fixes.md` with the rule it produced.
5. Anything left undecided is in `open-questions.md`, with who decides.
6. If the change touches the reply path, the eval gate (`bash scripts/evals/regress.sh`) passes against `evals/baselines/regress-baseline.json`.

## Not here on purpose
- Secrets, tokens and personal details: never written to the repo (`tests/no-secrets.test.cjs`).
- Per-session status: the owner's running log lives outside the repo; copy anything durable into this folder.
