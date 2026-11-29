// r13 apply lane. Correctness fixes (b) and (c) from the apply-lane audit, and the owner's rulings of 2026-11-29:
//   (b)    a batch's closeout waits until every queued item is final or explicitly handed to the person, and says, in one list,
//          which ones wait on the person (each with its step and link) and which wait on answers;
//   (c)    the final outcome of an application after a hand-off gets its own receipt (the once-ever receipt:<id> key had been used
//          by the hand-off's own "finish this one yourself" text, so the outcome was never said);
//   D-107  one digest per batch: an application approved on a batch card gets no receipt text of its own; a later change is said
//          in ONE update digest, at most once a day per batch, only when the records changed;
//   hand-offs: one message listing every link (the digest), one "done" for all of them, one combined re-check card, one yes.
import { assert, assertEquals } from "jsr:@std/assert@1";
import { type Batch, batchCloseoutText, runBatchCloseouts, settledAs } from "../../supabase/functions/_shared/batch_closeout.ts";
import { planReceipts, receiptKey } from "../../supabase/functions/_shared/career_apply_receipts.ts";
import { runReceipts } from "../../supabase/functions/_shared/career_proactive_run.ts";
import { memoryAlertStore } from "../../supabase/functions/_shared/career_alert_store.ts";
import { HANDOFF_CARD_INTENT, type HandoffRow, type HandoffStore, handoffTurn } from "../../supabase/functions/_shared/career_apply_handoff.ts";

const job = (n: number, state: string, extra: Record<string, unknown> = {}) => ({ id: `j${n}`, company: `Employer ${n}`, state, ...extra });
const batch = (jobs: ReturnType<typeof job>[]): Batch => ({ key: "status:closeout:card-1", userId: "u1", items: jobs.map((j, i) => ({ n: i + 1, company: String(j.company), result: "queued", title: "TEST Analyst", job: j as any })) });

// ---------------------------------------------------------------------------------------------------------------- (b)
Deno.test("(b) settled: final states, or explicitly handed to the person; queued, driving and a re-check in progress are not", () => {
  for (const s of ["confirmed", "submitted_unconfirmed", "unknown_outcome", "failed"]) assertEquals(settledAs({ state: s }), "final", s);
  assertEquals(settledAs({ state: "not_submitted", reason: "POSTING_CLOSED" }), "final");
  assertEquals(settledAs({ state: "not_submitted", reason: "needs_answers" }), "waiting_on_you");
  assertEquals(settledAs({ state: "needs_user", reason: "login_required" }), "waiting_on_you");
  for (const s of ["queued", "driving"]) assertEquals(settledAs({ state: s }), null, s);
});

Deno.test("(b) no closeout while any item is still running; a hand-off being re-checked holds it too", () => {
  assertEquals(batchCloseoutText(batch([job(1, "submitted_unconfirmed"), job(2, "driving")])), null);
  assertEquals(batchCloseoutText(batch([job(1, "submitted_unconfirmed"), job(2, "queued", { handoff_done_at: "2026-11-29T10:00:00Z" })])), null);
});

Deno.test("(b) the closeout says every outcome, then the ones waiting on the person in ONE list with each link and one 'done'", () => {
  const t = batchCloseoutText(batch([
    job(1, "submitted_unconfirmed", { confirmation_id: "GH-1001" }), job(2, "not_submitted", { reason: "POSTING_CLOSED" }),
    job(3, "needs_user", { reason: "bot_check", handoff: { link: "https://jobs.example.test/3" } }),
    job(4, "needs_user", { reason: "login_required", handoff: { link: "https://jobs.example.test/4" } }),
    job(5, "not_submitted", { reason: "needs_answers" }),
  ]))!;
  assert(t.startsWith("Your batch of 5 is closed out, from the records:\n"), t);
  assert(/Employer 1/.test(t) && /Employer 2[^\n]*not submitted/.test(t), t);
  const lines = t.split("\n").slice(1);
  assertEquals(lines.length, 5, "one line per application, as the closeout always was");
  const wait = lines.filter((l) => l.startsWith("Waiting on you, nothing sent: ")).join("\n");
  assertEquals(wait.split("\n").length, 3, t);
  assert(/TEST Analyst at Employer 3: a verification check[^\n]*https:\/\/jobs\.example\.test\/3/.test(wait), wait);
  assert(/TEST Analyst at Employer 4: [^\n]*sign in yourself[^\n]*https:\/\/jobs\.example\.test\/4/.test(wait), wait);
  assert(/TEST Analyst at Employer 5: waiting on your answers/.test(wait), wait);
  assert(/say done once and I'll re-check all of them together\.$/.test(lines.at(-1)!), lines.at(-1));
  // A handed-off item is never said as submitted or sent.
  assert(!/Employer 3[^\n]*\b(Submitted|Sent)\b/.test(t) && !/Employer 4[^\n]*\b(Submitted|Sent)\b/.test(t), t);
});

// ---------------------------------------------------------------------------------------------------------------- D-107
Deno.test("D-107: one digest; a rerun sends nothing; an update only after the records change and at most once a day", async () => {
  const out = memoryAlertStore();
  const jobs = [job(1, "submitted_unconfirmed"), job(2, "needs_user", { reason: "bot_check", handoff: { link: "https://jobs.example.test/2" } })];
  const t0 = Date.UTC(2026, 10, 29, 15);
  assertEquals(await runBatchCloseouts({ outbox: out, now: t0, batches: async () => [batch(jobs)] }), 1);
  assertEquals(await runBatchCloseouts({ outbox: out, now: t0 + 60_000, batches: async () => [batch(jobs)] }), 0, "a rerun: nothing");
  // The hand-off is finished and sent two hours later: the records changed, but the last digest is under a day old.
  const after = [jobs[0], job(2, "submitted_unconfirmed", { handoff_done_at: "2026-11-29T16:00:00Z" })];
  assertEquals(await runBatchCloseouts({ outbox: out, now: t0 + 2 * 3600_000, batches: async () => [batch(after)] }), 0, "within a day: held for the update");
  assertEquals(await runBatchCloseouts({ outbox: out, now: t0 + 25 * 3600_000, batches: async () => [batch(after)] }), 1, "next day: one update");
  assertEquals(await runBatchCloseouts({ outbox: out, now: t0 + 50 * 3600_000, batches: async () => [batch(after)] }), 0, "unchanged: no second update");
  const texts = out.dump().outbox.filter((m: any) => m.key.startsWith("status:closeout:card-1")).map((m: any) => m.text);
  assertEquals(texts.length, 2);
  assert(texts[1].startsWith("Update on your batch of 2, from the records:"), texts[1]);
  assert(!/Waiting on you/.test(texts[1]), texts[1]);
});

Deno.test("D-107: an application approved on a batch card gets no receipt text; one outside a batch still does", async () => {
  const out = memoryAlertStore();
  const rows = [{ id: "a1", user_id: "u1", company: "Batch Co", state: "submitted_unconfirmed", batched: true }, { id: "a2", user_id: "u1", company: "Solo Co", state: "submitted_unconfirmed" }];
  assertEquals(await runReceipts({ outbox: out, now: Date.UTC(2026, 10, 29), finished: async () => rows as any }), 1);
  assertEquals(out.dump().outbox.map((m: any) => m.key), ["receipt:a2"]);
});

// ---------------------------------------------------------------------------------------------------------------- (c)
Deno.test("(c) reproduced: a hand-off's receipt, then the person's step and the send; the final outcome now gets its own receipt", async () => {
  const out = memoryAlertStore();
  const t = Date.UTC(2026, 10, 29);
  const handed = { id: "h1", user_id: "u1", company: "Wall Co", state: "needs_user", reason: "login_required", url: "https://jobs.example.test/h1" };
  assertEquals(await runReceipts({ outbox: out, now: t, finished: async () => [handed] as any }), 1, "the hand-off is said");
  // The person signs in, says done, the re-check passes, they say yes, the VM sends it: the same row ends submitted_unconfirmed.
  const sent = { ...handed, state: "submitted_unconfirmed", reason: null, handoff_done_at: "2026-11-29T01:00:00Z" };
  assertEquals(await runReceipts({ outbox: out, now: t + 3600_000, finished: async () => [sent] as any }), 1, "the outcome is said");
  const keys = out.dump().outbox.map((m: any) => m.key);
  assertEquals(keys, ["receipt:h1", "receipt:h1:after-handoff"]);
  assert(/^Sent to Wall Co/.test(out.dump().outbox[1].text), out.dump().outbox[1].text);
  // Before the fix both were keyed receipt:h1, so the second enqueue was refused as a duplicate: nothing was said.
  assertEquals(receiptKey({ id: "h1", state: "submitted_unconfirmed" }), "receipt:h1", "an application with no hand-off keeps its key");
  assertEquals(planReceipts([sent as any], t)[0].key, "receipt:h1:after-handoff");
});

// ---------------------------------------------------------------------------------------------------------------- hand-offs
function handoffStore(rows: HandoffRow[], shownAll: { id: string; hash: string }[] = []) {
  const calls: string[] = [];
  const s: HandoffStore = {
    async rows() { return rows; },
    async done(_u, id) { calls.push(`done:${id}`); return { ok: true }; },
    async yes(_u, id, h) { calls.push(`yes:${id}:${h}`); return { ok: true }; },
    async lastShown() { return shownAll[0] ?? null; },
    async lastShownAll() { return shownAll; },
  };
  return { s, calls };
}
const wall = (id: string, reason: string): HandoffRow => ({ id, company: `Co ${id}`, state: "needs_user", reason, handoff_done_at: null, evidence: { handoff: { step: "sign in", link: `https://jobs.example.test/${id}` } } });
const ready = (id: string, h: string): HandoffRow => ({ id, company: `Co ${id}`, state: "needs_user", reason: "ready_for_yes", handoff_done_at: "2026-11-29T10:00:00Z", evidence: { answers_card: { hash: h, answers: [{ field: "Email", value: "t@example.test" }] } } });
const H = (c: string) => c.repeat(64);

Deno.test("hand-offs: one 'done' re-checks every waiting hand-off at once, in one reply", async () => {
  const { s, calls } = handoffStore([wall("a", "login_required"), wall("b", "bot_check"), wall("c", "login_required")]);
  const r = (await handoffTurn({ message: "done", userId: "u1", threadId: "t1", store: s }))!;
  assertEquals(calls, ["done:a", "done:b", "done:c"]);
  assert(/re-opening 3 of 3/.test(r.reply) && /one card/.test(r.reply), r.reply);
});

Deno.test("hand-offs: every re-checked one on one card; one yes approves each by its own id and hash", async () => {
  const rows = [ready("a", H("a")), ready("b", H("b"))];
  const shown = (await handoffTurn({ message: "done", userId: "u1", threadId: "t1", store: handoffStore(rows).s }))!;
  assertEquals(shown.intent, HANDOFF_CARD_INTENT);
  assertEquals(shown.meta?.handoff_cards, [{ id: "a", hash: H("a") }, { id: "b", hash: H("b") }]);
  assert(/Reply yes to submit exactly these 2/.test(shown.reply), shown.reply);
  const { s, calls } = handoffStore(rows, [{ id: "a", hash: H("a") }, { id: "b", hash: H("b") }]);
  const yes = (await handoffTurn({ message: "yes", userId: "u1", threadId: "t1", store: s }))!;
  assertEquals(calls, [`yes:a:${H("a")}`, `yes:b:${H("b")}`]);
  assert(/^Submitting 2 of 2\./.test(yes.reply), yes.reply);
});

Deno.test("hand-offs: a card whose page changed since it was shown is not sent; the others still are", async () => {
  const rows = [ready("a", H("a")), ready("b", H("c"))];
  const { s, calls } = handoffStore(rows, [{ id: "a", hash: H("a") }, { id: "b", hash: H("b") }]);
  const yes = (await handoffTurn({ message: "yes", userId: "u1", threadId: "t1", store: s }))!;
  assertEquals(calls, [`yes:a:${H("a")}`]);
  assert(/Submitting 1 of 2/.test(yes.reply) && /Co b: not sent/.test(yes.reply), yes.reply);
});

Deno.test("hand-offs: a single hand-off keeps its own wording, unchanged", async () => {
  const r = (await handoffTurn({ message: "done", userId: "u1", threadId: "t1", store: handoffStore([wall("a", "login_required")]).s }))!;
  assert(/^Co a: thanks\. I'm re-opening the application in my own browser/.test(r.reply), r.reply);
});
