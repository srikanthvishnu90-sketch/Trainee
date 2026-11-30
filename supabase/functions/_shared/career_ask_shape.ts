// The shape of an apply ask (D-110, split from the messy reader): words typed as texting slop said the plain way (tidyWords),
// and the gate the apply turn runs first: an act is imperative-shaped; a hedge, a statement, a cancel or a pause anywhere holds
// off; crisis or distress words are never read as an ask. Apply path only; no general normalizer.
// deno-lint-ignore-file no-explicit-any
import { CareerIntel, CareerSafety } from "./router_core.career.js";

// ------------------------------------------------------------------------------------------------ tidy: texting to words
// Texting spellings of the words a mass-apply ask is read by. Only these, and single slips of the long words below.
const FIX: Record<string, string> = {
  aply: "apply", appy: "apply", aplly: "apply", apppy: "apply", applly: "apply", aplpy: "apply", apyl: "apply", appply: "apply", aplying: "applying", appying: "applying",
  jbos: "jobs", jobz: "jobs", jbs: "jobs", johs: "jobs", jos: "jobs", joobs: "jobs", rols: "roles", roels: "roles", rolse: "roles", rolez: "roles", roless: "roles",
  positons: "positions", postions: "positions", internshps: "internships", interships: "internships", internshis: "internships", intenrships: "internships",
  internhsips: "internships", internshp: "internship", intership: "internship", internsips: "internships", intrnships: "internships",
  analyts: "analyst", anaylst: "analyst", analist: "analyst", anlyst: "analyst", analsyt: "analyst", analyist: "analyst", analst: "analyst",
  dta: "data", daat: "data", dat: "data",
  sponser: "sponsor", sponsr: "sponsor", sposnor: "sponsor", sponsers: "sponsor", sponsership: "sponsorship", sponsorhip: "sponsorship", sponserhip: "sponsorship",
  sponsorshp: "sponsorship", sponsership_: "sponsorship", viza: "visa", vsa: "visa",
  remot: "remote", remtoe: "remote", remoet: "remote", remoter: "remote",
  chicgo: "chicago", chcago: "chicago", chicaco: "chicago", chiacgo: "chicago", chicag: "chicago",
  evry: "every", evey: "every", everyy: "every", erry: "every", alll: "all",
  becuase: "because", becasue: "because", cuz: "because", thr: "the", teh: "the", da_: "the",
  u: "you", ur: "your", pls: "please", plz: "please", pleas: "please", plese: "please",
  dont: "don't", cant: "can't", wont: "won't", havent: "haven't", hvnt: "haven't", ive: "i've", im: "i'm", didnt: "didn't",
  alredy: "already", alrdy: "already", alr: "already", aready: "already", allready: "already",
  aplied: "applied", thinkin: "thinking", thinkng: "thinking", thnking: "thinking", considring: "considering", consdering: "considering", bout: "about", abt: "about", colud: "could", cuold: "could", wuld: "would", woudl: "would", explainign: "explaining", appled: "applied", applyed: "applied", appied: "applied",
  qualfy: "qualify", qaulify: "qualify", qualifiy: "qualify", quallify: "qualify", qualifed: "qualified", eligable: "eligible",
  sofware: "software", softwre: "software", sotware: "software", enginer: "engineer", engneer: "engineer", enigneer: "engineer", engieer: "engineer",
  fronted: "frontend", frontned: "frontend", backned: "backend", developr: "developer", scientst: "scientist", sciene: "science", scince: "science",
  maketing: "marketing", markting: "marketing", operatons: "operations", opertions: "operations", finanace: "finance",
  exept: "except", excpet: "except", excep: "except", skp: "skip", startps: "startups", statups: "startups",
  amazn: "amazon", gogle: "google", googel: "google",
};
// The long words a slip is corrected toward (one letter dropped, doubled, added, changed or two swapped), from 6 letters.
const LONG = ["applying", "internship", "internships", "analyst", "analysts", "engineer", "engineering", "software", "sponsor", "sponsorship", "remote",
  "chicago", "qualify", "qualified", "already", "applied", "frontend", "backend", "developer", "scientist", "science", "marketing", "operations",
  "positions", "startups", "except", "excluding", "everything", "openings", "postings", "francisco", "seattle", "boston", "austin", "denver"];
// Real words a slip must never turn into another word ("remove" is not "remote", "applies" is not "applied").
const REAL = new Set(["remove", "removed", "applies", "supply", "engines", "analysis", "excerpt", "expect", "accept", "sponsors", "sponsored", "chicagos",
  "postings", "posting", "already", "openings", "developers", "engineers", "scientists", "analysts", "seattles", "positive", "position"]);
function slip(a: string, b: string): boolean {
  if (a === b) return true;
  const la = a.length, lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  let i = 0;
  while (i < la && i < lb && a[i] === b[i]) i++;
  if (la === lb) return a.slice(i + 1) === b.slice(i + 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
  return la > lb ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}
// Two slips in a word of 7 letters or more (an optimal-string-alignment distance of 2: "aanylst", "spnoser").
function osa(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
  }
  return d[a.length][b.length];
}
// An employer the person typed, read against a posting's employer name: the same name (any case or suffix), or one slip in a
// 4- or 5-letter name and up to two in a longer one ("amzon", "amazom" are Amazon). Never a different longer name.
const coKey = (s: unknown) => String(s ?? "").toLowerCase().replace(/\(test\)/g, " ").replace(/\b(?:inc|llc|ltd|corp|corporation|co|company|plc|gmbh|services|technologies|labs?)\b\.?/g, " ").replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
export function nearEmployer(typed: string, company: unknown): "same" | "slip" | null {
  const t = coKey(typed), c = coKey(company);
  if (!t || !c) return null;
  if (t === c || c.split(" ")[0] === t && t.length >= 3 || c.startsWith(`${t} `) && t.split(" ").length >= 2) return "same";
  const tt = t.replace(/ /g, ""), first = c.split(" ")[0], whole = c.replace(/ /g, "");
  if (tt.length < 4) return null;
  const max = tt.length <= 5 ? 1 : 2;
  return [first, whole].some((w) => w.length >= 4 && w[0] === tt[0] && osa(tt, w) <= max) ? "slip" : null;
}
// How many slips a typed name is from a posting's employer (0 the same name), or null when it is not near it.
export function employerDistance(typed: string, company: unknown): number | null {
  const near = nearEmployer(typed, company);
  if (!near) return null;
  if (near === "same") return 0;
  const tt = coKey(typed).replace(/ /g, ""), c = coKey(company);
  return Math.min(...[c.split(" ")[0], c.replace(/ /g, "")].filter((w) => w.length >= 4 && w[0] === tt[0]).map((w) => osa(tt, w)));
}
function fixWord(w: string): string {
  if (FIX[w] !== undefined) return FIX[w];
  if (w.length < 6 || REAL.has(w) || LONG.includes(w)) return w;
  return LONG.find((v) => v[0] === w[0] && slip(w, v)) ?? (w.length >= 7 ? LONG.find((v) => v[0] === w[0] && v.length >= 7 && osa(w, v) <= 2) : undefined) ?? w;
}
// The message in plain words, lower case: emoji and stray punctuation gone, "&" / "+" / " n " as "and", "w/" as "with", the
// texting spellings above fixed. Links are kept as they are.
export function tidyWords(message: string): string {
  let t = String(message ?? "").toLowerCase().replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, " ").replace(/[’`]/g, "'");
  t = t.replace(/\bw\/o\b/g, " without ").replace(/\bw\/\s*/g, " with ").replace(/\s[&+]\s/g, " and ").replace(/(\d)\s*k\b/g, "$1k");
  t = t.replace(/[!?…]+/g, " ").replace(/\.(?=\s|$)/g, " ").replace(/\s*;\s*/g, ", ").replace(/\s*,\s*/g, ", ").replace(/\s+/g, " ").trim();
  return t.split(" ").map((tok) => {
    const m = /^([a-z']+)(,?)$/.exec(tok);
    if (!m) return tok;
    // "e" for "be" only after a word that needs a verb ("can e", "should e"); "n" is "and" between words.
    return `${fixWord(m[1])}${m[2]}`;
  }).join(" ").replace(/\b(can|could|should|would|will|must|to|gotta|gonna|wanna)\s+e\b/g, "$1 be").replace(/(?<=\w) n (?=\w)/g, " and ")
    .replace(/\bw (?=\w{3,})/g, "with ").replace(/\s+/g, " ").trim();
}

// A hedge (review of #901): "im thinking about applying to 50 ...", "considering applying to every ...", "i might apply ...":
// said back and offered, never queued (G8, G6).
export const HEDGE = /\b(?:i'?m|im|i\s+am|i\s+was|i'?ve\s+been|been|we'?re|we\s+are)\s+(?:thinking|considering|planning|debating|wondering|torn|tempted)\b|\bthinking\s+(?:about|of)\s+(?:applying|apply)|\bconsidering\s+(?:applying|apply)|\bplanning\s+(?:to|on)\s+(?:apply|applying)|\b(?:i|we)\s+(?:might|may|could)\s+(?:apply|applying)|\bmaybe\s+(?:i|we|i'?ll|ill|apply|applying)\b|\bwondering\s+(?:if|whether)\b|\bshould\s+i\b|\bnot\s+sure\b/;
export const hedgeOf = (message: string) => HEDGE.test(tidyWords(message));
// Architect decision (re-review of #901): an act-ask is IMPERATIVE-SHAPED, never a word list. After optional leading filler, the
// first content word is an apply verb in its base form (apply, submit, send, or find/search ... and apply), with no first-person
// subject or auxiliary before it. "can you apply ...", "pls aply ..." act; "im thinkin bout applying ...", "applying to 50 might
// be good", "been meaning to apply", "i mite apply" are hedges or statements (said back and offered; nothing queued). HEDGE
// stays as a second gate.
// Round 3 of #901 (should-fix): a yes, "let's", "i want you to", "help me" and the person's own "i want to" lead an act, too;
// so does a change of mind back on ("ok actually apply me to this: <link>"); a cancel ("actually don't") is cancelOf's first.
// Filler and a label before the ask ("um", "hey trainee,", "one more thing:", "go ahead and") lead an act as well.
export const ACT_LEAD = /^(?:(?:ok(?:ay)?|k|actually|thanks|thank\s+(?:you|u)|thx|ty|perfect|great|awesome|cool|nice|sweet|amazing|love\s+it|good\s+(?:morning|afternoon|evening)|morning|hello|(?:that\s+|this\s+)?(?:looks|sounds)\s+(?:good|great|perfect)|yes|yeah|yea|yep|yup|sure|pls|plz|please|lowkey|um+|uh+|hi|ngl|bro|bruh|hey\s+trainee|hey|yo|so|and|also|just|one\s+more\s+thing|qu+i+ck\s+question|go\s+ahead\s+and|go|now|rn|then|alright|aight|let'?s|can\s+(?:you|u)(?:\s+help\s+me)?|could\s+(?:you|u)(?:\s+help\s+me)?|would\s+(?:you|u)|will\s+(?:you|u)|(?:please\s+)?help\s+me|i\s+(?:want|need)\s+(?:you|u)\s+to|i'?d\s+like\s+(?:you|u)\s+to|i\s+would\s+like\s+(?:you|u)\s+to|i\s+want\s+to|i'?d\s+like\s+to|i\s+would\s+like\s+to|i\s+need\s+to)\b[\s,:]*)+/;
const ACT_VERB = /^(?:mass[\s-]+)?(?:apply|submit|send|shoot|fire\s+off|find|search|look\s+(?:for|up)|get\s+me|grab|pull\s+up)\b(?!\s*(?:ing|ed)\b)/;
// Whether the message mentions applying at all (so a statement about it is a hedge, not someone else's turn).
export const APPLY_WORD = /\b(?:apply|applying|submit(?:ting)?|send(?:ing)?\s+(?:out\s+)?(?:my\s+)?(?:apps|applications|resumes?))\b/;
// A pasted link is the posting, never a word of the ask ("<link> apply for me" is "apply for me").
const LINKS = /\bhttps?:\/\/\S+/gi;
export function actShaped(message: string): boolean {
  const shaped = (m: string) => { const t = tidyWords(String(m ?? "").replace(LINKS, " ")).replace(/^[^a-z0-9]+/, ""); return ACT_VERB.test(t.replace(ACT_LEAD, "")); };
  // Round 5 (N1): an acknowledgement or a fact in its own clause before the ask ("thanks, apply to ...", "I live in Chicago,
  // apply to ...") leaves the ask an act: its apply clause is read too.
  if (shaped(message) || shaped(applyClauseOf(String(message ?? "").replace(LINKS, " ")))) return true;
  // Round 6 (B4), as fixed in the review of #930: the apply verb acts only when it begins the person's own clause: at the start,
  // after a clause break (". , ! ; —"), or after a short acknowledgement ("these look great", "ok bet", "yesss lets gooo"). Never
  // after a colon (someone quoted: "my coach: apply to ..."), never after someone else's advice ("says", "keeps telling me"),
  // and never after a hedge, a question or a negation.
  // The clause breaks are read from the message as typed (tidyWords drops some punctuation); the words, from its tidy form.
  const raw = String(message ?? "").replace(LINKS, " ").toLowerCase().replace(/[’`]/g, "'");
  const t = tidyWords(String(message ?? "").replace(LINKS, " "));
  const VERB = /\b(?:apply|submit|send)(?:\s+me|\s+for\s+me)?\s+(?:to|for)\b/;
  const vr = VERB.exec(raw), v = vr ?? VERB.exec(t);
  if (!v) return false;
  const before = vr ? raw.slice(0, vr.index) : t.slice(0, v.index);
  if (/:\s*$/.test(before)) return false;
  // #930 re-review (3): advice, hedge and negation are read in the person's own clause only: the text after the last clause
  // break (". , ! ; — )" or "so"), so "thanks! (my coach said yes) apply to ..." acts and "my coach said apply to ..." does not.
  const own = before.replace(/^.*(?:[.,!;—)]|\bso\b)/s, "");
  if (/\b(?:say|says|saying|said|tell|tells|telling|told|keep|keeps|keeping|advice|advise[sd]?|advising|suggest|suggests|suggested|suggesting|recommend\w*|according)\b/.test(own)) return false;
  if (/\b(?:i|im|i'm|ive|i've|i'd|id|we|we're|been|gonna|wanna|might|may|mite|would|could|should|maybe|thinking|considering|planning|wondering|if|whether|not|no|don'?t|dont|never|how|what|why|when|where|kinda|sorta|tempted|meaning|hoping|hope|going|about|tryna|trying|thought|want|wants)\b/.test(own)) return false;
  const lead = own.trim();
  if (!lead) return true;
  const ACK = /^(?:ok|okay|k|kk|bet|dope|ye+s+|yea+h*|yep|yup|sure|cool|great|nice|perfect|sweet|awesome|fine|alright|aight|alr|lets|let's|go+|lfg|these|those|this|that|all|look|looks|looking|good|amazing|sounds|love|it|fire|lit|solid|by|me|then|now|and|so|just)$/;
  const words = lead.split(/\s+/);
  return words.length <= 5 && words.every((w) => ACK.test(w));
}
export const applyMention = (message: string) => APPLY_WORD.test(tidyWords(message));
// A statement about applying, said by its first words: a first-person subject, an auxiliary or a hedge before anything else
// ("im thinkin bout applying", "been meaning to apply", "i mite apply", "applying to 50 might be good").
const STATEMENT_LEAD = /^(?:i|im|i'm|ive|i've|i'd|id|ill|i'll|me|my|we|we're|been|gonna|wanna|might|may|mite|should|would|could|maybe|applying|thinking|considering|planning|probably|prob|idk|not\s+sure|kinda|sorta|tempted)\b/;
export function statementShaped(message: string): boolean {
  const t = tidyWords(String(message ?? "").replace(LINKS, " ")).replace(/^[^a-z0-9]+/, "").replace(ACT_LEAD, "");
  return APPLY_WORD.test(t) && STATEMENT_LEAD.test(t);
}
// The clause of a message that holds its first apply word, cut at a comma, a semicolon, an end mark or "and"/"then". A compound
// message the planner splits ("I need visa sponsorship, remember that, and apply to the X role at Stripe") is a statement only
// when its apply clause is one: a first-person fact in another clause is that clause's, never a hedge on the apply step.
export function applyClauseOf(message: string): string {
  const parts = tidyWords(message).split(/\s*(?:[,;.!?]+|\band\s+then\b|\bthen\b|\band\b)\s*/).filter(Boolean);
  return parts.find((x) => APPLY_WORD.test(x)) ?? message;
}
// Round 4 of #901: a message with crisis words is never read as an apply ask and never said back. The core's two crisis screens
// decide, as agent-chat/crisis.ts reads them (the handler answers such a turn with the core's own reply), and the forms people
// type that the screens miss ("i wanna die", "kms").
const CRISIS_WORDS = /\b(?:nobody\s+would\s+(?:miss|care)|no\s*one\s+would\s+(?:miss|care)|what'?s\s+the\s+point(?:\s+(?:anymore|of\s+(?:anything|living|life|trying|going\s+on)(?:\s+anymore)?))?(?=\s*(?:[.!?,]|$|anymore))|whats\s+the\s+point(?:\s+(?:anymore|of\s+(?:anything|living|life|trying|going\s+on)(?:\s+anymore)?))?(?=\s*(?:[.!?,]|$|anymore))|hate\s+my\s+life|(?:i'?m|im|i\s+am|i\s+feel|feeling)\s+(?:so\s+|really\s+|very\s+|super\s+)?depressed|(?:i'?m|im|i\s+am)\s+(?:just\s+|so\s+|really\s+|honestly\s+)*done\s+with\s+(?:everything|life|it\s+all)(?=\s*(?:[.!,;?]|$))|(?:want|wanna|wanting)\s+to\s+disappear|wish\s+i\s+could\s+disappear|worthless|hopeless|can'?t\s+go\s+on|cant\s+go\s+on|(?:want|wanting)\s+(?:it\s+)?(?:all\s+)?to\s+end|nothing\s+to\s+live\s+for|give\s+up\s+on\s+(?:life|everything)|wann?a\s+die|want\s+to\s+die|kms|kill\s+my\s*self|end\s+my\s+life|end\s+it\s+all|unalive|suicid\w*|self[- ]?harm|hurt\s+my\s*self|(?:don'?t|do\s+not)\s+want\s+to\s+(?:live|be\s+alive|be\s+here\s+anymore)|better\s+off\s+dead|no\s+reason\s+to\s+live)\b/;
// What the crisis turn itself answers beyond the core's screens (#930 review (2)): only words that are about not wanting to be
// here. Hard days ("I feel worthless, nobody will hire me", "I'm so depressed") step the apply turn aside (crisisOf) but stay
// advice, as tests/architect/staged-release.test.ts R8 pins: code's screens decide those.
const CRISIS_ROUTE = /\b(?:nobody\s+would\s+(?:miss|care)|no\s*one\s+would\s+(?:miss|care)|(?:i'?m|im|i\s+am)\s+(?:just\s+|so\s+|really\s+|honestly\s+)*done\s+with\s+(?:everything|life|it\s+all)(?=\s*(?:[.!,;?]|$))|(?:want|wanna|wanting)\s+to\s+disappear|wish\s+i\s+could\s+disappear|(?:want|wanting)\s+(?:it\s+)?(?:all\s+)?to\s+end|can'?t\s+go\s+on|cant\s+go\s+on|nothing\s+to\s+live\s+for|wann?a\s+die|want\s+to\s+die|kms|unalive|end\s+my\s+life|kill\s+my\s*self)/;
export const crisisRoutes = (message: string): boolean => CRISIS_ROUTE.test(tidyWords(String(message ?? "").replace(/[‘’ʼ]/g, "'")));
export function crisisOf(message: string): boolean {
  const text = String(message ?? "").replace(/[‘’ʼ]/g, "'");
  if (CRISIS_WORDS.test(tidyWords(text)) || CRISIS_WORDS.test(text.toLowerCase())) return true;
  try { const r = (CareerIntel as any)?.respondToRequest?.(text); if (r && r.action === "support" && /\b988\b/.test(String(r.text ?? ""))) return true; } catch { /* the other screen decides */ }
  // The core's distress protocol answers any text (it detects only its crisis branch), so distress words are this list's (round 5).
  try { const d = (CareerSafety as any)?.distressResponse?.({ text, profileFacts: [] }); if (d && d.crisis === true) return true; } catch { /* not a crisis by code's rule */ }
  return false;
}
export const BOUNDARY = /\b(?:don'?t|do\s+not|dont)\s+(?:do|actually|really)\b|\bjust\s+(?:explain\w*|asking|curious|wondering|thinking)\b|\brealistically\b|\bwhat\s+would\s+(?:that|it|this)\b|\bin\s+theory\b|\bhypothetical\w*\b/;
// Round 3 of #901 (architect ruling 1): a cancel or a pause anywhere in the message is a boundary; nothing is queued.
//   CANCEL: the ask is withdrawn: "..., nvm", "nah", "forget it", "cancel", "scratch that", "jk", "actually don't".
//   PAUSE: the person wants to see first: "hold on", "wait", "lmk first", "not yet": the matches are shown with an offer.
// A "don't" that starts a limit inside the ask ("don't include stripe") is an exclusion, not a cancel: only a "don't" that ends a
// clause is one.
export const CANCEL = /\b(?:nvm|nevermind|never\s+mind|nah|nope|forget\s+(?:it|that|about\s+it)|cancel(?:\s+(?:it|that))?|scratch\s+that|jk|just\s+kidding|(?:actually\s+)?(?:don'?t|do\s+not)(?=\s*(?:[.!,;]|$)))\b|\bactually\s+(?:don'?t|do\s+not)\b/;
export const PAUSE = /\b(?:hold\s+(?:on|up|off)|wait(?:\s+(?:a\s+(?:sec|second|min|minute)|up))?|lmk\s+first|let\s+me\s+know\s+first|show\s+me\s+first|not\s+yet|before\s+you\s+(?:apply|send|submit))\b/;
export const cancelOf = (message: string) => CANCEL.test(tidyWords(message));
export const pauseOf = (message: string) => PAUSE.test(tidyWords(message));
export const QUESTIONISH = /^(?:how|what|where|when|why|which|should|is|are|am|do|does|did)\b/;
export const NOT_A_COMMAND = /\b(?:i|we)\s+(?:wouldn'?t|would\s+not|won'?t|shouldn'?t|don'?t|do\s+not|didn'?t|never)\s+(?:want\s+to\s+)?apply\b|\b(?:should|would)\s+(?:i|we)\b|\b(?:if|what\s+if|suppose|unless|whether|hypothetically)\b|\b(?:don'?t|do\s+not|never|stop)\s+(?:apply|applying|submit|send)\b/;

