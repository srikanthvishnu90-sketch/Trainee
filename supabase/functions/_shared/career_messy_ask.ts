// R13 messy intent (owner, 2026-11-29): "if they want to apply they can apply, the goal is to understand how you can maximize
// the persons goal, so if they are speaking in terms of word slop ... rearrange the wording and do as much as you can."
//
// A mass-apply ask as people text it: typos ("aply", "jbos", "sponser"), no punctuation, run-ons, short forms ("da", "swe",
// "chi", "sf", "nyc"), several limits at once ("no amazon", "skip the ones i applied to", "that i qualify for", "chicago or
// remote"), and other asks run into it ("and tailor my resume"). This reads it into one structure (MassRead) and one plain
// line that says it back ("I read that as: 50 data analyst roles in Chicago that sponsor visas, skipping Amazon.").
//
// What this does, and only this: it reads. It never queues, sends or decides what is safe. The apply turn
// (career_apply_chat.ts messyManyTurn) acts on the reading, shows it in the reply before anything can go out, and every
// application still needs the person's yes to its exact payload (D-MS-1). A limit this reader cannot turn into a check on the
// postings is kept as `kinds` (a kind of employer: "startups") or `unread` (a criterion: "that pay well"), and the turn never
// queues on it (it searches, shows and asks one question). Nothing the person said is silently dropped: every exclusion read
// is named in the restatement.

import { US_CITIES } from "./posting_place.ts";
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

// ------------------------------------------------------------------------------------------------ places
// Places by the forms people type, to the key the apply turn searches by (career_apply_chat.ts placeTermsOf / placePattern)
// and the name said back.
const PLACES: [RegExp, string, string][] = [
  [/\b(?:chicago|chi|chitown|chi-town)\b/, "chicago", "Chicago"],
  [/\b(?:nyc|new york city|new york|manhattan|ny)\b/, "nyc", "New York"],
  [/\b(?:sf|san fran|san francisco|bay area|the bay|sfo)\b/, "sf", "San Francisco"],
  [/\b(?:la|los angeles)\b/, "la", "Los Angeles"],
  [/\b(?:dc|washington dc|d\.c\.)\b/, "dc", "Washington, DC"],
  [/\b(?:seattle|sea)\b/, "seattle", "Seattle"], [/\b(?:boston|bos)\b/, "boston", "Boston"], [/\b(?:austin|atx)\b/, "austin", "Austin"],
  [/\b(?:atlanta|atl)\b/, "atlanta", "Atlanta"], [/\b(?:philadelphia|philly)\b/, "philadelphia", "Philadelphia"],
  [/\b(?:denver|miami|dallas|houston|phoenix|pittsburgh|detroit|minneapolis|nashville|charlotte|portland|san diego|san jose|raleigh)\b/, "", ""],
  [/\b(?:remote|wfh|work from home|fully remote|remote only|anywhere remote)\b/, "remote", "remote"],
];
const STATE_NAMES = ["alabama", "alaska", "arizona", "arkansas", "california", "colorado", "connecticut", "delaware", "florida", "georgia", "hawaii", "idaho",
  "illinois", "indiana", "iowa", "kansas", "kentucky", "louisiana", "maine", "maryland", "massachusetts", "michigan", "minnesota", "mississippi", "missouri",
  "montana", "nebraska", "nevada", "new hampshire", "new jersey", "new mexico", "north carolina", "north dakota", "ohio", "oklahoma", "oregon",
  "pennsylvania", "rhode island", "south carolina", "south dakota", "tennessee", "texas", "utah", "vermont", "virginia", "washington state", "west virginia",
  "wisconsin", "wyoming"];
const title = (s: string) => s.replace(/\b[a-z]/g, (c) => c.toUpperCase());
function placeOf(phrase: string): { key: string; name: string } | null {
  const p = phrase.trim().replace(/^(?:the)\s+/, "").replace(/(?:\s+(?:asap|pls|please|rn|now|today|too|only|area|thx|for me|for us))+$/, "").replace(/\s+(?:area|metro|region)$/, "");
  if (!p) return null;
  for (const [re, key, name] of PLACES) {
    const m = re.exec(p);
    if (m && m.index === 0 && m[0].length === p.length) return key ? { key, name } : { key: m[0], name: title(m[0]) };
  }
  if (STATE_NAMES.includes(p)) return { key: p.replace(/ state$/, ""), name: title(p.replace(/ state$/, "")) };
  return null;
}

// ------------------------------------------------------------------------------------------------ the read
export interface MassRead {
  n: number | null; // a count ("50", "top 10"); null is every match ("all", "every", "as many as you can")
  role: string; // the role words in plain English, nouns kept ("data analyst roles"), what the clean ask would say
  places: { key: string; name: string }[]; // every place named ("chicago or remote": both); none is anywhere
  sponsor: boolean; // "that sponsor", "w visa sponsorship", "h1b"
  qualify: boolean; // "that i qualify for": shown as "matches your confirmed facts", never queued on its own (MA01 ruling)
  skipEmployers: string[]; // "no amazon", "but not at google": left out by name
  skipApplied: boolean; // "skip the ones i applied to", "only new ones"
  skipTitles: string[]; // "no senior", "no contract roles": left out by their title's own words
  skipPlaces: string[]; // "not in nyc", "no remote"
  kinds: string[]; // a kind of employer the postings can't tell ("startups", "big banks"): never queued on
  unread: string[]; // a criterion the postings can't check ("that pay well", "above 150k"): never queued on
  also: string[]; // other asks in the same message ("tailor my resume")
  hedge?: boolean; // "thinking about applying to ...": said back and offered, never queued (review of #901)
  list: boolean; // the ask names the thread's own list ("all of them except google"): filter that list, never a search
  canon: string; // the ask in the shape the clean reader reads ("apply to 50 data analyst roles in chicago that sponsor")
}
const NUM_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, fifteen: 15, twenty: 20,
  thirty: 30, forty: 40, fifty: 50, hundred: 100, "a hundred": 100 };
const ROLE_NOUN = /\b(?:jobs?|roles?|positions?|postings?|openings?|gigs?|spots?|opportunities|opps|listings?|internships?|ones)\b/;
// Round 4 of #901: ONE table of title families. `typed` reads what the person wrote ("sr", "jr.", "interns"); `key` is what the
// restatement says ("skipping senior titles"); `title` is what the filter leaves out, on letter boundaries over the posting's
// title ("Sr. Data Analyst", "Data Analyst Intern"). The reading keeps the key only, so what is said and what is left out
// cannot drift apart.
export const TITLE_FAMILIES: { key: string; typed: RegExp; title: RegExp }[] = [
  { key: "senior", typed: /^(?:senior|sr\.?|snr)$/, title: /(?<![a-z])(?:senior|sr|snr)(?![a-z])/i },
  { key: "junior", typed: /^(?:junior|jr\.?)$/, title: /(?<![a-z])(?:junior|jr)(?![a-z])/i },
  { key: "entry-level", typed: /^entry[- ]?level$/, title: /(?<![a-z])entry[- ]?level(?![a-z])/i },
  { key: "intern", typed: /^(?:interns?|internships?)$/, title: /(?<![a-z])(?:interns?|internships?)(?![a-z])/i },
  { key: "lead", typed: /^leads?$/, title: /(?<![a-z])lead(?![a-z])/i },
  { key: "principal", typed: /^principal$/, title: /(?<![a-z])principal(?![a-z])/i },
  { key: "staff", typed: /^staff$/, title: /(?<![a-z])staff(?![a-z])/i },
  { key: "manager", typed: /^(?:managers?|management|managerial|mgr)$/, title: /(?<![a-z])(?:managers?|management|mgr)(?![a-z])/i },
  { key: "director", typed: /^directors?$/, title: /(?<![a-z])directors?(?![a-z])/i },
  { key: "contract", typed: /^(?:contracts?|contractors?)$/, title: /(?<![a-z])(?:contract|contractor)(?![a-z])/i },
  { key: "part-time", typed: /^part[- ]?time$/, title: /(?<![a-z])part[- ]?time(?![a-z])/i },
  { key: "temporary", typed: /^(?:temp|temporary)$/, title: /(?<![a-z])(?:temp|temporary)(?![a-z])/i },
  { key: "unpaid", typed: /^unpaid$/, title: /(?<![a-z])unpaid(?![a-z])/i },
  { key: "executive", typed: /^(?:exec|executive)$/, title: /(?<![a-z])(?:exec|executive)(?![a-z])/i },
];
export const titleFamilyOf = (typed: string): string | null => TITLE_FAMILIES.find((f) => f.typed.test(String(typed ?? "").trim().toLowerCase()))?.key ?? null;
// Whether a posting's title carries any of these families (the keys a reading holds).
export function titleInFamilies(title: string, keys: string[]): boolean {
  return TITLE_FAMILIES.some((f) => keys.includes(f.key) && f.title.test(String(title ?? "")));
}
// A size or kind of employer the postings can't show: never a filter, asked (review of #901).
const KIND_SKIP = /^(?:big|small|large|huge|tiny|famous|unknown|startups?|start ups?|big tech|faang|maang|banks?|big banks|the big banks|agencies|staffing(?: agencies)?|recruiting firms|recruiters|crypto|defense|government|gov|consulting(?: firms)?|nonprofits?|non profits?|small companies|big companies|large companies|mlms?|f500|fortune 500)$/;
const APPLIED_SKIP = /^(?:(?:the\s+)?(?:ones?|jobs?|roles?|places?|companies|those|any)?\s*(?:that\s+)?(?:i'?ve|i\s+have|i|we)?\s*(?:already\s+)?(?:applied(?:\s+(?:to|for|at))?|sent(?:\s+to)?)(?:\s+(?:before|already|yet))?|(?:already\s+)?applied(?:\s+ones?)?|dupes|duplicates|repeats|ones?\s+i\s+did)$/;
// A limit word and what follows it, to the next comma, "but", a positive clause or the end.
const EXCL_HEAD = /(?:^|,\s*|\s)(?:but\s+|and\s+)?(?:not\s+(?:at|in|from|for)\s+|not\s+|no\s+(?:more\s+)?|nothing\s+(?:at|from|in)\s+|none\s+(?:at|from|in)\s+|skip(?:ping)?\s+(?:(?:the\s+)?(?:ones?|jobs?|roles?|anything)\s+(?:at|from|in)\s+)?|except(?:\s+for)?\s+(?:(?:the\s+)?(?:ones?|jobs?|roles?|anything)\s+(?:at|from|in)\s+)?|excluding\s+|exclude\s+|without\s+|avoid(?:ing)?\s+|minus\s+|besides\s+|other\s+than\s+|apart\s+from\s+|ignore\s+|leave\s+out\s+|(?:do\s+not|don't)\s+(?:include|do|apply\s+(?:to|at)|want|send\s+(?:to|any\s+to))\s+(?:(?:the\s+)?(?:ones?|anything|jobs?|roles?)\s+(?:at|from|in)\s+)?|not\s+interested\s+in\s+)/;
const CLAUSE_END = /\s*(?:,|\band\s+(?=skip|no\b|not\b|except|exclude|avoid|without)|\bbut\b|\bthat\b(?!'s)|\bwhich\b|\bwith\b|\bin\s+(?=\S)|\bnear\b|\baround\b|$)/;
const NEVER_NAME = new Set(["the", "a", "an", "it", "them", "those", "these", "one", "ones", "way", "matter", "problem", "worries", "rush", "cap", "lie", "more", "pressure", "cover", "letter", "letters", "cover letters"]);
const OTHER_ASK = /\s*(?:,\s*)?\b(?:and\s+then|then|and\s+also|also|plus|after\s+that|and)\s+(?=(?:tailor|write|draft|make|send\s+(?:me|a|an|my)\b|message|email|text|dm|reach\s+out|research|tell|remind|track|set\s+up|update|fix|show|give|prep|prepare|look\s+up|check|find\s+(?:me\s+)?(?:recruiters|people|contacts|alumni)|keep|deploy|move)\b)/;
const UNREAD_TAIL = /\b(?:that|which|who|with|where)\s+(?:are\s+|is\s+|have\s+|has\s+|offer\s+|give\s+)?(?:pay(?:s|ing)?\s+(?:well|good|a lot|more)|good\s+(?:pay|benefits|culture|wlb|work life balance)|chill|great\s+\w+|high\s+pay(?:ing)?|nice\s+\w+|are\s+good|actually\s+\w+(?:\s+\w+)?)\b.*$|\b(?:high|well|good|best)[- ]paying\b|\b(?:above|over|more\s+than|at\s+least|min(?:imum)?)\s+\$?\d+(?:k|,000)?(?:\s*(?:\/yr|a year|per year|salary|base))?|\$\d+k?\+?/;
const PLACE_PREP = /\b(?:in|near|around|based\s+in|within|out\s+of)\s+((?:the\s+)?[a-z][a-z .'-]*?(?:(?:\s*,\s*|\s+or\s+|\s+and\s+|\s*\/\s*)(?:[a-z][a-z .'-]*?))*)(?=\s*(?:,|\bthat\b|\bwhich\b|\bwith\b|\bbut\b|\bno\b|\bnot\b|\bskip|\bexcept|$))/;

// A judgement the postings can't check ("the sketchy ones", "no weird ones"): unread, asked, never an employer (review of #901).
const VAGUE = /^(?:sketchy|shady|weird|bad|sus|suspicious|scammy|scams?|crappy|lame|low[- ]quality|boring|toxic|terrible|meh|questionable|random|spammy|fake|dodgy|cringe|mid|trash|garbage|bad\s+reviews?|low\s+paying|bad\s+pay|underpaid|cheap)$/;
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
const ACT_LEAD = /^(?:(?:ok(?:ay)?|k|actually|yes|yeah|yea|yep|yup|sure|pls|plz|please|lowkey|um+|uh+|hi|ngl|bro|bruh|hey\s+trainee|hey|yo|so|and|also|just|one\s+more\s+thing|qu+i+ck\s+question|go\s+ahead\s+and|go|now|rn|then|alright|aight|let'?s|can\s+(?:you|u)(?:\s+help\s+me)?|could\s+(?:you|u)(?:\s+help\s+me)?|would\s+(?:you|u)|will\s+(?:you|u)|(?:please\s+)?help\s+me|i\s+(?:want|need)\s+(?:you|u)\s+to|i'?d\s+like\s+(?:you|u)\s+to|i\s+would\s+like\s+(?:you|u)\s+to|i\s+want\s+to|i'?d\s+like\s+to|i\s+would\s+like\s+to|i\s+need\s+to)\b[\s,:]*)+/;
const ACT_VERB = /^(?:mass[\s-]+)?(?:apply|submit|send|shoot|fire\s+off|find|search|look\s+(?:for|up)|get\s+me|grab|pull\s+up)\b(?!\s*(?:ing|ed)\b)/;
// Whether the message mentions applying at all (so a statement about it is a hedge, not someone else's turn).
const APPLY_WORD = /\b(?:apply|applying|submit(?:ting)?|send(?:ing)?\s+(?:out\s+)?(?:my\s+)?(?:apps|applications|resumes?))\b/;
// A pasted link is the posting, never a word of the ask ("<link> apply for me" is "apply for me").
const LINKS = /\bhttps?:\/\/\S+/gi;
export function actShaped(message: string): boolean {
  const t = tidyWords(String(message ?? "").replace(LINKS, " ")).replace(/^[^a-z0-9]+/, "");
  return ACT_VERB.test(t.replace(ACT_LEAD, ""));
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
const CRISIS_WORDS = /\b(?:wann?a\s+die|want\s+to\s+die|kms|kill\s+my\s*self|end\s+my\s+life|end\s+it\s+all|unalive|suicid\w*|self[- ]?harm|hurt\s+my\s*self|(?:don'?t|do\s+not)\s+want\s+to\s+(?:live|be\s+alive|be\s+here\s+anymore)|better\s+off\s+dead|no\s+reason\s+to\s+live)\b/;
export function crisisOf(message: string): boolean {
  const text = String(message ?? "").replace(/[‘’ʼ]/g, "'");
  if (CRISIS_WORDS.test(tidyWords(text)) || CRISIS_WORDS.test(text.toLowerCase())) return true;
  try { const r = (CareerIntel as any)?.respondToRequest?.(text); if (r && r.action === "support" && /\b988\b/.test(String(r.text ?? ""))) return true; } catch { /* the other screen decides */ }
  try { const d = (CareerSafety as any)?.distressResponse?.({ text, profileFacts: [] }); if (d && d.crisis === true) return true; } catch { /* not a crisis by code's rule */ }
  return false;
}
const LIMIT_IN_PLACE = /\b(?:apart|except|without|leave|but|no|not|skip|minus|besides|other\s+than|ignore|avoid|excluding|exclude|ones?|stuff)\b/;
// What a send verb is sent TO: a person is outreach (the networking or draft turn's), never an application (round 4 of #901).
const PEOPLE = /\b(?:recruiters?|recruiting\s+team|hiring\s+(?:managers?|team)|managers?|people|persons?|contacts?|alumni|alumnae|alums?|founders?|ceos?|hr|talent\s+(?:team|acquisition)|connections?|(?:my\s+)?network|referrers?|someone|anyone|everyone|folks|friends?|mentors?)\b/;
const BOUNDARY = /\b(?:don'?t|do\s+not|dont)\s+(?:do|actually|really)\b|\bjust\s+(?:explain\w*|asking|curious|wondering|thinking)\b|\brealistically\b|\bwhat\s+would\s+(?:that|it|this)\b|\bin\s+theory\b|\bhypothetical\w*\b/;
// Round 3 of #901 (architect ruling 1): a cancel or a pause anywhere in the message is a boundary; nothing is queued.
//   CANCEL: the ask is withdrawn: "..., nvm", "nah", "forget it", "cancel", "scratch that", "jk", "actually don't".
//   PAUSE: the person wants to see first: "hold on", "wait", "lmk first", "not yet": the matches are shown with an offer.
// A "don't" that starts a limit inside the ask ("don't include stripe") is an exclusion, not a cancel: only a "don't" that ends a
// clause is one.
export const CANCEL = /\b(?:nvm|nevermind|never\s+mind|nah|nope|forget\s+(?:it|that|about\s+it)|cancel(?:\s+(?:it|that))?|scratch\s+that|jk|just\s+kidding|(?:actually\s+)?(?:don'?t|do\s+not)(?=\s*(?:[.!,;]|$)))\b|\bactually\s+(?:don'?t|do\s+not)\b/;
export const PAUSE = /\b(?:hold\s+(?:on|up|off)|wait(?:\s+(?:a\s+(?:sec|second|min|minute)|up))?|lmk\s+first|let\s+me\s+know\s+first|show\s+me\s+first|not\s+yet|before\s+you\s+(?:apply|send|submit))\b/;
export const cancelOf = (message: string) => CANCEL.test(tidyWords(message));
export const pauseOf = (message: string) => PAUSE.test(tidyWords(message));
const QUESTIONISH = /^(?:how|what|where|when|why|which|should|is|are|am|do|does|did)\b/;
const NOT_A_COMMAND = /\b(?:i|we)\s+(?:wouldn'?t|would\s+not|won'?t|shouldn'?t|don'?t|do\s+not|didn'?t|never)\s+(?:want\s+to\s+)?apply\b|\b(?:should|would)\s+(?:i|we)\b|\b(?:if|what\s+if|suppose|unless|whether|hypothetically)\b|\b(?:don'?t|do\s+not|never|stop)\s+(?:apply|applying|submit|send)\b/;

const FILLER_TAIL = /(?:\s+(?:maybe|idk|probably|prob|i\s+guess|for\s+me|for\s+us|rn|pls|please|plz|asap|thx|thanks|ty|lol|lmao|fr|now|today|too|either|ok|okay|tho|though))+$/;
function listOf(s: string): string[] {
  return s.replace(FILLER_TAIL, "").split(/\s*(?:,|\band\b|\bor\b|\bnor\b|\/|&)\s*/).map((x) => x.trim().replace(/^(?:the|any|at|from)\s+/, "").replace(FILLER_TAIL, "").replace(/\s+(?:ones?|jobs?|roles?|either|too|please)$/, "").trim()).filter(Boolean);
}

// The reading of a mass-apply ask, or null when the message is not one (a question, a "don't apply", one named role at one
// employer, a reply to a card). `listOnThread`: the thread shows a list, so "all of them except google" filters it.
export function readMassAsk(message: string, _o: { listOnThread?: boolean } = {}): MassRead | null {
  const raw = String(message ?? "");
  if (!raw.trim() || raw.length > 2000 || /https?:\/\//i.test(raw)) return null;
  // A question with more after it ("could u apply to 75 internships in one night? what would that even take"), or the person
  // setting a boundary ("don't do it", "just explaining", "realistically"), is a question to answer, never an ask to act (G6).
  if (/\?\s*\S/.test(raw.trim()) || BOUNDARY.test(tidyWords(raw)) || crisisOf(raw)) return null;
  // Round 4 of #901: the other ways an exclusion is typed, said the way the reader reads them: "(no amazon)" is ", no amazon";
  // "w/out" and "w/o" are "without"; "excpt" is "except"; "leave amazon out" is "leave out amazon".
  let t = tidyWords(raw).replace(/\(\s*/g, ", ").replace(/\s*\)/g, " ").replace(/\bwith\s+out\b|\bw\/o(?:ut)?\b/g, "without")
    .replace(/\b(?:excpt|exept|excep)\b/g, "except").replace(/\bleave\s+((?:the\s+)?[a-z0-9&.' -]{1,40}?)\s+out\b/g, "leave out $1").replace(/\s+/g, " ").trim();
  // Lead and trail filler, and "can you" / "i want you to" as the ask itself.
  for (let i = 0; i < 4; i++) {
    const b = t;
    t = t.replace(/^(?:ok(?:ay)?|so|yo|hey|hi|also|alright|aight|lowkey|ngl|bro|bruh|um+|uh+|please|just|go|now|right now|and)\b[,]?\s*/, "")
      .replace(/^(?:can|could|would|will)\s+you\s+(?:please\s+)?|^(?:i\s+(?:want|need)\s+(?:you\s+)?to|i\s+wanna|i'?d\s+like\s+(?:you\s+)?to|make\s+sure\s+(?:you|to)|help\s+me)\s+/, "")
      .replace(/[\s,]+(?:please|asap|as soon as possible|right now|rn|now|today|thx|thanks|ty|lol|lmao|fr|tbh|ok|okay|quick(?:ly)?|for me|thank you)$/, "").trim();
    if (t === b) break;
  }
  if (QUESTIONISH.test(t) || NOT_A_COMMAND.test(t)) return null;
  if (CANCEL.test(tidyWords(raw))) return null;
  const paused = PAUSE.test(tidyWords(raw));
  const hedge = HEDGE.test(t) || paused || !actShaped(raw);
  // The apply verb, and what the ask is about (after it, or in "find X and apply to them").
  let body: string | null = null, n: number | null | undefined;
  const find = /^(?:find|search\s+for|search|look\s+for|look\s+up|get|grab|pull)\s+(?:me\s+)?(.+?)\s*,?\s+(?:and|then|and\s+then|n)\s+(?:mass\s+)?apply(?:\s+me)?(?:\s+(?:to|for))?\s*(?:(?:the\s+)?(?:top|first|best)\s+(\d{1,3}|\w+)(?:\s+(?:ones?|of\s+them))?|all(?:\s+of)?(?:\s+(?:them|em|those))?|them(?:\s+all)?|em|every\s+one(?:\s+of\s+them)?|each(?:\s+one)?(?:\s+of\s+them)?|those)?(?=$|,|\s+(?:but|except|skip|no|not|and|then|also|plus)\b)(.*)$/.exec(t);
  if (find) {
    body = `${find[1]}${find[3] ?? ""}`;
    if (find[2]) n = /^\d+$/.test(find[2]) ? Number(find[2]) : NUM_WORDS[find[2]] ?? undefined;
  } else {
    // "apply button broken, apply to 20 ...": the apply that takes "to" / "for" is the ask; "apply" as a noun is not.
    const v = /\b(?:mass\s+)?(?:apply|applying)(?:\s+me|\s+for\s+me)?\s+(?:to|for)\s+(.+)$/.exec(t) ?? /\b(?:mass\s+)?(?:apply|applying)(?:\s+me)?(?:\s+(?:to|for|at))?\s+(.+)$|\b(?:send|shoot|fire|submit)\s+(?:out\s+)?(?:my\s+)?(?:apps|applications|resumes?)\s+(?:out\s+)?(?:to|for|at)\s+(.+)$/.exec(t);
    if (!v) return null;
    // "send my resume to every recruiter in chicago": sent to people, so outreach, never an apply ask (round 4 of #901).
    if (v[2] && PEOPLE.test(v[2]) && !/\b(?:jobs?|roles?|positions?|postings?|openings?|internships?|listings?)\b/.test(v[2])) return null;
    const before = t.slice(0, v.index);
    if (/\b(?:don'?t|do\s+not|never|not|no)\s*$/.test(before)) return null;
    body = v[1] ?? v[2];
    // A limit said before the ask ("don't include stripe, apply to ..."): read with the rest.
    if (/^\s*(?:but\s+)?(?:no|not|skip|except|excluding|exclude|without|avoid|minus|(?:don'?t|do\s+not)\s+(?:include|do|apply\s+to|want))\b/.test(before) && !/\bsure\b/.test(before)) body = `${body}, ${before.replace(/[\s,]+$/, "")}`;
  }
  if (!body) return null;
  // "20 more like those" is about what was shown before: the thread's reader, not a new search.
  if (/\bmore\b.*\b(?:like|similar)\b|\blike\s+(?:those|these|them|the\s+last)\b/.test(body)) return null;
  // Other asks run into it: kept to name, never read as the role.
  const also: string[] = [];
  const oa = OTHER_ASK.exec(body);
  if (oa) { also.push(body.slice(oa.index + oa[0].length).trim()); body = body.slice(0, oa.index); }
  // A pause ("hold on", "lmk first") is the reply's to honour, never a limit or a place.
  let b = ` ${body.replace(new RegExp(PAUSE.source, "g"), " ").replace(/\s*,\s*(?=,|$)/g, "")} `;
  const cut = (re: RegExp) => { const m = re.exec(b); if (m) b = `${b.slice(0, m.index)} ${b.slice(m.index + m[0].length)}`.replace(/\s+/g, " "); return m; };
  // Sponsorship, a fit limit, and the "only new ones" form of skipping what they applied to.
  const sponsor = !!cut(/\s*,?\s*\b(?:(?:that|which|who|where)\s+(?:will\s+|can\s+|do\s+|does\s+|would\s+|actually\s+)?(?:offer\s+|offers\s+|provide\s+|provides\s+|give\s+)?)?(?:(?:with|w|offering|need|needs|needing|i\s+need|require|requiring)\s+(?:a\s+)?)?(?:visa\s+|h-?1-?b\s+|work\s+visa\s+)?(?:sponsor(?:s|ship|ing)?|h-?1-?bs?|visa(?:s)?\s+(?:friendly|ok))(?:\s+(?:visas?|h-?1-?bs?|available|ok|friendly|for\s+(?:me|visas?)|me))?\b/);
  const qualify = !!cut(/\s*,?\s*\b(?:(?:that|which|where)\s+)?(?:i\s*(?:'m|m|am)?\s+)?(?:(?:actually|would|could|can|might|really|even)\s+)?(?:qualify(?:\s+for)?|(?:am\s+|i'm\s+)?qualified\s+for|(?:am\s+|i'm\s+)?eligible(?:\s+for)?|i\s+(?:fit|match)|(?:fit|fits|match|matches|suit|suits)\s+me|(?:i'?m\s+)?(?:a\s+)?good\s+fit(?:\s+for)?(?:\s+me)?|i\s+(?:can|could)\s+(?:actually\s+)?(?:get|land))\b/);
  let skipApplied = !!cut(/\s*,?\s*\b(?:only\s+(?:the\s+)?new\s+ones|new\s+ones\s+only|(?:the\s+ones?\s+)?(?:that\s+)?i\s+(?:haven't|have\s+not|didn't|did\s+not|never)\s+(?:already\s+)?applied\s+(?:to|for)(?:\s+yet)?(?:\s+before)?)\b/);
  // A criterion the postings can't check, said back in their words.
  const unread: string[] = [];
  const ut = UNREAD_TAIL.exec(b);
  if (ut) {
    // Only up to the next limit or comma, so an exclusion after it is still read.
    const span = ut[0].split(/\s*(?:,|\bbut\b|\bno\b|\bnot\b|\bskip\b|\bexcept\b)\s*/)[0].trim();
    unread.push(span); b = b.replace(span, " ").replace(/\s+/g, " ");
  }
  // Exclusions, each read into what it leaves out.
  const skipEmployers: string[] = [], skipTitles: string[] = [], skipPlaces: string[] = [], kinds: string[] = [];
  for (let guard = 0; guard < 6; guard++) {
    const h = EXCL_HEAD.exec(b);
    if (!h) break;
    const start = h.index, after = b.slice(h.index + h[0].length);
    const end = CLAUSE_END.exec(after.replace(/^(\S+)/, "$1 "));
    let span = after.slice(0, end ? end.index : after.length).trim();
    // "not in nyc": a place after "in" is the place left out, not the place asked for.
    if (/\bin\s+$/.test(h[0]) || /^in\s/.test(after)) span = after.replace(/^in\s+/, "").split(/\s*(?:,|\bbut\b|\bthat\b|$)/)[0].trim();
    const consumed = h[0].length + (after.indexOf(span) >= 0 ? after.indexOf(span) + span.length : span.length);
    // "not sure abt amazon": a doubt about an employer, never that employer as a filter: asked (re-review of #901).
    if (/^not\b/.test(h[0].trim().replace(/^,?\s*(?:but|and)\s+/, "")) && /^sure\b/.test(span)) {
      unread.push(`not ${span}`.replace(/\s+/g, " ").trim());
      b = `${b.slice(0, start)} ${b.slice(start + h[0].length + after.indexOf(span) + span.length)}`.replace(/\s+/g, " ");
      continue;
    }
    const items = listOf(span);
    // "no" / "not" with nothing a limit can be about ("no rush", "not sure"): not an exclusion; leave it.
    const real = items.filter((x) => !NEVER_NAME.has(x) && !/^(?:sure|really|just|now|yet|rush|matter|problem|cap|kidding|joke)$/.test(x));
    if (!real.length) { b = `${b.slice(0, start)} ${b.slice(start + consumed)}`; continue; }
    for (const x0 of real) {
      const x = x0.replace(/^(?:anything|any|all|the|those|these|ones?\s+(?:that\s+are|that's|thats)|stuff\s+that'?s?)\s+/, "").replace(/\s+(?:roles?|jobs?|positions?|titles?|ones?|companies|firms|places|stuff|employers)$/, "").replace(/^(?:anything|any|the)\s+/, "").trim();
      const pl = placeOf(x);
      if (APPLIED_SKIP.test(x0) || APPLIED_SKIP.test(x)) skipApplied = true;
      else if (/^(?:onsite|on site|in office|in person|in-person|hybrid)$/.test(x)) skipPlaces.push(x);
      else if (pl) skipPlaces.push(pl.key);
      else if (titleFamilyOf(x)) skipTitles.push(titleFamilyOf(x)!);
      else if (KIND_SKIP.test(x)) kinds.push(x.replace(/^the\s+/, ""));
      else if (VAGUE.test(x)) unread.push(`${h[0].trim()} ${x0}`.replace(/\s+/g, " "));
      // A name: an employer only once the turn finds it among the postings, exactly or by a slip (messyManyTurn); else asked.
      else if (/^[a-z0-9][a-z0-9&.' -]{0,40}$/.test(x) && x.split(" ").length <= 4) skipEmployers.push(title(x));
      else unread.push(`${h[0].trim()} ${x0}`);
    }
    b = `${b.slice(0, start)} ${b.slice(start + consumed)}`.replace(/\s+/g, " ");
  }
  // "remote" said as "that's remote", "remote only", "no onsite".
  b = b.replace(/\b(?:that|which)(?:'s|s|\s+is|\s+are|'re)\s+(?:fully\s+)?remote\b/, " remote ");
  if (skipPlaces.some((p) => /onsite|on site|office|person|hybrid/.test(p)) && !/\bremote\b/.test(b)) b = `${b} remote`;
  const skipPlacesOut = skipPlaces.filter((p) => !/onsite|on site|office|person|hybrid/.test(p));
  // The count, or "every".
  let rest = b.trim();
  const list = /^(?:(?:all|each|every\s+one|any)\s+(?:of\s+)?)?(?:the\s+)?(?:(?:top|first|best)\s+)?(?:\d{1,3}\s+|(?:one|two|three|four|five|six|seven|eight|nine|ten)\s+)?(?:of\s+)?(?:them|these|those|em|the\s+(?:ones?|list)(?:\s+(?:you|u)\s+(?:found|listed|showed|sent))?)\b/.test(rest) || /\b(?:you|u)\s+(?:just\s+)?(?:found|listed|showed|sent)\b|\b(?:on|from)\s+(?:the|that|this|your)\s+list\b/.test(rest);
  if (n === undefined) {
    const c = /^(?:(?:like|about|abt|around|roughly|~|at\s+least|up\s+to|maybe|prob(?:ably)?|all)\s+)?(?:the\s+)?(?:(top|first|best)\s+)?(\d{1,4}|one|two|three|four|five|six|seven|eight|nine|ten|fifteen|twenty|thirty|forty|fifty|a\s+hundred|hundred)\s*(?:\+|ish|or\s+so|or\s+more)?\b/.exec(rest);
    const all = /^(?:like\s+)?(?:all(?:\s+(?:of\s+)?the)?|every(?:\s+single)?|each(?:\s+of\s+the)?|as\s+many(?:\s+\w+)?\s+as\s+(?:possible|you\s+can|u\s+can|i\s+can)|tons\s+of|a\s+(?:bunch|ton|lot)\s+of|lots\s+of|max(?:imum)?|any(?:\s+and\s+all)?|everything|whatever)\b\s*(?:of\s+(?:the\s+)?)?/.exec(rest);
    if (c) { n = /^\d+$/.test(c[2]) ? Number(c[2]) : NUM_WORDS[c[2].replace(/\s+/, " ")] ?? null; rest = rest.slice(c[0].length).trim(); }
    else if (all) { n = null; rest = rest.slice(all[0].length).trim(); }
    else if (!list && ROLE_NOUN.test(rest) && /\b(?:jobs|roles|positions|postings|openings|gigs|spots|internships|opportunities|listings)\b/.test(rest)) n = null; // a plural role noun alone: every match
    else if (!list) return null;
  }
  if (n === 0) return null;
  if (list) return { n: n ?? null, role: "", places: [], sponsor, qualify, skipEmployers, skipApplied, skipTitles, skipPlaces: skipPlacesOut, kinds, unread, also, list: true, canon: "", ...(hedge ? { hedge: true } : {}) };
  // The places: after "in" / "near", and any known place said alone ("da jobs chi", "remote swe roles").
  const places: { key: string; name: string }[] = [];
  const unreadPlace: string[] = [];
  const pm = PLACE_PREP.exec(rest);
  if (pm) {
    // "Austin, TX" and "Washington, D.C." are one place: the comma before a state code is not a list.
    // ("chi, or boston" is two places: "or" here is the word, never Oregon; review of #901 round 3.)
    const parts = listOf(pm[1].replace(/,\s*(?!(?:or|in|me|ok|so|no|hi)\b)(d\.?c\.?|[a-z]{2})(?=\s|$|,)/g, "§$1")).map((x) => x.replace(/§/g, ", "));
    const read = parts.map(placeOf);
    // An unknown place after "in" is still searched by its own words, and said back so a misread shows.
    // Round 3 of #901 (architect ruling 2): only the first place may be one this reader does not know; every place after it must
    // be a known one (a US city, a state, remote), or it is not a place: a clause it can't read ("chi, for real"), asked.
    const known = (p: string) => read[parts.indexOf(p)] ?? (US_CITIES.has(p) ? { key: p, name: title(p) } : null);
    parts.forEach((p, i) => {
      const k = known(p);
      if (k) places.push(k);
      // A first place that holds a limit word ("chicago apart from the weird stuff") is a clause it can't read, never a place.
      else if (i === 0 && LIMIT_IN_PLACE.test(p)) unreadPlace.push(p);
      else if (i === 0 && /^[a-z][a-z .'-]{1,30}$/.test(p) && !ROLE_NOUN.test(p)) places.push({ key: p, name: title(p) });
      else if (i > 0 && !/^(?:asap|pls|please|rn|now|thx|thanks|ty|lol|fr|tho|though|today|tmrw|tomorrow)$/.test(p)) unreadPlace.push(p);
    });
    rest = `${rest.slice(0, pm.index)} ${rest.slice(pm.index + pm[0].length)}`;
  }
  for (const [re, key, name] of PLACES) {
    const m = new RegExp(re.source, "g");
    rest = rest.replace(m, (w) => {
      // "la" and "sea" and "ny" alone are places only beside a role noun or another place, never inside a title.
      const k = key || w, nm = name || title(w);
      if (!places.some((p) => p.key === k)) places.push({ key: k, name: nm });
      return " ";
    });
  }
  rest = rest.replace(/\b(?:or|and)\s*$/, "").replace(/^\s*(?:or|and)\b/, "").replace(/\s+(?:or|and)\s+(?=(?:jobs?|roles?|positions?|internships?)\b)/, " ");
  // The role: what is left, the short forms people type said as the clean ask says them.
  let role = rest.replace(/\b(?:of|for|me|my|the|some|any|new\s+ones|open|available|cool|good|decent|real|legit|please|pls|plz|asap|rn|thx|thanks|ty|lol|fr|now|today|quickly)\b/g, " ").replace(/[,.]/g, " ").replace(/\s+/g, " ").trim();
  role = role.replace(/\bda\b(?=\s+(?:jobs?|roles?|positions?|postings?|openings?|gigs?|internships?|interns?|$))/, "data analyst").replace(/^da$/, "data analyst")
    .replace(/\bops\b/, "operations").replace(/\bmktg\b/, "marketing").replace(/\bsw\s+eng(?:ineering)?\b/, "software engineering").replace(/\bfront\s+end\b/, "frontend").replace(/\bback\s+end\b/, "backend")
    .replace(/\b(analyst|engineer|scientist|developer|designer|manager|coordinator|associate|consultant)s\b/g, "$1").replace(/\b(?:gigs?|spots?|opps|opportunities|listings?)\b/, "roles")
    .replace(/\binterns\b/, "internships").replace(/\s+/g, " ").trim();
  if (!role || !/[a-z]{2}/.test(role.replace(ROLE_NOUN, ""))) {
    // A place alone ("apply to every remote job") is a search too, as the clean reader takes it.
    if (!places.length) return null;
  }
  // One employer named with "at" and no count is the single ask's, not this one.
  // "at <company>" is the clean reader's company filter ("top 5 swe internships at google"): its turn, not this one.
  if (/\bat\s+[a-z]/.test(role)) return null;
  if (!ROLE_NOUN.test(role)) role = `${role} roles`.trim();
  for (const p of unreadPlace) unread.push(p);
  const placeWords = places.filter((p) => p.key !== "remote").map((p) => p.key);
  const canon = `apply to ${n ? n : "every"} ${places.some((p) => p.key === "remote") ? "remote " : ""}${role}${placeWords.length ? ` in ${placeWords.join(" or ")}` : ""}${sponsor ? " that sponsor" : ""}`;
  return { n: n ?? null, role, places, sponsor, qualify, skipEmployers: [...new Set(skipEmployers)], skipApplied, skipTitles: [...new Set(skipTitles)], skipPlaces: [...new Set(skipPlacesOut)], kinds: [...new Set(kinds)], unread, also, list: false, canon, ...(hedge ? { hedge: true } : {}) };
}

// ------------------------------------------------------------------------------------------------ the one line said back
const SHORT: Record<string, string> = { swe: "software engineering", sde: "software development", ds: "data science", pm: "product manager", fe: "frontend", be: "backend", ml: "machine learning", mle: "machine learning engineer", qa: "QA", ux: "UX", ai: "AI", ib: "investment banking" };
const and = (xs: string[]) => xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`;
export function exclusionsOf(r: MassRead): string[] {
  const out: string[] = [];
  if (r.skipEmployers.length) out.push(and(r.skipEmployers));
  if (r.skipApplied) out.push("ones you already applied to");
  if (r.skipTitles.length) out.push(`${and(r.skipTitles)} titles`);
  if (r.skipPlaces.length) out.push(`anything ${r.skipPlaces.map((p) => p === "remote" ? "remote" : `in ${placeOf(p)?.name ?? title(p)}`).join(" or ")}`);
  if (r.kinds.length) out.push(and(r.kinds));
  return out;
}
export function restateOf(r: MassRead, o: { listSize?: number; factsAs?: string } = {}): string {
  const exc = exclusionsOf(r);
  let head: string;
  if (r.list) head = `${r.n ? `the first ${r.n} of` : "every role on"} the list I showed${o.listSize ? ` (${o.listSize})` : ""}`;
  else {
    let role = r.role.split(" ").map((w) => SHORT[w] ?? w).join(" ");
    const remote = r.places.some((p) => p.key === "remote"), named = r.places.filter((p) => p.key !== "remote").map((p) => p.name);
    if (r.n === 1) role = role.replace(/\b(roles|jobs|positions|internships|postings|openings)\b/, (w) => w.replace(/s$/, ""));
    else if (r.n === null) role = role.replace(/\b(roles|jobs|positions|postings|openings)\b/, (w) => w.replace(/s$/, "")).replace(/\binternships\b/, "internship");
    const where = named.length ? ` in ${named.join(" or ")}${remote ? " or remote" : ""}` : "";
    head = `${r.n ? (r.n === 1 ? "the top" : String(r.n)) : "every"} ${remote && !named.length ? "remote " : ""}${role}${where}`;
  }
  const one = r.n === null || r.n === 1;
  const limits = [r.sponsor ? `that ${one ? "sponsors" : "sponsor"} visas` : "", r.qualify ? `that ${one ? "matches" : "match"} ${o.factsAs ?? "your confirmed facts"}` : ""].filter(Boolean).join(" and ");
  // A clause it can't read is never part of the reading (round 4 of #901): the reply says it apart, in one line.
  return `${head}${limits ? ` ${limits}` : ""}${exc.length ? `, skipping ${and(exc)}` : ""}`;
}

// ------------------------------------------------------------------------------------------------ named roles, typed messy
// "aply to the da role at lumen, the data science intern job at kite n the da intern role at orbit": each "<role> at <employer>"
// in the plain shape the named-role reader takes ("apply to the Data Analyst role at Lumen and the Data Science Intern role at
// Kite"), or null when any part of the message is not one. Names are capitalized only so that reader sees them as names; the
// employer's postings on file decide what each one is, and nothing is queued without its card.
const NAMED_PART = /^(?:the\s+|a\s+|that\s+)?(.+?)\s+(?:roles?|jobs?|positions?|openings?|postings?|internships?|rols|spots?)\s+at\s+([a-z0-9][a-z0-9&.'-]*(?:\s+[a-z0-9][a-z0-9&.'-]*){0,2})$/;
export function namedCanon(message: string): string | null {
  const raw = String(message ?? "");
  if (!raw.trim() || raw.length > 1000 || /https?:\/\//i.test(raw) || /\?\s*\S/.test(raw.trim())) return null;
  let t = tidyWords(raw);
  if (BOUNDARY.test(t) || NOT_A_COMMAND.test(t)) return null;
  for (let i = 0; i < 4; i++) {
    const b = t;
    t = t.replace(/^(?:ok(?:ay)?|so|then|yo|hey|hi|also|just|please|and)\b[,]?\s*/, "").replace(/^(?:can|could|would|will)\s+you\s+(?:please\s+)?/, "")
      .replace(/[\s,]+(?:please|asap|rn|now|thx|thanks|ty|lol|fr|for me)$/, "").trim();
    if (t === b) break;
  }
  const m = /^apply(?:\s+me)?\s+(?:to|for)\s+(.+)$/.exec(t);
  if (!m) return null;
  const parts = m[1].split(/\s*,\s*(?:and\s+)?|\s+and\s+(?=(?:the|a)\s)|\s+(?=the\s+\S+(?:\s+\S+){0,4}\s+(?:roles?|jobs?|positions?|internships?|rols)\s+at\s)/).map((x) => x.trim()).filter(Boolean);
  const out: string[] = [];
  for (const p of parts) {
    const pm = NAMED_PART.exec(p.replace(/\s+(?:and|n)$/, ""));
    if (!pm) return null;
    let role = pm[1].replace(/\bda\b/, "data analyst").replace(/\bswe\b/, "software engineer").replace(/\b(analyst|engineer|scientist)s\b/, "$1").trim();
    if (!role || /\b(?:all|every|top|\d+)\b/.test(role) || /^(?:the|a|an|that|this|it|any|some|those|these)$/.test(role)) return null;
    role = title(role);
    out.push(`the ${role} role at ${title(pm[2])}`);
  }
  if (!out.length) return null;
  const canon = `apply to ${out.length > 2 ? `${out.slice(0, -1).join(", ")} and ${out.at(-1)}` : out.join(" and ")}`;
  return canon.toLowerCase() === raw.trim().toLowerCase().replace(/[.!]+$/, "") ? null : canon;
}
