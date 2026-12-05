// The $0 feel check over the replies the eval gate already produced (supabase/functions/_shared/reply_feel.ts).
//
//   deno run -A scripts/evals/feel.ts <mass-apply results.json> [<out feel.json>]
//
// Prints each scenario's feel failures (GATE for length, points and the "Yes to what" family; report for the rest) and the
// counts over every reply; writes them to <out> for scripts/evals/score.py, which gates `feel_gating` against the baseline.
// deno-lint-ignore-file no-explicit-any
import { countFeel, feelOf } from "../../supabase/functions/_shared/reply_feel.ts";

const [inPath, outPath] = Deno.args;
if (!inPath) { console.log("usage: deno run -A scripts/evals/feel.ts <mass-apply results.json> [<out feel.json>]"); Deno.exit(2); }
const run = JSON.parse(await Deno.readTextFile(inPath));
const all: { reply: string; said?: string }[] = [];
const per: Record<string, { gating: number; reported: number }> = {};
console.log("feel (gating: length > 400 outside a copyable block, > 3 points, the \"Yes to what\" family; the rest reported):");
for (const r of run.results as any[]) {
  const s = r.snapshot ?? {};
  const replies: string[] = s.replies ?? [], said: string[] = s.said ?? [];
  per[r.id] = { gating: 0, reported: 0 };
  replies.forEach((reply, i) => {
    all.push({ reply, said: said[i] });
    const f = feelOf(reply, said[i]);
    if (!f.length) return;
    if (f.some((x) => x.gating)) per[r.id].gating++; else per[r.id].reported++;
    for (const x of f) console.log(`  ${r.id} turn ${i} ${x.gating ? "GATE  " : "report"} ${x.id}: ${x.why}`);
  });
}
const c = countFeel(all);
console.log(`feel: ${c.replies} replies, ${c.over} over ${400} characters (longest ${c.longest}), ${c.gating} with a gating failure, ${c.failing} with any failure`);
if (outPath) await Deno.writeTextFile(outPath, JSON.stringify({ ...c, per }, null, 1));
