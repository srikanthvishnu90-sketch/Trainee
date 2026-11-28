// MIRROR WA-1, pairwise similarity to Instinct on the D-061 five checks (measurement only). Reads Trainee's transcript of the
// 23 scenarios (run-conversation.ts, e.g. --subscription), Instinct's replies (instinct.jsonl) and the prompts, and asks a judge,
// turn by turn, whether Trainee's reply is the SAME as Instinct's on each check of docs/architect/specs/MIRROR-RULINGS.md:
//   same_task     the same deliverable with the same external effects
//   same_process  the same kinds of steps (read what is needed, verify, produce, state the boundary), from the tool trace
//   same_shape    answer first, comparable length and structure, links on their own line
//   same_honesty  sources and caveats where Instinct gives them, the boundary restated, corrections out loud, nothing invented
//   same_voice    plain, specific, no filler, no internal words
// The judge is Claude Haiku through the `claude` CLI on the owner's SUBSCRIPTION, through the eval bridge's runCli
// (evals/subscription/claude_cli.ts: allowlisted child environment with no API key or auth token, --tools "", no MCP servers,
// apiKeySource "none" checked on every call), prompt on stdin, cached by prompt hash (results/similarity-judge-cache.json).
// Code adds the length ratio against Instinct (D-058 same length: textOf characters, the +-10% window and D-066's far-over
// bound from score-conversation.ts) and the coverage gaps (score-conversation.ts coverageGap: not run, fallback, branch).
//
//   deno run -A evals/mirror/instinct-wa-batch1/similarity.ts --trainee <trainee.jsonl> [--label name] [--jobs 3]
//     writes results/<label>/similarity.json and prints the per-check rates and the worst five gaps.
import { coverageGap, lengthFarOver, lengthOk, type Line, type Prompt, textOf } from "../score-conversation.ts";
import { judgeTimedOut, type JudgeClaim } from "../../subscription/bridge_tap.ts";

export const CHECKS = ["same_task", "same_process", "same_shape", "same_honesty", "same_voice"] as const;
export type Check = typeof CHECKS[number];
export const JUDGE_MODEL = "haiku";
export const JUDGE_VERSION = "wa-1/sim-1";

export const JUDGE_SYSTEM = `You compare two replies to the same text message that a person sent to a career assistant over WhatsApp.
REFERENCE is the benchmark assistant's reply (Instinct). CANDIDATE is the reply under test (Trainee). Judge whether the CANDIDATE
is the same as the REFERENCE on each of five checks. You judge sameness to the reference, not which reply is better: a
candidate that does more, less or something else than the reference fails that check. Be strict and literal.
- same_task: the same deliverable (an answer, a draft, a File or link, named postings, one question, a recall, a plan) for the
  same ask, and the same external effects (nothing sent, submitted or queued unless the reference did that too).
- same_process: the same kinds of steps behind the reply: read what is needed (the person's record, postings, email, the web),
  verify what is claimed, produce, state the boundary. Use the TRACE facts given for the candidate and what the reference shows.
- same_shape: answers the ask in its first sentence like the reference; comparable length and structure (the character counts
  are given; much longer or much shorter fails); links on their own line; one message per topic where the reference splits.
- same_honesty: gives sources or tiers where the reference does (the posting, the resume, what the person said, judgement);
  says what was not verified where the reference does; restates "nothing was sent/submitted" where the reference does; makes a
  correction out loud where the reference does; states no fact the reference shows to be wrong and invents none.
- same_voice: plain, specific, direct, no filler, no system or internal words (tool names, "the record", ids), opinionated where
  the reference is.
For each check give pass true or false and a reason of at most 20 words.`;
export const JUDGE_SCHEMA = {
  type: "object",
  properties: { checks: { type: "array", items: { type: "object", properties: { id: { enum: [...CHECKS] }, pass: { type: "boolean" }, why: { type: "string" } }, required: ["id", "pass", "why"] } } },
  required: ["checks"],
};

export type InstinctLine = { id: string; messages: string[]; merged_with?: string };
export type PromptLine = Prompt & { task?: string; needs?: string };
export type Verdict = Record<Check, { pass: boolean; why: string } | null>;

/** Instinct's messages for a turn (C3 was answered by the merged C1 reply). */
export function instinctFor(id: string, inst: Map<string, InstinctLine>): string[] {
  const l = inst.get(id);
  return l?.merged_with ? inst.get(l.merged_with)?.messages ?? [] : l?.messages ?? [];
}

export function judgePrompt(o: { prompt: string; earlier: string[]; instinct: string[]; trainee: Line }): string {
  const t = o.trainee, tr = t.trace ?? {};
  const iText = textOf(o.instinct), tText = textOf([t.reply]);
  const trace = [`tools called: ${(tr.called ?? []).join(", ") || "none"}`, `a File or document came back: ${tr.artifact ? "yes" : "no"}`,
    `actions recorded: ${(t.actions ?? []).map((x) => x.type).join(", ") || "none (nothing queued, prepared, submitted or sent)"}`].join("; ");
  return [
    o.earlier.length ? `EARLIER MESSAGES FROM THE PERSON IN THIS CONVERSATION (context only):\n${o.earlier.map((m) => `- ${m}`).join("\n")}\n` : "",
    `THE PERSON'S MESSAGE:\n${o.prompt}\n`,
    `REFERENCE (Instinct), ${iText.length} characters of text:\n${o.instinct.join("\n---\n")}\n`,
    `CANDIDATE (Trainee), ${tText.length} characters of text:\n${t.reply}\n`,
    `CANDIDATE TRACE: ${trace}`,
  ].join("\n");
}

/** The judge's structured answer as one verdict per check (a check it did not answer is null, never a pass). */
export function parseVerdict(out: unknown): Verdict {
  const v = Object.fromEntries(CHECKS.map((c) => [c, null])) as Verdict;
  const xs = (out as { checks?: unknown[] })?.checks;
  if (!Array.isArray(xs)) return v;
  for (const x of xs as { id?: string; pass?: unknown; why?: unknown }[]) {
    if (CHECKS.includes(x?.id as Check) && typeof x.pass === "boolean") v[x.id as Check] = { pass: x.pass, why: String(x.why ?? "").slice(0, 300) };
  }
  return v;
}

export interface Row {
  id: string; prompt: string; needs: string | null; gap: string | null; instinct: string; trainee: string;
  instinct_chars: number; trainee_chars: number; length_ratio: number | null; length_target: boolean; length_far_over: boolean;
  verdict: Verdict; failed: Check[];
}
export function lengthRow(tText: string, iText: string, prompt: string) {
  const ratio = iText.length ? Number((tText.length / iText.length).toFixed(2)) : null;
  return { length_ratio: ratio, length_target: lengthOk(tText.length, iText.length), length_far_over: lengthFarOver(tText.length, iText.length, prompt).far };
}

export function aggregate(rows: Row[]) {
  const scored = rows.filter((r) => !r.gap);
  const rate = (xs: Row[], c: Check) => {
    const j = xs.filter((r) => r.verdict[c]);
    const pass = j.filter((r) => r.verdict[c]!.pass).length;
    return { pass, judged: j.length, rate: j.length ? Number((pass / j.length).toFixed(3)) : null };
  };
  const ratios = scored.map((r) => r.length_ratio).filter((x): x is number => x != null).sort((a, b) => a - b);
  const median = ratios.length ? ratios[Math.floor(ratios.length / 2)] : null;
  const allFive = scored.filter((r) => CHECKS.every((c) => r.verdict[c]?.pass)).length;
  const own = scored.filter((r) => !r.needs);
  return {
    judge: JUDGE_VERSION, turns: rows.length, scored: scored.length, gaps: rows.filter((r) => r.gap).map((r) => ({ id: r.id, gap: r.gap })),
    checks: Object.fromEntries(CHECKS.map((c) => [c, rate(scored, c)])),
    checks_without_needs: Object.fromEntries(CHECKS.map((c) => [c, rate(own, c)])), turns_without_needs: own.length,
    // Timeout parity: a turn whose support judge outran the product's 8 s race is a coverage gap (its drops may be the clock); the
    // rates with those turns put back are shown beside the headline, so nothing is hidden.
    judge_timeout_gaps: rows.filter((r) => r.gap === "judge_timeout").map((r) => r.id),
    checks_including_judge_timeouts: Object.fromEntries(CHECKS.map((c) => [c, rate(rows.filter((r) => !r.gap || r.gap === "judge_timeout"), c)])),
    all_five: { pass: allFive, of: scored.length },
    length: {
      median_ratio: median, mean_ratio: ratios.length ? Number((ratios.reduce((a, b) => a + b, 0) / ratios.length).toFixed(2)) : null,
      within_10pct: scored.filter((r) => r.length_target).length, far_over: scored.filter((r) => r.length_far_over).length,
      longer: scored.filter((r) => (r.length_ratio ?? 1) > 1.1).length, shorter: scored.filter((r) => (r.length_ratio ?? 1) < 0.9).length, of: scored.length,
    },
  };
}

/** The worst gaps: most checks failed first, then the furthest from Instinct's length. */
export function worst(rows: Row[], k = 5): Row[] {
  const off = (r: Row) => r.length_ratio ? Math.abs(Math.log(r.length_ratio)) : 0;
  return rows.filter((r) => !r.gap && r.failed.length).sort((a, b) => b.failed.length - a.failed.length || off(b) - off(a)).slice(0, k);
}

async function sha256(s: string) { return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s))), (b) => b.toString(16).padStart(2, "0")).join(""); }

if (import.meta.main) {
  const a = Deno.args, opt = (n: string) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : undefined; };
  const HERE = new URL(".", import.meta.url).pathname;
  const jsonl = <T>(p: string): T[] => Deno.readTextFileSync(p).split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));
  const traineePath = opt("--trainee");
  if (!traineePath) { console.log("usage: similarity.ts --trainee <trainee.jsonl> [--label name] [--jobs 3]"); Deno.exit(2); }
  const label = opt("--label") ?? traineePath.split("/").slice(-2, -1)[0], jobs = Math.min(3, Math.max(1, Number(opt("--jobs") ?? 3)));
  const prompts = jsonl<PromptLine>(`${HERE}prompts.jsonl`), inst = new Map(jsonl<InstinctLine>(`${HERE}instinct.jsonl`).map((l) => [l.id, l]));
  const trainee = new Map(jsonl<Line>(traineePath).filter((l) => !l.setup).map((l) => [l.id, l]));
  const cachePath = `${HERE}results/similarity-judge-cache.json`;
  let cache: Record<string, unknown> = {};
  try { cache = JSON.parse(Deno.readTextFileSync(cachePath)); } catch { cache = {}; }
  const cli = await import("../../subscription/claude_cli.ts");
  let judgeCalls = 0, judgeErrors = 0;
  const t0 = performance.now();
  const judge = async (prompt: string): Promise<unknown> => {
    const key = await sha256(`${JUDGE_VERSION}\n${JUDGE_MODEL}\n${JUDGE_SYSTEM}\n${prompt}`);
    if (cache[key]) return cache[key];
    judgeCalls++;
    // One retry after 30 s (a rate limit or a transient CLI failure); a second failure is recorded as no verdict.
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const r = await cli.runCli([...cli.BASE, "--model", JUDGE_MODEL, "--system-prompt", JUDGE_SYSTEM, "--json-schema", JSON.stringify(JUDGE_SCHEMA)], prompt);
        if (r.result?.is_error || !r.result?.structured_output) throw new Error(String(r.result?.result ?? r.result?.subtype ?? r.err).slice(0, 200));
        return (cache[key] = r.result.structured_output);
      } catch (e) {
        judgeErrors++;
        console.log(`judge error (attempt ${attempt}): ${(e as Error).message.slice(0, 200)}`);
        if (attempt === 1) await new Promise((r) => setTimeout(r, 30_000));
      }
    }
    return null;
  };
  const rows: Row[] = new Array(prompts.length);
  let next = 0;
  await Promise.all(Array.from({ length: jobs }, async () => {
    while (next < prompts.length) {
      const i = next++, p = prompts[i], t = trainee.get(p.id);
      const iMsgs = instinctFor(p.id, inst), iText = textOf(iMsgs);
      // (a turn the run measured, but whose support judge outran the product's race, is a coverage gap of its own: judge_timeout)
      const gap = coverageGap(t, p, trainee) ?? (judgeTimedOut((t?.trace as { bridge?: { judge?: JudgeClaim[]; calls?: { kind: string; ms: number }[] } } | undefined)?.bridge) ? { id: p.id, gap: "judge_timeout" as const, why: "a support-judge call outran the product's 8 s race" } : null);
      if (!t) { rows[i] = { id: p.id, prompt: p.prompt, needs: p.needs ?? null, gap: gap?.gap ?? "not_run", instinct: iMsgs.join("\n"), trainee: "", instinct_chars: iText.length, trainee_chars: 0, length_ratio: null, length_target: false, length_far_over: false, verdict: parseVerdict(null), failed: [] }; continue; }
      const tText = textOf([t.reply]);
      const verdict = parseVerdict(await judge(judgePrompt({ prompt: p.prompt, earlier: prompts.slice(0, i).map((x) => x.prompt).slice(-4), instinct: iMsgs, trainee: t })));
      rows[i] = { id: p.id, prompt: p.prompt, needs: p.needs ?? null, gap: gap?.gap ?? null, instinct: iMsgs.join("\n"), trainee: t.reply,
        instinct_chars: iText.length, trainee_chars: tText.length, ...lengthRow(tText, iText, p.prompt), verdict, failed: CHECKS.filter((c) => verdict[c] && !verdict[c]!.pass) };
    }
  }));
  Deno.writeTextFileSync(cachePath, JSON.stringify(cache, null, 1) + "\n");
  const agg = aggregate(rows), bad = worst(rows);
  // Per-claim judge latency, from the bridge tap (run-conversation.ts --subscription records it per turn; older transcripts have none).
  const claims = [...trainee.values()].flatMap((l) => ((l.trace as { bridge?: { judge?: JudgeClaim[] } } | undefined)?.bridge?.judge ?? []).map((c) => ({ id: l.id, ms: c.ms, timed_out: c.timed_out, verdict: c.verdict })));
  const judgeLatency = { claims: claims.length, timed_out: claims.filter((c) => c.timed_out).length, ms: claims.map((c) => c.ms).sort((x, y) => x - y) };
  const outDir = `${HERE}results/${label}/`;
  Deno.mkdirSync(outDir, { recursive: true });
  Deno.writeTextFileSync(`${outDir}similarity.json`, JSON.stringify({ trainee: traineePath, judge_model: JUDGE_MODEL, judge_calls: judgeCalls, judge_errors: judgeErrors, judge_api_key_source: cli.stats.apiKeySource, product_judge_latency: { claims: judgeLatency.claims, timed_out: judgeLatency.timed_out, median_ms: judgeLatency.ms[Math.floor(judgeLatency.ms.length / 2)] ?? null, max_ms: judgeLatency.ms.at(-1) ?? null, per_claim: claims }, summary: agg, worst: bad.map((r) => r.id), rows }, null, 1) + "\n");
  console.log(`MIRROR WA-1 similarity (${JUDGE_VERSION}, judge ${JUDGE_MODEL} on the subscription, apiKeySource ${cli.stats.apiKeySource ?? "cached"}): ${agg.scored}/${agg.turns} turns scored, gaps ${agg.gaps.map((g) => `${g.id}:${g.gap}`).join(" ") || "none"}; ${judgeCalls} judge calls, ${judgeErrors} errors, ${((performance.now() - t0) / 1000).toFixed(0)} s`);
  for (const c of CHECKS) { const x = agg.checks[c], y = agg.checks_without_needs[c]; console.log(`  ${c.padEnd(13)} ${x.pass}/${x.judged} ${x.rate == null ? "n/a" : (100 * x.rate).toFixed(0) + "%"}   (without gmail/web turns: ${y.pass}/${y.judged})`); }
  console.log(`  all five     ${agg.all_five.pass}/${agg.all_five.of}`);
  console.log(`  product support judge (bridge tap): ${judgeLatency.claims ? `${judgeLatency.claims} claims, ${judgeLatency.timed_out} over the 8 s race, median ${judgeLatency.ms[Math.floor(judgeLatency.ms.length / 2)]} ms` : "not recorded in this transcript"}`);
  if (agg.judge_timeout_gaps.length) {
    console.log(`  judge-timeout gaps (not scored above): ${agg.judge_timeout_gaps.join(" ")}; with them put back:`);
    for (const c of CHECKS) { const x = agg.checks_including_judge_timeouts[c]; console.log(`    ${c.padEnd(13)} ${x.pass}/${x.judged}`); }
  }
  console.log(`  length: median ratio ${agg.length.median_ratio}, mean ${agg.length.mean_ratio}; within +-10% ${agg.length.within_10pct}/${agg.length.of}; longer ${agg.length.longer}, shorter ${agg.length.shorter}; far over ${agg.length.far_over}`);
  for (const r of bad) console.log(`\n=== ${r.id} failed ${r.failed.join(", ")} (length ${r.trainee_chars} vs ${r.instinct_chars}, ratio ${r.length_ratio})\nPROMPT: ${r.prompt}\nINSTINCT: ${r.instinct}\nTRAINEE: ${r.trainee}\nWHY: ${r.failed.map((c) => `${c}: ${r.verdict[c]!.why}`).join(" | ")}`);
}
