// The parameters a person states in a job search, read from their own words, and the rule that a posting which states
// otherwise is left out (2026-10-28, search-parameter eval, evals/career/search-params.ts). Before this the search kept only
// a role, one place and "remote": "internship", "new grad", "senior", "$50/hr", "at Stripe", "summer 2027" and "I need
// sponsorship" were dropped silently, so a person who asked for a paid summer 2027 internship was shown a 2026 unpaid one.
//
// Nothing here guesses: a parameter is set only when the message states it; a posting is dropped only when its own text
// states the opposite (pay below the floor, another season, "unable to sponsor"). A posting that says nothing on a
// parameter stays and is counted ("pay not listed") so the reply can say so.
import { CareerJobs, CareerTurnReader } from "./router_core.career.js";
import { ABROAD, STATE_NAMES, US_CITIES } from "./posting_place.ts";
import { payCurrency, payFrom, payPeriod } from "./posting_pay.ts";

export type BandName = "intern" | "new_grad" | "junior" | "mid" | "senior" | "staff" | "manager" | "director";
export interface Limits {
  bands: BandName[] | null;           // levels asked for; a posting whose level is another is left out
  pay: { amount: number; period: "hour" | "year" } | null; // the floor, as stated
  company: string | null;
  term: string | null;                // "summer 2027"
  needsSponsor: boolean;              // "I need visa sponsorship"
  notBands?: BandName[];              // levels ruled out by a correction ("only individual-contributor roles": manager, director)
}
export interface SearchText { role: string; place: string | null; remote: boolean; limits: Limits }
export const NO_LIMITS: Limits = { bands: null, pay: null, company: null, term: null, needsSponsor: false };
const HOURS_PER_YEAR = 2080;
const SEASON = "spring|summer|fall|autumn|winter";
const lc = (s: unknown) => String(s ?? "").toLowerCase();

// ------------------------------------------------------------------------------------------------ reading the message
function payOf(t: string): Limits["pay"] {
  // "$30+/hr", "at least $100k", "over $40 an hour", "$25/hr or more", "paying $140,000 or more", "$50 an hour"
  // Without a dollar sign only "150k+" / "paying 120k" / "120k or more" count: a bare number is not read as pay.
  const m = /\$\s?(\d[\d,]*(?:\.\d+)?)\s?(k)?\b\s*(\+)?\s*(?:(?:\/|per\s+|an?\s+)(hr|hour|yr|year|annum)\b)?/i.exec(t)
    ?? /(?:\b(?:paying|pays?|at least|over|above|minimum|min|make|earn)\s+|\b)(\d{2,3}(?:,\d{3})?)\s?(k)\b\s*(\+|or more|and up)?()/i.exec(t);
  if (!m) return null;
  let amount = Number(m[1].replace(/,/g, ""));
  if (!(amount > 0)) return null;
  if (m[2]) amount *= 1000;
  const unit = m[4]?.toLowerCase();
  const period = unit ? (/^h/.test(unit) ? "hour" : "year") : amount >= 1000 ? "year" : null;
  return period ? { amount, period } : null; // "$40" with no period: not guessed
}
function sponsorOf(t: string): boolean {
  if (/\b(no|not|n't|without|don'?t|do not|doesn'?t|never)\b[^.,;]{0,25}\b(sponsor\w*|visa)\b[^.,;]{0,12}\b(needed|necessary|required|need)\b|\bno\s+(?:visa\s+)?sponsorship\b|\b(?:don'?t|do not|won'?t|will not)\s+need\b[^.,;]{0,15}\b(?:sponsor\w*|visa)\b|\bauthori[sz]ed to work\b|\bcitizen\b|\bgreen card\b/.test(t)) return false;
  return /\b(?:need|needs|require|requires|will need|would need|must have|looking for)\b[^.,;]{0,25}\b(?:visa|sponsor\w*|h-?1b|opt|stem opt|work permit)\b|\bsponsorship\s+(?:is\s+)?(?:required|needed|a must)\b|\bvisa\s+sponsor\w*/.test(t);
}
function bandsOf(t: string): BandName[] | null {
  const out = new Set<BandName>();
  if (/\b(intern|interns|internship|internships|co-?op|summer analyst)\b/.test(t)) out.add("intern");
  if (/\b(new[- ]?grad(?:uate)?s?|recent grad(?:uate)?s?|entry[- ]level|early career|graduate (?:role|program))\b/.test(t)) { out.add("new_grad"); out.add("junior"); }
  if (/\b(junior|jr)\b/.test(t)) { out.add("junior"); out.add("new_grad"); }
  if (/\b(senior|sr)\b/.test(t) && !/\b(?:not|no|non)[- ]senior\b/.test(t)) out.add("senior");
  return out.size ? [...out] : null;
}
const termOf = (t: string) => { const m = new RegExp(`\\b(${SEASON})\\s*(?:of\\s+)?(20\\d\\d)\\b`).exec(t); return m ? `${m[1] === "autumn" ? "fall" : m[1]} ${m[2]}` : null; };
const COMPANY_STOP = /^(summer|fall|spring|winter|autumn|january|february|march|april|may|june|july|august|september|october|november|december|least|home|remote|the|a|an)$/i;
function companyOf(message: string): string | null {
  // RESEARCH ROUND 3: a name with an accent or an apostrophe is the whole name ("Société Générale", "Nestlé", "L'Oréal"),
  // not "Soci", "Nestl" or "L".
  // MIRROR-1000: "check Lyft's careers page", "is Duolingo hiring any", "what roles does Notion have open" name the employer too.
  const named = /(?<![\p{L}\p{N}])(\p{Lu}[\p{L}\p{N}&.]*(?:\s+\p{Lu}[\p{L}\p{N}&.]*){0,2})['’]s\s+careers?\s+(?:page|site)\b/u.exec(message)
    ?? /\b[Ii]s\s+(\p{Lu}[\p{L}\p{N}&.]*(?:\s+\p{Lu}[\p{L}\p{N}&.]*){0,2})\s+hiring\b/u.exec(message)
    ?? /\b(?:does|do)\s+(\p{Lu}[\p{L}\p{N}&.]*(?:\s+\p{Lu}[\p{L}\p{N}&.]*){0,2})\s+have\b/u.exec(message);
  if (named && !COMPANY_STOP.test(named[1]) && !US_CITIES.has(lc(named[1]))) return named[1];
  const m = /(?<![\p{L}\p{N}])(?:at|for|with)\s+(\p{Lu}[\p{L}\p{N}&.]*(?:['’]\p{L}[\p{L}\p{N}&.]*)?(?:\s+\p{Lu}[\p{L}\p{N}&.]*(?:['’]\p{L}[\p{L}\p{N}&.]*)?){0,2})/u.exec(message);
  if (!m) return null;
  const words = m[1].split(/\s+/).filter((w, i) => !(i > 0 && COMPANY_STOP.test(w)));
  if (!words.length || COMPANY_STOP.test(words[0])) return null;
  const name = words.join(" ");
  return US_CITIES.has(lc(name)) || new RegExp(`^(?:${ABROAD.source})$`, "i").test(name) ? null : name; // "for Chicago" is a place
}
const ALIAS: Record<string, string> = { nyc: "new york", sf: "san francisco", "new york city": "new york", "bay area": "san francisco" };
// S3 r12b (dev H002 on 8e80264f2: "I'm a data analyst in Chicago looking for analyst roles" was searched in the place "chicago
// looking"): a place ends where the sentence goes on, at a verb of looking or wanting, a connector or a pronoun, whatever the
// place. And a known city or country written first is that place, whatever words follow it ("in Portland currently ...").
const PLACE_END = "for|with|paying|that|who|where|at|over|under|above|or|and|starting|summer|fall|spring|winter|autumn|sponsorship|please|right|now|only|also|posted|hybrid|remote|but|so|then|just|today|this|next|"
  + "looking|seeking|searching|hunting|hoping|trying|wanting|want|wants|need|needs|needing|interested|aiming|applying|open|willing|ready|currently|still|since|because|as|to|i|i'm|im|my|and|who's|is|am|are|was|were|working|work|living|live|based";
const PLACE_RE = new RegExp(`\\b(?:in|near|around|based in|located in)\\s+([a-z][a-z .'-]{1,30}?)(?=\\s+(?:${PLACE_END})\\b|[,.;?!]|\\s+[—–-]\\s|$)`);
function placeOf(t: string): string | null {
  const m = PLACE_RE.exec(t);
  const known = (x: string) => US_CITIES.has(x) || new RegExp(`^(?:${ABROAD.source})$`, "i").test(x);
  let cand = m ? m[1].trim() : "";
  // The longest run of the candidate's first words that is a known place ("chicago" of "chicago metro hiring").
  if (cand && !known(cand)) { const w = cand.split(" "); for (let k = w.length - 1; k >= 1; k--) if (known(w.slice(0, k).join(" "))) { cand = w.slice(0, k).join(" "); break; } }
  // MIRROR-1000: an industry ("in gaming") or a month ("starting in December") is not a place.
  if (cand && !INDUSTRY.test(cand) && !NOT_A_PLACE.test(cand) && !/^(the|a|an|my|your|this|that|person|general|case)\b/.test(cand) && cand.split(" ").length <= 3 && (known(cand) || !/\b(remote|intern|engineer|analyst)\b/.test(cand))) return ALIAS[cand] ?? cand;
  // No "in": a city or country named anywhere ("SWE internship Chicago summer 2027"), longest name first.
  let best = "";
  for (const c of US_CITIES) if (c.length > best.length && new RegExp(`(^|[^a-z])${c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^a-z])`).test(t)) best = c;
  const ab = new RegExp(ABROAD.source, "i").exec(t.replace(/\bremote\b/g, ""));
  if (ab && ab[0].length > best.length) best = ab[0].toLowerCase();
  return best ? ALIAS[best] ?? best : null;
}
const CUE = /^(?:(?:please|hey|hi|ok|okay|so|and|also|can you|could you|can u|would you)\s+)*(?:(?:find|show|get|give|search(?: for)?|look(?:ing)? for|help me find|pull up|list)(?:\s+me)?|i(?:'m| am)? ?(?:looking for|searching for|seeking|want|need|would like|'d like)|i(?:'d| would) like|my goal is|any|are there any|do you have)\s*/i;
const GREETING = /^(?:(?:(?:hello|hey|hi|hiya|howdy|yo|greetings)(?:\s+there)?|good\s+(?:morning|afternoon|evening|day))(?:\s+trainee)?(?:[\s,!.:;-]+|$))+/;
const EXPAND: Record<string, string> = { swe: "software engineer", sde: "software engineer", pm: "product manager", ml: "machine learning", ds: "data science" };
const ROLE_NOISE = new Set(["me", "some", "any", "a", "an", "the", "jobs", "job", "roles", "role", "positions", "position", "openings", "opening", "opportunities", "opportunity", "work", "to", "i", "im", "am", "my", "of", "for", "paying", "pay", "pays", "salary", "make", "making", "earn", "at", "least", "over", "above", "under", "minimum", "min", "more", "or", "and", "in", "near", "around", "with", "no", "not", "non", "need", "needed", "visa", "sponsorship", "sponsor", "remote", "please", "per", "an", "hr", "hour", "hourly", "year", "yearly", "starting", "start", "season", "that", "are", "is", "will", "be", "who", "which", "interested", "good", "fit", "fits", "career", "new", "level", "grad", "graduate", "recent", "entry", "early", "junior", "jr", "senior", "sr", "intern", "interns", "internship", "internships", "coop", "co-op", "wage", "hiring",
  // MIRROR-1000: the words of asking, never of a role (what is left of "don't", "I'll", "I'm", "Lyft's" once split).
  "what", "which", "where", "open", "also", "just", "only", "yet", "now", "right", "someone", "like", "them", "it", "has", "does", "do", "don", "t", "ll", "m", "s", "d", "ve", "re", "so", "then", "use", "using", "uses", "skill", "skills", "exactly", "give", "top", "must", "something", "anything", "things", "companies", "company", "there", "any", "find", "search", "show", "look", "up", "list", "check", "have", "can", "could", "you", "together", "onsite", "on-site", "hybrid", "in-person", "wfh",
  // MIRROR WA-1 (2026-11-11, benchmark C3): "find me 5 swe internships i could actually apply to right now" was searched as the
  // role "software engineer could actually right now". Hedges and time words are how the person talks, never a title.
  "could", "can", "should", "would", "actually", "really", "realistically", "just", "right", "now", "rn", "asap", "today", "currently",
  // S3 r12b: the verbs of looking and wanting, and the connectors around a place, are how the person talks, never a title ("data
  // analyst in Chicago looking for analyst roles" reads the role "data analyst", not "data analyst looking").
  "looking", "seeking", "searching", "hunting", "hoping", "trying", "want", "wants", "wanting", "but", "live", "living", "based", "move", "moving", "into",
  // SLOP-3 (internal slop test, 2026-11-30): "no wait i meant remote not houston" was searched as the role "its wait meant". The
  // words of chat (fillers, corrections, texting shorthand) are how the person talks, never a title.
  "wait", "meant", "mean", "its", "ok", "okay", "pls", "plz", "u", "ur", "um", "uh", "hmm", "sorry", "oops", "lol", "nah", "yeah", "yea", "got", "hey", "instead"]);

// What a search message states: the role (level, pay, place, term and sponsorship words taken out), the place, remote,
// and the limits. The role is empty when the message names none ("find me something remote").
// The sentence of a longer message that asks for roles: a search verb and a job noun in one sentence ("Find me 5 data analyst
// internships in Chicago"), else the first sentence with a job noun, else the whole message.
const JOB_NOUN = /\b(?:jobs?|roles?|positions?|openings?|internships?|interns?|co-?ops?)\b/i;
export function searchSentence(raw: string): string {
  const all = String(raw ?? "").split(/(?<=[.!?])\s+(?=\S)/).map((s) => s.trim()).filter(Boolean);
  if (all.length < 2) return String(raw ?? "");
  return all.find((s) => JOB_NOUN.test(s) && /\b(?:find|search|show me|look(?:ing)? for|get me|pull up|list|want|need|include|add)\b/i.test(s))
    ?? all.find((s) => JOB_NOUN.test(s)) ?? String(raw ?? "");
}
const COUNT_WORD = /^(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|dozen|few|couple|several)$/;

// MIRROR-1000 router fixes (2026-11-11, evals/mirror): a search message carries more than the role. The guard ("don't apply",
// "I'll decide on applying later", "search only, nothing submitted"), how to answer ("just the top 3", "tell me where you
// looked", "keep it short") and the constraints read elsewhere ("posted in the last week", "hybrid ok, not fully onsite",
// "evenings and weekends only", "startups under 200 people", "I can't start before July") were all searched as role words,
// so the empty reply read back a role nobody asked for ("I checked just show don t mid-level accountant posted recently").
// These are taken out of the role text by what they are, whatever the role; the role words themselves are never matched.
const EFFECT = /\b(?:apply|applying|applied|applications?|submit\w*|queue\w*|send|sending|sent|on my behalf|behalf)\b/;
const HOLD = /\b(?:don'?t|do not|not|no|nothing|never|without|later|yet|hold|only|just|decide)\b/;
// A clause that only says how to answer, or that the person is only looking.
const ANSWER_CLAUSE = /^(?:(?:and|also|then|but|so|first|second|plus)\s+)*(?:(?:two|three|a couple of|quick pair of) (?:things|asks)|(?:i'?m |i am )?(?:just|only) (?:looking|searching|browsing|show(?:ing)? me|tell(?:ing)? me)(?: for now)?|(?:search(?:ing)?|looking) only|only looking(?: for now)?|just searching|list them|number them(?: so i can pick)?|show (?:me )?the links?|(?:keep it|make it) (?:short|brief)|short version|bullets? only|(?:in )?(?:one or two|one|two|three) (?:lines?|sentences?)|(?:tell|show) me (?:where|which|what|how|why)\b.*|say (?:which|where|what)\b.*|(?:give me |show me )?(?:exactly|no more than|at most|just|only) (?:the )?(?:top )?(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)|(?:just )?the top (?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)|if (?:(?:there'?s|there is|it'?s|it is) )?(?:nothing|empty)\b.*|how would you\b.*|(?:show |give |tell )?(?:me )?the nearest real alternative|what(?:'s| is) the closest\b.*|what would you watch\b.*|it has to be (?=remote|hybrid|onsite)|it'?s fine,? really)$/;
// A stated limit that is read elsewhere (arrangement, freshness, hours, size, start date, experience, exclusions), as a phrase.
const LIMIT_PHRASE = new RegExp([
  String.raw`\bposted (?:in the (?:last|past) (?:\w+ )?(?:days?|weeks?|months?|hours?)|recently|today|yesterday|this week|last week|since [^,.;]*)`,
  String.raw`\b(?:hybrid(?: is)? (?:ok|okay|fine)(?: but [^,.;]*)?|not fully (?:onsite|on-site|in[- ]office|remote)|fully (?:remote|onsite|on-site|in[- ]office)|no office days|(?:no more than|at most) (?:\w+ )?office days?|(?:it )?has to be (?=remote|hybrid))`,
  String.raw`\bevenings? (?:and|&) weekends?(?: only)?|\bpart[- ]time(?:,? (?:under|up to|at most) \d+ hours(?: a| per)? week)?|\b(?:under|up to|at most) \d+ hours(?: a| per)? week|\b\d-day week`,
  String.raw`\b(?:startups?|companies|firms?) (?:under|over|with(?: fewer than| more than)?|below|above) [\d,]+\+? (?:people|employees|staff)|\b(?:big|large|small) (?:companies|firms)(?: only)?|\b[\d,]+\+? (?:people|employees)\b`,
  String.raw`\bleave out [^,.;]*|\bskip anything [^,.;]*|\bnothing that (?:asks|requires|needs|wants) [^,.;]*|\b(?:and )?no more than (?:one|two|three|\d+) (?:years?|yrs?)[^,.;]*|\b(?:i )?can'?t start (?:before|until) [^,.;]*|\bstarting (?:in |on )?(?:january|february|march|april|may|june|july|august|september|october|november|december|tomorrow|next \w+|soon)\b|\bonly if [^,.;]*`,
  String.raw`\bwithin (?:a |an )?[\w-]+ (?:minute |mile )?commute[^,.;]*|\bnear(?:by)? public transit|\bpublic transit\b|\bthey must [^,.;]*|\b(?:visa )?sponsorship is a must[^,.;]*|\bnot [^,.;]*, i already talked to them|\bi already talked to them|\bfully funded relocation`,
  String.raw`\bif (?:it'?s|it is|there'?s|there is) (?:empty|nothing)\b[^,.;]*|\b(?:january|february|march|april|may|june|july|august|september|october|november|december) 20\d\d\b|\bright now\b|\b(?:or )?nearby\b|\bfor someone like me\b|\bfor me\b|\bon my behalf\b|\bfor now\b|\bfor (?:next|this) (?:spring|summer|fall|autumn|winter)\b|\b(?:next|this) (?:spring|summer|fall|autumn|winter)\b`,
].join("|"), "g");
// Ways of asking that are not the role ("what X jobs are open", "is Stripe hiring any X", "check Lyft's careers page for X").
const ASK_PHRASE = new RegExp([
  String.raw`^(?:quick question|what|which|where|are there|first|second|then|also)\b`, String.raw`\b(?:are|is) (?:open|hiring|available)\b`, String.raw`\bwhat open\b`, String.raw`\bopen\b(?= (?:\S+ ){0,4}(?:jobs?|roles?|positions?|openings?|internships?))`,
  String.raw`\b(?:jobs?|roles?) (?:that|which|where) (?:use|uses|need|needs)\b`, String.raw`\bwhere\b`, String.raw`\bis the main skill\b`, String.raw`\bmain skill\b`,
  String.raw`\b(?:i'?m|i am) good at\b`, String.raw`\bwhat (?:open )?(?:jobs?|roles?) fit that\b`, String.raw`\bfit that\b`, String.raw`\b(?:could )?use my\b`,
  String.raw`\b(?:check|look at|search) [\p{L}\p{N}&.'’ ]+?['’]s careers? (?:page|site)\b`, String.raw`\b[\p{L}\p{N}&.]+['’]s careers? (?:page|site)\b`, String.raw`\bcareers? (?:page|site)\b`,
  String.raw`\bis [\p{L}\p{N}&.]+(?: [\p{L}\p{N}&.]+){0,2} hiring(?: any)?\b`, String.raw`\bdoes [\p{L}\p{N}&.]+(?: [\p{L}\p{N}&.]+){0,2} have\b`, String.raw`\bwhich companies have\b`,
  String.raw`\b(?:look(?:ing)? up|search for|search|find me|find|show me|show|get me|list|check)\b`,
].join("|"), "gu");
// Industry words are what kind of employer, never a place ("UX designer jobs in gaming" is not a city called Gaming).
export const INDUSTRY = /^(?:gaming|games|media|retail|nonprofit|non-profit|insurance|healthcare|health care|fintech|finance|banking|government|aerospace|climate|energy|education|edtech|consulting|tech|technology|biotech|pharma|hospitality|manufacturing|logistics|real estate|entertainment|sports|automotive|telecom|legal|publishing|advertising|crypto|defense|agriculture|food|fashion|travel|security|cybersecurity|ai|saas|startups?)$/;
const NOT_A_PLACE = /^(?:january|february|march|april|may|june|july|august|september|october|november|december|spring|summer|fall|autumn|winter|person|office|the office|hybrid|downtown)$/;
export function roleTextOf(text: string): string {
  // Abbreviations are not sentence ends ("St. Louis", "Ft. Worth").
  const clauses = String(text ?? "").toLowerCase().replace(/[’]/g, "'")
    .split(/\s*(?:[:;,()]|\s[—–-]\s|[—–]|(?<!\b(?:st|ft|mt))[.?!](?:\s|$))\s*/).map((c) => c.trim()).filter(Boolean);
  const kept = clauses.filter((c) => {
    if (ANSWER_CLAUSE.test(c)) return false;
    // A guard: an effect named with a hold ("don't apply", "no applying yet", "nothing submitted", "I'll decide on applying later").
    if (EFFECT.test(c) && HOLD.test(c) && (!JOB_NOUN.test(c) || /^(?:please )?(?:don'?t|do not|never|no|nothing)\b/.test(c))) return false;
    if (/^(?:hypothetically|draft only|search only|only searching|just checking)$/.test(c)) return false;
    // An exclusion ("not Capital One, I already talked to them", "not fully onsite") is a limit, never the role.
    if (/^(?:and |also |but )?not\s/.test(c) && !JOB_NOUN.test(c)) return false;
    return true;
  });
  const ind = INDUSTRY.source.slice(4, -2);
  return kept.map((c) => c.replace(new RegExp(`\\b(?:i )?only want (?:${ind})\\b|\\b(?:in|at) (?:the )?(?:${ind})(?: (?:companies|firms|startups|industry|sector))?\\b|\\b(?:${ind}) (?:companies|firms|startups|industry|sector)\\b`, "g"), " ").replace(LIMIT_PHRASE, " ").replace(ASK_PHRASE, " ").replace(/\b(?:companies|firms) for\b/g, " ").replace(/\bfor (\w+(?: \w+)?) (?:students|majors)\b/g, " $1 ").replace(/\b(?:students|majors)\b/g, " ")).join(", ");
}
// A workplace the person rules out ("nothing in an office", "no office", "not onsite", "I don't want to work in an office", "never in
// person"): remote only. Not one: "not fully onsite" (hybrid is fine) and "no more than 2 office days" (a count of days).
// S3 r12b review (PR #871): the office must be what is ruled out, at the end of its clause or before the words of the ask: "no office
// politics", "no in-person interviews" rule out something else, and "I don't work in an office now" says what is, not what they want.
export const NO_OFFICE = /\b(?:nothing|no|not|never|without|(?:i\s+)?(?:(?:don'?t|do not)\s+(?:want|go)|(?:won'?t|will not)\s+(?:want|work|go))(?:\s+to\s+(?:work|be|go))?)\s+(?:(?:in|at|from|into|to)\s+)?(?:(?:an?|the|any)\s+)?(?:offices?|on[- ]?site|in[- ]office|in[- ]person|commut(?:e|es|ing))\b(?![- ]days?\b)(?:\s+(?:jobs?|roles?|work|positions?))?(?=\s*(?:$|[,.;:!?)]|(?:and|or|but|please|thanks?|thank you|either|at all|ever|anymore|for me)\b))/;
// S3 r12b review: the district words written after a city, and the places a search names besides its own.
const PLACE_DISTRICT = "downtown|uptown|midtown|area|metro(?:politan)?(?:\\s+area)?|suburbs?|region|proper";
// Review of #915: a place taken back ("in Boston not New York", "instead of Denver") is a second place too, never role words.
const SECOND_PLACE = new RegExp(`(?:\\b(?:to|or|and|then|not|nor|except|instead of|rather than)\\s+(?:in\\s+)?|[,/]\\s*(?:not\\s+(?:in\\s+)?)?)(?:${[...US_CITIES].sort((a, b) => b.length - a.length).map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")}|${Object.values(STATE_NAMES).join("|")}|${ABROAD.source})(?![\\w-])`, "g");
const HEDGE = /\bi (?:guess|think|suppose|reckon|mean)\b|\b(?:maybe|perhaps|probably|ideally|preferably|if possible|or so)\b/g;
export function searchTextOf(message: string): SearchText {
  // SLOP-B1: the turn reader's routing copy (158-career-turn-reader.js clean): emoji, filler, shorthand, homophones and one-slip
  // typos of job words read as the words meant. It maps words to words; it never adds one.
  const raw = CareerTurnReader.clean(String(message ?? "")).replace(/\s+/g, " ").trim();
  let t = lc(raw);
  const limits: Limits = { bands: bandsOf(t), pay: payOf(raw.replace(/,(?=\d{3})/g, ",")), company: companyOf(raw), term: termOf(t), needsSponsor: sponsorOf(t) };
  const place = placeOf(t);
  // S3 r12b (dev H005 on 8e80264f2: "I want remote data analyst roles, nothing in an office" was searched as the role "data analyst
  // nothing office"): a negated workplace is the remote-only limit, and its words are never the role's.
  const remote = /\bremote(?:ly)?\b|\bwork from home\b|\bwfh\b/.test(t) || NO_OFFICE.test(t);
  // The role: what is left when everything that is a parameter is taken out.
  // R10 WO-C (2026-11-09, production S1): in a message of several sentences the role is read from the one that asks for the
  // roles. "Let's leave the resume for now. Find me 5 data analyst internships in Chicago that are actually open. Show the
  // company, role, location, and application link." was searched as the role "let s leave resume now find data analyst
  // actually open show company location application link don t yet", which no title holds, so nothing was ever found.
  t = lc(searchSentence(raw));
  // MIRROR-1000: the guard, how to answer and the limits read elsewhere are not role words (roleTextOf, above).
  t = roleTextOf(t.replace(new RegExp(NO_OFFICE.source, "g"), " "));
  // What the roles must be ("that are actually open", "verified open") is how to check them, not words of the role.
  t = t.replace(/\b(?:that|which)\s+(?:are|is|were|was)\b[^,.;]*/g, " ").replace(/\b(?:(?:actually|currently|still|verified|real)\s+)+(?:open|live|available)\b|\bverified\b/g, " ");
  // TELEGRAM LOOP (2026-11-10, item 14): a greeting before the ask is not the role. "hello, I need a job" was searched as the
  // role "hello", "good morning, I need an internship" as "morning", "hey there, looking for a job" as "hey there looking".
  t = t.replace(GREETING, "");
  t = t.replace(CUE, "").replace(CUE, "");
  // KNOWN GAPS (2026-10-30, #317): the ask to apply is not part of the role. "apply to jobs for me" was searched as the role
  // "apply", and "apply to data analyst jobs" as "apply data analyst". ("applied scientist" is a role: only the verb goes.)
  t = t.replace(/\b(?:and\s+)?(?:please\s+)?(?:apply|applying|submit(?:ting)? (?:my )?applications?)(?:\s+me)?(?:\s+(?:to|for|on|at))?(?:\s+(?:them|these|those|it|all of them|each))?\b/g, " ");
  t = t.replace(/\b\d{2,3}k\b\+?(?:\s*(?:or more|and up))?/g, " ").replace(/\$\s?\d[\d,]*(?:\.\d+)?\s?k?\+?(?:\s*(?:\/|per\s+|an?\s+)(?:hr|hour|yr|year|annum))?(?:\s*(?:or more|and up|and above|plus|minimum))?/g, " ")
    .replace(new RegExp(`\\b(?:for\\s+)?(?:${SEASON})\\s*(?:of\\s+)?20\\d\\d\\b`, "g"), " ")
    .replace(/\b(?:i(?:'ll| will| would)?|we)\s+(?:need|require)\b[^,.;]*/g, " ").replace(/\b(?:no|without|don'?t need|do not need)\b[^,.;]*?(?:sponsorship|visa)\b[^,.;]*?(?:needed|necessary|required)?/g, " ")
    .replace(/(?<![\p{L}\p{N}])(?:at|for|with)\s+[\p{L}\p{N}&.'’]+(?:\s+[\p{L}\p{N}&.'’]+){0,2}?(?=\s+in(?![\p{L}\p{N}])|[,.;?]|$)/gu, (m) => limits.company && m.toLowerCase().includes(limits.company.toLowerCase()) ? " " : m);
  // RESEARCH ROUND 3: the employer named is never a role word, whatever follows it ("jobs at Ford Motor Company please"
  // searched the role "software engineer ford motor company").
  if (limits.company) t = t.replace(new RegExp(`(?<![\\p{L}\\p{N}])(?:at|for|with)\\s+${limits.company.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "gu"), " ");
  // D-054 (R01): the state written after the city is the place too ("in Boise, Idaho" was searched as the role "marine biology
  // idaho", "in Austin, TX" as "nurse tx"), so the empty reply named a role nobody asked for.
  if (place) {
    const esc = place.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const states = Object.entries(STATE_NAMES).flatMap(([c, n]) => [c, n]).sort((a, b) => b.length - a.length).map((x) => x.replace(/ /g, "\\s+")).join("|");
    // S3 r12b review: the alias spelled out is the place ("in New York City" left the role "data analyst city").
    for (const k of Object.keys(ALIAS).sort((a, b) => b.length - a.length)) if (ALIAS[k] === place) t = t.replace(new RegExp(`\\b${k}\\b`, "g"), place);
    t = t.replace(new RegExp(`\\b${esc}\\s*,\\s*(?:${states})\\b`, "g"), place);
    // S3 r12b review (PR #871): without the comma too, and a country or a district after the city: "in Austin TX", "in Columbus
    // Ohio", "in London UK", "in Chicago downtown" left the role "data analyst tx" / "ohio" / "uk" / "downtown". ("ok", "hi", "or",
    // "in" and "me" are words before they are states; "co-op" is not Colorado.)
    t = t.replace(new RegExp(`\\b${esc}\\s+(?:${states.split("|").filter((x) => !["ok", "hi", "or", "in", "me"].includes(x)).join("|")}|${ABROAD.source}|${PLACE_DISTRICT})(?:\\s+(?:${PLACE_DISTRICT}))?(?![\\w-])`, "g"), place);
    // Those five count as the state only when written as a code, in capitals ("Honolulu HI", "Portland OR").
    for (const m of raw.matchAll(new RegExp(`\\b${esc}\\s+(ok|hi|or|in|me)(?![\\w-])`, "gi"))) if (m[1] === m[1].toUpperCase()) t = t.replace(new RegExp(`\\b${esc}\\s+${m[1].toLowerCase()}(?![\\w-])`), place);
  }
  if (place) t = t.replace(new RegExp(`\\b(?:in|near|around|based in|located in)\\s+${place.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "g"), " ").replace(new RegExp(`\\b${place.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "g"), " ");
  for (const [k, v] of Object.entries(ALIAS)) if (v === place) t = t.replace(new RegExp(`\\b${k}\\b`, "g"), " ");
  // S3 r12b review: a second place after the one searched ("in Austin to Dallas", "in Austin or Dallas") is a place, never a role
  // word; the search has one place, so it is left out of the role, not searched.
  if (place) t = t.replace(SECOND_PLACE, " ");
  // A hedge is how the person talks, never a title ("analyst roles in Austin i guess" searched the role "analyst guess").
  t = t.replace(HEDGE, " ");
  // R10 WO-C (architect, 2026-11-09): region and area words are the place, never the role ("data analyst area u s", "us analytics").
  t = t.replace(/(?<![\p{L}\p{N}])(?:in\s+)?(?:the\s+)?(?:u\.\s?s\.?(?:a\.?)?|us|usa|united states|america)(?![\p{L}\p{N}])/gu, " ")
    .replace(/\b(?:the\s+)?(?:greater\s+)?(?:area|metro(?:politan)?|suburbs?|region|nationwide|anywhere)\b/g, " ");
  const words = t.split(/[^a-z0-9+#-]+/).filter((w) => w && !ROLE_NOISE.has(w) && !/^\d+$/.test(w)).map((w) => EXPAND[w] ?? w);
  // H2H fix 3 (docs/architect/INSTINCT-HEAD-TO-HEAD.md C2 turn 1): "find me five data analyst internships" is a count, as "find me
  // 5" is; the count word leading the role was searched as part of the title ("five data analyst"), which no posting holds.
  while (words.length > 1 && COUNT_WORD.test(words[0])) words.shift();
  // SLOP-3: a place the person says not to search ("i meant remote not houston", "anywhere but Austin") is not the search's place;
  // its words are still kept out of the role above.
  const notPlace = !!place && new RegExp(`\\b(?:not|no|but|except|instead of|rather than)\\s+(?:in\\s+|near\\s+)?${place.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(lc(raw));
  // SLOP-B1: the role is a plausible job title made of the words left ("analyst jobbs either" is "analyst", "u watch four data
  // analyst" is "data analyst"); leftover chat words are never a role, and with no title in them there is no role to search.
  return { role: CareerTurnReader.titleOf([...new Set(words.join(" ").split(" "))]), place: notPlace ? null : place, remote, limits };
}

export function limitsLine(l: Limits): string {
  const bits: string[] = [];
  if (l.bands) bits.push(l.bands.includes("intern") ? "internships" : l.bands.includes("senior") ? "senior level" : "entry level");
  if (l.term) bits.push(l.term);
  if (l.pay) bits.push(`$${l.pay.amount.toLocaleString("en-US")}+/${l.pay.period === "hour" ? "hr" : "yr"}`);
  if (l.company) bits.push(`at ${l.company}`);
  if (l.needsSponsor) bits.push("sponsorship available");
  if (l.notBands?.length) bits.push("individual-contributor roles");
  return bits.join(", ");
}
export const hasLimits = (l: Limits) => !!(l.bands || l.pay || l.company || l.term || l.needsSponsor || l.notBands?.length);

// ------------------------------------------------------------------------------------------------ reading a posting
const SPONSOR_NO = /\b(?:unable|not able|cannot|can'?t|won'?t|will not|do(?:es)? not|don'?t|not (?:currently )?(?:able|willing|eligible|offering|providing))\b[^.]{0,40}\bsponsor|\bno\s+(?:visa\s+)?sponsorship\b|\bsponsorship\s+(?:is\s+)?(?:not|unavailable)\b|\bwithout (?:the need for )?(?:visa |employer )?sponsorship\b|\bnot (?:eligible|available) for (?:visa )?sponsorship\b/i;
export const refusesSponsorship = (text: unknown) => SPONSOR_NO.test(String(text ?? ""));

// The pay a posting states, as per-hour and per-year ceilings in dollars; null when it states none, or not in dollars.
// RESEARCH ROUND 3 (2026-11-02): "$4,500 per month", "$4,500/mo" and "$1,500 per week" were read as $4,500 and $1,500 A
// YEAR, so a posting paying $54,000 a year was dropped as "paying below the floor you named" (a fact the posting never
// stated); "CA$120,000" and "HK$40,000" passed as US dollars. Only a US-dollar figure per hour or per year (or with no
// period) is compared; a monthly, weekly or daily figure, another currency, or a floor with no ceiling ("starting at
// $50,000", "from $25/hr") is not a ceiling and rules nothing out.
export function statedPay(p: { pay?: string | null; description?: string | null }): { hourMax?: number; yearMax?: number } | null {
  const s = p.pay ?? payFrom(p.description);
  if (!s || payCurrency(s) !== "USD" || /^(?:starting|starts|from|at least|minimum|min|no less than|over|above)\b/i.test(s.trim())) return null;
  const period = payPeriod(s);
  if (period && period !== "hour" && period !== "year") return null;
  const nums = [...s.matchAll(/(\d[\d,]*(?:\.\d+)?)\s?(k)?/gi)].map((m) => Number(m[1].replace(/,/g, "")) * (m[2] ? 1000 : 1)).filter((n) => n > 0);
  if (!nums.length) return null;
  const top = Math.max(...nums);
  return period === "hour" ? { hourMax: top } : { yearMax: top };
}
const termsIn = (text: string) => [...text.toLowerCase().matchAll(new RegExp(`\\b(${SEASON})\\s*(?:of\\s+)?(20\\d\\d)\\b`, "g"))].map((m) => `${m[1] === "autumn" ? "fall" : m[1]} ${m[2]}`);

// The level a posting STATES. seniorityBand answers "mid" both for a posting with no level signal and for one that says
// mid-level / 2+ years; here the first is "unstated" (kept under any level search) and only an explicit signal is "mid".
const MID_SIGNAL = /\bmid[\s-]*(?:level|career)\b|\bintermediate\b|\b(?:[2-9]|1\d)\s*\+\s*(?:years?|yrs?)\b|\b(?:[2-9]|1\d)\s*(?:-|to)\s*\d+\s*(?:years?|yrs?)\b|\b(?:at least|minimum(?: of)?)\s+(?:[2-9]|1\d)\s*(?:years?|yrs?)\b|\b(?:[2-9]|1\d)\s*(?:years?|yrs?)(?: of)?(?:\s+\w+){0,3}\s+experience\b/i;
export function statedBand(title: string, text: string): BandName | "unstated" {
  const band = CareerJobs.seniorityBand(title, text) as BandName;
  if (band !== "mid") return band;
  return MID_SIGNAL.test(`${title} ${text}`) ? "mid" : "unstated";
}

// RESEARCH ROUND 3 (2026-11-02): "jobs at Meta" kept Metabase's postings, "at Apple" Applebee's, "at Intel" Intelligent
// Systems', "at Ford" Stanford Health Care's: the employer asked for was matched as any substring. It is matched as whole
// words now, accents folded ("Societe Generale" is Société Générale), so "Delta Air Lines" never keeps Delta Dental and
// "Ford" still keeps "Ford Motor Company".
const fold = (s: unknown) => String(s ?? "").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[’]/g, "'").replace(/&/g, " and ");
export function sameEmployerName(company: unknown, asked: unknown): boolean {
  const c = fold(company), a = fold(asked).replace(/[^\p{L}\p{N}' ]+/gu, " ").trim().replace(/\s+/g, " ");
  if (!a) return true;
  const words = a.split(" ").map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return new RegExp(`(?<![\\p{L}\\p{N}])${words.join("[^\\p{L}\\p{N}]+")}(?![\\p{L}\\p{N}])`, "u").test(c);
}

export type Reason = "level" | "pay" | "company" | "term" | "sponsor";
// Why a posting is outside the limits, or null. Only what the posting itself states can rule it out.
export function outsideLimits(p: { title?: string; company?: string; location?: string; description?: string | null; pay?: string | null }, l: Limits): Reason | null {
  const title = String(p.title ?? ""), text = String(p.description ?? "");
  if (l.company && !sameEmployerName(p.company, l.company)) return "company";
  if (l.bands || l.notBands?.length) {
    const band = statedBand(title, text);
    if (band !== "unstated" && l.bands && !l.bands.includes(band)) return "level";
    if (band !== "unstated" && l.notBands?.includes(band)) return "level";
  }
  if (l.term) {
    const stated = [...new Set(termsIn(`${title} ${text.slice(0, 800)}`))];
    if (stated.length && !stated.includes(l.term)) return "term";
  }
  if (l.pay) {
    const pay = statedPay(p);
    if (pay) {
      const floorHr = l.pay.period === "hour" ? l.pay.amount : l.pay.amount / HOURS_PER_YEAR, floorYr = l.pay.period === "year" ? l.pay.amount : l.pay.amount * HOURS_PER_YEAR;
      if ((pay.hourMax != null && pay.hourMax < floorHr) || (pay.yearMax != null && pay.yearMax < floorYr)) return "pay";
    }
  }
  if (l.needsSponsor && refusesSponsorship(`${title} ${text}`)) return "sponsor";
  return null;
}
export const REASON_WORDS: Record<Reason, string> = { level: "at another level", pay: "paying below the floor you named", company: "at another employer", term: "for another season", sponsor: "saying they do not sponsor visas" };
