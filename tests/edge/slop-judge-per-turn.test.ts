// SLOP ADDITION 6 (evals/slop/brain.ts): the battery builds a support judge per turn, as production builds one per request. The
// judge's time budget is kept per judge object (research/support.ts decide), so a judge spent on one turn must not be the next
// turn's: the next turn gets a fresh judge and a fresh budget. No model and no network.
//   deno test -A --no-check tests/edge/slop-judge-per-turn.test.ts
import assertNode from "node:assert/strict";
import { turnJudge } from "../../evals/slop/brain.ts";
import { decide, indexPages } from "../../supabase/functions/_shared/agent/research/support.ts";

const env = { get: (k: string) => k === "CAREER_RESEARCH_REPLY" ? "on" : undefined };
const PAGE = { url: "https://brightwaterbank.example/about", title: "About Brightwater Bank", text: "Brightwater Bank is a regional bank serving small businesses in New Jersey." };
const idx = indexPages([PAGE], (s) => s, ["Brightwater Bank"], { ask: "research brightwater bank" });
const want = [{ claim: "Brightwater Bank is a regional bank serving small businesses in New Jersey.", pages: [0] }];
// A model that answers the judge "yes" for every claim after a delay longer than the turn's budget below.
const slowYes = (ms: number) => async (p: any) => {
  await new Promise((r) => setTimeout(r, ms));
  const n = JSON.parse(p.messages[0].content[0].text).length;
  return { content: [{ type: "text", text: JSON.stringify(Array(n).fill("yes")) }] };
};

Deno.test("SLOP ADDITION 6: each turn gets its own judge, so a spent budget does not carry into the next turn", async () => {
  const model = slowYes(60) as any;
  const a = turnJudge(env, model), b = turnJudge(env, model);
  assertNode.ok(a && b && a !== b, "a new judge object per turn");
  // Turn 1 spends most of its 100 ms budget on its one call (60 ms) and is answered.
  const t1 = await decide(want, idx, a, { callMs: 1000, budgetMs: 100 });
  assertNode.equal(t1.failed, false);
  // The same judge on a later turn has 40 ms left, less than one call: the outage path (what one judge per run did to the battery).
  const again = await decide(want, idx, a, { callMs: 1000, budgetMs: 100 });
  assertNode.equal(again.failed, true, "a spent judge is out of budget");
  // A new turn's judge answers.
  const t2 = await decide(want, idx, b, { callMs: 1000, budgetMs: 100 });
  assertNode.equal(t2.failed, false, "the next turn's judge has its own budget");
  assertNode.ok(t2.some((v) => v.how !== "drop"));
});
