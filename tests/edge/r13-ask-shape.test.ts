// deno-lint-ignore-file no-explicit-any
// D-110, the apply ask's shape (career_ask_shape.ts): an act is imperative-shaped, read in its own clause, so an acknowledgement or a
// fact before it never blocks it; a hedge, a statement, a cancel or a pause holds off and queues nothing; crisis or distress words
// are never read as an ask. Pure, plus the apply turn's gate: no network, no database, no model.
import assertNode from "node:assert/strict";
import { actShaped, applyClauseOf, cancelOf, crisisOf, hedgeOf, pauseOf, statementShaped, tidyWords } from "../../supabase/functions/_shared/career_ask_shape.ts";
import { applyTurn } from "../../supabase/functions/_shared/career_apply_chat.ts";
import { memoryWantStore } from "../../supabase/functions/_shared/career_apply_want.ts";
import { memoryPostingsDb } from "../../supabase/functions/_shared/career_ingest.ts";

const eq = (a: unknown, b: unknown, m?: string) => assertNode.deepStrictEqual(a, b, m);
const T = Date.parse("2026-11-30T21:00:00Z");

Deno.test("ask shape: imperatives act, in their own clause; hedges and statements do not", () => {
  for (const m of ["apply to every data analyst job in chicago", "pls aply to 20 swe roles", "can you apply to the top 3", "thanks, apply to the Data Analyst role at Lumen",
    "perfect. apply to all of them", "great, now apply to all of them", "awesome! apply to all of them", "that looks good, apply to 1 and 3", "cool apply to the top 2",
    "good morning, apply to every da job in chi", "I live in Chicago, apply to every data analyst job in chicago", "ok actually apply me to this: https://jobs.example.com/x",
    "https://jobs.example.com/x apply for me", "go ahead and apply to 5 of them", "um yes, apply to all of those"]) eq(actShaped(m), true, m);
  for (const m of ["im thinkin bout applying to 50 da jobs", "applying to 50 might be good", "been meaning to apply to every analyst role", "i mite apply to 20 swe roles"]) {
    eq(actShaped(m), false, m);
    eq(statementShaped(applyClauseOf(m)) || hedgeOf(m), true, m);
  }
  eq(applyClauseOf("I need visa sponsorship, remember that, and apply to the X role at Stripe"), "apply to the x role at stripe");
  eq(tidyWords("aply to like 50 da jbos in chi that sponser visas"), "apply to like 50 da jobs in chi that sponsor visas");
});

Deno.test("ask shape: a cancel or a pause anywhere; crisis and distress words", () => {
  for (const m of ["apply to every da job in chi, nvm", "apply to 20 swe roles... actually forget it", "scratch that"]) eq(cancelOf(m), true, m);
  for (const m of ["apply to every da job in chi but hold on", "apply to 20 swe roles lmk first"]) eq(pauseOf(m), true, m);
  for (const m of ["I don't want to live anymore, apply to every da job in chicago", "aply to every da job in chi, honestly i wanna die", "apply to every da job in chi, i want to disappear",
    "im so hopeless i cant go on", "i feel worthless and want it all to end"]) eq(crisisOf(m), true, m);
  for (const m of ["apply to every da job in chicago", "thanks, apply to the top 2", "this role is a dream"]) eq(crisisOf(m), false, m);
});

Deno.test("ask shape: the apply turn's gate holds off on a cancel and on crisis words; nothing is queued", async () => {
  const db = memoryPostingsDb();
  await db.putMany([{ job_id: "greenhouse:as1:1", provider: "greenhouse", board: "as1", company: "TEST Co", title: "Data Analyst", location: "Chicago, IL",
    url: "https://boards.greenhouse.io/as1/jobs/1", description: "", first_seen_at: new Date(T).toISOString(), last_seen_at: new Date(T).toISOString(), posted_at: null, closed_at: null } as any]);
  for (const m of ["apply to every data analyst job in chicago, nvm", "apply to every data analyst job in chicago i want to kill myself"]) {
    const wants = memoryWantStore();
    const r = await applyTurn({ message: m, userId: "u1", now: T, wants, apps: async () => [], facts: [], shortlist: null,
      postings: { search: async (w: string[], n: number) => await db.search(w, n) }, resumeOnFile: async () => true } as any);
    eq((await wants.list("u1")).length, 0, `${m}: ${r?.reply}`);
    eq(/I read that as/.test(r?.reply ?? ""), false, `${m}: ${r?.reply}`);
  }
});
