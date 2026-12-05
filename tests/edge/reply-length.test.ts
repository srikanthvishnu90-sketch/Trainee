// Owner priority 1 (2026-12-05): no reply over 400 characters unless asked; result first; copyable apart. Inputs are the
// owner's real long replies (the router templates before this change, and the narration lines seen in live chats).
import { assert, assertEquals } from "jsr:@std/assert@1";
import { dropRepeats, FEEL_CAP, finishReply, spendNoteOnce, splitCopyable } from "../../supabase/functions/_shared/reply_feel.ts";
import { BUDGET_AFTER_REPLY } from "../../supabase/functions/_shared/model_budget.ts";

const GOAL_ECHO = "Recorded — your career goal is on your record now: data analyst in Chicago.\nOn record so far: your career goal is data analyst in Chicago.\nThese facts are what your searches, drafts, and prep are built from — nothing about you is assumed beyond what you state, and you can correct any of it the same way you stated it.\nTell me the next fact, or say what you want to do first and it runs on these.";
const SEARCH_EMPTY = "No open roles matched data analyst in Chicago in the current list.\nNothing was invented to fill the list. Widen the role or the place and I'll search again.";
const DRAFT = "Here's a short note for Maya. It's yours to send; nothing was sent, and I can make it warmer if you like, or shorter, or point it at a specific team at the company, whichever helps most right now. Tell me which and I'll redo it. One more line of context here so the whole reply runs past the cap for this test, as the live ones did.\n\nHere is the draft:\nHi Maya,\nI'm a data analyst in Chicago and loved your talk on retention. Could I ask you two questions about your team?\nThanks,\nSam";

Deno.test("no-action turn: narration is dropped, facts stay", () => {
  const r = finishReply(SEARCH_EMPTY, "any data analyst jobs in chicago?");
  assert(!/Nothing was invented/.test(r.reply), r.reply);
  assert(/No open roles matched data analyst in Chicago/.test(r.reply));
  assert(/Widen the role or the place/.test(r.reply));
  assert(r.reply.length <= FEEL_CAP);
});

Deno.test("goal echo is said once, and the assumption narration is gone", () => {
  const r = finishReply(GOAL_ECHO, "my goal is data analyst in Chicago");
  assertEquals((r.reply.match(/data analyst in Chicago/g) ?? []).length, 1, r.reply);
  assert(!/These facts are what your searches|assumed beyond/.test(r.reply), r.reply);
  assert(r.reply.length <= FEEL_CAP, `${r.reply.length}`);
  assert(/^Recorded/.test(r.reply), "result first");
});

Deno.test("outbound turn: the safety narration stays", () => {
  const r = finishReply("Dropped. Nothing was sent.", "cancel the Acme application");
  assertEquals(r.reply, "Dropped. Nothing was sent.");
});

Deno.test("over the cap: the draft is its own bubble, word for word, nothing truncated", () => {
  const r = finishReply(DRAFT, "write a note to maya");
  assert(r.parts && r.parts.length === 2, JSON.stringify(r.parts));
  assert(r.parts![1].startsWith("Hi Maya,") && r.parts![1].endsWith("Sam"), r.parts![1]);
  assert(r.parts![0].startsWith("Here's a short note for Maya."), "result first");
  for (const w of ["Maya", "Chicago", "retention", "two questions"]) assert(r.reply.includes(w), w);
});

Deno.test("never drops a number, a link or an approval line", () => {
  const src = "3 roles ready: https://example.com/a\nSay yes to approve exactly these 3. Nothing was sent.";
  const r = finishReply(src, "show me");
  assertEquals(r.reply, src, "an approval in the reply keeps everything");
  const plain = "You have 2 applications in progress, 1 waiting on you. Nothing was sent.";
  assert(/2 applications in progress, 1 waiting on you\./.test(finishReply(plain, "status?").reply));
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
  for (const old of ["What application forms usually ask for.\"", "Your resume is on record — as drafts", "Recorded — your career goal is on your record now", "that one requirement by itself decides this posting", "Whether a SPECIFIC posting accepts it is graded"]) assert(!src.includes(old), old);
  assert(splitCopyable("What application forms usually ask for: contact details, resume, work authorization and sponsorship, education, and links.\nSome add a why-this-company question; demographic questions are voluntary.\nI show you every answer before anything is sent, and ask what your record can't answer.\nName a role and I'll prepare a real one.").prose.length <= FEEL_CAP);
});

Deno.test("R1: the first line is one line, the result, with no paragraph break after it", () => {
  const long = "Done: your account is paused, and I read the pause back. While it is on, nothing new starts, and these refuse to send: new applications, outreach emails, follow-ups and reminders.\n\nIt stays on until you text \"resume career work\".";
  const r = finishReply(long, "remind me to call mom");
  const [first, second] = r.reply.split("\n");
  assertEquals(first, "Done: your account is paused, and I read the pause back.");
  assert(second.trim().length > 0, "no blank paragraph after the first line");
  assert(r.reply.includes("resume career work"), "nothing dropped");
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
  assert(!/Nothing was invented/.test(finishReply(reply, "Show me a File page for getting started with job applications").reply));
});

Deno.test("R9: the budget line is never repeated on a later turn, and a reply is never emptied", async () => {
  const { dropSaidBlockers } = await import("../../supabase/functions/_shared/reply_feel.ts");
  const first = dropSaidBlockers(`Saved.\n${BUDGET_AFTER_REPLY}`, []);
  assert(first.reply.includes(BUDGET_AFTER_REPLY));
  assertEquals(dropSaidBlockers(`Saved.\n${BUDGET_AFTER_REPLY}`, first.newly).reply, "Saved.");
  assertEquals(dropSaidBlockers(BUDGET_AFTER_REPLY, first.newly).reply, BUDGET_AFTER_REPLY);
});
