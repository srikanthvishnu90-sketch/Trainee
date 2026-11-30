// r13 apply lane. Correctness fixes (b) and (c) from the apply-lane audit, and the owner's rulings of 2026-11-29:
//   (b)    a batch's closeout waits until every queued item is final or explicitly handed to the person, and says, in one list,
//          which ones wait on the person (each with its step and link) and which wait on answers;
//   (c)    the final outcome of an application after a hand-off gets its own receipt (the once-ever receipt:<id> key had been used
//          by the hand-off's own "finish this one yourself" text, so the outcome was never said);
//   D-107  one digest per batch: an application approved on a batch card gets no receipt text of its own; a later change is said
//          in ONE update digest, at most once a day per batch, only when the records changed;
//   hand-offs: one message listing every link (the digest), one "done" for all of them, one combined re-check card, one yes.
import { assert, assertEquals } from "jsr:@std/assert@1";
import { type Batch, batchCards, batchCloseoutText, type CloseoutTrack, inBatch, runBatchCloseouts, settledAs, STUCK_DAYS } from "../../supabase/functions/_shared/batch_closeout.ts";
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
  // Review of #897 (B3): a waiting item keeps its record's own line ("not submitted (why)"), then what the person does.
  const wait = lines.filter((l) => / Waiting on you: /.test(l)).join("\n");
  assertEquals(wait.split("\n").length, 3, t);
  assert(/TEST Analyst at Employer 3: not submitted \([^)]*verification[^)]*\)\. Waiting on you: a verification check[^\n]*https:\/\/jobs\.example\.test\/3/.test(wait), wait);
  assert(/TEST Analyst at Employer 4: not submitted \([^)]*sign in[^)]*\)\. Waiting on you: [^\n]*sign in yourself[^\n]*https:\/\/jobs\.example\.test\/4/.test(wait), wait);
  assert(/TEST Analyst at Employer 5: not submitted \([^)]*\)\. Waiting on you: your answers to its questions/.test(wait), wait);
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

// ---------------------------------------------------------------------------------------------------------------- review of #897
// B4 and B5: the card tracks the batch (20261129150000): what each digest said, and whether it is still tracked. A stand-in of the
// card's two columns; the run reads them back each time, as the proactive run's reader does.
function trackedWorld() {
  const card: { seen: Record<string, string>; closedAt: number | null } = { seen: {}, closedAt: null };
  const events: any[] = [];
  const out = memoryAlertStore();
  const track: CloseoutTrack = { async mark(b, m) { card.seen = m.seen; if (m.closed && card.closedAt == null) card.closedAt = m.at; } };
  const ev = { async add(e: any) { events.push(e); } } as any;
  const run = (now: number, jobs: any[], answeredAt: number) => runBatchCloseouts({ outbox: out, now, track, events: ev,
    batches: async () => [{ ...batch(jobs), cardId: "card-1", answeredAt, closedAt: card.closedAt, seen: card.seen }] });
  const texts = () => out.dump().outbox.filter((m: any) => m.key.startsWith("status:closeout:card-1")).map((m: any) => m.text);
  const finished = () => events.filter((e) => e.kind === "application_finished").map((e) => `${e.detail.application}:${e.detail.state}`);
  return { card, run, texts, finished };
}
const D = 86_400_000, T0 = Date.UTC(2026, 10, 1, 15);

Deno.test("B4: a hand-off finished on day 9 is said in an update, not lost: the batch stays tracked until every item is final", async () => {
  const w = trackedWorld();
  const hand = job(2, "needs_user", { reason: "login_required", handoff: { link: "https://jobs.example.test/2" } });
  assertEquals(await w.run(T0 + 3600_000, [job(1, "submitted_unconfirmed"), hand], T0), 1, "the digest, with the hand-off waiting");
  assertEquals(w.card.closedAt, null, "a hand-off is waiting: the batch stays tracked");
  const day9 = [job(1, "submitted_unconfirmed"), job(2, "submitted_unconfirmed", { handoff_done_at: "x" })];
  assertEquals(await w.run(T0 + 9 * D, day9, T0), 1, "day 9: one update");
  assert(/^Update on your batch of 2/.test(w.texts()[1]) && /Employer 2/.test(w.texts()[1]), w.texts()[1]);
  assertEquals(w.card.closedAt, T0 + 9 * D, "every item final: the batch closes");
});

Deno.test("B4: an employer's confirmation email on day 10, after the batch closed, is one update digest, not lost and not one text each", async () => {
  const w = trackedWorld();
  const jobs = [job(1, "submitted_unconfirmed"), job(2, "submitted_unconfirmed")];
  assertEquals(await w.run(T0 + 3600_000, jobs, T0), 1);
  assertEquals(w.card.closedAt, T0 + 3600_000, "all final at the first digest: closed");
  const day10 = [job(1, "submitted_unconfirmed", { email_confirmed_at: "2026-11-11T00:00:00Z" }), job(2, "submitted_unconfirmed", { email_confirmed_at: "2026-11-11T01:00:00Z" })];
  assertEquals(await w.run(T0 + 10 * D, day10, T0), 1, "day 10: one update for both confirmations");
  assertEquals(await w.run(T0 + 10 * D + 3600_000, day10, T0), 0, "nothing new: nothing sent");
  assertEquals(w.texts().length, 2);
});

Deno.test("B4: a worker offline for 8 days: the batch is still tracked when it comes back, and its digest goes then", async () => {
  const w = trackedWorld();
  assertEquals(await w.run(T0 + 60_000, [job(1, "driving"), job(2, "queued")], T0), 0, "still being sent: no digest");
  assertEquals(await w.run(T0 + 8 * D, [job(1, "submitted_unconfirmed"), job(2, "failed", { reason: "x" })], T0), 1, "day 8, back: the digest");
  assertEquals(w.card.closedAt, T0 + 8 * D);
});

Deno.test("B4: a batch still unsettled 14 days after the yes gets a digest naming what is still running, and stops being tracked", async () => {
  const w = trackedWorld();
  const jobs = [job(1, "submitted_unconfirmed"), job(2, "driving")];
  assertEquals(await w.run(T0 + (STUCK_DAYS - 1) * D, jobs, T0), 0, "day 13: still waiting for it");
  assertEquals(await w.run(T0 + (STUCK_DAYS + 1) * D, jobs, T0), 1, "day 15: the digest");
  assert(/Employer 2: still not finished 14 days after your yes/.test(w.texts()[0]), w.texts()[0]);
  assert(w.card.closedAt !== null, "no longer tracked: its outcome gets its own receipt");
  assertEquals(w.finished(), ["j1:submitted_unconfirmed"], "the final one's timeline receipt is written");
});

Deno.test("B5: each application's timeline receipt is written once per outcome, never again by an update digest", async () => {
  const w = trackedWorld();
  const hand = job(2, "needs_user", { reason: "bot_check", handoff: { link: "https://jobs.example.test/2" } });
  await w.run(T0 + 3600_000, [job(1, "submitted_unconfirmed"), hand], T0);
  await w.run(T0 + 2 * D, [job(1, "submitted_unconfirmed"), job(2, "submitted_unconfirmed", { handoff_done_at: "x" })], T0);
  await w.run(T0 + 4 * D, [job(1, "confirmed", { email_confirmed_at: "y", confirmation_mail_hash: "a".repeat(64) }), job(2, "submitted_unconfirmed", { handoff_done_at: "x", email_confirmed_at: "z" })], T0);
  assertEquals(w.finished().sort(), ["j1:confirmed", "j1:submitted_unconfirmed", "j2:submitted_unconfirmed"], "once per application and outcome");
});

Deno.test("B4: a receipt is the batch's only while the batch is tracked, or when the digest that closed it said it final", () => {
  const m = new Map([["u1:h-open", { closed: null, seen: {} }], ["u1:h-closed", { closed: Date.UTC(2026, 10, 10), seen: { a: "submitted_unconfirmed", b: "driving" } }]]);
  assertEquals(inBatch(m, { id: "x", user_id: "u1", payload_hash: "h-open" }), true, "tracked");
  assertEquals(inBatch(m, { id: "a", user_id: "u1", payload_hash: "h-closed" }), true, "said final when it closed: its confirmation is the batch's update");
  assertEquals(inBatch(m, { id: "b", user_id: "u1", payload_hash: "h-closed" }), false, "still running when it closed: its own receipt");
  assertEquals(inBatch(m, { id: "a", user_id: "u1", payload_hash: "other" }), false, "no batch");
});

// ---------------------------------------------------------------------------------------------------------------- review of #902
// N2: at scale every tracked card is read, in pages, not the first 1,000 by answer time, so the newest batch still gets its digest.
function cardsAdmin(cards: any[]) {
  return {
    from(table: string) {
      if (table !== "career_apply_cards") throw new Error(table);
      let rows = cards.slice();
      const sorts: [string, boolean][] = [];
      const get = (r: any, k: string) => k === "closeout_seen->>_open" ? r.closeout_seen?._open ?? null : r[k];
      const q: any = {
        select() { return q; },
        eq(k: string, v: unknown) { rows = rows.filter((r) => get(r, k) === v); return q; },
        is(k: string, v: unknown) { rows = rows.filter((r) => (r[k] ?? null) === v); return q; },
        gte(k: string, v: string) { rows = rows.filter((r) => r[k] != null && r[k] >= v); return q; },
        in(k: string, v: unknown[]) { rows = rows.filter((r) => v.includes(r[k])); return q; },
        order(k: string, o: { ascending: boolean }) { sorts.push([k, o.ascending]); return q; },
        range(a: number, b: number) {
          const s = rows.slice().sort((x, y) => { for (const [k, asc] of sorts) { if (x[k] < y[k]) return asc ? -1 : 1; if (x[k] > y[k]) return asc ? 1 : -1; } return 0; });
          return Promise.resolve({ data: s.slice(a, b + 1), error: null });
        },
      };
      return q;
    },
  };
}
Deno.test("N2: with 1,500 tracked cards every one is read, the newest included; recently closed ones only while an update can still apply", async () => {
  const now = Date.UTC(2026, 10, 30);
  const iso = (t: number) => new Date(t).toISOString();
  const cards = Array.from({ length: 1500 }, (_, i) => ({ id: `t${String(i).padStart(4, "0")}`, user_id: "u1", state: "answered", answered_at: iso(now - (1500 - i) * 60_000), closeout_done_at: null, closeout_seen: {} }));
  cards.push({ id: "c-open", user_id: "u1", state: "answered", answered_at: iso(now - 5 * 86_400_000), closeout_done_at: iso(now - 2 * 86_400_000), closeout_seen: { _open: "1" } } as any);
  cards.push({ id: "c-done", user_id: "u1", state: "answered", answered_at: iso(now - 5 * 86_400_000), closeout_done_at: iso(now - 2 * 86_400_000), closeout_seen: {} } as any);
  cards.push({ id: "c-old", user_id: "u1", state: "answered", answered_at: iso(now - 90 * 86_400_000), closeout_done_at: iso(now - 60 * 86_400_000), closeout_seen: { _open: "1" } } as any);
  const read = await batchCards(cardsAdmin(cards), now, "id");
  const ids = new Set(read.map((c: any) => c.id));
  assertEquals(read.filter((c: any) => c.id.startsWith("t")).length, 1500, "every tracked card, past the first page");
  assert(ids.has("t1499"), "the newest tracked card is read, so it gets its digest");
  assert(ids.has("c-open") && !ids.has("c-done") && !ids.has("c-old"), "closed: only within the window and while an update can still apply");
});


// ---------------------------------------------------------------------------------------------------------------- D-107 reading
// Architect ruling on #902 (2026-11-30): the owner's option read "Individual texts only for something that needs your action". A
// hand-off (needs_user: an emailed code, a verification check, a sign-in) needs the person's action, so it is texted on its own at
// once, even inside a batch; only the routine per-item outcomes (submitted, failed, closed) wait for the digest. The digest then lists
// the hand-off as waiting without prompting for it a second time.
Deno.test("D-107 reading: a batch of 20, item 2 hits email_code while 3-20 still drive: texted now; the later digest does not prompt again", async () => {
  const out = memoryAlertStore();
  const t0 = Date.UTC(2026, 10, 30, 15);
  const row = (n: number, state: string, extra: Record<string, unknown> = {}) => ({ id: `j${n}`, user_id: "u1", company: `Employer ${n}`, state, batched: true, ...extra });
  // Run 1: item 1 sent, item 2 needs the emailed code, items 3-20 still driving (not finished, so not read as receipts).
  const finished1 = [row(1, "submitted_unconfirmed"), row(2, "needs_user", { reason: "email_code", url: "https://jobs.example.test/2" })];
  assertEquals(await runReceipts({ outbox: out, now: t0, finished: async () => finished1 as any }), 1, "the hand-off is texted in the same run");
  const first = out.dump().outbox;
  assertEquals(first.map((m: any) => m.key), ["receipt:j2"], "item 1's routine outcome waits for the digest");
  assert(/Employer 2 is not finished: the employer emailed you a code/.test(first[0].text), first[0].text);
  // The digest's one "done" prompt (DONE_PROMPT) rides the hand-off's own text, once: the digest will not prompt it again.
  assert(first[0].text.endsWith(" When you've done it, say done once and I'll re-check it."), first[0].text);
  assertEquals(first[0].text.split("say done").length, 2);
  const running = batch([job(1, "submitted_unconfirmed"), job(2, "needs_user", { reason: "email_code", handoff: { link: "https://jobs.example.test/2" } }),
    ...Array.from({ length: 18 }, (_, i) => job(i + 3, "driving"))]);
  assertEquals(await runBatchCloseouts({ outbox: out, now: t0, batches: async () => [running] }), 0, "no digest while 3-20 still drive");
  // Later: 3-20 are sent; item 2 still waits on the person. Their receipts are the digest's; the digest goes once.
  const t1 = t0 + 3 * 3600_000;
  const finished2 = [...finished1, ...Array.from({ length: 18 }, (_, i) => row(i + 3, "submitted_unconfirmed"))];
  assertEquals(await runReceipts({ outbox: out, now: t1, finished: async () => finished2 as any }), 0, "no second hand-off text, no per-item receipts");
  const settled = batch([job(1, "submitted_unconfirmed"), job(2, "needs_user", { reason: "email_code", handoff: { link: "https://jobs.example.test/2" } }),
    ...Array.from({ length: 18 }, (_, i) => job(i + 3, "submitted_unconfirmed"))]);
  assertEquals(await runBatchCloseouts({ outbox: out, now: t1, batches: async () => [settled] }), 1, "one digest");
  const digest = out.dump().outbox.filter((m: any) => m.key.startsWith("status:closeout:card-1")).map((m: any) => m.text);
  assertEquals(digest.length, 1);
  const line2 = digest[0].split("\n").find((l: string) => /Employer 2\b/.test(l))!;
  assert(/Waiting on you/.test(line2) && /already texted you/.test(line2), line2);
  assert(!/emailed you a code/.test(line2) && !/https:\/\/jobs\.example\.test\/2/.test(line2), `no second prompt: ${line2}`);
  assert(!/say done once/.test(digest[0]), "no second 'say done' prompt for a hand-off already texted");
  assertEquals(out.dump().outbox.filter((m: any) => m.key.startsWith("receipt:")).length, 1, "exactly one text for the hand-off, none for 1 and 3-20");
});

// Review LOW (D-024): an item still running at the stuck digest whose drive reached Submit cannot be said as not submitted.
Deno.test("D-107 stuck digest: a drive that reached Submit is 'unknown whether it was submitted', never 'not submitted as far as I know'", () => {
  const t = batchCloseoutText(batch([job(1, "submitted_unconfirmed"), job(2, "driving", { vm_phase: "submitting" }), job(4, "driving", { clicked: "2026-11-20T10:00:00Z" }), job(3, "driving")]), { stuck: true })!;
  const l2 = t.split("\n").find((l) => /Employer 2\b/.test(l))!, l3 = t.split("\n").find((l) => /Employer 3\b/.test(l))!;
  assert(/unknown whether it was submitted/.test(l2) && !/not submitted as far as I know/.test(l2), l2);
  assert(/not submitted as far as I know/.test(l3), l3);
  const l4 = t.split("\n").find((l) => /Employer 4/.test(l))!;
  assert(/unknown whether it was submitted/.test(l4), `a recorded Submit click is the same: ${l4}`);
});

// Review LOW: "no" to a hand-off card (single or combined) leaves it: said so, nothing sent, nothing recorded as done or yes.
Deno.test("hand-offs: 'no' to the card leaves it, says so and sends nothing; with no card shown it is not the hand-off's", async () => {
  const one = handoffStore([ready("r1", H("a"))], [{ id: "r1", hash: H("a") }]);
  const r1 = await handoffTurn({ message: "no", userId: "u1", threadId: "t1", store: one.s });
  assertEquals(r1?.status, "declined");
  assert(/Nothing was sent/.test(r1!.reply) && /Co r1/.test(r1!.reply), r1!.reply);
  assertEquals(one.calls, []);
  const two = handoffStore([ready("r1", H("a")), ready("r2", H("b"))], [{ id: "r1", hash: H("a") }, { id: "r2", hash: H("b") }]);
  const r2 = await handoffTurn({ message: "No thanks", userId: "u1", threadId: "t1", store: two.s });
  assertEquals(r2?.status, "declined");
  assert(/both|2/.test(r2!.reply) && /Nothing was sent/.test(r2!.reply), r2!.reply);
  assertEquals(two.calls, []);
  assert(r2!.intent !== HANDOFF_CARD_INTENT, "the card is no longer the thread's last word: a later yes approves nothing");
  assertEquals(await handoffTurn({ message: "no", userId: "u1", threadId: "t1", store: handoffStore([ready("r1", H("a"))], []).s }), null);
});
