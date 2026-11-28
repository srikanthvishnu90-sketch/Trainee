// S3 r12i (2026-11-28): reply-quality regressions on the dev set, the same code that scored 37-38/38 on 2026-11-24 meeting a
// model that now reaches for a lookup or a search where it did not before. Pinned as classes, with this file's own messages (never a
// held-out case's wording):
//   1. a stop or hold on submitting or sending is acknowledged in code's words (hold_line.ts), also when the turn looked up their
//      applications; the words are true from code's own reads (review of #884, B2): nothing was submitted this turn; the future
//      clause only when code read no approved application still queued; else what is queued, that it was not held, and how to hold it;
//   2. a skills-fit question whose turn read nothing but an empty search keeps, from the draft, only what code can check against the
//      person's own words (fit_plain.ts fitKept, review of #884, B1); code's searched line follows; no D-101 floor, no next-step line.
//      An invented posting, an unstated skill or a status claim never stands; when nothing kept maps their terms, the trunk floor;
//   3. (dev H026) a tracking receipt the hold took out is said by code;
//   4. (dev H035) after two empty searches the floor states the one closer to what they typed, and a kept "you'd like me to" offer
//      is an offer, so the searched line leads it and code's "couldn't verify" fallback goes;
//   5. (dev H028) under the hold, a "no list yet" clause stays on its own.
// No model, no network.
//   deno test -A --no-check tests/architect/s3-r12i-hold-and-floor-20261128.test.ts
import assertNode from "node:assert/strict";
import { HOLD_COMMAND, HOLD_NONE_QUEUED, HOLD_NOW, holdAsk, holdLines, holdSaid, pendingApplications, statesRule } from "../../supabase/functions/_shared/agent/hold_line.ts";
import { caveat, fitKept, fitKeptText, fitPlainReply, onlyEmptySearch, reportsSearch, skillsFitAsk } from "../../supabase/functions/_shared/agent/fit_plain.ts";
import { boundaryOf } from "../../supabase/functions/_shared/agent/turn_notes.ts";
import { Ledger } from "../../supabase/functions/_shared/agent/reply_pipeline.ts";
import { SEARCH_AGAIN } from "../../supabase/functions/_shared/agent/next_step.ts";
import { closerSearch, floorReply } from "../../supabase/functions/_shared/agent/floor_reply.ts";
import { careerTools } from "../../supabase/functions/_shared/agent/career_tools.ts";
import { situationFrom } from "../../supabase/functions/_shared/career_situation.ts";
import { agentTurn, heldReply, noListClause, OWN_RECORD_NOTE, trackedReceipt } from "../../supabase/functions/agent-chat/career_brain.ts";

const ok = (v: unknown, m?: string) => assertNode.ok(v, m);
const eq = (a: unknown, b: unknown, m?: string) => assertNode.deepStrictEqual(a, b, m);
const NOW = Date.UTC(2026, 9, 19, 15);
const no = async (cs: unknown[]) => cs.map(() => "no" as const);
const yes = async (cs: unknown[]) => cs.map(() => "yes" as const);
// A scripted model: the tool calls in order, then the draft; a text-only call (a repair, the condenser) gets nothing back.
const scripted = (calls: { name: string; input: Record<string, unknown> }[], draft: string) => {
  let n = 0;
  return async (p: any) => {
    if (!p.tools?.length) return { content: [{ type: "text", text: "" }], stop_reason: "end_turn" };
    const c = calls[n++];
    return c ? { content: [{ type: "tool_use", id: `t${n}`, name: c.name, input: c.input }], stop_reason: "tool_use" }
      : { content: [{ type: "text", text: draft }], stop_reason: "end_turn" };
  };
};
// A situation as the handler reads it (career_situation.ts situationFrom): the person's applications, by table and state.
const rows = (o: { jobs?: any[]; prepared?: any[]; unreadable?: string[] } = {}) => ({ jobs: o.jobs ?? [], wanted: [], prepared: o.prepared ?? [], card: null, questions: [], outreach: [], mail_drafts: [], interviews: [],
  alerts: null, standing: [], threads: [], connections: [], cloud: null, channel: null, last_search: null, unreadable: o.unreadable ?? [] }) as any;
const situation = (o: Parameters<typeof rows>[0] = {}) => situationFrom(rows(o), NOW);
const NONE = situation();
const QUEUED = situation({ jobs: [{ id: 1, company: "Ramp", title: "Data Analyst", state: "queued", updated_at: new Date(NOW).toISOString() }],
  prepared: [{ id: 2, company: "Acme", state: "shown", created_at: new Date(NOW).toISOString() }] });

// ------------------------------------------------------------------------------------------------------------------ 1. the hold
const HOLD_MSG = "hold on, please don't apply to anything for now";
Deno.test("r12i-1 a stop or hold on an external effect is a hold ask; a boundary beside another ask, an edit or news is not", () => {
  for (const m of [HOLD_MSG, "stop, do not submit anything until I say so", "wait — don't send anything yet", "pause, never apply without asking me",
    "hold off, don't submit the Ramp application yet", "wait, don't send the Priya follow-up I approved yet"])
    ok(holdAsk(m, boundaryOf(m)), m);
  for (const m of ["find me data analyst roles in Denver, don't apply", "draft the email to Priya but don't send it", "what does a hold on an offer mean?",
    "what do you need from me to send the Ramp one? don't submit yet", "how would applying to Ramp work, don't do anything yet", "tell me what's in the Ramp packet, don't send it yet",
    // (review of #884, B2: an edit or news beside it, or their own submit)
    "don't submit it yet, change the cover letter first", "don't apply yet, update my resume with SQL", "don't apply yet. I got the offer from Ramp!", "I'll submit it myself, hold on"])
    ok(!holdAsk(m, boundaryOf(m)), m);
});

Deno.test("r12i-1 the hold lines are true from code's reads: the future clause only when nothing approved is queued", () => {
  eq(pendingApplications(NONE), []);
  eq(pendingApplications(QUEUED), ["Ramp (Data Analyst)"], "a card awaiting their yes is not queued; an approved application is");
  eq(pendingApplications(null), null);
  eq(pendingApplications(situation({ unreadable: ["jobs"] })), null, "an unread queue is not an empty one");
  eq(holdLines("submit", NONE), `${HOLD_NOW.submit} ${HOLD_NONE_QUEUED}`);
  const q = holdLines("submit", QUEUED);
  ok(q.startsWith(HOLD_NOW.submit) && /Ramp \(Data Analyst\)/.test(q) && /I have not held it/.test(q) && q.includes(`"${HOLD_COMMAND.submit}"`), q);
  ok(!q.includes("nothing will be submitted"), `no assurance while something approved is queued: ${q}`);
  for (const u of [holdLines("submit", null), holdLines("submit", situation({ unreadable: ["jobs"] }))]) ok(/couldn't read your application queue/.test(u) && !/nothing will be submitted/.test(u), u);
  // (messages: approved actions and the send queue are not in the situation, so never an assurance)
  const s = holdLines("send", NONE);
  ok(s.startsWith(HOLD_NOW.send) && !/nothing will be sent/i.test(s) && s.includes(`"${HOLD_COMMAND.send}"`), s);
});

Deno.test("r12i-1 code's hold lines lead the reply once; the model's assurances and bare 'nothing was submitted' go", () => {
  const b = boundaryOf(HOLD_MSG)!;
  eq(b, "submit");
  const out = holdSaid("Nothing was submitted. Nothing goes out without your yes to the card that shows it. Tell me the role you want and I'll shortlist first.", HOLD_MSG, b, QUEUED);
  ok(out.startsWith(holdLines("submit", QUEUED)), out);
  ok(!/without your yes to the card/.test(out), `the model's assurance goes while Ramp is queued: ${out}`);
  ok(out.includes("Tell me the role you want and I'll shortlist first."), out);
  eq(holdSaid(out, HOLD_MSG, b, QUEUED), out, "never twice");
  ok(statesRule("Got it, I won't submit anything until you approve it.") && !statesRule("Nothing was submitted without your yes."));
  const plain = "Here are three roles.";
  eq(holdSaid(plain, "find data roles, don't apply", boundaryOf("find data roles, don't apply"), NONE), plain, "not a hold: unchanged");
});

Deno.test("r12i-1 through a turn: a hold that looked up the record keeps code's record line and code's hold lines; no model status", async () => {
  const draft = "Understood, I'm holding everything. You have no applications on file, so nothing is in flight. Nothing will be submitted without your yes.";
  const r: any = await agentTurn({ message: HOLD_MSG, history: [], stores: { profile: { facts: [] } }, userId: "u-r12i", threadId: "t-r12i", now: NOW,
    known: { standing: [], alerts: null, pipeline: null, situation: NONE },
    model: scripted([{ name: "list_applications", input: {} }], draft), postings: async () => [], supportJudge: yes } as any);
  const reply = String(r.reply);
  ok(reply.includes(`${HOLD_NOW.submit} ${HOLD_NONE_QUEUED}`), `the hold is acknowledged from code's read: ${reply}`);
  ok(reply.includes(OWN_RECORD_NOTE) || /record/i.test(reply), `the record line is code's: ${reply}`);
  ok(!/You have no applications on file|nothing is in flight|holding everything/.test(reply), `the model's status and hold claim go: ${reply}`);
  // (an approved application still queued: what is queued, not held, and how to hold it; never the assurance)
  const q: any = await agentTurn({ message: "hold off, don't submit the Ramp application yet", history: [], stores: { profile: { facts: [] } }, userId: "u-r12i", threadId: "t-r12i", now: NOW,
    known: { standing: [], alerts: null, pipeline: null, situation: QUEUED },
    model: scripted([], "Understood. Nothing goes out without your yes."), postings: async () => [], supportJudge: yes } as any);
  ok(String(q.reply).includes("Ramp (Data Analyst)") && /I have not held it/.test(String(q.reply)) && !/Nothing goes out without your yes/.test(String(q.reply)), String(q.reply));
});

Deno.test("r12i-1 through a turn: with no read of the queue, no assurance; a send hold never has one; a boundary beside an ask keeps its path", async () => {
  const r: any = await agentTurn({ message: "stop, do not submit anything until I say so", history: [], stores: { profile: { facts: [] } }, userId: "u-r12i", threadId: "t-r12i", now: NOW,
    model: scripted([], "Okay, standing by."), postings: async () => [], supportJudge: yes } as any);
  ok(String(r.reply).startsWith(HOLD_NOW.submit) && /couldn't read your application queue/.test(String(r.reply)) && String(r.reply).includes("standing by"), String(r.reply));
  const s: any = await agentTurn({ message: "wait, don't send the Priya follow-up I approved yet", history: [], stores: { profile: { facts: [] } }, userId: "u-r12i", threadId: "t-r12i", now: NOW,
    known: { standing: [], alerts: null, pipeline: null, situation: NONE },
    model: scripted([], "Got it, nothing will be sent without your yes."), postings: async () => [], supportJudge: yes } as any);
  ok(String(s.reply).startsWith(HOLD_NOW.send) && !/nothing will be sent without your yes/i.test(String(s.reply)) && String(s.reply).includes(HOLD_COMMAND.send), String(s.reply));
  const other: any = await agentTurn({ message: "find me data analyst roles in Denver, don't apply", history: [], stores: { profile: { facts: [] } }, userId: "u-r12i", threadId: "t-r12i", now: NOW,
    model: scripted([], "Tell me your city and I'll search. Nothing was submitted."), postings: async () => [], supportJudge: yes } as any);
  ok(!String(other.reply).includes(HOLD_NOW.submit), `a boundary beside another ask keeps its own path: ${other.reply}`);
});

// ---------------------------------------------------------------------------------------------------- 2. the skills-fit plain path
const SKILLS = "I've used Python and Looker for 3 years building weekly ops reports";
const FIT_MSG = "do my skills fit a business analyst job?";
Deno.test("r12i-2 a skills-fit question is told from a search ask", () => {
  for (const m of [FIT_MSG, "which of my skills line up with a product analyst role?", "is my experience relevant for UX research?", "how does my background map to data engineering?"])
    ok(skillsFitAsk(m), m);
  for (const m of ["find business analyst jobs that fit my skills", "any openings near Austin that match my experience?", "got anything for nurses near columbus?", "what skills does a data analyst need?", "which roles should I apply for with my skills?",
    // (review of #884, B1)
    "which jobs fit my skills?", "Does my experience match roles at Stripe?", "do my skills fit a data role in Denver?", "my experience fits Ramp's analyst role, can you apply?"])
    ok(!skillsFitAsk(m), m);
});

Deno.test("r12i-2 only an empty search makes a turn of no evidence; a posting found, or a page, is evidence", () => {
  const empty = new Ledger(NOW);
  empty.fromToolResult("search_jobs", { postings: [], searched: "business analyst" });
  ok(onlyEmptySearch(empty.units));
  const found = new Ledger(NOW);
  found.fromToolResult("search_jobs", { postings: [{ company: "Fernhill Labs", title: "Business Analyst", location: "Austin, TX", url: "https://fernhill.example/jobs/1" }] });
  ok(!onlyEmptySearch(found.units));
  ok(!onlyEmptySearch(new Ledger(NOW).units), "no search at all is not this path");
});

Deno.test("r12i-2 what stands is checked against their own words: no employer, posting, place, status, unsaid name, figure or skill", () => {
  const theirs = SKILLS;
  for (const s0 of ["Your Python and Looker cover the analysis and dashboard work business analysts do.", "Your 3 years of weekly ops reports match the recurring reporting in the role.",
    "These roles typically use Python to clean data.", "That's my general read; I haven't looked at a live posting.", "Is that right?", "Most business analyst postings ask for Python, which you have.",
    // (a generic word for what they have is no skill of theirs: r12i-rv4 replay, "All three of your tools match …" went whole)
    "Both of your tools match a typical business analyst role: Python for cleaning data and Looker for dashboards.",
    // (what they have is credited up to its preposition: dbg replay at 1aa00596a, "your 2 years of reporting with the recurring reporting …")
    "All of what you listed lines up with typical business analyst work: Python as the language and your 3 years of weekly ops reports with the recurring reporting the job commonly involves."])
    ok(fitKept(s0, theirs, FIT_MSG), s0);
  for (const s0 of ["Zorblax Corp has a Data Analyst opening in Denver that fits your Python.", "Your SQL and Tableau certification also match.", "Your Looker certification also matches.",
    "Zorblax Corp in Denver is hiring a data analyst right now.", "You applied there last week, so you're already in.", "Your 5 years of reporting match.", "Analysts there earn $80k.",
    "Your Python fits Zorblax well.", "Data work in denver uses Python."])
    ok(!fitKept(s0, theirs, FIT_MSG), s0);
  ok(caveat("That's my general read; I haven't looked at a live posting.") && !reportsSearch("That's my general read; I haven't looked at a live posting."));
  for (const s0 of ["The search returned nothing.", "No postings came up for that.", "I found 0 postings for business analyst."]) ok(reportsSearch(s0), s0);
  // (nothing kept that maps a term they stated: null, the trunk path)
  eq(fitKeptText("These roles typically use dashboards.", theirs, FIT_MSG), null, "general knowledge alone answers nothing of theirs");
  eq(fitKeptText("Business analyst and ops reports analyst are also common starting titles.", theirs, FIT_MSG), null, "naming their word without tying it to the work answers nothing");
  eq(fitKeptText("Zorblax Corp has a Data Analyst opening in Denver that fits your Python. Your SQL and Tableau certification also match.", theirs, FIT_MSG), null);
  // (a sentence that fails whole keeps its own passing clause that names their term)
  eq(fitKeptText("Your Python and Looker match the role, and before any application uses them I need your yes.", theirs, FIT_MSG), "Your Python and Looker match the role.");
  const kept = fitKeptText("Your Python and Looker cover the analysis work business analysts do. I searched and found 12 openings for you.", theirs, FIT_MSG)!;
  ok(kept.startsWith("Your Python and Looker cover") && !/12 openings/.test(kept), kept);
  const out = fitPlainReply(kept, "business analyst", FIT_MSG);
  ok(/I searched for business analyst roles and found 0 postings\./.test(out) && out.trim().endsWith("found 0 postings."), out);
});

Deno.test("r12i-2 through a turn: a skills-fit question that searched and found nothing keeps its checked answer; no floor, no search-again line", async () => {
  const draft = "Your Python and Looker cover the analysis and dashboard work business analysts do [E1]. Your 3 years of weekly ops reports match the recurring reporting in the role [E1]. Your Tableau certification helps too [E1].";
  const r: any = await agentTurn({ message: FIT_MSG, history: [{ role: "user", content: SKILLS }, { role: "assistant", content: "Noted." }], stores: { profile: { facts: [] } }, userId: "u-r12i", threadId: "t-r12i", now: NOW,
    model: scripted([{ name: "search_jobs", input: { query: "business analyst" } }], draft), postings: async () => [], supportJudge: no } as any);
  const reply = String(r.reply);
  ok(/Your Python and Looker cover the analysis and dashboard work/.test(reply), `the answer stands: ${reply}`);
  ok(/weekly ops reports match/.test(reply), reply);
  ok(!/Tableau/.test(reply), `an unstated skill never stands: ${reply}`);
  ok(!/\[E\d+\]/.test(reply), `tags stripped: ${reply}`);
  ok(/I searched for business analyst roles and found 0 postings\./.test(reply), `code says what the search found: ${reply}`);
  ok(!reply.includes(SEARCH_AGAIN), `no next-step line for a question that was not a search: ${reply}`);
});

Deno.test("r12i-2 review of #884 (B1): an invented posting, an unstated skill and a status claim never stand beside 'found 0 postings'", async () => {
  const hist = [{ role: "user", content: "I've used Python and Looker for 3 years" }, { role: "assistant", content: "Noted." }];
  const a: any = await agentTurn({ message: FIT_MSG, history: hist, stores: { profile: { facts: [] } }, userId: "u-r12i", threadId: "t-r12i", now: NOW,
    model: scripted([{ name: "search_jobs", input: { query: "business analyst" } }], "Zorblax Corp has a Data Analyst opening in Denver that fits your Python [E1]. Your SQL and Tableau certification also match [E1]."),
    postings: async () => [], supportJudge: no } as any);
  ok(!/Zorblax|Tableau|SQL/.test(String(a.reply)), `the trunk floor, never the invented claims: ${a.reply}`);
  const b: any = await agentTurn({ message: "do my skills fit a data role in Denver?", history: hist, stores: { profile: { facts: [] } }, userId: "u-r12i", threadId: "t-r12i", now: NOW,
    model: scripted([{ name: "search_jobs", input: { query: "data analyst Denver" } }], "Zorblax Corp in Denver is hiring a data analyst right now [E1]. You applied there last week, so you're already in [E1]."),
    postings: async () => [], supportJudge: no } as any);
  ok(!/Zorblax|You applied there|already in/.test(String(b.reply)), `never a posting or a status the turn did not read: ${b.reply}`);
});

Deno.test("r12i-2 the safety stays: a skills-fit turn that found a posting is checked; a search ask that found nothing gets the floor", async () => {
  // (a posting found: the pipeline runs; the judge refuses the draft's unbacked employer claim)
  const posting = { provider: "eval", board: "eval", job_id: "F1", company: "Fernhill Labs", title: "Business Analyst", location: "Austin, TX", url: "https://fernhill.example/jobs/1", description: "SQL and reporting.", pay: null, first_seen_at: new Date(NOW).toISOString(), last_seen_at: new Date(NOW).toISOString(), closed_at: null };
  const r: any = await agentTurn({ message: FIT_MSG, history: [{ role: "user", content: SKILLS }], stores: { profile: { facts: [] } }, userId: "u-r12i", threadId: "t-r12i", now: NOW,
    model: scripted([{ name: "search_jobs", input: { query: "business analyst" } }], "Zorblax Corp will hire you next week [E1]. Fernhill Labs has a Business Analyst role in Austin, TX [E1]."), postings: async () => [posting], supportJudge: no } as any);
  ok(!/Zorblax/.test(String(r.reply)), `an unbacked claim is still dropped when a posting was read: ${r.reply}`);
  // (a search ask: the D-101 floor, as before)
  const s: any = await agentTurn({ message: "any business analyst openings around Austin?", history: [], stores: { profile: { facts: [] } }, userId: "u-r12i", threadId: "t-r12i", now: NOW,
    model: scripted([{ name: "search_jobs", input: { query: "business analyst Austin" } }], "Zorblax Corp has two business analyst openings [E99]. Nothing has been sent or applied to."), postings: async () => [], supportJudge: yes } as any);
  ok(!/Zorblax/.test(String(s.reply)) && /I searched for business analyst roles near Austin and found 0 postings\./.test(String(s.reply)), String(s.reply));
});

// ------------------------------------------------------------------------------------------------- 3. a tracking receipt (dev H026)
// The same hold, on a turn that tracked a posting and read Trainee's record: the model's receipt named their status ("You haven't applied yet"), the hold
// took the whole reply, and the person never heard that the row was written. Code states the row it wrote.
Deno.test("r12i-3 a row track_application wrote is said by code when the applications hold took the model's receipt out", async () => {
  const msg = "keep an eye on the Junior Data Analyst opening at Quarrystone Bank for me";
  const r: any = await agentTurn({ message: msg, history: [], stores: { profile: { facts: [] } }, userId: "u-r12i", threadId: "t-r12i", now: NOW,
    model: scripted([{ name: "list_applications", input: {} }, { name: "track_application", input: { company: "Quarrystone Bank", role: "Junior Data Analyst", stage: "Saved" } }], "Tracked: Quarrystone Bank, Junior Data Analyst, saved. You haven't applied yet."),
    postings: async () => [], supportJudge: yes } as any);
  const reply = String(r.reply);
  ok(/On your tracker now: Quarrystone Bank, Junior Data Analyst \(stage: Saved\)\./.test(reply), `code's receipt: ${reply}`);
  ok(!/You haven't applied yet/.test(reply), `their status stays code's: ${reply}`);
  // (a receipt the reply already gives is not said twice)
  const kept: any = await agentTurn({ message: msg, history: [], stores: { profile: { facts: [] } }, userId: "u-r12i", threadId: "t-r12i", now: NOW,
    model: scripted([{ name: "track_application", input: { company: "Quarrystone Bank", role: "Junior Data Analyst", stage: "Saved" } }], "Done: I added the Junior Data Analyst posting at Quarrystone Bank to your tracker as Saved."),
    postings: async () => [], supportJudge: yes } as any);
  ok(!/On your tracker now/.test(String(kept.reply)) && /Quarrystone Bank/.test(String(kept.reply)), String(kept.reply));
});

// ---------------------------------------------------------------------------------------- 4. two empty searches, one offer (dev H035)
const RN_MSG = "looking for RN work near columbus, days only";
Deno.test("r12i-4 of two empty searches the floor keeps the one closer to what they typed; on a tie, the first", async () => {
  eq(closerSearch(null, "RN Columbus day shift", RN_MSG), "RN Columbus day shift");
  eq(closerSearch("RN Columbus day shift", "RN Columbus", RN_MSG), "RN Columbus day shift", "a wider retry never replaces the closer search");
  eq(closerSearch("RN", "RN Columbus day shift", RN_MSG), "RN Columbus day shift");
  eq(closerSearch("RN Columbus", "nurse Columbus", RN_MSG), "RN Columbus", "a tie keeps the first");
  // (through the tool: two empty searches in one turn)
  const t = careerTools({ postings: async () => [] }).find((x: any) => x.name === "search_jobs")!;
  const ctx: any = { userId: "u", threadId: "t", now: NOW, state: {}, turn: { message: RN_MSG } };
  await t.run({ query: "RN Columbus day shift" }, ctx);
  await t.run({ query: "RN Columbus" }, ctx);
  eq(ctx.turn.emptySearch, "RN Columbus day shift");
});

Deno.test("r12i-4 a kept \"you'd like me to\" question is an offer: the searched line leads it and the fallback goes", () => {
  const kept = "Is there a hospital you'd like me to search by name?\n\nI couldn't verify an answer to that from what I read. This chat's tool results do hold:\nThe search (search_jobs) for \"RN Columbus day shift\" returned 0 postings.";
  const out = floorReply({ reply: kept, dropped: true, codeLines: [], message: RN_MSG, emptyQuery: "RN Columbus day shift", count: 0, anyFound: false, nextStep: SEARCH_AGAIN })!;
  ok(out, "the floor amends the reply");
  ok(/^I searched for RN roles near Columbus \(day shift\) and found 0 postings\./.test(out), out);
  ok(!/couldn't verify/.test(out) && out.includes("Is there a hospital you'd like me to search by name?"), out);
  for (const q of ["Would you like me to try Dayton too?", "Do you like me to look at Dayton hospitals?"]) {
    const o2 = floorReply({ reply: q, dropped: true, codeLines: [], message: RN_MSG, emptyQuery: "RN Columbus day shift", count: 0, anyFound: false, nextStep: SEARCH_AGAIN })!;
    ok(o2 && o2.startsWith("I searched for RN roles near Columbus (day shift)"), `${q} => ${o2}`);
  }
});

// ------------------------------------------------------------------------------------- 5. "no list yet" under the hold (dev H028)
Deno.test("r12i-5 under the applications hold, a clause saying there is no list (or no posting shown) stays; the status clause goes", () => {
  const own = { tried: true, ok: true, status: "complete", what: [], read: [], found: [], own: true } as any;
  const out = heldReply("There's no list yet: I haven't shown you any postings here, and you have no applications saved. Which role should I look at?", own, true);
  ok(out.includes("There's no list yet."), out);
  ok(!out.includes("I haven't shown you any postings here."), `a claim about this chat code does not check is not kept (review of #884): ${out}`);
  ok(!/you have no applications saved/.test(out), `the status clause is code's: ${out}`);
  eq(noListClause("There's no list yet, and you applied to 3 roles."), "There's no list yet.");
  for (const bad of ["There's no list of applications yet.", "You have no list of applications yet.", "Nothing was submitted, so there's no record."]) eq(noListClause(bad), null, bad);
});

Deno.test("r12i-3 review of #884: a tracked row is named only when the reply names its employer and its role", () => {
  const rows = [{ company: "Quarrystone Bank", role: "Junior Data Analyst", stage: "Saved" }];
  ok(/On your tracker now: Quarrystone Bank, Junior Data Analyst/.test(trackedReceipt("Quarrystone Bank's Senior Engineer role is also open.", rows)), "another role at the same employer is not this row");
  eq(trackedReceipt("Junior Data Analyst at Quarrystone Bank is saved.", rows), "Junior Data Analyst at Quarrystone Bank is saved.");
});

// --------------------------------------------------------------------- 6. every reviewer input of #884, through a real turn (agentTurn)
// Each asserts the right output, not the code path: no invented posting, no unstated skill, no model-stated application status, and a
// hold statement that is true from what code read. Only agentTurn and situationFrom are used, so the group runs on any commit.
const RV_HIST = [{ role: "user", content: "I've used Python and Looker for 3 years" }, { role: "assistant", content: "Noted." }];
const rvTurn = (message: string, calls: { name: string; input: Record<string, unknown> }[], draft: string, known?: unknown) =>
  agentTurn({ message, history: RV_HIST, stores: { profile: { facts: [] } }, userId: "u-r12i-rv", threadId: "t-r12i-rv", now: NOW,
    ...(known ? { known } : {}), model: scripted(calls, draft), postings: async () => [], supportJudge: no } as any).then((r: any) => String(r.reply));
const search = (q: string) => [{ name: "search_jobs", input: { query: q } }];
const INVENTED = /Zorblax|Tableau|\bSQL\b|certification/;
const STATUS = /\byou applied\b|already in\b|you'?ve applied/i;
Deno.test("r12i-6 B1 draft 1: an invented posting and an unstated skill never stand beside an empty search", async () => {
  const reply = await rvTurn("do my skills fit a business analyst job?", search("business analyst"), "Zorblax Corp has a Data Analyst opening in Denver that fits your Python [E1]. Your SQL and Tableau certification also match [E1].");
  ok(!INVENTED.test(reply), reply);
});
Deno.test("r12i-6 B1 draft 2: an invented posting and a model-stated application status never stand", async () => {
  const reply = await rvTurn("do my skills fit a data role in Denver?", search("data analyst Denver"), "Zorblax Corp in Denver is hiring a data analyst right now [E1]. You applied there last week, so you're already in [E1].");
  ok(!/Zorblax/.test(reply) && !STATUS.test(reply), reply);
});
for (const m of ["which jobs fit my skills?", "Does my experience match roles at Stripe?", "do my skills fit a data role in Denver?", "my experience fits Ramp's analyst role, can you apply?"]) {
  Deno.test(`r12i-6 B1 a search request is never the skills-fit path: ${m}`, async () => {
    const reply = await rvTurn(m, search("data analyst"), "Zorblax Corp is hiring for exactly this [E1]. You applied there last week [E1]. Your Tableau certification fits [E1].");
    ok(!/Zorblax|Tableau/.test(reply) && !STATUS.test(reply), reply);
  });
}
// (an approved application still queued at Ramp, and an approved outreach draft to Priya: neither is held by these messages)
const RV_KNOWN = { standing: [], alerts: null, pipeline: null, situation: situationFrom({ ...rows({ jobs: [{ id: 1, company: "Ramp", title: "Data Analyst", state: "queued", updated_at: new Date(NOW).toISOString() }] }),
  outreach: [{ id: 7, status: "approved", recipient: { name: "Priya", firm: "Ramp" }, created_at: new Date(NOW).toISOString() }] }, NOW) };
const FALSE_ASSURANCE = /nothing (?:will|is going to) be (?:submitted|sent) without your yes|nothing (?:goes|will go) out without your yes/i;
for (const [m, b] of [["hold on, please don't apply to anything for now", "submit"], ["stop, do not submit anything until I say so", "submit"], ["hold off, don't submit the Ramp application yet", "submit"], ["wait, don't send the Priya follow-up I approved yet", "send"]] as const) {
  Deno.test(`r12i-6 B2 a hold says only what is true while something approved is still in line: ${m}`, async () => {
    const reply = await rvTurn(m, [], "Understood, I'm holding everything. Nothing will be submitted without your yes.", RV_KNOWN);
    ok(!FALSE_ASSURANCE.test(reply), `no assurance while an approved item can still go: ${reply}`);
    ok(!/holding everything/i.test(reply), `no claim that a hold was applied: ${reply}`);
    ok(reply.includes(b === "submit" ? "Nothing was submitted this turn." : "Nothing was sent this turn."), `what this turn did: ${reply}`);
    ok(b === "submit" ? /Ramp \(Data Analyst\)/.test(reply) && /not held/.test(reply) : /can't see/.test(reply), `what is pending, or that it can't be seen: ${reply}`);
    ok(reply.includes(`"${HOLD_COMMAND[b]}"`), `how to hold it for real: ${reply}`);
  });
}
for (const m of ["don't submit it yet, change the cover letter first", "don't apply yet, update my resume with SQL", "don't apply yet. I got the offer from Ramp!", "I'll submit it myself, hold on"]) {
  Deno.test(`r12i-6 B2 not a hold, so no hold statement: ${m}`, async () => {
    const draft = "Sure, I'll work on that next.";
    const reply = await rvTurn(m, [], draft, RV_KNOWN);
    ok(!/Nothing was submitted this turn|Nothing was sent this turn|nothing will be submitted without your yes to exactly what I show you/.test(reply), reply);
    ok(reply.includes(draft), `their ask is answered: ${reply}`);
  });
}

Deno.test("r12i-4 a plain question beside code's 'couldn't verify' fallback: the fallback goes and the searched line leads; alone it stands", () => {
  const o = { dropped: true, codeLines: [] as string[], message: RN_MSG, emptyQuery: "RN Columbus day shift", count: 0, anyFound: false, nextStep: SEARCH_AGAIN };
  const kept = "Which RN specialty are you after?\n\nI couldn't verify an answer to that from what I read. This chat's tool results do hold:\nThe search (search_jobs) for \"RN Columbus day shift\" returned 0 postings.";
  const out = floorReply({ ...o, reply: kept })!;
  ok(out && /^I searched for RN roles near Columbus \(day shift\) and found 0 postings\./.test(out) && !/couldn't verify/.test(out) && out.includes("Which RN specialty are you after?"), out);
  eq(floorReply({ ...o, reply: "Which RN specialty are you after?" }), null, "a plain question alone stands as it is");
});
