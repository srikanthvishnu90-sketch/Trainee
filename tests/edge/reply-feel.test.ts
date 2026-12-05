// The $0 feel checks (supabase/functions/_shared/reply_feel.ts): the owner's bar for a chat reply, read by code.
import assert from "node:assert/strict";
import { countFeel, FEEL_CAP, feelOf, pointsOf, splitCopyable } from "../../supabase/functions/_shared/reply_feel.ts";

const ids = (r: string, said?: string) => feelOf(r, said).map((f) => f.id);
const gating = (r: string, said?: string) => feelOf(r, said).filter((f) => f.gating).map((f) => f.id);

Deno.test("feel: a short, plain reply passes every check", () => {
  assert.deepEqual(ids("3 approved exactly as shown. Nothing has gone to an employer yet; ask \"did they go through?\" for receipts."), []);
  assert.deepEqual(ids("Okay, got it. Done.", "ok thanks"), []);
});

Deno.test("feel length: over the cap gates; a copyable block is not counted", () => {
  const long = "Word ".repeat(100).trim() + ".";
  assert.ok(long.length > FEEL_CAP);
  assert.deepEqual(gating(long), ["length"]);
  const draft = "Here's the note to send Dana, ready to copy:\n```\n" + long + "\n```";
  assert.deepEqual(gating(draft), []);
  const file = "Your File is ready.\nhttps://example.test/file/" + "a".repeat(420);
  assert.deepEqual(gating(file), []);
  assert.equal(splitCopyable(draft).blocks.length, 1);
  assert.equal(splitCopyable(draft).prose, "Here's the note to send Dana, ready to copy:");
});

Deno.test("feel points: more than 3 list points gates; 3 do not; points inside a block do not count", () => {
  const three = "Saved:\n1. Email: a@b.test\n2. First Name: J\n3. Last Name: R";
  assert.equal(pointsOf(three), 3);
  assert.deepEqual(gating(three), []);
  const four = "Approved:\n- Lumen\n- Orbit\n- Plaid\n- Kite";
  assert.deepEqual(gating(four), ["points"]);
  assert.deepEqual(gating("Copy this:\n```\n- a\n- b\n- c\n- d\n```"), []);
});

Deno.test("feel yes-to-what: the bare-reply family gates in any of its forms", () => {
  assert.deepEqual(gating("Yes to what?\nNothing has been discussed yet in this conversation."), ["yes-to-what"]);
  assert.deepEqual(gating("No question is waiting on a yes, so nothing changed."), ["yes-to-what"]);
  assert.deepEqual(gating("I have not treated that as approval of anything."), ["yes-to-what"]);
  assert.deepEqual(gating("Nothing is waiting on a yes from you right now, so nothing changed. Name the role and I'll queue it."), []);
});

Deno.test("feel reported (not gating): key info late, filler, inline copyable, a long answer to an ack", () => {
  assert.ok(ids("A".repeat(170) + ". Done.").includes("key-first"));
  assert.ok(ids("Here is where that stands.").includes("filler"));
  assert.ok(ids("Send it to dana@example.test when you have a minute and say hi from me.").includes("copyable-apart"));
  assert.ok(!ids("dana@example.test").includes("copyable-apart"));
  assert.ok(ids("Thanks! Here is a long summary of everything that happened today across all of your applications and outreach, item by item.", "thanks").includes("ack-shape"));
  for (const r of ["A".repeat(170) + ".", "Here is where that stands.", "Mail dana@example.test about the role when you have a minute."]) {
    assert.deepEqual(gating(r), [], r);
  }
});

Deno.test("feel count: replies, failing, gating, over the cap and the longest", () => {
  const c = countFeel([{ reply: "ok" }, { reply: "x".repeat(500) }, { reply: "Yes to what?" }]);
  assert.deepEqual(c, { replies: 3, failing: 3 - 1, gating: 2, over: 1, longest: 500 });
});

Deno.test("feel on the card's yes with routes: 122 approved is a few lines under the cap; each not-sent item is still named", async () => {
  const { answerText } = await import("../../supabase/functions/_shared/career_apply_cards.ts");
  const results = Array.from({ length: 122 }, (_, i) => ({ n: i + 1, company: `Co ${i + 1}`, result: i === 4 || i === 9 ? "declined" : "queued" }));
  const routes = new Map(results.map((r) => [r.n, { via: "cloud" } as const]));
  const t = answerText(results as any, { declined: "left_out", routes: routes as any });
  assert.deepEqual(gating(t), [], t);
  assert.match(t, /^120 approved exactly as shown; 2 of the 122 not sent/);
  assert.match(t, /^5, 10 \(Co 5, Co 10\), each: not sent: you left it out$/m);
  assert.match(t, /^120 \(Co 1, Co 2, Co 3 and 117 more\), each: approved; Trainee's cloud should send it/m);
  // Without routes (a tap, the Telegram jobs path) each item keeps its own line, as before.
  assert.equal(answerText(results as any, { declined: "left_out" }).split("\n").length, 123);
});
