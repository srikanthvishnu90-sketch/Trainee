// SLOP-1 (internal slop test on the staged brain, S0017): an ask for a weekly plan File was answered by the router's interview
// prep File claim ("Your one-page interview prep File: 5 questions...") with no File created and no link, and with the wrong kind
// of content. Two rules (D-024: every action ends with proof, or the reply says it is unconfirmed):
//   1. A reply may say a File was made only when a File was made this turn, and then it carries that File's link.
//   2. An ask for a kind of File code cannot make is said plainly (router) or goes to the brain, which has create_file (staged).
// Runs the deployed bundle, the real host, the staged decision, the prep File step over a memory File store, and the agent loop's
// claim check. No network, no model (a scripted one), no database.
//   deno test -A --no-check tests/edge/slop-file-claim.test.ts
import assertNode from "node:assert/strict";
import * as core from "../../supabase/functions/_shared/router_core.career.js";
import { CareerHost } from "../../supabase/functions/_shared/career_host.js";
import { stagedDecision } from "../../supabase/functions/agent-chat/career_staged.ts";
import { prepFileTurn } from "../../supabase/functions/agent-chat/career_prep_file.ts";
import { createFileService, memoryFileStore } from "../../supabase/functions/_shared/file_service.ts";
import { fileClaimSentences, guardFileClaim } from "../../supabase/functions/_shared/file_claim_guard.ts";
import { unbackedClaims } from "../../supabase/functions/_shared/agent/loop.ts";

const ok = (v: unknown, m?: string) => assertNode.ok(v, m);
const eq = (a: unknown, b: unknown, m?: string) => assertNode.deepStrictEqual(a, b, m);
const U = "33333333-3333-4333-8333-333333333333";
const NOW = Date.parse("2026-11-04T22:20:00Z");
const ENV = { TRAINEE_FILE_LINK_SECRET: "file-link-secret-0123456789-abcdef", TRAINEE_FILE_BASE_URL: "https://trainee.example/file" } as Record<string, string | undefined>;
const env = (o: Record<string, string | undefined>) => ({ get: (k: string) => o[k] });
const host = (CareerHost as any).createCareerHost({ CareerAccess: (core as any).CareerAccess, CareerOnboarding: (core as any).CareerOnboarding, CareerRouter: (core as any).CareerRouter, CareerDoorstep: (core as any).CareerDoorstep, CareerReply: (core as any).CareerReply, CareerContainment: (core as any).CareerContainment });
const fresh = () => host.createTurnCtx({ userId: U, threadId: "t-slop1", now: NOW, snapshot: null, accountPersistence: true });

// Asks for a File of a kind the router's code does not build (a weekly plan, a schedule, a study plan, a roadmap...), several of
// them next to an interview, which is where the prep File claim used to take them.
const OTHER_KIND = [
  "can you make me a weekly plan file for my interview prep",
  "Make a weekly plan File for my job search, I have interviews coming up",
  "make me a weekly plan File",
  "pls build me a daily schedule file for interview week",
  "create a study plan page for my amazon interview",
  "could u put together a 4 week roadmap doc before my interviews",
  "give me a weekly checklist file for my interview prep",
  "generate a weekly calendar file for job hunting",
];
const CLAIM = /\b(?:your|the|this)\b[^.:\n]{0,50}\bFile\s*:|\bI(?:'ve| have)? (?:made|created|built)\b[^.\n]{0,40}\bFile\b|\bFile (?:is|are) (?:ready|attached|below)\b/i;

Deno.test("SLOP-1a an ask for another kind of File is never answered as an interview prep File, and claims no File", () => {
  for (const m of OTHER_KIND) {
    const out = host.runTurn(m, fresh());
    ok(!(out.result && out.result.file), `${m}: no prep File data rides the turn`);
    ok(!/interview prep File/i.test(String(out.reply)), `${m}: not answered as the interview prep File: ${out.reply}`);
    ok(!CLAIM.test(String(out.reply)) || /\b(?:no|not|n't|can't|cannot)\b/i.test(String(out.reply).split("\n")[0]), `${m}: no File is claimed: ${out.reply}`);
    eq(fileClaimSentences(String(out.reply)).length, 0, `${m}: the guard finds no claim of a made File: ${out.reply}`);
  }
});

Deno.test("SLOP-1b with an interview in it, the router says plainly that it cannot make that kind of File, and nothing was made", () => {
  for (const m of OTHER_KIND.filter((x) => /interview/i.test(x))) {
    const out = host.runTurn(m, fresh());
    eq(out.intent, "file_kind_unsupported", `${m}: ${out.intent} / ${out.reply}`);
    ok(/\bcan't make\b/.test(String(out.reply)), `${m}: said plainly: ${out.reply}`);
    ok(/Nothing was made or sent\./.test(String(out.reply)), `${m}: ${out.reply}`);
  }
});

Deno.test("SLOP-1c staged: an ask for a File code cannot make goes to the brain (which has create_file), never code's prep File", () => {
  const STAGED = env({ CAREER_BRAIN: "staged" });
  for (const m of OTHER_KIND) {
    const d = stagedDecision({ env: STAGED, message: m, ctx: fresh(), host, structured: false });
    eq(d.brain, true, `${m}: ${d.reason} (${d.intent})`);
    ok(d.intent !== "prep_brief", `${m}: ${d.intent}`);
  }
});

Deno.test("SLOP-1d the interview prep File itself still works: made with its link, or said not made", async () => {
  for (const m of ["Make a one-page interview prep File with five questions and a 30-minute plan", "make me an interview prep file with 3 questions", "Create an interview prep page with 8 questions and a 45 minute plan"]) {
    const out = host.runTurn(m, fresh());
    ok(out.result && out.result.file, `${m}: a prep File rides the turn`);
    const store = memoryFileStore();
    const pf = await prepFileTurn({ out, userId: U, files: createFileService({ store, env: env(ENV), now: () => NOW }) });
    eq(store.size(), 1, m);
    ok(pf && pf.link && pf.out.reply.includes(pf.link), `${m}: the made File's link is in the reply`);
    eq(guardFileClaim(pf!.out, [pf!.link!]).rewritten, false, `${m}: a backed claim stands`);
  }
});

// The code-level guard, on its own: a reply that names a File as made, with no File made this turn (or without its link), is rewritten.
const UNBACKED = [
  "Your one-page interview prep File: 5 questions and a 30-minute plan.\nIt holds 5 practice questions.\nWant to practice question 1 here now?",
  "Your weekly plan File: Monday apply, Tuesday network.",
  "I've made you a File with the plan.",
  "I created your interview prep File, it has 5 questions.",
  "Here's your File with the weekly plan.",
  "The File is ready: it has the questions and the plan.",
  "Done. Your File is attached below.",
  "The full plan is in the File.",
];
Deno.test("SLOP-1e the guard: a File named as made with no File made this turn is rewritten, and says no File was made", () => {
  for (const reply of UNBACKED) {
    ok(fileClaimSentences(reply).length > 0, `a claim is found: ${reply}`);
    const g = guardFileClaim({ reply, parts: [reply] }, []);
    eq(g.rewritten, true, reply);
    eq(fileClaimSentences(g.out.reply).length, 0, `no claim is left: ${g.out.reply}`);
    ok(/No File was made this turn/.test(g.out.reply), g.out.reply);
    ok(!(g.out.parts ?? []).some((p: string) => fileClaimSentences(p).length), "no part still claims it");
    // A link to some other File does not back the claim: only one made this turn, and it must be in the reply.
    eq(guardFileClaim({ reply }, ["https://trainee.example/file?t=v1.other"]).rewritten, true, reply);
  }
  const link = "https://trainee.example/file?t=v1.abc";
  eq(guardFileClaim({ reply: `${UNBACKED[0]}\n${link}` }, [link]).rewritten, false, "a claim with this turn's File link stands");
});

Deno.test("SLOP-1f the guard leaves honest replies alone (no File claimed, or a File said not made)", () => {
  for (const reply of [
    "I didn't make the File yet.\nA one-page File holds 1 to 10 questions.",
    "Here are 5 practice questions, as text. No File was made.",
    "Your interview prep: 5 questions and a 30-minute plan.\n\nI couldn't make the File page itself (File links aren't set up on this service yet), so no File was created.",
    "No applications on record yet, per your application tracker.",
    "Stripe has no company file yet.",
    "Not on file, so nothing about them is assumed: the company.",
    "Want me to make a File with that plan?",
    "If you say yes, I'll put the plan in a File.",
  ]) {
    eq(fileClaimSentences(reply), [], reply);
    eq(guardFileClaim({ reply }, []).rewritten, false, reply);
  }
});

Deno.test("SLOP-1g the brain's claim check reads the File-headline form too: no create_file this turn, the claim is unbacked", () => {
  for (const reply of ["Your one-page interview prep File: 5 questions and a 30-minute plan.", "Your weekly plan File: five blocks, one a day.", "Your study plan File: three weeks."]) {
    ok(unbackedClaims(reply, []).some((c) => c.kind === "a file made"), reply);
    eq(unbackedClaims(reply, [{ name: "create_file", ok: true, effect: "write_own" }]).length, 0, `${reply}: backed by create_file`);
  }
});
