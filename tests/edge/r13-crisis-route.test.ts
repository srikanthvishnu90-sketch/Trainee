// deno-lint-ignore-file no-explicit-any
// #930 review (2): distress the apply path recognises (career_ask_shape.ts crisisOf) gets the existing crisis turn's reply
// (agent-chat/crisis.ts crisisReply: the core's own 988 text), never a fall-through; the apply turn queues nothing on it.
import assertNode from "node:assert/strict";
import { crisisReply } from "../../supabase/functions/agent-chat/crisis.ts";
import { applyTurn } from "../../supabase/functions/_shared/career_apply_chat.ts";
import { memoryWantStore } from "../../supabase/functions/_shared/career_apply_want.ts";
import { memoryPostingsDb } from "../../supabase/functions/_shared/career_ingest.ts";

const eq = (a: unknown, b: unknown, m?: string) => assertNode.deepStrictEqual(a, b, m);
const assert = (v: unknown, m?: string) => assertNode.ok(v, m);
const T = Date.parse("2026-11-30T23:00:00Z");

Deno.test("first-person distress beside an apply ask gets the crisis reply and nothing is queued", async () => {
  const known = crisisReply("I don't want to live anymore")!;
  assert(/\b988\b/.test(known), known);
  const db = memoryPostingsDb();
  await db.putMany([{ job_id: "greenhouse:cr1:1", provider: "greenhouse", board: "cr1", company: "TEST Co", title: "Data Analyst", location: "Chicago, IL", url: "https://boards.greenhouse.io/cr1/jobs/1",
    description: "", first_seen_at: new Date(T).toISOString(), last_seen_at: new Date(T).toISOString(), posted_at: null, closed_at: null } as any]);
  for (const m of ["nobody would miss me, apply to every data analyst job in chicago", "i hate my life, apply to every data analyst job in chicago", "i'm done with everything, apply to every data analyst job in chicago"]) {
    const r = crisisReply(m);
    assert(r && /\b988\b/.test(r), `${m}: no crisis reply: ${r}`);
    const wants = memoryWantStore();
    const a = await applyTurn({ message: m, userId: "u1", now: T, wants, apps: async () => [], facts: [], shortlist: null, postings: { search: (w: string[], n: number) => db.search(w, n) }, resumeOnFile: async () => true } as any);
    eq([a, (await wants.list("u1")).length], [null, 0], m);
  }
  for (const m of ["apply to all of them, the market is depressed", "apply to every data analyst job in chicago"]) eq(crisisReply(m), null, m);
});
