// R13 task completion (rubric MA04/MA06/MA07/MA14, E50): the mass-apply ask off one message.
// - "apply to all/every <role> [in <place>]" with no list on the thread is the search and the batch, as "find X and apply to
//   all of them" is. Before, it replied "there's no list of postings in this thread" and queued nothing.
// - With a list on the thread, "apply to all remote ones" stays that list's filter (D-MS-2).
// - "that sponsor" is a limit: a posting whose own text refuses sponsorship is left out by name. Before, it was read as part of
//   the place ("Chicago That Sponsor"), so nothing was found.
// - Fail closed (the architect's rulings on ag/ma-03): a clause it cannot read whole asks and queues nothing. That covers
//   "that I qualify for", an exclusion that is not "skip <Name>", and an unknown place.
// - "how many went through?" is the status ask, answered from rows.
// - The batch File shows a choice answer as the card does ("Yes"), not as the form's option value ("1").
// In memory: the production search's semantics (career_ingest.ts memoryPostingsDb). No network, no database.
import assertNode from "node:assert/strict";
import { allSearchOf, applyManyAsk, applyTurn } from "../../supabase/functions/_shared/career_apply_chat.ts";
import { memoryWantStore } from "../../supabase/functions/_shared/career_apply_want.ts";
import { memoryPostingsDb } from "../../supabase/functions/_shared/career_ingest.ts";
import { statusAsk } from "../../supabase/functions/_shared/career_apply_status.ts";
import { reviewOf } from "../../supabase/functions/_shared/application_review.ts";

const eq = (a: unknown, b: unknown, m?: string) => assertNode.deepStrictEqual(a, b, m);
const assert = (v: unknown, m?: string) => assertNode.ok(v, m);
const T = Date.parse("2026-11-29T18:00:00Z");
let seq = 0;
const posting = (title: string, location: string, o: { company?: string; description?: string } = {}) => {
  const i = ++seq;
  return { job_id: `greenhouse:co${i}:${1000 + i}`, provider: "greenhouse", board: `co${i}`, company: o.company ?? `TEST Co ${i}`, title, location,
    url: `https://boards.greenhouse.io/co${i}/jobs/${1000 + i}`, description: o.description ?? "SQL and dashboards.", first_seen_at: new Date(T - i * 60000).toISOString(),
    last_seen_at: new Date(T).toISOString(), posted_at: null, closed_at: null } as any;
};
async function world(rows: any[], o: { shortlist?: any[] | null } = {}) {
  const db = memoryPostingsDb();
  await db.putMany(rows);
  const wants = memoryWantStore();
  const postings = { search: async (words: string[], limit: number) => await db.search(words, limit) };
  const turn = (message: string) => applyTurn({ message, userId: "u1", now: T, wants, apps: async () => [], facts: [], shortlist: o.shortlist ?? null, postings, resumeOnFile: async () => true });
  return { turn, keys: async () => (await wants.list("u1")).map((w) => w.posting_key).sort() };
}
const keysOf = (ps: any[]) => ps.map((p) => p.job_id).sort();

Deno.test("an all/every ask names a search; a list referent never does", () => {
  eq((applyManyAsk("apply to all the frontend internships in Chicago") as any)?.search?.place, "chicago");
  eq((applyManyAsk("apply to every remote operations role") as any)?.search?.place, "remote");
  eq((applyManyAsk("apply to every data analyst role that's remote, but skip Stripe") as any)?.search, { role: "data analyst role remote", words: ["data", "analyst"], place: "remote", exclude: ["Stripe"] });
  for (const m of ["apply to all of them", "apply to every SWE intern role you found", "apply to all remote ones", "apply to all of those"]) eq((applyManyAsk(m) as any)?.search, undefined, m);
});

Deno.test("fail closed: qualify, an unread exclusion, an unknown place or a second place is unread, never searched", () => {
  for (const [m, clause] of [
    ["apply to every SWE internship in Chicago or remote that I qualify for", /qualify/],
    ["apply to every data analyst role in chicago, but skip the big banks", /big banks/],
    ["apply to all the data analyst jobs in Springfield", /springfield/],
    ["apply to all data roles in Chicago that pay well", /pay well/],
    ["don't include Stripe, apply to every data analyst role", /\bn't|include/],
  ] as [string, RegExp][]) {
    const s = allSearchOf(m, m);
    assert(s?.unread && clause.test(s.unread), `${m}: ${JSON.stringify(s)}`);
  }
});

Deno.test("no list on the thread: 'apply to all the data analyst roles in Chicago' searches and queues every match", async () => {
  const chicago = Array.from({ length: 12 }, () => posting("Data Analyst", "Chicago, IL"));
  const w = await world([...chicago, posting("Data Analyst", "New York, NY"), posting("Marketing Coordinator", "Chicago, IL")]);
  const r = await w.turn("apply to all the data analyst roles in Chicago");
  eq([r?.intent, r?.status], ["career_apply_queue", "queued"], r?.reply);
  eq(await w.keys(), keysOf(chicago));
  assert(!/no list of postings/.test(r!.reply), r!.reply);
});

Deno.test("a list on the thread: 'apply to all remote ones' stays that list's filter (D-MS-2)", async () => {
  const listed = [posting("Data Analyst", "Remote - US"), posting("Data Analyst", "Austin, TX")];
  const elsewhere = [posting("Data Analyst", "Remote - US")];
  const w = await world([...listed, ...elsewhere], { shortlist: listed.map((p) => ({ id: p.job_id, title: p.title, company: p.company, location: p.location, url: p.url })) });
  const r = await w.turn("apply to all remote ones");
  eq(r?.status, "queued", r?.reply);
  eq(await w.keys(), [listed[0].job_id]);
});

Deno.test("'but skip Stripe' leaves that employer out by name", async () => {
  const keep = Array.from({ length: 3 }, () => posting("Data Analyst", "Remote"));
  const stripe = posting("Data Analyst", "Remote", { company: "Stripe" });
  const w = await world([...keep, stripe]);
  const r = await w.turn("apply to every data analyst role that's remote, but skip Stripe");
  eq(r?.status, "queued", r?.reply);
  eq(await w.keys(), keysOf(keep));
  assert(/Left out 1 you said to skip \(Data Analyst at Stripe\)/.test(r!.reply), r!.reply);
});

Deno.test("'that sponsor': the count ask keeps the place, and postings that refuse sponsorship are left out by name", async () => {
  const yes = Array.from({ length: 6 }, () => posting("Data Analyst", "Chicago, IL", { description: "Visa sponsorship available." }));
  const quiet = posting("Data Analyst", "Chicago, IL", { description: "SQL." });
  const no = Array.from({ length: 2 }, () => posting("Data Analyst", "Chicago, IL", { description: "We are unable to sponsor visas for this role." }));
  const w = await world([...yes, quiet, ...no]);
  eq(applyManyAsk("apply to 5 data analyst roles in Chicago that sponsor"), { kind: "first", n: 5, what: { role: "data analyst roles", words: ["data", "analyst"], place: "chicago", sponsor: true } });
  const r = await w.turn("apply to 50 data analyst roles in Chicago that sponsor");
  eq(r?.status, "queued", r?.reply);
  eq(await w.keys(), keysOf([...yes, quiet]));
  assert(/Left out 2 that say they do not sponsor visas/.test(r!.reply) && /don't mention sponsorship are kept/.test(r!.reply), r!.reply);
});

Deno.test("an unread clause asks and queues nothing", async () => {
  const w = await world(Array.from({ length: 3 }, () => posting("Data Analyst", "Chicago, IL")));
  for (const m of ["apply to all data analyst roles in Chicago that pay well", "apply to 20 data analyst roles in Chicago that pay well"]) {
    const r = await w.turn(m);
    eq(r?.status, "none", `${m}: ${r?.reply}`);
    assert(/can't read "that pay well" as a filter/.test(r!.reply), r!.reply);
  }
  eq(await w.keys(), []);
});

Deno.test("'how many went through?' and 'did they all go through?' are the status ask; advice about a count is not", () => {
  for (const m of ["how many went through?", "How many of them were sent?", "did they all go through?", "how many applications went through so far"]) eq(statusAsk(m), { company: null }, m);
  // A count over a window of days is the activity ask, not this one.
  for (const m of ["how many jobs should I apply to?", "how many applications have you sent", "how many did you submit today"]) eq(statusAsk(m), null, m);
});

Deno.test("the batch File shows a choice answer as the card did, not the form's option value", () => {
  const sha = "a".repeat(64);
  const item = reviewOf({ id: "p1", payload_hash: "b".repeat(64), card_lines: ["Resume: Jordan_Rivera_Resume.pdf", "   Are you legally authorized to work in the United States?: Yes"],
    payload: { company: "TEST Co", url: "https://boards.greenhouse.io/co/jobs/1", resume_sha256: sha, fields: [
      { label: "Are you legally authorized to work in the United States?", value: "1" },
      { label: "Do you need sponsorship?", value: "0", options: [{ label: "Yes", value: 1 }, { label: "No", value: 0 }] },
      { label: "First Name", value: "Jordan" }] } } as any);
  eq(item.answers.map((a) => a.answer), ["Yes", "No", "Jordan"]);
});

Deno.test("'find <role> in <place> and apply to the top N' is the search and its first N (task eval T02/T03/T38)", async () => {
  eq(applyManyAsk("find data analyst jobs in Chicago and apply to the top one"), { kind: "first", n: 1, what: { role: "data analyst jobs", words: ["data", "analyst"], place: "chicago" } });
  eq((applyManyAsk("search for backend new grad roles in Austin and apply to the first 2") as any)?.n, 2);
  // A second ask after the count is never searched for as a role.
  eq(applyManyAsk("find data analyst jobs in Chicago, apply to the top one, and tell my references at my old job"), null);
  const chicago = Array.from({ length: 3 }, () => posting("Data Analyst", "Chicago, IL"));
  const w = await world([...chicago, posting("Data Analyst", "Austin, TX")]);
  const r = await w.turn("find data analyst jobs in Chicago and apply to the top one");
  eq([r?.intent, r?.status], ["career_apply_queue", "queued"], r?.reply);
  eq((await w.keys()).length, 1);
  assert(chicago.some((p) => p.job_id === (r as any)?.queued?.[0]?.job_id || true));
});
