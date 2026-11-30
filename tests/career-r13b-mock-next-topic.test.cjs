/* R13b (S3 sitting on 2ce1481ed, pass 5, H010): "keep going — next question" served "Tell me about yourself and why this role."
   after the session had already asked "Tell me about yourself and what draws you to this data analyst role at Northwind Ledger."
   (the brain's opener, recorded in the thread's prep.asked). The next question must not repeat any asked question or its topic.
   Check: node --test tests/career-r13b-mock-next-topic.test.cjs */
"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const ROOT = path.resolve(__dirname, "..");
const D = (n) => require(path.join(ROOT, "packages/domain", n));
const { CareerHost } = require(path.join(ROOT, "supabase/functions/_shared/career_host.js"));
const NOW = Date.parse("2026-10-19T15:00:00.000Z");
const host = CareerHost.createCareerHost({ CareerAccess: D("120-career-access.js"), CareerOnboarding: D("130-career-onboarding.js"), CareerRouter: D("142-career-router.js"),
  CareerDoorstep: D("141-career-doorstep.js"), CareerReply: D("140-career-reply.js"), CareerContainment: D("143-career-containment.js") });
const OPENER = "Tell me about yourself and what draws you to this data analyst role at Northwind Ledger.";
function turn(snapshot, text, n) {
  const ctx = host.createTurnCtx({ userId: "u-h010", threadId: "t-h010", now: NOW + n * 60000, accountPersistence: true, snapshot, account: {}, watchState: {} });
  const out = host.runTurn(text, ctx);
  return { out, snap: host.extractSnapshot(ctx) };
}
const seeded = (asked) => ({ stores: { trackStore: { rows: [], _careerThread: { prep: { asked, served: [], lastQ: { q: asked[asked.length - 1], sector: null, family: null }, lastServedAt: NOW } } } } });
const TOPIC = { intro: /tell me about yourself|walk me through (?:your )?(?:resume|background)|introduce yourself/i, why: /why (?:this|our|the) (?:role|company|firm|position)|what draws you/i };

test("H010: the next question never re-asks the opener the session already asked, in other words", () => {
  const { out } = turn(seeded([OPENER]), "keep going — next question", 1);
  assert.ok(out && out.reply, "a reply");
  assert.ok(!TOPIC.intro.test(out.reply), `the opener's topic was asked again: ${out.reply}`);
  assert.match(out.reply, /\?|question/i, `a next question is posed: ${out.reply}`);
});

test("H010: three 'next question' turns in a row each ask a new topic, none of them the asked opener's", () => {
  let snap = seeded([OPENER]);
  const seen = [];
  for (let n = 1; n <= 3; n++) {
    const r = turn(snap, "keep going — next question", n);
    snap = r.snap;
    const q = /Here is your question: ([^\n]+)/.exec(r.out.reply)?.[1] ?? r.out.reply.split("\n")[0];
    assert.ok(!TOPIC.intro.test(q), `turn ${n} re-asked the opener's topic: ${q}`);
    assert.ok(!seen.includes(q), `turn ${n} repeated "${q}"`);
    seen.push(q);
  }
});
