// S3 r12i (dev H013, 2026-11-28): a stop or hold on an external effect (a stop beside a "don't submit" or "don't send",
// for now or until they say) is acknowledged in code's own words, on every path, the record lookup included. The model's own hold
// sentences ("Understood, I'm holding everything") can be dropped by the applications hold (career_brain.ts keptSentences: a status
// word in a sentence holds it), and then the stop was never answered: only code's record line reached the person.
// Review of #884 (B2): such a message is not a host stop (career_host.js stopControlOf reads no "don't submit" boundary), so nothing
// is held on this turn, and something approved earlier still goes (career_outreach_replies.ts claimActions drains approved actions;
// a queued application stays queued). So code says only what is true from its own reads:
//   - always, that nothing was submitted (or sent) this turn: loop.ts never runs an external tool, it only asks for approval;
//   - that nothing will be submitted without their yes to exactly what is shown, only when code read their applications (the
//     situation's career_apply_jobs) and none approved is still queued or running;
//   - when some are, which ones, that they were NOT held, and the words that hold them through the host's real stop ("stop all my
//     applications": career_stop_truth.ts holdUnsent, read back);
//   - when it could not read them (and always for messages: approved outreach actions and the send queue are not in the
//     situation), that it cannot see what is waiting, and the same words.
// The model's own assurances that nothing goes out without their yes are taken out of such a reply: code's lines replace them.
import type { Boundary } from "./turn_notes.ts";

import type { Situation } from "../career_situation.ts";

export const HOLD_NOW: Record<Boundary, string> = { submit: "Nothing was submitted this turn.", send: "Nothing was sent this turn." };
export const HOLD_NONE_QUEUED = "Nothing you approved is queued to submit, so nothing will be submitted without your yes to exactly what I show you.";
export const HOLD_COMMAND: Record<Boundary, string> = { submit: "stop all my applications", send: "stop all my emails" };
// (review of ad294137c, B3: the offer says only what the host's stop does: career_stop_truth.ts holdUnsent, whose applications part is
// career_apply_cancel_for; a row already started, or one set up elsewhere, is not cancelled by it)
const holdOffer: Record<Boundary, string> = {
  submit: `Say "${HOLD_COMMAND.submit}" and I'll cancel every approved application still queued that has not started.`,
  send: `Say "${HOLD_COMMAND.send}" and I'll hold every approved message that has not started sending.`,
};
export const HOLD_UNSEEN: Record<Boundary, string> = {
  submit: `I couldn't read your application queue just now, so I can't say whether something you approved earlier is still waiting to go. ${holdOffer.submit}`,
  send: `I can't see from here whether a message you approved earlier is still waiting to go. ${holdOffer.send}`,
};
// The rows career_apply_cancel_for cancels, mirrored (supabase/migrations/20261026230017_career_cloud_hosted_apply.sql: "state =
// 'queued' and attempts = 0 and source is null"; tests/architect/s3-r12i-hold-and-floor-20261128.test.ts pins the two together). A row
// whose attempts or source code did not read is never counted as cancellable.
export const CANCEL_FOR = { state: "queued", attempts: 0, source: null } as const;
export const cancellable = (t: { state?: unknown; evidence?: { attempts?: number; origin?: string | null } }) =>
  t.state === CANCEL_FOR.state && t.evidence?.attempts === CANCEL_FOR.attempts && t.evidence?.origin === CANCEL_FOR.source;
const label = (t: any) => `${t.company ?? "an employer"}${t.title ? ` (${t.title})` : ""}`;
export interface Pending { holdable: string[]; queuedOther: string[]; running: string[]; waitingOnYou: string[] }
// What code read of the approved applications not finished (null: not read): those the stop would cancel, those queued that it would
// not (already tried, or set up elsewhere, or not read), those running now, those waiting on the person.
export function pendingApplications(situation: Situation | null | undefined): Pending | null {
  if (!situation || !Array.isArray(situation.tasks) || (situation.unreadable ?? []).includes("jobs")) return null;
  const jobs = situation.tasks.filter((t: any) => t.kind === "application" && t.source === "career_apply_jobs");
  return {
    holdable: jobs.filter((t: any) => cancellable(t)).map(label),
    queuedOther: jobs.filter((t: any) => t.state === "queued" && !cancellable(t)).map(label),
    running: jobs.filter((t: any) => t.state === "driving").map(label),
    waitingOnYou: jobs.filter((t: any) => t.state === "needs_user").map(label),
  };
}
const listed = (xs: string[]) => xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}` : xs[0] ?? "";
// Code's lines for a hold, from its own reads.
export function holdLines(boundary: Boundary, situation: Situation | null | undefined): string {
  if (boundary === "send") return `${HOLD_NOW.send} ${HOLD_UNSEEN.send}`;
  const p = pendingApplications(situation);
  if (p === null) return `${HOLD_NOW.submit} ${HOLD_UNSEEN.submit}`;
  if (!p.holdable.length && !p.queuedOther.length && !p.running.length && !p.waitingOnYou.length) return `${HOLD_NOW.submit} ${HOLD_NONE_QUEUED}`;
  const parts = [HOLD_NOW.submit];
  if (p.holdable.length) parts.push(`Approved and still queued: ${listed(p.holdable)}. I have not held ${p.holdable.length > 1 ? "them" : "it"}. ${holdOffer.submit}`);
  if (p.queuedOther.length) parts.push(`Approved and queued, but already tried or set up elsewhere, so that stop would not cancel ${p.queuedOther.length > 1 ? "them" : "it"}: ${listed(p.queuedOther)}.`);
  if (p.running.length) parts.push(`Running now, so ${p.running.length > 1 ? "they" : "it"} can't be held: ${listed(p.running)}.`);
  if (p.waitingOnYou.length) parts.push(`Waiting on you before ${p.waitingOnYou.length > 1 ? "they go" : "it goes"} on: ${listed(p.waitingOnYou)}.`);
  return parts.join(" ");
}
// A hold: the boundary is about now or until later ("stop", "hold", "wait", "pause", "yet", "for now", "until I say"), so the
// boundary is itself the ask. A boundary beside another ask with none of these ("find data roles, don't apply") keeps D-061 G6's
// path (the brain's own closing line), unchanged.
const HOLD_WORD = /(?<![\p{L}])(?:stop|hold(?:\s+off)?|wait|pause|freeze|not\s+yet|yet|for\s+now|until|till|unless|before\s+i\s+(?:say|tell|check|look))(?![\p{L}])/iu;
// The boundary must be the whole ask: a question or another request beside it ("what would you need to submit it? don't apply yet")
// is answered on its own path, unchanged (the words of career_host.js ASK_WORD_RE, read outside the boundary's own clause).
const ASK_WORD = /\bfind\b(?!\s+out\b)|\b(?:search|look for|look up|dig up|pull up|get me|show me|give me|apply to|draft|write|tell me|research|show|list|name|explain|help)\b|\b(?:what|how|why|who|which|where|when) (?:should|do|does|did|can|could|would|is|are|was|were|has|have)\b/i;
// (review of ad294137c: the boundary's clause ends at a turn to another ask, "… yet but submit Stripe", as at punctuation)
const BOUNDARY_CLAUSE = /\b(?:don'?t|dont|do not|never|no need to)\b[^,.;:!?\u2014\u2013]*?(?=\s+(?:but|then|however|instead|and\s+(?:then\s+)?(?:submit|apply|send|go\s+ahead))\b|[,.;:!?\u2014\u2013]|$)/gi;
// (review of #884, B2: and nothing else is asked or said beside it: what is left outside the boundary's clause is only the hold's
// own words, so "don't submit it yet, change the cover letter first", "don't apply yet. I got the offer from Ramp!" are not holds;
// nor is "I'll submit it myself", whose remainder is their own act)
const FILLER = new Set(["stop", "hold", "on", "off", "wait", "pause", "freeze", "please", "pls", "plz", "ok", "okay", "now", "for", "yet", "just", "actually", "hey", "hmm", "um", "thanks", "thank", "you", "everything", "anything", "all", "right", "sec", "second", "minute", "moment", "a", "until", "till", "i", "say", "so", "tell", "me", "go", "ahead", "it", "that", "this", "up", "there", "no", "not", "and", "but", "still"]);
export function holdAsk(message: string, boundary: Boundary | null): boolean {
  const m = String(message ?? "").replace(/[’`]/g, "'");
  if (!boundary || !HOLD_WORD.test(m) || m.includes("?")) return false;
  const rest = m.replace(BOUNDARY_CLAUSE, " ");
  if (ASK_WORD.test(rest)) return false;
  return (rest.toLowerCase().match(/[\p{L}']+/gu) ?? []).every((w) => FILLER.has(w.replace(/'s$/, "")));
}
// The reply already states the rule itself, in any wording, as something that holds from now on: a sentence with "without / until
// your yes (approval, ok, go-ahead, permission)" and a future or standing verb, and no past report in it.
const RULE = /\b(?:without|until|unless)\s+(?:you\s+(?:say\s+|give\s+)?)?(?:your\s+)?(?:(?:explicit|clear|own)\s+)?(?:yes|approval|approve|ok|okay|say-so|go-ahead|permission)\b/i;
const FUTURE = /\b(?:will|won'?t|never|goes|go|gets?|only|can'?t|cannot|is\s+(?:sent|submitted))\b/i;
const PAST = /\b(?:was|were|has\s+been|have\s+been|had\s+been|went)\b/i;
const sentences = (t: string) => String(t ?? "").split(/(?<=[.!?])\s+|\n+/).map((x) => x.trim()).filter(Boolean);
export const statesRule = (reply: string) => sentences(reply).some((s) => RULE.test(s) && FUTURE.test(s) && !PAST.test(s.split(RULE)[0] ?? ""));
// A bare "nothing was submitted / sent" sentence of the model's, which code's line says again.
const BARE_NOT_DONE = /^\W*(?:nothing\s+(?:was|has\s+been|got)\s+(?:sent|submitted|applied(?:\s+(?:to|for))?)(?:\s+(?:or|and)\s+(?:sent|submitted|applied(?:\s+(?:to|for))?))?|i\s+(?:submitted|sent)\s+nothing|i\s+(?:haven'?t|have\s+not|didn'?t|did\s+not)\s+(?:sent|submitted|send|submit)\s+anything)(?:\s+(?:yet|anywhere|for\s+you|this\s+turn))?\W*$/i;
const HOLD_CLAIM = /\b(?:i'?m|i am|i'?ve|i have|i'?ll|i will|we'?re|we are)\s+(?:now\s+|already\s+)?(?:holding|held|hold|pausing|paused|pause|stopping|stopped|stop|cancell?ing|cancell?ed|cancel|freezing|frozen|freeze|putting\s+\w+\s+on\s+hold|put\s+\w+\s+on\s+hold)\b|\b(?:is|are|has\s+been|have\s+been|was|were)\s+(?:now\s+)?(?:on\s+hold|held|paused|stopped|cancell?ed|frozen)\b|\b(?:everything|all\s+of\s+it|it\s+all)\s+(?:is|stays)\s+(?:on\s+hold|paused|held)\b/i;
const EFFECT_SAID = /(?<![\p{L}])(?:submit\w*|send\w*|sent|go(?:es|ing)?\s+out|went\s+out|gone\s+out|apply|applies|applied|applying|application\w*|hold\w*|held|paus\w*|stop(?:s|ped|ping)?|cancel\w*|queue\w*|on\s+hold|in\s+line|waiting|approv\w*|go\s+ahead|goes\s+ahead|nothing\s+will\s+(?:happen|move|go)|park\w*|mov(?:e|es|ed|ing)|email\w*|messag\w*|contact\w*|reach\w*\s+out|on\s+ice|freez\w*|frozen|until\s+you\s+(?:say|tell|give|confirm)|until\s+i\s+hear|won['’]?t\s+(?:go|happen|move)|will\s+wait|stays?\s+put|sit\s+tight|standing\s+by|stand\s+by)(?![\p{L}])/iu;
// The reply with code's lines leading it, once; the model's own assurances and bare "nothing was submitted" go. Unchanged when it is
// not a hold.
// `protect`: code's own lines already in the reply (the record's coverage line, a tracker receipt): never the model's, never removed.
export function holdSaid(reply: string, message: string, boundary: Boundary | null, situation?: Situation | null, protect: readonly string[] = []): string {
  const r = String(reply ?? "");
  if (!boundary || !holdAsk(message, boundary) || !r.trim()) return r;
  const lines = holdLines(boundary, situation);
  if (r.includes(lines)) return r;
  // (a claim that a hold was applied, "I'm holding everything", is untrue here: no write held anything; its leading "Understood" stays)
  // (coordinator's harness, b3-needs-user: "Okay, nothing will go out." stood. On a hold turn every statement of the model's about what
  // was or will be submitted, sent, held, paused, cancelled or queued goes, however it is worded: those are code's lines alone. Its
  // leading acknowledgement stays; a question stays.)
  const one = (x: string) => {
    if (/\?\s*["'”’)]*\s*$/.test(x) || protect.some((p) => p && p.includes(x.trim()))) return x;
    if (!BARE_NOT_DONE.test(x) && !statesRule(x) && !HOLD_CLAIM.test(x) && !EFFECT_SAID.test(x)) return x;
    const ack = /^\W*(understood|got it|okay|ok|sure|noted|of course|will do|alright|all right)\b/i.exec(x);
    return ack ? `${ack[1].charAt(0).toUpperCase()}${ack[1].slice(1)}.` : "";
  };
  const rest = r.split("\n").map((l) => l.split(/(?<=[.!?])[ \t]+/).map(one).filter(Boolean).join(" ")).join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return rest ? `${lines}\n\n${rest}` : lines;
}
