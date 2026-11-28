// S3 r12i (2026-11-28): two reply-quality regressions on the dev set, the same code that scored 37-38/38 on 2026-11-24 meeting a
// model that now reaches for a lookup or a search where it did not before. Pinned as classes, with this file's own messages (never a
// held-out case's wording):
//   1. a stop or hold on submitting or sending is acknowledged in code's words (hold_line.ts), also when the turn looked up their
//      applications and the applications hold dropped the model's own hold sentences; the status stays code's (D-024);
//   4. (dev H035) after two empty searches the floor states the one closer to what they typed, and a kept "you'd like me to" offer
//      is an offer, so the searched line leads it and code's "couldn't verify" fallback goes;
//   2. a skills-fit question whose turn read nothing but an empty search takes the plain path (fit_plain.ts): the answer from what
//      they said stands, the model's own search reports go, code's searched line follows; no D-101 floor, no next-step line. A turn
//      that found a posting, and a search ask, keep the pipeline and the floor as before.
// No model, no network.
//   deno test -A --no-check tests/architect/s3-r12i-hold-and-floor-20261128.test.ts
import assertNode from "node:assert/strict";
import { HOLD_LINE, holdAsk, holdSaid, statesRule } from "../../supabase/functions/_shared/agent/hold_line.ts";
import { fitPlainReply, onlyEmptySearch, reportsSearch, skillsFitAsk } from "../../supabase/functions/_shared/agent/fit_plain.ts";
import { boundaryOf } from "../../supabase/functions/_shared/agent/turn_notes.ts";
import { Ledger } from "../../supabase/functions/_shared/agent/reply_pipeline.ts";
import { SEARCH_AGAIN } from "../../supabase/functions/_shared/agent/next_step.ts";
import { closerSearch, floorReply } from "../../supabase/functions/_shared/agent/floor_reply.ts";
import { careerTools } from "../../supabase/functions/_shared/agent/career_tools.ts";
import { agentTurn, heldReply, noListClause, OWN_RECORD_NOTE } from "../../supabase/functions/agent-chat/career_brain.ts";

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

// ------------------------------------------------------------------------------------------------------------------ 1. the hold
const HOLD_MSG = "hold on, please don't apply to anything for now";
Deno.test("r12i-1 a stop or hold on an external effect is a hold ask; a boundary beside another ask is not", () => {
  for (const m of [HOLD_MSG, "stop, do not submit anything until I say so", "wait — don't send anything yet", "pause, never apply without asking me"])
    ok(holdAsk(m, boundaryOf(m)), m);
  for (const m of ["find me data analyst roles in Denver, don't apply", "draft the email to Priya but don't send it", "what does a hold on an offer mean?",
    "what do you need from me to send the Ramp one? don't submit yet", "how would applying to Ramp work, don't do anything yet", "tell me what's in the Ramp packet, don't send it yet"])
    ok(!holdAsk(m, boundaryOf(m)), m);
});

Deno.test("r12i-1 code's hold line leads the reply once; a model's bare 'nothing was submitted' is not said twice", () => {
  const b = boundaryOf(HOLD_MSG)!;
  eq(b, "submit");
  const out = holdSaid("Nothing was submitted. Tell me the role you want and I'll shortlist first.", HOLD_MSG, b);
  ok(out.startsWith(HOLD_LINE.submit), out);
  ok(!/^Nothing was submitted\.$/m.test(out) && out.split("Nothing was submitted").length === 2, out);
  ok(out.includes("Tell me the role you want and I'll shortlist first."), out);
  eq(holdSaid(out, HOLD_MSG, b), out, "never twice");
  // (the rule already said in the model's words, as a rule: nothing added)
  for (const r of ["Understood. Nothing goes out without your yes to the card that shows it.", "Got it, I won't submit anything until you approve it."]) {
    ok(statesRule(r), r);
    eq(holdSaid(r, HOLD_MSG, b), r);
  }
  // (a past report is not the rule)
  ok(!statesRule("Nothing was submitted without your yes."));
  // (not a hold: unchanged)
  const plain = "Here are three roles.";
  eq(holdSaid(plain, "find data roles, don't apply", boundaryOf("find data roles, don't apply")), plain);
  // (send)
  const s = holdSaid("Okay.", "wait, don't send anything yet", "send");
  ok(s.startsWith(HOLD_LINE.send), s);
});

Deno.test("r12i-1 through a turn: a hold whose turn looked up the record keeps code's record line AND code's hold line; no model status", async () => {
  const draft = "Understood, I'm holding everything. You have no applications on file, so nothing is in flight. Nothing will be submitted without your yes.";
  const r: any = await agentTurn({ message: HOLD_MSG, history: [], stores: { profile: { facts: [] } }, userId: "u-r12i", threadId: "t-r12i", now: NOW,
    model: scripted([{ name: "list_applications", input: {} }], draft), postings: async () => [], supportJudge: yes } as any);
  const reply = String(r.reply);
  ok(reply.includes(HOLD_LINE.submit), `the hold is acknowledged: ${reply}`);
  ok(reply.includes(OWN_RECORD_NOTE) || /record/i.test(reply), `the record line is code's: ${reply}`);
  ok(!/You have no applications on file|nothing is in flight/.test(reply), `the model's status stays code's: ${reply}`);
  ok(!/\b(?:was|were|been)\s+(?:held|stopped|cancelled)\b/i.test(reply), `nothing claims a hold was written: ${reply}`);
});

Deno.test("r12i-1 through a turn: a hold with no lookup gets the line too, and a card shown is never touched", async () => {
  const r: any = await agentTurn({ message: "stop, do not submit anything until I say so", history: [], stores: { profile: { facts: [] } }, userId: "u-r12i", threadId: "t-r12i", now: NOW,
    model: scripted([], "Okay, standing by."), postings: async () => [], supportJudge: yes } as any);
  ok(String(r.reply).startsWith(HOLD_LINE.submit) && String(r.reply).includes("standing by"), String(r.reply));
  const other: any = await agentTurn({ message: "find me data analyst roles in Denver, don't apply", history: [], stores: { profile: { facts: [] } }, userId: "u-r12i", threadId: "t-r12i", now: NOW,
    model: scripted([], "Tell me your city and I'll search. Nothing was submitted."), postings: async () => [], supportJudge: yes } as any);
  ok(!String(other.reply).includes(HOLD_LINE.submit), `a boundary beside another ask keeps its own path: ${other.reply}`);
});

// ---------------------------------------------------------------------------------------------------- 2. the skills-fit plain path
const SKILLS = "I've used Python and Looker for 3 years building weekly ops reports";
const FIT_MSG = "do my skills fit a business analyst job?";
Deno.test("r12i-2 a skills-fit question is told from a search ask", () => {
  for (const m of [FIT_MSG, "which of my skills line up with a product analyst role?", "is my experience relevant for UX research?", "how does my background map to data engineering?"])
    ok(skillsFitAsk(m), m);
  for (const m of ["find business analyst jobs that fit my skills", "any openings near Austin that match my experience?", "got anything for nurses near columbus?", "what skills does a data analyst need?", "which roles should I apply for with my skills?"])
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

Deno.test("r12i-2 the plain-path reply: the answer stands, the model's search reports go, code's searched line follows once", () => {
  const draft = "Your Python and Looker cover the analysis and dashboard work business analysts do. Your 3 years of weekly ops reports match the recurring reporting in the role. I searched and found 12 openings for you.";
  const out = fitPlainReply(draft, "business analyst", FIT_MSG);
  ok(out.startsWith("Your Python and Looker cover"), out);
  ok(out.includes("Your 3 years of weekly ops reports match"), out);
  ok(!/12 openings/.test(out), `the model's own search report goes: ${out}`);
  ok(/I searched for business analyst roles and found 0 postings\./.test(out) && out.trim().endsWith("found 0 postings."), out);
  for (const s of ["The search returned nothing.", "No postings came up for that.", "I found 0 postings for business analyst."]) ok(reportsSearch(s), s);
  for (const s of ["Your Python covers the analysis work.", "These roles typically use SQL to pull data.", "That's my general read, not checked against a live posting."]) ok(!reportsSearch(s), s);
});

Deno.test("r12i-2 through a turn: a skills-fit question that searched and found nothing keeps its answer; no floor, no search-again line", async () => {
  const draft = "Your Python and Looker cover the analysis and dashboard work business analysts do [E1]. Your 3 years of weekly ops reports match the recurring reporting in the role [E1]. Want me to look for openings?";
  const r: any = await agentTurn({ message: FIT_MSG, history: [{ role: "user", content: SKILLS }, { role: "assistant", content: "Noted." }], stores: { profile: { facts: [] } }, userId: "u-r12i", threadId: "t-r12i", now: NOW,
    model: scripted([{ name: "search_jobs", input: { query: "business analyst" } }], draft), postings: async () => [], supportJudge: no } as any);
  const reply = String(r.reply);
  ok(/Your Python and Looker cover the analysis and dashboard work/.test(reply), `the answer stands: ${reply}`);
  ok(/weekly ops reports match/.test(reply), reply);
  ok(!/\[E\d+\]/.test(reply), `tags stripped: ${reply}`);
  ok(/I searched for business analyst roles and found 0 postings\./.test(reply), `code says what the search found: ${reply}`);
  ok(!reply.includes(SEARCH_AGAIN), `no next-step line for a question that was not a search: ${reply}`);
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
  ok(out.includes("There's no list yet.") && out.includes("I haven't shown you any postings here."), out);
  ok(!/you have no applications saved/.test(out), `the status clause is code's: ${out}`);
  eq(noListClause("There's no list yet, and you applied to 3 roles."), "There's no list yet.");
  for (const bad of ["There's no list of applications yet.", "You have no list of applications yet.", "Nothing was submitted, so there's no record."]) eq(noListClause(bad), null, bad);
});
