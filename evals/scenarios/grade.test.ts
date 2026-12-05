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
