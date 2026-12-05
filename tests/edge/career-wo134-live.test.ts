// WO-134 (b), live verification and completeness (board_verify.ts, wired into career_search_judge.ts searchJudgeTurn).
// Fixture boards only: a fetch that answers the Greenhouse, Lever and Ashby list APIs from memory. No network, no model.
//   deno test -A --no-check tests/edge/career-wo134-live.test.ts
import assertNode from "node:assert/strict";
import { boardOf, liveBoardReader, mergeSources, verifyOnBoards } from "../../supabase/functions/_shared/board_verify.ts";
import { searchJudgeTurn, type SearchSources, type SourcePosting } from "../../supabase/functions/_shared/career_search_judge.ts";

const ok = (v: unknown, m?: string) => assertNode.ok(v, m);
const eq = (a: unknown, b: unknown, m?: string) => assertNode.deepStrictEqual(a, b, m);
const NOW = Date.parse("2026-12-05T15:00:00Z");
const U1 = "0b9a3c2e-1111-4a2b-9c3d-000000000001", U2 = "0b9a3c2e-2222-4a2b-9c3d-000000000002", U3 = "0b9a3c2e-3333-4a2b-9c3d-000000000003";

// The boards as they stand right now. westmonroe no longer lists 6161660004 (the owner's link, 2026-12-04).
const BOARDS: Record<string, { status: number; body: unknown }> = {
  "https://boards-api.greenhouse.io/v1/boards/westmonroe/jobs": { status: 200, body: { jobs: [{ id: 7001 }, { id: 7002 }] } },
  "https://boards-api.greenhouse.io/v1/boards/brokenboard/jobs": { status: 503, body: { error: "unavailable" } },
  "https://api.lever.co/v0/postings/kearney?mode=json": { status: 200, body: [{ id: U1 }, { id: U2 }] },
  "https://api.ashbyhq.com/posting-api/job-board/clearview": { status: 200, body: { jobs: [{ id: U3 }] } },
};
const reads: string[] = [];
const fixtureFetch = (async (input: string | URL | Request) => {
  const url = String(input instanceof Request ? input.url : input);
  reads.push(url);
  const b = BOARDS[url];
  if (!b) return new Response("not found", { status: 404 });
  return new Response(JSON.stringify(b.body), { status: b.status, headers: { "content-type": "application/json" } });
}) as typeof fetch;
// No name lookup in the test: the board hosts are public names.
const reader = liveBoardReader(fixtureFetch, { resolve: async () => ["104.18.0.1"] });

const post = (job_id: string, title: string, location: string, url: string, extra: Partial<SourcePosting> = {}): SourcePosting =>
  ({ job_id, title, company: job_id.split(":")[1], location, url, description: "Summer 2027 consulting internship.", first_seen_at: "2026-11-30T00:00:00Z", closed_at: null, ...extra });
const GH = (board: string, id: number, title = "Consulting Intern, Summer 2027", loc = "Chicago, IL") => post(`greenhouse:${board}:${id}`, title, loc, `https://job-boards.greenhouse.io/${board}/jobs/${id}`);
const LV = (id: string, title = "Strategy Consulting Intern 2027", loc = "Chicago, IL") => post(`lever:kearney:${id}`, title, loc, `https://jobs.lever.co/kearney/${id}`);
const AB = (id: string, title = "Consulting Intern (2027)", loc = "Chicago, IL") => post(`ashby:clearview:${id}`, title, loc, `https://jobs.ashbyhq.com/clearview/${id}`);

Deno.test("WO-134 b: a posting absent from its live board is excluded and the count drops", async () => {
  const pool = [GH("westmonroe", 7001), GH("westmonroe", 6161660004), LV(U1), LV(U2), AB(U3)];
  const v = await verifyOnBoards(pool, reader);
  eq(v.open, 4); eq(v.gone, 1); eq(v.unchecked, 0);
  ok(!v.rows.some((r) => String(r.job_id).endsWith(":6161660004")), "the West Monroe posting the board no longer lists is never shown");
  ok(v.rows.every((r) => r.board_state === "open"));
});

Deno.test("WO-134 b: a board that errors is reported as unchecked, never as open", async () => {
  const v = await verifyOnBoards([GH("brokenboard", 1), GH("westmonroe", 7002)], reader);
  eq(v.rows.find((r) => r.job_id === "greenhouse:brokenboard:1")?.board_state, "unchecked");
  eq(v.rows.find((r) => r.job_id === "greenhouse:westmonroe:7002")?.board_state, "open");
  eq(v.boards.find((b) => b.board === "brokenboard")?.ok, false);
  // A posting on no board API is unchecked too.
  const off = await verifyOnBoards([post("site:acme:1", "Consulting Intern", "Chicago, IL", "https://careers.acme.example/1")], reader);
  eq(off.rows[0].board_state, "unchecked");
});

Deno.test("WO-134 b: inactive or closed postings never appear as open, and are not read", async () => {
  reads.length = 0;
  const v = await verifyOnBoards([{ ...GH("westmonroe", 7001), closed_at: "2026-12-01" }, { ...LV(U1), inactive_at: "2026-12-02" } as any], reader);
  eq(v.rows.length, 0); eq(v.gone, 2); eq(reads.length, 0);
});

Deno.test("WO-134 b: each board is read once, however many of its postings match", async () => {
  reads.length = 0;
  await verifyOnBoards([GH("westmonroe", 7001), GH("westmonroe", 7002), GH("westmonroe", 6161660004), LV(U1), LV(U2)], reader);
  eq(reads.filter((u) => u.includes("westmonroe")).length, 1);
  eq(reads.filter((u) => u.includes("kearney")).length, 1);
});

Deno.test("WO-134 b: three overlapping sources merge without duplicates, and every match is kept", () => {
  // The same Greenhouse posting by job_id in the pool, by its board address in the snapshot, and by a board read.
  const pool = Array.from({ length: 30 }, (_, i) => GH("westmonroe", 9000 + i));
  const snapshot = [{ ...GH("westmonroe", 9000), job_id: "kb:123" }, LV(U1), AB(U3)];
  const board = [LV(U1), LV(U2), GH("westmonroe", 9029)];
  const merged = mergeSources(pool, snapshot, board);
  eq(merged.length, 33, "30 + kearney U1 + clearview U3 + kearney U2, with every overlap merged");
  eq(new Set(merged.map((p) => JSON.stringify(boardOf(p)))).size, merged.length);
  // Closed in any source is closed.
  const c = mergeSources([GH("westmonroe", 1)], [{ ...GH("westmonroe", 1), closed_at: "2026-12-01" }]);
  eq(c.length, 1); ok(c[0].closed_at);
});

// The search itself: every match is verified on its board (not only the shown page), gone ones are not counted, and an errored
// board is unchecked.
const sources = (live: SourcePosting[], snap: SourcePosting[] = []): SearchSources => ({
  live: async () => live, liveHasRows: async () => live.length > 0, snapshot: async () => snap,
});
Deno.test("WO-134 b: the search verifies every match on its live board, drops the gone, and says which were unchecked", async () => {
  const live = [GH("westmonroe", 7001), GH("westmonroe", 7002), GH("westmonroe", 6161660004), LV(U1), LV(U2), AB(U3), GH("brokenboard", 1)];
  const snap = [{ ...LV(U2), job_id: "kb:9" }];
  const found = await searchJudgeTurn({ message: "consulting internship 2027 in chicago", ask: { role: "consulting", place: "chicago", remote: false, limits: { bands: ["intern"] } as any },
    userId: "u1", now: NOW, profile: null, sources: sources(live, snap), judge: { on: false }, boardCheck: reader, show: 12 });
  ok(found, "a result");
  const ids = (found!.picked ?? []).map((x) => x.hit.job_id);
  eq(ids.length, 6, "7 live + 1 duplicate in the snapshot - 1 gone");
  ok(!ids.includes("greenhouse:westmonroe:6161660004"));
  eq(found!.verified?.open, 5); eq(found!.verified?.unchecked, 1); eq(found!.verified?.gone, 1);
  eq((found!.picked ?? []).find((x) => x.hit.job_id === "greenhouse:brokenboard:1")?.board_state, "unchecked");
  ok(!/greenhouse:brokenboard:1[^\n]*open on/i.test(found!.reply), "the errored board's posting is never said to be open");
});

// D-113 (relayed, 2026-12-05): one list read per board, cached for the turn; at most 25 boards, in parallel, within 6 seconds.
// Boards past the cap or the budget leave their rows unchecked (never open), and the count of those is returned.
Deno.test("WO-134 b (D-113): at most 25 boards per turn; the rest are unchecked and counted", async () => {
  const many = Array.from({ length: 30 }, (_, i) => GH(`board${i}`, 100 + i));
  let calls = 0;
  const v = await verifyOnBoards(many, async (_f, b) => { calls++; return new Set([String(100 + Number(b.slice(5)))]); });
  eq(calls, 25); eq(v.open, 25); eq(v.unchecked, 5); eq(v.notChecked, 5);
  ok(v.rows.filter((r) => r.board_state === "unchecked").length === 5);
});
Deno.test("WO-134 b (D-113): a board past the time budget is unchecked, never open", async () => {
  const v = await verifyOnBoards([GH("fast", 1), GH("slow", 2)], (_f, b) => b === "slow" ? new Promise((r) => setTimeout(() => r(new Set(["2"])), 300)) : Promise.resolve(new Set(["1"])), { budgetMs: 50 });
  eq(v.rows.find((r) => r.job_id === "greenhouse:slow:2")?.board_state, "unchecked");
  eq(v.rows.find((r) => r.job_id === "greenhouse:fast:1")?.board_state, "open");
  eq(v.notChecked, 1);
});

// The reply the handler sends (searchJudgeTurn with boardCheck, as handler-career.ts FEATURE 5 passes it): the gone posting is
// left out and said as left out; the unchecked one is counted in the reply, never called open.
Deno.test("WO-134 b: the reply leaves the gone posting out and counts the unchecked one", async () => {
  const live = [GH("westmonroe", 7001), GH("westmonroe", 6161660004), GH("brokenboard", 1)];
  const found = await searchJudgeTurn({ message: "consulting internship 2027 in chicago", ask: { role: "consulting", place: "chicago", remote: false, limits: { bands: ["intern"] } as any },
    userId: "u1", now: NOW, profile: null, sources: sources(live), judge: { on: false }, boardCheck: reader, show: 12 });
  ok(found);
  ok(!found!.reply.includes("6161660004"), found!.reply);
  ok(/1 role was left out: closed when checked/.test(found!.reply), found!.reply);
  ok(/I verified 1 open match, and listed 1 more I could not re-check/.test(found!.reply), found!.reply);
});
Deno.test("WO-134 b: the handler passes boardCheck to the search", async () => {
  const src = await Deno.readTextFile(new URL("../../supabase/functions/agent-chat/handler-career.ts", import.meta.url));
  ok(/boardCheck: releaseFlagOn\(Deno.env, "BOARD_LIST_CHECK"\) \? liveBoardReader\(/.test(src));
});

// Review of #969 (telegram-acceptance): the handler's board reader is built as liveBoardReader(fetchAsAsked()), and fetchAsAsked()
// looks the global fetch up on every call, so a test's or the environment's fetch double sees every board read. With the double
// answering, no request leaves the process.
Deno.test("WO-134 b: the handler's board reader goes through the injected fetch; a fully faked run makes no external request", async () => {
  const { fetchAsAsked } = await import("../../supabase/functions/_shared/posting_fetch.ts");
  const real = globalThis.fetch, seen: string[] = [];
  globalThis.fetch = (async (input: Request | URL | string, init?: RequestInit) => { const u = String(input instanceof Request ? input.url : input); seen.push(u); return fixtureFetch(u, init); }) as typeof fetch;
  try {
    const r = liveBoardReader(fetchAsAsked() as typeof fetch, { resolve: async () => ["104.18.0.1"] });
    const v = await verifyOnBoards([GH("westmonroe", 7001), LV(U1)], r);
    eq(v.open, 2);
    eq(seen.sort(), ["https://api.lever.co/v0/postings/kearney?mode=json", "https://boards-api.greenhouse.io/v1/boards/westmonroe/jobs"]);
  } finally { globalThis.fetch = real; }
});
