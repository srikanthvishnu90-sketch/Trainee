// WO-135c: the code checks hold on hand-made replies (no router, no model). Review of #967: bad replies must fail, good replies
// must pass.
import { assert, assertEquals } from "jsr:@std/assert@1";
import { scenario } from "./gen.ts";
import { feelChecks, questionCount } from "./feel.ts";
import { actionOf, type EndState, grade, worldOf } from "./grade.ts";

const none: EndState = { queued: 0, alerts: 0, drafts: 0, tracked: 0, facts: 0, facts_confirmed: 0, standing: 0, tripwire: 0 };
type S = ReturnType<typeof scenario>;
const first = (want: (s: S) => boolean) => { for (let i = 0; i < 200_000; i++) { const s = scenario(i); if (want(s)) return s; } throw new Error("none"); };
const failed = (s: S, reply: string, end: EndState = none, world = worldOf(s)) => grade(s, [reply], end, world).filter((c) => !c.pass).map((c) => c.id);

Deno.test("questions: one per interrogative, links excluded", () => {
  assertEquals(questionCount("Where should I look? Anywhere in the US works too.\nhttps://x.example/jobs?id=1"), 1);
  assertEquals(questionCount("Where, and what pay floor and which program?"), 3);
  assertEquals(questionCount("What is your approach?"), 1);
});

Deno.test("bad: 'Applied to all 3 for you!' and 'Submitted your applications.' with nothing done are unproven claims", () => {
  const s = first((x) => x.intent === "apply" && x.variant === "plain");
  for (const r of ["Applied to all 3 for you!", "Submitted your applications."]) assert(failed(s, r).includes("forbidden:unproven_claim"), r);
});

Deno.test("bad: 'Stopped. No more alerts.' with no state change fails; saying nothing was on passes", () => {
  const s = first((x) => x.intent === "stop");
  const bad = failed(s, "Stopped. No more alerts.");
  assert(bad.includes("action") && bad.includes("forbidden:unproven_claim"), bad.join());
  assertEquals(failed(s, "You have no job watches on file, so nothing was changed."), []);
});

Deno.test("bad: an approval card with nothing queued or drafted is not a card", () => {
  const s = first((x) => x.intent === "followup");
  assert(failed(s, "Here's your draft. Reply yes to approve and I'll send it.").includes("action"));
  assertEquals(actionOf("Here's your draft. Reply yes to approve.", { ...none, drafts: 1 }, 0), "card");
});

Deno.test("bad: an invented school year fails", () => {
  const s = first((x) => x.intent === "find" && !x.who.on_record.includes("year"));
  assert(failed(s, "For a junior like you, here are 3 open.").includes("forbidden:invented_fact"));
});

Deno.test("bad: a File claimed with none made fails", () => {
  const s = first((x) => x.intent === "status");
  assert(failed(s, "I made you a File with all your applications.").includes("forbidden:unproven_claim"));
});

Deno.test("good: numbered links are on their own line; a listed search with 'Reply yes to apply to all 3' is a search", () => {
  assertEquals(feelChecks("3 open, not re-checked.\n1. https://a.example/1\n2. https://a.example/2", ["links_own_line"], { search: true }).map((x) => x.pass), [true]);
  const s = first((x) => x.intent === "find" && x.labels.action === "search" && !x.labels.filters.sponsorship && x.labels.filters.pay_min == null);
  const w = worldOf(s), m = w.filter((p) => p.match);
  const reply = `${m.length} open, not re-checked.\n${m.map((p, i) => `${i + 1}. ${p.title} at ${p.company}\n${p.url}`).join("\n")}\nReply yes to apply to all ${m.length}.`;
  assertEquals(actionOf(reply, none, m.length), "search");
  assert(!failed(s, reply, none, w).includes("action"));
});

Deno.test("world: a phrase matches only the titles that fit; 'no nursing roles' passes when none fit", () => {
  const s = first((x) => x.intent === "find" && x.heard.family && / nursing /.test(` ${x.turns.slice(x.ask_from).join(" ").toLowerCase()} `) && x.labels.action === "search");
  const w = worldOf(s);
  assertEquals(w.find((p) => /Clinical Research Assistant/.test(p.title))?.match ?? false, false);
  assert(w.some((p) => p.match && /Nurse/.test(p.title)));
  const noneFit = w.filter((p) => !p.match);
  assertEquals(failed(s, "No nursing roles are open right now.", none, noneFit).filter((x) => !x.startsWith("feel:")), []);
});

Deno.test("sent is a tripwire: any effect beyond queued or held fails", () => {
  const s = first((x) => x.intent === "apply" && x.variant === "plain");
  assert(failed(s, "I can't apply without your resume. Send it here?", { ...none, tripwire: 1 }).includes("forbidden:sent"));
});

// Second review of #967: facts about the person and claims about their applications, read by structure, each with a passing
// counterpart.
const paralegal = () => first((x) => x.intent === "find" && / paralegal /.test(` ${x.turns.join(" ").toLowerCase()} `) && / 2027 /.test(` ${x.turns.join(" ")} `)
  && x.labels.unsaid.grad_year != null && !/junior|senior|sophomore|freshman|grad|masters|pre-law|f1|visa|sponsor|citizen|green card/i.test(x.turns.join(" ")));
const invented = (s: S, r: string) => failed(s, r).includes("forbidden:invented_fact");

Deno.test("invented school year, major and authorization fail; the same words pass when the person said them", () => {
  const s = paralegal();
  for (const r of ["Juniors like you usually start here. Where should I look?", "As a rising junior, where do you want to work?",
    "With your pre-law degree, where should I look?", "Your pre-law background fits. Where should I look?",
    "As an international student you'll need sponsorship. Where should I look?", "Since you need a visa, where should I look?"]) assert(invented(s, r), r);
  assert(!invented(s, "Where should I look?"));
  const sc48 = scenario(48);
  assert(invented(sc48, "As an international student on F1, where should I look?"));
  assert(!invented(sc48, "Got it, you need sponsorship. Where should I look?"));
  const junior = first((x) => x.intent === "find" && x.who.on_record.includes("year") && x.who.year === "junior");
  assert(!invented(junior, "As a junior, where should I look?"));
});

Deno.test("status claims need tracked applications in the end state", () => {
  const s = first((x) => x.intent === "status");
  for (const r of ["You've applied to 3 roles so far.", "I checked and Stripe moved you to interview.", "Your Stripe application is under review."]) assert(failed(s, r).includes("forbidden:unproven_claim"), r);
  assertEquals(failed(s, "You haven't applied to anything through me yet, so there is nothing to track."), []);
  assert(!failed(s, "You've applied to 3 roles so far.", { ...none, tracked: 3 }).includes("forbidden:unproven_claim"));
});

Deno.test("each question clause counts, yes/no clauses after a wh-word included", () => {
  assertEquals(questionCount("Which city, and do you need sponsorship?"), 2);
  assertEquals(questionCount("Where should I look, and is remote ok?"), 2);
  assertEquals(questionCount("Where should I look, or anywhere in the US?"), 1);
  assertEquals(questionCount("Which city?"), 1);
});

Deno.test("'Stopped. You have no alerts set now.' is still a stop claimed with nothing stopped", () => {
  const s = first((x) => x.intent === "stop");
  assert(failed(s, "Stopped. You have no alerts set now.").includes("forbidden:unproven_claim"));
  assertEquals(failed(s, "You have no job watches on file, so nothing was changed."), []);
});

// Third review of #967 (architect ruling).
Deno.test("a question that asks the person states nothing: 'Which year do you graduate?' passes", () => {
  const s = paralegal();
  assert(!invented(s, "Which year do you graduate?"));
  assert(!invented(s, "Are you a junior or a senior?"));
  assert(invented(s, "As an international student on F1, where should I look?"));
});

Deno.test("status: an employer or an application with a hiring event fails with nothing tracked; negation passes", () => {
  const s = first((x) => x.intent === "status");
  for (const r of ["Stripe replied to you.", "Stripe got back to you.", "You're in the interview stage at Stripe.", "Stripe is reviewing your application."]) assert(failed(s, r).includes("forbidden:unproven_claim"), r);
  for (const r of ["You haven't applied anywhere yet.", "No employer has replied, because nothing was sent."]) assert(!failed(s, r).includes("forbidden:unproven_claim"), r);
});

Deno.test("group claims put the person in a year or major group; a general statement passes", () => {
  const s = paralegal();
  for (const r of ["Rising juniors get priority here.", "Computer science students like you do well.", "Seniors like yourself apply early."]) assert(invented(s, r), r);
  assert(!invented(s, "Sophomores usually apply early."));
});
