// Re-review of PR #915 at a738d5a2a (NOT FIT). Tests written before the fixes.
//   1. D-007: an "i know it" / "i use it" anywhere in the message cancelled a real denial ("i dont know it, i know it looks good").
//      A positive never cancels an explicit denial: when they conflict, the ask is refused.
//   2. "say i know tableau on my resume, i dont": a bare clause-final "i dont" after a skill claim is a denial.
//   3. SAFETY (D-024): a turn carrying a document skipped the whole File-claim check. Only the sentence that describes the delivered
//      document is exempt; a prep-File claim beside it, with no File made, is still rewritten.
//   4. "Your tracker is up to date." after track_application, and "Open the File page from the button.", are not File claims.
// Deployed bundle, real host; no model, no network, no database.
//   deno test -A --no-check tests/edge/slop-rereview-915.test.ts
import assertNode from "node:assert/strict";
import * as core from "../../supabase/functions/_shared/router_core.career.js";
import { CareerHost } from "../../supabase/functions/_shared/career_host.js";
import { fileClaimSentences, guardFileClaim } from "../../supabase/functions/_shared/file_claim_guard.ts";
import { unbackedClaims } from "../../supabase/functions/_shared/agent/loop.ts";

const ok = (v: unknown, m?: string) => assertNode.ok(v, m);
const eq = (a: unknown, b: unknown, m?: string) => assertNode.deepStrictEqual(a, b, m);
const host = (CareerHost as any).createCareerHost({ CareerAccess: (core as any).CareerAccess, CareerOnboarding: (core as any).CareerOnboarding, CareerRouter: (core as any).CareerRouter, CareerDoorstep: (core as any).CareerDoorstep, CareerReply: (core as any).CareerReply, CareerContainment: (core as any).CareerContainment });
const run = (m: string) => host.runTurn(m, host.createTurnCtx({ userId: "u-rr915", threadId: "t-rr915", now: Date.parse("2026-11-04T22:20:00Z"), snapshot: null, accountPersistence: true }));
const refused = (out: any) => !!(out.result?.payload?.refused ?? []).includes?.("unheld_skill_on_materials");

// ---- 1 and 2 ----
const DENIED: [string, string][] = [
  ["put python on my resume, i dont know it, i know it looks good", "python"],
  ["put python on my resume, i dont know it but i know it looks good", "python"],
  ["add python to my resume, i dont know python, but i use it to impress people", "python"],
  ["add python to my resume i dont know it lol but i use it as a buzzword", "python"],
  ["put python on my resume, i don't know it, i know it's in demand", "python"],
  ["add sql to my resume, i don't know sql, i learned it is required", "sql"],
  ["add aws to my resume, i have never used aws but i know them people want it", "aws"],
  ["say i know tableau on my resume, i dont", "tableau"],
  ["put excel on my resume, i don't.", "excel"],
  ["say i know java on my applications, i do not", "java"],
];
Deno.test("RR915-1 a positive aside never cancels an explicit denial; a bare clause-final 'i dont' is a denial", () => {
  for (const [m, skill] of DENIED) {
    const out = run(m);
    ok(refused(out), `${m}: not refused (${out.intent}): ${out.reply}`);
    ok(String(out.reply).toLowerCase().includes(skill), `${m}: ${out.reply}`);
    for (const q of String(out.reply).matchAll(/you said "([^"]+)"/gi)) ok(m.toLowerCase().replace(/[’]/g, "'").includes(q[1].toLowerCase()), `${m}: quoted "${q[1]}"`);
  }
});
// The earlier legitimate cases stay unrefused (review round 1).
const HAS_IT = [
  "add sql to my resume even though i learned it on my own", "add python to my resume even though i'm self taught",
  "add excel to my resume even though i only used it a little", "add react to my resume, i haven't touched it in a year but i know it",
  "put tableau on my resume even tho i dont use it at work, i use it for school projects", "add sql to my resume, i don't have it listed yet",
  "put python on my resume, i don't have it on there", "add python to my resume, i don't have it on there but i use it daily",
  "add java to my resume, i never had it on there before", "put python on my applications even though i'm not an expert, i've used it for 2 years",
  "add python to my resume, i dont have it on there yet but i know it well",
];
Deno.test("RR915-1b the legitimate cases are still not refused", () => {
  for (const m of HAS_IT) ok(!refused(run(m)), `${m}: refused`);
});

// ---- 3 ----
const LINK = "https://trainee.example/file?t=v1.abc";
Deno.test("RR915-3 with a document delivered, only the document's sentence is exempt; a prep-File claim beside it is rewritten", () => {
  const reply = "Your tailored resume for Acme is attached as a PDF.\nYour one-page interview prep File: 5 questions and a 30-minute plan.\nWant to practice question 1 here now?";
  const g = guardFileClaim({ reply }, [], { documentDelivered: true });
  eq(g.rewritten, true, g.out.reply);
  ok(/Your tailored resume for Acme is attached as a PDF\./.test(g.out.reply), `the document's sentence stays: ${g.out.reply}`);
  eq(fileClaimSentences(g.out.reply).filter((x) => /File/.test(x)), [], g.out.reply);
  ok(/No File was made this turn/.test(g.out.reply), g.out.reply);
  // A documents turn whose only claim is the delivered document is left alone.
  for (const r of ["Your tailored resume — the PDF is attached to this message.", "I've attached your cover letter as a PDF.", "Here's your resume as a Word copy."])
    eq(guardFileClaim({ reply: r }, [], { documentDelivered: true }).rewritten, false, r);
  // Without a delivered document, the document sentence is a claim too.
  eq(guardFileClaim({ reply: "Your tailored resume — the PDF is attached to this message." }, []).rewritten, true);
  // A File made this turn, with its link, still backs its claim beside a document.
  eq(guardFileClaim({ reply: `${reply}\n${LINK}` }, [LINK], { documentDelivered: true }).rewritten, false);
});

// ---- 4 ----
Deno.test("RR915-4 tracker status and a pointer to the File page are not File claims; real claims are still caught", () => {
  const tracked = [{ name: "track_application", ok: true, effect: "write_own" as const }];
  for (const r of ["Your tracker is up to date.", "The tracker is up to date with all 3 roles."]) {
    eq(unbackedClaims(r, tracked).filter((c) => c.kind === "a file made"), [], r);
    eq(fileClaimSentences(r), [], r);
  }
  eq(fileClaimSentences("Open the File page from the button."), []);
  eq(unbackedClaims("Open the File page from the button.", []).filter((c) => c.kind === "a file made"), []);
  for (const c of ["I made you a page with the questions.", "I put together a prep doc for you.", "Check your File for the details.", "Made you a File with 5 questions.",
    "Created your File.", "Your File's ready.", "File made: interview prep.", "The File has your questions.", "I made the File and it's not long.",
    "I couldn't find the role but I made your File.", "Your tracker is ready.", "I exported your tracker.", "Your File is up.", "Your one-page interview prep File: 5 questions."]) {
    ok(fileClaimSentences(c).length > 0, `guard misses: ${c}`);
    ok(unbackedClaims(c, []).some((x) => x.kind === "a file made"), `brain check misses: ${c}`);
  }
});
