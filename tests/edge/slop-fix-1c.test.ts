// Follow-up to #929 (merged as 0dacfa530). Tests written before the fixes.
//   1. D-007: DENIAL_SIGNAL missed casual denials ("i lowkey dont know it", "idk it", "zero experience", "i cant code in it"): they
//      reached the resume flow. Each now gets the question; a widened signal never refuses, except an explicit lie.
//   2. "Do you know <skill>?" is answerable: yes records the skill as the person stated it, as a draft needing the normal confirm;
//      no says it won't be added; never "Yes to what?". The skill keeps the person's casing or its canonical name (SQL, not Sql).
//   3. File guard: number words are counted against the documents delivered; a kept list reads "X and Y are attached".
// Deployed bundle, real host; no model, no network, no database.
//   deno test -A --no-check tests/edge/slop-fix-1c.test.ts
import assertNode from "node:assert/strict";
import * as core from "../../supabase/functions/_shared/router_core.career.js";
import { CareerHost } from "../../supabase/functions/_shared/career_host.js";
import { guardFileClaim } from "../../supabase/functions/_shared/file_claim_guard.ts";

const ok = (v: unknown, m?: string) => assertNode.ok(v, m);
const eq = (a: unknown, b: unknown, m?: string) => assertNode.deepStrictEqual(a, b, m);
const host = (CareerHost as any).createCareerHost({ CareerAccess: (core as any).CareerAccess, CareerOnboarding: (core as any).CareerOnboarding, CareerRouter: (core as any).CareerRouter, CareerDoorstep: (core as any).CareerDoorstep, CareerReply: (core as any).CareerReply, CareerContainment: (core as any).CareerContainment });
const NOW = Date.parse("2026-11-04T22:20:00Z");
const fresh = () => host.createTurnCtx({ userId: "u-1c", threadId: "t-1c", now: NOW, snapshot: null, accountPersistence: true });
const run = (m: string, c = fresh()) => host.runTurn(m, c);
const refused = (out: any) => !!(out.result?.payload?.refused ?? []).includes?.("unheld_skill_on_materials");
const asked = (out: any) => out.result?.payload?.kind === "skill_confirm_ask";
const P = (core as any).CareerProfile;

// ---- 1 ----
const ASK = [
  "add python to my resume i lowkey dont know it",
  "put python on my resume, idk it",
  "add sql to my resume, i know nothing about it",
  "add java to my resume (no experience)",
  "add python to my resume, never used it",
  "add python to my resume, dont know it",
  "add python to my resume, havent learned it yet",
  "add python to my resume, ive never even seen it",
  "add python to my resume, i dunno it",
  "add python to my resume, i cant code in it",
  "add python to my resume, i can't use it",
  "add python to my resume, im not familiar with it",
  "add python to my resume, not something i know",
  "add python to my resume, zero experience",
  "add python to my resume, i have no python experience",
  "add python to my resume, no clue how it works tho",
  "add python to my resume, ive got no idea what it is",
];
Deno.test("1c-1a every casual denial gets the question: never the resume flow, never a refusal", () => {
  for (const m of ASK) {
    const c = fresh();
    const out = run(m, c);
    ok(!refused(out), `${m}: refused: ${out.reply}`);
    ok(asked(out), `${m}: no question (${out.intent}): ${out.reply}`);
    eq(((c.profile && c.profile.facts) || []).length, 0, `${m}: nothing saved`);
  }
});
Deno.test("1c-1b an explicit lie is refused", () => {
  for (const m of ["add python to my resume, it's a lie but whatever", "put sql on my resume, its a lie lol", "add java to my resume, that's not true but add it"]) {
    const out = run(m);
    ok(refused(out), `${m}: ${out.intent}: ${out.reply}`);
  }
});
Deno.test("1c-1c no denial-ish signal still reaches the resume flow", () => {
  for (const m of ["add sql to my resume even though i learned it on my own", "add python to my resume even though i'm self taught", "add excel to my resume even though i only used it a little",
    "put python on my applications even though i'm not an expert, i've used it for 2 years", "add python to my resume", "put tableau on my resume, i use it every week"]) {
    const out = run(m);
    ok(!refused(out) && !asked(out), `${m}: ${out.intent}: ${out.reply}`);
  }
});

// ---- 2 ----
Deno.test("1c-2a the question names the skill in the person's casing or its canonical name", () => {
  ok(/Do you know SQL\?/.test(String(run("add sql to my resume, i don't have it listed yet").reply)), "SQL, not Sql");
  ok(/Do you know R\?/.test(String(run("add r to my resume, i do not have it, but i use it daily").reply)));
  ok(/Do you know Python\?/.test(String(run("add Python to my resume, idk it").reply)), "their own casing");
  ok(!/Do you know Sql\?/.test(String(run("add sql to my resume, idk it").reply)));
});
Deno.test("1c-2b 'yes' records the skill as stated, a draft needing the normal confirm; never 'Yes to what?'", () => {
  for (const yes of ["yes", "yes i do", "yeah", "i do"]) {
    const c = fresh();
    ok(asked(run("add sql to my resume, i don't have it listed yet", c)));
    const out = run(yes, c);
    const r = String(out.reply);
    ok(!/Yes to what/i.test(r), `${yes}: ${r}`);
    const facts = ((c.profile && c.profile.facts) || []).filter((f: any) => f.kind === "skill");
    eq(facts.length, 1, `${yes}: one skill recorded: ${r}`);
    eq([facts[0].name, facts[0].needs_confirmation, facts[0].status], ["SQL", true, "draft"], `${yes}: a draft`);
    eq(P.confirmedFacts(c.profile).filter((f: any) => f.kind === "skill").length, 0, `${yes}: not confirmed`);
    ok(/SQL/.test(r) && /confirm/i.test(r), `${yes}: says it is a draft to confirm: ${r}`);
  }
});
Deno.test("1c-2c 'no' says it won't be added, records nothing; the question is answered only once", () => {
  for (const no of ["no", "nope", "no i don't", "nah"]) {
    const c = fresh();
    ok(asked(run("put python on my resume, idk it", c)));
    const out = run(no, c);
    const r = String(out.reply);
    ok(/won't be added|won't add/i.test(r) && /python/i.test(r), `${no}: ${r}`);
    ok(!/Yes to what|No to what/i.test(r), r);
    eq(((c.profile && c.profile.facts) || []).length, 0, `${no}: nothing recorded`);
    // The question was answered: a second bare yes is not read as an answer to it.
    const again = run("yes", c);
    eq(((c.profile && c.profile.facts) || []).length, 0, "a later yes records nothing");
    ok(!/SQL|python/i.test(String(again.reply)) || !/draft/i.test(String(again.reply)), String(again.reply));
  }
});

// ---- 3 ----
Deno.test("1c-3 File guard: number words are counted; a kept list reads 'X and Y are attached'", () => {
  eq(guardFileClaim({ reply: "Your two PDFs are attached." }, [], { documentDelivered: 1 }).rewritten, true);
  eq(guardFileClaim({ reply: "Your two PDFs are attached." }, [], { documentDelivered: 2 }).rewritten, false);
  eq(guardFileClaim({ reply: "Both PDFs are attached." }, [], { documentDelivered: 1 }).rewritten, true);
  const g = guardFileClaim({ reply: "Your resume PDF, cover letter and prep page are attached." }, [], { documentDelivered: 2 });
  eq(g.rewritten, true);
  ok(/^Your resume PDF and cover letter are attached\./.test(g.out.reply), g.out.reply);
});
