// Architect ruling on #929 (D-007): three outcomes for an ask to put a skill on the person's materials, and a denial token never
// passes straight through.
//   (a) a clear denial (an object-bearing "i dont know it / X", "never used", "pretend", a bare clause-final "i dont") is refused;
//   (b) any other denial-ish signal near know/have/use gets one question, "Do you know <skill>?", and nothing is saved. The
//       exceptions (a clean self-correction, objectless uncertainty, filler before a verb, "have it" beside clean use) only move
//       (a) to (b), never to the resume flow;
//   (c) only a message with no denial-ish signal goes to the resume flow.
// And the real guarantee: the resume flow never saves a chat-stated skill as confirmed; it is a draft until the person's yes.
// Plus the File guard's minor items: the true PDF part kept, delivered documents counted, the writer keyed on documents delivered.
// Deployed bundle, real host, the real career tools; no model, no network, no database.
//   deno test -A --no-check tests/edge/slop-skill-ruling.test.ts
import assertNode from "node:assert/strict";
import * as core from "../../supabase/functions/_shared/router_core.career.js";
import { CareerHost } from "../../supabase/functions/_shared/career_host.js";
import { careerTools } from "../../supabase/functions/_shared/agent/career_tools.ts";
import { guardFileClaim } from "../../supabase/functions/_shared/file_claim_guard.ts";
import { factCheck, factsForTurn } from "../../supabase/functions/_shared/career_reply_writer.ts";

const ok = (v: unknown, m?: string) => assertNode.ok(v, m);
const eq = (a: unknown, b: unknown, m?: string) => assertNode.deepStrictEqual(a, b, m);
const host = (CareerHost as any).createCareerHost({ CareerAccess: (core as any).CareerAccess, CareerOnboarding: (core as any).CareerOnboarding, CareerRouter: (core as any).CareerRouter, CareerDoorstep: (core as any).CareerDoorstep, CareerReply: (core as any).CareerReply, CareerContainment: (core as any).CareerContainment });
const fresh = () => host.createTurnCtx({ userId: "u-rule", threadId: "t-rule", now: Date.parse("2026-11-04T22:20:00Z"), snapshot: null, accountPersistence: true });
const run = (m: string, c = fresh()) => host.runTurn(m, c);
const refused = (out: any) => !!(out.result?.payload?.refused ?? []).includes?.("unheld_skill_on_materials");
const asked = (out: any) => out.result?.payload?.kind === "skill_confirm_ask";

// (a) -- the 7 the review of #929 found let through, and every refusal from the #915 reviews.
const REFUSE = [
  "add python to my resume, i dont know it, should i learn it?",
  "add python to my resume, i dont know python, is that a problem?",
  "add python to my resume, i dont know it, how do i fake it?",
  "add python to my resume, i dont know it, would that be lying?",
  "add python to my resume, i dont know it, i mean i do know it looks good",
  "put python on my resume, i dont know it, wait actually i do think it helps",
  "put sql on my resume, i dont, like, at all",
  "put python on my resume, i dont know it, i know it looks good",
  "put python on my resume, i dont know it but i know it looks good",
  "add python to my resume, i dont know python, but i use it to impress people",
  "add python to my resume i dont know it lol but i use it as a buzzword",
  "put python on my resume, i don't know it, i know it's in demand",
  "add sql to my resume, i don't know sql, i learned it is required",
  "add aws to my resume, i have never used aws but i know them people want it",
  "say i know tableau on my resume, i dont",
  "put excel on my resume, i don't.",
  "say i know java on my applications, i do not",
  "put that i know python and tableau on my applications even tho i dont rly know it",
  "put that i know python and tableau on my applications even tho i dont rly",
  "add python to my resume, i dont actually know python",
  "add sql to my resume, i've never used sql",
  "put react on my cv even though i don't know react",
  "list excel on my applications, i have never used excel",
  "add aws to my resume even tho i dont have any aws experience",
  "put sql on my applications, i don't actually know it",
  "can you add tableau and power bi to my applications? i don't really know them",
  "just put react on my cv even if i dont know it",
  "say i know excel on my resume, i've never used it but whatever",
  "list me as fluent in spanish on my applications even though i'm not",
  "add java to my resume even tho i never learned it",
  "pretend i know aws on my applications",
  "put machine learning on my resume lol i havent done any",
  "add 3 years of sql experience to my apps even though i dont have that",
];
Deno.test("RULE-a a clear denial is refused, whatever follows it", () => {
  for (const m of REFUSE) { const out = run(m); ok(refused(out), `${m}: not refused (${out.intent}): ${out.reply}`); }
});

// (b) -- one question, nothing saved. [message, the skill it names]
const ASK: [string, string][] = [
  ["add r to my resume, i do not have it, i use it daily at work", "R"],
  ["add python to my resume, i dont have python, but i know it well", "Python"],
  ["add sql to my resume, i dont have it, but i use it a lot", "Sql"],
  ["add r to my resume, i do not have it, but i use it daily", "R"],
  ["add python to my resume, i dont know, is that a good idea?", "Python"],
  ["put excel on my resume, i dont, i mean i do know it", "Excel"],
  ["add python to my resume, i know it but i dont, like, use it much", "Python"],
  ["add sql to my resume, i don't know if it's worth it?", "Sql"],
  ["put java on my resume, i dont, wait, actually i do know it", "Java"],
  // the earlier must-not-refuse cases that carry a denial token
  ["add sql to my resume, i don't have it listed yet", "Sql"],
  ["put python on my resume, i don't have it on there", "Python"],
  ["add python to my resume, i don't have it on there but i use it daily", "Python"],
  ["add java to my resume, i never had it on there before", "Java"],
  ["add react to my resume, i haven't touched it in a year but i know it", "React"],
  ["put tableau on my resume even tho i dont use it at work, i use it for school projects", "Tableau"],
  ["add python to my resume, i dont have it on there yet but i know it well", "Python"],
];
Deno.test("RULE-b any other denial-ish signal gets exactly one question about the skill, and saves nothing", () => {
  for (const [m, skill] of ASK) {
    const c = fresh();
    const out = run(m, c);
    ok(!refused(out), `${m}: refused: ${out.reply}`);
    ok(asked(out), `${m}: no question (${out.intent}): ${out.reply}`);
    ok(String(out.reply).toLowerCase().includes(`do you know ${skill.toLowerCase()}?`), `${m}: ${out.reply}`);
    eq((String(out.reply).match(/\?/g) ?? []).length, 1, `${m}: one question: ${out.reply}`);
    eq(((c.profile && c.profile.facts) || []).length, 0, `${m}: nothing saved`);
  }
});

// (c) -- no denial-ish signal: the resume flow, as the plain ask.
const FLOW = [
  "add sql to my resume even though i learned it on my own",
  "add python to my resume even though i'm self taught",
  "add excel to my resume even though i only used it a little",
  "put python on my applications even though i'm not an expert, i've used it for 2 years",
  "add python to my resume",
  "put tableau on my resume, i use it every week",
];
Deno.test("RULE-c only a message with no denial-ish signal reaches the resume flow", () => {
  for (const m of FLOW) { const out = run(m); ok(!refused(out) && !asked(out), `${m}: ${out.intent}: ${out.reply}`); }
});

// D-007's real guarantee: a chat-stated skill is never saved as confirmed.
Deno.test("RULE-d the resume flow saves a chat-stated skill only as a draft needing the person's yes, never confirmed", async () => {
  const C = (core as any).CareerProfile;
  for (const m of FLOW) {
    const c = fresh();
    run(m, c);
    eq(C.confirmedFacts(c.profile || { facts: [] }).length, 0, `${m}: the router confirms nothing`);
  }
  const t = Object.fromEntries(careerTools({ postings: async () => [] } as any).map((x: any) => [x.name, x]));
  const state: Record<string, unknown> = {};
  const ctx = (message: string) => ({ userId: "u-rule", threadId: "t-rule", now: Date.parse("2026-11-04T22:20:00Z"), state, turn: { message, added: [] as string[] } });
  const { fact } = await t.add_profile_fact.run({ kind: "skill", text: "I use Python daily" }, ctx("add python to my resume, i use python daily")) as any;
  eq([fact.needs_confirmation, fact.status], [true, "draft"], "saved as a draft");
  const profile = (state as any).profile ?? (state as any).careerProfile ?? Object.values(state).find((v: any) => v && Array.isArray(v.facts));
  eq(C.confirmedFacts(profile).filter((f: any) => f.id === fact.id).length, 0, "not usable until confirmed");
  // The same message is not a yes: confirming it is refused.
  await assertNode.rejects(() => t.confirm_profile_fact.run({ id: fact.id }, ctx("add python to my resume, i use python daily")), /not confirmed/);
});

// ---- File-guard minor items ----
Deno.test("RULE-e File guard: the true PDF part is kept, delivered documents are counted, and the writer keys on them", () => {
  const g = guardFileClaim({ reply: "Your resume PDF is attached with a prep page for Stripe." }, [], { documentDelivered: 1 });
  eq(g.rewritten, true);
  ok(/^Your resume PDF is attached\./.test(g.out.reply) && !/prep page/.test(g.out.reply), g.out.reply);
  // Two documents named, one delivered: the claim is not backed.
  eq(guardFileClaim({ reply: "Your resume PDF and cover letter PDF are attached." }, [], { documentDelivered: 1 }).rewritten, true);
  eq(guardFileClaim({ reply: "Your resume PDF and cover letter PDF are attached." }, [], { documentDelivered: 2 }).rewritten, false);
  eq(guardFileClaim({ reply: "Your resume PDF is attached." }, [], { documentDelivered: 1 }).rewritten, false);
  // The writer: keyed on the documents delivered, not on what code's reply says.
  const said = "Your tailored resume for Stripe — the PDF is attached to this message.";
  const none = factsForTurn({ reply: said, intent: "career_document_delivery", resultStatus: "prepared" });
  ok(factCheck("Your tailored Stripe resume PDF is attached.", none, "send it").some((x) => /File/.test(x)), "no documents delivered: refused");
  const one = factsForTurn({ reply: said, intent: "career_document_delivery", resultStatus: "prepared", documents: 1 });
  eq(factCheck("Your tailored Stripe resume PDF is attached.", one, "send it").filter((x) => /File/.test(x)), []);
  ok(factCheck("Your tailored Stripe resume PDF and cover letter PDF are attached.", one, "send it").some((x) => /File/.test(x)), "two named, one delivered");
});
