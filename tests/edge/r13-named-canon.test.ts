// deno-lint-ignore-file no-explicit-any require-await
// D-110, named roles typed messy (career_named_canon.ts): "aply to the da rols at lumen n the da role at stripe" is read in the plain
// shape the named-role reader takes, said back first, and queued as the same batch; the plain ask is untouched. In memory, as
// r13-messy-intent.test.ts: no network, no database, no model.
import assertNode from "node:assert/strict";
import { applyTurn } from "../../supabase/functions/_shared/career_apply_chat.ts";
import { namedCanon } from "../../supabase/functions/_shared/career_named_canon.ts";
import { memoryWantStore } from "../../supabase/functions/_shared/career_apply_want.ts";
import { memoryPostingsDb } from "../../supabase/functions/_shared/career_ingest.ts";

const eq = (a: unknown, b: unknown, m?: string) => assertNode.deepStrictEqual(a, b, m);
const assert = (v: unknown, m?: string) => assertNode.ok(v, m);
const T = Date.parse("2026-11-29T18:00:00Z");
let seq = 0;
const posting = (title: string, location: string, company?: string) => {
  const i = ++seq;
  return { job_id: `greenhouse:nc${i}:${6000 + i}`, provider: "greenhouse", board: `nc${i}`, company: company ?? `TEST Co ${i}`, title, location,
    url: `https://boards.greenhouse.io/nc${i}/jobs/${6000 + i}`, description: "Requirements: SQL.", first_seen_at: new Date(T - i * 60000).toISOString(),
    last_seen_at: new Date(T).toISOString(), posted_at: null, closed_at: null } as any;
};
async function world(rows: any[]) {
  const db = memoryPostingsDb();
  await db.putMany(rows);
  const wants = memoryWantStore();
  const turn = (message: string) => applyTurn({ message, userId: "u1", now: T, wants, apps: async () => [], facts: [], shortlist: null,
    postings: { search: async (w: string[], n: number) => await db.search(w, n) }, posting: async (id: string) => rows.find((p) => p.job_id === id) ?? null, resumeOnFile: async () => true } as any);
  return { turn, queued: async () => (await wants.list("u1")).map((w) => w.posting_key).sort() };
}
const keys = (ps: any[]) => ps.map((p) => p.job_id).sort();

Deno.test("named roles typed messy: read in the plain shape, said back, the same batch", async () => {
  const lumen = posting("Data Analyst", "Chicago, IL", "Lumen"), kite = posting("Data Science Intern", "Remote", "Kite"), orbit = posting("Data Analyst Intern", "Austin, TX", "Orbit");
  for (const m of ["ok aply to the da rols at lumen the data science intern rols at kite and the da intern roles at orbit thx",
    "ok then aply to the data analyst rols at lumen, the data science intern roles at kite n the data anaylst intern role at orbit"]) {
    const w = await world([lumen, kite, orbit, posting("Marketing Coordinator", "Chicago, IL", "Lumen")]);
    const r = await w.turn(m);
    eq(await w.queued(), keys([lumen, kite, orbit]), `${m}: ${r?.reply}`);
    assert(/^I read that as: the Data Analyst role at Lumen, the Data Science Intern role at Kite and the Data Analyst Intern role at Orbit\./.test(r!.reply), r!.reply);
  }
  // The plain ask is untouched; a "don't" is never read as one.
  const w = await world([lumen]);
  const r = await w.turn("apply to the Data Analyst role at Lumen");
  assert(!/I read that as/.test(r!.reply), r!.reply);
  const v = await world([lumen]);
  await v.turn("dont aply to the da role at lumen");
  eq(await v.queued(), []);
});
Deno.test("review of #901: namedCanon never reads an article as a role", async () => {
  eq(namedCanon("apply to the role at google"), null);
  eq(namedCanon("aply to the da role at google"), "apply to the Data Analyst role at Google");
});
