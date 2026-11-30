// r13 apply lane, correctness fix (a): a receipt, status line or digest delivered into the thread while a question set, a card or a
// hand-off card waits on the person never becomes the "last word" that answer or yes is checked against. The answer or yes binds to
// that question set or card by its own id (and the card's hash); a text that prompts, or any conversational reply, still ends it.
// Each store reads agent_messages the way production does, here through a stub of the supabase client over one thread's rows.
import { assertEquals } from "jsr:@std/assert@1";
import { isInformational, lastPromptRow } from "../../supabase/functions/_shared/apply_last_word.ts";
import { QUESTIONS_INTENT, supabaseQuestionStore } from "../../supabase/functions/_shared/career_apply_questions.ts";
import { CARD_INTENT, supabaseCardStore } from "../../supabase/functions/_shared/career_apply_cards.ts";
import { HANDOFF_CARD_INTENT, supabaseHandoffStore } from "../../supabase/functions/_shared/career_apply_handoff.ts";
import { liveOfferRow } from "../../supabase/functions/_shared/apply_all_yes.ts";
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
