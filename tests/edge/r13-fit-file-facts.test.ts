// deno-lint-ignore-file no-explicit-any
// Round 4 of #901 (D-007): the fit ask's F-05 File and its chat line call a fact "confirmed" only when it is. The facts the chat
// reads (career_apply_gate.ts chatScreenFacts) hold the profile's confirmed facts and what the person stated in chat; a stated fact
// is shown apart, as "You said (not confirmed)", never as confirmed. In memory: no network, no database, no model.
import assertNode from "node:assert/strict";
import { applyTurn, fitFileView } from "../../supabase/functions/_shared/career_apply_chat.ts";
import { chatScreenFacts } from "../../supabase/functions/_shared/career_apply_gate.ts";
import { memoryWantStore } from "../../supabase/functions/_shared/career_apply_want.ts";
import { memoryPostingsDb } from "../../supabase/functions/_shared/career_ingest.ts";

const eq = (a: unknown, b: unknown, m?: string) => assertNode.deepStrictEqual(a, b, m);
const assert = (v: unknown, m?: string) => assertNode.ok(v, m);
const T = Date.parse("2026-11-30T18:00:00Z");
const posting = (i: number) => ({ job_id: `greenhouse:ff${i}:${8000 + i}`, provider: "greenhouse", board: `ff${i}`, company: `TEST Co ${i}`, title: "Data Analyst",
  location: "Chicago, IL", url: `https://boards.greenhouse.io/ff${i}/jobs/${8000 + i}`, description: "Requirements: SQL, Python.", first_seen_at: new Date(T - i * 60000).toISOString(),
  last_seen_at: new Date(T).toISOString(), posted_at: null, closed_at: null } as any);
const CONFIRMED = [{ kind: "skill", text: "SQL, 2 years", status: "confirmed" }];
const STATED = [{ kind: "location", value: "Chicago", evidence: "I live in Chicago" }];
const whyOf = (view: any) => (view.rows as any[]).map((r) => r.why.join(" ")).join(" | ");

Deno.test("round 4 (3): the F-05 view splits confirmed facts from what the person said and has not confirmed", () => {
  const rows = [{ e: { id: "greenhouse:ff1:8001", title: "Data Analyst", company: "TEST Co 1", location: "Chicago, IL", url: "https://x" }, p: posting(1) }];
  const mixed = whyOf(fitFileView("Fit check", rows, chatScreenFacts(CONFIRMED, STATED), T));
  assert(/Your confirmed facts: SQL, 2 years\./.test(mixed), mixed);
  assert(/You said \(not confirmed\): I live in Chicago\./.test(mixed), mixed);
  assert(!/confirmed facts: [^.]*Chicago/.test(mixed), `a stated fact is listed as confirmed: ${mixed}`);
  const statedOnly = whyOf(fitFileView("Fit check", rows, chatScreenFacts([], STATED), T));
  assert(/None of your facts are confirmed yet\./.test(statedOnly) && /You said \(not confirmed\): I live in Chicago\./.test(statedOnly), statedOnly);
  const none = whyOf(fitFileView("Fit check", rows, [], T));
  assert(/None of your facts are confirmed yet\./.test(none) && !/You said/.test(none), none);
});

Deno.test("round 4 (3): the chat line says 'confirmed' only when every fact it read is confirmed", async () => {
  for (const [facts, confirmedOk] of [[chatScreenFacts(CONFIRMED, []), true], [chatScreenFacts(CONFIRMED, STATED), false], [chatScreenFacts([], STATED), false]] as [any[], boolean][]) {
    const db = memoryPostingsDb();
    const rows = [posting(1), posting(2)];
    await db.putMany(rows);
    const r = await applyTurn({ message: "aply to every da job in chi that i qualify for", userId: "u1", now: T, wants: memoryWantStore(), apps: async () => [], facts,
      shortlist: null, postings: { search: async (w: string[], n: number) => await db.search(w, n) }, resumeOnFile: async () => true } as any);
    const reply = r?.reply ?? "";
    assert(/Nothing is queued on a fit ask/.test(reply), reply);
    const claims = reply.replace(/not confirmed/g, "").match(/\bconfirmed facts?\b/g) ?? [];
    if (confirmedOk) assert(claims.length > 0, `all confirmed, so it may say so: ${reply}`);
    else {
      eq(claims, [], `a stated fact is in play, so nothing is called confirmed: ${reply}`);
      assert(/not confirmed/.test(reply), `it says some facts are not confirmed: ${reply}`);
    }
  }
});
