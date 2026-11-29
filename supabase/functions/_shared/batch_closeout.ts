// Owner clarification (2026-11-09, D-MS-1): "someone can also approve all the applications at once and it could send all of
// them". One yes to a card approves exactly the set it showed (career_apply_card_answer_as, bound to the set hash), every
// application in it is sent, and each still gets its own receipt (career_apply_receipts.ts). Once every application that yes
// queued has finished, the batch gets ONE closeout text listing every item's outcome, from the records alone (spec B.3,
// application_review.ts closeoutLine): submitted with what proves it, uncertain, needs you, not sent and why, and each one
// held back by an unanswered question, named with that question. A card that queued nothing gets no closeout (nothing went).
// Keyed by the card ("status:closeout:<card id>"), so a batch is closed out once however often the run sees it.
import { closeoutText, narrowQuestion, openQuestionsFor, type RecordRow, type ReviewItem } from "./application_review.ts";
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
  job?: (RecordRow & { id?: string; handoff_done_at?: string | null; handoff?: { link?: string | null; step?: string | null } | null }) | null; // the queue's row for a queued item (null: not found yet)
  held?: { label: string; options?: string[] } | null; // a declined item still held by an unanswered required question
}
export interface Batch { key: string; userId: string; items: BatchItem[]; tz?: string | null }

// Null until every item the yes queued is settled (or when it queued none). The items waiting on the person are said apart, at
// the end, in one list: each with what they do and its link (owner, 2026-11-29: hand-offs are one message listing every link and
// one "done"), and the questions still to answer.
export function batchCloseoutText(b: Batch, o: { update?: boolean } = {}): string | null {
  const queued = b.items.filter((i) => i.result === "queued");
  if (!queued.length || queued.some((i) => !i.job || !settledAs(i.job))) return null;
  const done = queued.filter((i) => settledAs(i.job!) === "final"), waiting = queued.filter((i) => settledAs(i.job!) === "waiting_on_you");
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
  // One line per application, as the closeout always was: each waiting one says so at the head of its own line.
  const wait = waiting.map((i) => {
    const name = `${i.title ? `${i.title} at ` : ""}${i.job!.company ?? i.company}`, h = i.job!.handoff ?? null;
    const link = h?.link && /^https:\/\/\S+$/.test(h.link) ? ` ${h.link}` : "";
    if (i.job!.state === "not_submitted") return `Waiting on you, nothing sent: ${name}: waiting on your answers to its questions; it is prepared again once they are answered.`;
    return `Waiting on you, nothing sent: ${name}: ${WAITING[String(i.job!.reason ?? "")] ?? "it needs a step only you can take"}.${link}`;
  });
  if (wait.length && waiting.some((i) => i.job!.state === "needs_user")) {
    wait[wait.length - 1] += ` When you've done ${waiting.filter((i) => i.job!.state === "needs_user").length > 1 ? "them" : "it"}, say done once and I'll re-check ${waiting.filter((i) => i.job!.state === "needs_user").length > 1 ? "all of them together" : "it"}.`;
  }
  const tail = wait.length ? `\n${wait.join("\n")}` : "";
  return `${o.update ? `Update on your batch of ${b.items.length}` : `Your batch of ${b.items.length} is closed out`}, from the records:\n${body}${tail}`;
}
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
const DAY = 86_400_000;
// Each final item's own receipt on the person's timeline (WO-027's application_finished, source "receipt"), written once: when
// the digest (or update) that first says it final is queued, which the outbox key makes once.
async function recordFinal(events: EventStore | null | undefined, b: Batch, now: number, already: Set<string>) {
  if (!events) return;
  for (const i of b.items) {
    const j = i.job;
    if (i.result !== "queued" || !j || settledAs(j) !== "final" || already.has(String(j.id ?? i.n))) continue;
    await recordEvent(events, { user_id: b.userId, at: now, kind: "application_finished", subject: j.company ?? i.company,
      detail: { application: j.id ?? null, state: j.state, reason: j.reason ?? null, confirmation_id: j.confirmation_id ?? null, in_digest: b.key }, source: "receipt" });
  }
}
export async function runBatchCloseouts(o: { outbox: CloseoutOutbox; now: number; batches: () => Promise<Batch[]>; events?: EventStore | null }): Promise<number> {
  let n = 0;
  for (const b of await o.batches()) {
    const fp = batchFingerprint(b);
    const last = o.outbox.latest ? await o.outbox.latest(b.userId, b.key) : null;
    if (!last) {
      // The first digest. Its key carries the fingerprint it was sent for, so a later run can tell whether anything changed.
      const text = batchCloseoutText(b);
      if (text && (await o.outbox.enqueue(b.userId, { key: o.outbox.latest ? `${b.key}#${fp}` : b.key, kind: "status", text, at: o.now }))) {
        n++;
        await recordFinal(o.events, b, o.now, new Set());
      }
      continue;
    }
    // An update digest: only when the records changed since the last one, and at most once a day for this batch.
    if (last.key.endsWith(`#${fp}`) || o.now - last.at < DAY) continue;
    const text = batchCloseoutText(b, { update: true });
    if (text && (await o.outbox.enqueue(b.userId, { key: `${b.key}#${fp}`, kind: "status", text, at: o.now }))) {
      n++;
      // Only the items that became final after a hand-off (the ones that were waiting on the person at the last digest); every
      // other final item was recorded with the digest that first said it.
      await recordFinal(o.events, b, o.now, new Set(b.items.filter((i) => !i.job?.handoff_done_at).map((i) => String(i.job?.id ?? i.n))));
    }
  }
  return n;
}

// The answered cards since `since`, each with its items' outcomes and, for a queued one, the queue's row for that exact
// payload (user, posting and payload hash: the card's own binding).
// deno-lint-ignore no-explicit-any
export function supabaseBatches(admin: any) {
  // deno-lint-ignore no-explicit-any
  const must = (r: any, what: string) => { if (r.error) throw new Error(`${what}: ${r.error.message}`); return r.data ?? []; };
  return async (sinceIso: string): Promise<Batch[]> => {
    const cards = must(await admin.from("career_apply_cards").select("id,user_id,items,answer").eq("state", "answered").gte("answered_at", sinceIso).limit(500), "read the answered cards");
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
      const jobs: any[] = jobIds.length ? must(await admin.from("career_apply_jobs").select("id,job_id,company,state,reason,confirmation_id,email_confirmed_at,confirmation_mail_hash,claimed_at,payload_hash,title:payload->>title,handoff_done_at,handoff:evidence->handoff").eq("user_id", c.user_id).in("job_id", jobIds), "read the batch's applications") : [];
      const open = await openQuestionsFor(admin, c.user_id, prepared.filter((p) => p.state === "ready").map((p) => p.job_id));
      out.push({ key: `status:closeout:${c.id}`, userId: c.user_id, items: items.map((it) => {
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

// D-107: which of these applications were approved as part of a card batch (an answered card whose items carry the same payload
// hash): their outcome belongs to the batch's digest, never a text of its own. `rows` carry user_id and payload_hash.
// deno-lint-ignore no-explicit-any
export async function batchedPayloads(admin: any, rows: { user_id: string; payload_hash?: string | null }[], sinceIso: string): Promise<Set<string>> {
  const users = [...new Set(rows.map((r) => r.user_id))], out = new Set<string>();
  for (let i = 0; i < users.length; i += 200) {
    const r = await admin.from("career_apply_cards").select("user_id,items").eq("state", "answered").gte("answered_at", sinceIso).in("user_id", users.slice(i, i + 200)).limit(2000);
    if (r.error) throw new Error(`read the answered cards: ${r.error.message}`);
    // deno-lint-ignore no-explicit-any
    for (const c of r.data ?? []) for (const it of (Array.isArray(c.items) ? c.items : []) as any[]) if (it?.payload_hash) out.add(`${c.user_id}:${it.payload_hash}`);
  }
  return out;
}
