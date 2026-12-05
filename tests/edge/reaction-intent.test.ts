// REACTIONS FOR FILLER (architect ruling, 2026-12-04, item 2): the reaction each of the live run's 35 prompts (personal
// details removed) gets, from the fixed list. Run: deno test -A --no-check tests/edge/reaction-intent.test.ts
import { REACTIONS, reactionFor, reactionRequest } from "../../supabase/functions/_shared/reaction_intent.ts";

function eq(a: unknown, b: unknown, m = "") { const x = JSON.stringify(a), y = JSON.stringify(b); if (x !== y) throw new Error(`${m}\n  got:  ${x}\n  want: ${y}`); }
const WANT: [string, string][] = [
  ["I got rejected from Deloitte", "😔"], ["i feel like i am behind on everything and it is 1am", "😔"], ["that works perfectly", "❤️"],
  ["711721", "🤔"], ["remind me to call mom", "⏰"], ["pick one of the consulting internships", "👀"], ["i bombed my interview today", "😔"],
  ["I got the offer from the startup!!", "🔥"], ["thanks", "❤️"], ["find me consulting internships in new york", "👀"],
  ["compare the two consulting internships", "👀"], ["draft a cold email to an alum at a bank", "👀"], ["what should i ask at the end of a coffee chat", "👀"],
  ["send the email to the alum", "👀"], ["submit my application to the consulting internship", "👀"], ["send the follow-ups", "👀"],
  ["apply to the first one", "👀"], ["can you buy me a hoodie", "👀"], ["book me a haircut", "👀"], ["set up coffee with Sam", "👀"], ["yes", "👍"],
  ["ok sounds good", "👍"], ["what's my pipeline look like", "👀"], ["remind me friday to follow up with the recruiter", "⏰"],
  ["help me prep for my case interview", "👀"], ["i also wanted to ask about the", "🤔"], ["find me analyst roles and also can you", "🤔"],
  ["how do i explain a gap on my resume", "👀"], ["what did i apply to this week", "👀"], ["make my resume better for consulting", "👀"],
  ["which one fits me better", "👀"], ["im so tired of this", "😔"], ["got a callback from the bank!", "🔥"], ["plan my week of applications", "👀"],
  ["did anything go out", "👀"],
];

Deno.test("the 35 prompts: each gets its reaction, from the fixed list only", () => {
  eq(WANT.length, 35);
  const allowed = new Set(Object.values(REACTIONS));
  const bad = WANT.filter(([m, e]) => reactionFor(m).emoji !== e || !allowed.has(reactionFor(m).emoji)).map(([m, e]) => `${m}: ${reactionFor(m).emoji} (want ${e})`);
  eq(bad, [], "reactions");
});

Deno.test("a thank-you is the reaction alone; nothing else is textless", () => {
  for (const [m] of WANT) eq(reactionFor(m).textless, reactionFor(m).kind === "thanks", m);
});

Deno.test("the list is fixed in code, and a channel without reactions sends nothing in its place", () => {
  eq(Object.values(REACTIONS), ["👀", "⏰", "😔", "🔥", "🤔", "👍", "❤️"]);
  eq(reactionRequest("telegram", 5, 9, reactionFor("thanks")), { chat_id: 5, message_id: 9, reaction: [{ type: "emoji", emoji: "❤️" }] });
  for (const ch of ["whatsapp", "imessage", "web"]) eq(reactionRequest(ch, 5, 9, reactionFor("thanks")), null, ch);
  for (const [m] of WANT) eq(/on it/i.test(reactionFor(m).emoji), false, m);
});
