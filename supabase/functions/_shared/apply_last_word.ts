// r13 apply lane (coordinator's correctness fix (a), 2026-11-29): an answer binds to the question it answers, and a yes to the card or
// hand-off card it approves, by that question's or card's own id, never by "is the thread's last message".
//
// Since 20261021100000 (career_proactive_last_word) every text Trainee starts is written into the thread when it is delivered, so the
// thread's newest assistant row can be a receipt, a status line or a digest that landed while a question or a card was still waiting
// on the person. Every "last word" read then saw the receipt, and the person's answer or yes was ignored and asked again.
//
// An INFORMATIONAL text (a receipt, a status line, a digest: it reports, it asks nothing) is skipped when the apply lane reads the
// thread's last word; the prompt before it (a question set, a card, a hand-off card) stays the one an answer or a yes refers to. A text
// that prompts (an alert offering roles, a follow-up draft, a brief) still ends what came before it, exactly as before, and so does any
// conversational reply. The question set or card itself is still checked by its own id, hash and age by each caller.
export const INFORMATIONAL_KINDS = new Set(["receipt", "status", "digest"]);

// deno-lint-ignore no-explicit-any
export const isInformational = (meta: any): boolean => !!meta && meta.proactive === true && INFORMATIONAL_KINDS.has(String(meta.kind ?? ""));

// The newest assistant row of the thread that is not an informational text, looking back over at most `depth` rows (a burst of
// receipts larger than that is read as the end of the prompt: nothing older is taken as current).
// deno-lint-ignore no-explicit-any
export async function lastPromptRow(admin: any, threadId: string, select = "meta", depth = 25): Promise<any | null> {
  const cols = select.split(",").map((s) => s.trim()).includes("meta") ? select : `${select},meta`;
  const r = await admin.from("agent_messages").select(cols).eq("thread_id", threadId).eq("role", "assistant").order("id", { ascending: false }).limit(depth);
  if (r.error) throw new Error(`read the last reply: ${r.error.message}`);
  for (const row of r.data ?? []) if (!isInformational(row?.meta)) return row;
  return null;
}
