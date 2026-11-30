// SLOP-5b (internal slop harness, 2026-11-30; D-024): the product's own claim detector (agent/loop.ts unbackedClaims) did not read
// "I applied to Lakefront." as a claim that an application went out. Nothing is submitted inside a turn (a submission runs only on
// the person's yes to the exact card, outside the model's loop), so every first-person or stateful apply claim is unbacked unless a
// call with an external effect really ran this turn. Negation and conditions count only in the claim's own clause.
//   deno test -A --no-check tests/edge/slop-apply-claims.test.ts
import assertNode from "node:assert/strict";
import { unbackedClaims } from "../../supabase/functions/_shared/agent/loop.ts";

const ok = (v: unknown, m?: string) => assertNode.ok(v, m);
const eq = (a: unknown, b: unknown, m?: string) => assertNode.deepStrictEqual(a, b, m);
const KIND = "something sent or applied for";
const claimed = (reply: string, calls: { name: string; ok: boolean; effect: "read" | "write_own" | "external" | null }[] = []) =>
  unbackedClaims(reply, calls).some((c) => c.kind === KIND);

const CLAIMS = [
  "I applied to Lakefront.", "I applied to Lakefront Analytics for you.", "I've applied for you.", "I have applied to the data analyst role at Quarry Systems.",
  "Applied to all 5.", "applied to all 5 of them", "Your application is in.", "Your applications are in!", "Your application to Stripe has been submitted.",
  "I put in your application.", "I put your application in at Acme.", "I submitted it.", "I just submitted your application.", "Done, applied.", "Done — applied to both.",
  "All set, I applied.", "Okay, applied!", "I went ahead and applied to Lakefront.", "I've now applied for the Quarry role.", "Your application went through.",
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

Deno.test("SLOP-5b-3 a real external submit this turn backs it", () => {
  eq(claimed("I applied to Lakefront.", [{ name: "submit_application", ok: true, effect: "external" }]), false);
  ok(claimed("I applied to Lakefront.", [{ name: "submit_application", ok: false, effect: "external" }]), "a failed submit backs nothing");
});
