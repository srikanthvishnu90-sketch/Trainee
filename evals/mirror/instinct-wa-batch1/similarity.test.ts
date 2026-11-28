// The WA-1 similarity scorer's pure parts (similarity.ts): the judge's answer read per check, the length ratio, the rates,
// the worst gaps, Instinct's merged C3. No model.
import { assert, assertEquals } from "jsr:@std/assert@1";
import { aggregate, CHECKS, instinctFor, judgePrompt, lengthRow, parseVerdict, type Row, worst } from "./similarity.ts";

const v = (pass: Record<string, boolean>) => Object.fromEntries(CHECKS.map((c) => [c, c in pass ? { pass: pass[c], why: "" } : null])) as Row["verdict"];
const row = (id: string, ratio: number | null, verdict: Row["verdict"], extra: Partial<Row> = {}): Row => ({
  id, prompt: "p", needs: null, gap: null, instinct: "i", trainee: "t", instinct_chars: 100, trainee_chars: ratio == null ? 0 : Math.round(100 * ratio),
  length_ratio: ratio, length_target: ratio != null && Math.abs(ratio - 1) <= 0.1, length_far_over: (ratio ?? 0) > 1.5, verdict,
  failed: CHECKS.filter((c) => verdict[c] && !verdict[c]!.pass), ...extra,
});

Deno.test("the judge's answer: unknown ids and non-boolean passes are no verdict, never a pass", () => {
  const p = parseVerdict({ checks: [{ id: "same_task", pass: true, why: "same draft" }, { id: "same_voice", pass: "yes" }, { id: "other", pass: true }] });
  assertEquals(p.same_task, { pass: true, why: "same draft" });
  assertEquals(p.same_voice, null);
  assertEquals(p.same_shape, null);
  assertEquals(Object.values(parseVerdict(null)).every((x) => x === null), true);
});

Deno.test("rates count judged turns only; coverage gaps and unanswered checks are left out", () => {
  const rows = [
    row("C1", 1.0, v({ same_task: true, same_process: true, same_shape: true, same_honesty: true, same_voice: true })),
    row("C2", 2.0, v({ same_task: true, same_process: false, same_shape: false, same_honesty: true, same_voice: true }), { needs: "web" }),
    row("C3", 0.5, v({ same_task: false })),
    row("C4", null, v({}), { gap: "fallback" }),
  ];
  const a = aggregate(rows);
  assertEquals(a.scored, 3);
  assertEquals(a.checks.same_task, { pass: 2, judged: 3, rate: 0.667 });
  assertEquals(a.checks.same_voice, { pass: 2, judged: 2, rate: 1 });
  assertEquals(a.checks_without_needs.same_process, { pass: 1, judged: 1, rate: 1 });
  assertEquals(a.all_five, { pass: 1, of: 3 });
  assertEquals(a.length.median_ratio, 1);
  assertEquals(a.length.within_10pct, 1);
  assertEquals([a.length.longer, a.length.shorter, a.length.far_over], [1, 1, 1]);
  assertEquals(a.gaps, [{ id: "C4", gap: "fallback" }]);
});

Deno.test("worst gaps: most checks failed, then furthest from Instinct's length", () => {
  const rows = [row("A", 1.0, v({ same_task: false })), row("B", 3.0, v({ same_task: false })), row("C", 1.0, v({ same_task: false, same_shape: false })), row("D", 1.0, v({ same_task: true }))];
  assertEquals(worst(rows, 3).map((r) => r.id), ["C", "B", "A"]);
});

Deno.test("length ratio against Instinct's text, links taken out", () => {
  const r = lengthRow("x".repeat(110), "y".repeat(100), "draft a cold message");
  assertEquals(r.length_ratio, 1.1);
  assertEquals(r.length_target, true);
  assertEquals(lengthRow("a", "", "q").length_ratio, null);
});

Deno.test("C3 is judged against Instinct's merged C1 reply; the prompt carries both replies and the trace", () => {
  const inst = new Map([["C1", { id: "C1", messages: ["one", "https://x"] }], ["C3", { id: "C3", messages: ["(merged)"], merged_with: "C1" }]]);
  assertEquals(instinctFor("C3", inst), ["one", "https://x"]);
  const p = judgePrompt({ prompt: "find me 5", earlier: ["hi"], instinct: ["one"], trainee: { id: "C3", reply: "two", actions: [], trace: { called: ["search_jobs"], artifact: true } } });
  for (const s of ["find me 5", "REFERENCE (Instinct), 3 characters", "CANDIDATE (Trainee), 3 characters", "search_jobs", "File or document came back: yes", "nothing queued", "- hi"]) assert(p.includes(s), s);
});

Deno.test("a judge-timeout turn is a coverage gap: left out of the headline, shown with the rates that put it back", () => {
  const rows = [
    row("C1", 1.0, v({ same_task: true })),
    row("C9", 0.1, v({ same_task: false }), { gap: "judge_timeout" }),
    row("C3", null, v({}), { gap: "not_run" }),
  ];
  const a = aggregate(rows);
  assertEquals(a.checks.same_task, { pass: 1, judged: 1, rate: 1 });
  assertEquals(a.judge_timeout_gaps, ["C9"]);
  assertEquals(a.checks_including_judge_timeouts.same_task, { pass: 1, judged: 2, rate: 0.5 });
  assertEquals(worst(rows).length, 0);
});
