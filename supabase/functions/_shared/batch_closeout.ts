// D-107 (owner, 2026-11-29, "One digest per batch"; supersedes the 2026-11-09 clarification that each application of a batch "still
// gets its own receipt"). One yes to a card approves exactly the set it showed (career_apply_card_answer_as, bound to the set hash)
// and every application in it is sent. The batch then gets ONE digest, from the records alone (spec B.3, application_review.ts
// closeoutLine), one line per application, once every queued item is settled (final, or explicitly handed to the person): each
// outcome with what proves it, each one waiting on the person with its step and link (one "done" re-checks all of them), each held
// back by an unanswered question named with that question. Its applications get no routine receipt text of their own while the batch
// is tracked (career_apply_receipts.ts, career-proactive/index.ts); a hand-off needs the person's action and is texted at once
// (architect ruling on #902: "Individual texts only for something that needs your action"), and the digest does not prompt it again. A later change is ONE update digest, at most once a day.
// A batch is TRACKED (career_apply_cards.closeout_done_at null, 20261129150000) until every item in it is final, with no day window;
// one still unsettled STUCK_DAYS after the yes gets a digest naming what is still running and stops being tracked (each later outcome
// then gets its own receipt). After it closes, an employer's confirmation email of one of its items is said in an update digest for
// QUEUE_LOOKBACK_DAYS (the same window the confirmation reader uses), never one text each. What each digest said is kept on the card
// (closeout_seen), so a change is detected per application and each application's timeline receipt (application_finished) is
// written once per outcome. A card that queued nothing gets no digest (nothing went). Keyed "status:closeout:<card id>#<n>".
import { closeoutLine, closeoutText, narrowQuestion, openQuestionsFor, type RecordRow, type ReviewItem } from "./application_review.ts";
import { type EventStore, recordEvent } from "./agent/timeline.ts";

// r13 apply lane, correctness fix (b): an item is SETTLED only when it is final, or explicitly handed to the person.
//   final         confirmed, submitted_unconfirmed, unknown_outcome, failed, and not_submitted for a reason that ends it;
//   waiting_on_you needs_user (a hand-off: a check, a sign-in, a code), or not_submitted / needs_answers (its questions are asked
//                 and it is prepared again once they are answered).
// Anything else (queued, driving, a hand-off being re-checked) is still running, and the batch waits. Before, needs_user and every
// not_submitted counted as finished, so the closeout went before hand-offs and re-prepared items had ended, and said nothing of
// them waiting on the person.
export const FINAL = new Set(["confirmed", "submitted_unconfirmed", "unknown_outcome", "failed"]);
const REPREPARED = new Set(["needs_answers"]);
export type Settled = "final" | "waiting_on_you";
export function settledAs(j: { state: string; reason?: string | null }): Settled | null {
  if (FINAL.has(j.state)) return "final";
  if (j.state === "not_submitted") return REPREPARED.has(String(j.reason ?? "")) ? "waiting_on_you" : "final";
  if (j.state === "needs_user") return "waiting_on_you";
  return null;
}
// The card's own refusal words (career_apply_card_answer_as results), said as what happened: none of these was sent.
const NOT_QUEUED: Record<string, string> = {
  declined: "you did not approve it", changed: "it changed after the card was shown, so the yes did not cover it",
  daily_cap: "today's application limit was reached", company_cooldown: "another application to this employer went out recently",
  duplicate: "an application to this posting is already on record", no_resume: "no confirmed resume was on file",
  stale: "the posting's details went out of date", pace_unreadable: "the send limits could not be read",
  refused: "the queue refused it",
};

export interface BatchItem {
  n: number; company: string; result: string; title?: string | null;
  job?: (RecordRow & { id?: string; handoff_done_at?: string | null; vm_phase?: string | null; clicked?: string | null; handoff?: { link?: string | null; step?: string | null } | null }) | null; // the queue's row for a queued item (null: not found yet)
  held?: { label: string; options?: string[] } | null; // a declined item still held by an unanswered required question
  // Architect ruling on #902: a hand-off already texted on its own (its receipt:<id> is in the outbox); the digest lists it as
  // waiting without its step, link or "say done" again.
  texted?: boolean;
}
export interface Batch {
  key: string; userId: string; items: BatchItem[]; tz?: string | null;
  // 20261129150000: the card's own tracking (absent: a caller without it, the older behaviour by outbox key).
  cardId?: string; answeredAt?: number | null; closedAt?: number | null; seen?: Record<string, string> | null;
}
// The batch is tracked until every item in it is final; STUCK_DAYS after the yes, a batch still not settled gets its digest anyway.
export const STUCK_DAYS = 14;
// How long after a batch closes an employer's confirmation of one of its items is still said in its update digest; the confirmation
// reader (career_apply_confirm.ts) looks back as far, so the two never disagree.
export const QUEUE_LOOKBACK_DAYS = 45;

// Null until every item the yes queued is settled (or when it queued none). The items waiting on the person are said apart, at
// the end, in one list: each with what they do and its link (owner, 2026-11-29: hand-offs are one message listing every link and
// one "done"), and the questions still to answer.
export function batchCloseoutText(b: Batch, o: { update?: boolean; stuck?: boolean } = {}): string | null {
  const queued = b.items.filter((i) => i.result === "queued");
  if (!queued.length || (!o.stuck && queued.some((i) => !i.job || !settledAs(i.job)))) return null;
  const done = queued.filter((i) => i.job && settledAs(i.job) === "final"), waiting = queued.filter((i) => i.job && settledAs(i.job) === "waiting_on_you");
  const running = queued.filter((i) => !i.job || !settledAs(i.job));
  const rows = done.map((i) => ({ ...i.job!, company: i.job!.company ?? i.company, title: i.job!.title ?? i.title ?? null }));
  const held: ReviewItem[] = [], skipped: string[] = [];
  for (const i of b.items.filter((x) => x.result !== "queued")) {
    if (i.held) {
      held.push({ employer: i.company, role: i.title ?? null, unresolved: [{ question: i.held.label, fact: "", ask: narrowQuestion({ label: i.held.label, company: i.company, options: i.held.options }) }] } as unknown as ReviewItem);
    } else {
      const name = `${i.title ? `${i.title} at ` : ""}${i.company}`;
      skipped.push(`${name.charAt(0).toUpperCase()}${name.slice(1)}: not sent (${NOT_QUEUED[i.result] ?? "it was not approved"}).`);
    }
  }
  const body = [closeoutText(rows, { tz: b.tz, held }), ...skipped].filter(Boolean).join("\n");
  // One line per application, as the closeout always was. A waiting one keeps its record's own line (closeoutLine: "not submitted
  // (why)") and says what the person does, with the link.
  const wait = waiting.map((i) => {
    const row = { ...i.job!, company: i.job!.company ?? i.company, title: i.job!.title ?? i.title ?? null }, h = i.job!.handoff ?? null;
    const link = h?.link && /^https:\/\/\S+$/.test(h.link) ? ` ${h.link}` : "";
    if (i.job!.state === "not_submitted") return `${closeoutLine(row, b.tz)} Waiting on you: your answers to its questions; it is prepared again once they are answered.`;
    if (i.texted) return `${closeoutLine(row, b.tz)} Waiting on you: the step I already texted you about for this one.`;
    return `${closeoutLine(row, b.tz)} Waiting on you: ${WAITING[String(i.job!.reason ?? "")] ?? "a step only you can take"}.${link}`;
  });
  const handed = waiting.filter((i) => i.job!.state === "needs_user" && !i.texted).length;
  if (wait.length && handed) wait[wait.length - 1] += DONE_PROMPT(handed);
  // A batch unsettled STUCK_DAYS after the yes: what is still running, said as that; its outcome comes in its own message.
  const still = running.map((i) => {
    const name = `${i.title ? `${i.title} at ` : ""}${i.job?.company ?? i.company}`;
    // Review LOW (D-024): a drive that reached Submit (vm_phase 'submitting', or a recorded Submit click) may have landed: unknown.
    const reached = i.job?.vm_phase === "submitting" || !!i.job?.clicked;
    return `${name.charAt(0).toUpperCase()}${name.slice(1)}: still not finished ${STUCK_DAYS} days after your yes, with no outcome on record; ${reached ? "its drive reached Submit, so it is unknown whether it was submitted" : "it is not submitted as far as I know"}, I won't send it twice, and I'll tell you in its own message what happens to it.`;
  });
  const tail = [...wait, ...still].length ? `\n${[...wait, ...still].join("\n")}` : "";
  return `${o.update ? `Update on your batch of ${b.items.length}` : `Your batch of ${b.items.length} is closed out`}, from the records:\n${body}${tail}`;
}
// The one "done" prompt for hand-offs: the digest's waiting list, and a batched hand-off's own text (runReceipts). "done" re-checks
// every hand-off waiting on the person (career_apply_handoff.ts handoffTurn), so it binds to that application in either place.
export const DONE_PROMPT = (handed: number) => ` When you've done ${handed > 1 ? "them" : "it"}, say done once and I'll re-check ${handed > 1 ? "all of them together" : "it"}.`;
// What a hand-off asks of the person, in one clause (career_apply_receipts.ts NEEDS_YOU, shortened for the list).
const WAITING: Record<string, string> = {
  bot_check: "a verification check only you can complete (Trainee never solves one): open the link, complete it, then press Submit",
  login_required: "the employer's site needs you to sign in yourself first (Trainee never signs in for you)",
  email_code: "the employer emailed you a code to finish it", captcha: "the page asks you to complete a verification",
  ready_for_yes: "re-checked after your step; its exact answers are waiting for your yes (say done to see them)",
};

// D-107 (owner, 2026-11-29, "One digest per batch"): after the batch's digest, a later change (a hand-off finished and sent, a
// re-prepared item sent, an employer's confirmation email) is said in ONE update digest, at most once a day per batch, never one
// text each. The fingerprint is every item's state and email confirmation; an update goes only when it differs from the one the
// last digest of this batch was sent for.
export function batchFingerprint(b: Batch): string {
  const v = b.items.filter((i) => i.result === "queued").map((i) => `${i.n}:${i.job?.state ?? "-"}:${i.job?.email_confirmed_at ? "e" : ""}`).join("|");
  let h = 0x811c9dc5;
  for (let k = 0; k < v.length; k++) { h ^= v.charCodeAt(k); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, "0");
}

export interface CloseoutOutbox {
  enqueue(userId: string, m: { key: string; kind: "status"; text: string; at: number }): Promise<boolean>;
  // D-107: the newest text already queued under a key prefix (the batch's digest and its updates), with when it was queued.
  latest?(userId: string, keyPrefix: string): Promise<{ key: string; at: number } | null>;
}
// 20261129150000: what the last digest of a batch said (closeout_seen: each application's state, ":e" once its employer's email
// confirmed it, and "_at", when) and whether the batch stopped being tracked (closeout_done_at).
export interface CloseoutTrack { mark(b: Batch, m: { seen: Record<string, string>; closed: boolean; at: number }): Promise<void> }
const DAY = 86_400_000;
const idOf = (i: BatchItem) => String(i.job?.id ?? `n${i.n}`);
const stateOf = (t: string | undefined) => String(t ?? "").replace(/:e$/, "");
// "_open": the digest left an item an employer's email can still confirm (sent, not yet confirmed by email). A closed card is read
// for its confirmation update only while it is open (batchCards).
const CONFIRMABLE = new Set(["submitted_unconfirmed", "confirmed", "unknown_outcome"]);
function withOpen(seen: Record<string, string>): Record<string, string> {
  const out = { ...seen };
  delete out._open;
  if (Object.entries(out).some(([k, t]) => !k.startsWith("_") && CONFIRMABLE.has(stateOf(t)) && !t.endsWith(":e"))) out._open = "1";
  return out;
}
// A state the digest said was final (settledAs "final"), from what it kept.
const finalToken = (t: string | undefined) => !!t && FINAL.has(stateOf(t));
const token = (i: BatchItem) => `${i.job?.state ?? "-"}${i.job?.email_confirmed_at ? ":e" : ""}`;
// Each application's own receipt on the person's timeline (WO-027's application_finished, source "receipt"): written once per
// application and outcome, when a digest first says that outcome (review of #897, B5: before, every update wrote them all again).
async function recordFinal(events: EventStore | null | undefined, b: Batch, now: number, seen: Record<string, string>, only?: (i: BatchItem) => boolean) {
  if (!events) return;
  for (const i of b.items) {
    const j = i.job;
    if (i.result !== "queued" || !j || settledAs(j) !== "final" || stateOf(seen[idOf(i)]) === j.state || (only && !only(i))) continue;
    await recordEvent(events, { user_id: b.userId, at: now, kind: "application_finished", subject: j.company ?? i.company,
      detail: { application: j.id ?? null, state: j.state, reason: j.reason ?? null, confirmation_id: j.confirmation_id ?? null, in_digest: b.key }, source: "receipt" });
  }
}
export async function runBatchCloseouts(o: { outbox: CloseoutOutbox; now: number; batches: () => Promise<Batch[]>; events?: EventStore | null; track?: CloseoutTrack | null }): Promise<number> {
  let n = 0;
  for (const b0 of await o.batches()) {
    const b = await withTexted(o.outbox, b0);
    if (o.track && b.cardId) { if (await trackedCloseout(o, b)) n++; continue; }
    // A caller without the card's tracking: by the outbox key alone. The first digest records each final item's timeline receipt;
    // an update records none (it cannot tell which outcome is new), so none is written twice.
    const fp = batchFingerprint(b);
    const last = o.outbox.latest ? await o.outbox.latest(b.userId, b.key) : null;
    if (!last) {
      const text = batchCloseoutText(b);
      if (text && (await o.outbox.enqueue(b.userId, { key: o.outbox.latest ? `${b.key}#${fp}` : b.key, kind: "status", text, at: o.now }))) {
        n++;
        await recordFinal(o.events, b, o.now, {});
      }
      continue;
    }
    if (last.key.endsWith(`#${fp}`) || o.now - last.at < DAY) continue;
    const text = batchCloseoutText(b, { update: true });
    if (text && (await o.outbox.enqueue(b.userId, { key: `${b.key}#${fp}`, kind: "status", text, at: o.now }))) n++;
  }
  return n;
}
// Architect ruling on #902: each hand-off of the batch whose own text (receipt:<id>, career_apply_receipts.ts receiptKey) is already
// in the outbox is marked texted. An outbox that cannot say (no `latest`) marks none: the digest then prompts, as before.
async function withTexted(outbox: CloseoutOutbox, b: Batch): Promise<Batch> {
  if (!outbox.latest) return b;
  const items: BatchItem[] = [];
  for (const i of b.items) {
    const j = i.job;
    items.push(i.result === "queued" && j?.id && j.state === "needs_user" && (await outbox.latest(b.userId, `receipt:${j.id}`)) ? { ...i, texted: true } : i);
  }
  return { ...b, items };
}
async function trackedCloseout(o: { outbox: CloseoutOutbox; now: number; events?: EventStore | null; track?: CloseoutTrack | null }, b: Batch): Promise<boolean> {
  const queued = b.items.filter((i) => i.result === "queued");
  if (!queued.length) return false;
  const seen = { ...(b.seen ?? {}) };
  const now: Record<string, string> = Object.fromEntries(queued.map((i) => [idOf(i), token(i)]));
  const settled = queued.every((i) => i.job && settledAs(i.job)), final = queued.every((i) => i.job && settledAs(i.job) === "final");
  // `wasClosed`: the batch had already closed; an item still running then had its own receipt (and its timeline entry) since.
  const send = async (text: string | null, closed: boolean, wasClosed = false) => {
    if (!text) return false;
    if (!(await o.outbox.enqueue(b.userId, { key: `${b.key}#${Math.floor(o.now / 1000)}`, kind: "status", text, at: o.now }))) return false;
    // After the close, only an item that was final then is still the batch's (inBatch); one still running then has its own receipt.
    await recordFinal(o.events, b, o.now, seen, wasClosed ? (i) => finalToken(seen[idOf(i)]) : undefined);
    await o.track!.mark(b, { seen: withOpen({ ...now, _at: String(o.now) }), closed, at: o.now });
    return true;
  };
  const at = Number(seen._at ?? NaN);
  if (b.closedAt == null) {
    const stuck = !settled && b.answeredAt != null && o.now - b.answeredAt > STUCK_DAYS * DAY;
    if (!Number.isFinite(at)) {
      // A batch whose digest went before its card was tracked (the outbox already holds status:closeout:<card>): what it said is
      // taken as the current records, quietly, so it is never closed out twice.
      const last = o.outbox.latest ? await o.outbox.latest(b.userId, b.key) : null;
      if (last) { await o.track!.mark(b, { seen: withOpen({ ...now, _at: String(last.at) }), closed: final, at: o.now }); return false; }
      if (!settled && !stuck) return false;
      return await send(batchCloseoutText(b, { stuck }), final || stuck);
    }
    const changed = queued.some((i) => seen[idOf(i)] !== now[idOf(i)]);
    if (!changed) { if (final) await o.track!.mark(b, { seen: withOpen(seen), closed: true, at: o.now }); return false; }
    if ((!settled && !stuck) || o.now - at < DAY) return false;
    return await send(batchCloseoutText(b, { update: true, stuck }), final || stuck);
  }
  // Closed: only an employer's confirmation email of one of its items is said, in one update, at most once a day; every other change
  // (an item still running when it closed, finishing later) has its own receipt.
  const confirmed = queued.some((i) => finalToken(seen[idOf(i)]) && i.job?.email_confirmed_at && !String(seen[idOf(i)] ?? "").endsWith(":e"));
  if (!confirmed || (Number.isFinite(at) && o.now - at < DAY)) return false;
  return await send(batchCloseoutText(b, { update: true, stuck: true }), true, true);
}

// The batches to look at: every answered card still tracked (closeout_done_at null), with no day window, and every one closed within
// QUEUE_LOOKBACK_DAYS (an employer's confirmation of one of its items is said in its update). Each with its items' outcomes and, for a
// queued one, the queue's row for that exact payload (user, posting and payload hash: the card's own binding). A project without
// 20261129150000 reads the cards answered since `sinceIso`, as before, untracked.
// Review of #902 (N2): every TRACKED card, in pages until done (no cap: with more than a page of them the newest one is still read,
// so it still gets its digest, and the stuck rule still fires), then the cards closed within QUEUE_LOOKBACK_DAYS whose digest left
// an item that can still be confirmed (closeout_seen _open), newest first, also paged. `users` narrows both reads to some people.
export const PAGE = 1000;
// deno-lint-ignore no-explicit-any
export async function batchCards(admin: any, now: number, cols: string, users?: string[]): Promise<any[]> {
  const closedSince = new Date(now - QUEUE_LOOKBACK_DAYS * DAY).toISOString();
  // deno-lint-ignore no-explicit-any
  const paged = async (q: () => any, what: string) => {
    // deno-lint-ignore no-explicit-any
    const out: any[] = [];
    for (let from = 0; ; from += PAGE) {
      const r = await q().range(from, from + PAGE - 1);
      if (r.error) throw new Error(`${what}: ${r.error.message}`);
      out.push(...(r.data ?? []));
      if ((r.data ?? []).length < PAGE) return out;
    }
  };
  const base = () => { const q = admin.from("career_apply_cards").select(cols).eq("state", "answered"); return users ? q.in("user_id", users) : q; };
  const tracked = await paged(() => base().is("closeout_done_at", null).order("answered_at", { ascending: true }).order("id", { ascending: true }), "read the tracked cards");
  const closed = await paged(() => base().gte("closeout_done_at", closedSince).eq("closeout_seen->>_open", "1").order("closeout_done_at", { ascending: false }).order("id", { ascending: true }), "read the recently closed cards");
  return [...tracked, ...closed];
}
// deno-lint-ignore no-explicit-any
export function supabaseBatches(admin: any) {
  // deno-lint-ignore no-explicit-any
  const must = (r: any, what: string) => { if (r.error) throw new Error(`${what}: ${r.error.message}`); return r.data ?? []; };
  return async (sinceIso: string): Promise<Batch[]> => {
    let cards: any[];
    let tracked = true;
    try {
      cards = await batchCards(admin, Date.now(), "id,user_id,items,answer,answered_at,closeout_seen,closeout_done_at");
    } catch (e) {
      if (!/closeout_(seen|done_at)/.test(String((e as Error)?.message))) throw e;
      tracked = false;
      cards = must(await admin.from("career_apply_cards").select("id,user_id,items,answer").eq("state", "answered").gte("answered_at", sinceIso).limit(500), "read the answered cards");
    }
    const out: Batch[] = [];
    for (const c of cards) {
      // deno-lint-ignore no-explicit-any
      const items: any[] = Array.isArray(c.items) ? c.items : [], results: any[] = Array.isArray(c.answer?.results) ? c.answer.results : [];
      if (!results.some((r) => r?.result === "queued")) continue;
      const ids = items.map((i) => String(i.prepared_id ?? "")).filter(Boolean);
      // deno-lint-ignore no-explicit-any
      const prepared: any[] = ids.length ? must(await admin.from("career_apply_prepared").select("id,job_id,company,payload_hash,state,title:payload->>title").eq("user_id", c.user_id).in("id", ids), "read the batch's prepared applications") : [];
      const byId = new Map(prepared.map((p) => [p.id, p]));
      const jobIds = prepared.map((p) => p.job_id);
      // deno-lint-ignore no-explicit-any
      const jobs: any[] = jobIds.length ? must(await admin.from("career_apply_jobs").select("id,job_id,company,state,reason,confirmation_id,email_confirmed_at,confirmation_mail_hash,claimed_at,payload_hash,title:payload->>title,handoff_done_at,handoff:evidence->handoff,vm_phase,clicked:evidence->>clicked_at").eq("user_id", c.user_id).in("job_id", jobIds), "read the batch's applications") : [];
      const open = await openQuestionsFor(admin, c.user_id, prepared.filter((p) => p.state === "ready").map((p) => p.job_id));
      out.push({ key: `status:closeout:${c.id}`, userId: c.user_id,
        ...(tracked ? { cardId: c.id, answeredAt: c.answered_at ? Date.parse(c.answered_at) : null, closedAt: c.closeout_done_at ? Date.parse(c.closeout_done_at) : null, seen: (c.closeout_seen ?? {}) as Record<string, string> } : {}),
        items: items.map((it) => {
        const p = byId.get(String(it.prepared_id)), r = results.find((x) => Number(x?.n) === Number(it.n));
        const job = p ? jobs.find((j) => j.job_id === p.job_id && j.payload_hash === it.payload_hash) ?? null : null;
        const q = p && p.state === "ready" ? open.find((x) => (x.job_ids ?? []).includes(p.job_id)) : undefined;
        return { n: Number(it.n), company: String(r?.company ?? p?.company ?? "the employer"), title: p?.title ?? null, result: String(r?.result ?? "declined"),
          job: job ? { ...job, sent_at: job.claimed_at ?? null } : null, held: q ? { label: q.label, options: q.options } : null };
      }) });
    }
    return out;
  };
}
// deno-lint-ignore no-explicit-any
export function supabaseCloseoutTrack(admin: any): CloseoutTrack {
  return {
    async mark(b, m) {
      // The close time is set once: a closed batch's confirmation update never moves it (the window counts from the close).
      const patch: Record<string, unknown> = { closeout_seen: m.seen };
      if (m.closed && b.closedAt == null) patch.closeout_done_at = new Date(m.at).toISOString();
      const r = await admin.from("career_apply_cards").update(patch).eq("id", b.cardId).eq("user_id", b.userId);
      if (r.error) throw new Error(`keep what the batch's digest said: ${r.error.message}`);
    },
  };
}

// D-107: which of these applications belong to a batch, by payload hash: user_id:payload_hash -> the batch's close time (null while
// it is tracked). An application is said in its batch's digest, never a receipt text of its own, while the batch is tracked, or for an
// outcome it already had when the batch closed (that digest said it). Every answered card closed within QUEUE_LOOKBACK_DAYS is read,
// the confirmation reader's own window. A project without 20261129150000: the cards answered since `sinceIso`, untracked (null).
// deno-lint-ignore no-explicit-any
export type BatchOf = { closed: number | null; seen: Record<string, string> };
export async function batchedPayloads(admin: any, rows: { user_id: string; payload_hash?: string | null }[], sinceIso: string): Promise<Map<string, BatchOf>> {
  const users = [...new Set(rows.map((r) => r.user_id))], out = new Map<string, BatchOf>();
  for (let i = 0; i < users.length; i += 200) {
    const part = users.slice(i, i + 200);
    // deno-lint-ignore no-explicit-any
    let r: { data: any[]; error: null | { message: string } };
    try { r = { data: await batchCards(admin, Date.now(), "user_id,items,closeout_done_at,closeout_seen", part), error: null }; } catch (e) {
      if (!/closeout_(seen|done_at)/.test(String((e as Error)?.message))) throw e;
      r = await admin.from("career_apply_cards").select("user_id,items").eq("state", "answered").gte("answered_at", sinceIso).in("user_id", part).limit(2000);
    }
    if (r.error) throw new Error(`read the answered cards: ${r.error.message}`);
    // deno-lint-ignore no-explicit-any
    for (const c of r.data ?? []) for (const it of (Array.isArray(c.items) ? c.items : []) as any[]) {
      if (!it?.payload_hash) continue;
      const k = `${c.user_id}:${it.payload_hash}`, closed = c.closeout_done_at ? Date.parse(c.closeout_done_at) : null, had = out.get(k);
      // Two cards with one payload (a re-shown card): the one still tracked wins, else the latest close.
      if (!had || closed === null || (had.closed !== null && closed > had.closed)) out.set(k, { closed, seen: (c.closeout_seen ?? {}) as Record<string, string> });
    }
  }
  return out;
}
// A receipt row is its batch's (no text of its own) while the batch is tracked, or when the digest that closed it said it final (its
// later confirmation goes in the batch's update). An item still running when the batch closed gets its own receipt.
export function inBatch(m: Map<string, BatchOf>, r: { id?: string; user_id: string; payload_hash?: string | null }): boolean {
  const b = m.get(`${r.user_id}:${r.payload_hash}`);
  if (!b) return false;
  if (b.closed === null) return true;
  return finalToken(b.seen[String(r.id ?? "")]);
}
