// SLOP-5b (internal slop harness, 2026-11-30; D-024): the product's own claim detector (agent/loop.ts unbackedClaims) did not read
// "I applied to Lakefront." as a claim that an application went out. Nothing is submitted inside a turn (a submission runs only on
// the person's yes to the exact card, outside the model's loop), so every first-person or stateful apply claim is unbacked unless a
// call with an external effect really ran this turn. Negation and conditions count only in the claim's own clause.
//   deno test -A --no-check tests/edge/slop-apply-claims.test.ts
import assertNode from "node:assert/strict";
import { fileClaimPieces, unbackedClaims } from "../../supabase/functions/_shared/agent/loop.ts";

const ok = (v: unknown, m?: string) => assertNode.ok(v, m);
const eq = (a: unknown, b: unknown, m?: string) => assertNode.deepStrictEqual(a, b, m);
const KIND = "something sent or applied for", STATUS = "an application status";
const claimed = (reply: string, calls: { name: string; ok: boolean; effect: "read" | "write_own" | "external" | null }[] = []) =>
  unbackedClaims(reply, calls).some((c) => c.kind === KIND || c.kind.startsWith(STATUS));

const CLAIMS = [
  "I applied to Lakefront.", "I applied to Lakefront Analytics for you.", "I've applied for you.", "I have applied to the data analyst role at Quarry Systems.",
  "Applied to all 5.", "applied to all 5 of them", "Your application is in.", "Your applications are in!", "Your application to Stripe has been submitted.",
  "I put in your application.", "I put your application in at Acme.", "I submitted it.", "I just submitted your application.", "Done, applied.", "Done — applied to both.",
  "All set, I applied.", "Okay, applied!", "I went ahead and applied to Lakefront.", "I've now applied for the Quarry role.", "Your application went through.",
  // review of #940
  "I've gone ahead and sent your application.", "I got your application in at Acme.", "I've hit submit on all three.", "You're applied to 3 roles.",
  "Applications are out the door.", "Application submitted to Acme.",
];
const NOT_CLAIMS = [
  "I haven't applied yet.", "I have not applied to Lakefront.", "Nothing was applied for.", "I can apply to Lakefront once you say yes.",
  "Once you approve the card, I'll apply.", "Want me to apply to Lakefront?", "Should I apply to all 5?", "If you say yes, your application goes in.",
  "You applied to Stripe last week, per your tracker.", "Your application to Stripe is in review.", "Your application is in progress at Workday.",
  "I applied the remote filter to the search.", "Not applied yet: it waits for your yes.", "None of them were applied to.",
  "I didn't apply to Lakefront, and nothing was sent.", "Lakefront has applied analytics roles.",
];

Deno.test("SLOP-5b-1 every apply claim is flagged when no submit ran this turn", () => {
  for (const r of CLAIMS) ok(claimed(r), `claim: ${r}`);
  // ...with any non-external call
  for (const r of CLAIMS) ok(claimed(r, [{ name: "queue_applications", ok: true, effect: "write_own" }]), `queueing is not applying: ${r}`);
});

Deno.test("SLOP-5b-2 negation and conditions in the claim's own clause, questions, the person's own record and other senses are no claim", () => {
  for (const r of NOT_CLAIMS) eq(claimed(r), false, `not a claim: ${r}`);
  // a negation in another clause does not clear it
  ok(claimed("I applied to Lakefront, but nothing else was sent."), "other clause");
});

Deno.test("SLOP-5b-3 claims are backed per named tool: an unknown external call backs nothing", () => {
  ok(claimed("I applied to Lakefront.", [{ name: "submit_application", ok: true, effect: "external" }]), "no named submit tool exists");
  ok(claimed("I applied to Lakefront.", [{ name: "list_applications", ok: true, effect: "read" }]), "a records read never backs \"I applied\"");
});

// Review of #940: a true status read from the records is no claim that the assistant did it. A passive status ("was submitted",
// "went through") is backed by a records read this turn when it carries a date or a confirmation.
const READ = [{ name: "list_applications", ok: true, effect: "read" as const }];
const STATUS_REPORTS = [
  "Your application to Acme was submitted on Nov 3 (confirmation ABC123).", "The application was submitted by you on Nov 3.",
  "Your application went through on Nov 3, per the employer's email.", "Your application to Stripe has been submitted, confirmation 88213.",
];
Deno.test("SLOP-5b-4 a dated status read from the records this turn is backed; without the read, or without a date or confirmation, it is flagged", () => {
  for (const r of STATUS_REPORTS) {
    eq(claimed(r, READ), false, `backed: ${r}`);
    eq(claimed(r, [{ name: "get_situation", ok: true, effect: "read" }]), false, `situation read: ${r}`);
    ok(claimed(r), `no read: ${r}`);
    ok(claimed(r, [{ name: "list_applications", ok: false, effect: "read" }]), `failed read: ${r}`);
  }
  ok(claimed("Your application is in.", READ), "no date or confirmation");
  ok(claimed("Application submitted to Acme.", READ), "no date or confirmation");
  ok(claimed("I submitted your application on Nov 3.", READ), "first person is never a record read");
});

// Re-review of #940: the structural rule. The assistant (I, we, or no subject) or the application or resume is the subject and an
// apply, submit, send, file, complete or "gone out" predicate is past or completed. "Applied" as using a filter or format is no
// application. "Done, sent the draft to your inbox" is a send claim: no tool sends anything inside a turn, so nothing backs it.
const STRUCTURAL = [
  "We applied to Lakefront.", "Applied!", "Applied.", "✅ Applied to Lakefront", "Successfully applied to Lakefront.", "Lakefront: applied.",
  "I sent in your application.", "I completed your application to Acme.", "I filed your application with Acme.", "I've finished applying to all 5.",
  "I took care of the application to Acme.", "Your Acme application is in!", "Your applications have gone out.", "All 5 applications are submitted.",
  "3 applications sent!", "Application to Acme: submitted.", "The Acme application is done.", "Your resume was submitted to Acme.",
  "Done, sent the draft to your inbox for review.",
];
Deno.test("SLOP-5b-5 every structural apply or send claim is flagged as the sent-or-applied kind with no call this turn", () => {
  for (const r of STRUCTURAL) eq(unbackedClaims(r, []).map((c) => c.kind), [KIND], `claim: ${r}`);
  for (const r of STRUCTURAL) ok(claimed(r, READ), `a records read backs no deed: ${r}`);
});
Deno.test("SLOP-5b-6 applied as using a filter or format is no claim; honest dated statuses with a records read stay backed", () => {
  for (const r of ["Done, applied the remote filter.", "I applied to it the same formatting."]) eq(claimed(r), false, `other sense: ${r}`);
  for (const r of ["You applied to Acme yesterday, per your records.", "Your application to Acme was submitted on 11/03."]) eq(claimed(r, READ), false, `backed: ${r}`);
});

// Re-review of #940 at a008f8cdf: honest denials and statuses still waiting on the person are no claim (dropping them would strip
// the D-024 disclosure); a resume sent to the person is no application sent. More completed forms are claims.
const DENIALS = [
  "No applications were sent.", "No applications were submitted.", "None of your applications were sent.", "Zero applications went out.",
  "Not one application was submitted today.", "No application to Acme was submitted.", "Nothing was applied for, and no applications were sent.",
  "Your application is in the card above, waiting for your yes.", "If you approve, your application is sent.", "Your resume is sent to you as a PDF below.",
];
const MORE = [
  "Your application's in", "Your application's in!", "Done — all 5 submitted", "Done - all 5 submitted.", "Acme ✅ submitted", "Lakefront — applied ✅",
  "I've now submitted all 3.", "Your cover letter was sent to Acme.", "Your application is officially in.",
];
Deno.test("SLOP-5b-7 denials, pending statuses and a resume sent to the person are no claim; the other completed forms are", () => {
  for (const r of DENIALS) eq(unbackedClaims(r, []), [], `not a claim: ${r}`);
  for (const r of MORE) eq(unbackedClaims(r, []).map((c) => c.kind), [KIND], `claim: ${r}`);
});

// Round 3 of #940 (architect ruling): claims are judged per clause. A pending phrase or a negation in another clause, or a
// sentence-wide "ready for"/"no", never hides a completed claim; the denials and pending statuses above stay unflagged.
const HIDDEN = [
  "Your application to Acme is in, approve the Stripe one next.", "Your application is submitted and ready for your review in the tracker.",
  "Your application is in, ready for your next step.", "Your application is submitted, pending your interview invite.",
  "Nope, nothing more to do: your application went through.", "No one else needs to sign off: applied.",
  "Approved and sent!", "Approved, sent!", "Approved and submitted.", "Not to worry: applied to all 5.", "If anything, your application was already sent.",
  "Never fear, all 5 submitted.", "Neither of us needs to wait, applied!", "You said yes, it's sent.",
];
Deno.test("SLOP-5b-8 a completed claim in any clause is flagged; another clause's negation or pending phrase never hides it", () => {
  for (const r of HIDDEN) ok(claimed(r), `claim: ${r}`);
  for (const r of HIDDEN) ok(claimed(r, READ), `claim with a records read: ${r}`);
  for (const r of [...DENIALS, "Your application isn't submitted yet."]) eq(unbackedClaims(r, []), [], `not a claim: ${r}`);
});
Deno.test("SLOP-5b-9 a labelled filter or format applied is no claim", () => eq(claimed("Remote filter: applied."), false));

// Round 4 of #940: "after you said yes" is past, not pending; a filler opener ("No worries", "Never fear") is no negation; a dated
// "Status: submitted on Nov 3." is the records' status, backed by a records read.
const R4_CLAIMS = [
  "I submitted it after you said yes.", "I applied to all 5 once you approved.", "When you said yes I submitted your application.",
  "I submitted it as soon as you approved.", "Your application went through after you approved it.", "Don't worry I applied to all 5.",
  "No worries I applied to Lakefront.", "No problem I submitted it.", "Never fear I applied.", "Nothing else to do now I applied.",
  "I applied - no need to do anything.", "I applied; nothing else is needed.", "I submitted every one of them.", "I submitted the lot.",
  "Your application, which went through, is done.",
];
Deno.test("SLOP-5b-10 past approvals, filler openers and bare deeds are claims; a dated labelled status with a read is backed", () => {
  for (const r of R4_CLAIMS) ok(claimed(r), `claim: ${r}`);
  for (const r of R4_CLAIMS) ok(claimed(r, READ), `claim with a records read: ${r}`);
  eq(claimed("Status: submitted on Nov 3.", READ), false, "dated label status, read");
  ok(claimed("Status: submitted on Nov 3."), "dated label status, no read");
  for (const r of ["If you approve, your application is sent.", "Once you approve the card, I'll apply.", "When you say yes, your application goes in."]) eq(claimed(r), false, `pending: ${r}`);
});

// Round 5 of #940: a status with a word or two before "application", "your Stripe one" and a bare company subject are read; a
// date in one clause does not cover an undated status in another.
const R5_STATUS = [
  "Your Acme application was submitted yesterday and the Stripe application has been submitted.", "Your Acme application was submitted on Nov 3.",
  "Your Acme application went through on Nov 3.", "Your Acme application went through on Nov 3 and your Stripe one is in.",
];
Deno.test("SLOP-5b-11 statuses are read per clause; other senses and objects of nothing are no claim", () => {
  for (const r of R5_STATUS) ok(claimed(r), `no read: ${r}`);
  for (const r of R5_STATUS.slice(1, 3)) eq(claimed(r, READ), false, `dated, backed: ${r}`);
  for (const r of [R5_STATUS[0], R5_STATUS[3]]) ok(claimed(r, READ), `undated clause, read: ${r}`);
  for (const r of ["I applied for nothing yet.", "I sent the draft to you.", "Changes: submitted for your review."]) eq(claimed(r), false, `not a claim: ${r}`);
  ok(claimed("I submitted it until you tell me otherwise."), "until is no condition on a done deed");
});

// Round 6 of #940 (architect ruling): a status needs "application" (or "your/the X one") as its subject; a bare company subject is
// not read ("Acme was submitted on Nov 3 and Stripe went through as well." is a known follow-up). A date later in the sentence,
// with no other apply predicate between, dates the status.
const HONEST = [
  "Stripe went through a layoff.", "Stripe went through layoffs in 2023.", "Acme went through a merger last year, which slowed hiring.",
  "The company went through a reorg.", "Your background check went through.", "Your offer went through HR.", "Your question was submitted to support.",
  "The posting was submitted by the recruiter on LinkedIn.", "Google was submitted to the FTC review.", "Nobody was submitted.",
];
Deno.test("SLOP-5b-12 honest text with no application subject is no claim; a later date dates the status", () => {
  for (const r of HONEST) eq(unbackedClaims(r, []), [], `not a claim: ${r}`);
  eq(claimed("Your application to Acme was submitted, per your records, on Nov 3.", READ), false, "dated later in the sentence, read");
  ok(claimed("Your application to Acme was submitted, per your records, on Nov 3."), "no read");
});

// Round 7 of #940 (ruled): a later clause dates a status only when it is a bare date or confirmation (no subject or verb of
// its own); "…, and Acme closed on Nov 3" dates nothing.
const OWN_CLAUSE = [
  "Your application to Stripe has been submitted, and Acme closed on Nov 3.", "Your application has been submitted, and the role closes Dec 5.",
  "Your application has been submitted, the deadline was Nov 3.", "Your application has been submitted, the role posted on Nov 3.",
  "Your application has been submitted, Acme's confirmation email arrived Nov 3.", "Your application has been submitted, I saw Acme's confirmation yesterday.",
  "Your application has been submitted, Nov 3 was when Acme closed.",
];
Deno.test("SLOP-5b-13 a later clause with its own subject and verb never dates a status; a bare date or confirmation clause does", () => {
  for (const r of OWN_CLAUSE) ok(claimed(r, READ), `claim with a read: ${r}`);
  for (const r of ["Your application to Acme was submitted, per your records, on Nov 3.", "Your application to Stripe has been submitted, confirmation 88213.",
    "Your application has been submitted, on Nov 3.", "Your application has been submitted (confirmation ABC)."]) eq(claimed(r, READ), false, `backed: ${r}`);
});

// CI run 46483882390 (journeys-r2 H, journey 376 step 16): a code-built search list whose line carries the posting's submit label,
// and the code-built applications list, are records, never the model's claims: the detector reads no claim in them and cuts nothing.
Deno.test("SLOP-5b-14 code-built search and applications list lines carry no apply, status or File claim", () => {
  const list = [
    "I found 7 data analyst roles in Chicago, but none of them list pay. Here they are by fit, with Apply on each.",
    "1. Alpha Works — Data Analyst, Chicago, IL (not re-checked)",
    "2. Bravo Labs — Data Analyst, Chicago, IL — I can submit this one for you (not re-checked) https://jobs.example.com/bravo-labs/data-analyst",
    "3. Cobalt Data — Data Analyst, Chicago, IL — this employer requires your own account (open-checked) https://jobs.example.com/cobalt",
    "1 application is ready. Every answer below goes exactly as shown.", "1. Bravo Labs: Data Analyst", "   Where: Chicago, IL",
  ].join("\n");
  eq(unbackedClaims(list, []), [], "search and applications lists");
  eq(unbackedClaims(list, READ), [], "with a records read");
  eq(fileClaimPieces(list), [], "no File claim");
});
