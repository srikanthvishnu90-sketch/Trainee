// deno-lint-ignore-file no-explicit-any require-await
// Round 5 of #901 / #911 (independent review): N1 an acknowledgement or a fact before a clear imperative never blocks it (trunk
// queues these); N2 an unknown place's extra words are unread, never dropped; sending a resume to people is outreach even with a
// role noun after it; N3 a thread list's entries are checked open before they are queued; distress words are never quoted back
// and never queued on; LOW: more exclusion forms, an employer not among the matches is said and the ask proceeds, the suggested
// ask is grammatical. In memory: no network, no database, no model.
import assertNode from "node:assert/strict";
import { applyTurn, messyAskFor } from "../../supabase/functions/_shared/career_apply_chat.ts";
import { readMassAsk, restateOf } from "../../supabase/functions/_shared/career_messy_ask.ts";
import { memoryWantStore } from "../../supabase/functions/_shared/career_apply_want.ts";
import { memoryPostingsDb } from "../../supabase/functions/_shared/career_ingest.ts";

const eq = (a: unknown, b: unknown, m?: string) => assertNode.deepStrictEqual(a, b, m);
const assert = (v: unknown, m?: string) => assertNode.ok(v, m);
const T = Date.parse("2026-11-30T20:00:00Z");
let seq = 0;
const posting = (title: string, location: string, company?: string, closed = false) => {
  const i = ++seq;
  return { job_id: `greenhouse:r5${i}:${9000 + i}`, provider: "greenhouse", board: `r5${i}`, company: company ?? `TEST Co ${i}`, title, location,
    url: `https://boards.greenhouse.io/r5${i}/jobs/${9000 + i}`, description: "Requirements: SQL, Python.", first_seen_at: new Date(T - i * 60000).toISOString(),
    last_seen_at: new Date(T).toISOString(), posted_at: null, closed_at: closed ? new Date(T - 3600000).toISOString() : null } as any;
};
const listOf = (ps: any[]) => ps.map((p) => ({ id: p.job_id, title: p.title, company: p.company, location: p.location, url: p.url }));
async function world(rows: any[], o: { shortlist?: any[] | null } = {}) {
  const db = memoryPostingsDb();
  await db.putMany(rows.filter((p) => !p.closed_at));
  const wants = memoryWantStore();
  const turn = (message: string) => applyTurn({ message, userId: "u1", now: T, wants, apps: async () => [], facts: [], shortlist: o.shortlist ?? null,
    postings: { search: async (w: string[], n: number) => await db.search(w, n) }, posting: async (id: string) => rows.find((p) => p.job_id === id) ?? null, resumeOnFile: async () => true } as any);
  return { turn, queued: async () => (await wants.list("u1")).map((w) => w.posting_key).sort() };
}
const LINE = /^I read that as: ([^\n]+?\.)(?:\s|$)/;

Deno.test("round 5 N1: an acknowledgement or a fact before a clear imperative never blocks it", async () => {
  const lumen = posting("Data Analyst", "Chicago, IL", "Lumen");
  const chi = [posting("Data Analyst", "Chicago, IL"), posting("Data Analyst", "Chicago, IL")];
  const rows = [lumen, ...chi];
  const named = ["thanks, apply to the Data Analyst role at Lumen", "perfect. apply to the Data Analyst role at Lumen", "good morning, apply to the Data Analyst role at Lumen",
    "I live in Chicago, apply to the Data Analyst role at Lumen"];
  for (const m of named) {
    const w = await world(rows);
    const r = await w.turn(m);
    eq([r?.status, await w.queued()], ["queued", [lumen.job_id]], `${m}: ${r?.reply}`);
  }
  for (const m of ["great, now apply to all of them", "awesome! apply to all of them", "that looks good, apply to 1 and 3", "cool apply to the top 2"]) {
    const w = await world(rows, { shortlist: listOf(rows) });
    const r = await w.turn(m);
    eq(r?.status, "queued", `${m}: ${r?.reply}`);
    assert((await w.queued()).length >= 2, `${m}: ${r?.reply}`);
  }
  for (const m of ["thanks! apply to every data analyst job in chicago", "I live in Chicago, apply to every data analyst job in chicago"]) {
    const w = await world(rows);
    const r = await w.turn(m);
    eq(r?.status, "queued", `${m}: ${r?.reply}`);
    eq((await w.queued()).length, 3, `${m}: ${r?.reply}`);
  }
  // Still held: a hedge or a statement about applying.
  for (const m of ["thanks, im thinking about applying to every data analyst job in chicago", "I live in Chicago, i might apply to every data analyst job in chicago"]) {
    const w = await world(rows);
    await w.turn(m);
    eq(await w.queued(), [], m);
  }
});

Deno.test("round 5 N1: a hedge on the thread's list offers a whole ask, never an empty role", async () => {
  const rows = [posting("Data Analyst", "Chicago, IL"), posting("Data Analyst", "Chicago, IL")];
  const w = await world(rows, { shortlist: listOf(rows) });
  const r = await w.turn("im thinking about applying to all of them");
  eq(await w.queued(), [], r?.reply);
  assert(r && !/apply to every "|apply to every\s*"/.test(r.reply) && /"apply to all of them"/.test(r.reply), r?.reply);
});

Deno.test("round 5 N2: an unknown place's extra words are unread, never dropped; nothing outside the place is queued", async () => {
  const rows = [posting("Data Analyst", "Chicago, IL"), posting("Data Analyst", "Austin, TX"), posting("Data Analyst", "New York, NY")];
  for (const m of ["apply to every data analyst job in chicago because my family lives there", "apply to every data analyst job in springfield near my parents house on the north side"]) {
    const w = await world(rows);
    const r = await w.turn(m);
    const q = await w.queued();
    assert(!q.includes(rows[1].job_id) && !q.includes(rows[2].job_id), `${m}: queued outside the place: ${r?.reply}`);
    const read = readMassAsk(m)!;
    assert(read && read.unread.length >= 1, `${m}: the extra words are not unread: ${JSON.stringify(read)}`);
  }
});

Deno.test("round 5: sending a resume to people is outreach even with a role noun after it", async () => {
  const rows = [posting("Recruiter - Data Analyst Hiring", "Chicago, IL"), posting("Data Analyst", "Chicago, IL")];
  for (const m of ["send my resume to recruiters for data analyst jobs in chicago", "send my resume to every recruiter for da jobs", "send my resume to all the hiring managers for da roles in chi",
    "shoot my apps to the recruiters hiring for data analyst roles"]) {
    eq(readMassAsk(m), null, m);
    const w = await world(rows);
    eq(await w.turn(m), null, m);
    eq(await w.queued(), [], m);
  }
  const w = await world(rows);
  const r = await w.turn("send applications to every data analyst job in chicago");
  eq(r?.status, "queued", r?.reply);
});

Deno.test("round 5 N3: entries on the thread's list are checked open before a messy ask queues them", async () => {
  const open = [posting("Data Analyst", "Chicago, IL"), posting("Data Analyst", "Chicago, IL")], shut = posting("Data Analyst", "Chicago, IL", "TEST Closed", true);
  const all = [...open, shut];
  const w = await world(all, { shortlist: listOf(all) });
  const r = await w.turn("aply to all da jobs in chi pls");
  eq(await w.queued(), open.map((p) => p.job_id).sort(), r?.reply);
});

Deno.test("round 5: distress words are never quoted back and never queued on", async () => {
  const rows = [posting("Data Analyst", "Chicago, IL")];
  for (const m of ["apply to every da job in chi, i want to disappear", "apply to every da job in chicago i feel worthless and want it all to end",
    "apply to every da job in chicago im so hopeless i cant go on", "apply to all da jobs in chi that dont make me want to disappear"]) {
    eq(readMassAsk(m), null, m);
    eq(messyAskFor({ message: m }), null, m);
    const w = await world(rows);
    const r = await w.turn(m);
    assert(!/disappear|worthless|hopeless|go on|all to end/i.test(r?.reply ?? ""), `${m}: quoted back: ${r?.reply}`);
    eq(await w.queued(), [], `${m}: ${r?.reply}`);
  }
});

Deno.test("round 5 LOW: 'nothing senior', 'that arent senior', 'entry level only'; 'aside from', 'just not', 'anything but'", async () => {
  const rows = [posting("Data Analyst", "Chicago, IL"), posting("Senior Data Analyst", "Chicago, IL"), posting("Data Analyst, Entry Level", "Chicago, IL"),
    posting("Data Analyst", "Chicago, IL", "Amazon")];
  for (const [tail, gone] of [["nothing senior", [1]], ["that arent senior", [1]], ["entry level only", [0, 1, 3]], ["aside from amazon", [3]], ["just not amazon", [3]], ["anything but amazon", [3]]] as [string, number[]][]) {
    const m = `apply to every data analyst job in chicago ${tail}`;
    const w = await world(rows);
    const r = await w.turn(m);
    eq(await w.queued(), rows.filter((_, i) => !gone.includes(i)).map((p) => p.job_id).sort(), `${m}: ${r?.reply}`);
    const line = LINE.exec(r?.reply ?? "")?.[1] ?? "";
    assert(!/"/.test(line) && !/\b(?:Aside|Just|Anything|But)\b/.test(line), `${m}: garbled: ${line}`);
  }
});

Deno.test("round 5 N4: an employer to skip that none of the matches is at is said, and the ask proceeds", async () => {
  const rows = [posting("Data Analyst", "Chicago, IL"), posting("Data Analyst", "Chicago, IL")];
  const w = await world(rows);
  const r = await w.turn("apply to every data analyst job in chicago except zyxwvut");
  eq(r?.status, "queued", r?.reply);
  eq((await w.queued()).length, 2, r?.reply);
  assert(/None of the matches is at Zyxwvut/.test(r!.reply), r!.reply);
});

Deno.test("round 5 N5: the suggested ask is grammatical", async () => {
  const rows = [posting("Data Analyst", "Chicago, IL"), posting("Data Analyst", "Chicago, IL")];
  const w = await world(rows);
  const r = await w.turn("apply to every data analyst jobs in chicago that pay well");
  assert(r && !/every data analyst jobs/.test(r.reply) && /"apply to every data analyst job in chicago"/i.test(r.reply), r?.reply);
  eq(restateOf(readMassAsk("apply to every data analyst jobs in chicago")!), "every data analyst job in Chicago");
});
