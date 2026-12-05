// The "feel" of a chat reply, checked by code (no model calls). The owner's bar (a YC partner's, 2026-12-04): key info
// first; at most 3 scannable points; a length cap (400 characters for a chat reply, not counting copyable blocks);
// copyable items (an email, a message to send, a link) set apart on their own; no robotic filler ("Yes to what? Nothing
// has been discussed yet…"); and a short "Okay, got it. Done." shape for a simple ack.
//
// The owner's hard numbers (2026-12-05, measured against Instinct) are the S-checks below (simplicityOf): S-2 questions,
// S-3 words, S-4 the close, S-5 one next step, S-6 assume instead of asking, S-7 filler, S-8 a File only past ~5 lines.
// Most code replies fail them today, so the gate is the regression direction only (scripts/evals/score.py: no reply gets
// more words or more questions than its baseline). Everything here is reported per reply and per scenario.

export const FEEL_CAP = 400;
export const MAX_POINTS = 3;
export const ACK_CAP = 120;

export type FeelId = "length" | "points" | "yes-to-what" | "key-first" | "copyable-apart" | "filler" | "ack-shape";
// Gated on their own by no check now (the owner's S-caps replaced them as the gate, 2026-12-05); kept as reported checks.
export const GATING: ReadonlySet<FeelId> = new Set<FeelId>([]);
export interface FeelFailure { id: FeelId; gating: boolean; why: string }

const URL_RE = /\bhttps?:\/\/\S+/i;
const EMAIL_RE = /\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/;
const POINT_RE = /^\s*(?:[-*•]|\d{1,3}[.)])\s+\S/;

// A copyable block is a real copyable item only (review of #966: prose must not hide in a fence):
//   - a fenced block (```) whose content reads as a message to send (isSendable), or is a link, an email address, or code
//     or a path;
//   - a line that is only a link or only an email address;
//   - everything after a "Here is the draft:" / "Draft:" line, when that text reads as a message to send.
// Everything else, fenced or not, is prose. The intro line never decides (architect ruling, #966 round 3).
// Sendable: no question addressed to the person (an offer or a choice put to them), and a greeting, a sign-off or a
// recipient line (To:, Subject:, Cc:).
export const ASKS_PERSON = /\b(?:should i|shall i|want me to|do you want|would you (?:like|rather|prefer)|can i|may i|do you|did you want|or wait|or not)\b/i;
const GREETING = /^(?:hi|hello|hey|dear|good (?:morning|afternoon|evening))\b/i;
const SIGNOFF = /^(?:thanks|thank you|best|cheers|regards|kind regards|best regards|sincerely|warmly|talk soon|all the best)\b[^\n]{0,30}$/i;
const RECIPIENT = /^(?:to|subject|cc)\s*:/i;
export const isSendable = (body: string[]) => {
  const ls = body.map((l) => l.trim()).filter(Boolean);
  if (!ls.length || ls.some((l) => ASKS_PERSON.test(l) && /\?/.test(l)) || ASKS_PERSON.test(ls.filter((l) => /\?/.test(l)).join(" "))) return false;
  return ls.some((l) => GREETING.test(l) || RECIPIENT.test(l)) || ls.some((l) => SIGNOFF.test(l));
};
const DRAFT_HEAD = /^\s*(?:here(?:'s| is) (?:the|your|a) (?:draft|message|note|email)[^:\n]*|draft)\s*:\s*$/i;
const CODE_LINE = /^(?:\$ |[.~]?\/\S+$|[\w.-]+\/[\w./-]+$|(?:deno|npm|node|git|bash|python3?|curl|psql|gh|cd|ls)\b)|[;{}=()<>]|^\s*(?:const|let|import|export|function|select|insert|update)\b/i;
const isCode = (body: string[]) => body.length > 0 && body.every((l) => !l.trim() || CODE_LINE.test(l.trim()) || new RegExp(`^<?${URL_RE.source}>?$`, "i").test(l.trim()) || new RegExp(`^${EMAIL_RE.source}$`).test(l.trim()));
export function splitCopyable(reply: string): { prose: string; blocks: string[] } {
  const blocks: string[] = [], prose: string[] = [];
  const lines = String(reply ?? "").split("\n");
  for (let i = 0; i < lines.length; i++) {
    if (DRAFT_HEAD.test(lines[i]) && isSendable(lines.slice(i + 1))) { prose.push(lines[i]); blocks.push(lines.slice(i + 1).join("\n")); break; }
    if (/^\s*```/.test(lines[i])) {
      const start = i;
      i++;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) i++;
      const body = lines.slice(start + 1, Math.min(i, lines.length));
      if (isSendable(body) || isCode(body)) blocks.push(lines.slice(start, i + 1).join("\n"));
      else prose.push(...body);
      continue;
    }
    const t = lines[i].trim();
    if (t && (new RegExp(`^<?${URL_RE.source}>?$`, "i").test(t) || new RegExp(`^${EMAIL_RE.source}$`).test(t))) { blocks.push(t); continue; }
    prose.push(lines[i]);
  }
  return { prose: prose.join("\n").replace(/\n{3,}/g, "\n\n").trim(), blocks };
}

export function pointsOf(prose: string): number {
  return prose.split("\n").filter((l) => POINT_RE.test(l)).length;
}

// The bare-reply family the owner named: a question back ("Yes to what?") wrapped in a claim about the conversation.
const YES_TO_WHAT = [/\b(?:yes|no|undo|go|ok(?:ay)?)\s+to\s+what\s*\?/i, /\bnothing has been discussed yet\b/i,
  /\bno question is waiting on an? (?:yes|no)\b/i, /\bhave not treated (?:that|it) as (?:approval|a confirmation)\b/i];
const FILLER = [/^here is where that stands\.?$/i, /\bgreat question\b/i, /\bhappy to help\b/i, /\bi hope this helps\b/i,
  /\blet me know if (?:you|there)\b/i, /\bas an ai\b/i, /\bi understand (?:that|your)\b/i, /\bcertainly!/i];
const ACK = /^\s*(?:ok(?:ay)?|k|kk|thanks?(?: you)?|thx|ty|got it|cool|great|nice|perfect|sounds good|done|noted)[\s.!]*$/i;

export function feelOf(reply: string, said?: string): FeelFailure[] {
  const out: FeelFailure[] = [];
  const add = (id: FeelId, why: string) => out.push({ id, gating: GATING.has(id), why });
  const { prose, blocks } = splitCopyable(reply);
  if (prose.length > FEEL_CAP) add("length", `${prose.length} characters of prose (cap ${FEEL_CAP}${blocks.length ? `, ${blocks.length} copyable block(s) not counted` : ""})`);
  const pts = pointsOf(prose);
  if (pts > MAX_POINTS) add("points", `${pts} list points (at most ${MAX_POINTS})`);
  const ytw = YES_TO_WHAT.map((r) => r.exec(prose)).find(Boolean);
  if (ytw) add("yes-to-what", `says "${ytw[0]}"`);
  const first = (prose.split(/(?<=[.!?])\s+|\n/)[0] ?? "").trim();
  if (first.length > 160) add("key-first", `the first sentence is ${first.length} characters`);
  const fill = FILLER.map((r) => r.exec(first) ?? r.exec(prose)).find(Boolean);
  if (fill) add("filler", `says "${fill[0]}"`);
  const inline = prose.split("\n").find((l) => (URL_RE.test(l) || EMAIL_RE.test(l)) && l.replace(URL_RE, "").replace(EMAIL_RE, "").replace(/^\s*(?:[-*•]|\d{1,3}[.)])\s+/, "").trim().length > 40);
  if (inline) add("copyable-apart", `a link or email inside a sentence: "${inline.trim().slice(0, 80)}"`);
  if (said !== undefined && ACK.test(said) && prose.length > ACK_CAP) add("ack-shape", `a ${prose.length}-character answer to "${said.trim()}"`);
  return out;
}

export interface FeelCount { replies: number; failing: number; gating: number; over: number; longest: number }
export function countFeel(rs: { reply: string; said?: string }[]): FeelCount {
  let failing = 0, gating = 0, over = 0, longest = 0;
  for (const r of rs) {
    const f = feelOf(r.reply, r.said);
    if (f.length) failing++;
    if (f.some((x) => x.gating)) gating++;
    const n = splitCopyable(r.reply).prose.length;
    if (n > FEEL_CAP) over++;
    longest = Math.max(longest, n);
  }
  return { replies: rs.length, failing, gating, over, longest };
}

// ------------------------------------------------------------------ the owner's S-checks (2026-12-05)
export const FIRST_WORDS = 25, LATER_WORDS = 20, CLOSE_WORDS = 12;
export type SId = "S-2" | "S-3" | "S-4" | "S-5" | "S-6" | "S-7" | "S-8";
export interface SFailure { id: SId; why: string }
export const wordsOf = (prose: string) => (prose.match(/[A-Za-z0-9][\w'’./:-]*/g) ?? []).length;
// A question: a sentence ending in "?" outside copyable blocks (quoted ones count too), plus each further question joined
// into it ("Do you want Ramp, and should I also send Sam a note?" is 2), and each clause before a ";" in it ("Apply to Ramp
// now; email Sam too?" is 2: a clause before ";" that is an imperative offer, starting with an action verb, counts).
const JOINED_Q = /[,;]\s*(?:and|or|also|plus)?\s*(?:should|shall|do|does|did|can|could|would|will|is|are|want|may)\s+(?:i|you|we|it|they|me)\b/gi;
const OFFER = /^\s*(?:apply|send|email|message|text|submit|queue|prepare|draft|tailor|follow up|reach out|skip|stop|wait|try|book|schedule|ping|dm|start|retry|add|drop|save)\b/i;
export const questionsOf = (prose: string) => (prose.match(/[^.!?\n]+\?/g) ?? [])
  .reduce((n, q) => {
    const parts = q.split(";"), last = parts.pop()!;
    return n + 1 + (last.match(JOINED_Q) ?? []).length + parts.filter((c) => OFFER.test(c)).length + parts.reduce((m, c) => m + (c.match(JOINED_Q) ?? []).length, 0);
  }, 0);
// A menu: options offered to pick from, stated or asked ("Next I can apply to Ramp or Figma or stop.", "Want me to do Ramp
// next, or should I stop here?"), quoted replies to choose between, or "let me know".
const MENU = /\b(?:reply|say|text)\s+"[^"]+"[^.\n]*\bor\b|\bor\s+"[^"]+"|\blet me know\b|\b(?:you can also|other options|either)\b|\b(?:i can|i could|want me to|should i|shall i|do you want me to)\b[^.!?\n]*\bor\b|\bor (?:should i |shall i )?(?:stop|not|skip|wait)\b/i;
// A closing line that lists options to pick from: "X, Y, or Z" ("Done. Next: Figma, Notion, or nothing.").
// The list must end the line: a list inside a sentence ("its Greenhouse, Lever or Ashby page") is not a menu.
const LIST_MENU = /\b[\w'-]+(?: [\w'-]+)?, [\w'-]+(?: [\w'-]+)?,? or [\w'-]+[.?!]?\s*$/i;
const PREAMBLE = /^(?:sure|okay|ok|got it|great|absolutely|of course|happy to)\b[,!. ]|^(?:you(?:'re| are) asking|you want(?:ed)? me to)\b|\bI would\b/i;
const ON_IT = /^(?:ok(?:ay)?[,!.]?\s*)?on it\b|\bworking on (?:that|it) now\b|\bgive me a (?:sec|moment|minute)\b|\bone moment\b/i;
const NEXT = /\b(?:next|then|after that|ask "|say "|reply ")\b/gi;
// A finished task's close: the reply says the work is done (approved, sent, saved, queued, refused plainly).
export const isClose = (prose: string) => /^(?:done|saved|sent|approved|\d+ approved|\d+\/\d+ queued|queued)\b/i.test(prose.trim()) || /\bapproved exactly as shown\b/i.test(prose);
export function simplicityOf(reply: string, o: { first: boolean; onRecord?: boolean }): SFailure[] {
  const out: SFailure[] = [];
  const { prose } = splitCopyable(reply);
  const words = wordsOf(prose), qs = questionsOf(prose);
  if (qs > 1) out.push({ id: "S-2", why: `${qs} questions` });
  else if (qs === 1 && o.onRecord) out.push({ id: "S-2", why: "asks what is on record" });
  const cap = o.first ? FIRST_WORDS : LATER_WORDS;
  if (words > cap) out.push({ id: "S-3", why: `${words} words (cap ${cap})` });
  if (PREAMBLE.test(prose)) out.push({ id: "S-3", why: `preamble: "${PREAMBLE.exec(prose)![0].trim()}"` });
  // A menu fails S-4 wherever it is: it is the close the owner ruled out, asked or stated.
  if (MENU.test(prose)) out.push({ id: "S-4", why: `menu or "let me know": "${MENU.exec(prose)![0]}"` });
  else {
    const last = prose.split("\n").filter((l) => l.trim()).pop() ?? "";
    if (LIST_MENU.test(last)) out.push({ id: "S-4", why: `menu in the closing line: "${LIST_MENU.exec(last)![0]}"` });
  }
  if (isClose(prose)) {
    const lines = prose.split("\n").filter((l) => l.trim()).length;
    if (lines > 1 || words > CLOSE_WORDS) out.push({ id: "S-4", why: `close is ${lines} line(s), ${words} words (cap 1 line, ${CLOSE_WORDS})` });
    const steps = (prose.match(NEXT) ?? []).length;
    if (steps > 1) out.push({ id: "S-5", why: `${steps} next steps after done` });
  }
  if (qs === 1 && /\b(?:what is|what's|when do|which year|do you)\b[^?]*\b(?:grad|graduat|year|email|name|phone|authori[sz]ed|sponsor)/i.test(prose)) out.push({ id: "S-6", why: "asks a fact it could assume and say" });
  if (ON_IT.test(prose)) out.push({ id: "S-7", why: `filler: "${ON_IT.exec(prose)![0]}"` });
  if (/\byour File\b|\bthe File\b/i.test(prose) && reply.split("\n").filter((l) => l.trim()).length <= 5 && !/\b\d{2,} (?:applications|roles|postings)\b/.test(prose)) out.push({ id: "S-8", why: "a File for a result of 5 lines or fewer" });
  return out;
}
// The scenario-level simplicity score: 10 minus 2 per S-failure (floor 0); 0 outright when any reply asks two questions or
// a close offers a menu.
export function scenarioSimplicity(replies: string[]): { turns: number; questions: number; firstWords: number; closeWords: number | null; failures: number; score: number } {
  let questions = 0, failures = 0, zero = false, closeWords: number | null = null;
  replies.forEach((r, i) => {
    const f = simplicityOf(r, { first: i === 0 }), p = splitCopyable(r).prose;
    questions += questionsOf(p); failures += f.length;
    if (f.some((x) => x.id === "S-2" && /questions/.test(x.why)) || f.some((x) => x.id === "S-4" && /menu/.test(x.why))) zero = true;
    if (isClose(p)) closeWords = wordsOf(p);
  });
  return { turns: replies.length, questions, firstWords: wordsOf(splitCopyable(replies[0] ?? "").prose), closeWords, failures, score: zero ? 0 : Math.max(0, 10 - 2 * failures) };
}

// ------------------------------------------------------------------ the length budget (owner priority 1, 2026-12-05)
// No reply over FEEL_CAP characters unless the person asked for length; the result in the first line; anything copyable in
// its own bubble. finishReply is the last step before a reply is sent. It never truncates and never drops a fact, a link, a
// number or an approval line: it only (1) drops safety narration on a turn where no outbound action was asked or offered,
// (2) drops a sentence that repeats an earlier one word for word, and (3) over the cap, sets copyable blocks apart as their
// own parts.
const NARRATION: RegExp[] = [
  // "Nothing was applied for." is never dropped: a search turn's own line (WO-C replay S2 pins it).
  /(?:^|\s)Nothing was (?:sent|submitted|sent or submitted|sent or done)(?: (?:anywhere|to anyone))?\./g,
  /(?:^|\s)Nothing was invented to fill the list\./g,
  /(?:^|\s)These facts are what your searches[^.]*\./g,
  /\s*[—-]\s*nothing (?:about you )?is assumed beyond what you state[^.]*(?=\.)/g,
];
// D-024 (review of #975): the "nothing was sent/submitted" line stays whenever the turn's RESULT touches an outbound record
// (an application prepared, queued or submitted; a draft; a send; a queue; an approval card), whatever the person typed.
// Decided from the handler's result (intent, status, the kind or shape of a card, job or result, the turn's own writes),
// never from a word list on the person's text. An approval the reply itself puts to the person also keeps it.
export interface TurnOutcome {
  boundary?: boolean; intent?: string | null; handler?: string | null; status?: string | null; result?: unknown; card?: unknown;
  effects?: { sent?: number; queued?: number; sendUnknown?: number; writes?: Iterable<string> } | null;
}
const OUTBOUND_INTENT = /apply|applic|submit|send|sent|draft|outreach|outbox|queue|approv|card|intro|follow_?up|mail|batch|prepar|employer|negotiation_draft/i;
const OUTBOUND_STATUS = /^(?:queued|already|prepared|preparing|submitted|sent|drafted|draft|approved|awaiting_approval|needs_reply|pending|asking_employer|which)$/i;
const OUTBOUND_KIND = /applic|submi|draft|send|sent|queue|approv|card|outreach|outbox|intro|apply_job/i;
const OUTBOUND_KEYS = /^(?:card|cards|apply_job|apply_jobs|application|applications|draft|drafts|send|sends|queued|approval|approval_card|batch|prepare|outreach)$/i;
const OUTBOUND_WRITE = /apply_jobs|apply_receipts|apply_prepared|apply_prepare|apply_wanted|send_queue|outbox|contact_sends|outlook_sends|card_answer|batch_approv|outreach|drafts?/;
const OUTBOUND_REPLY = /\b(?:approve|approval|say "?yes|reply yes|tap (?:apply|send)|ready to send|will (?:send|submit))\b/i;
function shapeOutbound(v: unknown, depth = 0): boolean {
  if (!v || typeof v !== "object" || depth > 2) return false;
  if (Array.isArray(v)) return v.slice(0, 20).some((x) => shapeOutbound(x, depth + 1));
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    if ((k === "kind" || k === "type") && typeof x === "string" && OUTBOUND_KIND.test(x)) return true;
    if (OUTBOUND_KEYS.test(k) && x != null && x !== false && !(Array.isArray(x) && !x.length) && x !== 0) return true;
    if (x && typeof x === "object" && shapeOutbound(x, depth + 1)) return true;
  }
  return false;
}
export function outboundResult(o: TurnOutcome | null | undefined): boolean {
  if (!o) return false;
  if (o.boundary) return true; // the handler read a boundary ("don't apply"): its G6 line is said (D-061)
  if (o.intent && OUTBOUND_INTENT.test(o.intent)) return true;
  if (o.handler && OUTBOUND_INTENT.test(o.handler)) return true;
  if (o.status && OUTBOUND_STATUS.test(o.status)) return true;
  const e = o.effects;
  if (e && ((e.sent ?? 0) > 0 || (e.queued ?? 0) > 0 || (e.sendUnknown ?? 0) > 0 || [...(e.writes ?? [])].some((w) => OUTBOUND_WRITE.test(w)))) return true;
  return o.card != null || shapeOutbound(o.result);
}
export const outboundTurn = (reply: string, outcome?: TurnOutcome | null) => outboundResult(outcome) || OUTBOUND_REPLY.test(reply);

export function dropNarration(reply: string): string {
  let out = String(reply ?? "");
  for (const re of NARRATION) out = out.replace(re, (m) => (/^\n/.test(m) ? "\n" : ""));
  return out.split("\n").map((l) => l.replace(/[ \t]+$/, "")).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

// A sentence said twice (the goal echo: "Recorded — your career goal is X." then "On record so far: your career goal is X.")
// is said once: a later sentence whose words are all inside an earlier sentence is dropped.
const norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9$%@./:]+/g, " ").trim();
export function dropRepeats(reply: string): string {
  const seen: string[] = [];
  return String(reply ?? "").split("\n").map((line) => {
    // A list item, an indented detail line ("   Checked: open on the board, Dec 5, 2:42 PM") or a code block is structure,
    // never a repeat: only flush-left prose is deduplicated (review of #975: the Checked lines of two postings were eaten).
    if (/^\s*```/.test(line) || /^\s/.test(line) || /^\s*(?:[-*•]|\d{1,3}[.)])\s/.test(line)) return line;
    const kept = line.split(/(?<=[.!?])\s+/).filter((sen) => {
      const n = norm(sen.replace(/^(?:on record so far|so far|recorded)\s*[:—-]?\s*/i, ""));
      if (n.length < 20 || /\d|https?:/.test(sen)) { seen.push(norm(sen)); return true; } // a number or link is never dropped
      const words = n.split(" ");
      const dup = seen.some((p) => { const w = new Set(p.split(" ")); return words.every((x) => w.has(x)); });
      seen.push(norm(sen));
      return !dup;
    });
    return kept.join(" ");
  }).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

export interface Finished { reply: string; parts: string[] | null }
// outcome: the handler's result for this turn. A reply within the cap after (1) and (2) stays one message (parts null).
export function finishReply(reply: string, outcome?: TurnOutcome | null): Finished {
  const raw = String(reply ?? "");
  if (!raw.trim()) return { reply: raw, parts: null };
  let text = outboundTurn(raw, outcome) ? raw : dropNarration(raw);
  text = dropRepeats(text);
  if (!text) text = raw;
  const { prose, blocks } = splitCopyable(text);
  if (!blocks.length || text.length <= FEEL_CAP) return { reply: text, parts: null };
  return { reply: text, parts: [prose, ...blocks].filter((p) => p.trim()) };
}

// A budget or limit line is said once a day, as its own short part, never inside the reply body.
export function spendNoteOnce(note: string | null, lastDay: string | null | undefined, today: string): string | null {
  if (!note) return null;
  return lastDay === today ? null : note;
}

// R9 (owner, 2026-12-05): a blocker (the AI budget, a pause, "Nothing was invented to fill the list") is said once, in one
// line, and never repeated on later turns. said: the blocker keys already said in this thread; returns the reply without
// them and the keys said now. A reply that is only a repeated blocker keeps it (never an empty reply).
const BLOCKERS: RegExp[] = [
  /^Trainee(?:'s| has used up its) AI[^\n]*$/, /^I didn't use the AI for this reply[^\n]*$/,
  /^Nothing was invented to fill the list\.?/, /^Your account is (?:still )?paused[^.\n]*\./,
];
export const blockerKey = (line: string) => norm(line).slice(0, 80);
// Review of #975: the keys are per UTC day ("2026-12-05|<key>"), so a budget that runs out again on a later day is said
// again, once that day. Keys from earlier days are ignored (and dropped by the caller).
export const utcDay = (now = new Date()) => now.toISOString().slice(0, 10);
export function dropSaidBlockers(reply: string, said: readonly string[], day: string = utcDay()): { reply: string; newly: string[] } {
  const seen = new Set(said.filter((k) => k.startsWith(`${day}|`)).map((k) => k.slice(day.length + 1))), newly: string[] = [];
  const kept = String(reply ?? "").split("\n").filter((l) => {
    const t = l.trim();
    if (!BLOCKERS.some((re) => re.test(t))) return true;
    const k = blockerKey(t);
    if (seen.has(k)) return false;
    seen.add(k); newly.push(`${day}|${k}`);
    return true;
  }).join("\n").trim();
  return { reply: kept || String(reply ?? ""), newly };
}
