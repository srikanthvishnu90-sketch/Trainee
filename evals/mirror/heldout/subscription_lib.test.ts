// The subscription runner's pure parts (subscription_lib.ts): back-off on a rate limit, the placeholder-key guard, resume,
// sharding, timing. No process, database or model.
import { assert, assertEquals } from "jsr:@std/assert@1";
import { completeRecords, estimateWallS, isRateLimit, keyGuard, sample, shard, stats, withBackoff, type BridgeEvent } from "./subscription_lib.ts";

const URL_ = "https://api.anthropic.com/v1/messages";
const req = (key = "ph") => new Request(URL_, { method: "POST", headers: { "x-api-key": key, "content-type": "application/json" }, body: JSON.stringify({ model: "m", messages: [] }) });
const err = (msg: string, status = 500) => Response.json({ type: "error", error: { type: "api_error", message: msg } }, { status });

Deno.test("rate-limit answers are told apart from other CLI errors", () => {
  for (const m of ["subscription mode: claude CLI error: Claude AI usage limit reached|1764000000", "You've hit your limit · resets 3pm", "API Error: 429 rate_limit_error", "overloaded_error 529"]) assert(isRateLimit(m), m);
  for (const m of ["subscription mode: claude CLI gave no result (exit 1)", "claude CLI error: error_max_turns"]) assert(!isRateLimit(m), m);
});

Deno.test("a rate limit is retried after the long waits, then answered; the body is sent again whole", async () => {
  const waits: number[] = [], events: BridgeEvent[] = [], bodies: string[] = [];
  let n = 0;
  const f = withBackoff(async (r) => { bodies.push(await r.text()); return ++n < 3 ? err("Claude AI usage limit reached") : Response.json({ ok: 1 }); },
    { rateDelaysMs: [10, 20, 40], sleep: async (ms) => { waits.push(ms); }, onEvent: (e) => events.push(e) });
  const res = await f(req());
  assertEquals(res.status, 200);
  assertEquals(waits, [10, 20]);
  assertEquals(events.map((e) => e.kind), ["rate_limit", "rate_limit", "retry_ok"]);
  assertEquals(new Set(bodies).size, 1);
  assert(bodies[0].includes('"model":"m"'));
});

Deno.test("another CLI error is retried once; after the waits run out the last answer stands (the product falls back)", async () => {
  const waits: number[] = [], events: BridgeEvent[] = [];
  let n = 0;
  const f = withBackoff(async () => { n++; return err("claude CLI gave no result (exit 1)"); }, { errorDelaysMs: [5], sleep: async (ms) => { waits.push(ms); }, onEvent: (e) => events.push(e) });
  const res = await f(req());
  assertEquals(res.status, 500);
  assertEquals(n, 2);
  assertEquals(waits, [5]);
  assertEquals(events.map((e) => e.kind), ["error", "error", "gave_up"]);
});

Deno.test("only the placeholder key reaches the bridge", async () => {
  let called = 0;
  const g = keyGuard("ph", async () => { called++; return Response.json({ ok: 1 }); });
  assertEquals((await g(req("ph"))).status, 200);
  assertEquals((await g(req("sk-ant-real"))).status, 401);
  assertEquals(called, 1);
});

Deno.test("resume keeps whole conversations only; the last record of a turn wins", () => {
  const convs = [{ id: "a", turns: [{ id: "a1" }, { id: "a2" }] }, { id: "b", turns: [{ id: "b1" }, { id: "b2" }] }, { id: "c", turns: [{ id: "c1" }] }];
  const lines = [{ conv: "a", id: "a1", v: 1 }, { conv: "a", id: "a2", v: 1 }, { conv: "b", id: "b1", v: 1 }, { conv: "a", id: "a1", v: 2 }];
  const { records, done } = completeRecords(lines, convs);
  assertEquals([...done], ["a"]);
  assertEquals(records.map((r) => `${r.id}:${r.v}`), ["a1:2", "a2:1"]);
});

Deno.test("shards are round robin, never empty, at most k", () => {
  assertEquals(shard([1, 2, 3, 4, 5], 3), [[1, 4], [2, 5], [3]]);
  assertEquals(shard([1], 3), [[1]]);
  assertEquals(shard([], 3), []);
});

Deno.test("the seeded draw is spread over the families and repeatable", () => {
  const xs = ["x", "y", "z"].flatMap((f) => [0, 1, 2, 3].map((i) => ({ family: f, id: `${f}${i}` })));
  const s1 = sample(xs, 6, 7), s2 = sample(xs, 6, 7);
  assertEquals(s1, s2);
  assertEquals(s1.map((c) => c.family), ["x", "y", "z", "x", "y", "z"]);
  assertEquals(new Set(s1.map((c) => c.id)).size, 6);
});

Deno.test("timing and the estimate", () => {
  assertEquals(stats([5, 1, 3]), { n: 3, mean: 3, median: 3, p90: 5, max: 5 });
  assertEquals(estimateWallS({ wallS: 100, turns: 50 }, 4750), 9500);
  assertEquals(estimateWallS({ wallS: 100, turns: 0 }, 10), 0);
});
