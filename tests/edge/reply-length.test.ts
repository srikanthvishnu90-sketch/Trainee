// Owner priority 1 (2026-12-05): no reply over 400 characters unless asked; result first; copyable apart. Inputs are the
// owner's real long replies (the router templates before this change, and the narration lines seen in live chats).
import { assert, assertEquals } from "jsr:@std/assert@1";
import { dropRepeats, FEEL_CAP, finishReply, spendNoteOnce, splitCopyable } from "../../supabase/functions/_shared/reply_feel.ts";
import { BUDGET_AFTER_REPLY } from "../../supabase/functions/_shared/model_budget.ts";

const GOAL_ECHO = "Recorded — your career goal is on your record now: data analyst in Chicago.\nOn record so far: your career goal is data analyst in Chicago.\nThese facts are what your searches, drafts, and prep are built from — nothing about you is assumed beyond what you state, and you can correct any of it the same way you stated it.\nTell me the next fact, or say what you want to do first and it runs on these.";
const SEARCH_EMPTY = "No open roles matched data analyst in Chicago in the current list.\nNothing was invented to fill the list. Widen the role or the place and I'll search again.";
const DRAFT = "Here's a short note for Maya. It's yours to send; nothing was sent, and I can make it warmer if you like, or shorter, or point it at a specific team at the company, whichever helps most right now. Tell me which and I'll redo it. One more line of context here so the whole reply runs past the cap for this test, as the live ones did.\n\nHere is the draft:\nHi Maya,\nI'm a data analyst in Chicago and loved your talk on retention. Could I ask you two questions about your team?\nThanks,\nSam";

Deno.test("no-action turn: narration is dropped, facts stay", () => {
  const r = finishReply(SEARCH_EMPTY, { intent: "job_search", status: "completed" });
  assert(!/Nothing was invented/.test(r.reply), r.reply);
  assert(/No open roles matched data analyst in Chicago/.test(r.reply));
  assert(/Widen the role or the place/.test(r.reply));
  assert(r.reply.length <= FEEL_CAP);
});

Deno.test("goal echo is said once, and the assumption narration is gone", () => {
  const r = finishReply(GOAL_ECHO, { intent: "career_goal_record", status: "completed" });
  assertEquals((r.reply.match(/data analyst in Chicago/g) ?? []).length, 1, r.reply);
  assert(!/These facts are what your searches|assumed beyond/.test(r.reply), r.reply);
  assert(r.reply.length <= FEEL_CAP, `${r.reply.length}`);
  assert(/^Recorded/.test(r.reply), "result first");
});

Deno.test("outbound turn: the safety narration stays", () => {
  const r = finishReply("Dropped. Nothing was sent.", { intent: "apply_queue", status: "none" });
  assertEquals(r.reply, "Dropped. Nothing was sent.");
});

Deno.test("over the cap: the draft is its own bubble, word for word, nothing truncated", () => {
  const r = finishReply(DRAFT, { intent: "outreach_draft", status: "awaiting_user" });
  assert(r.parts && r.parts.length === 2, JSON.stringify(r.parts));
  assert(r.parts![1].startsWith("Hi Maya,") && r.parts![1].endsWith("Sam"), r.parts![1]);
  assert(r.parts![0].startsWith("Here's a short note for Maya."), "result first");
  for (const w of ["Maya", "Chicago", "retention", "two questions"]) assert(r.reply.includes(w), w);
});

Deno.test("never drops a number, a link or an approval line", () => {
  const src = "3 roles ready: https://example.com/a\nSay yes to approve exactly these 3. Nothing was sent.";
  const r = finishReply(src, { intent: "job_search" });
  assertEquals(r.reply, src, "an approval in the reply keeps everything");
  const plain = "You have 2 applications in progress, 1 waiting on you. Nothing was sent.";
  assert(/2 applications in progress, 1 waiting on you\./.test(finishReply(plain, { intent: "status" }).reply));
});

Deno.test("dropRepeats keeps list lines and short sentences", () => {
  assertEquals(dropRepeats("1. Acme\n1. Acme"), "1. Acme\n1. Acme");
  assertEquals(dropRepeats("Done. Done."), "Done. Done.");
});

Deno.test("the budget line is its own short part, once a day", () => {
  assertEquals(spendNoteOnce(BUDGET_AFTER_REPLY, null, "2026-12-05"), BUDGET_AFTER_REPLY);
  assertEquals(spendNoteOnce(BUDGET_AFTER_REPLY, "2026-12-05", "2026-12-05"), null);
  assertEquals(spendNoteOnce(null, null, "2026-12-05"), null);
});

Deno.test("router templates: the owner's long replies are under the cap now", async () => {
  const src = await Deno.readTextFile(new URL("../../packages/domain/142-career-router.js", import.meta.url));
  // The forms template and the posting-requirement line went back to trunk's words (pinned by career-routing-families and
  // BUG-271 in career-iteration-named-gaps); they are shortened in a later PR with those tests.
  for (const old of ["Your resume is on record — as drafts", "Recorded — your career goal is on your record now", "Whether a SPECIFIC posting accepts it is graded"]) assert(!src.includes(old), old);
});

Deno.test("R9 (a): 'Nothing was invented' is said at most once across turns", async () => {
  const { dropSaidBlockers } = await import("../../supabase/functions/_shared/reply_feel.ts");
  const reply = "Nothing was invented to fill the list.\nHere is your getting-started File page.";
  let said: string[] = [], count = 0;
  for (let i = 0; i < 3; i++) {
    const b = dropSaidBlockers(reply, said); said = [...said, ...b.newly];
    if (/Nothing was invented/.test(b.reply)) count++;
    assert(/getting-started File page/.test(b.reply));
  }
  assert(count <= 1, `said ${count} times`);
  // and on a no-action turn the finaliser drops it outright
  assert(!/Nothing was invented/.test(finishReply(reply, { intent: "file_page", status: "completed" }).reply));
});

Deno.test("R9: the budget line is never repeated on a later turn, and a reply is never emptied", async () => {
  const { dropSaidBlockers } = await import("../../supabase/functions/_shared/reply_feel.ts");
  const first = dropSaidBlockers(`Saved.\n${BUDGET_AFTER_REPLY}`, []);
  assert(first.reply.includes(BUDGET_AFTER_REPLY));
  assertEquals(dropSaidBlockers(`Saved.\n${BUDGET_AFTER_REPLY}`, first.newly).reply, "Saved.");
  assertEquals(dropSaidBlockers(BUDGET_AFTER_REPLY, first.newly).reply, BUDGET_AFTER_REPLY);
});

// D-024 (review of #975, blocker 2): the "nothing was sent/submitted" line stays whenever the turn's result touches an
// outbound record, whatever the person typed. The person's text is not an input to finishReply at all.
Deno.test("D-024: said 'ok', an application prepared keeps 'Nothing was submitted.'", () => {
  const reply = "Your Stripe application is prepared. Nothing was submitted.";
  assertEquals(finishReply(reply, { intent: "named_role_apply", status: "prepared", result: { kind: "application", company: "Stripe" } }).reply, reply);
  assertEquals(finishReply(reply, { intent: "career_reply", result: { card: { kind: "approval_card" } } }).reply, reply, "by the card's shape alone");
});
Deno.test("D-024: said 'sure', a queue keeps 'Nothing was sent or submitted.'", () => {
  const reply = "Queued 3 applications for review. Nothing was sent or submitted.";
  assertEquals(finishReply(reply, { intent: "career_apply_queue", status: "queued" }).reply, reply);
  assertEquals(finishReply(reply, { intent: "other", effects: { queued: 3 } }).reply, reply, "by the turn's own queue writes");
});
Deno.test("D-024: said 'thanks', a draft keeps 'Nothing was sent.'", () => {
  const reply = "I drafted the note to Ana. Nothing was sent.";
  assertEquals(finishReply(reply, { intent: "outreach_draft", status: "awaiting_user" }).reply, reply);
  assertEquals(finishReply(reply, { intent: "x", result: { draft: { to: "Ana" } } }).reply, reply, "by the result's draft");
});
Deno.test("D-024: a pure answer (research, advice) with no outbound record drops the narration", () => {
  const r = finishReply("Data analysts in Chicago usually earn $70k to $95k per the BLS page I read. Nothing was sent.", { intent: "research_brief", status: "completed", result: { sources: ["https://bls.gov"] } });
  assertEquals(r.reply, "Data analysts in Chicago usually earn $70k to $95k per the BLS page I read.");
  assert(!/Nothing was/.test(finishReply("Lead with the result in your first line. Nothing was sent.", { intent: "career_advice", status: "completed" }).reply));
});

Deno.test("R9: saidBlockers are keyed by UTC day, so a budget that runs out again on a later day is said again, once", async () => {
  const { dropSaidBlockers } = await import("../../supabase/functions/_shared/reply_feel.ts");
  const reply = `Saved.\n${BUDGET_AFTER_REPLY}`;
  let said: string[] = [];
  const count = (day: string) => { let n = 0; for (let i = 0; i < 3; i++) { const b = dropSaidBlockers(reply, said, day); said = [...said, ...b.newly]; if (b.reply.includes(BUDGET_AFTER_REPLY)) n++; } return n; };
  assertEquals(count("2026-12-05"), 1, "once on the first day");
  assertEquals(count("2026-12-06"), 1, "again, once, on a later day");
  assertEquals(count("2026-12-06"), 0, "not again that day");
});

Deno.test("review of #975: indented detail lines and numbered facts are never treated as repeats", () => {
  const r = "I verified 2 open matches.\n1. A at Acme.\n   Checked: open on the Greenhouse board, Dec 5, 2:42 PM CST.\n2. B at Lake.\n   Checked: open on the Greenhouse board, Dec 5, 2:42 PM CST.";
  assertEquals(finishReply(r, { intent: "job_search" }).reply, r);
});
Deno.test("review of #975: a boundary the handler read keeps its G6 line", () => {
  const r = "I verified 5 open matches. Nothing was applied for.";
  assertEquals(finishReply(r, { boundary: true, intent: "job_search" }).reply, r);
});
