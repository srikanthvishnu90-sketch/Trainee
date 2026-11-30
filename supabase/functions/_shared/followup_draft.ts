// R10 WO-H fix 14b (owner, 2026-11-09; spec B.6 continuation 4, E.4 items 36-41): follow-up and thank-you drafts. The brain writes
// the words (draft_followup, career_tools.ts); code decides whether they may be shown:
//   ambiguity  when "this one" could be more than one document, or the person named one name that fits several people,
//              nothing is drafted: the reply asks ONE short question (code keeps only that question). D-059: with NO recipient
//              named, the draft is written with placeholders ("Hi [Name]", "[job link]") and shown, never sent; the recipient
//              is asked for only when the person wants it sent;
//   history    a draft never states a prior meeting, call, interview, offer, referral or relationship the person did not state
//              in this conversation or in a confirmed fact ("as we discussed", "thanks for the offer", "Sam referred me", "my
//              former manager"): asking for warmer wording never licenses an invented past (D-007);
//   facts      every figure and every name in the draft is in the person's own words, a confirmed fact, or the recipient and
//              company they named; a "[Your name]" placeholder stays visible, never filled with a guess;
//   address    no email address the person did not type is ever written: a company name is never turned into a guessed address.
//   context    (review F1, D-007, 2026-11-27) a reply to an email is checked with that email kept apart from the person's words:
//              its sender's name and subject (`named`) and its text (`context`) may supply who is written to, the subject and what
//              the sender stated about the role or company. They never license history (a meeting, a referral, a relationship),
//              and a sentence that claims something about the person ("I have", "I hold", "I confirm", "my ...") takes its
//              figures, names and borrowed words only from the person's own words or confirmed facts. Re-review (2026-11-30): the
//              email-only allowance is the exception: only a clause explicitly about the sender or the role (you/your, the role,
//              the team, the job's terms; nothing in the first person) may use what only the email gives.
// Nothing is sent from here: the draft is shown, and sending remains the exact-payload approval flow (D-MS-1).
import { numbersIn, numEq, specifics } from "./agent/research/guard.ts";

export type FollowupKind = "thank_you" | "follow_up" | "note";
export interface FollowupIn { kind: FollowupKind; recipient: string | null; recipient_options: string[]; document: string | null; documents: string[]; body: string; tone: string | null }
export type FollowupOut =
  | { status: "ask"; ask: "document" | "recipient"; options: string[]; note: string }
  | { status: "rewrite"; problems: string[]; note: string }
  | { status: "ok"; to: string; body: string; attachment: string | null; note: string }; // to: "" when no recipient was named (D-059)

const squash = (s: unknown) => String(s ?? "").replace(/[ \t]+/g, " ").trim();
const PLACEHOLDER = /\[[^\]\n]{1,40}\]/g;
const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
// Each past event a draft can claim, and the words that show the person said it happened.
export const HISTORY: { kind: string; claim: RegExp; said: RegExp }[] = [
  { kind: "a meeting or conversation", claim: new RegExp(String.raw`\b(?:(?:great|nice|good|lovely|wonderful)\s+(?:meeting|to\s+meet|talking|speaking|chatting|to\s+(?:talk|speak|chat))|when\s+we\s+(?:met|spoke|talked|chatted)|(?:our|the)\s+(?:call|chat|conversation|coffee|meeting|catch[\s-]?up)\b|as\s+(?:we\s+)?(?:discussed|mentioned|agreed)|as\s+promised|following\s+up\s+on\s+our|you\s+(?:mentioned|said|told\s+me)` +
    // D-067 (live-6 C13: "thanks again for walking me through the [role]", in a first message to a recruiter): a thank-you for time
    // or an explanation given, "thanks again", "it was great to ...", "enjoyed our ..." each claim a past exchange.
    String.raw`|walk(?:ing|ed)?\s+me\s+through|thanks?(?:\s+you)?\s+again\b|(?:thanks?(?:\s+you)?|grateful|appreciate(?:d)?)\s+(?:so\s+much\s+)?for\s+(?:explaining|getting\s+back|the\s+(?:insight|update|walkthrough))|(?:it\s+was|it's\s+been)\s+(?:great|good|nice|lovely|a\s+pleasure)\s+(?:to\s+)?(?:meet|talk|speak|chat|connect|hear)|enjoyed\s+(?:our|meeting|talking|speaking|chatting|connecting|learning)|(?:like|as)\s+you\s+(?:explained|walked|described|showed)|since\s+we\s+(?:last\s+)?(?:spoke|talked|met|connected)` +
    // Re-review (D-007, 2026-11-30): "good to reconnect", "since the Denver career fair" each claim a past exchange too.
    String.raw`|re-?connect(?:ing|ed)?\b|(?:since|from|at|after)\s+the\s+(?:[A-Za-z'-]+\s+){0,3}(?:career\s+fair|fair|conference|event|meetup|info(?:rmation)?\s+session|mixer))`, "i"), said: /\b(?:met|meet|meeting|call|called|spoke|speak|talked|talk|chat(?:ted)?|coffee|conversation|interview(?:ed|s)?|walked\s+me\s+through)\b/i },
  { kind: "an interview", claim: /\b(?:(?:the|my|our|today's|yesterday's)\s+interview|interviewing\s+me|for\s+(?:the\s+)?interview|taking\s+the\s+time\s+to\s+interview)\b/i, said: /\binterview/i },
  { kind: "an offer", claim: /\b(?:(?:the|your|an?|this)\s+(?:job\s+|generous\s+|kind\s+)?offer\b(?!\s+(?:any|some)\s+feedback)|offered\s+me|extend(?:ed|ing)\s+(?:me\s+)?an?\s+offer)/i, said: /\boffer(?:ed)?\b/i },
  { kind: "a referral or introduction", claim: /\b(?:referr(?:al|ed|ing)|recommended\s+(?:me|that\s+i)|suggested\s+(?:i|that\s+i)\s+(?:reach|contact|write|email)|told\s+me\s+to\s+(?:reach|contact|write)|put\s+(?:me\s+)?in\s+touch|introduc(?:ed|tion))\b/i, said: /\b(?:refer|referr|recommend|introduc|put\s+me\s+in\s+touch|suggested\s+i)/i },
  { kind: "a relationship", claim: /\b(?:my\s+(?:friend|former\s+(?:manager|colleague|boss|teammate)|old\s+(?:colleague|classmate|friend)|mentor|classmate)|we\s+(?:worked|studied)\s+together|(?:long|good)\s+time\s+no\s+see|(?:as\s+)?(?:old|good)\s+friends?)\b/i, said: /\b(?:friend|colleague|manager|boss|classmate|mentor|teammate|worked\s+together|studied\s+together)\b/i },
];

// Review F2 (item 7): a thank-you for, or a recollection of, a meeting or an interview needs that event to be in the past and with
// this recipient: a sentence of the person's (or a confirmed fact) that names the event, reads as past ("after my interview", "we
// met", "yesterday"), not upcoming ("next week", "tomorrow", "I have an interview"), and names the recipient or no other person.
const TIED = new Set(["a meeting or conversation", "an interview"]);
const PAST = /\b(?:after|had|met|spoke|talked|chatted|called|interviewed|went|was|were|yesterday|earlier|last|ago|this\s+morning|following|thanks?\s+for)\b/i;
const FUTURE = /\b(?:next|tomorrow|upcoming|coming\s+up|will|going\s+to|gonna|before\s+(?:my|our|the)|later\s+(?:today|this)|(?:have|got)\s+an?\s+(?:interview|call|meeting|chat))\b/i;
const WITH_WHO = /\b(?:with|met|meet|to|and|called|by)\s+(\p{Lu}[\p{L}'-]+)/gu;
function pastWith(event: RegExp, to: string, texts: string[]): boolean {
  const mine = to.toLowerCase().split(/[\s.]+/).filter((w) => w.length > 1);
  return texts.flatMap((t) => String(t ?? "").split(/(?<=[.!?])\s+|\n+/)).some((s) => {
    if (!event.test(s) || !PAST.test(s) || FUTURE.test(s)) return false;
    const names = [...s.matchAll(WITH_WHO)].map((x) => x[1].toLowerCase());
    const named = mine.some((w) => new RegExp(`(?<![\\p{L}])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}])`, "iu").test(s));
    return named || !names.some((n) => !mine.includes(n));
  });
}

// MIRROR PROCESS (C2, C14; docs/architect/specs/MIRROR-PROCESS.md): a message's own greeting or sign-off word ("Best, Sam",
// "Thanks!") is not a name, and an all-capitals short form whose words the person wrote ("CS" for "Computer Science" they typed)
// is theirs; neither is a fact, so neither needs a source. Every other capitalized name still must be in their words or facts.
const SIGN_OFF = /^(?:best|thanks|thank|cheers|regards|sincerely|warmly|warm|kind|hi|hey|hello|dear|happy|appreciate|appreciated)$/i;
const signOff = (n: string) => n.split(/\s+/).every((w) => SIGN_OFF.test(w));
function initialsOf(n: string, support: string): boolean {
  if (!/^[A-Z]{2,5}$/.test(n)) return false;
  const words = support.split(/[^\p{L}]+/u).filter(Boolean);
  for (let k = 0; k + n.length <= words.length; k++) {
    const run = words.slice(k, k + n.length);
    if (run.every((w, j) => /^\p{Lu}/u.test(w) && w[0] === n[j])) return true;
  }
  return false;
}

// Review F1 (D-007): a sentence that states something about the person. Wanting, thanking and being available are not claims.
const SELF_CLAIM = /\b(?:my|mine|myself)\b|\bI\s+(?:have|hold|held|had|confirm|own|earn|earned|make|made|possess|bring|led|lead|built|managed|worked|graduated|studied|completed|did|can\s+confirm|currently)\b|\bI(?:'|’)ve\b|\bI(?:\s+am|'m|’m)\s+(?!(?:interested|excited|happy|glad|keen|looking|eager|thrilled|delighted|available|free|sorry|afraid|writing|reaching|following|replying|responding|grateful|open|still|very|really|so|definitely|not)\b)/i;
// Re-review (D-007, HIGH, 2026-11-30): in a reply to an email the email-only allowance is the exception. A clause may use a figure,
// credential, name or word that only the email gives when it is explicitly about the sender or the role: it speaks of "you"/"your",
// the role, the team, the company or the job's setup, says nothing in the first person and confirms, holds or has nothing. Every other clause (a "Confirmed on
// both: ..." list, "happy to confirm ...", "good to reconnect since ...", a claim with no subject) is held to the person's own words
// and confirmed facts, exactly as a claim about the person is.
const FIRST_PERSON = /\b(?:I|I'm|I’m|I've|I’ve|I'd|I’d|I'll|I’ll|me|my|mine|myself)\b/i;
const ABOUT_THEM = /\b(?:you|your|yours|role|position|job|opening|posting|team|company|setup|hybrid|remote|onsite|on-site|location|office|hiring|process)\b/i;
const CLAIM_WORD = /\b(?:confirm(?:ed|ing)?|hold(?:ing)?|have|has|cleared|certified|licensed|possess(?:es)?|own)\b/i;
const clausesOf = (t: string) => t.split(/[;:]\s*|,\s*(?=(?:and|but|so|plus|as\s+well\s+as)\b)|\s+(?=(?:and|but)\s+(?:I|my|me)\b)/i).map((c) => c.trim()).filter(Boolean);
// A time or length the sender proposed ("Tuesday at 3pm works for me", "20 minutes") is the reply's own business, not a fact about the person: weekday
// and month names and clock times or dates may come from the email in any clause (the send is still the person's yes to it).
const WHEN_WORD = /^(?:(?:mon|tues|wednes|thurs|fri|satur|sun)day|jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|noon|midnight|morning|afternoon|evening|tonight|weekday|weekend|minutes?|mins?|hours?|hrs?)$/i;
const WHEN = /\b\d{1,3}\s*(?:minutes?|mins?|hours?|hrs?)\b|\b\d{1,2}(?:\s*-\s*\d{1,2})?(?::\d{2})?\s*(?:am|pm|a\.m\.|p\.m\.)|\b\d{1,2}:\d{2}\b|\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+\d{1,2}(?:st|nd|rd|th)?\b/gi;
const whenNums = (t: string) => (t.match(WHEN) ?? []).flatMap((w) => w.match(/\d+/g) ?? []);
// In a reply to an email "you mentioned" / "you said" / "you wrote" recalls that email, not a meeting.
const EMAIL_RECALL = /\b(?:as\s+)?you\s+(?:mentioned|said|noted|wrote|told\s+me)\b/gi;
// Words a reply to an email may share with it whatever it claims: the email's own business, not facts about the person.
const SHARED = new Set(["about", "confirm", "confirmed", "confirming", "after", "again", "available", "before", "being", "best", "could", "email", "great", "happy", "hello", "interest", "interested", "looking", "message", "might", "note", "opportunity", "position", "reaching", "regards", "reply", "role", "should", "thank", "thanks", "their", "there", "these", "they", "this", "those", "time", "very", "what", "when", "where", "which", "while", "will", "with", "would", "your", "yours", "from", "have", "that", "team", "know", "glad", "like", "just", "also", "more", "some", "than", "then", "them", "were", "been", "into", "here", "hear", "back", "work", "working", "week", "today", "tomorrow"]);
const wordsOf = (t: string) => new Set((String(t).toLowerCase().match(/\p{L}[\p{L}'’-]*/gu) ?? []).map((w) => w.replace(/['’]s$/, "")).filter((w) => w.length >= 4));

// The draft, checked. `said` is everything the person typed in this conversation; `facts` their confirmed facts as text.
// `named` (the recipient's name and the subject of the email answered) and `context` (that email's text) are someone else's words:
// support for names, figures and addresses the sender gave, never for history or for a claim about the person (review F1, D-007).
export function checkFollowup(i: FollowupIn, o: { said: string; facts: string[]; named?: string[]; context?: string }): FollowupOut {
  const docs = [...new Set(i.documents.map(squash).filter(Boolean))].slice(0, 4), opts = [...new Set(i.recipient_options.map(squash).filter(Boolean))].slice(0, 4);
  const one = " Ask exactly one short question and nothing else; draft nothing yet.";
  if (!i.document && docs.length > 1) return { status: "ask", ask: "document", options: docs, note: `It is not clear which document this is about: ${docs.join(" or ")}.${one}` };
  // D-059 (2026-11-11, owner: "match everything" on the Instinct benchmark): no recipient named is not a question. The draft is
  // written with placeholders ("Hi [Name]", "[job link]") and shown; nothing is sent, and who it goes to is asked only when the
  // person wants it sent (the send is its own exact-payload approval, D-MS-1). A name that fits several people still asks.
  if (opts.length > 1) return { status: "ask", ask: "recipient", options: opts, note: `The name fits more than one person: ${opts.join(" or ")}.${one}` };
  const body = squash(i.body).replace(/\r\n?/g, "\n"), to = squash(i.recipient).slice(0, 80);
  const own = [o.said, ...o.facts, to, i.document ?? "", ...(o.named ?? [])].join("\n"), context = String(o.context ?? "");
  const support = [own, context].join("\n"), low = support.toLowerCase();
  const problems: string[] = [];
  if (!body) problems.push("the draft is empty");
  if (body.length > 1500) problems.push("the draft is over 1,500 characters; keep it short");
  for (const e of body.match(EMAIL) ?? []) if (!low.includes(e.toLowerCase())) problems.push(`it writes the address ${e}, which the person never gave; never guess an address`);
  const plain = body.replace(PLACEHOLDER, " ");
  const recalled = context ? plain.replace(EMAIL_RECALL, " ") : plain;
  for (const h of HISTORY) {
    const m = h.claim.exec(recalled);
    if (!m) continue;
    if (!h.said.test(o.said) && !o.facts.some((f) => h.said.test(f))) problems.push(`"${m[0]}" states ${h.kind} the person never mentioned; remove it, do not invent history`);
    else if (TIED.has(h.kind) && !pastWith(h.said, to, [o.said, ...o.facts])) problems.push(`"${m[0]}" states ${h.kind} with ${to || "the recipient"} that has not happened yet or was with someone else; thank or recall only a past event the person had with ${to || "them"}`);
  }
  // A sentence claiming something about the person is checked against their own words only; any other sentence may also use what
  // the email's sender wrote (without an email, `own` and `support` are the same text).
  // A clause that confirms, holds or has something is a claim, whoever its subject seems to be ("TS clearance confirmed, you can count on it").
  const self = (t: string) => !context || SELF_CLAIM.test(t) || FIRST_PERSON.test(t) || CLAIM_WORD.test(t) || !ABOUT_THEM.test(t);
  const pieces = context ? plain.split(/(?<=[.!?])\s+|\n+/).flatMap(clausesOf).map((t) => t.trim()).filter(Boolean) : [plain];
  const nums = { own: numbersIn(own), all: numbersIn(support) };
  const word = (n: string, from: string) => new RegExp(`(?<![\\p{L}\\p{N}])${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "iu").test(from);
  // D-065: a possessive is its name ("Google's" when they typed "google"): the draft tool is the only path for a draft, and it
  // refused the benchmark's own C2 draft for "Google's".
  const bare = (n: string) => n.replace(/['’]s$/i, "");
  const ownWords = wordsOf(own), mailWords = wordsOf(context);
  for (const t of pieces) {
    const mine = self(t), from = mine ? own : support;
    const times = whenNums(t);
    for (const n of numbersIn(t)) if (!(mine && !times.includes(n.raw) ? nums.own : nums.all).some((x) => numEq(x, n))) problems.push(context && mine && nums.all.some((x) => numEq(x, n)) ? `the figure "${n.raw}" about the person comes only from the email, not the person's words or confirmed facts` : `the figure "${n.raw}" is not in the person's words or confirmed facts`);
    for (const n of specifics(t).names) if (!word(n, WHEN_WORD.test(bare(n)) ? support : from) && !word(bare(n), from) && !signOff(n) && !initialsOf(bare(n), from)) problems.push(context && mine && (word(n, support) || word(bare(n), support)) ? `the name "${n}" in a claim about the person comes only from the email, not the person's words or confirmed facts` : `the name "${n}" is not in the person's words or confirmed facts`);
    // A claim about the person that borrows the email's words ("I hold an active clearance" for "do you hold an active clearance?")
    // repeats the sender's claim as the person's own.
    const borrowed = context && mine && (SELF_CLAIM.test(t) || FIRST_PERSON.test(t) || CLAIM_WORD.test(t)) ? [...wordsOf(t)].filter((w) => mailWords.has(w) && !ownWords.has(w) && !SHARED.has(w) && !WHEN_WORD.test(w)) : [];
    if (borrowed.length) problems.push(`"${t.slice(0, 80)}" states something about the person in the email's words (${borrowed.slice(0, 4).map((w) => `"${w}"`).join(", ")}) that the person never said or confirmed; write only what they said or confirmed`);
  }
  if (problems.length) return { status: "rewrite", problems: [...new Set(problems)].slice(0, 8), note: "Not shown. Rewrite the draft so it fixes every problem, keeping the tone asked for, and call draft_followup again." };
  return { status: "ok", to, body, attachment: squash(i.document).slice(0, 80) || null, note: `Code shows the draft to the person exactly as written; do not repeat or change it. Nothing is sent.${to ? "" : " No recipient was named: the draft keeps its placeholders; ask who it goes to only if they want it sent."}` };
}

// The reply when the tool asked: the first question the reply asks, and nothing else (no draft, no second question).
export function enforceFollowupAsk(reply: string): string | null {
  const q = String(reply ?? "").replace(/https?:\/\/\S+/g, "").split(/(?<=[.!?])\s+/).find((s) => /\?\s*$/.test(s.trim()));
  return q ? q.trim() : null;
}
