// REACTIONS FOR FILLER (architect ruling "pause answers first", 2026-12-04, item 2): the "on it — ..." interim text is to be
// replaced on Telegram by a reaction on the person's own message (Bot API setMessageReaction), chosen by what the message
// is. The list is fixed here, in code. Channels without reactions send nothing in its place. A reaction is acknowledgement
// only: it never claims a result, and a thank-you takes the reaction alone, with no text.
// Wiring it into channel_inbound.ts in place of ackFor waits on an architect amendment: tests/architect pins the interim text.

export const REACTIONS = Object.freeze({
  work: "👀", // a work request
  reminder: "⏰", // a reminder
  hard: "😔", // hard news or feelings
  good: "🔥", // good news
  unclear: "🤔", // unclear, cut off or merged
  confirmed: "👍", // confirmed
  thanks: "❤️", // thanks / that works perfectly: the reaction alone, no text
} as const);
export type ReactionKind = keyof typeof REACTIONS;
export interface Reaction { kind: ReactionKind; emoji: string; textless: boolean }

const THANKS = /^\W*(?:thanks?|thank you|thx|ty|tysm|that works( perfectly)?|perfect|appreciate (?:it|you))\W*$/i;
const CONFIRM = /^\W*(?:yes|yep|yeah|yup|ok(?:ay)?|k|sure|sounds good|ok sounds good|go ahead|do it|confirmed?|approved?|correct|right)\W*$/i;
const REMIND = /\bremind(?:er)? me\b|\bset (?:a )?reminder\b/i;
const HARD = /\b(?:rejected|rejection|bombed|didn'?t get|did not get|ghosted|laid off|fired|failed|behind on everything|exhausted|tired of|stressed|anxious|overwhelmed|sad|give up|hopeless)\b/i;
const GOOD = /\b(?:got (?:the|an|a) (?:offer|callback|interview|call back)|got in|accepted|passed|landed|great news)\b|!{2,}/i;
const CUT_OFF = /\b(?:the|a|an|and|or|to|about|can you|also|with|for|of)\s*$/i;

/** The reaction for a message, by intent. Always one of REACTIONS. */
export function reactionFor(message: string): Reaction {
  const m = String(message ?? "").replace(/[’]/g, "'").trim();
  const pick = (kind: ReactionKind): Reaction => ({ kind, emoji: REACTIONS[kind], textless: kind === "thanks" });
  if (!m) return pick("unclear");
  if (THANKS.test(m)) return pick("thanks");
  if (CONFIRM.test(m)) return pick("confirmed");
  if (CUT_OFF.test(m) || /^\d{4,8}$/.test(m)) return pick("unclear");
  if (REMIND.test(m)) return pick("reminder");
  if (HARD.test(m)) return pick("hard");
  if (GOOD.test(m)) return pick("good");
  return pick("work");
}

/** The Bot API setMessageReaction body for a reaction; null on a channel without reactions (nothing is sent instead). */
export function reactionRequest(channel: string, chatId: number | string, messageId: number, r: Reaction) {
  if (channel !== "telegram") return null;
  return { chat_id: chatId, message_id: messageId, reaction: [{ type: "emoji", emoji: r.emoji }] };
}
