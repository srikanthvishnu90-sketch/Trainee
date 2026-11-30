// R13 (review of #890 follow-up): a count of the thread's list with words after it ("all 8 of them except google", "the top 3 of
// them except google") never drops those words: the clean reader hands them on as unread, and nothing is queued on a guess.
import assertNode from "node:assert/strict";
import { applyManyAsk } from "../../supabase/functions/_shared/career_apply_chat.ts";

const eq = (a: unknown, b: unknown, m?: string) => assertNode.deepStrictEqual(a, b, m);

Deno.test("a list count with a tail keeps the tail; a plain list count is the count", () => {
  eq(applyManyAsk("apply to all 8 of them except google"), { kind: "all", unreadList: "except google" });
  eq(applyManyAsk("apply to the top 3 of them except google"), { kind: "all", unreadList: "except google" });
  eq(applyManyAsk("apply to 3 of them"), { kind: "first", n: 3 });
  eq(applyManyAsk("apply to the top 3 of them"), { kind: "first", n: 3 });
});
