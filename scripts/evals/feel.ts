// The $0 feel check over the replies the eval gate already produced (supabase/functions/_shared/reply_feel.ts).
//
//   deno run -A scripts/evals/feel.ts <mass-apply results.json> [<out feel.json>]
//
// Prints, per scenario, the owner's S-check failures (S-2 to S-8, 2026-12-05) and the earlier reported feel checks, the
// scenario simplicity score (turns, questions, first-reply words, close words), the worst offenders, and the counts; writes
// them to <out> for scripts/evals/score.py, which gates the regression direction: no reply may gain words or questions
// over its baseline (`feel_reply_wq`, keyed scenario|turn intent|occurrence so an inserted turn does not shift the keys), a
// reply with no baseline is held to its S-cap, no scenario's total words or questions may rise (`feel_scenario_wq`), and
// no more replies may fail an S-cap (`feel_s_failing`), no reply may gain an S-id it lacked (`feel_reply_sids`), and no
// scenario's simplicity score may drop (`feel_simplicity`).
// deno-lint-ignore-file no-explicit-any
import { countFeel, feelOf, questionsOf, scenarioSimplicity, simplicityOf, splitCopyable, wordsOf } from "../../supabase/functions/_shared/reply_feel.ts";

// MA14 is timing-dependent (score.py UNSTABLE): its replies are reported, never in the per-reply baseline.
const UNSTABLE = new Set(["MA14"]);
const [inPath, outPath] = Deno.args;
if (!inPath) { console.log("usage: deno run -A scripts/evals/feel.ts <mass-apply results.json> [<out feel.json>]"); Deno.exit(2); }
const run = JSON.parse(await Deno.readTextFile(inPath));
const all: { reply: string; said?: string }[] = [];
const sids: Record<string, string[]> = {};
const wq: Record<string, [number, number]> = {}, caps: Record<string, number> = {}, scenarioWq: Record<string, [number, number]> = {};
const simplicity: Record<string, any> = {};
const worst: { key: string; words: number; questions: number; s: string[] }[] = [];
let sFailing = 0;
console.log("feel (S-2..S-8 are the owner's caps; the gate is regression only: no reply gains words or questions):");
for (const r of run.results as any[]) {
  const s = r.snapshot ?? {};
  const replies: string[] = s.replies ?? [], said: string[] = s.said ?? [], intents: (string | null)[] = s.intents ?? [];
  const seen: Record<string, number> = {};
  if (!UNSTABLE.has(r.id)) scenarioWq[r.id] = [0, 0];
  replies.forEach((reply, i) => {
    all.push({ reply, said: said[i] });
    const prose = splitCopyable(reply).prose, words = wordsOf(prose), questions = questionsOf(prose);
    const intent = String(intents[i] ?? "none"), n = seen[intent] = (seen[intent] ?? -1) + 1;
    const key = `${r.id}|${intent}|${n}`;
    if (!UNSTABLE.has(r.id)) {
      wq[key] = [words, questions]; caps[key] = i === 0 ? 25 : 20;
      scenarioWq[r.id][0] += words; scenarioWq[r.id][1] += questions;
    }
    const sf = simplicityOf(reply, { first: i === 0 });
    if (!UNSTABLE.has(r.id)) sids[key] = [...new Set(sf.map((x) => x.id))].sort();
    if (sf.length) sFailing++;
    worst.push({ key, words, questions, s: sf.map((x) => x.id) });
    for (const x of sf) console.log(`  ${r.id} turn ${i} ${x.id}: ${x.why}`);
    for (const x of feelOf(reply, said[i])) console.log(`  ${r.id} turn ${i} report ${x.id}: ${x.why}`);
  });
  const sc = scenarioSimplicity(replies);
  if (!UNSTABLE.has(r.id)) simplicity[r.id] = sc;
  console.log(`  ${r.id} simplicity ${sc.score}/10: turns ${sc.turns}, questions ${sc.questions}, first-reply words ${sc.firstWords}, close words ${sc.closeWords ?? "-"}`);
}
const c = countFeel(all);
worst.sort((a, b) => b.words - a.words);
console.log(`worst offenders (words): ${worst.slice(0, 5).map((w) => `${w.key} ${w.words}w ${w.questions}q [${w.s.join(",")}]`).join("; ")}`);
console.log(`feel: ${c.replies} replies, ${sFailing} fail an S-cap, ${c.over} over 400 characters (longest ${c.longest})`);
if (outPath) await Deno.writeTextFile(outPath, JSON.stringify({ ...c, s_failing: sFailing, wq, caps, scenario_wq: scenarioWq, sids, simplicity }, null, 1));
