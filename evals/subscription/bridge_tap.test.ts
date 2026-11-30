// The bridge tap (bridge_tap.ts): it reads the support judge's claims and answer, web search passages and counts, and each
// call's latency, and never changes a request or an answer. No CLI, no model.
import { assert, assertEquals } from "jsr:@std/assert@1";
import { emptyEvents, judgeClaims, judgeTimedOut, kindOf, tap, tapSummary, webCall } from "./bridge_tap.ts";
import { SUPPORT_JUDGE_SYSTEM, supportJudgePayload } from "../../supabase/functions/_shared/agent/research/support.ts";

const URL_ = "https://api.anthropic.com/v1/messages";
// The judge's request exactly as the product builds it (support.ts supportJudgePayload, sent the way supportJudgeVia sends it).
const judgeBody = (claims: { claim: string; source: string }[]) => {
  const p = supportJudgePayload(claims);
  return { model: "claude-sonnet-5-5", system: p.system, max_tokens: p.max_tokens, messages: p.messages.map((m) => ({ role: m.role, content: [{ type: "text", text: m.content }] })) };
};
const answer = (text: string) => ({ content: [{ type: "text", text }], usage: { input_tokens: 1, output_tokens: 1 } });

Deno.test("kinds: the support judge by its own system prompt, web search by its tool, JSON calls, the brain", () => {
  assertEquals(kindOf(judgeBody([{ claim: "c", source: "s" }])), "judge");
  assertEquals(kindOf({ system: [{ type: "text", text: SUPPORT_JUDGE_SYSTEM }] }), "judge");
  assertEquals(kindOf({ tools: [{ type: "web_search_20260209", name: "web_search" }] }), "web");
  assertEquals(kindOf({ output_config: { format: { type: "json_schema" } } }), "json");
  assertEquals(kindOf({ system: "You are Trainee", tools: [{ name: "search_jobs", input_schema: {} }] }), "brain");
});

Deno.test("judge claims: the passage shown, the verdict, the latency; over 8 s is the product's timeout; a bad answer is no verdict", () => {
  const b = judgeBody([{ claim: "PayPal pays $28-$49 hourly", source: "PayPal ...: pay $28- $49 Hourly" }, { claim: "Want me to search?", source: "what this chat read" }]);
  const ok = judgeClaims(b, answer('["yes","no"]'), 3200);
  assertEquals(ok.map((c) => [c.claim, c.source.slice(0, 6), c.verdict, c.ms, c.timed_out, c.answered]), [["PayPal pays $28-$49 hourly", "PayPal", "yes", 3200, false, true], ["Want me to search?", "what t", "no", 3200, false, true]]);
  const late = judgeClaims(b, answer('["yes","yes"]'), 9100);
  assert(late.every((c) => c.timed_out && c.verdict === "yes"));
  const bad = judgeClaims(b, answer('["yes"]'), 100);
  assert(bad.every((c) => c.verdict === null && !c.answered));
  assert(judgeClaims(b, null, 100).every((c) => c.verdict === null));
});

Deno.test("web search: queries, results, the passages as received, and the searches counted from usage", () => {
  const w = webCall({ content: [
    { type: "server_tool_use", id: "s1", name: "web_search", input: { query: "citadel new grad pay" } },
    { type: "web_search_tool_result", tool_use_id: "s1", content: [{ type: "web_search_result", url: "https://www.citadel.com/careers/x", title: "Citadel" }] },
    { type: "text", text: "Base is", citations: [{ type: "web_search_result_location", url: "https://www.citadel.com/careers/x", cited_text: "$235,000 - $300,000" }] },
  ], usage: { server_tool_use: { web_search_requests: 2 } } }, 15000);
  assertEquals(w, { queries: ["citadel new grad pay"], results: [{ url: "https://www.citadel.com/careers/x", title: "Citadel" }], passages: [{ url: "https://www.citadel.com/careers/x", cited_text: "$235,000 - $300,000" }], searches: 2, ms: 15000 });
});

Deno.test("the tap records into the turn's sink, measures latency, and passes request and answer through unchanged", async () => {
  let t = 0;
  const now = () => t;
  const sinks = { a: emptyEvents(), b: emptyEvents() };
  let at: "a" | "b" = "a", seen = "";
  const call = async (req: Request) => { seen = await req.text(); t += 9000; return Response.json(answer('["no"]')); };
  const f = tap(call, () => sinks[at], now);
  const body = judgeBody([{ claim: "x", source: "y" }]);
  const res = await f(new Request(URL_, { method: "POST", body: JSON.stringify(body) }));
  assertEquals(seen, JSON.stringify(body));
  assertEquals((await res.json()).content[0].text, '["no"]');
  at = "b";
  t = 0;
  await f(new Request(URL_, { method: "POST", body: JSON.stringify({ system: "brain", messages: [] }) }));
  assertEquals(sinks.a.judge.map((c) => [c.verdict, c.ms, c.timed_out]), [["no", 9000, true]]);
  assertEquals(sinks.b.calls.map((c) => c.kind), ["brain"]);
  assertEquals(sinks.b.judge.length, 0);
  const s = tapSummary(sinks.a);
  assertEquals([s.n_calls, s.judge_calls, s.judge_claims, s.judge_timed_out, s.judge_max_ms], [1, 1, 1, 1, 9000]);
  assert(judgeTimedOut(sinks.a));
  assert(!judgeTimedOut(sinks.b));
  assert(!judgeTimedOut(null));
});

Deno.test("a call that throws (the API path's own abort) is recorded unanswered, and the error is passed on", async () => {
  let t = 0;
  const ev = emptyEvents();
  const f = tap(async () => { t += 8001; throw new DOMException("timed out", "TimeoutError"); }, () => ev, () => t);
  let threw = false;
  try { await f(new Request(URL_, { method: "POST", body: JSON.stringify(judgeBody([{ claim: "x", source: "y" }])) })); } catch { threw = true; }
  assert(threw);
  assertEquals(ev.calls, [{ kind: "judge", ms: 8001, status: 0 }]);
  assertEquals(ev.judge.map((c) => [c.verdict, c.timed_out, c.answered]), [[null, true, false]]);
});

Deno.test("a research draft call: the pages as the drafting model got them, and its draft", async () => {
  const { marketDraftPayload } = await import("../../supabase/functions/_shared/agent/research/market.ts");
  const p = marketDraftPayload("citadel new grad pay", [{ url: "https://www.citadel.com/careers/x", title: "Citadel SWE", text: "Base salary $235,000 - $300,000 for university graduates." } as any]);
  const body = { system: p.system, messages: p.messages.map((m) => ({ role: m.role, content: [{ type: "text", text: m.content }] })) };
  assertEquals(kindOf(body), "research");
  const ev = emptyEvents();
  await tap(async () => Response.json(answer('{"summary":[{"text":"Citadel lists $235k-$300k base","url":"https://www.citadel.com/careers/x"}]}')), () => ev)(new Request(URL_, { method: "POST", body: JSON.stringify(body) }));
  assertEquals(ev.research.length, 1);
  assertEquals(ev.research[0].pages.map((x) => [x.url, x.title]), [["https://www.citadel.com/careers/x", "Citadel SWE"]]);
  assert(ev.research[0].pages[0].text.includes("$235,000"));
  assert(ev.research[0].draft.includes("$235k-$300k"));
  assertEquals(tapSummary(ev).research_drafts, 1);
});

Deno.test("a turn whose judge calls total over 15 s is a timeout gap even when no one call passed 8 s", () => {
  const ev = emptyEvents();
  ev.calls.push({ kind: "judge", ms: 7000, status: 200 }, { kind: "judge", ms: 7000, status: 200 }, { kind: "brain", ms: 30000, status: 200 });
  assert(!judgeTimedOut(ev));
  ev.calls.push({ kind: "judge", ms: 1500, status: 200 });
  assert(judgeTimedOut(ev));
  assertEquals([tapSummary(ev).judge_total_ms, tapSummary(ev).judge_over_budget], [15500, true]);
});
