// Review of PR #915 (slop fixes), NOT FIT findings. Each block pins one finding; tests written before the fixes.
//   1. D-007: the unheld-skill refusal fired on "even though i ..." / "i don't have ..." whatever followed, refusing skills the
//      person has and telling them "you've said this one isn't". Only an explicit denial of knowing or having the skill refuses.
//   2. D-024: the File-claim guard missed many claims, and a negation anywhere in the sentence cleared it. One detector now
//      (agent/loop.ts, clause-scoped negation) serves both the brain's check and code's guard.
//   3. The reply writer's output is checked for File claims too (career_reply_writer.ts factCheck).
//   4. Effort put "into my applications" is a status ask, not an edit of the applications.
//   5. "final round plan", "game plan", "quick plan" Files for an interview are still the interview prep File.
//   6. "software engineer roles in Boston not New York": the place taken back is never a role word.
// Deployed bundle, real host; scripted model only; no network, no database.
//   deno test -A --no-check tests/edge/slop-review-915.test.ts
import assertNode from "node:assert/strict";
import * as core from "../../supabase/functions/_shared/router_core.career.js";
import { CareerHost } from "../../supabase/functions/_shared/career_host.js";
import { fileClaimSentences, guardFileClaim } from "../../supabase/functions/_shared/file_claim_guard.ts";
import { unbackedClaims } from "../../supabase/functions/_shared/agent/loop.ts";
import { factCheck, factsForTurn, writeReply } from "../../supabase/functions/_shared/career_reply_writer.ts";
import { searchTextOf } from "../../supabase/functions/_shared/posting_constraints.ts";

const ok = (v: unknown, m?: string) => assertNode.ok(v, m);
const eq = (a: unknown, b: unknown, m?: string) => assertNode.deepStrictEqual(a, b, m);
const host = (CareerHost as any).createCareerHost({ CareerAccess: (core as any).CareerAccess, CareerOnboarding: (core as any).CareerOnboarding, CareerRouter: (core as any).CareerRouter, CareerDoorstep: (core as any).CareerDoorstep, CareerReply: (core as any).CareerReply, CareerContainment: (core as any).CareerContainment });
const fresh = () => host.createTurnCtx({ userId: "u-r915", threadId: "t-r915", now: Date.parse("2026-11-04T22:20:00Z"), snapshot: null, accountPersistence: true });
const run = (m: string) => host.runTurn(m, fresh());
const refusedSkill = (out: any) => !!(out.result?.payload?.refused ?? []).includes?.("unheld_skill_on_materials");

// ---- 1. D-007 ----
const HAS_IT = [
  "add sql to my resume even though i learned it on my own",
  "add python to my resume even though i'm self taught",
  "add excel to my resume even though i only used it a little",
  "add react to my resume, i haven't touched it in a year but i know it",
  "put tableau on my resume even tho i dont use it at work, i use it for school projects",
  "add sql to my resume, i don't have it listed yet",
  "put python on my resume, i don't have it on there",
  "add python to my resume, i don't have it on there but i use it daily",
  "add java to my resume, i never had it on there before",
  "put python on my applications even though i'm not an expert, i've used it for 2 years",
];
Deno.test("R915-1a a skill the person has (self-taught, rusty, not listed yet, not an expert) is never refused, never 'you said it isn't'", () => {
  for (const m of HAS_IT) {
    const out = run(m);
    ok(!refusedSkill(out), `${m}: refused: ${out.reply}`);
    ok(!/you've said this one isn't|I won't put/i.test(String(out.reply)), `${m}: ${out.reply}`);
    ok(!/^tracking_status$/.test(String(out.intent)), `${m}: ${out.intent}`);
  }
});
// Architect ruling on #929 (D-007, three outcomes): a message that carries a denial-ish token ("i don't have it listed", "i never
// had it on there") gets one question ("Do you know X?") instead of the resume flow; only a message with no such token reaches it.
const DENIAL_TOKEN = /\b(?:i\s+(?:do\s*n[o']?t|dont|don't|do not)|never|not really|haven'?t|have not)\b/;
Deno.test("R915-1b these reach the resume flow (no denial token) or get one question (a denial token); never a refusal", () => {
  const resumeFlow = run("add python to my resume").intent;
  for (const m of HAS_IT.filter((x) => /resume/.test(x))) {
    const out = run(m);
    if (DENIAL_TOKEN.test(m)) ok(/^Do you know /.test(String(out.reply)) && !refusedSkill(out), `${m}: ${out.reply}`);
    else eq(out.intent, resumeFlow, m);
  }
});
// [message, the words it must quote]
const DENIED: [string, string][] = [
  ["put that i know python and tableau on my applications even tho i dont rly know it", "python and tableau"],
  ["put that i know python and tableau on my applications even tho i dont rly", "python and tableau"],
  ["add python to my resume, i dont actually know python", "python"],
  ["add sql to my resume, i've never used sql", "sql"],
  ["put react on my cv even though i don't know react", "react"],
  ["list excel on my applications, i have never used excel", "excel"],
  ["add aws to my resume even tho i dont have any aws experience", "aws"],
];
Deno.test("R915-1c an explicit denial of knowing or having the skill is refused, quoting only what they said", () => {
  for (const [m, skill] of DENIED) {
    const out = run(m);
    ok(refusedSkill(out), `${m}: not refused (${out.intent}): ${out.reply}`);
    const r = String(out.reply);
    ok(r.toLowerCase().includes(skill), `${m}: names ${skill}: ${r}`);
    ok(!/you've said this one isn't/.test(r), `${m}: no paraphrase: ${r}`);
    // What is quoted as theirs is their own words.
    for (const q of r.matchAll(/you said "([^"]+)"/gi)) ok(m.toLowerCase().includes(q[1].toLowerCase()), `${m}: quoted "${q[1]}" is not what they said`);
    ok(/you said "/i.test(r), `${m}: quotes them: ${r}`);
  }
});
Deno.test("R915-1d no garbled object: 'mark that i dont have a car on my applications' is not 'I won't put i dont have a car'", () => {
  for (const m of ["mark that i dont have a car on my applications", "put that i don't have a car on my applications", "add that i don't need sponsorship to my applications"]) {
    const r = String(run(m).reply);
    ok(!/I won't put i\b|I won't put that i\b/i.test(r), `${m}: ${r}`);
    ok(!refusedSkill(run(m)), `${m}: a fact about them, not a denied skill`);
  }
});

// ---- 2. D-024: one detector ----
const CLAIMS = [
  "I made you a page with the questions.", "I put together a prep doc for you.", "Check your File for the details.", "Made you a File with 5 questions.",
  "Created your File.", "Your File's ready.", "File made: interview prep.", "The File has your questions.",
  "I made the File and it's not long.", "I couldn't find the role but I made your File.",
  "Your one-page interview prep File: 5 questions and a 30-minute plan.", "Here's your File with the weekly plan.", "The full plan is in the File.",
];
const HONEST = [
  "No File was made.", "I'll put it in a File if you want.", "I can't make a weekly plan File here.", "Want me to make a File with that plan?",
  "I didn't make the File yet.", "Here are 5 practice questions, as text. No File was made.", "Stripe has no company file yet.",
  "Not on file, so nothing about them is assumed: the company.",
  "Your interview prep: 5 questions and a 30-minute plan.\n\nI couldn't make the File page itself (File links aren't set up on this service yet), so no File was created.",
];
Deno.test("R915-2a code's guard and the brain's check read the same File claims, negation scoped to the claim's own clause", () => {
  for (const c of CLAIMS) {
    ok(fileClaimSentences(c).length > 0, `guard misses: ${c}`);
    ok(unbackedClaims(c, []).some((x) => x.kind === "a file made"), `brain check misses: ${c}`);
    const g = guardFileClaim({ reply: c }, []);
    eq(g.rewritten, true, c);
    eq(fileClaimSentences(g.out.reply).length, 0, `still claims after rewrite: ${g.out.reply}`);
    ok(/No File was made this turn/.test(g.out.reply), g.out.reply);
  }
});
Deno.test("R915-2b no false positives: honest replies, offers, refusals, and a truthful reply carrying this turn's link", () => {
  for (const h of HONEST) { eq(fileClaimSentences(h), [], h); eq(guardFileClaim({ reply: h }, []).rewritten, false, h); }
  const link = "https://trainee.example/file?t=v1.abc";
  for (const c of CLAIMS) eq(guardFileClaim({ reply: `${c}\n${link}` }, [link]).rewritten, false, `${c} with its link`);
});

// ---- 3. the reply writer ----
const said = "Here are 5 practice questions, as text. No File was made.\n1. Tell me about yourself.";
Deno.test("R915-3a the writer's check refuses a written reply that claims a File the turn did not make", () => {
  const facts = factsForTurn({ reply: said, intent: "prep_brief", resultStatus: "awaiting_user" });
  for (const w of ["I made you a File with 5 practice questions.", "Your File's ready with 5 practice questions.", "Check your File for the 5 practice questions."])
    ok(factCheck(w, facts, "give me 5 practice questions").some((x) => /File/.test(x)), `not refused: ${w}`);
  eq(factCheck("Here are 5 practice questions, as text. No File was made.", facts, "give me 5 practice questions").filter((x) => /File/.test(x)), []);
});
Deno.test("R915-3b writeReply falls back when the model claims a File; a File code made (its link in the facts) may be named", async () => {
  const model = (t: string) => async () => ({ content: [{ type: "text", text: t }], stop_reason: "end_turn" });
  const w = await writeReply({ on: true, message: "give me 5 practice questions", facts: factsForTurn({ reply: said, intent: "prep_brief", resultStatus: "awaiting_user" }), model: model("I made you a File with 5 practice questions.") });
  ok(w.source !== "model" && !/made you a File/.test(w.text), `served: ${w.text}`);
  const link = "https://trainee.example/file?t=v1.abc";
  const made = `Your one-page interview prep File: 5 questions and a 30-minute plan.\n${link}`;
  const f2 = factsForTurn({ reply: made, intent: "prep_brief", resultStatus: "prepared" });
  eq(factCheck(`Your interview prep File has 5 questions and a 30-minute plan.\n${link}`, f2, "make me an interview prep file").filter((x) => /File/.test(x)), []);
});

// ---- 4. effort into the applications is a status ask ----
Deno.test("R915-4 'i put 3 hours into my applications, where do they stand' stays a status read", () => {
  for (const m of ["i put 3 hours into my applications today, where do they stand", "i put a lot of work in to my applications, whats the status", "i put everything into my applications, did anyone reply?"])
    eq(run(m).intent, "tracking_status", m);
});

// ---- 5. plan-named prep Files ----
Deno.test("R915-5 a final round / game / quick plan File for an interview is still the interview prep File", () => {
  for (const m of ["make me a final round plan file for my interview", "give me a game plan doc for my interview", "make me a quick plan file for my interview at meta"]) {
    const out = run(m);
    eq(out.intent, "prep_brief", `${m}: ${out.intent} / ${out.reply}`);
    ok(out.result?.file, `${m}: a prep File rides the turn`);
  }
});

// ---- 6. a place taken back is not a role word ----
Deno.test("R915-6 'in Boston not New York' searches Boston, and york is not in the role", () => {
  for (const [m, role, place] of [["software engineer roles in Boston not New York", "software engineer", "boston"], ["data analyst jobs in Austin, not Dallas", "data analyst", "austin"], ["nurse jobs in Chicago instead of Denver", "nurse", "chicago"]] as const) {
    const st = searchTextOf(m);
    eq([st.role, String(st.place).toLowerCase()], [role, place], m);
  }
});
