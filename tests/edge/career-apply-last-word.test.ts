// r13 apply lane, correctness fix (a): a receipt, status line or digest delivered into the thread while a question set, a card or a
// hand-off card waits on the person never becomes the "last word" that answer or yes is checked against. The answer or yes binds to
// that question set or card by its own id (and the card's hash); a text that prompts, or any conversational reply, still ends it.
// Each store reads agent_messages the way production does, here through a stub of the supabase client over one thread's rows.
import { assertEquals } from "jsr:@std/assert@1";
import { isInformational, lastPromptRow } from "../../supabase/functions/_shared/apply_last_word.ts";
import { QUESTIONS_INTENT, supabaseQuestionStore } from "../../supabase/functions/_shared/career_apply_questions.ts";
import { CARD_INTENT, CARD_TEXT_YES_WINDOW_MS, cardTurn, cardWaiting, supabaseCardStore } from "../../supabase/functions/_shared/career_apply_cards.ts";
import { HANDOFF_CARD_INTENT, handoffTurn, supabaseHandoffStore } from "../../supabase/functions/_shared/career_apply_handoff.ts";
import { applyAllYesTurn, liveOfferRow, shadowedOfferRow } from "../../supabase/functions/_shared/apply_all_yes.ts";
import { supabaseRepliesStore } from "../../supabase/functions/_shared/career_outreach_replies.ts";

type Row = { id: number; thread_id: string; role: string; meta: Record<string, unknown> };
// The supabase query builder as these stores use it on agent_messages: select, eq, gt, order(id desc), limit.
function stubAdmin(rows: Row[]) {
  return {
    from(table: string) {
      if (table !== "agent_messages") throw new Error(`unexpected table ${table}`);
      let out = rows.slice();
      let lim = Infinity, desc = false;
      const q: any = {
        select() { return q; },
        eq(k: string, v: unknown) { out = out.filter((r: any) => r[k] === v); return q; },
        gt(k: string, v: number) { out = out.filter((r: any) => r[k] > v); return q; },
        order(_k: string, o: { ascending: boolean }) { desc = !o.ascending; return q; },
        limit(n: number) { lim = n; return q; },
        then(res: (v: unknown) => void) { const s = out.sort((a, b) => desc ? b.id - a.id : a.id - b.id).slice(0, lim); res({ data: s, error: null }); },
      };
      return q;
    },
    rpc() { throw new Error("no rpc here"); },
  };
}
const T = "thread-1";
const receipt = (id: number, kind = "receipt") => ({ id, thread_id: T, role: "assistant", meta: { career: true, intent: "career_proactive", kind, outbox_key: `${kind}:${id}`, proactive: true } });

const status = (id: number, key: string) => ({ id, thread_id: T, role: "assistant", meta: { career: true, intent: "career_proactive", kind: "status", outbox_key: key, proactive: true } });

Deno.test("informational texts are a receipt, a digest, or a status line the apply lane writes as a report; nothing else", () => {
  assertEquals(isInformational(receipt(1).meta), true);
  assertEquals(isInformational(receipt(1, "digest").meta), true);
  assertEquals(isInformational(status(1, "status:closeout:card-1#00ab12cd").meta), true);
  assertEquals(isInformational(status(1, "status:confirmed:job-1").meta), true);
  // Review of #897 (B1): a status row the apply lane does not name as a report is a prompt (the outreach run's "waiting for your yes").
  assertEquals(isInformational(status(1, "status:outreach-actions:11111111-2222-3333-4444-555555555555").meta), false);
  assertEquals(isInformational(status(1, "status:abc123").meta), false);
  assertEquals(isInformational(receipt(1, "status").meta), false, "a status row with no report key");
  for (const k of ["alert", "followup", "brief", "report"]) assertEquals(isInformational(receipt(1, k).meta), false, k);
  assertEquals(isInformational({ intent: "career_proactive", kind: "receipt" }), false, "not a delivered proactive text");
  assertEquals(isInformational({ intent: QUESTIONS_INTENT }), false);
});

Deno.test("questions: receipts delivered after the questions leave them the thread's last word, so the answer is read", async () => {
  const admin = stubAdmin([{ id: 10, thread_id: T, role: "assistant", meta: { intent: QUESTIONS_INTENT } }, receipt(11), status(12, "status:closeout:card-1#00ab12cd"), receipt(13, "digest")]);
  assertEquals(await supabaseQuestionStore(admin).lastAssistantIntent(T), QUESTIONS_INTENT);
});

Deno.test("questions: an alert (a prompt) or a conversational reply after the questions still ends them", async () => {
  assertEquals(await supabaseQuestionStore(stubAdmin([{ id: 10, thread_id: T, role: "assistant", meta: { intent: QUESTIONS_INTENT } }, receipt(11, "alert")])).lastAssistantIntent(T), "career_proactive");
  assertEquals(await supabaseQuestionStore(stubAdmin([{ id: 10, thread_id: T, role: "assistant", meta: { intent: QUESTIONS_INTENT } }, { id: 11, thread_id: T, role: "assistant", meta: { intent: "career_chat" } }, receipt(12)])).lastAssistantIntent(T), "career_chat");
});

Deno.test("card: a receipt after the card keeps the card shown, by its own id", async () => {
  const s = supabaseCardStore(stubAdmin([{ id: 20, thread_id: T, role: "assistant", meta: { intent: CARD_INTENT, card_id: "card-7" } }, receipt(21), receipt(22)]));
  assertEquals(await s.lastAssistantIntent(T), CARD_INTENT);
  assertEquals(await s.lastShownCard(T), "card-7");
});

Deno.test("hand-off card: a receipt after it keeps its id and hash, so the person's yes binds to exactly that card", async () => {
  const s = supabaseHandoffStore(stubAdmin([{ id: 30, thread_id: T, role: "assistant", meta: { intent: HANDOFF_CARD_INTENT, handoff_card: { id: "job-3", hash: "h3" } } }, receipt(31)]) as any);
  assertEquals(await s.lastShown(T), { id: "job-3", hash: "h3" });
  const after = supabaseHandoffStore(stubAdmin([{ id: 30, thread_id: T, role: "assistant", meta: { intent: HANDOFF_CARD_INTENT, handoff_card: { id: "job-3", hash: "h3" } } }, { id: 31, thread_id: T, role: "assistant", meta: { intent: "career_chat" } }]) as any);
  assertEquals(await after.lastShown(T), null, "a conversational reply after the card still ends it");
});

Deno.test("offer: a receipt after the offer keeps it live; a user turn after the offer still ends it", async () => {
  const offer = { id: 40, thread_id: T, role: "assistant", meta: { intent: "career_apply_all_offer" } };
  assertEquals((await liveOfferRow(stubAdmin([offer, receipt(41)]), T))?.id, 40);
  assertEquals(await liveOfferRow(stubAdmin([offer, { id: 41, thread_id: T, role: "user", meta: {} }, receipt(42)]), T), null);
});

Deno.test("a burst longer than the look-back is read as the end of the prompt, never an older prompt taken as current", async () => {
  const rows: Row[] = [{ id: 1, thread_id: T, role: "assistant", meta: { intent: QUESTIONS_INTENT } }, ...Array.from({ length: 30 }, (_, i) => receipt(2 + i))];
  assertEquals(await lastPromptRow(stubAdmin(rows), T), null);
});

Deno.test("review of #897 (B1): card at 10:00, the outreach run's yes-prompt at 12:00, then 'yes': the yes is the outreach's, never the card's", async () => {
  const rows: Row[] = [
    { id: 20, thread_id: T, role: "assistant", meta: { intent: CARD_INTENT, card_id: "CARD-A", handoff_card: { id: "JOB-H", hash: "h1" } } },
    status(21, "status:outreach-actions:11111111-2222-3333-4444-555555555555"),
  ];
  const card = supabaseCardStore(stubAdmin(rows));
  assertEquals(await card.lastAssistantIntent(T), "career_proactive", "the outreach prompt is the thread's last word");
  assertEquals(await card.lastShownCard(T), null, "so no application card is shown last: a yes approves no card");
  assertEquals(await supabaseHandoffStore(stubAdmin(rows) as any).lastShown(T), null, "nor a hand-off card");
  assertEquals(await supabaseRepliesStore(stubAdmin(rows) as any).shownBatch("u", T), "11111111-2222-3333-4444-555555555555", "the yes is the outreach batch's");
});

// Review of #902 at ecff1b52d (M1, D-MS-1: a texted yes approves exactly the batch shown). A batch's digest (status:closeout:...)
// delivered after a card was the last thing shown, and it asks for a different reply ("say done"): a plain yes with no reply-to
// (iMessage, the web app) no longer binds to the older card. A tap or a reply to the card's own message still answers it.
const cardRow = (id: number, card = "card-7") => ({ id, thread_id: T, role: "assistant", meta: { intent: CARD_INTENT, card_id: card } });

Deno.test("review of #902 (M1): card, then a batch's digest: the card is no longer the one a plain yes binds to", async () => {
  const s = supabaseCardStore(stubAdmin([cardRow(20), status(21, "status:closeout:x#1")]));
  assertEquals(await s.lastShownCard(T), null, "a plain yes is not bound to the older card");
  assertEquals(await (s as any).shadowedCard?.(T), "card-7", "the card behind the digest, for the one line that asks");
});

Deno.test("review of #902 (M1): receipts, the weekly digest and a confirmation line after the card still leave it bound", async () => {
  const s = supabaseCardStore(stubAdmin([cardRow(20), receipt(21), receipt(22, "digest"), status(23, "status:confirmed:job-1")]));
  assertEquals(await s.lastShownCard(T), "card-7");
  assertEquals(await (s as any).shadowedCard?.(T) ?? null, null);
  assertEquals(await s.lastAssistantIntent(T), CARD_INTENT);
});

Deno.test("review of #902 (M1): a batch's digest after a hand-off card: a plain yes binds to no hand-off card", async () => {
  const h = { id: 30, thread_id: T, role: "assistant", meta: { intent: HANDOFF_CARD_INTENT, handoff_card: { id: "job-3", hash: "h3" } } };
  const s = supabaseHandoffStore(stubAdmin([h, status(31, "status:closeout:card-1#2")]) as any);
  assertEquals(await s.lastShown(T), null);
  assertEquals(await s.shadowedShown!(T), { id: "job-3", hash: "h3" });
  assertEquals(await supabaseHandoffStore(stubAdmin([h, receipt(31)]) as any).lastShown(T), { id: "job-3", hash: "h3" }, "a receipt still leaves it bound");
});

// A card store over the stubbed thread, with one open card of three applications; answer() records what would be approved.
function cardStoreWith(rows: Row[], cardOfMessage?: (id: string | number) => string | null) {
  const answered: unknown[] = [];
  const base = supabaseCardStore(stubAdmin(rows));
  const card = { id: "card-7", items: [1, 2, 3].map((n) => ({ n, prepared_id: `p${n}`, payload_hash: `h${n}` })), shown_at: "2026-11-30T11:55:00Z" }; // five minutes before the yes at 12:00: inside the card's text-yes window (CARD_TEXT_YES_WINDOW_MS, D-109's day)
  const store = {
    ...base,
    pending: async () => [],
    latestOpen: async () => card,
    answer: async (_u: string, id: string, approve: number[]) => { answered.push({ id, approve }); return approve.map((n) => ({ n, ok: true })) as any; },
    cardOfMessage: async (_t: string, id: string | number) => cardOfMessage ? cardOfMessage(id) : null,
    cardState: async () => "open" as const,
  };
  return { store: store as any, answered };
}

Deno.test("review of #902 (M1): a plain 'yes' after the digest approves nothing and asks, in one line, about the card for 3 applications", async () => {
  const { store, answered } = cardStoreWith([cardRow(20), status(21, "status:closeout:x#1")]);
  const out = await cardTurn({ message: "yes", userId: "u", threadId: T, now: Date.parse("2026-11-30T12:00:00Z"), store });
  assertEquals(out?.status, "which_card");
  assertEquals(out?.card_id, "card-7", "the line carries the card's id, so the next yes answers exactly that card");
  assertEquals(String(out?.reply).includes("3 applications"), true, String(out?.reply));
  assertEquals(String(out?.reply).split("\n").length, 1);
  assertEquals(answered, [], "nothing approved or declined");
  assertEquals(cardWaiting(out!), true);
});

Deno.test("review of #902 (M1): after the digest, a yes replying to the card's own message still answers that card", async () => {
  const { store, answered } = cardStoreWith([cardRow(20), status(21, "status:closeout:x#1")], (id) => String(id) === "20" ? "card-7" : null);
  const out = await cardTurn({ message: "yes", userId: "u", threadId: T, now: Date.parse("2026-11-30T12:00:00Z"), store, replyTo: 20 });
  assertEquals(out?.status === "which_card", false);
  assertEquals((answered[0] as any)?.id, "card-7", String(out?.reply));
});

// Re-review of #902 at db16b37e8 (1, D-MS-1): the results message's offer ("Reply yes and I'll apply to all N"), then a batch's
// digest: a plain "yes" must not approve all N through the offer. The offer is no longer live; one line asks whether it is meant.
const OFFER = { v: 1, list: "0123456789", at: Date.parse("2026-11-30T12:00:00Z"), jobs: [1, 2, 3].map((n) => ({ ref: `00000000000${n}`, job_id: `lever:x:${n}`, tag: null })) };
const offerRow = (id: number) => ({ id, thread_id: T, role: "assistant", meta: { intent: "career_apply_all_offer", apply_all_offer: OFFER } });

Deno.test("re-review of #902 (1): offer, then a batch's digest: the offer is not live; the row behind the digest is found for the one line", async () => {
  assertEquals(await liveOfferRow(stubAdmin([offerRow(40), status(41, "status:closeout:card-1#2")]), T), null);
  assertEquals((await shadowedOfferRow(stubAdmin([offerRow(40), status(41, "status:closeout:card-1#2")]), T))?.id, 40);
  assertEquals((await liveOfferRow(stubAdmin([offerRow(40), receipt(41)]), T))?.id, 40, "a receipt still leaves the offer live");
  assertEquals(await shadowedOfferRow(stubAdmin([offerRow(40), receipt(41)]), T), null);
  assertEquals(await shadowedOfferRow(stubAdmin([offerRow(40), status(41, "status:closeout:card-1#2"), { id: 42, thread_id: T, role: "user", meta: {} }]), T), null,
    "a user turn after the offer still ends it");
});

Deno.test("re-review of #902 (1): a plain 'yes' to the offer behind a digest approves nothing and asks, in one line, about the offer for 3", async () => {
  const tapped: unknown[] = [];
  const deps = new Proxy({}, { get: () => { tapped.push("deps"); throw new Error("nothing is read or tapped"); } }) as any;
  const res = await applyAllYesTurn({ message: "yes", userId: "u", now: OFFER.at + 60_000, last: { intent: "career_apply_all_offer", meta: offerRow(40).meta }, shadowed: true, deps });
  assertEquals(res?.status, "which_offer");
  assertEquals(String(res?.reply).includes("3 roles"), true, String(res?.reply));
  assertEquals(/start preparing the rest/.test(String(res?.reply)), true, "says what the yes does with roles not prepared (LOW b)");
  assertEquals(String(res?.reply).split("\n").length, 1);
  assertEquals((res?.meta as any)?.apply_all_offer, OFFER, "the line keeps the offer, so the next yes answers exactly it");
  assertEquals(tapped, [], "nothing read, nothing tapped");
});

// Re-review of #902 (2): a hand-off card, then a batch's digest: a plain yes gets the same one line, never silence to the brain.
Deno.test("re-review of #902 (2): a plain 'yes' to a hand-off card behind a digest sends nothing and asks, in one line, about that card", async () => {
  const h = { id: 30, thread_id: T, role: "assistant", meta: { intent: HANDOFF_CARD_INTENT, handoff_card: { id: "job-3", hash: "h3" } } };
  const sent: unknown[] = [];
  const base = supabaseHandoffStore(stubAdmin([h, status(31, "status:closeout:card-1#2")]) as any);
  const store = { ...base, rows: async () => [], yes: async (_u: string, id: string) => { sent.push(id); return { ok: true }; }, done: async () => ({ ok: true }) };
  const out = await handoffTurn({ message: "yes", userId: "u", threadId: T, store: store as any });
  assertEquals(out?.status, "which_card");
  assertEquals(String(out?.reply).includes("1 application"), true, String(out?.reply));
  assertEquals(String(out?.reply).split("\n").length, 1);
  assertEquals((out?.meta as any)?.handoff_card, { id: "job-3", hash: "h3" }, "the next yes answers exactly that card");
  assertEquals(sent, [], "nothing sent");
});

// Re-review of #902 (LOW a): the card behind the digest is past its text-yes window, so a yes could not approve it. The line never
// invites "yes": it says nothing was approved and sends the person to "show my applications"; it carries no card id.
Deno.test("re-review of #902 (LOW a): a card past its yes window behind a digest: no 'Reply yes', a fresh card instead", async () => {
  const { store, answered } = cardStoreWith([cardRow(20), status(21, "status:closeout:x#1")]);
  const late = Date.parse("2026-11-30T11:55:00Z") + CARD_TEXT_YES_WINDOW_MS + 60_000;
  const out = await cardTurn({ message: "yes", userId: "u", threadId: T, now: late, store });
  assertEquals(out?.status, "stale_card");
  assertEquals(out?.card_id, undefined, "no card rides the line: the next yes approves nothing");
  assertEquals(/reply "yes"/i.test(String(out?.reply)), false, String(out?.reply));
  assertEquals(/show my applications/.test(String(out?.reply)), true, String(out?.reply));
  assertEquals(String(out?.reply).split("\n").length, 1);
  assertEquals(answered, []);
  assertEquals(cardWaiting(out!), false);
});

// D-107 (one combined card for every re-checked hand-off): the combined card behind a batch's digest gets the same one line, and a
// plain yes binds to none of its cards; a receipt after it leaves every card bound.
const combined = { id: 30, thread_id: T, role: "assistant", meta: { intent: HANDOFF_CARD_INTENT, handoff_card: { id: "job-3", hash: "h3" }, handoff_cards: [{ id: "job-3", hash: "h3" }, { id: "job-4", hash: "h4" }] } };

Deno.test("D-107: the combined hand-off card behind a digest: no card is bound; a receipt instead leaves all of them bound", async () => {
  const s = supabaseHandoffStore(stubAdmin([combined, status(31, "status:closeout:card-1#2")]) as any);
  assertEquals(await s.lastShown(T), null);
  assertEquals(await s.lastShownAll!(T), []);
  assertEquals(await s.shadowedAll!(T), [{ id: "job-3", hash: "h3" }, { id: "job-4", hash: "h4" }]);
  assertEquals(await supabaseHandoffStore(stubAdmin([combined, receipt(31)]) as any).lastShownAll!(T), [{ id: "job-3", hash: "h3" }, { id: "job-4", hash: "h4" }]);
});

Deno.test("D-107: a plain 'yes' to the combined hand-off card behind a digest sends nothing and asks, in one line, about its 2 applications", async () => {
  const sent: unknown[] = [];
  const base = supabaseHandoffStore(stubAdmin([combined, status(31, "status:closeout:card-1#2")]) as any);
  const store = { ...base, rows: async () => [], yes: async (_u: string, id: string) => { sent.push(id); return { ok: true }; }, done: async () => ({ ok: true }) };
  const out = await handoffTurn({ message: "yes", userId: "u", threadId: T, store: store as any });
  assertEquals(out?.status, "which_card");
  assertEquals(String(out?.reply).includes("2 applications"), true, String(out?.reply));
  assertEquals(String(out?.reply).split("\n").length, 1);
  assertEquals((out?.meta as any)?.handoff_cards, [{ id: "job-3", hash: "h3" }, { id: "job-4", hash: "h4" }], "the next yes answers exactly that card");
  assertEquals(sent, [], "nothing sent");
});
