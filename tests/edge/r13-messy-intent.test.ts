// deno-lint-ignore-file no-explicit-any require-await
// R13 messy intent (owner, 2026-11-29): a mass-apply ask texted as slop is said back in ONE line and acted on; every exclusion
// read is named in that line; a limit the postings can't show never queues; with a list on the thread an all/every ask filters
// that list and never queues the whole list (review of #890). In memory: the production search's semantics
// (career_ingest.ts memoryPostingsDb). No network, no database.
import assertNode from "node:assert/strict";
import { applyTurn } from "../../supabase/functions/_shared/career_apply_chat.ts";
import { exclusionsOf, readMassAsk, restateOf, tidyWords } from "../../supabase/functions/_shared/career_messy_ask.ts";
import { memoryWantStore } from "../../supabase/functions/_shared/career_apply_want.ts";
import { memoryPostingsDb } from "../../supabase/functions/_shared/career_ingest.ts";

const eq = (a: unknown, b: unknown, m?: string) => assertNode.deepStrictEqual(a, b, m);
const assert = (v: unknown, m?: string) => assertNode.ok(v, m);
const T = Date.parse("2026-11-29T18:00:00Z");
let seq = 0;
const posting = (title: string, location: string, company?: string, description = "Requirements: SQL, Python. Entry level.") => {
  const i = ++seq;
  return { job_id: `greenhouse:mi${i}:${5000 + i}`, provider: "greenhouse", board: `mi${i}`, company: company ?? `TEST Co ${i}`, title, location,
    url: `https://boards.greenhouse.io/mi${i}/jobs/${5000 + i}`, description, first_seen_at: new Date(T - i * 60000).toISOString(),
    last_seen_at: new Date(T).toISOString(), posted_at: null, closed_at: null } as any;
};
async function world(rows: any[], o: { shortlist?: any[] | null; applied?: any[] } = {}) {
  const db = memoryPostingsDb();
  await db.putMany(rows);
  const wants = memoryWantStore();
  const turn = (message: string) => applyTurn({ message, userId: "u1", now: T, wants, apps: async () => (o.applied ?? []) as any, facts: [], shortlist: o.shortlist ?? null,
    postings: { search: async (w: string[], n: number) => await db.search(w, n) }, posting: async (id: string) => rows.find((p) => p.job_id === id) ?? null, resumeOnFile: async () => true });
  return { turn, queued: async () => (await wants.list("u1")).map((w) => w.posting_key).sort() };
}
const keys = (ps: any[]) => ps.map((p) => p.job_id).sort();
const listOf = (ps: any[]) => ps.map((p) => ({ id: p.job_id, title: p.title, company: p.company, location: p.location, url: p.url }));
const LINE = /^I read that as: ([^\n]+?\.)(?:\s|$)/;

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

Deno.test("two places search both; exclusions leave out by name; the reply says it back first", async () => {
  const chi = [posting("Data Analyst", "Chicago, IL"), posting("Data Analyst", "Chicago, IL", "Amazon")];
  const rem = [posting("Data Analyst", "Remote - US"), posting("Data Analyst", "Remote - US")];
  const w = await world([...chi, ...rem, posting("Data Analyst", "Austin, TX")]);
  const r = await w.turn("aply to all da jobs in chi or remote no amazon pls");
  eq(r?.status, "queued", r?.reply);
  eq(await w.queued(), keys([chi[0], ...rem]));
  const line = LINE.exec(r!.reply)?.[1] ?? "";
  assert(/every data analyst job in Chicago or remote, skipping Amazon\./.test(line), r!.reply);
  assert(/Left out 1 you said to skip \(Data Analyst at Amazon\)/.test(r!.reply), r!.reply);
});

Deno.test("'skip the ones I applied to' leaves those out by name", async () => {
  const done = posting("Data Analyst", "Chicago, IL", "TEST Applied");
  const fresh = [posting("Data Analyst", "Chicago, IL"), posting("Data Analyst", "Chicago, IL")];
  const w = await world([done, ...fresh], { applied: [{ id: "a1", company: "TEST Applied", title: "Data Analyst", url: done.url, created_at: new Date(T - 86400000).toISOString(), state: "confirmed" }] });
  const r = await w.turn("apply to every data analyst job in chicago but skip the ones i already applied to");
  eq(await w.queued(), keys(fresh), r?.reply);
  assert(/ones you already applied to/.test(LINE.exec(r!.reply)?.[1] ?? "") && /Left out 1 you already applied to/.test(r!.reply), r!.reply);
});

Deno.test("adversarial misreads never queue: a kind it can't tell, a criterion it can't read, a fit ask, a hedge", async () => {
  const rows = [posting("Data Analyst", "Chicago, IL", "TEST Bank"), posting("Data Analyst", "Chicago, IL"), posting("Senior Software Engineer", "Chicago, IL")];
  for (const m of [
    "apply to every data analyst role in chicago, but skip the big banks", // a kind of employer the postings don't show
    "apply to all da jobs in chicago that pay well", // a criterion it can't read
    "apply to all senior swe jobs above 150k in chicago", // pay it can't read
    "apply to every data analyst role in chicago that i qualify for", // a fit ask never queues on its own (MA01 ruling)
    "apply to every data analyst role in chicago no startups",
    "i wouldnt apply to every data analyst role in chicago",
    "should i apply to every data analyst role in chicago",
    "dont apply to every data analyst role in chicago",
  ]) {
    const w = await world(rows);
    const r = await w.turn(m);
    eq(await w.queued(), [], `${m}: ${r?.reply}`);
    if (r) assert((r.reply.match(/\?(?=\s|$)/g) ?? []).length <= 1, `${m}: more than one question: ${r.reply}`);
  }
  // The fit ask shows the matches with what each posting asks for, and claims no eligibility.
  const w = await world(rows);
  const r = await w.turn("apply to every data analyst role in chicago that i qualify for");
  assert(/needs: SQL, Python/.test(r!.reply) && /Nothing is queued on a fit ask/.test(r!.reply) && !/\byou qualify\b/i.test(r!.reply), r!.reply);
});

Deno.test("whatever is queued is shown: every queued posting is named in the reply, after the restatement", async () => {
  const rows = Array.from({ length: 6 }, (_, i) => posting(i % 2 ? "Software Engineer" : "Data Analyst", i < 3 ? "Chicago, IL" : "New York, NY"));
  for (const m of ["aply to every da job in chi", "apply to every swe job in nyc or chicago", "apply to 2 da jobs in chi or nyc", "yo apply to all the da roles in new york asap and tailor my resume for each"]) {
    const w = await world(rows);
    const r = await w.turn(m);
    const q = await w.queued();
    if (!q.length) continue;
    assert(LINE.test(r!.reply), `${m}: no restatement: ${r!.reply}`);
    for (const k of q) { const p = rows.find((x) => x.job_id === k)!; assert(r!.reply.includes(`${p.title} at ${p.company}`), `${m}: queued ${p.company} not shown: ${r!.reply}`); }
  }
});

Deno.test("a list on the thread: all/every filters it by role, place, sponsorship and exclusions, never queues all of it", async () => {
  const L = [posting("Data Analyst", "Chicago, IL", "Amazon"), posting("Data Analyst", "Chicago, IL", "Google"), posting("Data Analyst", "Chicago, IL"),
    posting("Data Analyst", "Chicago, IL", undefined, "We are unable to sponsor visas for this role."), posting("Data Analyst", "New York, NY"),
    posting("Marketing Coordinator", "Chicago, IL"), posting("Data Analyst", "Chicago, IL")];
  const chi = L.filter((p) => p.title === "Data Analyst" && /Chicago/.test(p.location));
  for (const [m, want] of [
    ["apply to every data analyst role in Chicago", chi],
    ["apply to every data analyst role in Chicago that sponsor", chi.filter((p) => !/unable/.test(p.description))],
    ["apply to every data analyst role in Chicago but not amazon", chi.filter((p) => p.company !== "Amazon")],
    ["apply to all of them except the ones at google", L.filter((p) => p.company !== "Google")],
    ["apply to all senior SWE jobs above 150k in Chicago", []],
  ] as [string, any[]][]) {
    const w = await world([...L, posting("Data Analyst", "Chicago, IL", "TEST Not Listed")], { shortlist: listOf(L) });
    const r = await w.turn(m);
    // Typed plainly, #890's list reader answers (it asks on a lowercase "but not amazon", architect ruling pending): never more
    // than the batch the ask names, never the whole list.
    const got = await w.queued();
    assert(got.every((k) => keys(want).includes(k)) && got.length < L.length, `${m}: ${r?.reply}`);
    // Typed as slop, the same batch, said back first.
    const v = await world([...L, posting("Data Analyst", "Chicago, IL", "TEST Not Listed")], { shortlist: listOf(L) });
    const messy = m.toLowerCase().replace(/apply/, "aply").replace(/chicago/, "chi").replace(/data analyst/, "da") + " pls";
    const rv = await v.turn(messy);
    eq(await v.queued(), keys(want), `${messy}: ${rv?.reply}`);
    assert(LINE.test(rv!.reply), `${messy}: ${rv!.reply}`);
  }
});

// Review of #890, follow-up (pre-existing on trunk): with a list on the thread, a count or "top N" plus an exclusion dropped the
// exclusion ("all 8 of them except google" queued all 8; "the top 3 of them except google" queued the 3 Google postings).
Deno.test("a count of the thread's list with an exclusion leaves the exclusion out, then counts", async () => {
  const g = [posting("Software Engineer", "Chicago, IL", "Google"), posting("Software Engineer II", "Chicago, IL", "Google"), posting("Software Engineer III", "Chicago, IL", "Google")];
  const rest = Array.from({ length: 5 }, () => posting("Software Engineer", "Chicago, IL"));
  const L = [...g, ...rest];
  for (const [m, want] of [
    ["apply to all 8 of them except google", rest],
    ["apply to the top 3 of them except google", rest.slice(0, 3)],
    ["apply to 3 of them except google", rest.slice(0, 3)],
    ["aply to the top 3 of em except google pls", rest.slice(0, 3)],
    ["apply to all 8 of them but not Google", rest],
  ] as [string, any[]][]) {
    const w = await world(L, { shortlist: listOf(L) });
    const r = await w.turn(m);
    eq(await w.queued(), keys(want), `${m}: ${r?.reply}`);
    assert(/skipping Google/.test(LINE.exec(r!.reply)?.[1] ?? ""), `${m}: ${r!.reply}`);
  }
  // A tail the reader can't take is never dropped: nothing is queued.
  const w = await world(L, { shortlist: listOf(L) });
  const r = await w.turn("apply to the top 3 of them that pay well");
  eq(await w.queued(), [], r?.reply);
});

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

// D-110 (2): a fit ask shows the F-05 File, made from a stored view: each match with what its posting asks for beside the
// confirmed facts, no eligibility claim, and nothing on it that prepares, approves or sends.
Deno.test("D-110: the fit ask's F-05 File", async () => {
  const { rolesShortlistFile } = await import("../../supabase/functions/_shared/file_family_roles.ts");
  const { familyPage } = await import("../../supabase/functions/_shared/file_family.ts");
  const rows = [posting("Data Analyst", "Chicago, IL"), posting("Data Analyst", "Chicago, IL")];
  let made: { title: string; view: any } | null = null;
  const db = memoryPostingsDb();
  await db.putMany(rows);
  const r = await applyTurn({ message: "aply to every da job in chi that i qualify for", userId: "u1", now: T, wants: memoryWantStore(), apps: async () => [], facts: [{ text: "SQL, 2 years", status: "confirmed" }],
    shortlist: null, postings: { search: async (w: string[], n: number) => await db.search(w, n) }, resumeOnFile: async () => true,
    roleFile: async (title: string, view: unknown) => { made = { title, view }; return "https://trainee.example/f/abc"; } } as any);
  assert(made, r?.reply);
  assert(/https:\/\/trainee\.example\/f\/abc/.test(r!.reply) && /Nothing is queued on a fit ask/.test(r!.reply), r!.reply);
  // As trainee-file/handler.ts draws a stored read-only F-05.
  const html = familyPage(rolesShortlistFile(made!.view), { now: T, tz: "America/Chicago" });
  assert(/The posting asks for: SQL, Python/.test(html) && /Your confirmed facts: SQL, 2 years/.test(html), "requirements beside the confirmed facts");
  assert(/not a finding that you qualify/.test(html) && !/\byou qualify\b(?! )/.test(html.replace(/not a finding that you qualify/g, "")), "no eligibility claim");
  assert(!/<form[^>]*method="post"/i.test(html) && !/type="checkbox"/.test(html), "nothing on it posts or selects");
  assert(/Listed, not prepared/.test(html) && !/Ready to prepare/.test(html), "it says nothing is prepared");
});

// D-110 (4): a second ask in the same message: cover letters are said plainly to be unavailable; tailoring is part of preparation.
Deno.test("D-110: side asks: cover letters said unavailable, tailoring part of preparation", async () => {
  const rows = [posting("Data Analyst", "Chicago, IL"), posting("Data Analyst", "Chicago, IL")];
  const v = await world(rows);
  const c: any = await v.turn("apply to every da job in chi and write cover letters for each and tailor my resume");
  assert(/Cover letters aren't available yet/.test(c.reply) && /resume tailored to it/.test(c.reply) && !c.side, c.reply);
});

// D-110 (4): a second ask in the same message: draft-only side tasks go to the networking turn (drafts, nothing sent); cover
// letters are said plainly to be unavailable; tailoring is part of preparation.
Deno.test("D-110: side asks: an outreach draft is handed on to the networking turn, nothing sent", async () => {
  const rows = [posting("Data Analyst", "Chicago, IL"), posting("Data Analyst", "Chicago, IL")];
  const w = await world(rows);
  const r: any = await w.turn("apply to every da job in chi and message the recruiters at each one");
  eq(r?.side, ["message the recruiters at each one"], r?.reply);
  const v = await world(rows);
  const c: any = await v.turn("apply to every da job in chi and write cover letters for each and tailor my resume");
  assert(/Cover letters aren't available yet/.test(c.reply) && /resume tailored to it/.test(c.reply) && !c.side, c.reply);
});

// Review of #901 (rejected at a78c04c44), every reviewer input. 1: an exclusion it can't read is never an employer, and nothing is
// queued; a title word filters only titles that literally carry it. 2: a misspelled employer is that employer, named by its real
// name. 3: a hedge is said back and offered, never queued.
const R901 = () => {
  const L = [posting("Data Analyst", "Chicago, IL", "Amazon"), posting("Senior Data Analyst", "Chicago, IL"), posting("Data Analyst", "Chicago, IL"),
    posting("Data Analyst, Entry Level", "Chicago, IL"), posting("Data Analyst", "Chicago, IL")];
  return L;
};
Deno.test("review of #901 (1): an unreadable exclusion is asked, never read as an employer, never queued; with and without a list", async () => {
  for (const tail of ["except the sketchy ones", "but not the big ones", "no weird ones", "but not the shady ones"]) {
    for (const listed of [false, true]) {
      const L = R901();
      const ask = listed ? `apply to every data analyst job in chicago ${tail}` : `apply to every data analyst job in chicago ${tail}`;
      const w = await world(L, { shortlist: listed ? listOf(L) : null });
      const r = await w.turn(ask);
      eq(await w.queued(), [], `${ask} (list ${listed}): ${r?.reply}`);
      assert(!/skipping (?:Sketchy|Big|Weird|Shady)\b/.test(r?.reply ?? ""), `${ask}: read as an employer: ${r?.reply}`);
      assert(((r?.reply ?? "").match(/\?(?=\s|$)/g) ?? []).length <= 1, `${ask}: ${r?.reply}`);
    }
  }
});
Deno.test("review of #901 (1): 'avoid anything senior' / 'skip anything entry level' leave out the titles that literally say so, and say so", async () => {
  for (const [tail, word] of [["but avoid anything senior", /Senior/], ["skip anything entry level", /Entry Level/]] as [string, RegExp][]) {
    for (const listed of [false, true]) {
      const L = R901();
      const w = await world(L, { shortlist: listed ? listOf(L) : null });
      const r = await w.turn(`aply to every da job in chi ${tail}`);
      const want = L.filter((p) => !word.test(p.title));
      eq(await w.queued(), keys(want), `${tail} (list ${listed}): ${r?.reply}`);
      assert(/titles/.test(LINE.exec(r!.reply)?.[1] ?? "") && /in the title/.test(r!.reply), r!.reply);
    }
  }
});
Deno.test("review of #901 (2): a misspelled employer is that employer, named by its real name; a name near none asks", async () => {
  for (const typo of ["amzon", "amazom"]) {
    for (const listed of [false, true]) {
      const L = R901();
      const w = await world(L, { shortlist: listed ? listOf(L) : null });
      const r = await w.turn(`apply to every data analyst job in chicago no ${typo}`);
      eq(await w.queued(), keys(L.slice(1)), `${typo} (list ${listed}): ${r?.reply}`);
      assert(new RegExp(`skipping Amazon \\(you wrote ${typo}\\)`).test(LINE.exec(r!.reply)?.[1] ?? ""), r!.reply);
    }
  }
  const w = await world(R901());
  const r = await w.turn("apply to every data analyst job in chicago no zorblax");
  eq(await w.queued(), [], r?.reply);
  assert(/"zorblax"/.test(r!.reply) && (r!.reply.match(/\?(?=\s|$)/g) ?? []).length === 1, r!.reply);
});
Deno.test("review of #901 (3): a hedge is said back with an offer and queues nothing, on every path into the apply turn", async () => {
  for (const m of ["im thinking about applying to 50 data analyst jobs in chicago", "thinking of applying to every data analyst job in chicago",
    "i'm considering applying to all the data analyst jobs in chicago", "i might apply to every data analyst job in chicago", "planning to apply to 20 da jobs in chi",
    "maybe i apply to all the da jobs in chi", "wondering if i should apply to every data analyst role in chicago", "i might apply to the Data Analyst role at Amazon"]) {
    const w = await world(R901());
    const r = await w.turn(m);
    eq(await w.queued(), [], `${m}: ${r?.reply}`);
    if (r && /every|all|\d/.test(m)) assert(/^I read that as: /.test(r.reply) && /Want me to apply to these\?/.test(r.reply), `${m}: ${r.reply}`);
  }
  // The planner's apply step is given what was typed: a hedge typed is a hedge there too.
  const db = memoryPostingsDb(); await db.putMany(R901());
  const wants = memoryWantStore();
  await applyTurn({ message: "apply to every data analyst job in chicago", typed: "im thinking about applying to every data analyst job in chicago", userId: "u1", now: T, wants, apps: async () => [], facts: [],
    shortlist: null, postings: { search: async (w: string[], n: number) => await db.search(w, n) }, resumeOnFile: async () => true } as any);
  eq((await wants.list("u1")).length, 0);
});
Deno.test("review of #901: namedCanon never reads an article as a role", async () => {
  const { namedCanon } = await import("../../supabase/functions/_shared/career_messy_ask.ts");
  eq(namedCanon("apply to the role at google"), null);
  eq(namedCanon("aply to the da role at google"), "apply to the Data Analyst role at Google");
});

// Re-review of #901 (architect decision): an act-ask is imperative-shaped (filler, then an apply verb in its base form, no
// first-person subject or auxiliary before it); anything else that mentions applying is a hedge or a statement: said back,
// offered, never queued. HEDGE stays as a second gate.
Deno.test("re-review of #901: typo'd hedges and statements are offered, never queued; imperative asks act", async () => {
  const hedges = [
    // the reviewer's inputs
    "thinkin bout applying to 50 da jobs in chi", "im thinkin about applying to every da job in chi", "im thinkng of applying to every da job in chi",
    "considring applying to all da jobs in chi", "lowkey thinking abt applying to every da job in chi",
    "applying to 50 da jobs in chi might be good", "been meaning to apply to every da job in chi", "i mite apply to every da job in chi",
    // invented
    "ive been thinkin abt aplying to 30 da jobs in chi", "kinda tempted to apply to every da job in chi", "prob gonna apply to all the da jobs in chi at some point",
    "i wanna apply to every da job in chi eventually", "idk if i should aply to every da job in chi", "might aply to 20 da roles in chi tmrw",
    "maybe ill apply to every da job in chi", "we're considering applying to all da jobs in chi", "i'd apply to every da job in chi if they sponsored",
    "thinkn abt applyin to every da job in chi", "i mite aply 2 the da role at amazon",
  ];
  for (const m of hedges) {
    const w = await world(R901());
    const r = await w.turn(m);
    eq(await w.queued(), [], `${m}: ${r?.reply}`);
    if (r) assert(((r.reply.match(/\?(?=\s|$)/g) ?? []).length) <= 1, `${m}: ${r.reply}`);
  }
  for (const m of ["pls aply to every da job in chi", "can you apply to every da job in chi", "ok so apply to every da job in chi", "yo go apply to all the da jobs in chi rn", "could u apply to every da job in chi"]) {
    const w = await world(R901());
    const r = await w.turn(m);
    eq((await w.queued()).length, R901().length, `${m}: ${r?.reply}`);
  }
});
Deno.test("re-review of #901: a slip equally near two employers asks which; 'maybe skip' and 'not sure abt' are read right", async () => {
  const L = [posting("Data Analyst", "Chicago, IL", "Amazon"), posting("Data Analyst", "Chicago, IL", "Amazing Labs"), posting("Data Analyst", "Chicago, IL")];
  for (const listed of [false, true]) {
    const w = await world(L, { shortlist: listed ? listOf(L) : null });
    const r = await w.turn("apply to every da job in chi no amazin");
    eq(await w.queued(), [], r?.reply);
    assert(/Amazon or Amazing Labs/.test(r!.reply) && (r!.reply.match(/\?(?=\s|$)/g) ?? []).length === 1, r!.reply);
  }
  const w = await world(L);
  const r = await w.turn("apply to every da job in chi or remote maybe skip amazon");
  assert(!/Maybe/.test(LINE.exec(r!.reply)?.[1] ?? ""), r!.reply);
  eq(await w.queued(), keys(L.slice(1)), r?.reply);
  const v = await world(L);
  const rv = await v.turn("apply to every da job in chi not sure abt amazon");
  eq(await v.queued(), [], rv?.reply);
  assert(!/employer called "sure/.test(rv!.reply), rv!.reply);
});

// Round 3 of #901. Blocking: a cancel or pause after a comma was read as a second place and the whole batch queued. Ruling 1: a
// cancel or pause anywhere is a boundary, nothing queued (a cancel holds off; a pause shows the matches with an offer). Ruling 2:
// a trailing comma clause joins the places only when it is a known place, or "or"/"and" and a known place.
Deno.test("round 3 of #901: a cancel or a pause after the ask queues nothing", async () => {
  const L = [...R901(), posting("Data Analyst", "Boston, MA"), posting("Data Analyst", "Boston, MA"), posting("Data Analyst", "Chicago, IL")];
  for (const tail of ["nvm", "nah", "forget it", "cancel", "nevermind", "never mind", "scratch that", "jk", "actually don't"]) {
    const w = await world(L);
    const r = await w.turn(`apply to 50 da jobs in chi, ${tail}`);
    eq(await w.queued(), [], `${tail}: ${r?.reply}`);
    assert(/holding off: nothing queued/.test(r!.reply) && !/Nvm|Nah|Cancel/.test(r!.reply), `${tail}: ${r!.reply}`);
  }
  for (const tail of ["hold on", "lmk first", "wait", "not yet", "show me first"]) {
    const w = await world(L);
    const r = await w.turn(`apply to 50 da jobs in chi, ${tail}`);
    eq(await w.queued(), [], `${tail}: ${r?.reply}`);
    assert(/Want me to apply to these\?/.test(r!.reply) && /^I read that as: 50 data analyst jobs in Chicago\./.test(r!.reply), `${tail}: ${r!.reply}`);
  }
  // A limit that opens with "don't" is still an exclusion, not a cancel.
  const { readMassAsk } = await import("../../supabase/functions/_shared/career_messy_ask.ts");
  eq(readMassAsk("apply to every da job in chi but dont include amazon")?.skipEmployers, ["Amazon"]);
});
Deno.test("round 3 of #901: 'in chi, or boston' searches both; an unknown trailing clause is asked, never a place", async () => {
  const L = [posting("Data Analyst", "Chicago, IL"), posting("Data Analyst", "Boston, MA"), posting("Data Analyst", "Austin, TX")];
  for (const m of ["apply to every da job in chi, or boston", "apply to every da job in chi, boston", "apply to every da job in chi and boston", "apply to every da job in chi or boston"]) {
    const w = await world(L);
    const r = await w.turn(m);
    eq(await w.queued(), keys(L.slice(0, 2)), `${m}: ${r?.reply}`);
    assert(/in Chicago or Boston\./.test(LINE.exec(r!.reply)?.[1] ?? ""), r!.reply);
  }
  const w = await world(L);
  const r = await w.turn("apply to every da job in chi, for real");
  eq(await w.queued(), [], r?.reply);
});
Deno.test("round 3 of #901: clear imperatives act: yes, let's, i want you to, help me, the person's own 'i want to'", async () => {
  for (const lead of ["yes", "yeah", "yep", "sure", "ok yes", "let's", "lets", "i want you to", "i need you to", "i'd like you to", "can you help me", "help me", "please help me", "i want to"]) {
    const L = R901();
    const w = await world(L);
    const r = await w.turn(`${lead} apply to every data analyst job in chicago`);
    eq((await w.queued()).length, L.length, `${lead}: ${r?.reply}`);
  }
});
Deno.test("round 3 of #901: 'not sure abt applying' is a doubt; 'apply button broken, apply to 20 ...' reads the second apply", async () => {
  const w = await world(R901());
  const r = await w.turn("im not sure abt applying to every da job in chi");
  eq(await w.queued(), [], r?.reply);
  assert(/^I read that as: every data analyst job in Chicago\./.test(r!.reply) && !/"not sure|"i'm"/.test(r!.reply), r!.reply);
  const v = await world(R901());
  const rv = await v.turn("apply button broken, apply to 20 da jobs in chi");
  assert(/^I read that as: 20 data analyst jobs in Chicago\./.test(rv!.reply) && !/button/i.test(LINE.exec(rv!.reply)?.[1] ?? ""), rv!.reply);
});
