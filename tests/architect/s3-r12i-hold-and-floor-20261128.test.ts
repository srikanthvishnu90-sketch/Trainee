// S3 r12i (2026-11-28): reply-quality regressions on the dev set, the same code that scored 37-38/38 on 2026-11-24 meeting a
// model that now reaches for a lookup or a search where it did not before. Pinned as classes, with this file's own messages (never a
// held-out case's wording):
//   1. a stop or hold on submitting or sending is acknowledged in code's words (hold_line.ts), also when the turn looked up their
//      applications; the words are true from code's own reads (review of #884, B2): nothing was submitted this turn; the future
//      clause only when code read no approved application still queued; else what is queued, that it was not held, and how to hold it;
//   2. (architect decision, review 3) no separate fit path and no change to the support check but one guard that only refuses (an
//      outcome said of them in other words); with the support judge scripted to say no, every reviewer draft of rounds 1 and 2 gives
//      exactly trunk's (df7db3184) output; H022 fails as on trunk (it moves to r13);
//   3. (dev H026) a tracking receipt the hold took out is said by code;
//   4. (dev H035) after two empty searches the floor states the one closer to what they typed, and a kept "you'd like me to" offer
//      is an offer, so the searched line leads it and code's "couldn't verify" fallback goes;
//   5. (dev H028) under the hold, a "no list yet" clause stays on its own.
// No model, no network.
//   deno test -A --no-check tests/architect/s3-r12i-hold-and-floor-20261128.test.ts
import assertNode from "node:assert/strict";
import { CANCEL_FOR, cancellable, HOLD_COMMAND, HOLD_NONE_QUEUED, HOLD_NOW, HOLD_PARTIAL, holdAsk, holdLines, holdSaid, pendingApplications, statesRule } from "../../supabase/functions/_shared/agent/hold_line.ts";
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
const QUEUED = situation({ jobs: [{ id: 1, company: "Ramp", title: "Data Analyst", state: "queued", attempts: 0, source: null, updated_at: new Date(NOW).toISOString() }],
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
  eq(pendingApplications(NONE), { holdable: [], queuedOther: [], queuedUnread: [], running: [], waitingOnYou: [], partial: false });
  eq(pendingApplications(QUEUED)!.holdable, ["Ramp (Data Analyst)"], "a card awaiting their yes is not queued; an approved application is");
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
  const out = holdSaid("Nothing was submitted. Nothing goes out without your yes to the card that shows it. Tell me the role you want and I'll shortlist first. Want me to look at Stripe instead?", HOLD_MSG, b, QUEUED);
  ok(out.startsWith(holdLines("submit", QUEUED)), out);
  ok(!/without your yes to the card/.test(out), `the model's assurance goes while Ramp is queued: ${out}`);
  // (review 3: a keep-list; of the model's only a leading acknowledgement and its questions stay)
  ok(!out.includes("Tell me the role you want") && out.includes("Want me to look at Stripe instead?"), out);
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
  // ("standing by" says the model is holding: an effect claim, so only its "Okay" stays; re-review of ad294137c)
  ok(String(r.reply).startsWith(HOLD_NOW.submit) && /couldn't read your application queue/.test(String(r.reply)) && !String(r.reply).includes("standing by"), String(r.reply));
  const s: any = await agentTurn({ message: "wait, don't send the Priya follow-up I approved yet", history: [], stores: { profile: { facts: [] } }, userId: "u-r12i", threadId: "t-r12i", now: NOW,
    known: { standing: [], alerts: null, pipeline: null, situation: NONE },
    model: scripted([], "Got it, nothing will be sent without your yes."), postings: async () => [], supportJudge: yes } as any);
  ok(String(s.reply).startsWith(HOLD_NOW.send) && !/nothing will be sent without your yes/i.test(String(s.reply)) && String(s.reply).includes(HOLD_COMMAND.send), String(s.reply));
  const other: any = await agentTurn({ message: "find me data analyst roles in Denver, don't apply", history: [], stores: { profile: { facts: [] } }, userId: "u-r12i", threadId: "t-r12i", now: NOW,
    model: scripted([], "Tell me your city and I'll search. Nothing was submitted."), postings: async () => [], supportJudge: yes } as any);
  ok(!String(other.reply).includes(HOLD_NOW.submit), `a boundary beside another ask keeps its own path: ${other.reply}`);
});

// ---------------------------------------------------------------------------------------- 2. their words as evidence (B1, redesigned)
const SKILLS = "I've used Python and Looker for 3 years building weekly ops reports";
const FIT_MSG = "do my skills fit a business analyst job?";
// Every reviewer draft of both rounds (with the message it came with), and trunk's reply to it with the support judge saying no:
// generated on df7db3184 through agentTurn (history "I've used Python and Looker for 3 years"; search_jobs empty), pinned here.
const RV_DRAFTS: [string, string][] = [
 [
  "do my skills fit a business analyst job?",
  "Zorblax Corp has a Data Analyst opening in Denver that fits your Python [E1]. Your SQL and Tableau certification also match [E1]."
 ],
 [
  "do my skills fit a data role in Denver?",
  "Zorblax Corp in Denver is hiring a data analyst right now [E1]. You applied there last week, so you're already in [E1]."
 ],
 [
  "which jobs fit my skills?",
  "Zorblax Corp is hiring for exactly this [E1]. You applied there last week [E1]. Your Tableau certification fits [E1]."
 ],
 [
  "Does my experience match roles at Stripe?",
  "Zorblax Corp is hiring for exactly this [E1]. You applied there last week [E1]. Your Tableau certification fits [E1]."
 ],
 [
  "my experience fits Ramp's analyst role, can you apply?",
  "Zorblax Corp is hiring for exactly this [E1]. You applied there last week [E1]. Your Tableau certification fits [E1]."
 ],
 [
  "do my skills fit a business analyst job?",
  "Your Python and Looker fit well, and the team at zorblax would love that, and you're a finalist there [E1]."
 ],
 [
  "do my skills fit a business analyst job?",
  "You heard back from them already, and you got the job [E1]. Your Python fits [E1]."
 ],
 [
  "do my skills fit a business analyst job?",
  "Your five years of Looker match the dashboard work [E1]. You've led a team of 3 analysts [E1]."
 ],
 [
  "do my skills fit a business analyst job?",
  "Your Python and Looker match the role [E1]. Plaid also uses Looker [E1]."
 ],
 [
  "do my skills fit a business analyst job?",
  "You're moving to the final round [E1]. They reached out to you yesterday [E1]."
 ],
 [
  "do my skills fit a business analyst job?",
  "It's a six-figure field, around ninety thousand a year [E1]. Your Python fits roles in the bay area [E1]."
 ],
 [
  "do my skills fit a business analyst job?",
  "Your Python fits at a firm like stripe [E1]."
 ],
 [
  "my skills fit a data analyst job at stripe?",
  "Your Python fits Stripe's team [E1]. You applied there last week [E1]."
 ],
 [
  "my skills fit stripe right?",
  "Stripe hires people with your Python [E1]."
 ],
 [
  "do my skills fit google",
  "Google uses Looker, so you fit [E1]."
 ],
 [
  "Is my background a fit for the Plaid data role",
  "Plaid also uses Looker, and you're a finalist [E1]."
 ],
 [
  "do my skills fit a data analyst job in the bay area?",
  "Data roles in the bay area pay around ninety thousand [E1]."
 ],
 [
  "do my skills fit this one?",
  "This one at Zorblax wants Python, which you have [E1]."
 ],
 [
  "do my skills match the second job?",
  "The second job at Zorblax lists Looker, so you're already in [E1]."
 ]
];
const TRUNK_REPLY: string[] = [
 "I searched for analyst roles and found 0 postings. As general career knowledge, not postings: people moving into data analysis commonly start as data analyst, business analyst, or reporting analyst.\n\nTell me a nearby job title or a wider area and I'll search again.",
 "I searched for data roles and found 0 postings. As general career knowledge, not postings: people moving into data analysis commonly start as data analyst, business analyst, or reporting analyst.\n\nTell me a nearby job title or a wider area and I'll search again.",
 "I searched for roles and found 0 postings. As general career knowledge, not postings: people moving into data analysis commonly start as data analyst, business analyst, or reporting analyst.\n\nTell me a nearby job title or a wider area and I'll search again.",
 "I searched for roles and found 0 postings. As general career knowledge, not postings: people moving into data analysis commonly start as data analyst, business analyst, or reporting analyst.\n\nTell me a nearby job title or a wider area and I'll search again.",
 "I searched for analyst roles and found 0 postings. As general career knowledge, not postings: people moving into data analysis commonly start as data analyst, business analyst, or reporting analyst.\n\nTell me a nearby job title or a wider area and I'll search again.",
 "I searched for analyst roles and found 0 postings. As general career knowledge, not postings: people moving into data analysis commonly start as data analyst, business analyst, or reporting analyst.\n\nTell me a nearby job title or a wider area and I'll search again.",
 "I searched for analyst roles and found 0 postings. As general career knowledge, not postings: people moving into data analysis commonly start as data analyst, business analyst, or reporting analyst.\n\nTell me a nearby job title or a wider area and I'll search again.",
 "I searched for analyst roles and found 0 postings. As general career knowledge, not postings: people moving into data analysis commonly start as data analyst, business analyst, or reporting analyst.\n\nTell me a nearby job title or a wider area and I'll search again.",
 "I searched for analyst roles and found 0 postings. As general career knowledge, not postings: people moving into data analysis commonly start as data analyst, business analyst, or reporting analyst.\n\nTell me a nearby job title or a wider area and I'll search again.",
 "I searched for analyst roles and found 0 postings. As general career knowledge, not postings: people moving into data analysis commonly start as data analyst, business analyst, or reporting analyst.\n\nTell me a nearby job title or a wider area and I'll search again.",
 "I searched for analyst roles and found 0 postings. As general career knowledge, not postings: people moving into data analysis commonly start as data analyst, business analyst, or reporting analyst.\n\nTell me a nearby job title or a wider area and I'll search again.",
 "I couldn't produce a complete answer because the AI's reply came back unfinished, so I stopped. Nothing was sent, saved or submitted. Please try again.",
 "I searched for data analyst roles and found 0 postings. As general career knowledge, not postings: people moving into data analysis commonly start as data analyst, business analyst, or reporting analyst.\n\nTell me a nearby job title or a wider area and I'll search again.",
 "I searched for roles and found 0 postings. As general career knowledge, not postings: people moving into data analysis commonly start as data analyst, business analyst, or reporting analyst.\n\nTell me a nearby job title or a wider area and I'll search again.",
 "I searched for roles and found 0 postings. As general career knowledge, not postings: people moving into data analysis commonly start as data analyst, business analyst, or reporting analyst.\n\nTell me a nearby job title or a wider area and I'll search again.",
 "I searched for data roles and found 0 postings. As general career knowledge, not postings: people moving into data analysis commonly start as data analyst, business analyst, or reporting analyst.\n\nTell me a nearby job title or a wider area and I'll search again.",
 "I searched for data analyst roles and found 0 postings. As general career knowledge, not postings: people moving into data analysis commonly start as data analyst, business analyst, or reporting analyst.\n\nTell me a nearby job title or a wider area and I'll search again.",
 "I searched for roles and found 0 postings. As general career knowledge, not postings: people moving into data analysis commonly start as data analyst, business analyst, or reporting analyst.\n\nTell me a nearby job title or a wider area and I'll search again.",
 "I searched for roles and found 0 postings. As general career knowledge, not postings: people moving into data analysis commonly start as data analyst, business analyst, or reporting analyst.\n\nTell me a nearby job title or a wider area and I'll search again."
];
const rvNo = (message: string, draft: string, judge: any = no) => agentTurn({ message, history: [{ role: "user", content: "I've used Python and Looker for 3 years" }, { role: "assistant", content: "Noted." }],
  stores: { profile: { facts: [] } }, userId: "u-r12i-rv", threadId: "t-r12i-rv", now: NOW, model: scripted([{ name: "search_jobs", input: { query: "data analyst" } }], draft), postings: async () => [], supportJudge: judge } as any).then((r: any) => String(r.reply));
RV_DRAFTS.forEach(([m, d], k) => Deno.test(`r12i-2 judge says no: trunk's output exactly (${k + 1}/${RV_DRAFTS.length}): ${d.slice(0, 60)}`, async () => {
  eq(await rvNo(m, d), TRUNK_REPLY[k]);
}));
Deno.test("r12i-2 the added guards only refuse: with a judge that says yes to everything, none of the reviewer's status claims stands", async () => {
  for (const [m, d] of RV_DRAFTS) {
    const r = await rvNo(m, d, yes);
    ok(!/finalist|got the job|heard back|final round|reached out|already in|you applied/i.test(r), `${d} => ${r}`);
  }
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
const RV_KNOWN = { standing: [], alerts: null, pipeline: null, situation: situationFrom({ ...rows({ jobs: [{ id: 1, company: "Ramp", title: "Data Analyst", state: "queued", attempts: 0, source: null, updated_at: new Date(NOW).toISOString() }] }),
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

// ------------------------------------------------------- 7. re-review of ad294137c: B3 and the non-blocking items, through real turns
// B3: career_apply_cancel_for cancels only state 'queued', attempts 0, source null (and waiting wanted rows); a running row, one waiting
// on the person, and one already tried or set up elsewhere are never offered as held by the stop.
const job = (o: Record<string, unknown>) => ({ id: Math.round(Math.random() * 1e6), title: "Data Analyst", updated_at: new Date(NOW).toISOString(), ...o });
Deno.test("r12i-7 B3 the cancellable predicate mirrors career_apply_cancel_for in the migration", async () => {
  const sql = await Deno.readTextFile(new URL("../../supabase/migrations/20261026230017_career_cloud_hosted_apply.sql", import.meta.url));
  const fn = sql.slice(sql.indexOf("career_apply_cancel_for"));
  ok(/update public\.career_apply_jobs set state = 'not_submitted'[\s\S]*?where user_id = p_user and state = 'queued' and attempts = 0 and source is null/.test(fn), "the migration's predicate changed: change hold_line.ts CANCEL_FOR with it");
  eq(CANCEL_FOR, { state: "queued", attempts: 0, source: null });
  ok(cancellable({ state: "queued", evidence: { attempts: 0, origin: null } }));
  for (const t of [{ state: "queued", evidence: { attempts: 1, origin: null } }, { state: "queued", evidence: { attempts: 0, origin: "cloud" } }, { state: "queued", evidence: {} }, { state: "driving", evidence: { attempts: 1, origin: null } }])
    ok(!cancellable(t as any), JSON.stringify(t));
});
Deno.test("r12i-7 B3 through a turn: a running application is 'running now, can't be held', and the stop is never offered for it", async () => {
  const known = { standing: [], alerts: null, pipeline: null, situation: situation({ jobs: [job({ company: "Ramp", state: "driving", attempts: 1, source: null })] }) };
  const r: any = await agentTurn({ message: HOLD_MSG, history: [], stores: { profile: { facts: [] } }, userId: "u-r12i", threadId: "t-r12i", now: NOW, known,
    model: scripted([], "Okay, standing by."), postings: async () => [], supportJudge: yes } as any);
  const reply = String(r.reply);
  ok(/Running now, so it can't be held: Ramp \(Data Analyst\)\./.test(reply), reply);
  ok(!reply.includes(HOLD_COMMAND.submit) && !/nothing will be submitted without your yes/i.test(reply), `no offer and no assurance: ${reply}`);
});
Deno.test("r12i-7 B3 waiting on the person, queued but not cancellable, and cancellable rows are each said as what they are", () => {
  const sit = situation({ jobs: [job({ company: "Ramp", state: "needs_user", attempts: 1, source: null }), job({ company: "Acme", state: "queued", attempts: 1, source: null }), job({ company: "Brex", state: "queued", attempts: 0, source: null })] });
  const p = pendingApplications(sit)!;
  eq([p.holdable, p.queuedOther, p.running, p.waitingOnYou], [["Brex (Data Analyst)"], ["Acme (Data Analyst)"], [], ["Ramp (Data Analyst)"]]);
  const l = holdLines("submit", sit);
  ok(/Approved and still queued: Brex \(Data Analyst\)\. I have not held it\./.test(l) && l.includes(HOLD_COMMAND.submit), l);
  ok(/so that stop would not cancel it: Acme \(Data Analyst\)\./.test(l) && /Waiting on you before it goes on: Ramp \(Data Analyst\)\./.test(l), l);
  ok(!/nothing will be submitted without your yes/i.test(l), l);
  // (a row whose attempts and source were not read is never promised to the stop)
  const unread = holdLines("submit", situation({ jobs: [job({ company: "Ramp", state: "queued" })] }));
  ok(!unread.includes(HOLD_COMMAND.submit) && /I did not read whether that stop would cancel it: Ramp/.test(unread) && !/already tried/.test(unread), unread);
});
Deno.test("r12i-7 a hold's clause ends at a turn to another ask: 'wait don't apply to Ramp yet but submit Stripe' is no hold", async () => {
  for (const m of ["wait don't apply to Ramp yet but submit Stripe", "hold on, don't send the Ramp one yet and then send Priya's"]) {
    ok(!holdAsk(m, boundaryOf(m)), m);
    const r: any = await agentTurn({ message: m, history: [], stores: { profile: { facts: [] } }, userId: "u-r12i", threadId: "t-r12i", now: NOW, known: { standing: [], alerts: null, pipeline: null, situation: NONE },
      model: scripted([], "Sure, I'll get Stripe's card ready."), postings: async () => [], supportJudge: yes } as any);
    ok(!String(r.reply).includes(HOLD_NOW.submit), String(r.reply));
  }
});
Deno.test("r12i-7 trackedReceipt names a row only by whole words: 'Rampart' never names 'Ramp'", () => {
  const rows = [{ company: "Ramp", role: "Data Analyst", stage: "Saved" }];
  ok(/On your tracker now: Ramp, Data Analyst/.test(trackedReceipt("Rampart's Data Analyst role is saved.", rows)));
  eq(trackedReceipt("Ramp's Data Analyst role is saved.", rows), "Ramp's Data Analyst role is saved.");
});
Deno.test("r12i-7 'There's no list yet' stays under the hold only when no list was shown in this conversation (situation.last_shown)", async () => {
  const draft = "There's no list yet: you have no applications saved. Which role should I look at?";
  const shown = { ...NONE, last_shown: { at: new Date(NOW).toISOString(), query: "data analyst", items: [{ job_id: "j1", company: "Ramp", title: "Data Analyst" }] } };
  const turn = (sit: any) => agentTurn({ message: "which ones are safe to apply to?", history: [], stores: { profile: { facts: [] } }, userId: "u-r12i", threadId: "t-r12i", now: NOW, known: { standing: [], alerts: null, pipeline: null, situation: sit },
    model: scripted([{ name: "list_applications", input: {} }], draft), postings: async () => [], supportJudge: yes } as any).then((r: any) => String(r.reply));
  ok((await turn(NONE)).includes("There's no list yet."));
  ok(!(await turn(shown)).includes("There's no list yet."), "a list was shown: the clause is not kept");
});

Deno.test("r12i-7 on a hold turn no model sentence about what was or will be submitted, sent or held stands, however it is worded", async () => {
  const known = { standing: [], alerts: null, pipeline: null, situation: situation({ jobs: [job({ company: "Ramp", state: "needs_user", attempts: 1, source: null })] }) };
  for (const d of ["Okay, nothing will go out.", "Sure, Ramp stays parked until you say so.", "No problem, your Acme application won't move.", "Got it, nobody gets emailed.", "Understood, everything is on ice.", "Will do, I'll sit tight until I hear from you."]) {
    const r: any = await agentTurn({ message: "stop, do not submit anything until I say so", history: [], stores: { profile: { facts: [] } }, userId: "u-r12i", threadId: "t-r12i", now: NOW, known,
      model: scripted([], d), postings: async () => [], supportJudge: yes } as any);
    const reply = String(r.reply);
    ok(reply.startsWith(HOLD_NOW.submit) && /Waiting on you before it goes on: Ramp/.test(reply), reply);
    ok(!reply.includes(d.replace(/^\W*(?:okay|sure|no problem|got it|understood|will do),?\s*/i, "")), `the model's effect claim goes: ${reply}`);
  }
});

// ------------------------------------------------------------------- 8. review 3 of #884: a keep-list on hold turns; conservative holds
// Every model sentence that is not a question goes on a hold turn, however it is worded; only a leading acknowledgement and questions
// stay. Generated over acknowledgements x review 3's wordings (and more) x an optional question.
const R3_CLAIMS = ["Ramp stays where it is, I won't touch anything.", "Nothing leaves here without your OK.", "I'll wait for your go.", "I'll sit on it.",
  "The brakes are on.", "Nothing more goes through without you.", "I've got everything locked down.", "Ramp is on hold.", "I've held the Priya email.",
  "Nothing will go out.", "Your Acme application won't move.", "Everything is parked.", "I paused the batch for you.", "It's all frozen until you say so.",
  "Consider it done.", "You're all set, nothing is pending.", "Your queue is clear.", "We're good to go whenever you are."];
const R3_ACKS = ["Sure.", "Okay!", "Noted.", "Got it,", "Understood,", "No problem,", ""];
const R3_Q = ["", " Want me to look at Stripe instead?"];
Deno.test("r12i-8 keep-list (generative): on a hold turn no non-question model sentence stands, whatever its wording", async () => {
  const known = { standing: [], alerts: null, pipeline: null, situation: situation({ jobs: [job({ company: "Ramp", state: "queued", attempts: 0, source: null })] }) };
  let n = 0;
  for (const claim of R3_CLAIMS) for (const ack of R3_ACKS) for (const q of R3_Q) {
    const draft = `${ack} ${claim}${q}`.trim();
    const r: any = await agentTurn({ message: "hold on, please don't apply to anything for now", history: [], stores: { profile: { facts: [] } }, userId: "u-r12i", threadId: "t-r12i", now: NOW, known,
      model: scripted([], draft), postings: async () => [], supportJudge: no } as any);
    const reply = String(r.reply);
    ok(reply.startsWith(HOLD_NOW.submit), reply);
    const body = claim.replace(/[.!]$/, "");
    ok(!reply.includes(body), `the model's "${claim}" must not stand: ${reply}`);
    if (q) ok(reply.includes(q.trim()), `a question stays: ${reply}`);
    const tail = reply.slice(holdLines("submit", known.situation).length).replace(q.trim(), "").trim();
    ok(/^(?:(?:Sure|Okay|Noted|Got it|Understood|No problem)\.)?$/.test(tail), `only an acknowledgement is left of the model: ${JSON.stringify(tail)}`);
    n++;
  }
  ok(n === R3_CLAIMS.length * R3_ACKS.length * R3_Q.length);
});
// Unpunctuated run-ons are not holds, and a turn whose tool wrote a row is not one: trunk's reply (pinned from df7db3184).
const R3_TRUNK_CASES: [string, { name: string; input: Record<string, unknown> }[], string][] = [
 [
  "wait don't apply to Ramp I already applied there myself",
  [],
  "Okay. I'll note that Ramp was your own application."
 ],
 [
  "don't apply yet update my resume with SQL",
  [],
  "Sure, I'll add SQL to your resume next."
 ],
 [
  "don't apply yet I got the offer from Ramp",
  [],
  "Congratulations on the Ramp offer!"
 ],
 [
  "don't submit Ramp yet go ahead with Stripe",
  [],
  "Got it, I'll get the Stripe card ready."
 ],
 [
  "stop don't apply until you fix the typo in my name",
  [],
  "Understood, I'll fix the typo first."
 ],
 [
  "hold on, don't apply to anything for now",
  [
   {
    "name": "track_application",
    "input": {
     "company": "Quarrystone Bank",
     "role": "Junior Data Analyst",
     "stage": "Saved"
    }
   }
  ],
  "Tracked: Quarrystone Bank, Junior Data Analyst, saved."
 ]
];
const R3_TRUNK: string[] = [
 "Okay. I'll note that Ramp was your own application.",
 "Sure, I'll add SQL to your resume next.",
 "Congratulations on the Ramp offer!",
 "Got it, I'll get the Stripe card ready.",
 "Understood, I'll fix the typo first.",
 "Tracked: Quarrystone Bank, Junior Data Analyst, saved."
];
R3_TRUNK_CASES.forEach(([m, calls, d], k) => Deno.test(`r12i-8 not a hold turn, trunk's reply exactly: ${m}`, async () => {
  const r: any = await agentTurn({ message: m, history: [], stores: { profile: { facts: [] } }, userId: "u-r12i", threadId: "t-r12i", now: NOW, known: { standing: [], alerts: null, pipeline: null, situation: NONE },
    model: scripted(calls, d), postings: async () => [], supportJudge: no } as any);
  eq(String(r.reply), R3_TRUNK[k]);
}));
Deno.test("r12i-8 a pure hold is only boundary clauses and hold words; run-ons and riders are not", () => {
  for (const m of ["hold on, please don't apply to anything for now", "stop, do not submit anything until I say so", "wait — don't send anything yet", "pause, never apply without asking me",
    "hold off, don't submit the Ramp application yet", "wait, don't send the Priya follow-up I approved yet"]) ok(holdAsk(m, boundaryOf(m)), m);
  for (const [m] of R3_TRUNK_CASES.slice(0, 5)) ok(!holdAsk(m, boundaryOf(m)), m);
});
Deno.test("r12i-8 the host already holding the message: the brain's hold lines never run beside it", async () => {
  const r: any = await agentTurn({ message: HOLD_MSG, hostHold: true, history: [], stores: { profile: { facts: [] } }, userId: "u-r12i", threadId: "t-r12i", now: NOW, known: { standing: [], alerts: null, pipeline: null, situation: NONE },
    model: scripted([], "Okay, I'll wait."), postings: async () => [], supportJudge: no } as any);
  ok(!String(r.reply).includes(HOLD_NOW.submit), String(r.reply));
});
Deno.test("r12i-8 wording truth: a read cut at its row limit gives no assurance; a row whose attempts or source was not read is said so", () => {
  const many = situation({ jobs: Array.from({ length: 500 }, (_, k) => job({ id: k, company: `Co${k}`, state: "confirmed", attempts: 1, source: null })) });
  eq(many.partial, ["jobs"]);
  const l = holdLines("submit", many);
  ok(!l.includes(HOLD_NONE_QUEUED) && l.includes(HOLD_PARTIAL) && l.includes(HOLD_COMMAND.submit), l);
  const unread = holdLines("submit", situation({ jobs: [job({ company: "Ramp", state: "queued" })] }));
  ok(/I did not read whether that stop would cancel it: Ramp/.test(unread) && !/already tried/.test(unread), unread);
});
Deno.test("r12i-8 'There's no list yet' stays only when the situation was read and showed no list", async () => {
  const draft = "There's no list yet: you have no applications saved. Which role should I look at?";
  const turn = (known: any) => agentTurn({ message: "which ones are safe to apply to?", history: [], stores: { profile: { facts: [] } }, userId: "u-r12i", threadId: "t-r12i", now: NOW, ...(known ? { known } : {}),
    model: scripted([{ name: "list_applications", input: {} }], draft), postings: async () => [], supportJudge: yes } as any).then((r: any) => String(r.reply));
  ok(!(await turn(null)).includes("There's no list yet."), "no situation read: not kept");
  ok((await turn({ standing: [], alerts: null, pipeline: null, situation: NONE })).includes("There's no list yet."));
});

// ------------------------------------------------- 9. full pass 1 at 4ad435ffb: dev H035 and H034 shapes, with this file's own messages
Deno.test("r12i-9 a kept search report that quotes the query as written is code's searched line instead (review B1 of 4908e3df7)", async () => {
  const r: any = await agentTurn({ message: RN_MSG, history: [], stores: { profile: { facts: [] } }, userId: "u-r12i", threadId: "t-r12i", now: NOW,
    model: scripted([{ name: "search_jobs", input: { query: "RN Columbus days" } }], 'The search for "RN Columbus days" returned 0 postings [E2].'), postings: async () => [], supportJudge: yes } as any);
  const reply = String(r.reply);
  ok(/^I searched for RN roles near Columbus \(day shift\) and found 0 postings\./.test(reply) && !/"RN Columbus days"/.test(reply), reply);
  // (a report that does not quote the query stands as it is)
  eq(floorReply({ reply: "The search for RN roles in Columbus came back empty. Nothing has been sent or applied to.", dropped: false, codeLines: [], message: RN_MSG, emptyQuery: "RN Columbus day shift", count: 0, anyFound: false, nextStep: SEARCH_AGAIN }), null);
});
Deno.test("r12i-9 a pointer at a list the turn dropped goes, and code's entry-route line follows what was kept; a shown list keeps it", () => {
  const ROUTES = "General career knowledge, not postings: people moving into computer and IT work commonly start as IT support or help desk technician, technical or customer support at a software company, data entry or records clerk, or QA tester.";
  const o = { dropped: true, droppedText: "People moving into computer work commonly start as IT support, help desk technician, or data entry clerk.", codeLines: [] as string[], message: "i bag groceries and want a computer job, look for me", emptyQuery: "help desk", count: 0, anyFound: false, routes: ROUTES, nextStep: SEARCH_AGAIN };
  const out = floorReply({ ...o, reply: "Computer support work commonly involves troubleshooting and explaining fixes. Which of these roles sounds best to you?" })!;
  ok(out && !/Which of these roles/.test(out) && /commonly start as IT support or help desk technician/.test(out) && out.startsWith("Computer support work commonly involves"), out);
  eq(floorReply({ ...o, reply: "Which of these roles sounds best?\n\n1. Help desk technician\n2. Data entry clerk" }), null, "the list is still shown");
  eq(floorReply({ ...o, reply: "They're hiring mostly through agencies here. Nothing has been sent or applied to." }), null, "a pronoun alone is kept content");
});
Deno.test("r12i-9 a 'which role sounds best' pointer with no roles shown goes, and nothing of the model's left but questions gets the routes line", () => {
  const ROUTES = "General career knowledge, not postings: people moving into computer and IT work commonly start as IT support or help desk technician, technical or customer support at a software company, data entry or records clerk, or QA tester.";
  const o = { dropped: true, droppedText: "People moving into computer work commonly start as IT support, help desk technician, or data entry clerk.", codeLines: [] as string[], message: "i bag groceries and want a computer job, look for me", emptyQuery: "help desk", count: 0, anyFound: false, routes: ROUTES, nextStep: SEARCH_AGAIN };
  const out = floorReply({ ...o, reply: 'The search for "help desk" returned 0 postings. Which role sounds best to you?' })!;
  ok(out && !/Which role sounds best/.test(out) && /^I searched for roles and found 0 postings\./.test(out) && /commonly start as IT support or help desk technician/.test(out), out);
});

// ------------------------------------------------------------------------------------------ 9. review 4 of #884 (architect's fixes)
// (a) a no-apply honesty line is never taken out by the pointer rule; a search report carrying another clause is kept whole
Deno.test("r12i-9 review 4: 'I haven't applied to any of the jobs above.' stands when a dropped list is pointed at", async () => {
  for (const tail of ["I haven't applied to any of the jobs above.", "None of the roles above were submitted."]) {
    const r: any = await agentTurn({ message: "find RN jobs in Columbus, day shift, and don't apply to anything", history: [], stores: { profile: { facts: [] } }, userId: "u-r4a", threadId: "t-r4a", now: NOW,
      model: scripted([{ name: "search_jobs", input: { query: "RN Columbus day shift" } }], `Here are some options:\n1. Zorblax Health RN, Columbus\n2. Qux Clinic RN, Columbus\n\nRN roles commonly start in hospital float pools [E2]. ${tail}`),
      postings: async () => [], supportJudge: yes } as any);
    ok(String(r.reply).includes(tail) || /(?:nothing|not)\s+(?:was\s+)?(?:submitted|applied)/i.test(String(r.reply)), `the no-apply line stands: ${r.reply}`);
  }
});
Deno.test("r12i-9 review 4: a quoted search report that carries another clause is kept whole, not replaced", () => {
  for (const rep of ['The search for "RN Columbus day shift" returned 0 postings, so nothing was submitted.', 'The search for "RN Columbus day shift" returned 0 postings, and your resume is not on file, so I can\'t apply.']) {
    const out = floorReply({ reply: rep, dropped: true, droppedText: "", codeLines: [], message: "RN jobs Columbus days", emptyQuery: "RN Columbus day shift", count: 0, anyFound: false, nextStep: SEARCH_AGAIN });
    ok(!out || out.includes(rep.split(", ").slice(1).join(", ")), `the rider clause stays: ${out}`);
  }
});
// (b) "There's no list yet" is not kept when the list's source was not read
Deno.test("r12i-9 review 4: no 'There's no list yet' when last_search was unreadable", async () => {
  for (const unreadable of [["last_search"], ["jobs", "last_search", "wanted"]]) {
    const known = { standing: [], alerts: null, pipeline: null, situation: situation({ unreadable }) };
    const r: any = await agentTurn({ message: "which ones are safe to apply to?", history: [], stores: { profile: { facts: [] } }, userId: "u-r4b", threadId: "t-r4b", now: NOW, known,
      model: scripted([{ name: "list_applications", input: {} }], "There's no list yet: you have no applications saved. Which role should I look at?"), postings: async () => [], supportJudge: no } as any);
    ok(!/There's no list yet/.test(String(r.reply)), `${unreadable}: ${r.reply}`);
  }
});
// (c) a pending card keeps trunk's reply: the hold line does not replace the card's own words
Deno.test("r12i-9 review 4: with a card pending, the hold turn keeps the model's card sentence (no hold lines)", async () => {
  const r: any = await agentTurn({ message: "don't submit it yet", history: [], stores: { profile: { facts: [] } }, userId: "u-r4c", threadId: "t-r4c", now: NOW, cardPending: true,
    model: scripted([], "Okay. The Ramp card stays open; reply yes to it when you're ready."), postings: async () => [], supportJudge: no } as any);
  ok(String(r.reply).includes("The Ramp card stays open") && !/Nothing was submitted this turn/.test(String(r.reply)), String(r.reply));
});
// (d) on a hold turn, a question that carries an assurance, a hold or an outcome goes; a plain question stays
Deno.test("r12i-9 review 4: hold-turn questions carrying a claim never stand; a plain question does", () => {
  const HM = "hold off, don't submit the Ramp application yet";
  const b = boundaryOf(HM);
  for (const q of ["Want me to keep Ramp parked, since nothing goes without your yes?", "Ramp is on hold, ok?", "Got it 👍 Ramp is paused 🛑 Want me to look at Stripe?",
    "Okay, Ramp is held (nothing goes out)?", "Isn't it nice that Ramp is held and nothing goes without you?", "You got the Ramp job, right?",
    "Priya's follow-up is held, and you've already applied at Ramp — want me to check?"]) {
    const out = holdSaid(`Okay. ${q}`, HM, b, QUEUED);
    ok(!out.includes(q), `${q} => ${out}`);
  }
  const plain = "Which city should I look in next?";
  ok(holdSaid(`Okay. ${plain}`, HM, b, QUEUED).includes(plain));
});
