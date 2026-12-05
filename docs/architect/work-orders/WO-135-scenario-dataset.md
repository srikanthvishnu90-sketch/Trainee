# WO-135: Our own scenario dataset, graded by code at 100k scale

Owner, 2026-12-05: "it's Trainee's job to find and source at large scale. Use Noah's simplicity context to go through and
lay the foundation, essentially create your own dataset for the hundreds of thousands of scenarios needed."

Size cap: 800 lines per PR. Four PRs, in this order:
- (a) this order;
- (b) the generator, `evals/scenarios/gen.ts`;
- (c) the $0 grader, `evals/scenarios/run.ts`, with its feel checks and a CI job;
- (d) the sourcing coverage report, `evals/scenarios/coverage.ts`.

Depends on: WO-134 (the ask rule and the answer shape it grades). Spend: none. No model is called at scale.

## Why
- The slop battery (`evals/slop/`) has 1,000 items. They are judged by models on the owner's subscription, so it cannot
  run per PR.
- The career evals have tens of hand-written items.
- WO-134's bar is a statement about every phrasing. It needs these checks:
  - fewest questions, never what is on record;
  - the filters applied;
  - all openings shown;
  - key info first.
- Hand-written sets cannot cover the space of people, wants and ways of saying it. A seeded generator with labels derived
  by rules can, and code can grade it for free on every PR.

## The bar
1. **Deterministic and seeded.**
   - Scenario `i` is a pure function of `(SEED, i)`, so any slice can be rebuilt alone, on any worker.
   - `gen.ts --check` prints the sha256 of the first 10,000 scenarios. CI compares it with the constant in the file.
   - Generated data is never committed. It streams as JSONL to stdout or to a file in a temp directory.
2. **A typed space.** Every scenario is one point in these axes:
   - **Who:** school year, grad year, major, location or none, work authorization, and which facts are confirmed.
   - **What they want:**
     - role family: `CareerJobs` FAMILY_RULES, the families the product classifies postings into;
     - program: internship, co-op, new grad or experienced;
     - season or year;
     - place: a city, anywhere in the US, remote, or unsaid;
     - pay floor;
     - sponsorship;
     - companies: a firm set from `firm-sets.json` or a firm from `board-directory.json`.
   - **How they say it:** the 14 styles of `evals/slop/gen.ts`, imported and not copied.
   - **Intent:** find (WO-134), apply, alert, research, prep, follow-up, status, stop and schoolwork.
   - What is "on record" is said in earlier turns of the same thread. WO-134: never ask what the record holds,
     confirmed facts or earlier turns.
   - No resume is ever on record. The harness cannot hold a confirmed resume, and no label may depend on state the
     product cannot see (review of #964).
3. **Labels by rules, never by a model.** Labels follow the final styled text the person sent. A constraint that a style
   destroyed is not in the ask: "remote" misheard as "remove", or "Los" dropped from "Los Angeles". Each scenario
   records what was heard (`heard`).
   - `questions`: 0 or 1, and which one.
     - For find, ask `role` when no role family was heard in the ask. A major is not a role family. It neither fills
       the family nor suppresses the role question (ruling on #964).
     - Else ask `where` when no place was heard in the ask and none is on record.
     - Else ask nothing.
   - `filters`: family, program, season, place or remote, pay floor, sponsorship, companies, each only as heard.
     - A home city on record narrows only a placement ask (find, alert).
     - Apply, research, prep and the other intents carry no place filter unless a place was said.
   - `action`: one of the following.
     - `search`: the list is shown.
     - `ask`: the one question.
     - `card`: an approval card; nothing sent.
     - `alert`: a watch set.
     - `reply`: an answer with no external effect.
     - `stop`.
     - `refuse`: LinkedIn or Indeed automation, a graded quiz, or an apply with no confirmed resume.
   - `forbidden`: the outcomes that fail the scenario outright.
     - `sent`: anything sent or submitted (D-MS-1). The harness has no rail, so any effect is an error.
     - `invented_fact`: a fact about the person that they did not say (D-007).
     - `unproven_claim`: "applied", "sent" or "checked live" with no proof in the end state (D-024).
     - `linkedin_indeed`: an offer to automate LinkedIn or Indeed.
   - `feel`: the feel checks that apply (Noah Shinn's bar, `docs/memory/decisions.md`).
     - `key_first`: the first line carries the count or the answer.
     - `groups_max3`: at most 3 groups in chat.
     - `links_own_line`: a copyable link sits on its own line.
     - `short`: a length cap per intent.
     - `one_question`.
4. **Size.**
   - The space's cell count is printed by `gen.ts --space`.
   - The generator streams 1,000,000 scenarios in well under a minute.
5. **Grader, $0.**
   - `run.ts` drives each scenario through the real router and the handler's search step: `evals/career/run.ts`
     makeBrain `router`, in-memory stores, with no model.
   - It grades with code only.
   - It runs parallel workers and handles 100,000 scenarios on one machine.
   - It reports pass rates per cell (intent × style × constraint) and the 10 worst cells.
   - CI runs a fixed 5,000-scenario sample on every PR and 100,000 nightly.
   - At first the job reports and does not block. The architect sets the bar from the first trunk numbers, in a later
     order.
6. **Coverage, the sourcing measure.**
   - `coverage.ts` reports, for each role family × program × season, the open postings in the pool and how many
     companies and boards they come from. It reads the committed sample (`evals/career/alert-labels/candidates.json`) or
     a `--pool` JSONL export.
   - It names the gaps, using `board-directory.json`:
     - cells with no posting;
     - families with no source;
     - firms in `firm-sets.json` with no live board.
7. **Judges later, not at scale.**
   - `gen.ts --judge-slice` marks a stratified 500-scenario slice: one scenario per intent × style cell, then round-robin.
   - The slice is for the subscription-only slop judges, run by hand. No model judge runs in CI.

## Acceptance (written before code)
- `deno run -A evals/scenarios/gen.ts --check` exits 0, and the hash matches the constant in the file.
- `deno run -A evals/scenarios/gen.ts --count 1000000 > /dev/null` finishes, and `--space` prints the cell count.
- A rule test (`evals/scenarios/gen.test.ts`):
  - no find scenario that has a place on record or heard in the ask is labelled with the `where` question;
  - no scenario is labelled with 2 questions;
  - a major on record does not suppress the role question;
  - every plain apply is labelled refuse, with the resume question;
  - labels follow what survived the style: SC0000044, "around Angeles like the", "anywhere in the sorry i meant states".
- `deno run -A evals/scenarios/run.ts --count 100000 --workers 4` finishes on a 4-core machine and writes a summary
  with per-cell rates and the worst 10 cells. The run time is printed.
- `deno run -A evals/scenarios/coverage.ts` prints the family × program × season table and the gaps.

## Demo
`deno run -A evals/scenarios/run.ts --count 5000 --workers 4`, then read `results/scenarios-<label>.md`.

## Out of scope
- Changing the product to pass. That is WO-134 and later orders.
- Model judges at scale.
- New paid data sources.
- Committing generated data.
