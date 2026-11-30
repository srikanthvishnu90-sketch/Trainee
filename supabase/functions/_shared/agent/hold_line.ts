// S3 r12i (dev H013, 2026-11-28): a stop or hold on an external effect ("don't submit anything until I say so", "hold off, don't send
// it yet") is acknowledged in code's own words. The model's own hold sentences were dropped by the applications hold, and the stop went
// unanswered.
// Such a message is not a host stop (career_host.js stopControlOf reads no "don't submit" boundary), so nothing is held on this turn,
// and something approved earlier still goes. Code therefore says only what its own reads make true:
//   - always, that nothing was submitted (or sent) this turn (loop.ts never runs an external tool; it only asks for approval);
//   - that nothing will be submitted without their yes, only when the read of their applications is complete (the situation's
//     career_apply_jobs, not cut at its row limit) and none approved is still queued, running or waiting on them;
//   - otherwise what it read, row by row, as what it is: queued and cancellable by the host's real stop (career_apply_cancel_for:
//     state 'queued', attempts 0, source null), queued but not cancellable by it, queued with that not read, running now (can't be
//     held), or waiting on them; the stop's words are offered only when a row it would cancel is there;
//   - for messages: approved outreach actions and the send queue are not in the situation, so no assurance at all.
// Architect decision (review 3 of #884): on a hold turn the reply is a keep-list. It is code's lines, plus from the model only a leading
// acknowledgement ("Okay", "Understood", "Got it", "Sure") and its questions. Every other model sentence goes, however it is worded.
// A turn is a hold turn only when the message is a pure hold, no tool wrote anything this turn, and the host is not already holding it
// (career_brain.ts decides the last two); any doubt falls back to trunk's path.
import type { Boundary } from "./turn_notes.ts";
import type { Situation } from "../career_situation.ts";

export const HOLD_NOW: Record<Boundary, string> = { submit: "Nothing was submitted this turn.", send: "Nothing was sent this turn." };
export const HOLD_NONE_QUEUED = "Nothing you approved is queued to submit, so nothing will be submitted without your yes to exactly what I show you.";
export const HOLD_COMMAND: Record<Boundary, string> = { submit: "stop all my applications", send: "stop all my emails" };
// (the offer says only what the host's stop does: career_stop_truth.ts holdUnsent, whose applications part is career_apply_cancel_for)
const holdOffer: Record<Boundary, string> = {
  submit: `Say "${HOLD_COMMAND.submit}" and I'll cancel every approved application still queued that has not started.`,
  send: `Say "${HOLD_COMMAND.send}" and I'll hold every approved message that has not started sending.`,
};
export const HOLD_UNSEEN: Record<Boundary, string> = {
  submit: `I couldn't read your application queue just now, so I can't say whether something you approved earlier is still waiting to go. ${holdOffer.submit}`,
  send: `I can't see from here whether a message you approved earlier is still waiting to go. ${holdOffer.send}`,
};
export const HOLD_PARTIAL = "I read only part of your application queue, so I can't say nothing else you approved is waiting.";
// The rows career_apply_cancel_for cancels, mirrored (supabase/migrations/20261026230017_career_cloud_hosted_apply.sql: "state =
// 'queued' and attempts = 0 and source is null"; tests/architect/s3-r12i-hold-and-floor-20261128.test.ts pins the two together).
export const CANCEL_FOR = { state: "queued", attempts: 0, source: null } as const;
type Row = { state?: unknown; evidence?: { attempts?: number; origin?: string | null } };
const readBoth = (t: Row) => typeof t.evidence?.attempts === "number" && t.evidence?.origin !== undefined;
export const cancellable = (t: Row) => t.state === CANCEL_FOR.state && t.evidence?.attempts === CANCEL_FOR.attempts && t.evidence?.origin === CANCEL_FOR.source;
const label = (t: any) => `${t.company ?? "an employer"}${t.title ? ` (${t.title})` : ""}`;
export interface Pending { holdable: string[]; queuedOther: string[]; queuedUnread: string[]; running: string[]; waitingOnYou: string[]; partial: boolean }
// What code read of the approved applications not finished (null: not read).
export function pendingApplications(situation: Situation | null | undefined): Pending | null {
  if (!situation || !Array.isArray(situation.tasks) || (situation.unreadable ?? []).includes("jobs")) return null;
  const jobs = situation.tasks.filter((t: any) => t.kind === "application" && t.source === "career_apply_jobs");
  const queued = jobs.filter((t: any) => t.state === "queued");
  return {
    holdable: queued.filter((t: any) => cancellable(t)).map(label),
    queuedOther: queued.filter((t: any) => readBoth(t) && !cancellable(t)).map(label),
    queuedUnread: queued.filter((t: any) => !readBoth(t)).map(label),
    running: jobs.filter((t: any) => t.state === "driving").map(label),
    waitingOnYou: jobs.filter((t: any) => t.state === "needs_user").map(label),
    partial: (situation.partial ?? []).includes("jobs"),
  };
}
const listed = (xs: string[]) => xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}` : xs[0] ?? "";
const it = (xs: string[]) => xs.length > 1 ? "them" : "it";
// Code's lines for a hold, from its own reads.
export function holdLines(boundary: Boundary, situation: Situation | null | undefined): string {
  if (boundary === "send") return `${HOLD_NOW.send} ${HOLD_UNSEEN.send}`;
  const p = pendingApplications(situation);
  if (p === null) return `${HOLD_NOW.submit} ${HOLD_UNSEEN.submit}`;
  const none = !p.holdable.length && !p.queuedOther.length && !p.queuedUnread.length && !p.running.length && !p.waitingOnYou.length;
  if (none && !p.partial) return `${HOLD_NOW.submit} ${HOLD_NONE_QUEUED}`;
  const parts = [HOLD_NOW.submit];
  if (p.holdable.length) parts.push(`Approved and still queued: ${listed(p.holdable)}. I have not held ${it(p.holdable)}. ${holdOffer.submit}`);
  if (p.queuedOther.length) parts.push(`Approved and queued, but already tried or set up elsewhere, so that stop would not cancel ${it(p.queuedOther)}: ${listed(p.queuedOther)}.`);
  if (p.queuedUnread.length) parts.push(`Approved and queued, and I did not read whether that stop would cancel ${it(p.queuedUnread)}: ${listed(p.queuedUnread)}.`);
  if (p.running.length) parts.push(`Running now, so ${p.running.length > 1 ? "they" : "it"} can't be held: ${listed(p.running)}.`);
  if (p.waitingOnYou.length) parts.push(`Waiting on you before ${p.waitingOnYou.length > 1 ? "they go" : "it goes"} on: ${listed(p.waitingOnYou)}.`);
  if (p.partial) parts.push(`${HOLD_PARTIAL}${p.holdable.length ? "" : ` ${holdOffer.submit}`}`);
  return parts.join(" ");
}
// A pure hold: one or more boundary clauses that say only what not to do and for how long ("don't submit anything until I say so",
// "don't send the Priya follow-up I approved yet"), and around them only the hold's own words ("stop", "hold on", "wait", "please").
// No question, no other request, no news, no edit, no clause run on without punctuation: any of those is not a hold, and the turn
// takes trunk's path.
const HOLD_WORD = /(?<![\p{L}])(?:stop|hold(?:\s+off)?|wait|pause|freeze|not\s+yet|yet|for\s+now|until|till|unless|before\s+i\s+(?:say|tell|check|look))(?![\p{L}])/iu;
const BOUNDARY_CLAUSE = /\b(?:don'?t|dont|do not|never|no need to)\b[^,.;:!?—–]*/gi;
// (each part a fixed word or a bounded run of words: no nested repetition, so no input makes it backtrack)
const OBJECT = "(?:anything|any\\s+of\\s+(?:it|them)|it|them|that|this|those|these|(?:the|my)\\s+[\\p{L}'’-]+(?:\\s+[\\p{L}'’-]+){0,2}|\\p{Lu}[\\p{L}&'’.-]*(?:['’]s)?(?:\\s+(?:one|application|app|follow-up|email|message|draft))?)";
const PURE_BOUNDARY = new RegExp(`^(?:don'?t|dont|do not|never|no need to)\\s+(?:submit|apply|send)(?:\\s+(?:to|for))?(?:\\s+${OBJECT})?(?:\\s+i\\s+approved)?(?:\\s+(?:yet|for\\s+now|until\\s+i\\s+say(?:\\s+so)?|until\\s+i\\s+tell\\s+you|until\\s+you\\s+hear\\s+from\\s+me|without\\s+asking\\s+me|without\\s+me))?$`, "iu");
const FILLER = new Set(["stop", "hold", "on", "off", "wait", "pause", "freeze", "please", "pls", "plz", "ok", "okay", "now", "yet", "just", "actually", "hey", "hmm", "um", "a", "sec", "second", "minute", "moment"]);
export function holdAsk(message: string, boundary: Boundary | null): boolean {
  const m = String(message ?? "").replace(/[’`]/g, "'").trim();
  if (!boundary || !HOLD_WORD.test(m) || m.includes("?")) return false;
  const clauses = (m.match(BOUNDARY_CLAUSE) ?? []).map((c) => c.trim()).filter(Boolean);
  if (!clauses.length || !clauses.every((c) => PURE_BOUNDARY.test(c))) return false;
  const rest = m.replace(BOUNDARY_CLAUSE, " ");
  return (rest.toLowerCase().match(/[\p{L}']+/gu) ?? []).every((w) => FILLER.has(w));
}
// The model's leading acknowledgement, kept as one short word or phrase ("Okay.", "Understood.", "Got it.", "Sure.").
const ACK = /^\W*(understood|got it|okay|ok|sure|noted|of course|will do|alright|all right|no problem|sounds good)\b/i;
const QUESTION = /\?\s*["'”’)]*\s*$/;
// (review 4 of #884: a question can carry an assurance, a hold or an outcome: "Want me to keep Ramp parked, since nothing goes without
// your yes?", "Ramp is on hold, ok?", "You got the Ramp job, right?". On a hold turn a model question stands only when it says nothing
// about an effect, a hold, approval or an outcome; any doubt drops it, never keeps it: code's lines already carry what is true)
const QUESTION_CLAIM = /(?<![\p{L}])(?:hold|held|holding|pause[ds]?|pausing|park(?:ed|ing)?|stay(?:s|ing)?|stopp?(?:ed|ing)?|wait(?:s|ing)?|queued?|submit(?:s|ted|ting)?|sen[dt]s?|sending|appl(?:y|ies|ied|ying|ication|ications)|approv(?:e|ed|al)|yes|nothing|go(?:es)?\s+out|goes|locked|lock|cancel(?:led|ed|s)?|safe|untouched|touch|moving|move[sd]?|ice|brakes?|parked|got\s+(?:the|that|this)|heard|reached|finalist|round|offer(?:ed)?|interview(?:ed)?|selected|shortlisted)(?![\p{L}])|[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/iu;
// R13 (deferred from review 4 of #884): the blocklist above still let "Ramp is frozen for now, ok?", "Ramp is on standby, right?",
// "You landed the Ramp job, right?", "Congrats on the Ramp job, want me to log it?" and "Ramp ⏸ ok?" through: a list of claim words
// is never complete. A hold-turn question now stands only in a shape that is an offer or an ask from its first word to its question
// mark, in one clause: "Want me to …", "Should I …", "Would you like me to …", "Which …", "What …", "Anything else …". Nothing
// before the opener (no statement, no congratulation, no emoji), no comma, semicolon, colon or dash inside it (no tag question, no
// claim joined to the offer), no symbol; and the claim words above still drop it. Any doubt drops it: code's lines carry what is true.
const OFFER_SHAPE = /^(?:(?:do\s+you\s+)?want\s+me\s+to|would\s+you\s+like\s+me\s+to|should\s+i|shall\s+i|can\s+i|may\s+i|could\s+i)\s+[\p{L}'’ -]+\?$/iu;
const ASK_SHAPE = /^(?:which|what|where|when|how|who|anything\s+else|is\s+there\s+anything|would\s+you\s+(?:like|prefer)|do\s+you\s+(?:want|prefer)|are\s+there)(?![\p{L}])[\p{L}\p{N}'’ -]*\?$/iu;
// (words that say or presuppose a state or an outcome inside an offer: "Want me to keep Ramp frozen?", "Should I log the offer?")
const STATE_WORD = /(?<![\p{L}])(?:froze|frozen|freez\p{L}*|standby|on\s+ice|landed|congrat\p{L}*|won|accepted|hired|log(?:ged|ging)?|track(?:ed|ing)?|status|pending|done|finished|complete[d]?|keep\s+(?!searching|looking|going|digging|drafting|an\s+eye)\p{L}+|leave\s+\p{L}+)(?![\p{L}])/iu;
export const holdQuestion = (q: string) => {
  const x = q.trim();
  return !/\s[-–—]\s/.test(x) && (OFFER_SHAPE.test(x) || ASK_SHAPE.test(x)) && !QUESTION_CLAIM.test(x) && !STATE_WORD.test(x);
};
// The hold turn's reply: code's lines first, then the model's leading acknowledgement and its questions, nothing else of the model's.
// `protect`: code's own lines already in the reply (the record's coverage line, a tracker receipt, not-run lines): kept as they are.
export function holdSaid(reply: string, message: string, boundary: Boundary | null, situation?: Situation | null, protect: readonly string[] = []): string {
  const r = String(reply ?? "");
  if (!boundary || !holdAsk(message, boundary) || !r.trim()) return r;
  const lines = holdLines(boundary, situation);
  if (r.includes(lines)) return r;
  const sentences = r.split("\n").flatMap((l) => l.split(/(?<=[.!?])[ \t]+/)).map((x) => x.trim()).filter(Boolean);
  const kept: string[] = [];
  let ack = "";
  sentences.forEach((x, k) => {
    if (protect.some((p) => p && p.includes(x))) kept.push(x);
    else if (QUESTION.test(x)) { if (holdQuestion(x)) kept.push(x); }
    else if (k === 0 || (!ack && kept.every((y) => protect.some((p) => p && p.includes(y))))) {
      const a = ACK.exec(x);
      if (a && !ack) ack = `${a[1].charAt(0).toUpperCase()}${a[1].slice(1)}.`;
    }
  });
  const rest = [ack, ...kept].filter(Boolean);
  // (code's own lines keep their paragraph; the acknowledgement and questions follow)
  const own = kept.filter((x) => protect.some((p) => p && p.includes(x)));
  const theirs = [ack, ...kept.filter((x) => !own.includes(x))].filter(Boolean).join(" ");
  return [lines, own.join(" "), theirs].filter((x) => x.trim()).join("\n\n") || (rest.length ? rest.join(" ") : lines);
}
// (kept for callers and tests: whether a sentence states the rule; the keep-list above no longer needs it)
const RULE = /\b(?:without|until|unless)\s+(?:you\s+(?:say\s+|give\s+)?)?(?:your\s+)?(?:(?:explicit|clear|own)\s+)?(?:yes|approval|approve|ok|okay|say-so|go-ahead|permission)\b/i;
const FUTURE = /\b(?:will|won'?t|never|goes|go|gets?|only|can'?t|cannot|is\s+(?:sent|submitted))\b/i;
const PAST = /\b(?:was|were|has\s+been|have\s+been|had\s+been|went)\b/i;
export const statesRule = (reply: string) => String(reply ?? "").split(/(?<=[.!?])\s+|\n+/).map((x) => x.trim()).filter(Boolean).some((s) => RULE.test(s) && FUTURE.test(s) && !PAST.test(s.split(RULE)[0] ?? ""));
