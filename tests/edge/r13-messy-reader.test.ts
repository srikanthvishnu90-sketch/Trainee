// D-110, the messy reader on its own (career_messy_ask.ts): slop read as the clean ask, and every exclusion it applies named in
// the one line it says back. Pure: no network, no database, no model.
import assertNode from "node:assert/strict";
import { exclusionsOf, readMassAsk, restateOf, tidyWords } from "../../supabase/functions/_shared/career_messy_ask.ts";

const eq = (a: unknown, b: unknown, m?: string) => assertNode.deepStrictEqual(a, b, m);
const assert = (v: unknown, m?: string) => assertNode.ok(v, m);

Deno.test("slop is read as the clean ask: typos, short forms, no punctuation, filler", () => {
  eq(tidyWords("aply to like 50 da jbos in chi that sponser visas"), "apply to like 50 da jobs in chi that sponsor visas");
  const a = readMassAsk("aply to like 50 da jobs in chi that sponser visas but not amazon pls")!;
  eq([a.n, a.role, a.places.map((p) => p.key), a.sponsor, a.skipEmployers], [50, "data analyst jobs", ["chicago"], true, ["Amazon"]]);
  eq(restateOf(a), "50 data analyst jobs in Chicago that sponsor visas, skipping Amazon");
  const b = readMassAsk("ok so apply to every swe itnernships in chi or remot that i qulify for thx")!;
  eq([b.n, b.places.map((p) => p.key), b.qualify], [null, ["chicago", "remote"], true]);
  // Not an ask to act: a question, a hedge, a "don't", a hypothetical, one named role, a reply.
  for (const m of ["how do i apply to 50 jobs", "i wouldnt apply to 50 jobs in chicago", "dont apply to any da jobs in chi", "what if i applied to 20 swe roles in nyc",
    "apply to the Data Analyst role at Lumen", "yes", "yes except 2 and 5", "apply to 20 more like those",
    // A question with more after it, or a boundary the person set (G6): answered, never acted on.
    "cn u apply to like 40 swe roles by tmrw? how long would that take", "apply to 20 da jobs in chi, hypothetically", "apply to 30 roles in nyc but dont actually do it yet"]) eq(readMassAsk(m), null, m);
});
Deno.test("the restatement names every exclusion it applied", () => {
  for (const [m, words] of [
    ["apply to every da job in chicago no amazon and no google", ["Amazon", "Google"]],
    ["apply to all swe roles in nyc but skip the ones i applied to", ["already applied"]],
    ["apply to every data analyst role no senior or contract roles", ["senior", "contract"]],
    ["apply to every data analyst role but not in nyc", ["New York"]],
    ["dont include stripe, apply to every data analyst role", ["Stripe"]],
    ["find swe new grad roles in sf or nyc and apply to all of them no startups and skip the ones i applied to", ["startups", "already applied"]],
  ] as [string, string[]][]) {
    const r = readMassAsk(m)!;
    assert(r, m);
    const line = restateOf(r);
    for (const w of words) assert(line.includes(w), `${m}: "${line}" does not name ${w}`);
    assert(exclusionsOf(r).length >= 1, m);
  }
});

Deno.test("a reason given with the ask is never the role or a place; the count is kept", () => {
  for (const m of ["apply to 20 da jobs in chicago bc my lease starts in jan", "apply to 20 da jobs bc my lease starts in jan"]) {
    const r = readMassAsk(m)!;
    eq([r.n, r.role, r.unread], [20, "data analyst jobs", ["bc my lease starts in jan"]], `${m}: ${JSON.stringify(r)}`);
    assert(!r.places.some((p) => /jan|lease/.test(p.key)), m);
  }
});

Deno.test("#930 review (3): 'cause' as a noun is not a reason clause", () => {
  const r = readMassAsk("apply to every nonprofit job in chicago, the cause is close to me")!;
  // Not split as a reason ("cause ..." with "the" left behind): the role is whole, and the clause is unread as one piece.
  eq(r.role, "nonprofit job", JSON.stringify(r));
  eq(r.unread.length, 1, JSON.stringify(r));
  assert(/cause is close to me$/.test(r.unread[0]) && !/\bthe\s*$/.test(r.role), JSON.stringify(r));
  const c = readMassAsk("apply to 20 da jobs cuz my lease starts in jan")!;
  eq([c.n, c.unread], [20, ["because my lease starts in jan"]]); // tidyWords says "cuz" as "because"
});

Deno.test("#930 re-review (4): 'for a cause i care about' is never part of the role", () => {
  const r = readMassAsk("apply to every nonprofit job for a cause i care about")!;
  eq(r.role, "nonprofit job", JSON.stringify(r));
  eq(r.unread.length, 1, JSON.stringify(r));
});
