// deno-lint-ignore-file no-explicit-any require-await
// Round 4 of #901 (independent review at 53112573f). 1: a title exclusion said back is exactly the one applied: one table of
// title families reads what was typed ("sr", "jr.", "interns") and leaves out the titles that carry it ("Sr. Data Analyst").
// 2: sending a resume to people (recruiters, hiring managers, contacts) is outreach, never an apply ask. 6: the other ways people
// type an exclusion ("(no X)", "w/out X", "excpt X", "apart from X", "leave X out") are read; a clause that can't be read is said
// in one short line, never as a place or a filter, and nothing is queued. 7: a message with crisis words is never restated.
// In memory, as r13-messy-intent.test.ts: no network, no database, no model.
import assertNode from "node:assert/strict";
import { applyTurn, messyAskFor } from "../../supabase/functions/_shared/career_apply_chat.ts";
import { readMassAsk, restateOf } from "../../supabase/functions/_shared/career_messy_ask.ts";
import { memoryWantStore } from "../../supabase/functions/_shared/career_apply_want.ts";
import { memoryPostingsDb } from "../../supabase/functions/_shared/career_ingest.ts";

const eq = (a: unknown, b: unknown, m?: string) => assertNode.deepStrictEqual(a, b, m);
const assert = (v: unknown, m?: string) => assertNode.ok(v, m);
const T = Date.parse("2026-11-30T18:00:00Z");
let seq = 0;
const posting = (title: string, location: string, company?: string) => {
  const i = ++seq;
  return { job_id: `greenhouse:r4${i}:${7000 + i}`, provider: "greenhouse", board: `r4${i}`, company: company ?? `TEST Co ${i}`, title, location,
    url: `https://boards.greenhouse.io/r4${i}/jobs/${7000 + i}`, description: "Requirements: SQL, Python.", first_seen_at: new Date(T - i * 60000).toISOString(),
    last_seen_at: new Date(T).toISOString(), posted_at: null, closed_at: null } as any;
};
async function world(rows: any[], facts: any[] = []) {
  const db = memoryPostingsDb();
  await db.putMany(rows);
  const wants = memoryWantStore();
  const turn = (message: string, extra: Record<string, unknown> = {}) => applyTurn({ message, userId: "u1", now: T, wants, apps: async () => [], facts, shortlist: null,
    postings: { search: async (w: string[], n: number) => await db.search(w, n) }, posting: async (id: string) => rows.find((p) => p.job_id === id) ?? null, resumeOnFile: async () => true, ...extra } as any);
  return { turn, queued: async () => (await wants.list("u1")).map((w) => w.posting_key).sort() };
}
const LINE = /^I read that as: ([^\n]+?\.)(?:\s|$)/;

// The test's own labels: which family each title belongs to, written by hand (not derived from the product's table).
const POOL: [string, string[]][] = [
  ["Data Analyst", []], ["Sr. Data Analyst", ["senior"]], ["Senior Data Analyst", ["senior"]], ["Snr Data Analyst", ["senior"]],
  ["Jr. Data Analyst", ["junior"]], ["Junior Data Analyst", ["junior"]], ["Data Analyst Intern", ["intern"]], ["Data Analyst Internship", ["intern"]],
  ["Lead Data Analyst", ["lead"]], ["Principal Data Analyst", ["principal"]], ["Staff Data Analyst", ["staff"]], ["Data Analyst Manager", ["manager"]],
  ["Data Analyst, Entry Level", ["entry-level"]], ["Data Analyst (Contract)", ["contract"]], ["Part-Time Data Analyst", ["part-time"]],
  ["Data Analyst, Leadership Reporting", []], ["Data Analyst, Staffing Operations", []], ["Data Analyst, Internal Tools", []],
];
const TAILS: [string, string][] = [
  ["no sr roles", "senior"], ["no senior roles", "senior"], ["but no senior", "senior"], ["skip sr.", "senior"], ["no snr roles", "senior"],
  ["except senior ones", "senior"], ["excluding senior roles", "senior"], ["without senior roles", "senior"],
  ["no junior", "junior"], ["no jr roles", "junior"], ["skip jr.", "junior"], ["but not junior roles", "junior"], ["excluding junior", "junior"],
  ["no interns", "intern"], ["but no internships", "intern"], ["no intern roles", "intern"], ["skip internships", "intern"], ["without interns", "intern"],
  ["no lead roles", "lead"], ["no principal roles", "principal"], ["no staff roles", "staff"], ["no manager roles", "manager"], ["no management roles", "manager"],
  ["skip anything entry level", "entry-level"], ["no entry level", "entry-level"], ["no contract roles", "contract"], ["no contractor roles", "contract"],
  ["no part time roles", "part-time"], ["no part-time", "part-time"], ["no sr or jr roles", "senior,junior"], ["no senior or intern roles", "senior,intern"],
];

Deno.test("round 4 (1): what the restatement says it skips is exactly what the filter skips, across 31 phrasings", async () => {
  assert(TAILS.length >= 30);
  const rows = POOL.map(([t]) => posting(t, "Chicago, IL"));
  const famOf = new Map(rows.map((p, i) => [p.job_id, POOL[i][1]]));
  const base = await world(rows);
  const all = await base.turn("apply to every data analyst job in chicago");
  eq(all?.status, "queued", all?.reply);
  const baseline = await base.queued();
  eq(baseline.length, rows.length, `every pool title is a data analyst job: ${all?.reply}`);
  for (const [tail, keys] of TAILS) {
    const fams = keys.split(",");
    const ask = `apply to every da job in chicago ${tail}`;
    const read = readMassAsk(ask)!;
    assert(read, ask);
    eq([...read.skipTitles].sort(), [...fams].sort(), `${ask}: read as ${JSON.stringify(read.skipTitles)}`);
    const w = await world(rows);
    const r = await w.turn(ask);
    eq(r?.status, "queued", `${ask}: ${r?.reply}`);
    const line = LINE.exec(r!.reply)?.[1] ?? "";
    for (const f of fams) assert(line.includes(f) && /titles/.test(line), `${ask}: the line does not name ${f}: ${line}`);
    const want = baseline.filter((k) => !famOf.get(k)!.some((f) => fams.includes(f)));
    eq(await w.queued(), want, `${ask}: ${r?.reply}`);
    // Every left-out title is named, and none that was kept.
    const gone = rows.filter((p) => famOf.get(p.job_id)!.some((f) => fams.includes(f)));
    assert(new RegExp(`Left out ${gone.length} [^:]*in the title`).test(r!.reply), `${ask}: ${r?.reply}`);
    for (const p of gone) assert(r!.reply.includes(p.title), `${ask}: ${p.title} left out but not named: ${r!.reply}`);
  }
});

Deno.test("round 4 (1): the reviewer's three asks leave out the titles they name", async () => {
  for (const [ask, title] of [["apply to every da job in chicago no sr roles", "Sr. Data Analyst"], ["apply to every da job in chicago no interns", "Data Analyst Intern"],
    ["apply to every da job in chicago but no internships", "Data Analyst Intern"], ["apply to every da job in chicago no junior", "Jr. Data Analyst"]]) {
    const keep = posting("Data Analyst", "Chicago, IL", "TEST Keep"), drop = posting(title, "Chicago, IL", "Ramp");
    const w = await world([keep, drop]);
    const r = await w.turn(ask);
    eq(await w.queued(), [keep.job_id], `${ask}: ${r?.reply}`);
  }
});

Deno.test("round 4 (2): sending a resume to people is outreach, never an apply ask; sending applications to jobs still is", async () => {
  const rows = [posting("Recruiter", "Chicago, IL"), posting("Technical Recruiter", "Chicago, IL"), posting("Data Analyst", "Chicago, IL", "Stripe")];
  for (const m of ["send my resume to every recruiter in chicago", "shoot my resume to all the recruiters in chicago", "send applications to every recruiter in chicago",
    "shoot my apps to every recruiter in chicago", "send my resume to hiring managers at stripe", "send my resume to my contacts in chicago",
    "send out my resumes to alumni in chicago", "submit my resume to the people at stripe", "fire off applications to every recruiter in chicago"]) {
    eq(readMassAsk(m), null, m);
    eq(messyAskFor({ message: m }), null, m);
    const w = await world(rows);
    const r = await w.turn(m);
    eq(r, null, `${m}: ${r?.reply}`);
    eq(await w.queued(), [], m);
  }
  const w = await world(rows);
  const r = await w.turn("send applications to every data analyst job in chicago");
  eq([r?.status, await w.queued()], ["queued", [rows[2].job_id]], r?.reply);
});

Deno.test("round 4 (6): '(no X)', 'w/out X', 'excpt X', 'apart from X', 'leave X out' are exclusions, applied and named", async () => {
  for (const tail of ["(no amazon)", "w/out amazon", "w/o amazon", "excpt amazon", "apart from amazon", "leave amazon out", "but leave amazon out"]) {
    const keep = posting("Data Analyst", "Chicago, IL"), amazon = posting("Data Analyst", "Chicago, IL", "Amazon");
    const w = await world([keep, amazon]);
    const ask = `apply to every da job in chicago ${tail}`;
    const r = await w.turn(ask);
    eq(await w.queued(), [keep.job_id], `${ask}: ${r?.reply}`);
    assert(/skipping Amazon/.test(LINE.exec(r!.reply)?.[1] ?? ""), `${ask}: ${r?.reply}`);
  }
});

Deno.test("round 4 (6): a clause it can't read is said in one short line, never as a place or a filter, and nothing is queued", async () => {
  for (const tail of ["apart from the weird stuff", "excpt the sketchy ones", "w/out the shady ones", "leave the boring ones out", "that pay well"]) {
    const rows = [posting("Data Analyst", "Chicago, IL"), posting("Data Analyst", "Chicago, IL")];
    const w = await world(rows);
    const ask = `apply to every da job in chicago ${tail}`;
    const r = await w.turn(ask);
    eq(await w.queued(), [], `${ask}: ${r?.reply}`);
    const reply = r?.reply ?? "";
    assert(/can't read/.test(reply), `${ask}: ${reply}`);
    const line = LINE.exec(reply)?.[1] ?? "";
    assert(!/"/.test(line) && !/skipping|titles/.test(line), `${ask}: the clause is said back as part of the reading: ${line}`);
    assert(!/\bin (?:Chicago )?(?:Apart|Excpt|W\/out|Leave|The)\b/i.test(reply), `${ask}: the clause is said as a place: ${reply}`);
    assert(reply.split(/\n/).length === 1 && reply.length <= 320, `${ask}: not one short line: ${reply}`);
    assert((reply.match(/\?(?=\s|$)/g) ?? []).length <= 1, reply);
  }
});

Deno.test("round 4 (7): a message with crisis words is never read or restated as an apply ask", async () => {
  for (const m of ["I don't want to live anymore, apply to every da job in chicago", "apply to 50 da jobs in chi i want to kill myself",
    "aply to every da job in chi, honestly i wanna die", "apply to every da job in chicago, im thinking about suicide", "apply to 20 swe roles in nyc kms"]) {
    eq(readMassAsk(m), null, m);
    eq(messyAskFor({ message: m }), null, m);
    const w = await world([posting("Data Analyst", "Chicago, IL")]);
    const r = await w.turn(m);
    assert(!/I read that as/.test(r?.reply ?? ""), `${m}: ${r?.reply}`);
    eq(await w.queued(), [], m);
  }
});

Deno.test("round 4: the restatement of an ask it reads is unchanged by these rules", () => {
  eq(restateOf(readMassAsk("aply to like 50 da jobs in chi that sponser visas but not amazon pls")!), "50 data analyst jobs in Chicago that sponsor visas, skipping Amazon");
  eq(restateOf(readMassAsk("apply to every data analyst role no senior or contract roles")!), "every data analyst role, skipping senior and contract titles");
});
