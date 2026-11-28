// S3 r12i (dev H013, 2026-11-28): a stop or hold on an external effect ("stop — don't submit anything yet", "hold off, don't send
// anything until I say") is acknowledged in code's own words, on every path, the record lookup included. The model's own hold
// sentences ("Understood, I'm holding everything") can be dropped by the applications hold (career_brain.ts keptSentences: a status
// word in a sentence holds it), and then the stop was never answered: only code's record line reached the person.
// The line code states is a fact of the product, not a promise: an external effect runs only on the person's yes to the exact
// payload shown (D-MS-1, D-MN-2; loop.ts never runs an external tool, it only asks for approval), so on a brain turn nothing was
// submitted or sent, and nothing is without that yes. It says nothing of where their applications stand, and never that anything
// was stopped or held (no write here holds anything).
import type { Boundary } from "./turn_notes.ts";

export const HOLD_LINE: Record<Boundary, string> = {
  submit: "Nothing was submitted, and nothing will be submitted without your yes to exactly what I show you.",
  send: "Nothing was sent, and nothing will be sent without your yes to exactly what I show you.",
};
// A hold: the boundary is about now or until later ("stop", "hold", "wait", "pause", "yet", "for now", "until I say"), so the
// boundary is itself the ask. A boundary beside another ask with none of these ("find data roles, don't apply") keeps D-061 G6's
// path (the brain's own closing line), unchanged.
const HOLD_WORD = /(?<![\p{L}])(?:stop|hold(?:\s+off)?|wait|pause|freeze|not\s+yet|yet|for\s+now|until|till|unless|before\s+i\s+(?:say|tell|check|look))(?![\p{L}])/iu;
export function holdAsk(message: string, boundary: Boundary | null): boolean {
  return !!boundary && HOLD_WORD.test(String(message ?? "").replace(/[’`]/g, "'"));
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
// The reply with code's line leading it, once, or the reply unchanged (not a hold, or the rule is already said).
export function holdSaid(reply: string, message: string, boundary: Boundary | null): string {
  const r = String(reply ?? "");
  if (!boundary || !holdAsk(message, boundary) || !r.trim() || r.includes(HOLD_LINE[boundary]) || statesRule(r)) return r;
  const rest = r.split("\n").map((l) => l.split(/(?<=[.!?])[ \t]+/).filter((s) => !BARE_NOT_DONE.test(s)).join(" ")).join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return rest ? `${HOLD_LINE[boundary]}\n\n${rest}` : HOLD_LINE[boundary];
}
