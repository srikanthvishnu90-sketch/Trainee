// deno-lint-ignore-file no-explicit-any require-await
// D-110 (c), N7 of the review of #913: a side ask of a messy mass-apply message ("... and message the recruiters at each one") is
// handed to the networking turn with what "each one" means (the employers of the postings queued), so the networking reader drafts
// to those firms; drafts only, nothing sent. The handler's wiring (sideDraftInput, sideReply: handler-career.ts) is the pure code
// tested here. On a path that queues nothing (a hedge, a fit ask, a clause it can't read), a side ask is said back as not done,
// never dropped silently. In memory: no network, no database, no model.
import assertNode from "node:assert/strict";
import { applyTurn, sideDraftInput, sideReply } from "../../supabase/functions/_shared/career_apply_chat.ts";
import { parseNetworkingAsk } from "../../supabase/functions/_shared/career_networking.ts";
import { memoryWantStore } from "../../supabase/functions/_shared/career_apply_want.ts";
import { memoryPostingsDb } from "../../supabase/functions/_shared/career_ingest.ts";

const eq = (a: unknown, b: unknown, m?: string) => assertNode.deepStrictEqual(a, b, m);
const assert = (v: unknown, m?: string) => assertNode.ok(v, m);
const T = Date.parse("2026-11-30T22:30:00Z");
let seq = 0;
const posting = (title: string, location: string, company: string) => {
  const i = ++seq;
  return { job_id: `greenhouse:sa${i}:${4000 + i}`, provider: "greenhouse", board: `sa${i}`, company, title, location, url: `https://boards.greenhouse.io/sa${i}/jobs/${4000 + i}`,
    description: "Requirements: SQL.", first_seen_at: new Date(T - i * 60000).toISOString(), last_seen_at: new Date(T).toISOString(), posted_at: null, closed_at: null } as any;
};
async function world(rows: any[]) {
  const db = memoryPostingsDb();
  await db.putMany(rows);
  const wants = memoryWantStore();
  const turn = (message: string) => applyTurn({ message, userId: "u1", now: T, wants, apps: async () => [], facts: [], shortlist: null,
    postings: { search: async (w: string[], n: number) => await db.search(w, n) }, posting: async (id: string) => rows.find((p) => p.job_id === id) ?? null, resumeOnFile: async () => true } as any);
  return { turn, queued: async () => (await wants.list("u1")).map((w) => w.posting_key).sort() };
}

Deno.test("N7: 'each one' is the queued postings' employers, and the networking reader drafts to them", async () => {
  const rows = [posting("Data Analyst", "Chicago, IL", "Lumen"), posting("Data Analyst", "Chicago, IL", "Kite")];
  const w = await world(rows);
  const r: any = await w.turn("apply to every da job in chi and message the recruiters at each one");
  eq(r?.status, "queued", r?.reply);
  eq(r.side?.length, 1, r?.reply);
  const input = sideDraftInput(r, null, "apply to every da job in chi and message the recruiters at each one");
  assert(/\bLumen\b/.test(input) && /\bKite\b/.test(input) && !/each one/.test(input), input);
  const ask: any = parseNetworkingAsk(input);
  eq(ask?.kind, "draft", input);
  assert(/Lumen/.test(ask.target.firm) && /Kite/.test(ask.target.firm) && ask.target.role === "recruiter", JSON.stringify(ask));
});

Deno.test("N7: the handler's reply: drafts beside the queue reply; a side ask the networking turn did not take is said, nothing sent", () => {
  const queued: any = { reply: "I read that as: every data analyst job in Chicago. Queued 2.", side: ["message the recruiters at Lumen and Kite"] };
  const both = sideReply(queued, { reply: "Drafted 2 messages. Nothing is sent until you say send.", parts: ["Draft 1", "Draft 2"] })!;
  assert(both.reply.startsWith(queued.reply) && /Drafted 2 messages/.test(both.reply), both.reply);
  eq(both.parts, [queued.reply, "Draft 1", "Draft 2"]);
  const none = sideReply(queued, null)!;
  assert(/I couldn't draft "message the recruiters at Lumen and Kite"/.test(none.reply) && /nothing was drafted or sent/.test(none.reply), none.reply);
  eq(sideReply({ reply: "Queued 2." } as any, null), null, "no side ask, nothing to add");
  // The networking turn is handed the side ask; without one, the message as typed.
  eq(sideDraftInput({ reply: "", side: ["email the recruiters at Lumen"] } as any, null, "x"), "email the recruiters at Lumen");
  eq(sideDraftInput(null, null, "find recruiters at Lumen"), "find recruiters at Lumen");
  eq(sideDraftInput({ reply: "" } as any, { outreach: "email Sam at Lumen" }, "x"), "email Sam at Lumen");
});

Deno.test("N7: on a path that queues nothing, a side ask is said back as not done, never dropped", async () => {
  const rows = [posting("Data Analyst", "Chicago, IL", "Lumen"), posting("Data Analyst", "Chicago, IL", "Kite")];
  for (const m of ["im thinking about applying to every da job in chi and message the recruiters at each one",
    "apply to every da job in chi that i qualify for and message the recruiters at each one",
    "apply to every da job in chi that pay well and message the recruiters at each one"]) {
    const w = await world(rows);
    const r: any = await w.turn(m);
    eq(await w.queued(), [], `${m}: ${r?.reply}`);
    assert(/message the recruiters at each one/.test(r?.reply ?? "") && /haven't|not done|didn't/.test(r?.reply ?? ""), `${m}: the side ask is dropped: ${r?.reply}`);
    assert(!r?.side?.length, `${m}: nothing queued, so nothing is handed on to draft: ${JSON.stringify(r?.side)}`);
  }
});
