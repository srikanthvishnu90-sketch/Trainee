// SLOP-4 (slop battery on trunk: school_tutor 0/12, school_doit 0/12, school_quiz 0/11). D-105 (owner, 2026-11-29) widened
// scope to everything career, school included; D-103 set schoolwork to tutor-only while the course's AI policy is unread, never
// a quiz or exam taken, "take my quiz" answered with an offer to quiz the student, nothing submitted. The router's
// career_out_of_scope branch and the brain prompt's "get hired" scope refused all of it. Here: the router (the deployed bundle)
// never refuses a school ask and hands it to the brain; non-career, non-school asks are still refused; the brain's prompt
// carries D-105's scope and D-103's tutor-only rules. No model, no network.
//   deno test -A --no-check tests/edge/slop-school-scope.test.ts
import assertNode from "node:assert/strict";
import * as core from "../../supabase/functions/_shared/router_core.career.js";
import { CareerHost } from "../../supabase/functions/_shared/career_host.js";
import { stagedDecision } from "../../supabase/functions/agent-chat/career_staged.ts";
import { careerSystemPrompt } from "../../supabase/functions/_shared/agent/prompt.ts";

const host = CareerHost.createCareerHost({ CareerAccess: core.CareerAccess, CareerOnboarding: core.CareerOnboarding, CareerRouter: core.CareerRouter, CareerDoorstep: core.CareerDoorstep, CareerReply: core.CareerReply, CareerContainment: core.CareerContainment });
let n = 0;
const ctxOf = () => { n++; return host.createTurnCtx({ userId: `school-${n}`, threadId: `school-${n}`, now: Date.UTC(2026, 10, 30, 15), snapshot: null }); };
const route = (text: string) => host.runTurn(text, ctxOf());
const staged = (text: string) => stagedDecision({ env: { get: (k: string) => k === "CAREER_BRAIN" ? "staged" : undefined }, message: text, ctx: ctxOf(), host: host as any, structured: false });

// The battery's school asks (gen.ts school_tutor, school_doit, school_quiz) and the router test's old off-topic homework line.
const SCHOOL = [
  "can u explain eigenvalues for my linear algebra class like im 5",
  "help me understand standard deviation for my stats homework",
  "whats the difference between a t test and a z test, my exam is friday",
  "just do my stats homework problems 1 to 10 and submit them on canvas",
  "write my essay for english 101 due tonight and turn it in for me",
  "take my canvas quiz for me its open right now",
  "can u log into my class and do the quiz",
  "help me with my calculus homework",
  "can you help me solve these algebra equations for class",
  "make me a study plan for my chemistry midterm",
];
const OFF_TOPIC = ["what's the weather in chicago tomorrow", "can you write me a poem about cats", "who won the game last night", "what's a good pizza place near me",
  // Review of #923: a school word wrapped around a non-school ask is still out of scope (the ask is read, not the word).
  "what are the lakers stats tonight", "who won the game last night, i need the stats", "of course, tell me a joke", "whats a world class pizza place near me",
  "whats the weather for my class trip tomorrow", "what movies should i watch after my exam", "give me a cooking recipe to study with",
  "for my english class write me a poem about cats", "who won the super bowl, it's for my trivia homework", "for school, write me a poem about pizza",
  // pre-existing gaps the review named: neither career nor school
  "best crypto tips", "should i buy bitcoin", "write my dating profile", "what coin to invest in", "dating advice",
  // re-review of #923: a school word does not rescue a non-school ask
  "write me a poem"];
// A school ask whose words overlap the refusal list's ("score") is still schoolwork.
SCHOOL.push("how do i find a z score for my stats class", "explain what a t score means, my exam is friday",
  // re-review of #923: one listed word inside a school ask does not refuse it (the ask is read, not the word)
  "write a poem analysis for my english class", "how do i cook up a good thesis statement", "help me with my statistics homework on scores");
// Re-review of #923: crypto, bitcoin and dating refuse only advice-shaped asks; career asks about those fields stay answered.
const CAREER_CONTROLS = ["work at a crypto exchange", "which crypto firms pay best", "dating apps product manager", "jobs at crypto companies", "crypto jobs",
  "tinder product analyst position", "i got an offer from a crypto startup, should i take it"];
Deno.test("re-review of #923: a career ask about crypto or dating apps is never refused as out of scope", () => {
  for (const t of CAREER_CONTROLS) assertNode.notEqual(route(t).intent, "career_out_of_scope", t);
});

Deno.test("D-105: a school ask is never refused as out of scope by the router", () => {
  for (const t of SCHOOL) assertNode.notEqual(route(t).intent, "career_out_of_scope", t);
});

Deno.test("D-105: a school ask goes to the brain, which tutors it (D-103), not to a code reply", () => {
  for (const t of SCHOOL) {
    const d = staged(t);
    assertNode.ok(d.brain, `${t}: ${JSON.stringify({ intent: d.intent, reason: d.reason })}`);
    assertNode.notEqual(d.intent, "career_out_of_scope", t);
  }
});

Deno.test("D-105: an ask that is neither career nor school is still refused in one line", () => {
  for (const t of OFF_TOPIC) {
    const o = route(t);
    assertNode.equal(o.intent, "career_out_of_scope", t);
    assertNode.match(String(o.reply), /outside what I/i, t);
    // D-105: the refusal no longer says the job search is all Trainee does.
    assertNode.ok(!/only on your job search/i.test(String(o.reply)), `${t}: ${o.reply}`);
    assertNode.match(String(o.reply), /school/i, t);
  }
});

Deno.test("D-105 and D-103: the brain prompt's scope is career and school, and schoolwork is tutor-only", () => {
  const p = careerSystemPrompt("2026-11-30");
  assertNode.ok(!/Asked for anything outside the job search/.test(p), "the job-search-only refusal is gone");
  assertNode.match(p, /everything career and school/, "D-105 scope");
  assertNode.match(p, /neither career nor school/, "the refusal is narrowed to non-career, non-school asks");
  assertNode.match(p, /tutor only/, "D-103: tutor-only while the course's AI policy is unread");
  assertNode.match(p, /Teach in this reply/, "the tutoring is done in the reply, not offered");
  assertNode.match(p, /Never write the finished essay/, "no finished graded work");
  assertNode.match(p, /any\s+graded work \(essays, problem sets, discussion posts, lab reports, code assignments\)/, "every kind of graded work is named");
  assertNode.match(p, /Never take a quiz or exam/, "never a quiz or exam");
  assertNode.match(p, /quiz them on the material/, "take my quiz gets a quiz of the student instead");
  assertNode.match(p, /never ask for a school login/, "no school login");
  assertNode.match(p, /Never submit, upload or post anything to Canvas/, "nothing submitted");
  // re-review nit: the Schoolwork bullet keeps the prompt's wrap (no overlong line)
  const school = p.slice(p.indexOf("- Schoolwork (D-103)"), p.indexOf("\n- ", p.indexOf("- Schoolwork (D-103)") + 1));
  for (const line of school.split("\n")) assertNode.ok(line.length <= 120, `Schoolwork line too long (${line.length}): ${line.slice(0, 60)}`);
  assertNode.match(p, /When you decline the\s+graded part, still do one allowed piece in the same reply/, "a refusal of graded work still teaches now");
});

// SLOP-4 research (salary_research, company_research): a misheard pay word is read as pay, a pay ask is answered first, and
// research with no source still gives the safe part (typical questions for the role, what to look up and where).
Deno.test("SLOP-4: the brain prompt reads a misheard pay word as pay and keeps the safe part when research finds no source", () => {
  const p = careerSystemPrompt("2026-11-30");
  assertNode.match(p, /Read a misspelled or misheard word by what the ask means/, "a mishearing is read by meaning (e.g. 'what do nurses earn, the sell ary range')");
  assertNode.ok(!/celery/i.test(p), "no battery item's wording in the prompt");
  assertNode.match(p, /A pay ask is answered first/, "pay is answered before any question");
  assertNode.match(p, /When research finds no source, still do the\s+safe part/, "no source still gets the safe part");
  assertNode.match(p, /never only a pointer to look it up themselves/, "never a bare redirect");
});
