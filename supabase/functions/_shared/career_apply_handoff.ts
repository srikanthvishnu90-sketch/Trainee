// D-072 (item 4, round 2): the hand-off at a wall the rules keep, in chat. The apply VM stopped an approved application at an
// employer's sign-in, a shown verification check or an emailed code, with everything else filled and nothing sent, and recorded
// the hand-off (evidence.handoff: the one step in words and one https link to the employer's page, workers/career-browser/
// handoff.cjs). The person finishes ONLY that step themselves, in their own browser at that link; Trainee never signs in, never
// takes a password or a code through chat, never solves a check. Then, here:
//   "done"      -> career_apply_handoff_done_as: the row is re-queued for a RE-CHECK. Trainee's cloud browser re-opens the posting
//                  in a new session (none of the person's cookies), fills it to the instant before Submit and records the exact
//                  answers the page holds as a card (evidence.answers_card, its hash). Nothing is sent by that run.
//   "done" again, once the re-check has recorded the card -> the card is shown (its hash rides the reply's meta), or, when the
//                  employer kept the step in the person's own browser session (evidence.needs_extension), the reply says the
//                  application is theirs to finish in their browser: never sent by the cloud, never counted as sent.
//   "yes"       -> only when this thread's last reply showed that card: career_apply_handoff_yes_as with the card's hash. The VM
//                  presses Submit only if the page still holds exactly that card. Any other text approves nothing.
// Code decides every step; no model, no canned facts: every name and answer shown comes from the row the VM wrote.
import { yesPromptRow } from "./apply_last_word.ts";
import { readApproval } from "./approval_words.ts";

export const HANDOFF_INTENT = "career_apply_handoff";
export const HANDOFF_CARD_INTENT = "career_apply_handoff_card";
export const HANDOFF_YES_INTENT = "career_apply_handoff_yes";

export interface HandoffRow {
  id: string;
  company: string;
  state: string;
  reason: string | null;
  handoff_done_at: string | null;
  evidence: {
    // person_sees (workers/career-browser/handoff.cjs): what the link shows in the person's OWN browser. "empty_form": the wall is
    // a check on the form itself, and their browser opens that form empty (what Trainee filled was in its own browser).
    handoff?: { step?: string; link?: string | null; reason?: string; person_sees?: string } | null;
    // source "page_default": a value the employer's page set itself; hidden_not_hashed: hidden fields the card cannot show.
    answers_card?: { hash?: string; answers?: { field: string; value: string; source?: string | null }[]; hidden_not_hashed?: number } | null;
    needs_extension?: boolean;
    link?: string | null;
  };
}
export interface HandoffStore {
  // The person's application rows that hold a hand-off: walls waiting for their step, re-checks queued, cards waiting for a yes.
  rows(userId: string): Promise<HandoffRow[]>;
  done(userId: string, id: string): Promise<{ ok: boolean; why?: string }>;
  yes(userId: string, id: string, cardHash: string): Promise<{ ok: boolean; why?: string }>;
  // The hand-off card this thread's last reply showed ({ id, hash }), or null.
  lastShown(threadId: string): Promise<{ id: string; hash: string } | null>;
  // Re-review of #902 (2): the hand-off card this thread showed when a batch's digest (it asks for "done") was delivered after it, or
  // null. lastShown is then null: a plain yes sends nothing and is asked, in one line, whether that card is meant.
  shadowedShown?(threadId: string): Promise<{ id: string; hash: string } | null>;
  // Owner, 2026-11-29 ("very very simple"): one combined card for every re-checked hand-off. Every card that reply showed, each
  // { id, hash }; a store without it reads only lastShown.
  lastShownAll?(threadId: string): Promise<{ id: string; hash: string }[]>;
  // D-107's combined card behind a batch's digest: every card that reply showed, else []. A store without it reads shadowedShown.
  shadowedAll?(threadId: string): Promise<{ id: string; hash: string }[]>;
}
export const WHICH_HANDOFF_TEXT = (n: number) =>
  `Nothing was sent yet. Do you mean the card with the exact answers for ${n === 1 ? "1 application" : `${n} applications`}? Reply "yes" to submit exactly that card.`;
export interface HandoffTurn { reply: string; intent: string; status: string; meta?: Record<string, unknown> }

// "done", "I'm done", "finished", "did it", "signed in", "verified", "ok done" (a short message, nothing else in it).
const DONE = /^(?:ok(?:ay)?[,. ]+)?(?:i(?:'m| am| have| just)?\s+)?(?:all\s+)?(?:done|finished|did it|completed(?: it)?|signed in|logged in|verified|i'?ve done it|that'?s done|it'?s done)(?:\s+(?:now|with (?:it|that|the step|the check|the sign[- ]?in)))?[.! ]*$/i;
// A plain "no" to the hand-off card (a short message, nothing else in it).
const DECLINE = /^(?:no|nope|nah|no thanks?|no,? (?:leave|skip) (?:it|them)|(?:leave|skip) (?:it|them)|don'?t (?:send|submit) (?:it|them))[.! ]*$/i;
export const isDone = (m: string) => String(m || "").trim().length <= 60 && DONE.test(String(m || "").trim().replace(/’/g, "'"));
const WALLS = new Set(["login_required", "bot_check", "email_code"]);
const waitingStep = (r: HandoffRow) => r.state === "needs_user" && WALLS.has(String(r.reason)) && !!r.evidence?.handoff && !r.evidence?.needs_extension;
const cardReady = (r: HandoffRow) => r.state === "needs_user" && r.reason === "ready_for_yes" && /^[0-9a-f]{64}$/.test(String(r.evidence?.answers_card?.hash || ""));
const rechecking = (r: HandoffRow) => (r.state === "queued" || r.state === "driving") && !!r.handoff_done_at;
const needsExtension = (r: HandoffRow) => r.state === "needs_user" && WALLS.has(String(r.reason)) && !!r.evidence?.needs_extension;
const name = (r: HandoffRow) => r.company || "the employer";
const linkOf = (r: HandoffRow) => r.evidence?.handoff?.link || r.evidence?.link || null;

export function cardText(r: HandoffRow): string {
  const answers = r.evidence?.answers_card?.answers || [];
  const lines = answers.map((a) => `- ${a.field}: ${a.value}${a.source === "page_default" ? " (set by the employer's page, not by you)" : ""}`);
  const hidden = Number(r.evidence?.answers_card?.hidden_not_hashed) || 0;
  if (hidden > 0) lines.push(`The page also sends ${hidden} hidden field${hidden === 1 ? "" : "s"} of its own, which I can't show you.`);
  return [`${name(r)}: I re-opened the application in my own browser after your step. These are the exact answers on the page now:`, ...lines,
    `Nothing has been sent. Reply yes to submit exactly this, or no to leave it.`].join("\n");
}

// `hold`: this turn is not the hand-off's to answer (the person's "don't apply" limit holds every card's yes, or another reply
// answers this turn first). Nothing is read and nothing is recorded: no done, no yes.
export async function handoffTurn(o: { message: string; userId: string; threadId: string | null; store: HandoffStore; hold?: boolean }): Promise<HandoffTurn | null> {
  if (o.hold) return null;
  const msg = String(o.message || "").trim();
  const done = isDone(msg);
  const approval = done ? null : readApproval(msg);
  const yes = !!approval && (approval.scope === "batch" || approval.scope === "it");
  // Review of #902 (LOW): "no" to the hand-off card this thread showed last (single or combined) leaves it: said so, nothing sent,
  // nothing recorded. The reply is not the card, so a later yes approves nothing; "done" shows the card again.
  if (!done && !yes && DECLINE.test(msg.replace(/’/g, "'")) && o.threadId) {
    const all = o.store.lastShownAll ? await o.store.lastShownAll(o.threadId) : [];
    const one = all.length ? null : await o.store.lastShown(o.threadId);
    const cards = all.length ? all : one ? [one] : [];
    if (!cards.length) return null;
    const rows = await o.store.rows(o.userId);
    const names = cards.map((c) => rows.find((r) => r.id === c.id)).filter((r): r is HandoffRow => !!r).map(name);
    const what = cards.length === 1 ? (names[0] ?? "That application") : `These ${cards.length} applications${names.length ? ` (${names.join("; ")})` : ""}`;
    return { reply: `Okay, I'll leave ${cards.length === 1 ? "it" : "them"}. ${what}: Nothing was sent. Say done if you want to see the exact answers again.`, intent: HANDOFF_INTENT, status: "declined" };
  }
  if (!done && !yes) return null;
  // A yes is the hand-off's only when this thread's last reply was the hand-off card (D-MS-1: a yes approves exactly what was shown).
  const all = yes && o.threadId && o.store.lastShownAll ? await o.store.lastShownAll(o.threadId) : [];
  const shown = yes && o.threadId ? (all.length ? all[0] : await o.store.lastShown(o.threadId)) : null;
  if (yes && !shown) {
    // Re-review of #902 (2): the card (or D-107's combined card) is behind a batch's digest. Nothing is sent; one line asks, and
    // carries the card(s), so the next yes answers exactly them (each still checked by its own id and hash).
    const many = o.threadId && o.store.shadowedAll ? await o.store.shadowedAll(o.threadId) : [];
    const one = !many.length && o.threadId && o.store.shadowedShown ? await o.store.shadowedShown(o.threadId) : null;
    const behind = many.length ? many : one ? [one] : [];
    if (!behind.length) return null;
    return { reply: WHICH_HANDOFF_TEXT(behind.length), intent: HANDOFF_CARD_INTENT, status: "which_card",
      meta: behind.length > 1 ? { handoff_card: behind[0], handoff_cards: behind } : { handoff_card: behind[0] } };
  }
  const rows = await o.store.rows(o.userId);
  // Owner, 2026-11-29: the combined card of several re-checked hand-offs is approved by ONE yes, each by its own id and hash.
  if (yes && all.length > 1) {
    const lines: string[] = [];
    let queued = 0;
    for (const c of all) {
      const r = rows.find((x) => x.id === c.id);
      const what = r ? name(r) : "That application";
      if (!r || !cardReady(r) || r.evidence.answers_card!.hash !== c.hash) { lines.push(`- ${what}: not sent; its answers on the page changed or the card is no longer current. Say done to see them again.`); continue; }
      const res = await o.store.yes(o.userId, r.id, c.hash);
      if (!res.ok) { lines.push(`- ${what}: not sent (${res.why ?? "refused"}).`); continue; }
      queued++;
      lines.push(`- ${what}: submitting exactly the answers you said yes to.`);
    }
    const head = queued ? `Submitting ${queued} of ${all.length}. If a page no longer holds exactly what you approved, nothing is sent for it. Their outcomes come in your batch's update.` : `Nothing was sent.`;
    return { reply: [head, ...lines].join("\n"), intent: HANDOFF_YES_INTENT, status: queued ? "queued" : "refused" };
  }
  if (yes && shown) {
    const r = rows.find((x) => x.id === shown.id);
    // Round 2 (review of #818): what the person can do next, as it is. A newer card on the same row: "done" shows it. A re-check
    // already running: "done" in a minute. A row no longer waiting on a card (the re-check stopped it, or it closed): "done" does
    // nothing here, so the reply never says it will; the link is theirs to finish at.
    if (!r || !cardReady(r) || r.evidence.answers_card!.hash !== shown.hash) {
      const what = r ? name(r) : "That application";
      if (r && cardReady(r)) return { reply: `${what}: the answers on the page changed since I showed them, so nothing was sent. Say done and I'll show you the answers the page holds now.`, intent: HANDOFF_YES_INTENT, status: "refused" };
      if (r && rechecking(r)) return { reply: `${what}: that card is no longer the current one, so nothing was sent. I'm re-checking the page now; say done in a minute to see the answers.`, intent: HANDOFF_YES_INTENT, status: "refused" };
      const l = r ? linkOf(r) : null;
      return { reply: `${what}: that card is no longer current, so nothing was sent, and this hand-off is closed: I can't re-check it from here.${l ? ` You can finish the application yourself at ${l}.` : ""}`, intent: HANDOFF_YES_INTENT, status: "refused" };
    }
    const res = await o.store.yes(o.userId, r.id, shown.hash);
    if (!res.ok) return { reply: `${name(r)}: not sent (${res.why ?? "refused"}). Nothing went to the employer.`, intent: HANDOFF_YES_INTENT, status: "refused" };
    return { reply: `${name(r)}: submitting exactly the answers you said yes to. If the page no longer holds exactly them, nothing is sent and I'll tell you. I'll report what the employer's page says.`, intent: HANDOFF_YES_INTENT, status: "queued" };
  }
  // "done": the card first if a re-check recorded one; else a wall waiting for the person's step; else what is still running.
  const ready = rows.filter(cardReady);
  if (ready.length > 1) {
    // Owner, 2026-11-29: every re-checked hand-off on one card, approved by one yes (each still bound to its own answers' hash).
    const cards = ready.map((r) => ({ id: r.id, hash: r.evidence.answers_card!.hash! }));
    const text = [`${ready.length} applications are re-checked and ready. These are the exact answers on each page now:`, ...ready.map((r) => cardText(r).replace(/\nNothing has been sent\. Reply yes to submit exactly this, or no to leave it\.$/, "")),
      `Nothing has been sent. Reply yes to submit exactly these ${ready.length}, or no to leave them.`].join("\n\n");
    return { reply: text, intent: HANDOFF_CARD_INTENT, status: "awaiting_user", meta: { handoff_card: cards[0], handoff_cards: cards } };
  }
  if (ready.length) {
    const r = ready[0];
    return { reply: cardText(r), intent: HANDOFF_CARD_INTENT, status: "awaiting_user", meta: { handoff_card: { id: r.id, hash: r.evidence.answers_card!.hash } } };
  }
  const waiting = rows.filter(waitingStep);
  if (waiting.length > 1) {
    // Owner, 2026-11-29: one "done" covers every hand-off the person was sent in one list; each is re-checked, nothing is sent.
    const lines: string[] = [];
    let ok = 0;
    for (const r of waiting) {
      const res = await o.store.done(o.userId, r.id);
      if (res.ok) { ok++; lines.push(`- ${name(r)}: re-checking.`); continue; }
      const l = linkOf(r);
      lines.push(res.why === "needs_extension"
        ? `- ${name(r)}: this employer keeps that step in your own browser session, so finish it in your browser${l ? ` at ${l}` : ""}.`
        : `- ${name(r)}: I can't re-check this one (${res.why ?? "refused"}).`);
    }
    return { reply: [`Thanks. I'm re-opening ${ok} of ${waiting.length} in my own browser to check your steps are done; nothing will be sent. When they're checked, say done again and I'll show you the exact answers on every page in one card.`, ...lines].join("\n"),
      intent: HANDOFF_INTENT, status: ok ? "rechecking" : "refused" };
  }
  if (waiting.length) {
    const r = waiting[0];
    const res = await o.store.done(o.userId, r.id);
    // Review of #797: a check on the form itself was finished on the person's own copy of the form, which opened empty; the reply
    // says so, and never that the answers were already there or that the cloud's copy now has their check.
    const sees = r.evidence?.handoff?.person_sees ?? null;
    const own = sees === "empty_form" ? ` The form you opened was your own browser's copy: it opened empty, because what I filled was in my browser. If the check is still on the form when I open it, this application is yours to finish in your browser.` : "";
    if (res.ok) return { reply: `${name(r)}: thanks. I'm re-opening the application in my own browser to check your step is done; nothing will be sent.${own} When it's checked, say done again and I'll show you the exact answers on the page before anything goes.`, intent: HANDOFF_INTENT, status: "rechecking", ...(sees ? { meta: { person_sees: sees } } : {}) };
    if (res.why === "needs_extension") {
      const l = linkOf(r);
      return { reply: `${name(r)}: this employer keeps that step in your own browser session, which my browser can't carry, so I can't finish it from here. Finish the application in your browser${l ? ` at ${l}` : ""} (or with the Trainee extension). Nothing was sent by me.`, intent: HANDOFF_INTENT, status: "needs_extension" };
    }
    return { reply: `${name(r)}: I can't re-check this one (${res.why ?? "refused"}). Nothing was sent.`, intent: HANDOFF_INTENT, status: "refused" };
  }
  const ext = rows.filter(needsExtension);
  if (ext.length) {
    const r = ext[0], l = linkOf(r);
    return { reply: `${name(r)}: when I re-opened the page in my own browser the step was still there, so this employer keeps it in your own browser session. Finish the application in your browser${l ? ` at ${l}` : ""} (or with the Trainee extension). Nothing was sent by me.`, intent: HANDOFF_INTENT, status: "needs_extension" };
  }
  if (rows.some(rechecking)) return { reply: `Still re-checking the page in my own browser; nothing has been sent. Say done again in a minute to see the answers.`, intent: HANDOFF_INTENT, status: "rechecking" };
  return null;
}

// The store over Supabase: reads as the service role (the handler has checked the signed-in person), writes through the two
// service-role functions of 20261112160000.
export function supabaseHandoffStore(admin: { from(t: string): any; rpc(n: string, a: Record<string, unknown>): any }): HandoffStore {
  const must = (r: any, what: string) => { if (r?.error) throw new Error(`${what}: ${r.error.message}`); return r?.data; };
  return {
    async rows(userId) {
      const data = must(await admin.from("career_apply_jobs").select("id,company,state,reason,handoff_done_at,evidence")
        .eq("user_id", userId).in("state", ["needs_user", "queued", "driving"]).order("updated_at", { ascending: false }).limit(50), "read hand-offs");
      return ((data ?? []) as HandoffRow[]).filter((r) => r.evidence?.handoff || r.handoff_done_at || r.reason === "ready_for_yes");
    },
    async done(userId, id) { return must(await admin.rpc("career_apply_handoff_done_as", { p_user: userId, p_id: id }), "hand-off done") ?? { ok: false }; },
    async yes(userId, id, cardHash) { return must(await admin.rpc("career_apply_handoff_yes_as", { p_user: userId, p_id: id, p_card_hash: cardHash }), "hand-off yes") ?? { ok: false }; },
    async shadowedShown(threadId) {
      const { prompt, shadowed } = await yesPromptRow(admin, threadId);
      const m = shadowed ? prompt?.meta?.handoff_card : null;
      return m && typeof m.id === "string" && typeof m.hash === "string" ? { id: m.id, hash: m.hash } : null;
    },
    async lastShownAll(threadId) {
      // Review of #902 (M1): after a batch's digest (it asks for "done") a plain yes binds to no older hand-off card.
      const { prompt, shadowed } = await yesPromptRow(admin, threadId);
      const all = shadowed ? null : prompt?.meta?.handoff_cards;
      return Array.isArray(all) ? all.filter((m: any) => m && typeof m.id === "string" && typeof m.hash === "string").map((m: any) => ({ id: m.id, hash: m.hash })) : [];
    },
    async shadowedAll(threadId) {
      const { prompt, shadowed } = await yesPromptRow(admin, threadId);
      const all = shadowed ? prompt?.meta?.handoff_cards : null;
      return Array.isArray(all) ? all.filter((c: any) => c && typeof c.id === "string" && typeof c.hash === "string").map((c: any) => ({ id: c.id, hash: c.hash })) : [];
    },
    async lastShown(threadId) {
      // A receipt, status line or digest delivered since the hand-off card is not its last word (apply_last_word.ts).
      // Review of #902 (M1): a batch's digest delivered after it is: a plain yes then binds to no older hand-off card.
      const { prompt, shadowed } = await yesPromptRow(admin, threadId);
      const m = shadowed ? null : prompt?.meta?.handoff_card;
      return m && typeof m.id === "string" && typeof m.hash === "string" ? { id: m.id, hash: m.hash } : null;
    },
  };
}
