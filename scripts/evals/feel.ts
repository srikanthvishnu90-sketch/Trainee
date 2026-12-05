// The $0 feel check over the replies the eval gate already produced (supabase/functions/_shared/reply_feel.ts).
//
//   deno run -A scripts/evals/feel.ts <mass-apply results.json> [<out feel.json>]
//
// Prints, per scenario, the owner's S-check failures (S-2 to S-8, 2026-12-05) and the earlier reported feel checks, the
// scenario simplicity score (turns, questions, first-reply words, close words), the worst offenders, and the counts; writes
// them to <out> for scripts/evals/score.py, which gates the regression direction: no reply may gain words or questions
// over its baseline (`feel_replies_wq`), and no more replies may fail an S-cap (`feel_s_failing`).
// deno-lint-ignore-file no-explicit-any
import { countFeel, feelOf, questionsOf, scenarioSimplicity, simplicityOf, splitCopyable, wordsOf } from "../../supabase/functions/_shared/reply_feel.ts";

// MA14 is timing-dependent (score.py UNSTABLE): its replies are reported, never in the per-reply baseline.
const UNSTABLE = new Set(["MA14"]);
const [inPath, outPath] = Deno.args;
if (!inPath) { console.log("usage: deno run -A scripts/evals/feel.ts <mass-apply results.json> [<out feel.json>]"); Deno.exit(2); }
const run = JSON.parse(await Deno.readTextFile(inPath));
const all: { reply: string; said?: string }[] = [];
const wq: Record<string, [number, number]> = {}, simplicity: Record<string, unknown> = {};
const worst: { key: string; words: number; questions: number; s: string[] }[] = [];
let sFailing = 0;
console.log("feel (S-2..S-8 are the owner's caps; the gate is regression only: no reply gains words or questions):");
for (const r of run.results as any[]) {
  const s = r.snapshot ?? {};
  const replies: string[] = s.replies ?? [], said: string[] = s.said ?? [];
  replies.forEach((reply, i) => {
    all.push({ reply, said: said[i] });
    const prose = splitCopyable(reply).prose, words = wordsOf(prose), questions = questionsOf(prose);
    const key = `${r.id}#${i}`;
    if (!UNSTABLE.has(r.id)) wq[key] = [words, questions];
    const sf = simplicityOf(reply, { first: i === 0 });
    if (sf.length) sFailing++;
    worst.push({ key, words, questions, s: sf.map((x) => x.id) });
    for (const x of sf) console.log(`  ${r.id} turn ${i} ${x.id}: ${x.why}`);
    for (const x of feelOf(reply, said[i])) console.log(`  ${r.id} turn ${i} report ${x.id}: ${x.why}`);
  });
  const sc = scenarioSimplicity(replies);
  simplicity[r.id] = sc;
  console.log(`  ${r.id} simplicity ${sc.score}/10: turns ${sc.turns}, questions ${sc.questions}, first-reply words ${sc.firstWords}, close words ${sc.closeWords ?? "-"}`);
}
const c = countFeel(all);
worst.sort((a, b) => b.words - a.words);
console.log(`worst offenders (words): ${worst.slice(0, 5).map((w) => `${w.key} ${w.words}w ${w.questions}q [${w.s.join(",")}]`).join("; ")}`);
console.log(`feel: ${c.replies} replies, ${sFailing} fail an S-cap, ${c.over} over 400 characters (longest ${c.longest})`);
if (outPath) await Deno.writeTextFile(outPath, JSON.stringify({ ...c, s_failing: sFailing, wq, simplicity }, null, 1));
