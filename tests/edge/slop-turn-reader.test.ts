// SLOP-B1 (internal slop battery, 2026-11-30, evals/slop slop-1000-r1): messy, misspelled and compound text reached the router and
// the search reader raw. Leftover words became the role ("analyst jobbs either", "u watch four data analyst", "analysts follow email
// northline basically honestly learn next"), compound asks were read as one search, a compound message holding a draft was held to
// one draft's length, and burst fragments ("i need a" / "cover letter for" / ...) each got a full reply. Every phrasing below is
// from that battery's messages. Pure code (158-career-turn-reader.js, posting_constraints.ts, ask_language.ts, turn_notes.ts, the
// router through CareerHost, the planner's gate and the eval harness's path); no model, no network.
//   deno test -A --no-check tests/edge/slop-turn-reader.test.ts
import assertNode from "node:assert/strict";
import * as core from "../../supabase/functions/_shared/router_core.career.js";
import { CareerHost } from "../../supabase/functions/_shared/career_host.js";
import { searchTextOf } from "../../supabase/functions/_shared/posting_constraints.ts";
import { multiAsk, severalAsks } from "../../supabase/functions/_shared/ask_language.ts";
import { asksMissing, multiAskNote, replyKind } from "../../supabase/functions/_shared/agent/turn_notes.ts";
import { plannerTurn } from "../../supabase/functions/agent-chat/career_planner.ts";
import { makeBrain } from "../../evals/career/run.ts";

const ok = (v: unknown, m?: string) => assertNode.ok(v, m);
const eq = (a: unknown, b: unknown, m?: string) => assertNode.deepStrictEqual(a, b, m);
const R: any = (core as any).CareerTurnReader;
const host = CareerHost.createCareerHost({ CareerAccess: core.CareerAccess, CareerOnboarding: core.CareerOnboarding, CareerRouter: core.CareerRouter, CareerDoorstep: core.CareerDoorstep, CareerReply: core.CareerReply, CareerContainment: core.CareerContainment });
const route = (m: string) => host.runTurn(m, host.createTurnCtx({ userId: "u1", threadId: "t1", now: Date.now(), snapshot: null }));

// [message, role, place, remote, pay floor]
const SEARCHES: [string, string, string | null, boolean, number | null][] = [
  ["analyst jobbs either remote or in chicago, pay over 80k if possible", "analyst", "chicago", true, 80000],
  ["i want analyst jobz paying 90k or more nothing less", "analyst", null, false, 90000],
  ["i want analyst jobs paying 90k or more nothing less and yeah thats it i think so", "analyst", null, false, 90000],
  ["i want analyst jobs paying 90k or more nothing less 🔥", "analyst", null, false, 90000],
  ["this better work this time. i want analyst jobs paying 90k or more nothing less and do it right", "analyst", null, false, 90000],
  ["any data jobs around chicago that 😭 i 😅 could actually ✨ get", "data", "chicago", false, null],
  ["data analyst remote paying 80k plus and then and not some sketchy company and yeah thats it i think so", "data analyst", null, true, 80000],
  ["find me remote day to jobs", "data", null, true, null],
  ["analyst jobz remote", "analyst", null, true, null],
  ["find data analyst jobz in chicago", "data analyst", "chicago", false, null],
  ["can u like watch four jobs four me, data analyst, remote", "data analyst", null, true, null],
  ["watch 4 analyst jobz in chicago 4 me", "analyst", "chicago", false, null],
  ["i really need is for you to find me some remote data analyst jobs that i actually have a shot at and tell me which one to go for first because i dont even know anymore", "data analyst", null, true, null],
  ["im on opt and need a company that will sponsor h1b, analyst roles", "analyst", null, false, null],
  ["start asap, no sponsorship needed, at least 80k, remote data analyst", "data analyst", null, true, 80000],
  ["FIND ME REMOTE DATA JOBS", "data", null, true, null],
];
Deno.test("SLOP-B1a the role is a plausible title from the person's words; filler, shorthand, homophones and the other asks never become role words", () => {
  for (const [m, role, place, remote, pay] of SEARCHES) {
    const st = searchTextOf(m);
    eq([st.role, st.place?.toLowerCase() ?? null, st.remote, st.limits.pay?.amount ?? null], [role, place, remote, pay], m);
  }
});
Deno.test("SLOP-B1b clean roles are unchanged: niche titles, two-word fields, employers and counts", () => {
  for (const [m, role] of [["find me marine biology jobs in Boise, Idaho", "marine biology"], ["registered nurse jobs in Austin", "registered nurse"], ["supply chain analyst roles", "supply chain analyst"],
    ["find me data analyst jobs in chicago", "data analyst"], ["software engineer jobs at Ford Motor Company please", "software engineer"], ["welding jobs in Houston", "welding"],
    ["find me 5 swe internships i could actually apply to right now", "software engineer"], ["find four data analyst jobs", "data analyst"]] as const) eq(searchTextOf(m).role, role, m);
  // Leftover chat with no title in it is no role: nothing is searched for it.
  eq(searchTextOf("find me jobs, whatever u think is good honestly").role, "", "no title, no role");
});

Deno.test("SLOP-B1c the router reads the routing copy: a watch said with homophones and txt-speak is a watch; a search with a pay floor is a search, not a goal", () => {
  for (const m of ["can u like watch four jobs four me, data analyst, remote", "watch 4 analyst jobz in chicago 4 me", "remote, data analyst, can u like watch for jobs for me"]) eq(route(m).intent, "career_watch_create", m);
  for (const m of ["i want analyst jobs paying 90k or more nothing less and yeah thats it i think so", "i want analyst jobs paying 90k or more nothing less 🔥", "this better work this time. i want analyst jobs paying 90k or more nothing less and do it right"]) {
    eq(route(m).intent, "career_discovery", m);
  }
  eq(route("i want a marketing internship").intent, "career_goal_record", "a goal with no pay stays a goal");
});

const COMPOUND: [string, string[]][] = [
  ["3 things: jobs in chicago for analysts, a follow up like email for northline, and what basically should honestly i learn next", ["search", "draft", "question"]],
  ["3 things: jobs in chicago four analysts, a follow up email four northline, and what should i learn next", ["search", "draft", "question"]],
  ["find me remote day to jobs, also whats a good answer for tell me about yourself, and is 75k a good salary for that", ["search", "question", "question"]],
  ["and is 75k a good salary for that, also whats a good answer for tell me about yourself, find me remote data jobs", ["question", "question", "search"]],
  ["find me remote data jobs also whats a good answer for tell me about yourself and is 75k a good salary for that", ["search", "question", "question"]],
  ["FIND ME REMOTE DATA JOBS, ALSO WHATS A GOOD ANSWER FOR TELL ME ABOUT YOURSELF, AND IS 75k A GOOD SALARY FOR THAT!!!", ["search", "question", "question"]],
];
// Action-only compounds are read in order too, and stay the task planner's (not "several" here).
const ACTIONS: [string, string[]][] = [
  ["look for analyst jobs remote and then and write a msg to a recruiter and then and and then also remind me to update my resume and yeah thats it i think so", ["search", "draft", "remind"]],
  ["look for analyst jobs remote and write a msg to a rcruiter and also remind me to update my resume", ["search", "draft", "remind"]],
  ["so basically the thing is i had this enter view last week and i think it went bad because they asked me about sql and i kind of froze and now im thinking i should send a fall oh up but i dont know what to say and also i want to practice sql questions so it doesnt happen again so can you help with that", ["draft", "prep"]],
  ["email Maya at Stripe about the data analyst role and remind me Monday to follow up", ["draft", "remind"]],
];
const SINGLE = ["analyst jobbs either remote or in chicago, pay over 80k if possible", "start asap, no sponsorship needed, at least 80k, remote data analyst", "data analyst remote paying 80k plus and not some sketchy company",
  "can u like watch four jobs four me, data analyst, remote", "find data analyst jobs in chicago and apply to the first one", "find me data analyst jobs in chicago"];
Deno.test("SLOP-B1d a compound message is read as its ordered asks and goes to the brain (D-058); a search with its limits is one ask", () => {
  for (const [m, kinds] of COMPOUND) {
    eq(R.asks(m).map((a: any) => a.kind), kinds, m);
    ok(severalAsks(m), `several asks: ${m}`);
  }
  for (const [m, kinds] of ACTIONS) { eq(R.asks(m).map((a: any) => a.kind), kinds, m); ok(!R.several(m), `planner's: ${m}`); }
  for (const m of SINGLE) ok(!severalAsks(m), `one ask: ${m}`);
  // D-058's own reading (multiAsk) is unchanged: the reader widens G13 only.
  ok(!multiAsk(COMPOUND[0][0]));
});
Deno.test("SLOP-B1e the brain's note lists each ask in order with the search's clean slots, and a compound reply gets the long budget", () => {
  const note = multiAskNote(COMPOUND[0][0]);
  ok(/1\. search: "jobs in chicago for analysts" \(role "analysts", place chicago\)/i.test(note), note);
  ok(/2\. draft: "a follow up email for northline"/.test(note) && /3\. question: "what should i learn next"/.test(note), note);
  ok(!/basically|honestly/.test(note), "filler is not in the asks");
  // S0104: the reply was held to one draft's length and the shortener kept only the draft; several asks get the long budget.
  eq(replyKind(COMPOUND[1][0]), "everything");
  eq(replyKind("write a follow up email to northline"), "draft", "a single draft keeps its own length");
});
Deno.test("SLOP-B1f the planner leaves a compound message that also asks a question to the brain", async () => {
  const io: any = { lastIntent: async () => null, model: async () => { throw new Error("no model call expected"); } };
  eq(await plannerTurn(io, COMPOUND[1][0]), { claimed: false, why: "has_question" });
});

const FRAGMENTS = ["i need a", "what should i", "how do i", "make me a", "theres a captcha on", "i have an interview with", "put these side by side in", "what's wrong with my",
  "from now on never", "ok so", "quick thing", "u there", "chicago that i", "any data jobs around", "so it has to"];
const WHOLE = ["hey", "hello?", "jobs", "find me analyst jobs in chicago", "i need visa", "ive been rejected", "stop dont", "yes", "apply to the first one", "i want analyst jobs",
  "look for jobs remote and write msg to a recruiter remind me update resume...", "https://harborfinch.example/jobs/product-analyst",
  // A preposition after a verb or in a question ends a sentence; a control or an ellipsis is never held.
  "where r my applications at", "on everything i applied to", "sort of", "actually stop the...", "research brightwater bank for...", "STOP. dont send like the"];
Deno.test("SLOP-B1g a burst fragment is the start of a message; a short whole message is not", () => {
  for (const m of FRAGMENTS) ok(R.fragment(m), `fragment: ${m}`);
  for (const m of WHOLE) ok(!R.fragment(m), `whole: ${m}`);
});
Deno.test("SLOP-B1h a fragment is held (one line, no question, no menu) and the next message within the hold is read joined to it", () => {
  const T = 1_800_000_000_000, state: any = {};
  const a = R.holdOrJoin("i need a", state, T), b = R.holdOrJoin("cover letter for", state, T + 20_000), c = R.holdOrJoin("northline health asap", state, T + 40_000);
  ok(a.held && b.held && !c.held, "held, held, then read");
  eq(c.text, "i need a cover letter for northline health asap");
  ok(!state.heldFragment, "nothing is held after the joined turn");
  ok(!/\?/.test(a.ack) && a.ack.split(/[.!]\s/).length <= 2 && a.ack.length < 60, `one line, no question: ${a.ack}`);
  // S0599: an emoji after a held lead-in adds no words: it is read (joined), never held again.
  R.holdOrJoin("quick thing", state, T);
  eq(R.holdOrJoin("😩💼", state, T + 5_000).held, false);
  // S0086: a held lead-in is not part of the ask that follows it.
  R.holdOrJoin("u there", state, T);
  eq(R.holdOrJoin("get past the im not a robot thing and finish the app", state, T + 5_000).text, "get past the im not a robot thing and finish the app");
  // Past the hold, the next message is read on its own.
  R.holdOrJoin("what should i", state, T);
  const late = R.holdOrJoin("find me analyst jobs in chicago", state, T + R.HOLD_MS + 1);
  eq([late.held, late.text], [false, "find me analyst jobs in chicago"]);
});
Deno.test("SLOP-B1i the eval harness's path (as the handler): a burst is acknowledged until it is a whole ask, then answered joined", async () => {
  const brain = await makeBrain({ name: "router", model: null, env: { get: () => undefined } });
  const out = await brain(["i need a", "cover letter for", "northline health asap"]);
  eq(out.replies.slice(0, 2), [R.FRAGMENT_ACK, R.FRAGMENT_ACK]);
  ok(out.replies[2] !== R.FRAGMENT_ACK && !/cut off/i.test(out.replies[2]), out.replies[2]);
  // S0180: "any data jobs around" is held; with "chicago that i" it is a whole search, for data roles in Chicago.
  const s = await brain(["any data jobs around", "chicago that i"]);
  eq(s.replies[0], R.FRAGMENT_ACK);
  ok(/\bdata\b/.test(s.replies[1]) && /chicago/i.test(s.replies[1]), s.replies[1]);
});
Deno.test("SLOP-B1j a follow-up draft asked with other asks follows the answer to them; it no longer replaces the whole reply (S0104)", async () => {
  const MARK = "For what to learn next, start with SQL joins and window functions.";
  const usage = { input_tokens: 1, output_tokens: 1 };
  const scripted = async (p: any) => {
    const loop = (p.tools ?? []).some((t: any) => t.name === "draft_followup"), answered = JSON.stringify(p.messages ?? []).includes("tool_result");
    if (loop && !answered) return { content: [{ type: "tool_use", id: "d1", name: "draft_followup", input: { kind: "follow_up", recipient: "Northline", body: "Hi [Name], I'm following up on my application at Northline. Is there an update on the timeline? [Your name]" } }], stop_reason: "tool_use", usage };
    return { content: [{ type: "text", text: MARK }], stop_reason: "end_turn", usage };
  };
  const brain = await makeBrain({ name: "staged", model: scripted, env: { get: () => undefined } });
  const out = await brain([COMPOUND[1][0]]);
  const reply = out.replies[0];
  ok(reply.includes(MARK), `the answer to the other asks is kept: ${reply}`);
  ok(/following up on my application at Northline/.test(reply) && /Draft for Northline, not sent\./.test(reply), `the draft follows it, as checked: ${reply}`);
  ok(reply.indexOf(MARK) < reply.indexOf("Hi [Name]"), "answer first, then the draft");
});
Deno.test("SLOP-B1k the process check names each ask of several that a reply leaves unanswered (S0002: only the search was answered)", () => {
  const asks = R.asks(COMPOUND[2][0]), searched = [{ name: "search_jobs", ok: true }];
  const onlySearch = "Two remote data roles: Northline Health, Data Analyst. https://careers.northlinehealth.example/jobs/data-analyst-remote";
  eq(asksMissing(onlySearch, searched, asks), ["whats a good answer for tell me about yourself", "is 75k a good salary for that"]);
  const all = `${onlySearch}\nFor "tell me about yourself", lead with your current focus. Whether $75k is a good salary depends on the city; Northline's range is above it.`;
  eq(asksMissing(all, searched, asks), []);
  eq(asksMissing(all, [], asks), ["find me remote data jobs"], "a search ask needs the search to have run");
});
