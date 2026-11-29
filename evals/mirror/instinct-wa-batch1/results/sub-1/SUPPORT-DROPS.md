# WA-1 sub-1: why the support check dropped what it dropped

Offline analysis of `trainee-sub-1.jsonl` (the subscription run of 2026-11-28, trunk e8e0d33f6), with no model or CLI call.
Product code is unchanged. Two repro scripts in `repro/` run the product's own checks on reconstructed inputs at $0.

## What the trace records, and what it does not

- **Recorded per dropped sentence:** the sentence and code's reason.
  - Reply pipeline: `trace.piped.dropped`, as `{sentence, reason, subject}`.
  - Support layer: `trace.support.refused`, as `{sentence, why}`.
  - Research tool: `trace.research` holds counts only.
- **Not recorded:** the cited unit's text, the judge's raw verdict, the judge's latency, and the timeout flag.
  - `judgeAll` (support.ts) races every judge call against `SUPPORT_JUDGE_TIMEOUT_MS` (8 s) and returns all-"no" on a timeout.
  - The pipeline's reason ("no unit states it") is the same for a timeout as for a real "no".
  - `support.ts` alone tells them apart ("judge could not answer" against "judge: no").
- **The research tool's own drafted readings** (C9 10, C22 8, C23 10) have counts but no text.
- **When a reply was repaired** (`piped.repaired: true`), only the failures after the repair are kept (`dropped = v2.failures`). The first pass's failures are lost.
- **The dev-split partial has no traces.** The held-out harness's TurnRecord keeps route, tools, rows and reply, but no `meta.support` or `meta.piped`. Nothing there can be classified.
- **Latency.** None is recorded per call. Bridge CLI calls averaged 7.8 s (smoke run, 17 calls) and 11.0 s (dev split, 409 calls). Both are against the judge's 8 s race.
- **Web searches.** `web_searches = 0` in this transcript is a metering artifact, not evidence that the CLI did not search. `run-conversation.ts` returns from `cliFetch` before it reads `usage.server_tool_use`. The dev run's bridge stats count 64 searches.

So causes are assigned from the reason strings, from reading the code, and from offline re-runs of layer A on reconstructed ledgers. The confidence column says which.

## Counts

31 dropped sentences have text; another 28 research-tool drops have counts only.

| Cause | Sentences | Confidence |
|---|---|---|
| (a) judge timeout (8 s race, fails closed) | 7 | inferred: a correct judge must say yes (a verbatim unit, a factless offer or advice), and bridge calls average 7.8 to 11 s |
| (b) clause split (a verbless fragment judged alone) | 0 | none seen; the opposite happened once, see (f1) |
| (c) a repaired sentence lost its [E#] citations | 4 | reason string; whether tags alone would save them was not reproduced (apply-flow unit shape) |
| (d) the evidence existed but was not given to the checker | 6 (+28 suspected) | reason strings and code; the 28 research-tool drops are suspected, not proven |
| (e) genuinely unsupported (drop was correct) | 0 | none of the 31 is contradicted by what the turn's tools returned or the person said |
| (f) other | 14 | reason strings plus offline layer-A re-runs |
| **Total with text** | **31** | |

The (f) sentences break down as follows.
- **f1, line merge (1).** The repair's unpunctuated lines are joined with spaces (`runReplyPipeline`: `fresh = … .join(" ")`), so consecutive list lines become one claim. Cross-line word pairs then match no unit.
- **f2, layer-A false negative on a supported paraphrase (5).**
  - A posting title containing " - " ("Software Engineer Intern - Summer 2027") fails although the unit holds that exact title.
  - The search count "1" fails although the count unit is cited.
  - "the posted $28-$49 hourly range" fails.
  - An attribution frame ("a page on www.builtinnyc.com reports, …") fails.
  - A sentence about what the evidence lacks ("says nothing about pay") fails.
- **f3, the judge's rules refuse a legitimate ask (2).** "A question is no" and "asks anyone to … send … is no" drop a needed question or request.
- **f4, judgement or advice checked as a page fact (6).** No unit kind can ever hold "I'd …" or plan sentences on a non-research or meta turn. This applies to C15 and C23.

| Scenario | (a) | (c) | (d) | (f) | Total | WA-1 checks failed on the turn |
|---|---|---|---|---|---|---|
| C4 | | | | 1 (f1) | 1 | 5/5 |
| C9 | 6 | | | 2 (f2) | 8 (+10 research) | 5/5 |
| C10 | | | 6 | 1 (f3) | 7 | 4/5 |
| C11 | | 4 | | 1 (f3) | 5 | 5/5 |
| C15 | | | | 4 (f4) | 4 | 4/5 |
| C22 | 1 | | | 3 (f2) | 4 (+8 research) | 5/5 |
| C23 | | | | 2 (f4) | 2 (+10 research) | 4/5 |
| **Total** | **7** | **4** | **6** | **14** | **31 (+28)** | |

The C11 and C22 sentences were also untagged after the repair, so (c) applies to them too. They are filed under the cause that has to be fixed for them to stand. With a faithful ledger and every tag restored, 3 of the 4 C22 sentences still fail layer A (repro, below).

## Three examples per cause (verbatim)

No judge latency is recorded for any of them. Where the cited unit is known, it is given: either rebuilt with `Ledger.fromToolResult` from the posting the turn searched, or quoted in the reply itself.

**(a) judge timeout (inferred).** The judge said "no" (or timed out) on sentences a correct judge accepts.
1. C9: "For comparison only: PayPal, Software Engineer Intern - Summer 2027 (Chicago, IL): pay $28- $49 Hourly (Chicago, Illinois)."
   - Unit: "PayPal, Software Engineer Intern - Summer 2027 (Chicago, IL): pay $28- $49 Hourly (Chicago, Illinois)".
   - Recorded: "it states a fact and cites no evidence unit, and no unit states it".
   - The sentence is the unit said again. With a yes-judge the same check keeps it.
2. C9: "Want me to search for an internship posting?"
   - Unit: none needed (a factless offer, which the ADVICE rule says is yes).
   - Recorded: "no unit states it". A yes-judge keeps it.
3. C9: "I'd keep practicing Python out loud, starting with your approach and its complexity."
   - Advice with no fact. Recorded: "no unit states it".

**(c) a repaired sentence lost its [E#] citations.** All four are on C11 (`repaired: true`, `judgeCalls 2`, `judgeClaims 4`).
1. "The PayPal posting asks for familiarity with data structures and algorithms, while your confirmed record shows Python, React and a Computer Science and Finance BS expected June 2029, with no entry naming data structures or algorithms."
   - Recorded: "it states a fact and cites no evidence unit, and no unit holds it".
2. "The PayPal posting is open and accepts applications through Sunday, December 6th, 2026, 8 days from today." (same reason)
   - The posting's own deadline text was read: the File made on C1 holds "Applications will be accepted through Sunday, December 6th, 2026."
3. "Needed to apply to PayPal: your answer on U.S. work authorization without sponsorship, your email, phone and city (not on file), and your own sign-in to the employer's careers site, whose questions were not read." (same reason)

**(d) the evidence was there but not given to the checker.** All six are on C10: `support.ts`, whose index holds the turn's pages but not tailor_resume's result or the person's own words.
1. "It leads with Elmstead; skills read Python, JavaScript, TypeScript, React, SQL; the 7 entries the posting doesn't ask for get one line each; the 3.9 GPA is off."
   - Recorded: "layer A: no source unit holds its names and figures".
   - The facts are tailor_resume's own result this turn.
2. "Before using it, check Harbor's dates and Crestline's exact name, since you flagged both and both entries print."
   - Recorded: "judge: no" (it answered in time).
   - The person said it in the setup: "Harbor dates on my resume might conflict and I'm not 100% sure Crestline's exact name…"
3. "Not shown on your record: Java, data structures, algorithms." Recorded: "layer A: no source unit holds its names and figures".

The 28 research-tool drops are suspected (d), from the bridge's web search.
- **Counts:** C9 drafted 11 and dropped 10; C22 drafted 8 and dropped 8; C23 drafted 10 and dropped 10. All three show `from_pages: 0`.
- **What web evidence is:** `research_web.ts` builds a web passage only from `web_search_result_location.cited_text`.
  - From the API, `cited_text` is the page's own words.
  - From the bridge (`claude_cli.ts searchCall`), it is whatever the CLI model copies out of Claude Code's WebSearch output, told "word for word from that result's snippet". Those snippets are not the page text the API cites.
- **Why it is suspected, not proven:** the passages are not in the trace, so this cannot be confirmed offline. The test is to record `passages` per turn, or to replay one research turn on the API and compare.

**(f) other.**
1. f1, C4 (line merge). The repair's lines joined into one claim:
   - Sentence: "Start with your name, Sam Rivera Add your phone and email, which are not on file Then Education: Lakeshore University, BS Computer Science and Finance, Expected June 2029 Next, Skill: Python Skill: React Then Pixelforge, Founder (2023-2025): …"
   - Recorded: "'sam rivera add' is in no cited unit; 'then education' is in no cited unit; 'next' is in no cited unit; 'python skill' is in no cited unit; 'react then pixelforge' is in no cited unit".
2. f2, C22 (title with a dash). "The one current figure I have is PayPal's Software Engineer Intern - Summer 2027 posting in Chicago, which lists $28-$49 hourly."
   - Unit (rebuilt): "PayPal, Software Engineer Intern - Summer 2027 (Chicago, IL): pay $28- $49 Hourly (Chicago, Illinois)".
   - Untagged: "no unit holds it". Tagged [E1] (repro): "'software engineer intern summer' is in no cited unit".
   - In the same repro "PayPal's Chicago internship lists $28-$49 hourly [E1]." is kept, so the title with the dash is what fails.
3. f3, C10 (the request rule). "Send me the email you want at the top." Recorded: "judge: no".
   - It is the one thing the review draft needs, and the judge's ADVICE rule refuses any sentence asking the person to send.
   - Likewise on C11, "Can you legally work in the U.S. without sponsorship, as the PayPal posting requires?" falls to "A question is no".

## C1: why create_file was refused over "degree", and whether the person stated it

- **The guard.** `file_tool.ts` runs `c.turn.guard(leaves(data))`, which is `loop.ts` → `untracedFacts` (reply_guards.ts). In a clause about the person ("your …"), any word in the shared `DEGREES` list (essay_draft.ts: "bachelor", …, **"degree"**, "diploma", …) that appears in no source is a claim. The sources are:
  - the person's facts and messages;
  - this turn's tool results, cut at 12,000 characters, with a broken JSON result counting as "".
- **What the person said.** The person stated their degree in the setup: "Lakeshore University, BS Computer Science and Finance, Expected June 2029", then "Yes, that's my resume". The generic noun "degree" is in none of their words.
- **Why no tool result supplied it.** The PayPal posting's own "Currently pursuing a bachelor's or master's **degree** in computer science…" sits at character 4,853 of its 8,751-character text. `get_posting` gives the model `postingTextForModel(description)`, cut at 4,000 characters ("… [cut]"). So the word was in no tool result this turn either.
- **Repro** (`repro/c1-degree.ts`, the product's `untracedFacts` with the persona as sources):
  - `"Your degree: BS Computer Science and Finance, Lakeshore University, expected June 2029"` gives `[{"word":"degree","kind":"degree"}]`.
  - `"Your BS Computer Science and Finance degree is expected June 2029"` and the resume's own line give `[]`.
- **Verdict.** It was a false positive. The person stated the degree (BS Computer Science and Finance), and the guard refused the common noun "degree" because neither the person nor the cut posting text used that word.
- **What it cost.**
  - The turn used all six of its steps (`loop.ts` default `maxSteps` 6): search_jobs ×2, get_posting, inspect_apply_flow, create_file (refused), create_file (made).
  - The File was made, with "degree" removed (its page holds "Enrollment: Check the posting's field-of-study and enrollment requi…").
  - No step was left to write the answer, so the reply became the incomplete-turn line, "I couldn't finish all of that because it needed more steps than one reply allows…". C1 then failed all five checks.

## Which fixes would move the most WA-1 checks (estimate)

The turns touched by these causes (C1, C4, C9, C10, C11, C15, C22, C23) fail 37 of their 40 checks. The upper bounds below count a turn's failed checks if the fix lets the drafted reply stand. Product fixes need an architect ruling and a work order; nothing here was changed.

1. **Measurement first: bridge web evidence (suspected d, 28 research drops; C9, C22, C23, and C4's single source).**
   - Until research passages from the bridge are shown to match what the API cites, research turns measured on the subscription may understate Trainee.
   - Fix in the eval: record `passages` and the judge's verdict, `failed` and ms per claim in `meta`, then compare one research turn against the API. Also meter web searches in `run-conversation.ts --subscription`.
   - Up to about 14 checks across C9, C22 and C23 (14 of their 15 checks fail; C23 passes same voice), if the drafted readings were supported.
2. **Judge timeout under the bridge (a, 7 sentences, C9 and C22).**
   - Bridge calls average 7.8 to 11 s against the 8 s race, so the subscription run likely fails some judge calls closed that the API would answer.
   - Fix in the eval: give the bridge's judge calls a timeout matched to the CLI, or record `failed` and count those turns as coverage gaps.
   - This affects the same turns as fix 1 and overlaps its gain.
3. **C1: the fact guard's "degree" false positive, plus no step kept for the reply.**
   - The product fix could be either: read the generic nouns in `DEGREES` ("degree", "diploma") as claims only beside a degree name that is not the person's, or keep the last step for the answer after a refused tool call.
   - Up to 4 or 5 checks on C1, which is the benchmark's first and highest-weight turn: a plan plus live roles plus a File, where Instinct named 5 roles.
4. **Layer-A normalization and repair tags (f2 + c, 9 sentences; C9, C11, C22).**
   - The repair returns untagged sentences, and layer A misses supported paraphrases: a title with " - ", a cited count, an attribution frame.
   - Up to about 10 checks on C11 and C22, partly overlapping fix 1 on C22.
5. **Non-web evidence absent from the support index (d, C10), and advice or questions refused (f3 and f4; C10, C11, C15, C23).**
   - Index tailor_resume's result and the person's own words for the support layer. Let a needed question or request stand.
   - Up to about 8 checks on C10 and C15.

The ranking is by checks movable per fix, with fixes 1 and 2 first because they decide whether the research-turn numbers measure the product at all.

## Reproduce

```
deno run -A --no-check evals/mirror/instinct-wa-batch1/results/sub-1/repro/c22-layer-a.ts   # layer A on C22's sentences, untagged and tagged
deno run -A --no-check evals/mirror/instinct-wa-batch1/results/sub-1/repro/c1-degree.ts     # the C1 fact guard on the persona's sources
```

Both use a yes-judge stub or no judge at all, and make no model or CLI call.
