# Instinct WhatsApp benchmark, batch 1: the standard Trainee is held to

**Source.** The owner's real run of Instinct over WhatsApp, on his own linked account, 2026-11-10, 11:08 PM to 11:45 PM CT:
23 career scenarios (26 messages with the follow-ups), the replies Instinct sent, and their latencies. The owner wrote the
prompts for the evaluation, in his own texting style. Nothing in it was simulated.

**What is in the repository, and what is not.** The repository is public, so the files here carry **fictional names** in place
of every personal detail: the tester (Sam Rivera), the school (Lakeshore University), his companies and roles, the employers in
his past applications, and the tester's own startup (Waypoint, so it is never confused with Trainee). Public companies and
public pages (PayPal, Google, Citadel, its interview guide, levels.fyi) are kept as they were. Two of Instinct's replies are
redacted outright: the Google Sheet link (it carried an email address) and the three alumni leads in C19 (real people's names and
profile links). The verbatim transcript stays with the owner.

| File | What it is |
|---|---|
| `prompts.jsonl` | The 26 messages in the order sent: `{id, sent_at_ct, gap_s, prompt, task, needs?}`. `needs` marks a turn Instinct answered from something Trainee does not have here (`gmail`, `gmail+sheets`, `web`). |
| `instinct.jsonl` | Instinct's replies per turn, every message of a multi-message reply in order, and the latency. C1 and C3 were answered by one merged reply and one File. |
| `persona.json` | What Instinct knew about the tester, as three unscored setup turns: the resume pasted, "yes, that's my resume", and the corrections he had told it (the outdated GPA, the conflicting dates, the uncertain company name). Gmail and Sheets were not seeded before D-065. |
| `world.ts` | D-065: the runner's test world, like Instinct's: the recorded PayPal Workday posting and the recorded remote NVIDIA posting on the board (served from `tests/fixtures/posting-reads/`), a stub Gmail with the persona's fictional application confirmations, and on live runs only the research reader's public GETs. Everything else is refused and recorded. |
| `results/` | The live runs: Trainee's transcript and the score of each turn against Instinct's. |

**Limits the benchmark states (from the owner's write-up).** One account with its full history: this is one user with context,
not 1,000 fresh users. Applying, batch applying and outreach were tested only to the preparation boundary. The tracker sheet was
checked directly; the two resume PDFs were delivered but their contents were not inspected. One factual error was observed and
later self-corrected by Instinct (C6, corrected in C16). The WhatsApp session logged out after C23.

## Running it

At $0, the real handler with a scripted model (what code decides, not what the model says):

```
CI=true deno test -A --no-check --import-map=tests/flow/supabase-npm.json tests/architect/mirror-wa-batch1-handler.test.ts
CI=true deno run -A --no-check --import-map=tests/flow/supabase-npm.json evals/mirror/run-conversation.ts --dry-run \
  --conv evals/mirror/instinct-wa-batch1/prompts.jsonl --persona evals/mirror/instinct-wa-batch1/persona.json
```

With the real model: a push to `ci/mirror-conversation` runs `.github/workflows/mirror-conversation.yml` on the request in
`evals/mirror/run-request.json` (approval `D-057`, at most $3 in total, reserved at the shared $70 ledger first).

## On the subscription, with a pairwise judge (`results/sub-1/`)

The same 26 messages, answered by the real model through the D-089 bridge (`claude -p` on the owner's subscription; no API key,
apiKeySource `none` on every call, $0 API spend), then judged turn by turn against Instinct's reply on the five D-061 checks
(same task, same process, same shape, same honesty, same voice) by Claude Haiku on the same subscription, cached by prompt
hash in `results/similarity-judge-cache.json`. The length ratio (D-058) is code's: `textOf` characters, Trainee over Instinct.

```
TMPDIR=/tmp/tms PGBIN=/opt/homebrew/opt/postgresql@16/bin deno run -A --no-check --import-map=tests/flow/supabase-npm.json \
  evals/mirror/run-conversation.ts --subscription --conv evals/mirror/instinct-wa-batch1/prompts.jsonl \
  --persona evals/mirror/instinct-wa-batch1/persona.json --out evals/mirror/instinct-wa-batch1/results/sub-1/trainee-sub-1.jsonl
deno run -A --no-check evals/mirror/instinct-wa-batch1/similarity.ts --trainee evals/mirror/instinct-wa-batch1/results/sub-1/trainee-sub-1.jsonl --label sub-1 [--jobs 1-3]
```

`sub-1` (2026-11-28, trunk e8e0d33f6 plus the runner commit): 26/26 turns run, no coverage gap, 93 model calls, no CLI
error, 41 min wall (1,148 s inside the turns). The judge: 26 calls, 0 errors, 204 s.

| Check | Same as Instinct | Without the gmail/web turns |
|---|---|---|
| same task | 7/26 (27%) | 7/20 |
| same process | 11/26 (42%) | 10/20 |
| same shape | 9/26 (35%) | 9/20 |
| same honesty | 6/26 (23%) | 4/20 |
| same voice | 14/26 (54%) | 12/20 |
| all five | 2/26 | |

Length: median ratio 0.95 (mean 0.94); within +-10% of Instinct on 6/26; 8 longer, 12 shorter; 1 far over (D-066).
The worst gaps are research turns that came back empty (C9 "I couldn't verify an answer to that from what I read.", C22,
C23: the support check dropped 10 of 10 to 11 drafted sentences as unsupported; the bridge's web search returns Claude
Code's snippets, not the API's, so part of this may be the bridge), C1 (create_file refused for an unsourced "degree", the
turn ran out of steps), C4 (one relayed source, no pick) and C16 (no out-loud correction). The judge is one Haiku call per
turn: a measurement of sameness, not a person's reading.

### What a subscription run records per turn (`trace.bridge`, `trace.reader_pages`)

`run-conversation.ts` taps every model call on a live or subscription run (`evals/subscription/bridge_tap.ts`; eval code only,
the product is unchanged). Per turn, the tap records the following.

- `bridge.judge`: each support-judge claim, with the passage the judge was shown (the cited unit's text), the verdict, the call's
  latency in ms, and `timed_out`. A claim is timed out when its call took longer than the product's 8 s race
  (`SUPPORT_JUDGE_TIMEOUT_MS`); the product then counted it as "no", whatever the judge said later.
  Since R13 (2026-11-29) a `--subscription` run sets the judge's clock to the CLI's, 60 s a call and 120 s a turn
  (`claude_cli.ts SUB_JUDGE_CALL_MS`, `support.ts setJudgeClockForSubscription`, printed at the start of the run); the product's
  clock stays 8 s and 15 s, and a timeout is still "no". Runs before R13 (`sub-1`, `r13-base`) were measured with 8 s.
- `bridge.judge_total_ms` and `judge_over_budget`: all of the turn's judge calls together, against `SUPPORT_JUDGE_BUDGET_MS`
  (15 s).
- `bridge.web`: each web search, with its queries, its results and the passages as received (the citations' `cited_text`),
  and the searches counted from `usage.server_tool_use`. `web_searches` in the run's last line is metered from that too
  (it read 0 on every subscription run before).
- `bridge.research`: each research draft call, with the pages exactly as the drafting model got them and the lines it drafted.
- `reader_pages`: the research reader's public GETs on a live run (url, status, size, the first 1,500 characters).

`similarity.ts` makes a turn whose judge outran that clock (one call over 8 s, or 15 s in all) a coverage gap (`judge_timeout`).
It prints the rates without those turns as the headline, and the rates with them put back beside it, so nothing is hidden. The
per-claim latencies are in `similarity.json` (`product_judge_latency`).

### Plan, not run: C9 replayed once on the API (needs the owner's written spend approval)

The point is to compare the API's web passages and judge latency with the bridge's on the turn that lost 10 of 11 drafted
lines (`results/sub-1/SUPPORT-DROPS.md`). `replay-c9.jsonl` holds C9 alone, sent after the persona's three setup turns.

Through the documented path (the workflow reserves the cap at the shared ledger first, then settles it), set
`evals/mirror/run-request.json` to
`{ "label": "api-c9-1", "approval": "D-0xx", "budget_usd": 0.75, "conv": "evals/mirror/instinct-wa-batch1/replay-c9.jsonl", "persona": "evals/mirror/instinct-wa-batch1/persona.json" }`
and push it to `ci/mirror-conversation`. The workflow runs:

```
deno run -A --no-check --import-map=tests/flow/supabase-npm.json evals/mirror/run-conversation.ts --live --budget-usd 0.75 \
  --conv evals/mirror/instinct-wa-batch1/replay-c9.jsonl --persona evals/mirror/instinct-wa-batch1/persona.json --out <transcript>
```

The same file is then run on the subscription at $0 (`--subscription`, same `--conv` and `--persona`), so the two compare like
for like.

**Cost estimate.**
- C9 alone metered $0.2348, $0.2527, $0.3175, $0.2460 and $0.2513 on live-5 to live-9 (mean $0.26, max $0.32).
- The three setup turns cost about $0.11 (live-8 and live-9: the run total less the turns).
- Expected about $0.37, at most about $0.45. The cap is $0.75 because the runner starts a turn only with $0.50 of the cap left
  (`TURN_RESERVE_USD`).
- The whole 26-turn conversation instead would be about $3.0 to $3.4 (live-7 to live-9); cap $4.
