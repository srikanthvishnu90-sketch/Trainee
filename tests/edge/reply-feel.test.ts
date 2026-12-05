// The $0 feel checks (supabase/functions/_shared/reply_feel.ts): the owner's bar for a chat reply, read by code.
import assert from "node:assert/strict";
import { countFeel, FEEL_CAP, feelOf, pointsOf, questionsOf, scenarioSimplicity, simplicityOf, splitCopyable, wordsOf } from "../../supabase/functions/_shared/reply_feel.ts";

const ids = (r: string, said?: string) => feelOf(r, said).map((f) => f.id);
// The earlier checks are reported now (the S-caps took the gate, 2026-12-05); these read which would have fired.
const gating = (r: string, said?: string) => feelOf(r, said).filter((f) => ["length", "points", "yes-to-what"].includes(f.id)).map((f) => f.id);

Deno.test("feel: a short, plain reply passes every check", () => {
  assert.deepEqual(ids("3 approved exactly as shown. Nothing has gone to an employer yet; ask \"did they go through?\" for receipts."), []);
  assert.deepEqual(ids("Okay, got it. Done.", "ok thanks"), []);
});

Deno.test("feel length: over the cap gates; a copyable block is not counted", () => {
  const long = "Word ".repeat(100).trim() + ".";
  assert.ok(long.length > FEEL_CAP);
  assert.deepEqual(gating(long), ["length"]);
  const draft = "Here's the note to send Dana, ready to copy:\n```\nHi Dana,\n" + long + "\nBest,\nJordan\n```";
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
  assert.deepEqual(gating("Copy this:\n```\nHi Sam,\n- a\n- b\n- c\n- d\nThanks, Jordan\n```"), []);
  // Round 3: an intro alone no longer exempts a block.
  assert.deepEqual(gating("Copy this:\n```\n- a\n- b\n- c\n- d\n```"), ["points"]);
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
  assert.deepEqual(c, { replies: 3, failing: 3 - 1, gating: 0, over: 1, longest: 500 });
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

const sids = (r: string, first = false) => simplicityOf(r, { first }).map((f) => f.id);
Deno.test("S-2: two questions fail; one yes/no passes; a quoted question counts (round 3)", () => {
  assert.ok(sids("Which city? And which year?").includes("S-2"));
  assert.ok(!sids("Send all 5?").includes("S-2"));
  assert.equal(questionsOf('Reply "yes?" to send.'), 1);
});
Deno.test("S-3: 25 words for a first reply, 20 later; links and blocks don't count; no preamble or 'I would'", () => {
  const w21 = Array.from({ length: 21 }, (_, i) => `w${i}`).join(" ") + ".";
  assert.equal(wordsOf(w21), 21);
  assert.ok(!sids(w21, true).includes("S-3"));
  assert.ok(sids(w21).includes("S-3"));
  assert.ok(!sids("Here it is.\nhttps://example.test/" + "a/".repeat(40)).includes("S-3"));
  assert.ok(sids("Sure, done.").includes("S-3"));
  assert.ok(sids("I would apply to these.").includes("S-3"));
});
Deno.test("S-4/S-5: a close is one line of 12 words, no menu, no 'let me know', one next step", () => {
  assert.deepEqual(sids("5 approved. Ask \"did they go through?\" for receipts."), []);
  assert.ok(sids("Done. Let me know if you need anything.").includes("S-4"));
  assert.ok(sids("Saved. Reply \"yes\" to send or \"no\" to stop.").includes("S-4"));
  assert.ok(sids("Done.\nHere is a recap of all of it.").includes("S-4"));
});
Deno.test("S-6/S-7/S-8: ask a fact it could assume; 'on it' filler; a File for a short result", () => {
  assert.ok(sids("What's your graduation year?").includes("S-6"));
  assert.ok(sids("On it, working on that now.").includes("S-7"));
  assert.ok(sids("Your File is ready.").includes("S-8"));
});
Deno.test("simplicity score: two questions or a close with a menu score 0; otherwise 10 minus 2 per failure", () => {
  assert.equal(scenarioSimplicity(["Which city? Which year?"]).score, 0);
  assert.equal(scenarioSimplicity(["Queued 3.", "Done. Let me know if you need more."]).score, 0);
  const ok = scenarioSimplicity(["Queued 3; preparing them now.", "3 approved. Nothing sent yet."]);
  assert.deepEqual([ok.score, ok.turns, ok.questions, ok.firstWords, ok.closeWords], [10, 2, 0, 5, 5]);
});

// Review of #966 (2026-12-05): the gate could be evaded. Each case below failed to fail before the fix.
Deno.test("review 1: a fenced block is copyable only for a draft or message to send, a link, an email or code/a path", () => {
  const long = Array.from({ length: 40 }, (_, i) => `word${i}`).join(" ");
  assert.equal(splitCopyable("Done.\n```\n" + long + "\n```").blocks.length, 0, "plain prose in a fence is prose");
  assert.ok(sids("Done.\n```\n" + long + "\n```").includes("S-3"));
  assert.equal(splitCopyable("Here's the message to send Dana:\n```\nHi Dana,\n" + long + "\nThanks,\nJordan\n```").blocks.length, 1);
  assert.equal(splitCopyable("Run this:\n```\ndeno test -A tests/edge/reply-feel.test.ts\n```").blocks.length, 1);
  assert.equal(splitCopyable("Saved to:\n```\n/home/me/resume.pdf\n```").blocks.length, 1);
  assert.equal(splitCopyable("```\nhttps://example.test/a\n```").blocks.length, 1);
});
Deno.test("review 3: a menu in a close fails S-4, stated or asked", () => {
  assert.ok(sids("Done. Next I can apply to Ramp or Figma or stop.").includes("S-4"));
  assert.ok(sids("Want me to do Ramp next, or should I stop here?").includes("S-4"));
  assert.equal(scenarioSimplicity(["Done. Next I can apply to Ramp or Figma or stop."]).score, 0);
});
Deno.test("review 4: two questions in one sentence count 2", () => {
  assert.equal(questionsOf("Do you want Ramp, and should I also send Sam a note?"), 2);
  assert.ok(sids("Do you want Ramp, and should I also send Sam a note?").includes("S-2"));
  assert.equal(questionsOf("Send all 5?"), 1);
});
Deno.test("review 5: a draft introduced as one is not counted against S-2; a rhetorical question still is", () => {
  const d = "Here is the draft:\nHi Sam, are you free Tuesday? Would 3pm work?\nThanks, Jordan";
  assert.equal(questionsOf(splitCopyable(d).prose), 0);
  assert.ok(!sids(d).includes("S-2"));
  assert.equal(questionsOf(splitCopyable("Draft:\nHi Sam, can we talk? Is Friday ok?\nThanks, Jordan").prose), 0);
  assert.ok(sids("Why wait? Why not now? Draft:\nHi Sam.").includes("S-2"));
});

// Review of #966, round 3 (architect ruling, 2026-12-05): exempt only what reads as a sendable message.
Deno.test("round 3 item 1: a fence is exempt only when its content reads as a message to send", () => {
  const a = "Here's a message to send:\n```\nI looked at 40 roles and picked the best five for you ... Should I apply to all five? Or would you rather review each one first?\n```";
  assert.equal(splitCopyable(a).blocks.length, 0);
  assert.ok(sids(a).includes("S-2"));
  const b = "Quick text:\n```\nShould I apply to Ramp? Should I also email Sam? Or wait?\n```";
  assert.equal(splitCopyable(b).blocks.length, 0);
  assert.ok(sids(b).includes("S-2"));
  // A greeting does not save a block that asks the person something.
  assert.equal(splitCopyable("Note:\n```\nHi Sam,\nShould I apply to Ramp?\nThanks, Jordan\n```").blocks.length, 0);
  // A recipient line counts as a message.
  assert.equal(splitCopyable("```\nTo: dana@example.test\nSubject: Intro\nLooking forward to it.\n```").blocks.length, 1);
});
Deno.test("round 3 must-pass: a real drafted email with a greeting and a sign-off stays exempt", () => {
  const email = "Here's the email to Dana:\n```\nSubject: Following up on the platform role\nHi Dana,\nThanks for the chat on Tuesday. I enjoyed hearing how the platform team ships, and I have since read the design doc you shared. Would you be open to a short call next week? Are Tuesday or Wednesday afternoons good for you?\nBest,\nJordan\n```";
  assert.equal(splitCopyable(email).blocks.length, 1);
  assert.deepEqual(sids(email), []);
  const drafted = "Draft:\nHi Dana,\nThanks for your time today. Could we find 20 minutes next week? Does Thursday work?\nBest,\nJordan";
  assert.deepEqual(sids(drafted), []);
});
Deno.test("round 3 item 2: text after Draft: gets the same content test", () => {
  const d = "Draft:\nI looked at forty roles and ranked them. Should I apply now? Do you want me to also message Sam?";
  assert.equal(splitCopyable(d).blocks.length, 0);
  assert.ok(sids(d).includes("S-2"));
});
Deno.test("round 3 item 3: quoted questions count outside an exempt block", () => {
  assert.equal(questionsOf('Should I apply to Ramp? "Want me to email Sam too?"'), 2);
  assert.ok(sids('Should I apply to Ramp? "Want me to email Sam too?"').includes("S-2"));
});
Deno.test("round 3 item 4: each clause joined by ; in a question counts", () => {
  assert.equal(questionsOf("Apply to Ramp now; email Sam too?"), 2);
  assert.equal(questionsOf("Send all 5?"), 1);
});
Deno.test("round 3 item 5: a closing line with an X, Y, or Z list fails S-4", () => {
  assert.ok(sids("Done. Next: Figma, Notion, or nothing.").includes("S-4"));
  assert.ok(!sids("Done. 3 approved.").includes("S-4"));
});
// The gate needs the same words for the same batch: the card answer names the first 3 by item number, whatever order the
// database returned them in (MA07/MA11 named a different 3 run to run, 44 vs 45 words).
Deno.test("card answer: the named three are the lowest-numbered, in any result order", async () => {
  const { answerText } = await import("../../supabase/functions/_shared/career_apply_cards.ts");
  const rs = [{ n: 1, company: "Acme", result: "queued" }, { n: 2, company: "Brite", result: "queued" }, { n: 3, company: "Cobalt", result: "queued" }, { n: 4, company: "Dune Works", result: "queued" }, { n: 5, company: "Ember Health", result: "queued" }];
  const routes = new Map(rs.map((r) => [r.n, { via: "cloud" as const }]));
  const a = answerText(rs, { routes }), b = answerText([rs[3], rs[4], rs[2], rs[0], rs[1]], { routes });
  assert.equal(a, b);
  assert.match(a, /All 5 \(Acme, Brite, Cobalt and 2 more\)/);
});
