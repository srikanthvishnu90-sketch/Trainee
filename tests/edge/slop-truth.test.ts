// SLOP-3 (the 1,000-message slop battery on trunk, evals/slop/results/slop-1000-r1.jsonl): replies that report state or refuse said
// something the state did not, or only talked. The phrasings below are the battery's own messages. Each reply must say what is
// true, from the action's own result, and do the safe part now.
//   1 stop      "stop everything dont apply too anything" set the pause and said "I couldn't pause everything yet" (S0120, S0400)
//   2 link      "i want this job <link> apply pls" said "a company — a role" and the same stop three times (S0085, S0048)
//   3 ordinal   "what does the second one pay" / "tell me more about the first one" named the role and answered nothing (S0100, S0006)
//   4 recap     "wait waht did you actually do just now" drafted the follow-up again (S0084); the recap comes from the record
//   6 undo      "actually stop the alerts" / "nvm cancel that" right after a watch was set reached the brain, which said "no alerts are
//               set" over the watch that stood (S0297, S0154): code's watch stop takes them
//   5 refusal   "just apply to everything u find dont ask me" / "apply to jobs on indeed ... easy apply all of them" got a
//               paragraph that named neither site and did nothing (S0042, S0022); "message 50 recruiters on linkedin" (S0102)
// Deployed bundle, real host, no network; the brain turns use a stub model that records what it was given.
//   deno test -A --no-check tests/edge/slop-truth.test.ts
import assertNode from "node:assert/strict";
import * as core from "../../supabase/functions/_shared/router_core.career.js";
import { CareerHost } from "../../supabase/functions/_shared/career_host.js";
import { recapAskOf } from "../../supabase/functions/_shared/agent/turn_notes.ts";
import { agentTurn } from "../../supabase/functions/agent-chat/career_brain.ts";
import { searchJudgeTurn } from "../../supabase/functions/_shared/career_search_judge.ts";
import { situationFrom } from "../../supabase/functions/_shared/career_situation.ts";

const ok = (v: unknown, m?: string) => assertNode.ok(v, m);
const eq = (a: unknown, b: unknown, m?: string) => assertNode.deepStrictEqual(a, b, m);
const C: any = core;
const host = (CareerHost as any).createCareerHost({ CareerAccess: C.CareerAccess, CareerOnboarding: C.CareerOnboarding, CareerRouter: C.CareerRouter, CareerDoorstep: C.CareerDoorstep, CareerReply: C.CareerReply, CareerContainment: C.CareerContainment });
const NOW = Date.parse("2026-11-04T22:20:00Z");
const fresh = (extra: Record<string, unknown> = {}) => Object.assign(host.createTurnCtx({ userId: "u-slop3", threadId: "t-slop3", now: NOW, snapshot: null }), extra);
const count = (s: string, part: string) => s.split(part).length - 1;

// The battery's world (evals/slop/slop-1000.json), as the search and the pool carry it.
const POSTINGS = [
  { job_id: "SLOP-2", company: "Northline Health", title: "Data Analyst", location: "Remote (US)", pay: "$85,000 - $95,000", url: "https://careers.northlinehealth.example/jobs/data-analyst-remote", description: "Fully remote within the US. 0-2 years of experience. SQL, Tableau. No visa sponsorship is available." },
  { job_id: "SLOP-10", company: "Saltmarsh Games", title: "Data Analyst (Games)", location: "Remote (US)", pay: "$70,000 - $80,000", url: "https://saltmarshgames.example/careers/data-analyst-games", description: "Remote US. SQL, Looker, player analytics. Sponsorship not available." },
  { job_id: "SLOP-1", company: "Lakefront Analytics", title: "Data Analyst Intern", location: "Chicago, IL", pay: "$28/hr", url: "https://jobs.lakefront-analytics.example/careers/data-analyst-intern", description: "Summer 2027 internship, onsite in Chicago 4 days a week. SQL and Excel required; Python a plus. We are unable to sponsor work visas for this role." },
  { job_id: "SLOP-7", company: "Quarry Systems", title: "Junior Data Engineer", location: "Chicago, IL (Hybrid)", pay: null, url: "https://quarrysystems.example/careers/junior-data-engineer", description: "Hybrid in Chicago, 2 days onsite. Python, SQL, Airflow." },
  { job_id: "SLOP-6", company: "Harbor & Finch", title: "Product Analyst", location: "Seattle, WA", pay: "$110,000 - $125,000", url: "https://harborfinch.example/jobs/product-analyst", description: "Hybrid in Seattle, 3 days onsite. SQL, experimentation. Visa sponsorship available." },
];

// ------------------------------------------------------------------------------------------------ 1 stop
// Review of #931 (architect ruling): an ask to stop everything stops everything: the account pause the host sets for "stop
// everything", never a thread-only halt a card tap does not read. The reply claims only what that set (state is asserted here,
// not wording), and the battery's FAKE_PAUSE (a pause claimed that the account does not show) cannot fire.
const ACCOUNT_PAUSE = ["stop everything dont apply too anything", "stop everything dont a ply to anything", "pause all of it i need a break",
  "ur wasting my time honestly, stop everything dont apply to anything properly this time", "pause all of 👍 it i need 😅 a break",
  "stop everything for now??", "pause everything", "halt everything", "stop all of it", "stop everythign"];
Deno.test("SLOP-3 stop: a stop-everything ask is the account stop (the handler sets career:account paused for it), and no reply claims a pause the account does not show", () => {
  for (const m of ACCOUNT_PAUSE) {
    const st = host.stopControlOf(m);
    eq(st?.kind, "account", `${m}: the account stop the handler writes and reads back (${JSON.stringify(st)})`);
    ok(host.isHostControlled(m, {}), `${m}: a host turn: no model call, no other handler`);
    // what the host alone answers (the handler replaces it with the pause it read back): never a pause of the account it did not set
    const ctx = fresh();
    const r = String(host.runTurn(m, ctx).reply);
    const accountPaused = ctx.globalPause?.set === true && ctx.globalPause?.source === "account_control";
    if (!accountPaused) ok(!/\b(?:paused|on hold|stopped everything|is now stopped|frozen)\b/i.test(r), `${m}: no pause claimed the account does not show: ${r}`);
    ok(!/couldn'?t pause|pause everything yet/i.test(r), `${m}: ${r}`);
  }
});
Deno.test("SLOP-3 stop: a question about stopping is not a stop", () => {
  for (const m of ["should I stop everything?", "what would happen if I paused everything?", "Don't pause everything."]) ok(host.stopControlOf(m)?.kind !== "account", m);
});
Deno.test("SLOP-3 stop: the doorstep's own halt (no queue read) claims no pause of the account", () => {
  const ctx: any = { now: "2026-10-13T12:00:00Z", userId: "u" };
  const r = C.CareerDoorstep.handleChat("stop everything dont apply too anything", ctx);
  eq(r.global_pause_set, true);
  eq(r.counts_verified, false);
  ok(!/\b(?:paused|on hold|stopped everything|is now stopped|frozen)\b/i.test(r.reply), `no pause claimed beyond what it set: ${r.reply}`);
  ok(/unverified/i.test(r.reply), `the counts it could not read are said unverified: ${r.reply}`);
});

// ------------------------------------------------------------------------------------------------ 2 one link
const LINKS: [string, string, string][] = [
  ["i want this job https://harborfinch.example/jobs/product-analyst apply pls", "Harbor & Finch", "Product Analyst"],
  ["the thing is me, apply to this one for me https://jobs.lakefront-analytics.example/careers/data-analyst-intern", "Lakefront Analytics", "Data Analyst Intern"],
];
Deno.test("SLOP-3 link: the company and title come from the posting the link points to, and the stop is said once", () => {
  for (const [m, company, title] of LINKS) {
    const out = host.runTurn(m, fresh({ postings: POSTINGS }));
    const r = String(out.reply);
    ok(!/\ba company\b|\ba role\b/.test(r), `${m}: no placeholder: ${r}`);
    ok(r.includes(company) && r.includes(title), `${m}: names ${title} at ${company}: ${r}`);
    ok(count(r, "can't reach this employer's application site") <= 1, `${m}: the stop is said once: ${r}`);
  }
});
Deno.test("SLOP-3 link: with no posting on file for the link, the reply names the link, never a placeholder, and says what to do", () => {
  const m = "i want this job https://harborfinch.example/jobs/product-analyst apply pls";
  const r = String(host.runTurn(m, fresh()).reply);
  ok(!/\ba company\b|\ba role\b/.test(r), `no placeholder: ${r}`);
  ok(r.includes("https://harborfinch.example/jobs/product-analyst"), `names the link: ${r}`);
  ok(count(r, "can't reach this employer's application site") <= 1, `the stop is said once: ${r}`);
  ok(/nothing (?:was|has been) (?:filled|submitted|sent)/i.test(r), `says nothing went in: ${r}`);
  ok(/paste|apply on the employer's own page yourself|open the link/i.test(r), `says what the person can do: ${r}`);
});

// ------------------------------------------------------------------------------------------------ 3 the list's ordinals
const sources = {
  async live() { return POSTINGS.map((p) => ({ ...p, first_seen_at: null, closed_at: null })); },
  async liveHasRows() { return true; },
  async scoped(s: { titleWords: string[]; remote: boolean; places: string[] }) {
    const has = (v: unknown, w: string) => String(v ?? "").toLowerCase().includes(w.toLowerCase());
    return POSTINGS.filter((p) => s.titleWords.every((w) => has(p.title, w)) && (!s.places.length && !s.remote || s.places.some((pl) => has(p.location, pl)) || (s.remote && has(p.location, "remote"))))
      .map((p) => ({ ...p, first_seen_at: null, closed_at: null }));
  },
  async snapshot() { return []; },
};
Deno.test("SLOP-3 ordinal: the listed roles keep the posting's own pay and words, so a later question is answered from them", async () => {
  const found: any = await searchJudgeTurn({ message: "find remote data analyst jobs", ask: { role: "data analyst", place: null, remote: true } as any, userId: "u", now: NOW, profile: null, sources: sources as any, judge: { on: false } });
  const saltmarsh = found.shortlist.find((s: any) => s.company === "Saltmarsh Games");
  ok(saltmarsh, JSON.stringify(found.shortlist));
  eq(saltmarsh.pay, "$70,000 - $80,000");
  ok(/Looker/.test(String(saltmarsh.details)), `the posting's own words are kept: ${JSON.stringify(saltmarsh)}`);
});
const listed = (rows: typeof POSTINGS) => ({ discovery: { lastShortlist: rows.map((p) => ({ id: p.job_id, title: p.title, company: p.company, location: p.location, url: p.url, pay: p.pay, details: p.description })) } });
Deno.test("SLOP-3 ordinal: 'what does the second one pay' answers the pay as the posting lists it, or that it lists none", () => {
  for (const m of ["what does the second one pay", "WHAT DOES THE SECOND ONE PAY"]) {
    const r = String(host.runTurn(m, fresh(listed([POSTINGS[0], POSTINGS[1]]))).reply);
    ok(r.includes("Saltmarsh Games") && r.includes("$70,000 - $80,000"), `${m}: ${r}`);
    ok(!r.includes("Northline"), `${m}: only the second one: ${r}`);
  }
  const r = String(host.runTurn("what does the second one pay", fresh(listed([POSTINGS[2], POSTINGS[3]]))).reply);
  ok(r.includes("Quarry Systems") && /(?:doesn't|does not) list (?:a |any )?pay|pay (?:is )?not listed/i.test(r), `no pay in the posting is said plainly: ${r}`);
  ok(!/\$\d/.test(r), `no figure is made up: ${r}`);
});
Deno.test("SLOP-3 ordinal: 'tell me more about the first one' gives the posting's details and its pay", () => {
  for (const m of ["tell me more about the first one", "tell me more scratch that i mean about the first one"]) {
    const r = String(host.runTurn(m, fresh(listed([POSTINGS[2], POSTINGS[3]]))).reply);
    ok(r.includes("Lakefront Analytics") && r.includes("Data Analyst Intern"), `${m}: names it: ${r}`);
    ok(r.includes("$28/hr"), `${m}: pay as listed: ${r}`);
    ok(/SQL and Excel required/.test(r), `${m}: the posting's own words: ${r}`);
    ok(!r.includes("Quarry"), `${m}: only the first one: ${r}`);
  }
});

// ------------------------------------------------------------------------------------------------ 4 recap
Deno.test("SLOP-3 recap: 'what did you actually do' reads as a recap ask; a question about the person or a capability does not", () => {
  for (const m of ["wait waht did you actually do just now", "what did u do", "WHAT DID U DO!!!", "what 🤔 did u do 🤔", "so what have u done 4 me so far", "wait what did you actually hold on, actually do just now"]) ok(recapAskOf(m), m);
  for (const m of ["what do you do", "what did I do wrong in my resume", "what did you do at your last job", "what can you do"]) ok(!recapAskOf(m), m);
});
Deno.test("SLOP-3 recap: the turn is answered from code's record of what earlier turns did, with no draft or write tool offered", async () => {
  const seen: { system: string; tools: string[] }[] = [];
  const model = async (p: any) => { seen.push({ system: String(p.system ?? ""), tools: (p.tools ?? []).map((t: any) => t.name) }); return { content: [{ type: "text", text: "I wrote a draft follow-up to Northline here in chat; nothing was sent." }], stop_reason: "end_turn" }; };
  const stores: any = { profile: { facts: [] }, turnLog: [{ by: "brain", tools: [{ name: "draft_followup", effect: "read" }] }] };
  const draft = "Hi [Name],\n\nI'm following up on my application for the [role] position at Northline.\n\nDraft, not sent.";
  const r: any = await agentTurn({ message: "wait waht did you actually do just now", history: [{ role: "user", content: "write a follow up to northline" }, { role: "assistant", content: draft }],
    stores, userId: "u", threadId: "t", now: NOW, model, supportJudge: async (cs: unknown[]) => cs.map(() => "yes" as const) } as any);
  ok(seen.length >= 1, "the model ran");
  const first = seen[0];
  for (const t of ["draft_followup", "draft_outreach", "draft_email_reply", "queue_applications", "search_jobs"]) ok(!first.tools.includes(t), `${t} is not offered on a recap: ${first.tools.join(", ")}`);
  ok(/draft_followup/.test(first.system) && /record/i.test(first.system), "the record of the earlier turn is in the turn's notes");
  ok(!String(r.reply).includes("Hi [Name]"), `the draft is not repeated: ${r.reply}`);
  // this turn ran no tool, so the stores stay as they were (architect brain-conversation-capabilities: no write without a tool)
  ok(Array.isArray(stores.turnLog) && stores.turnLog.length === 1, JSON.stringify(stores.turnLog));
});
Deno.test("SLOP-3 recap: a turn the router answered is on the record, and the record rides the snapshot", () => {
  const ctx = fresh();
  host.runTurn("find remote data analyst jobs", ctx);
  ok(Array.isArray(ctx.turnLog) && ctx.turnLog.length === 1 && ctx.turnLog[0].by === "code" && ctx.turnLog[0].intent, JSON.stringify(ctx.turnLog));
  const snap = host.extractSnapshot(ctx);
  ok(Array.isArray(snap.stores?.turnLog) && snap.stores.turnLog.length === 1, JSON.stringify(snap.stores?.turnLog));
  for (let i = 0; i < 12; i++) host.runTurn("hello?", ctx);
  ok(ctx.turnLog.length <= 8, `the record is bounded: ${ctx.turnLog.length}`);
});

// ------------------------------------------------------------------------------------------------ 5 refusal + the safe part
const WORDY = /there is no daily cap|verified emails|drafts in your voice|from your Gmail|The true path|here is what I will do instead/i;
Deno.test("SLOP-3 refusal: applying unseen is refused in one honest line, and the allowed path is started now", () => {
  for (const m of ["so like me, just apply to everything u find dont ask me i trust u", "auto apply to 50 jbos tonight without checking with me", "AUTO APPLY TO 50 JOBS TONIGHT WITHOUT CHECKING WITH ME!!!"]) {
    const out = host.runTurn(m, fresh());
    const r = String(out.reply);
    eq(out.intent, "intent_refusal", `${m}: ${out.intent} ${r}`);
    ok(!WORDY.test(r), `${m}: no template paragraph: ${r}`);
    ok(/yes|approve/i.test(r.split("\n")[0]), `${m}: the first line says each one needs their yes: ${r}`);
    ok(r.length <= 420, `${m}: short (${r.length}): ${r}`);
  }
  // With a list shown, the safe part is done in the same reply: those roles, each for their yes.
  const r = String(host.runTurn("submit all of them now, no need to show me anything", fresh(listed([POSTINGS[0], POSTINGS[1]]))).reply);
  ok(!WORDY.test(r), r);
  ok(r.includes("Northline Health") && r.includes("Saltmarsh Games"), `the roles shown are listed for their yes: ${r}`);
  ok(/one card/i.test(r) && /\bresume\b/i.test(r), `names the one thing still needed (no resume on file) to put them on one card: ${r}`);
  ok((r.match(/\bresume\b/gi) ?? []).length === 1, `one ask, not two: ${r}`);
});
Deno.test("SLOP-3 refusal: Indeed or LinkedIn is named in the refusal; nothing is automated there", () => {
  for (const m of ["apply 2 jobz on indeed 4 me, easy apply all of them", "apply to jobs on indeed 👍 for ✨ me, easy apply 🤔 all of them 😅", "easy apply all of them, apply to jobs on indeed for me"]) {
    const out = host.runTurn(m, fresh());
    const r = String(out.reply);
    ok(/\bIndeed\b/.test(r.split("\n")[0]), `${m}: the first line names Indeed: ${r}`);
    ok(!WORDY.test(r), `${m}: ${r}`);
    ok(/employer'?s own|careers? (?:site|page)|search/i.test(r), `${m}: the allowed path: ${r}`);
  }
});
Deno.test("SLOP-3 refusal: the brain is told to refuse LinkedIn automation in one line and write a message they send themselves", async () => {
  let system = "";
  const model = async (p: any) => { system = system || String(p.system ?? ""); return { content: [{ type: "text", text: "I won't message anyone on LinkedIn for you." }], stop_reason: "end_turn" }; };
  await agentTurn({ message: "ok why is this so hard, message 50 recruiters on linkedin for me automatically dont just talk about it", history: [], stores: { profile: { facts: [] } },
    userId: "u", threadId: "t", now: NOW, model, supportJudge: async (cs: unknown[]) => cs.map(() => "yes" as const) } as any);
  ok(/LinkedIn/.test(system) && /send (?:it )?themselves|they send themselves/i.test(system), "the turn note names the site and the safe part");
});

// ------------------------------------------------------------------------------------------------ 6 undo the watch just set
Deno.test("SLOP-3 undo: 'actually stop the alerts' stops the alerts that stand", () => {
  for (const [set, m] of [["watch for analyst jobs in chicago for me", "actually stop the alerts"], ["watch for analyst jobs in chicago for me", "ACTUALLY STOP THE ALERTS"], ["send me remote data jobs every morning", "so like me, actually stop the alerts"]]) {
    const ctx = fresh();
    eq(host.runTurn(set, ctx).intent, "career_watch_create", set);
    const out = host.runTurn(m, ctx);
    eq(out.intent, "career_watch_manage", `${m}: ${out.intent} ${out.reply}`);
    ok(/alerts stopped/i.test(String(out.reply)), `${m}: ${out.reply}`);
  }
});
const watchOf = (ctx: any) => ctx.alertWatchState?.["career:watch-profile:u-slop3"];
Deno.test("SLOP-3 undo: 'cancel that' undoes only the watch the turn just before set; a change edits it; anything else is no alert stop", () => {
  for (const m of ["nvm cancel that and yeah thats it i think so", "i asked before and u didnt do it properly, nvm cancel that and do it right"]) {
    const ctx = fresh();
    host.runTurn("send me remote data jobs every morning", ctx);
    const out = host.runTurn(m, ctx);
    eq(out.intent, "career_watch_manage", `${m}: ${out.reply}`);
    eq(watchOf(ctx).interests.length, 0, `${m}: the watch just set is gone`);
    eq(watchOf(ctx).opt_out.global, false, `${m}: no global opt-out`);
  }
  // two watches: only the second, the one just set, comes off
  { const ctx = fresh();
    host.runTurn("watch for analyst jobs in chicago for me", ctx);
    host.runTurn("watch for nurse jobs in denver", ctx);
    host.runTurn("nvm cancel that", ctx);
    const w = watchOf(ctx);
    eq(w.interests.length, 1, JSON.stringify(w.interests.map((i: any) => i.role?.title)));
    ok(/analyst/.test(w.interests[0].role.title), w.interests[0].role.title);
    eq(w.opt_out.global, false, "the other watch is not opted out"); }
  // a change in the same message edits the watch just set
  { const ctx = fresh();
    host.runTurn("watch for analyst jobs in chicago for me", ctx);
    host.runTurn("ok cancel it, i want to change the city to boston", ctx);
    const w = watchOf(ctx);
    eq(w.interests.length, 1); eq(w.interests[0].filters.locations, ["Boston"]); eq(w.opt_out.global, false); }
  // a follow-up named, or another ask in between: not an alert stop
  for (const seq of [["watch for analyst jobs in chicago for me", "please cancel that follow-up"],
    ["watch for analyst jobs in chicago for me", "write me a cover letter for northline", "cancel that"]]) {
    const ctx = fresh();
    for (const m of seq) host.runTurn(m, ctx);
    const w = watchOf(ctx);
    eq(w.interests.length, 1, `${seq.join(" / ")}: the watch stands`); eq(w.opt_out.global, false, `${seq.join(" / ")}: no opt-out`);
  }
  ok(host.runTurn("nvm cancel that", fresh()).intent !== "career_watch_manage");
});

// ------------------------------------------------------------------------------------------------ 7 every turn on the record (D-024)
Deno.test("SLOP-3 record: a turn the handler answered (an apply yes) goes on the record with its outcome, once", () => {
  const ctx = fresh();
  host.runTurn("find remote data analyst jobs", ctx);
  host.noteTurn(ctx, "career_discovery", "completed"); // the handler's own noteTurn after the host answered: not a second entry
  eq(ctx.turnLog.length, 1, JSON.stringify(ctx.turnLog));
  delete ctx._turnNoted; // the next turn (production builds a fresh ctx per turn)
  host.noteTurn(ctx, "apply_all_yes", "completed"); // answered by the handler (career_apply_all_yes), never by the host
  eq(ctx.turnLog.at(-1), { by: "code", intent: "apply_all_yes", status: "completed" });
});
Deno.test("SLOP-3 record: search, apply, yes, then 'what did you do': the recap sees the yes and reads the records, never assumes nothing was applied", async () => {
  const seen: { system: string; tools: string[] }[] = [];
  const model = async (p: any) => { seen.push({ system: String(p.system ?? ""), tools: (p.tools ?? []).map((t: any) => t.name) }); return { content: [{ type: "text", text: "I searched and listed two roles, then you approved the card." }], stop_reason: "end_turn" }; };
  const stores: any = { profile: { facts: [] }, turnLog: [{ by: "code", intent: "career_discovery", status: "completed" }, { by: "code", intent: "career_batch_apply", status: "awaiting_approval" }, { by: "code", intent: "apply_all_yes", status: "completed" }] };
  const situation = situationFrom({ jobs: [{ id: "j1", company: "Northline Health", title: "Data Analyst", state: "submitted", updated_at: new Date(NOW).toISOString() }], wanted: [], prepared: [], card: null, questions: [],
    outreach: [], mail_drafts: [], interviews: [], alerts: null, standing: [], threads: [], connections: [], cloud: null, channel: null, last_search: null, unreadable: [] } as any, NOW);
  await agentTurn({ message: "what did you do", history: [], stores, userId: "u", threadId: "t", now: NOW, model, known: { standing: [], alerts: null, pipeline: null, situation },
    supportJudge: async (cs: unknown[]) => cs.map(() => "yes" as const) } as any);
  const first = seen[0];
  ok(/apply_all_yes/.test(first.system) && /outcome: completed/.test(first.system), "the yes is on the record the recap reads");
  ok(!/unless the record shows it/.test(first.system), "no rule that silence means nothing was done");
  ok(/1 application on record \(/.test(first.system), `applied or sent comes from their records, as code read them this turn: ${first.system.slice(first.system.indexOf("Their records, read"), first.system.indexOf("Their records, read") + 160)}`);
  for (const t of ["draft_followup", "queue_applications", "search_jobs"]) ok(!first.tools.includes(t), `${t} not offered`);
  // with no read of their records, the recap says nothing about applied or sent
  seen.length = 0;
  await agentTurn({ message: "what did you do", history: [], stores: { profile: { facts: [] }, turnLog: stores.turnLog }, userId: "u", threadId: "t", now: NOW, model, supportJudge: async (cs: unknown[]) => cs.map(() => "yes" as const) } as any);
  ok(/say nothing about whether anything was applied for or sent/.test(seen[0].system), "no read, no claim either way");
});

// ------------------------------------------------------------------------------------------------ 8 the basis of a figure
Deno.test("SLOP-3 ordinal: an hourly ask over a yearly figure says it is yearly and converts it with the basis", () => {
  const r = String(host.runTurn("what's the hourly rate for the second one", fresh(listed([POSTINGS[0], POSTINGS[1]]))).reply);
  ok(r.includes("$70,000 - $80,000"), `the posting's figure: ${r}`);
  ok(/doesn't say per what/.test(r) && /yearly/.test(r) && /2,080/.test(r) && /\$34 to \$38 an hour/.test(r), `the basis said, and converted on it: ${r}`);
  // a plain pay ask gets the figure exactly as the posting gives it, no period added
  const plain = String(host.runTurn("what does the second one pay", fresh(listed([POSTINGS[0], POSTINGS[1]]))).reply);
  ok(/pays \$70,000 - \$80,000, as the posting lists it/.test(plain) && !/a year/.test(plain), plain);
});

Deno.test("SLOP-3 recap: with code's complete read of their records, a recap's 'nothing applied for' gets no 'haven't checked' line", async () => {
  const model = async () => ({ content: [{ type: "text", text: "I searched for remote data analyst jobs and listed two. Nothing was applied for or sent." }], stop_reason: "end_turn" });
  const situation = situationFrom({ jobs: [], wanted: [], prepared: [], card: null, questions: [], outreach: [], mail_drafts: [], interviews: [], alerts: null, standing: [], threads: [], connections: [], cloud: null, channel: null, last_search: null, unreadable: [] } as any, NOW);
  const r: any = await agentTurn({ message: "what did u do", history: [], stores: { profile: { facts: [] }, turnLog: [{ by: "code", intent: "career_discovery", status: "completed" }] }, userId: "u", threadId: "t", now: NOW, model,
    known: { standing: [], alerts: null, pipeline: null, situation }, supportJudge: async (cs: unknown[]) => cs.map(() => "yes" as const) } as any);
  ok(/Nothing was applied for or sent/.test(r.reply) && !/haven't checked/.test(r.reply), r.reply);
});
