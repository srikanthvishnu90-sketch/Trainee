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
