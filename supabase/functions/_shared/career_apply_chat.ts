// From chat to the person's apply queue (STEP 4 F1, 2026-10-25). "apply to the <role> role at <Company>" or "apply to
// <Company>" puts the matching open posting on file into career_apply_wanted, the same queue the Trainee extension
// takes from and the server's prepare-ahead run draws candidates from (career_apply_prepare_candidates). The reply says
// what was queued and that nothing is prepared, filled or sent by it: preparation uses only confirmed facts, the form's
// open questions are asked of the person in chat, and the exact application goes only on their tap on its card.
// A posting not on file is said so, never invented; a second ask for the same posting queues nothing twice; the screens
// the brain's queue_applications applies (their current employer, this exact posting already in their applications) apply here.
// No product ceiling (owner, 2026-10-22: no cap on applications): only a daily pace the person set themselves is read,
// and only once the turn is an apply ask; the once-per-employer guard, the exact-payload approval on each card and the
// site limits stand. The batch ask (SERIAL-1410 (1): "apply to these", "apply to the top 2", "apply to 3 roles", "apply
// to the second one") queues from the postings the thread last listed (the router's discovery.lastShortlist), each one
// through the same screens on its own; the reply lists what was queued and what was not, with the reason for each. With
// no list on the thread the batch ask is not this turn's.
import { INT4_MAX, type Limits, PACE_RE } from "./career_apply.ts";
import { type EmployerAnswer, employerQuestion, type Pick, queueWants, screenPicks, type WantStore } from "./career_apply_want.ts";
import type { AppRow } from "./career_apply_status.ts";
import { type FetchFeed, type PostingsDb, searchWords } from "./career_ingest.ts";
import { careerAskCanon } from "./career_ask_canon.ts";
import { applyText, linkAsk, type LinkAsk, linksAsk, possessiveAsk, postingForLink, postingsForRole } from "./career_apply_link.ts";
import { sameCompany, type TrackedApp } from "./career_mail.ts";
import { fitOf, scoringProfileFor } from "./career_search.ts";
import { refusesSponsorship, sameEmployerName } from "./posting_constraints.ts";
import { US_CITIES } from "./posting_place.ts";
import { actShaped, applyClauseOf, applyMention, cancelOf, crisisOf, employerDistance, hedgeOf, nearEmployer, pauseOf, statementShaped, tidyWords } from "./career_ask_shape.ts";
import { namedCanon } from "./career_named_canon.ts";
import { exclusionsOf, type MassRead, readMassAsk, restateOf, titleInFamilies } from "./career_messy_ask.ts";
// FEATURE 1 (2026-10-25): positions in the list, the listed postings checked on file, no resume on file, the server
// prepare asked for the rows queued, and the coverage line (career_apply_from_chat.ts).
import { contentOf, type GateResult, gateSummary } from "./career_apply_gate.ts";
import { checkListed, coverageLine, NO_RESUME_NEXT, NO_RESUME_REASON, NO_RESUME_WAIT, positionsOf, type PrepareKick, prepareSentence } from "./career_apply_from_chat.ts";


export const APPLY_QUEUE_INTENT = "career_apply_queue";
const CO = "([A-Z][A-Za-z0-9&.'’-]*(?:\\s+(?:[A-Z][A-Za-z0-9&.'’-]*|\\d+|of|and|&))*)";
const QUESTION = /^\s*(how|what|where|when|should|can|could|would|do|does|did|is|are|am|why|which)\b/i;
const GENERIC_EMPLOYER = /^(?:jobs?|roles?|positions?|internships?|openings?|postings?|work|me|us|them|it|this|that|some|any|all|every\w*|any\w*|more|a few|lots|companies|employers)\b/i;
const BATCH = /\b(these|those|them|all of|the ones|each of|every|\d+\s+(roles?|jobs?|postings?|internships?|positions?))\b/i;

// The ask: a role at a named employer, or a named employer alone. Questions ("how do I apply to X?") and batch shapes
// are never this ask.
// R9: the ask is read as people text it (career_ask_canon.ts: typos, filler, emoji, "can you apply to X!"), the same reading
// the handler gives the turn, so this predicate and the turn that answers never disagree.
export function applyAsk(message: string): { company: string; role: string | null } | null {
  const raw = applyText(careerAskCanon(message) ?? message);
  if (raw === null || !/\bapply\b/i.test(raw) || QUESTION.test(raw) || BATCH.test(raw)) return null;
  let m = raw.match(new RegExp(`\\bapply\\s+(?:me\\s+)?(?:to|for)\\s+(?:the\\s+|that\\s+|this\\s+)?(.+?)\\s+(?:role|position|job|internship|opening)\\s+at\\s+${CO}\\s*[.!]?\\s*$`, "i"));
  if (m) return { role: m[1].trim(), company: m[2].trim() };
  m = raw.match(new RegExp(`\\bapply\\s+(?:me\\s+)?(?:to|at|for)\\s+${CO}\\s*[.!]?\\s*$`, "i"));
  // KNOWN GAPS (2026-10-30, #317): the employer grammar is case-blind, so "apply to jobs for me" named the employer "jobs for
  // me". A name that opens with a job word, a pronoun or a quantity names no employer.
  if (m && GENERIC_EMPLOYER.test(m[1].trim())) return null;
  if (m) return { role: null, company: m[1].trim() };
  return null;
}

// R9-G (e2e E08): two or more named roles in one apply ask ("apply to the Data Science Intern role at Kite and the Data
// Analyst Intern role at Plaid"): each "<role> role at <Company>" the single ask reads, split where one company's name ends
// and ", " / " and " starts the next. Every part must read as a single ask, or this is not the ask (nothing is guessed).
const NAMED_SPLIT = /(?<=\bat\s+[A-Z][A-Za-z0-9&.'’-]*(?:\s+(?:[A-Z][A-Za-z0-9&.'’-]*|\d+))*)\s*(?:,\s*and\s+|,\s*|\s+and\s+)(?=(?:the\s+|that\s+)?\S)/;
export function namedAsks(message: string): { company: string; role: string | null }[] | null {
  const raw = applyText(message);
  if (raw === null || !/\bapply\b/i.test(raw) || QUESTION.test(raw)) return null;
  const m = raw.match(/^(.*?\bapply\s+(?:me\s+)?(?:to|for)\s+)(.+)$/i);
  if (!m) return null;
  const parts = m[2].split(new RegExp(NAMED_SPLIT.source, "g"));
  if (parts.length < 2) return null;
  const asks = parts.map((p) => applyAsk(`apply to ${p.trim().replace(/^(?:the|that)\s+/i, "the ")}`));
  if (asks.some((a) => !a || !a.role)) return null;
  const keys = new Set(asks.map((a) => `${lower(a!.company)}|${lower(a!.role)}`));
  return keys.size === asks.length ? asks as { company: string; role: string }[] : null;
}

// The batch ask: the listed postings (all, the first N, the Nth, or N of them). Questions, past tense and a named employer
// ("apply to the analyst role at Acme": the single ask's) are never this ask.
// D-MS-2 (2026-10-27): "all" may carry a filter over the listed postings ("apply to all remote ones", "apply to every
// SWE intern role you found"): only the listed postings that match it are queued, as one batch.
export type ListFilter = { remote: boolean; words: string[]; said: string };
// MASS APPLY (owner, 2026-11-01): "apply to the top 10 frontend internships in Chicago" names what to search for in the same
// message (`what`): the role words, read against the title, and the place, read against the location. Without `what`,
// "the top N" is the thread's last list, as before.
// R13 (E50): `sponsor` is "that sponsor" / "with visa sponsorship": a posting whose own text refuses sponsorship is left out by
// name (posting_constraints.ts refusesSponsorship); one that says nothing stays. `unread` is a clause after the place this
// reader does not understand ("in Chicago that pay well"): the turn asks instead of searching a place called that.
export interface ManyWhat { role: string; words: string[]; place: string | null; company?: string | null; sponsor?: true; unread?: string; exclude?: string[] }
// MASS APPLY END TO END (2026-11-04): `good` is "apply to the good ones": the listed postings their confirmed facts fit
// (fit bucket Match or Safety, not knocked out), never a guess when their facts can't rank them.
export type ManyAsk = { kind: "all"; filter?: ListFilter; good?: true; what?: ManyWhat; search?: ManyWhat; listExclude?: string[]; unreadList?: string } | { kind: "first"; n: number; what?: ManyWhat } | { kind: "nth"; i: number } | { kind: "pick"; is: number[] };
// Short forms a person types for a role family, read against the listed titles.
const ROLE_ALIASES: Record<string, string[]> = {
  swe: ["software engineer", "software engineering", "software developer", "swe"],
  sde: ["software development engineer", "software engineer", "sde"],
  dev: ["developer", "engineer"],
  eng: ["engineer", "engineering"],
  pm: ["product manager", "program manager", "pm"],
  apm: ["associate product manager", "apm", "product manager"],
  ds: ["data scientist", "data science"],
  ml: ["machine learning", "ml"],
  mle: ["machine learning engineer", "ml engineer", "mle"],
  fullstack: ["full stack", "full-stack", "fullstack"],
  ib: ["investment banking", "investment banker"],
  qa: ["quality assurance", "qa", "test engineer"],
  ai: ["ai", "artificial intelligence", "machine learning"],
  fe: ["frontend", "front end", "front-end"],
  // R9-G: a UI engineer or UI developer is a frontend engineering role by its title; "UI designer" is not (design, not code).
  frontend: ["frontend", "front end", "front-end", "ui engineer", "ui engineering", "ui developer", "ui development"],
  be: ["backend", "back end", "back-end"],
  ux: ["ux", "user experience", "designer"],
  intern: ["intern", "internship", "co-op"],
  internship: ["intern", "internship", "co-op"],
  internships: ["intern", "internship", "co-op"],
  interns: ["intern", "internship", "co-op"],
};
// Short forms of places, read against the location (review of #366).
// Each is a pattern on the location; "dc" is the city (Washington, DC / D.C.), never Washington state (review of #366).
const DC = /\bwashington,?\s*d\.?\s?c\.?(?![a-z])|(?:^|[\s,(])d\.?\s?c\.?(?![a-z])/i;
const PLACE_ALIASES: Record<string, RegExp> = {
  nyc: /\bnew york\b|\bnyc\b/i, "new york": /\bnew york\b|\bnyc\b/i, "new york city": /\bnew york\b|\bnyc\b/i, sf: /\bsan francisco\b|\bbay area\b/i, "san francisco": /\bsan francisco\b|\bbay area\b/i,
  "bay area": /\bbay area\b|\bsan francisco\b/i, la: /\blos angeles\b/i, "los angeles": /\blos angeles\b/i, dc: DC, "washington dc": DC, "washington d.c.": DC, "d.c.": DC, "washington d c": DC, "d c": DC,
};
// US states, by name and postal code, as places (review of #366): a state matches its name in the location (never "Washington,
// DC" for Washington) or its code after a comma ("Seattle, WA").
const STATES: Record<string, string> = { alabama: "AL", alaska: "AK", arizona: "AZ", arkansas: "AR", california: "CA", colorado: "CO", connecticut: "CT",
  delaware: "DE", florida: "FL", georgia: "GA", hawaii: "HI", idaho: "ID", illinois: "IL", indiana: "IN", iowa: "IA", kansas: "KS", kentucky: "KY",
  louisiana: "LA", maine: "ME", maryland: "MD", massachusetts: "MA", michigan: "MI", minnesota: "MN", mississippi: "MS", missouri: "MO", montana: "MT",
  nebraska: "NE", nevada: "NV", "new hampshire": "NH", "new jersey": "NJ", "new mexico": "NM", "new york state": "NY", "north carolina": "NC",
  "north dakota": "ND", ohio: "OH", oklahoma: "OK", oregon: "OR", pennsylvania: "PA", "rhode island": "RI", "south carolina": "SC", "south dakota": "SD",
  tennessee: "TN", texas: "TX", utah: "UT", vermont: "VT", virginia: "VA", washington: "WA", "west virginia": "WV", wisconsin: "WI", wyoming: "WY" };
// Codes that are also common words or city short forms are read as states only spelled out ("in", "or", "me", "la" is Los Angeles).
const STATE_CODES = new Map(Object.entries(STATES).filter(([, c]) => !["IN", "OR", "ME", "LA", "OK", "HI", "DE", "ID", "MA", "PA", "OH", "AL"].includes(c)).map(([n, c]) => [c.toLowerCase(), n]));
const employerKey = (s: unknown) => lower(s).replace(/\b(?:inc|llc|ltd|corp|corporation|co|company|plc|gmbh)\b/g, "").replace(/\s+/g, " ").trim();
// The spelled-out names a place is searched by.
const PLACE_TERMS: Record<string, string[]> = { nyc: ["new york", "nyc"], "new york": ["new york", "nyc"], "new york city": ["new york", "nyc"], sf: ["san francisco", "bay area"],
  "san francisco": ["san francisco", "bay area"], "bay area": ["bay area", "san francisco"], la: ["los angeles"], "los angeles": ["los angeles"],
  dc: ["washington dc", "washington d.c."], "washington dc": ["washington dc", "washington d.c."], "washington d.c.": ["washington dc", "washington d.c."], "d.c.": ["washington dc", "washington d.c."] };
function placeTermsOf(raw: string): string[] {
  const place = placeKey(raw);
  if (PLACE_TERMS[place]) return PLACE_TERMS[place];
  const name = STATES[place] ? place : STATE_CODES.get(place) ?? null;
  return name ? [name.replace(/ state$/, ""), STATES[name].toLowerCase()] : [raw];
}
const placeKey = (p: string) => p.replace(/\./g, "").replace(/,/g, " ").replace(/\s+/g, " ").trim();
function placePattern(raw: string): RegExp | null {
  const place = placeKey(raw);
  if (PLACE_ALIASES[place]) return PLACE_ALIASES[place];
  const name = STATES[place] ? place : STATE_CODES.get(place) ?? null;
  if (!name) return null;
  const code = STATES[name], esc = name.replace(/ state$/, "").replace(/ /g, "\\s+");
  const named = new RegExp(`\\b${esc}\\b${name === "washington" ? "(?!,?\\s*d\\.?\\s?c\\b)" : ""}|,\\s*${code}\\b`, "i");
  return named;
}
const FILTER_NOISE = new Set(["the", "of", "a", "an", "my", "those", "these", "them", "that", "you", "i", "just", "jobs", "job", "roles", "role", "ones", "one", "postings", "posting", "positions", "position", "openings", "opening", "listings", "listing", "remaining", "other"]);
// The words of an "all <words> ones" / "every <words> role you found" ask, or null when it is not that shape. "remote" is
// read against the posting's location (and title); every other word against the title.
export function listFilterOf(after: string): ListFilter | null {
  const m = /^(?:all(?:\s+of)?(?:\s+the)?|every(?:\s+one\s+of\s+the)?|each(?:\s+of\s+the)?)\s+(.+?)\s+(?:ones?|roles?|jobs?|postings?|positions?|internships?|openings?|listings?)(?:\s+(?:you(?:'ve| have)?\s+(?:just\s+)?(?:found|listed|showed|shown|sent|gave)(?:\s+me)?|(?:on|from)\s+(?:the|that|your)\s+list|there|here|above))?(?:\s+please)?$/.exec(after);
  if (!m) return null;
  const raw = m[1].toLowerCase().replace(/[^a-z0-9+#/ -]/g, " ").split(/\s+/).filter((w) => w && !FILTER_NOISE.has(w));
  // "every remote internship": the noun itself is the filter word.
  if (/\binternships?\b/.test(after) && !raw.some((w) => /^intern/.test(w))) raw.push("intern");
  if (!raw.length) return null;
  const remote = raw.includes("remote");
  return { remote, words: raw.filter((w) => w !== "remote"), said: m[1].trim() };
}
const titleHas = (title: string, w: string) => {
  const t = ` ${lower(title)} `;
  return (ROLE_ALIASES[w] ?? [w]).some((a) => t.includes(` ${lower(a)} `) || t.includes(` ${lower(a)}s `));
};
export function matchesFilter(e: { title?: string | null; location?: string | null }, f: ListFilter): boolean {
  if (f.remote && !/\bremote\b/i.test(`${e.location ?? ""} ${e.title ?? ""}`)) return false;
  return f.words.every((w) => titleHas(String(e.title ?? ""), w));
}
const WORD_N: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const ORD: Record<string, number> = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5 };
const numOf = (w: string) => /^\d+$/.test(w) ? Number(w) : WORD_N[w.toLowerCase()];
const WHAT_NOISE = new Set([...FILTER_NOISE, "for", "me", "please", "now", "open", "new", "available", "listed", "on", "file", "instead", "that", "which",
  "fit", "fits", "match", "matches", "matching", "this", "best", "good", "right", "you", "found", "showed", "show", "then", "too", "also", "here"]);
// The role and place of "top N <role> in <place>", or null when the words after the count name no role ("of them", "").
export function manyWhatOf(rest: string): ManyWhat | null {
  const r = String(rest ?? "").toLowerCase().replace(/[!?]+$/, "").replace(/(?<![a-z]\.[a-z])\.$/, "").trim();
  if (!r || /^(?:of\s+)?(?:them|these|those|ones?|on the list|from the list|you (?:found|listed|showed))\b/.test(r)) return null;
  // A search names what it is for: a role noun ("internships", "jobs", "roles", ...) must be in it.
  // Any word left after the count that is not filler is a search (review of #366): "top 5 swe in la" searches; a count with
  // only filler ("top 3 for me", "top 3 instead") is the thread's list. It never queues from the list with words dropped.
  // "at <company>" (review of #366): a company filter, anywhere after the role ("swe internships at google in nyc").
  let rr = r, company: string | null = null, sponsor = false;
  // R13 (E50): the sponsorship clause, wherever it stands ("data analyst roles in chicago that sponsor", "roles that sponsor
  // visas in chicago", "roles with visa sponsorship"): a limit on the postings, never role or place words.
  const sm = SPONSOR_CLAUSE.exec(rr);
  if (sm) { sponsor = true; rr = `${rr.slice(0, sm.index)}${rr.slice(sm.index + sm[0].length)}`.replace(/\s+/g, " ").trim(); }
  const cm = /\s+at\s+([a-z0-9&.' -]{2,40}?)(?=\s+(?:in|near|around|based in)\s|$)/.exec(` ${rr}`);
  if (cm) { company = cm[1].trim(); rr = ` ${rr}`.replace(cm[0], "").trim(); }
  // The place: after in/near/around (or the whole ask: "top 5 in washington state"); "area", "metro", "region", "state" dropped
  // ("dc area" is dc; "washington state" is the state), never read as role words.
  // "<City>, <ST>" keeps its comma; "in or near <place>" / "in or around <place>" are one preposition (review of #366).
  rr = rr.replace(/(?:^|\s+)(?:(?:please|asap|now|today|quickly|thanks|thank you)\s*)+$/, "").trim();
  if (!rr && !company) return null;
  // A prepositional phrase anywhere: first, after the role, or alone ("in or near chicago").
  const PREP = "(?:in\\s+or\\s+near|in\\s+or\\s+around|based\\s+in|in|near|around|within)";
  const pm = new RegExp(`^${PREP}\\s+(?:the\\s+)?([a-z][a-z .,'-]{1,40})$`).exec(rr)?.slice(0, 2).reduce((m: any, x: string, i: number) => (i === 1 ? [m[0], "", x] : [x]), [] as any) as RegExpExecArray | null
    ?? new RegExp(`^(.*?)\\s+${PREP}\\s+(?:the\\s+)?([a-z][a-z .,'-]{1,40})$`).exec(rr);
  const role = (pm ? pm[1] ?? "" : rr).trim();
  let place = pm ? pm[2].trim().replace(/\s+(?:area|metro(?:politan)?(?:\s+area)?|region)$/, "") : null;
  if (place === "bay") place = "bay area";
  if (place && / state$/.test(place) && STATES[place.replace(/ state$/, "")]) place = place.replace(/ state$/, "");
  const all = role.replace(/[^a-z0-9+#/ -]/g, " ").split(/\s+/).filter((w) => w && !WHAT_NOISE.has(w));
  // "remote" is where, not what.
  const words = all.filter((w) => w !== "remote");
  // A place or a company alone is a search too: any role there, ranked by fit (review of #366).
  if (!words.length && !company && !(place || all.includes("remote"))) return null;
  // R13 (E50): a clause left after the place ("chicago that pay well", "chicago with good benefits") is not part of the place.
  const tail = place ? PLACE_TAIL.exec(place) : null;
  if (tail && place) place = place.slice(0, tail.index).replace(/[\s,;]+$/, "").trim();
  return { role: role.replace(/\bremote\s+/, ""), words, place: place ?? (all.includes("remote") ? "remote" : null), ...(company ? { company } : {}), ...(sponsor ? { sponsor: true as const } : {}), ...(tail ? { unread: tail[0].trim() } : {}) };
}
// A posting's own refusal of sponsorship: posting_constraints.ts's reading, plus a citizenship requirement ("Must be a US
// citizen") and a "Sponsorship: No" line (review of #890). SPONSOR_MENTION: the posting says anything about it at all.
const SPONSOR_REFUSAL_MORE = /\b(?:must|required\s+to|need\s+to)\s+be\s+(?:an?\s+)?(?:u\.?\s?s\.?|united\s+states|american)\s+citizen|\b(?:u\.?\s?s\.?|united\s+states)\s+citizens?\s+only\b|\b(?:u\.?\s?s\.?\s+)?citizenship\s+(?:is\s+)?required\b|\b(?:visa\s+)?sponsorship\s*:\s*(?:no|none|not\s+(?:available|offered|provided))\b/i;
export const refusesSponsor = (text: unknown) => refusesSponsorship(text) || SPONSOR_REFUSAL_MORE.test(String(text ?? ""));
const SPONSOR_MENTION = /\bsponsor\w*|\bvisas?\b|\bh-?1b\b|\bcitizen\w*|\bwork\s+authori[sz]ation\b/i;
const SPONSOR_CLAUSE = /\s*,?\s*(?:\b(?:that|which|who)\s+(?:will\s+|can\s+|do\s+|does\s+|would\s+)?(?:offer\s+|offers\s+|provide\s+|provides\s+)?(?:visa\s+)?sponsor(?:s|ship)?(?:\s+(?:visas?|h-?1bs?|work\s+visas?))?|\b(?:with|offering)\s+(?:visa\s+)?sponsorship(?:\s+available)?|\bsponsorship\s+available)\b/;
const PLACE_TAIL = /\s+(?:that|which|who|with|without|paying|but|except|excluding|skip(?:ping)?|not|where)\b.*$/;
// D-092 (owner, 2026-11-16) under D-NO-LIMITS: no per-message cap. One message queues every matching posting (MANY_MAX, the
// review of #366's 50, is removed); the batch still needs the exact yes (D-MS-1), each application bound to its payload hash.
// Not a command (review of #366): a hedge, a negation, a condition or a question about applying ("I wouldn't apply to the
// top 5 ...", "shouldn't I apply ...", "would you apply ...", "if I applied to ...") queues nothing.
const NOT_A_COMMAND = /\b(?:i|we)\s+(?:wouldn'?t|would\s+not|won'?t|will\s+not|shouldn'?t|should\s+not|don'?t|do\s+not|didn'?t|did\s+not|never)\b|\b(?:shouldn'?t|should|would)\s+(?:i|we|you)\b|\b(?:if|what\s+if|suppose|unless|whether)\s+(?:i|we|you)\b|\bwould\s+you\b/i;
// The postings on file that are what the person named: every role word in the title, the place in the location (or
// remote), passed to the search itself so a place is never cut by a nationwide newest-first limit. Ranked by fit from
// their confirmed facts when it can be computed (career_search.ts fitOf), else newest first, and the reply says which.
async function postingsFor(o: ApplyChatDeps, what: ManyWhat): Promise<{ list: ShortlistEntry[]; rankedBy: "fit" | "newest"; noSponsor: ShortlistEntry[]; skipped: ShortlistEntry[]; skipNone: string[]; silent: number; raw?: Map<string, any> }> {
  const place = what.place ? lower(what.place) : null;
  // "intern", "internship(s)", "co-op" are read against the title below (the alias table): the search's stemmer keeps
  // "internship" and "intern" apart, so they are not search words; the other role words and the place are.
  // A short form ("swe", "nyc") is never a search word (titles and places spell it out); it is read through its aliases below.
  const roleWords = what.words.filter((w) => !ROLE_ALIASES[w]);
  const placeMatch = place && place !== "remote" ? placePattern(place) : null;
  // The place goes into the search itself, by every spelled-out name it has (review of #366): one search per name, merged,
  // so a named place is never cut by newer postings elsewhere ("nyc" searches "new york" and "nyc"; "texas" "texas" and "tx").
  const placeTerms = !place ? [""] : place === "remote" ? ["remote"] : placeTermsOf(place);
  const base = [...roleWords, ...(what.company ? [employerKey(what.company)] : [])];
  const seenIds = new Set<string>(), hits: any[] = [];
  for (const term of placeTerms) {
    for (const p of await o.postings.search(searchWords([...base, term].join(" ")), 1000)) {
      const id = String(p?.job_id ?? "");
      if (!seenIds.has(id)) { seenIds.add(id); hits.push(p); }
    }
  }
  hits.sort((a, b) => String(b?.first_seen_at ?? "").localeCompare(String(a?.first_seen_at ?? "")));
  const seen = new Set<string>();
  let matched = hits
    .filter((p) => p && !p.closed_at && what.words.every((w) => titleHas(String(p?.title ?? ""), w)))
    .filter((p) => !place || (place === "remote" ? /\bremote\b/i.test(`${p?.location ?? ""} ${p?.title ?? ""}`) : (placeMatch ? placeMatch.test(String(p?.location ?? "")) : lower(p?.location).includes(place))))
    // Exactly that employer: the name, cased and suffixed any way ("Google", "Google LLC"), never a longer name ("Google DeepMind").
    .filter((p) => !what.company || employerKey(p?.company) === employerKey(what.company))
    // The same role at the same company and place, posted twice, is one application (review of #366).
    .filter((p) => { const k = `${lower(p?.company)}|${lower(p?.title)}|${lower(p?.location)}`; if (seen.has(k)) return false; seen.add(k); return true; });
  // R13 (E50): "that sponsor": a posting whose own text refuses sponsorship is left out (and named by the turn); silence stays.
  const entry = (p: any): ShortlistEntry => ({ id: p.job_id ?? null, title: p.title ?? null, company: p.company ?? null, location: p.location ?? null, url: p.url ?? null });
  const noSponsor = what.sponsor ? matched.filter((p) => refusesSponsor(`${p?.title ?? ""} ${p?.description ?? ""}`)) : [];
  if (noSponsor.length) { const out = new Set(noSponsor); matched = matched.filter((p) => !out.has(p)); }
  // R13 (MA04): "but skip Stripe": that employer's postings are left out by name; a name none of the matches is at is said so.
  const skip = what.exclude ?? [], skippedP = matched.filter((p) => skip.some((n) => sameEmployerName(p?.company, n)));
  const skipNone = skip.filter((n) => !matched.some((p) => sameEmployerName(p?.company, n)));
  if (skippedP.length) { const out = new Set(skippedP); matched = matched.filter((p) => !out.has(p)); }
  let rankedBy: "fit" | "newest" = "newest";
  let ordered = matched;
  try {
    const sp = scoringProfileFor({ facts: o.facts ?? [] });
    if (sp) {
      const scored = matched.map((p, i) => ({ p, i, f: fitOf(p, sp) }));
      // A posting the fit excludes (a knockout) ranks after every other, whatever its score; then by score; then newest.
      const rank = (x: { f: { excluded: boolean; score: number | null } }) => x.f.excluded ? -Infinity : (x.f.score ?? -1);
      scored.sort((a, b) => (rank(b) - rank(a)) || a.i - b.i);
      ordered = scored.map((x) => x.p);
      rankedBy = "fit";
    }
  } catch { /* fit unknown: newest first, and said so */ }
  const silent = what.sponsor ? ordered.filter((p) => !SPONSOR_MENTION.test(String(p?.description ?? ""))).length : 0;
  return { rankedBy, list: ordered.map(entry), noSponsor: noSponsor.map(entry), skipped: skippedP.map(entry), skipNone, silent, raw: new Map(hits.map((p) => [String(p?.job_id ?? ""), p])) };
}
// "the top N ..." is the batch ask's even with "at <Company>" in it (a company filter, review of #366).
const TOP_N = /\b(?:top|first|best)\s+(?:\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten)\b/i;
// R9-G (e2e E06): "find frontend internships in Chicago and apply to all of them": the search and the batch in one message.
// "them" is what that search finds, so it is searched here exactly as "apply to the top N <role> in <place>" is (postingsFor:
// every role word in the title, the place in the location), and every match is the batch (D-092: no per-message cap).
const FIND_THEN_ALL = /^(?:(?:can you|could you|please|pls)\s+)?(?:find|search(?:\s+for)?|look\s+(?:for|up)|get)\s+(?:me\s+)?(.+?)\s*(?:,\s*)?(?:\band\s+|\bthen\s+|,\s*)(?:then\s+)?apply(?:\s+me)?\s+(?:to|for)\s+(?:all(?:\s+of)?\s+(?:them|those|these|the\s+ones\s+you\s+find)|them\s+all|each(?:\s+one)?\s+of\s+them|every\s+one(?:\s+of\s+them)?|all|them)(?:\s+please)?\s*[.!]?$/i;
// R13 (task eval T02/T03/T38/T40): "find data analyst jobs in Chicago and apply to the top one", "search for backend new grad
// roles in Austin and apply to the first 2": the search and its first N in one message. Before, the discovery reader took
// "one" into the role ("data analyst one") and nothing was queued.
const FIND_THEN_TOP = /^(?:(?:can you|could you|please|pls)\s+)?(?:find|search(?:\s+for)?|look\s+(?:for|up)|get)\s+(?:me\s+)?(.+?)\s*(?:,\s*)?(?:\band\s+|\bthen\s+|,\s*)(?:then\s+)?apply(?:\s+me)?\s+(?:to|for)\s+(?:the\s+)?(?:top|first|best)\s+(\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten)(?:\s+(?:ones?|of\s+them|roles?|jobs?|postings?|internships?))?(?:\s+please)?\s*[.!]?$/i;
export function findThenTopAsk(message: string): { n: number; what: ManyWhat } | null {
  const t = String(message ?? "").trim();
  if (NOT_A_COMMAND.test(t) || QUESTION.test(t) || /\bapplied\b/i.test(t)) return null;
  const m = FIND_THEN_TOP.exec(t);
  const what = m ? manyWhatOf(m[1]) : null;
  return m && what && what.words.length ? { n: numOf(m[2].toLowerCase()), what } : null;
}
export function findThenApplyAsk(message: string): ManyWhat | null {
  const t = String(message ?? "").trim();
  if (NOT_A_COMMAND.test(t) || QUESTION.test(t) || /\bapplied\b/i.test(t)) return null;
  const m = FIND_THEN_ALL.exec(t);
  return m ? manyWhatOf(m[1]) : null;
}
const LIST_REFERENT = /^(?:(?:from|on|of|in)\s+(?:that|the|this|my|your|our)\s+(?:short\s*)?list(?:\s+(?:you|we)\s+(?:just\s+)?(?:made|found|listed|showed|sent|agreed(?:\s+on)?)(?:\s+me)?)?|(?:you|we)\s+(?:just\s+)?(?:found|listed|showed|sent)(?:\s+me)?)\b/;
// The same referent anywhere after the role words ("data roles from the list you showed", "jobs on that list").
const IN_LIST_REFERENT = /\b(?:from|on|of|in)\s+(?:that|the|this|my|your|our)\s+(?:short\s*)?list\b|\b(?:you|we)\s+(?:just\s+)?(?:found|listed|showed|sent)(?:\s+me)?\b/;
// R13 (rubric MA04/MA06/MA14, E50): the search an "all/every <role> [in <place>][, but skip <Company>]" ask names, read on the
// person's own words, or null when it names no role or points at a shown list ("you found", "on that list", "these").
// Fail closed (architect rulings on ag/ma-03, rv-ma5 to rv-ma8): every clause is read whole or the search carries `unread` and
// the turn asks. An employer to skip is only a trailing "skip / except / excluding / not at <Name>[ and <Name>]" with
// capitalized names; any other exclusion word anywhere in the message, "that I qualify for" (qualify never queues), more
// than one place, or a place that is not remote, a US state or a known US city is unread.
const ALL_HEAD = /^(?:all(?:\s+of)?(?:\s+the)?|every(?:\s+single)?|each(?:\s+of\s+the)?)\s+(.+)$/i;
const ALL_REFERENT = /^(?:of\s+)?(?:them|these|those|ones?|both)\b|\b(?:you(?:'ve| have)?\s+(?:just\s+)?(?:found|listed|showed|shown|sent|gave)|(?:on|from|in)\s+(?:the|that|this|your|my)\s+(?:short\s*)?list)\b|\b(?:there|here|above)\s*$/i;
const ALL_SKIP = /\s*,?\s*(?:but\s+|and\s+)?(?:skip(?:ping)?|except(?:\s+for)?|excluding|exclude|not\s+at|other\s+than|leave\s+out)\s+(?:the\s+ones?\s+at\s+|anything\s+at\s+|at\s+)?(.+?)\s*[.!]?\s*$/i;
const SKIP_NAMES = /^[A-Z][\w&.'’-]*(?:\s+[A-Z][\w&.'’-]*)*(?:\s*(?:,|\band\b|\bor\b)\s*[A-Z][\w&.'’-]*(?:\s+[A-Z][\w&.'’-]*)*)*$/;
const ALL_QUALIFY = /\b(?:qualify|qualified|eligible|i\s+(?:fit|match)|(?:fits?|match(?:es)?|suits?)\s+me|good\s+fit)\b/i;
const EXCLUSION_WORD = /\b(?:skip(?:ping)?|except|excluding|exclude|not|without|other\s+than|leave\s+(?:out|off)|but|avoid|no|never|don'?t|do\s+not|doesn'?t|won'?t|instead\s+of|besides|minus)\b|n['’]t\b/i;
export function allSearchOf(message: string, raw: string | null): ManyWhat | null {
  const cased = String(raw ?? "").replace(/[.!]+\s*$/, "").trim();
  const afterCased = /\bapply\b(?:\s+me)?(?:\s+(?:to|for))?\s+(.*)$/i.exec(cased)?.[1];
  if (!afterCased) return null;
  const head = ALL_HEAD.exec(afterCased);
  if (!head || ALL_REFERENT.test(head[1])) return null;
  let rest = head[1].replace(/\s+(?:that|which)(?:'s|’s|\s+is|\s+are|'re|’re)\s+(?:fully\s+)?remote\b/i, " remote"), unread: string | undefined, exclude: string[] | undefined;
  const sk = ALL_SKIP.exec(rest);
  if (sk) {
    if (SKIP_NAMES.test(sk[1].trim())) exclude = sk[1].split(/\s*(?:,|\band\b|\bor\b)\s*/).map((x) => x.trim()).filter(Boolean);
    else unread = sk[0].trim().replace(/^,\s*/, "");
    rest = rest.slice(0, sk.index);
  }
  const q = ALL_QUALIFY.exec(rest);
  if (q && !unread) unread = rest.slice(Math.max(0, rest.lastIndexOf(" ", Math.max(0, q.index - 2)) + 1)).trim();
  if (q) rest = rest.slice(0, q.index).replace(/\s+(?:that|which|who)(?:\s+i)?\s*$/i, "");
  // Any other exclusion word in the whole message (before "apply" too) is a clause this reader did not read.
  const left = String(message ?? "").replace(sk?.[0] ?? "\u0000", " ");
  const ew = EXCLUSION_WORD.exec(left.replace(/\bnot\s+a\s+(?:bot|robot)\b/gi, ""));
  if (ew && !unread) unread = left.slice(ew.index).trim().slice(0, 80);
  // A relative clause the reader does not know ("that I'd get", "which pay well") or a pay floor ("above 150k") is unread,
  // never turned into role words (review of #890); the sponsorship clause is manyWhatOf's own.
  if (!unread) {
    const bare = rest.replace(SPONSOR_CLAUSE, " ");
    const rel = /\s(?:that|which|who|where)\b.*$/i.exec(bare), pay = /\b(?:above|over|under|below|at\s+least|paying|pays?|salary|minimum|\$\s?\d[\d,.]*k?|\d+\s?k)\b.*$/i.exec(bare);
    const cut = rel && !/^\s(?:that|which)(?:'s|’s|\s+is|\s+are)?\s+remote\b/i.test(rel[0]) ? rel : pay;
    if (cut) { unread = cut[0].trim(); const at = rest.toLowerCase().indexOf(cut[0].trim().toLowerCase()); if (at > 0) rest = rest.slice(0, at); }
  }
  const what = manyWhatOf(rest.trim());
  if (!what || !what.words.length) return unread ? { role: "", words: [], place: null, unread } : null;
  if (!unread && what.place && what.place !== "remote") {
    const pl = placeKey(what.place);
    if (/,|\bor\b|\band\b/.test(what.place) && !/^[a-z .'-]+,\s*[a-z]{2}$/.test(what.place)) unread = `in ${what.place}`;
    else if (!(placePattern(pl) || US_CITIES.has(pl) || US_CITIES.has(pl.replace(/\s+[a-z]{2}$/, "")))) unread = `in ${what.place}`;
  }
  const role = what.role.replace(/\s+(?:roles?|jobs?|positions?|postings?|openings?)$/i, "");
  return { ...what, role, ...(exclude?.length ? { exclude } : {}), ...(unread || what.unread ? { unread: what.unread ?? unread } : {}) };
}
export function applyManyAsk(message: string): ManyAsk | null {
  { const what = findThenApplyAsk(message); if (what) return { kind: "all", what }; }
  { const top = findThenTopAsk(message); if (top) return { kind: "first", n: top.n, what: top.what }; }
  if (NOT_A_COMMAND.test(String(message ?? ""))) return null;
  const raw = applyText(message);
  if (raw === null || !/\bapply\b/i.test(raw) || QUESTION.test(raw) || /\bapplied\b/i.test(raw) || (/\bat\s+[A-Z]/.test(raw) && !TOP_N.test(raw))) return null;
  const t = raw.toLowerCase().replace(/[.!]+$/, "").replace(/\s+/g, " ");
  const after = t.match(/\bapply\b(?:\s+me)?(?:\s+(?:to|for))?\s+(.*)$/)?.[1];
  if (after === undefined) return null;
  let m = after.match(/^(?:the\s+)?(first|second|third|fourth|fifth)\s+one\b/);
  if (m) return { kind: "nth", i: ORD[m[1]] };
  m = after.match(/^(?:the\s+)?(?:top|first|best)\s+(\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten)\b\s*(.*)$/);
  // WO-G (fix 12): "the top three from that list" names the numbered shortlist this thread showed, never a search for a role
  // called "from that list": the referent words are dropped before anything is read as a role.
  // R13: a second ask after the count (", and tell my references ...") is never read as the role to search for.
  if (m && /^\s*(?:,|;|\band\b|\bthen\b|\balso\b)/.test(m[2])) return null;
  // R13 (review of #890 follow-up): "the top 3 of them except google": words after the list referent are never dropped. They
  // are not a search either: the turn says them back and queues nothing (messyManyTurn reads the exclusion first).
  if (m && /^(?:of\s+)?(?:them|these|those|em)\b/.test(m[2].trim())) {
    const tail = m[2].trim().replace(/^(?:of\s+)?(?:them|these|those|em)\b/, "").replace(/^[\s,]+/, "").replace(/\s*(?:please|now|thanks|thank you)$/, "").trim();
    return tail ? { kind: "all", unreadList: tail } : { kind: "first", n: numOf(m[1]) };
  }
  if (m) { const what = manyWhatOf(m[2].replace(LIST_REFERENT, "").trim()); return what ? { kind: "first", n: numOf(m[1]), what } : { kind: "first", n: numOf(m[1]) }; }
  // A bare count of the listed postings ("3 roles", "2 of them"). A count with a role family in it ("15 software
  // engineering intern roles") is the broad ask, the batch delegation's (career_batch_apply), never this turn's.
  m = after.match(/^(?:all\s+)?(\d{1,3}|two|three|four|five|six|seven|eight|nine|ten)\s+(?:roles?|jobs?|postings?|positions?|internships?|openings?|of (?:them|these|those))\b/);
  if (m) {
    // R13 (review of #890 follow-up): "all 8 of them except google", "3 of them except google": the rest of the message is never
    // dropped; said back, nothing queued here (messyManyTurn reads the exclusion before this turn).
    const tail = after.slice(m[0].length).replace(/^[\s,]+/, "").replace(/\s*(?:please|now|thanks|thank you)$/, "").trim();
    if (tail && /\bof (?:them|these|those)\b/.test(m[0])) return { kind: "all", unreadList: tail };
    return { kind: "first", n: numOf(m[1]) };
  }
  // D-092 (owner, 2026-11-16): a count with a role ("apply to 50 data roles", "apply to 15 software engineering intern roles
  // in Chicago") is the searched first-N ask, as "the top N <role>" is; before, it was the router's batch delegation
  // (career_batch_apply), which listed other roles and readied none (eval MA02).
  // Review of ma-02 (2026-11-17): a count that refers to what was already shown is never a search. "2 of the jobs on that
  // list" / "3 roles from the list you showed" are the shown list's first N, as "the top three from that list" is (the
  // referent words dropped, never read as a role); "3 more roles like these" / "5 more data roles" are not a new search for
  // "more" or "like" (null here: the "more like those" turn or the router reads them).
  m = after.match(/^(\d{1,4}|two|three|four|five|six|seven|eight|nine|ten)\s+(.+)$/);
  if (m && /\b(?:roles?|jobs?|postings?|positions?|internships?|openings?)\b/.test(m[2])) {
    const rest = m[2].replace(LIST_REFERENT, "").trim();
    if (/^of\s+(?:the|these|those|them|my|your)\b/.test(rest) || IN_LIST_REFERENT.test(rest)) return { kind: "first", n: numOf(m[1]) };
    if (/\bmore\b/.test(rest) || /\blike\s+(?:these|those|them|that|this|the\s+(?:last|ones))\b/.test(rest)) return null;
    const what = manyWhatOf(rest);
    if (what && what.words.length) return { kind: "first", n: numOf(m[1]), what };
  }
  // MASS APPLY END TO END: "the good ones", "the ones that fit me", "the best matches": the listed postings their confirmed
  // facts fit. "the best 3" is a count (above); this is the list, filtered by fit.
  if (/^(?:all\s+(?:of\s+)?)?the\s+(?:good|best|strong|strongest|great|right|better)\s+(?:ones?|matches|fits?|roles?|jobs?|postings?|picks?)(?:\s+(?:you (?:just )?(?:found|listed|showed)(?: me)?|for me|on (?:the|that) list|please))*$/.test(after)
    || /^(?:all\s+(?:of\s+)?)?the\s+ones?\s+(?:that|which|i'?m|i am|you think)\s+(?:fits?|matche?s?|(?:a\s+)?(?:good|strong)\s+(?:fit|match)(?:\s+for)?|(?:are\s+)?(?:good|best|right)(?:\s+for me)?|i (?:fit|match|qualify for))(?:\s+(?:me|well|best))?(?:\s+please)?$/.test(after)) return { kind: "all", good: true };
  // R13: what an "all/every <role> [in <place>]" ask names, searched by the turn when the thread has no list.
  const search = allSearchOf(String(message ?? ""), raw);
  // D-MS-2: "all remote ones", "every SWE intern role you found": the listed postings that match, as one batch.
  if (!/^(?:all\s+(?:of\s+)?)?(?:these|those|them|both)\b/.test(after)) {
    const filter = listFilterOf(after);
    if (filter) return { kind: "all", filter, ...(search ? { search } : {}) };
  }
  if (search) return { kind: "all", search };
  // Longest first, so "them all" is never "them" with "all" left over.
  const ref = /^(?:all\s+(?:of\s+)?)?(?:them all|these|those|them|both|each of (?:these|those|them)|every one of (?:these|those|them)|the ones (?:you )?(?:just )?listed|the list|all)\b/.exec(after);
  if (ref) {
    // R13 (review of #890): words after the list referent are never dropped. "all of them except the ones at google" leaves
    // those employers out of the list (each must be one the list names); anything else is said back and nothing is queued.
    const tail = after.slice(ref[0].length).replace(/^[\s,]+/, "").replace(/\s*(?:please|now|thanks|thank you)$/, "").trim();
    if (!tail) return { kind: "all" };
    const ex = /^(?:but\s+)?(?:except(?:\s+for)?|excluding|exclude|skip(?:ping)?|not|other\s+than|without|minus|besides)\s+(?:(?:the\s+)?(?:ones?|jobs?|roles?|postings?|one)\s+)?(?:at|from|with)?\s*([a-z0-9][a-z0-9&.' -]*?(?:\s*(?:,|\band\b|\bor\b)\s*[a-z0-9][a-z0-9&.' -]*?)*)$/.exec(tail);
    const names = ex ? ex[1].split(/\s*(?:,|\band\b|\bor\b)\s*/).map((x) => x.replace(/^(?:the\s+ones?\s+at|at|from)\s+/, "").trim()).filter(Boolean) : [];
    if (names.length && !names.some((n) => EXCLUSION_WORD.test(n) || /\b(?:remote|in|near|based)\b/.test(n))) return { kind: "all", listExclude: names };
    return { kind: "all", unreadList: tail };
  }
  // FEATURE 1: positions ("1 and 3", "#2", "the 2nd one", "the first and third").
  const is = positionsOf(after);
  if (is) return is.length === 1 ? { kind: "nth", i: is[0] } : { kind: "pick", is };
  return null;
}

const lower = (s: unknown) => String(s ?? "").toLowerCase().replace(/[’']/g, "").replace(/[^a-z0-9]+/g, " ").trim();
// What the queue recorded, as an application for the same-posting screen (D-MS-3: no employer rule): a row that was
// approved, went, may have gone, or was handed back to the person to finish counts; one that ended unsent does not.
// The queue's states that count as this posting applied to (or approved, or handed back to finish): the database's own
// career_apply_counted_states(), so a posting the database would refuse as the same posting is said so here first.
const COUNTED = new Set(["queued", "driving", "submitted_unconfirmed", "confirmed", "needs_user", "unknown_outcome"]);
export function trackedFromRows(rows: AppRow[]): TrackedApp[] {
  return rows.map((r) => ({ ref: r.id, company: r.company, role: r.title ?? undefined, url: r.url ?? undefined, applied_at: r.created_at, stage: COUNTED.has(r.state) ? "Submitted" : "Saved", source: "queue" as const }));
}

export interface ApplyChatDeps {
  message: string; userId: string; now: number;
  // R13 messy intent: what the person typed, when the handler routes by a plainer reading of it (said back before the batch).
  typed?: string;
  // R13 messy intent: the File of a fit ask's matches, each with what its posting asks for (code-built; absent, the chat lists them).
  // D-110 (2): made as the F-05 family's stored view (fitFileView) through FileService.createFamily; returns the File's link.
  roleFile?: (title: string, view: unknown) => Promise<string | null>;
  postings: { search(words: string[], limit: number): Promise<any[]> };
  wants: WantStore;
  apps: () => Promise<AppRow[]>;
  facts: any[];
  // The postings the thread last listed (the router's discovery.lastShortlist), for the batch ask.
  shortlist?: ShortlistEntry[] | null;
  // The person's own daily pace, if they set one (never a product number), read only once the turn is an apply ask. A
  // reader that throws is retried once; still failing, the turn queues nothing and says the pace could not be read.
  limits?: () => Promise<Limits | undefined>;
  tz?: string;
  // SERIAL-1491: the person's answers on this thread to "is X where you work now?" (the employer-ask store); absent, none.
  employerAnswers?: () => Promise<EmployerAnswer[]>;
  // FEATURE 1: a listed posting by its id on file (career_postings), to refuse a closed one or one not found; absent, the
  // list is taken as listed.
  posting?: ((id: string) => Promise<any | null>) | null;
  // FEATURE 1: whether a confirmed resume is on file to prepare from (null: unknown, decides nothing); absent, not asked.
  resumeOnFile?: () => Promise<boolean | null>;
  // FEATURE 1: ask the server's prepare for exactly the rows queued; absent, nothing is said about preparing.
  prepare?: (jobIds: string[]) => Promise<PrepareKick>;
  // FEATURE E2E: the posting a link names, read on demand from the ATS's public API and stored as the ingest stores it
  // (career_apply_link.ts); absent, a link is not this turn's.
  link?: { db: PostingsDb; fetchFeed: FetchFeed } | null;
  // FEATURE 1: whether a row queued here is prepared at once (the server prepare is configured: CAREER_PREPARE_AHEAD_URL
  // and its token). OWNER RULE (2026-10-26): no longer read for the resume check; "no resume on file" keeps every posting
  // out of the queue either way.
  prepareOn?: () => boolean;
  // R10 fix 12 (spec B.3, E.3 27): "the top three" from a list of two. The thread's last search, widened by one step (the
  // place's metro area), re-checked open on each posting's own page: up to `want` verified open roles not on the list, named
  // beside it and never queued. Absent or failing, none.
  nearby?: (want: number, listed: ShortlistEntry[]) => Promise<ShortlistEntry[]>;
}
// A posting held back by the possible-match question (SERIAL-1490): queued only when the person answers no.
export interface EmployerQuestion { job_id: string | null; url: string; company: string; title: string }
export interface ShortlistEntry { id?: string | null; title?: string | null; company?: string | null; location?: string | null; url?: string | null }
export type ApplyChatResult = {
  reply: string; status: "queued" | "already" | "none" | "which" | "refused" | "unreadable" | "pace_unknown" | "pace_unreadable" | "no_list" | "asking_employer" | "no_resume" | "resume_unreadable"; intent: typeof APPLY_QUEUE_INTENT;
  // FEATURE 1: how many of the postings asked for went into the queue, and whether the server prepare was asked to run.
  coverage?: { queued: number; total: number }; prepare?: PrepareKick;
  posting?: { job_id: string; company: string; title: string };
  // The batch ask: what went into the queue and what did not, each with its reason.
  queued?: { job_id: string; company: string; title: string }[]; refused?: { job_id: string | null; company: string; title: string; reason: string; said?: string }[];
  // SERIAL-1490/1491: the postings waiting on "is X where you work now?"; the handler keeps them on the reply so the next
  // yes or no answers exactly these (employerAnswerTurn).
  ask?: EmployerQuestion[];
  // The posting screen (career_apply_gate.ts): what was screened out and why, and the facts asked once.
  screen?: GateResult;
  // D-110 (4): the draft-only side asks of the same message (an outreach draft), for the handler's networking turn.
  side?: string[];
};

// SERIAL-1420 (b) / SERIAL-1430: the person's pace from the database, in its three states (career_apply_pace_state): none
// (daily null), set (daily n), unreadable (daily null and the stored value in `unreadable`). A lookup error is thrown,
// never read as "no pace": unknown is not no preference.
export function paceReader(admin: { rpc(name: string, args: Record<string, unknown>): PromiseLike<any> }, userId: string): () => Promise<Limits> {
  return async () => {
    let r: any;
    try { r = await admin.rpc("career_apply_pace_state", { p_user: userId }); }
    catch (e) { throw new Error(`pace lookup failed: ${String((e as Error)?.message ?? e)}`); }
    if (r?.error) throw new Error(`pace lookup failed: ${String(r.error.message ?? r.error)}`);
    const row = Array.isArray(r?.data) ? r.data[0] : r?.data;
    if (!row || typeof row !== "object") throw new Error("pace lookup failed: no row");
    if (row.state === "set") return { daily: Number(row.pace) };
    if (row.state === "unreadable") return { daily: null, unreadable: String(row.raw ?? "") };
    return { daily: null };
  };
}
// The pace, tried twice; `unknown` when both tries fail (the turn then queues nothing and says so).
export async function readPace(limits?: () => Promise<Limits | undefined>): Promise<{ limits?: Limits; unknown?: string }> {
  if (!limits) return {};
  let why = "";
  for (let i = 0; i < 2; i++) {
    try { return { limits: await limits() }; }
    catch (e) { why = String((e as Error)?.message ?? e); }
  }
  return { unknown: why };
}
const PACE_UNKNOWN = "I couldn't read your daily pace just now, so I don't know how many you want a day; nothing was queued. Ask again in a minute.";
const PACE_UNREADABLE = (raw: string) =>
  `Your saved daily pace could not be read (it says ${JSON.stringify(raw)}), so I don't know how many you want a day; nothing was queued. Say "set my daily pace to N" (a whole number) or "no daily pace", then ask again.`;
export const PACE_INTENT = "career_apply_pace";
const PACE_RULE = "a whole number from 1 to 2147483647, or \"no daily pace\"";

// SERIAL-1430 (b): the person sets or clears their pace in chat. Questions and other numbers are never this ask.
export function paceAsk(message: string): { pace: string | null } | null {
  const raw = String(message ?? "").trim();
  if (QUESTION.test(raw) || /\bapplied\b/i.test(raw)) return null;
  const t = raw.toLowerCase().replace(/[.!]+$/, "").replace(/\s+/g, " ").trim();
  let m = t.match(/^(?:set|change|make|put)\s+my\s+(?:daily\s+)?(?:pace|limit|cap)(?:\s+to|\s+at|\s*[:=])\s+(.+?)(?:\s+(?:a|per)\s+day)?$/);
  if (m) return { pace: /^(none|no limit|no pace|no daily pace|nothing|off|clear)$/.test(m[1]) ? null : m[1] };
  m = t.match(/^apply\s+(?:to\s+)?(?:at most\s+|up to\s+)?(\S+)\s+(?:a|per)\s+day$/);
  if (m) return { pace: m[1] };
  if (/^(?:no|remove|clear|drop|turn off|lift)\s+(?:my\s+)?(?:daily\s+)?(?:pace|limit|cap)$|^no daily (?:pace|limit|cap)$|^(?:remove|clear|drop)\s+my\s+daily\s+(?:pace|limit|cap)$/.test(t)) return { pace: null };
  return null;
}
export type PaceTurnResult = { reply: string; status: "set" | "none" | "refused" | "unreadable"; intent: typeof PACE_INTENT };
export async function paceTurn(o: { message: string; userId: string; admin: { rpc(name: string, args: Record<string, unknown>): PromiseLike<any> } }): Promise<PaceTurnResult | null> {
  const ask = paceAsk(o.message);
  if (!ask) return null;
  const intent = PACE_INTENT;
  // The same rule as the store's, here first so an impossible number is refused in the person's words before any write.
  if (ask.pace !== null && !(PACE_RE.test(ask.pace) && Number(ask.pace.trim()) >= 1 && Number(ask.pace.trim()) <= INT4_MAX)) {
    return { reply: `${ask.pace} is not a pace I can keep: ${PACE_RULE}. Your pace is unchanged.`, status: "refused", intent };
  }
  let r: any;
  try { r = await o.admin.rpc("career_apply_pace_set", { p_user: o.userId, p_pace: ask.pace === null ? "none" : ask.pace.trim() }); }
  catch (e) { r = { error: { message: String((e as Error)?.message ?? e) } }; }
  if (r?.error) {
    const msg = String(r.error.message ?? r.error);
    if (/invalid pace/.test(msg)) return { reply: `${ask.pace} is not a pace I can keep: ${PACE_RULE}. Your pace is unchanged.`, status: "refused", intent };
    return { reply: "I couldn't save that just now, so your pace is unchanged. Say it again in a minute.", status: "unreadable", intent };
  }
  if (ask.pace === null) return { reply: "Done: no daily pace. I queue what you ask for, and each goes only when you approve it on the card that shows it exactly.", status: "none", intent };
  const n = Number(r?.data?.pace ?? ask.pace);
  return { reply: `Done: your daily pace is ${n} a day. I won't queue more than that in a day; say "no daily pace" to lift it, or a new number to change it.`, status: "set", intent };
}


// Launch readiness Q2 (2026-10-26): what happens next is said as the deployed system does it. With the server's prepare
// configured (prepareRunsNow), Trainee prepares it; without it, only the Trainee extension on the person's computer does.
const NOTHING_SENT = (company: string, prepares = true) => prepares
  ? `Nothing is sent and nothing is filled yet: I prepare it before you ask, from the facts you confirmed and a resume tailored to it; if the form asks something you haven't told me, I'll ask you here. The exact application goes to ${company} only when you approve it on the card that shows it exactly.`
  : `Nothing is sent and nothing is filled yet: it's in your queue to be prepared. The exact application goes to ${company} only when you approve it on the card that shows it exactly.`;

// What a held-off ask gets (a hedge, a statement, a pause): never queued. A mass ask is said back with its matches and an offer
// (career_messy_ask.ts, messyManyTurn); anything else is not this turn's.
async function heldOff(o: ApplyChatDeps): Promise<ApplyChatResult | null> {
  const r = messyAskFor({ message: o.typed ?? o.message, shortlist: o.shortlist });
  return r?.hedge ? await messyManyTurn(o, r) : null;
}
const BARE_NUMBER = /^(?:please\s+)?apply\s+(?:me\s+)?(?:to|for)\s+(\d{1,2})(?:\s+please)?[.!]?$/i;
export async function applyTurn(o: ApplyChatDeps): Promise<ApplyChatResult | null> {
  // Review of #901: a hedge ("im thinking about applying to ...", "i might apply to ...", "considering applying to every ...") is
  // never an ask to act on any path into this turn (the handler's chain and the planner's apply step alike): a mass ask is said
  // back with its matches and an offer; anything else is not this turn's. Nothing is queued.
  // Re-review of #901 (architect decision): any text that mentions applying but is not imperative-shaped ("im thinkin bout
  // applying ...", "i mite apply ...") is a hedge or a statement here, read on its plain-English shape (careerAskCanon), so a
  // Spanish or Hindi ask the handler already rewrote into "apply to ..." still acts. HEDGE stays as the second gate.
  // Round 3 of #901 (ruling 1): a cancel anywhere ("..., nvm", "nah", "forget it", "scratch that") holds off; a pause ("hold on",
  // "lmk first") shows the matches with an offer. Nothing is queued either way. A "just explaining" boundary is the brain's.
  const said0 = o.typed ?? o.message;
  // Round 4 of #901: crisis words are the handler's crisis turn (agent-chat/crisis.ts), never an apply ask.
  if (crisisOf(said0) || crisisOf(o.message)) return null;
  if (applyMention(said0) && cancelOf(said0)) return { reply: "OK, holding off: nothing queued.", status: "none", intent: APPLY_QUEUE_INTENT, queued: [], refused: [] };
  const shapeOf = (t: string) => careerAskCanon(t) ?? t;
  const notAnAct = (t: string) => applyMention(shapeOf(t)) && !actShaped(shapeOf(t));
  // What was typed (the planner's apply step is handed it) is held to the same rule by its first words only: a compound task
  // that opens with another verb ("tailor my resume for X and apply") is the planner's, not a hedge; and only its apply clause
  // is read for a statement ("I need visa sponsorship, remember that, and apply to ..." acts: the "I need" is the fact's).
  if (hedgeOf(o.message) || (o.typed && hedgeOf(o.typed)) || pauseOf(said0) || notAnAct(o.message) || (o.typed && statementShaped(applyClauseOf(shapeOf(o.typed))))) {
    return await heldOff(o);
  }
  // FEATURE E2E: a pasted posting link, or a role named by the company's possessive, read from the ATS on demand
  // (career_apply_link.ts); only with the link deps wired (agent-chat), otherwise as before.
  if (o.link) {
    const many = linksAsk(o.message);
    if (many) return await linksApplyTurn(o, many);
    const linked = await linkApplyTurn(o);
    if (linked) return linked;
  }
  // R13 messy intent: named roles typed messy ("aply to the da rols at lumen n the da role at stripe") are read in the plain
  // shape (career_messy_ask.ts namedCanon) and said back first; the handler routes by that reading and passes what was typed.
  const plainNamed = applyAsk(o.message);
  if (!namedAsks(o.message) && (!plainNamed || plainNamed.company === plainNamed.company.toLowerCase())) {
    const nc = namedCanon(o.message);
    if (nc && (namedAsks(nc) || applyAsk(nc))) return await applyTurn({ ...o, message: nc, typed: o.typed ?? o.message });
  }
  if (o.typed && namedCanon(o.typed) === o.message && (namedAsks(o.message) || applyAsk(o.message))) {
    const r = await applyTurn({ ...o, typed: undefined });
    return r ? { ...r, reply: `I read that as: ${o.message.replace(/^apply to /, "")}. ${r.reply}` } : r;
  }
  // R9-G: several named roles in one ask: each found on file as the single ask finds it, then one batch.
  const named = namedAsks(o.message);
  if (named) return await namedApplyTurn(o, named);
  // The batch ask first: applyAsk's employer grammar is case-blind, so "apply to the top 2" would read as an employer.
  // R13 messy intent (owner, 2026-11-29): a mass-apply ask as people text it, or with limits the clean reader can't take whole,
  // is said back in one line and acted on (career_messy_ask.ts readMassAsk, messyManyTurn below).
  const messy = messyAskFor(o);
  if (messy) return await messyManyTurn(o, messy);
  if (applyManyAsk(o.message)) return applyManyTurn(o);
  // a-ask-to-queue (2026-11-10, RESPONSE-RULES E2): a bare "apply to 3" right after a numbered list is #3 of that list, as the
  // router reads it. It went to the router, which checks only this thread's resume facts, so a person whose confirmed resume
  // is on file was told "I need your resume first" and nothing was queued. Without a list it stays out (a count or a name).
  const bare = BARE_NUMBER.exec(String(o.message ?? "").trim());
  if (bare && (o.shortlist ?? []).some((e) => e && (e.url || e.id))) return applyManyTurn({ ...o, message: `apply to #${bare[1]}` });
  const ask = applyAsk(o.message);
  if (!ask) return null;
  const intent = APPLY_QUEUE_INTENT;
  // Only an open posting on file (career_postings) is this turn's: when none matches, or the read fails, the turn is
  // not claimed, and the router answers the ask as it always has (its own served list, its honest named stop).
  let found: { atCompany: any[]; matching: any[] };
  try { found = await namedOnFile(o, ask); }
  catch { return null; }
  const { atCompany, matching } = found;
  if (!matching.length) {
    // FEATURE E2E: nothing at that employer on file: its registered board, read on demand (career_apply_link.ts).
    if (!atCompany.length) return o.link && ask.role ? await roleFromBoard(o, ask.company, ask.role) : null;
    const near = `${ask.company} has ${atCompany.length === 1 ? "one open posting" : `${atCompany.length} open postings`} on file: ${atCompany.slice(0, 3).map((p) => p.title).join("; ")}.`;
    return { reply: `I have no open posting for ${ask.role} at ${ask.company} on file, so nothing was queued. ${near} Say "apply to the <role> role at ${ask.company}" for one of those, or paste the posting's link.`, status: "none", intent };
  }
  if (matching.length > 1 && !ask.role) {
    return { reply: `${ask.company} has ${matching.length} open postings on file. Which one? ${matching.slice(0, 5).map((p, i) => `${i + 1}. ${p.title}`).join(" ")} Say "apply to the <role> role at ${ask.company}".`, status: "which", intent };
  }
  return await applyPicked(o, matching[0]);
}

// The open postings on file at the named employer, and those whose title carries every word of the named role.
async function namedOnFile(o: ApplyChatDeps, ask: { company: string; role: string | null }): Promise<{ atCompany: any[]; matching: any[] }> {
  const hits = await o.postings.search(searchWords(ask.company), 50);
  const atCompany = hits.filter((p) => sameCompany(p?.company, ask.company) || lower(p?.company) === lower(ask.company));
  const roleWords = ask.role ? searchWords(ask.role) : [];
  const matching = roleWords.length ? atCompany.filter((p) => { const t = lower(p?.title); return roleWords.every((w) => t.includes(lower(w))); }) : atCompany;
  return { atCompany, matching };
}
// R9-G (e2e E08): each named role found on file exactly as the single ask finds it (one match, the first by the search's
// order, as applyTurn takes it), then ONE batch through applyManyTurn: one card, each application bound to its own payload
// hash. A role with no open posting on file is named with that reason and nothing is made up for it.
async function namedApplyTurn(o: ApplyChatDeps, asks: { company: string; role: string | null }[]): Promise<ApplyChatResult> {
  const intent = APPLY_QUEUE_INTENT;
  const list: ShortlistEntry[] = [], missing: Missing[] = [], seen = new Set<string>();
  for (const ask of asks) {
    let found: { atCompany: any[]; matching: any[] };
    try { found = await namedOnFile(o, ask); }
    catch { return { reply: `I couldn't search the postings just now, so nothing was queued. Ask again in a minute.`, status: "unreadable", intent, queued: [], refused: [] }; }
    const p = found.matching[0];
    if (!p) { missing.push({ job_id: null, company: ask.company, title: ask.role ?? "role", reason: `no open posting for it at ${ask.company} is on file` }); continue; }
    if (seen.has(String(p.job_id))) continue;
    seen.add(String(p.job_id));
    list.push({ id: p.job_id ?? null, title: p.title ?? null, company: p.company ?? null, location: p.location ?? null, url: p.url ?? null });
  }
  return (await applyManyTurn(o, { list, missing, note: "" }))!;
}

// One posting the person named, through the same screens, resume check, pace and queue as every single ask.
// deno-lint-ignore no-explicit-any
export async function applyPicked(o: ApplyChatDeps, p: any): Promise<ApplyChatResult> {
  const intent = APPLY_QUEUE_INTENT;
  const pick: Pick = { job_id: p.job_id, url: p.url, company: p.company, title: p.title, location: p.location, content: contentOf(p) };
  let apps: TrackedApp[];
  try { apps = trackedFromRows(await o.apps()); }
  catch { return { reply: "I couldn't read your applications just now, so I couldn't rule out one already sent there; nothing was queued. Ask again in a minute.", status: "unreadable", intent }; }
  const resolved = await answersOf(o);
  const screened = screenPicks([pick], { apps, facts: o.facts ?? [], now: o.now, resolved });
  if (!screened.ok.length) {
    const first = screened.refused[0];
    if (first?.ask === "employer") {
      return { reply: askText([first.posting], o.facts ?? []), status: "asking_employer", intent, posting: { job_id: p.job_id, company: p.company, title: p.title },
        ask: [{ job_id: p.job_id ?? null, url: String(p.url ?? ""), company: p.company, title: p.title }] };
    }
    const why = first?.said ?? first?.reason ?? `nothing was queued`;
    const gs = gateSummary(screened.gate, nameOf);
    return { reply: `${coverageLine(0, 1)} Not queued: ${why}.${first?.ask === "fact" ? ` ${gs}` : ""}`, status: "refused", intent,
      posting: { job_id: p.job_id, company: p.company, title: p.title }, coverage: { queued: 0, total: 1 }, screen: screened.gate };
  }
  const resumeMissing = await noResume(o);
  if (resumeMissing === "unknown") return { reply: `${coverageLine(0, 1)} ${RESUME_UNREAD}`, status: "resume_unreadable", intent, posting: { job_id: p.job_id, company: p.company, title: p.title }, coverage: { queued: 0, total: 1 } };
  // OWNER RULE (2026-10-26): never queued without a confirmed resume, prepare on or off.
  if (resumeMissing) {
    return { reply: `${coverageLine(0, 1)} Not queued: ${p.title} at ${p.company}: ${NO_RESUME_REASON}. ${NO_RESUME_NEXT}`, status: "no_resume", intent,
      posting: { job_id: p.job_id, company: p.company, title: p.title }, coverage: { queued: 0, total: 1 } };
  }
  const pace = await readPace(o.limits);
  if (pace.unknown !== undefined) return { reply: PACE_UNKNOWN, status: "pace_unknown", intent, posting: { job_id: p.job_id, company: p.company, title: p.title } };
  if (pace.limits?.unreadable !== undefined) return { reply: PACE_UNREADABLE(pace.limits.unreadable), status: "pace_unreadable", intent, posting: { job_id: p.job_id, company: p.company, title: p.title } };
  const r = await queueWants(o.wants, o.userId, screened.ok, o.now, { limits: pace.limits, tz: o.tz });
  const posting = { job_id: p.job_id, company: p.company, title: p.title };
  // With no confirmed resume on file nothing is asked to prepare: it could only end in no_resume.
  const kick = r.queued && !resumeMissing ? await prepareFor(o, r.items.map((w) => w.posting_key)) : null;
  const ahead = [prepareSentence(kick, r.queued), resumeMissing && r.queued ? NO_RESUME_WAIT : ""].filter(Boolean).join(" ");
  if (r.queued) {
    return { reply: `${coverageLine(1, 1)} Queued: ${p.title} at ${p.company} is on your apply list.${ahead ? ` ${ahead}` : ""} ${NOTHING_SENT(p.company, prepareRunsNow(o))}`, status: "queued", intent, posting,
      coverage: { queued: 1, total: 1 }, ...(kick ? { prepare: kick } : {}) };
  }
  if (r.already) return { reply: `${coverageLine(0, 1, 1)} ${p.title} at ${p.company} is already in your queue, so nothing changed. ${NOTHING_SENT(p.company, prepareRunsNow(o))}`, status: "already", intent, posting, coverage: { queued: 0, total: 1 } };
  const why = r.refused[0]?.said ?? r.refused[0]?.reason ?? "it could not be queued";
  return { reply: `${coverageLine(0, 1)} Not queued: ${why}.`, status: "refused", intent, posting, coverage: { queued: 0, total: 1 } };
}

// FEATURE 1: no confirmed resume on file means nothing can be prepared; unknown (null, or a reader that throws) decides
// nothing.
// Fail closed (review of PR #194): "missing" unless the check says yes; "unknown" when it could not be made.
async function noResume(o: { resumeOnFile?: () => Promise<boolean | null> }): Promise<false | "missing" | "unknown"> {
  if (!o.resumeOnFile) return false;
  let r: boolean | null;
  try { r = await o.resumeOnFile(); } catch { r = null; }
  return r === true ? false : r === false ? "missing" : "unknown";
}
export const RESUME_UNREAD = "I couldn't check your resume on file just now, so nothing was queued. Ask again in a minute.";
async function prepareFor(o: { prepare?: (jobIds: string[]) => Promise<PrepareKick> }, ids: string[]): Promise<PrepareKick | null> {
  if (!o.prepare || !ids.length) return null;
  try { return await o.prepare(ids); } catch { return "failed"; }
}

// Whether Trainee prepares applications itself (cloud prepare on) or only the extension on the person's computer does;
// it picks the "nothing is sent" wording. #194 removed it from the resume check (a missing resume now refuses, prepare
// on or off); the replies below still read it.
function prepareRunsNow(o: { prepareOn?: () => boolean }): boolean {
  if (!o.prepareOn) return true;
  try { return o.prepareOn() !== false; } catch { return true; }
}
const NOTHING_SENT_MANY = (prepares = true) => (prepares
  ? "Nothing is sent and nothing is filled yet: I prepare each one before you ask, from the facts you confirmed and a resume tailored to it; if a form asks something you haven't told me, I'll ask you here."
  : "Nothing is sent and nothing is filled yet: they're in your queue to be prepared.") +
  " Each application goes to its employer only when you approve it on the card that shows it exactly; once they're prepared, \"show my applications\" shows them all on one card, and one yes to that card approves exactly what it shows.";
const nameOf = (p: { title?: string | null; company?: string | null }) =>
  !p.company && /^#\d+$/.test(String(p.title ?? "")) ? String(p.title) : `${p.title || "the posting"} at ${p.company || "an employer not on record"}`;
// Tone gate (tests/architect/instinct-tone-gate.test.ts): one reason shared by several postings is said once, after their names
// ("A and B: not a ... link I can open yet"), never repeated for each.
const byReason = (rs: { title?: string | null; company?: string | null; reason: string; said?: string }[]) => {
  const groups = new Map<string, string[]>();
  for (const r of rs) { const why = r.said ?? r.reason; groups.set(why, [...(groups.get(why) ?? []), nameOf(r)]); }
  return [...groups].map(([why, names]) => `${names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0]}: ${why}`);
};
const listed = (names: string[], max = 12) => names.length <= max ? names.join("; ") : `${names.slice(0, max).join("; ")}; and ${names.length - max} more`;

// The batch ask over the thread's last listed postings: null with no ask, or no list (the router's turn, as before).
type Missing = { job_id: string | null; company: string; title: string; reason: string; said?: string };
// `given`: the postings the person's own links named, already read open from their boards (linksApplyTurn): all of them, as
// one batch, through the same screens, resume check, pace and queue as every batch ask.
// R13 (E50): what "that sponsor" left out, by name; a posting that says nothing about sponsorship stays and is said so.
function sponsorNote(what: ManyWhat, out: ShortlistEntry[], silent = 0): string {
  if (!what.sponsor) return "";
  const kept = silent ? `${silent} ${silent === 1 ? "posting doesn't" : "postings don't"} mention sponsorship either way and ${silent === 1 ? "is" : "are"} kept; check ${silent === 1 ? "it" : "them"} before relying on a visa.` : "every one kept says sponsorship is available or mentions it without refusing.";
  return `${out.length ? `Left out ${out.length} that say they do not sponsor visas (${listed(out.map(nameOf), 5)}); ` : "None of them says it refuses sponsorship; "}${kept} `;
}
function skipNote(skipped: ShortlistEntry[], none: string[]): string {
  return `${skipped.length ? `Left out ${skipped.length} you said to skip (${listed(skipped.map(nameOf), 5)}). ` : ""}${none.length ? `None of the matches is at ${none.join(" or ")}, so nothing else was left out. ` : ""}`;
}
// A clause the ask reader could not read whole: said back in their words, with how to say it; nothing searched or queued.
function unreadReply(clause: string, what: ManyWhat): string {
  const ask = `${what.role || "<role>"}${what.place ? ` in ${what.place.replace(/\b\w/g, (c) => c.toUpperCase())}` : ""}`;
  return `I can't read "${clause}" as a filter yet, so I haven't searched or queued anything. Say the ask without it ("apply to every ${ask}"), and I'll show you the batch on a card before anything is sent.`;
}
// ------------------------------------------------------------------------------------- R13 messy intent: restate, act, card
// Owner (2026-11-29): "understand how you can maximize the persons goal ... rearrange the wording and do as much as you can."
// A mass-apply ask as people text it is read whole (career_messy_ask.ts readMassAsk) and said back in ONE line before anything
// else ("I read that as: 50 data analyst roles in Chicago that sponsor visas, skipping Amazon."). Then every safe step runs at
// once: the search (each place named), the limits (each exclusion named with what it left out), the queue (each application
// prepared with a resume tailored to it, and sent only on the person's yes to its exact payload, D-MS-1).
// Never queued on what the postings can't show: a fit ask ("that I qualify for") lists the matches with their requirements
// beside them, says "matches your confirmed facts" (never "you qualify", D-007) and queues nothing (MA01 ruling); a kind of
// employer ("no startups") or a criterion ("that pay well", "above 150k") searches and shows, asks at most one question, and
// queues nothing. With a list on the thread, the ask filters that list (role, place, sponsorship, exclusions) and never
// queues the whole list because a limit was not read (review of #890).
const placeOk = (e: { location?: string | null; title?: string | null }, place: string): boolean => {
  const p = lower(place);
  if (p === "remote") return /\bremote\b/i.test(`${e.location ?? ""} ${e.title ?? ""}`);
  const pat = placePattern(p);
  return pat ? pat.test(String(e.location ?? "")) : lower(e.location).includes(p);
};
const compound = (r: MassRead) => r.sponsor || r.qualify || r.skipApplied || r.places.length > 1 || r.unread.length > 0 || r.kinds.length > 0 ||
  r.skipEmployers.length > 0 || r.skipTitles.length > 0 || !!r.onlyTitles?.length || r.skipPlaces.length > 0 || r.also.length > 0;
// Whether the message, read plainly, is not already in the words the clean reader takes (a typo, a short form, no punctuation).
// The router's batch ask with a spelled count (router_core parseApplyAsk's grammar; a digit count is applyManyAsk's).
const ROUTER_BATCH_ASK = /^apply (?:to|for) (?:twenty five|twentyfive|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty) .+? (?:roles|jobs|positions|openings)$/;
const plainOf = (s: string) => String(s ?? "").toLowerCase().replace(/[’`]/g, "'").replace(/[^a-z0-9' ]+/g, " ").replace(/\s+/g, " ").trim();
export function messyAskFor(o: { message: string; shortlist?: ShortlistEntry[] | null }): MassRead | null {
  const threadList = (o.shortlist ?? []).filter((e) => e && (e.url || e.id));
  // Never a command (review of #366): a hedge, a negation, a condition or a question about applying.
  if (NOT_A_COMMAND.test(String(o.message ?? "")) || QUESTION.test(String(o.message ?? "").replace(/^\s*(?:can|could|would)\s+(?:you|u)\b/i, ""))) return null;
  const r = readMassAsk(o.message, { listOnThread: threadList.length > 0 });
  if (!r) return null;
  // A hedge is always this turn's: said back and offered, never queued (review of #901).
  if (r.hedge) return r;
  const clean = applyManyAsk(o.message) as any;
  const typedPlain = plainOf(tidyWords(o.message)) === plainOf(o.message);
  // A count spelled out in a plainly typed ask that nothing else limits ("apply to fifteen software engineering intern roles")
  // stays the router's batch delegation (career_batch_apply, parseApplyAsk; D-092's route note): the clean reader here does not
  // take it, and this reader would only say it back and add nothing to it.
  if (!clean && typedPlain && !r.list && !compound(r) && ROUTER_BATCH_ASK.test(plainOf(o.message))) return null;
  // #890's list reader takes a plainly typed ask on the thread's list itself (its filter, "except the ones at <employer>", the
  // list's numbers); this turn takes the messy spelling of it, and a count with a tail #890 can't read ("the top 3 of them
  // except google").
  // D-110 (1): except where #890 found a clause it could not read and this reader reads it as an exclusion ("but not amazon"):
  // then the exclusion is applied and named, as on the messy form; a clause neither reads still asks.
  const cleanUnread = clean?.search?.unread ?? clean?.what?.unread;
  const readsWhatCleanCannot = !!cleanUnread && exclusionsOf(r).length > 0 && !r.unread.length && !r.kinds.length && !r.qualify;
  if (threadList.length && clean && !clean.unreadList && typedPlain && !readsWhatCleanCannot) return null;
  // "apply to all of them" / "the top 3 from that list" with nothing more is the list ask as before; with a limit it is that
  // list, filtered ("all of them except the ones at google").
  if (r.list) return threadList.length && compound(r) ? r : null;
  // A clause the clean reader read as unread ("above 150k in chicago") is said back in its words, never searched for.
  const cu: string | undefined = clean?.search?.unread ?? clean?.what?.unread;
  // Only for a plainly typed ask: on slop the clean reader's "unread" is the slop itself ("in chicgo", "that sponser").
  // A place #890 does not know but this reader does ("in chi" is Chicago) is not unread.
  const placeOnly = !!cu && /^in\s/i.test(cu) && r.places.length > 0;
  if (cu && typedPlain && !placeOnly && !r.qualify && !r.kinds.length && !r.also.length && !exclusionsOf(r).length) {
    r.unread = r.unread.length ? r.unread.map((u) => lower(cu).includes(lower(u)) ? cu : u) : [cu];
    // Never searched for: the clause leaves the role words ("swe jobs that i'd get" is "swe jobs").
    const at = lower(r.role).indexOf(lower(cu).replace(/\s+in\s+.*$/, ""));
    if (at > 0) r.role = r.role.slice(0, at).trim();
    if (!/\b(?:jobs?|roles?|positions?|internships?|postings?|openings?)\b/.test(r.role)) r.role = `${r.role} roles`.trim();
  }
  if (threadList.length) {
    // A count names its own search, as before (mass-apply-ask "the search wins"); "all/every <role> ..." filters the list
    // (review of #890), except D-MS-2's plain "all remote ones", which already is that filter.
    if (r.n !== null) return null;
    if (clean?.kind === "all" && clean.filter && !compound(r)) return null;
    if (clean && (clean.kind === "nth" || clean.kind === "pick" || clean.good)) return null;
    return r;
  }
  const cleanWhole = clean && ((clean.kind === "all" && (clean.what || clean.search) && !(clean.what?.unread || clean.search?.unread)) || (clean.kind === "first" && clean.what && !clean.what.unread));
  if (clean && (clean.kind === "nth" || clean.kind === "pick" || clean.good)) return null;
  if (!cleanWhole) return r;
  if (compound(r)) return r;
  // The clean reader takes it whole: only a messy spelling of it is said back (the same search either way).
  return plainOf(tidyWords(o.message)) !== plainOf(o.message) ? r : null;
}
// The facts a turn reads, split: confirmed (the profile's, confirmed) and stated in chat or still a draft (not confirmed).
const factText = (f: any) => String(f?.text ?? f?.value ?? f?.label ?? "").trim();
function splitFacts(facts: any[]): { confirmed: string[]; stated: string[] } {
  const ok = (f: any) => f && !f.stated && !f.needs_confirmation && f.status !== "draft";
  return { confirmed: (facts ?? []).filter(ok).map(factText).filter(Boolean), stated: (facts ?? []).filter((f) => f && !ok(f)).map(factText).filter(Boolean) };
}
// How the chat names the facts a fit was read against: "your confirmed facts" only when no fact in play is unconfirmed.
export function factsWordOf(facts: any[]): string {
  const { confirmed, stated } = splitFacts(facts);
  if (!stated.length) return "your confirmed facts";
  return confirmed.length ? "your facts (some you told me are not confirmed yet)" : "what you told me (not confirmed yet)";
}
const samePostingUrl = (a: string, b: string) => lower(a).replace(/[?#].*$/, "").replace(/\/+$/, "") === lower(b).replace(/[?#].*$/, "").replace(/\/+$/, "");
const requirementsOf = (p: any): string => {
  const d = String(p?.description ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  const m = /\b(?:requirements?|qualifications?|what you(?:'| wi)ll need|you have|must have)\s*:?\s*([^.]{3,160})/i.exec(d);
  return m ? m[1].trim() : "not stated in the posting";
};
function shownList(es: ShortlistEntry[], max = 8, extra?: (e: ShortlistEntry) => string): string {
  return `${es.slice(0, max).map((e, i) => `${i + 1}. ${nameOf(e)}${e.location ? ` (${e.location})` : ""}${extra ? ` - ${extra(e)}` : ""}`).join("; ")}${es.length > max ? `; and ${es.length - max} more` : ""}`;
}
// D-110 (2): the F-05 view of a fit ask's matches (file_family_roles.ts ShortlistInput). Each role shows what its posting asks for
// beside the person's confirmed facts, says it was not checked against every requirement, and offers nothing that prepares or
// sends (the stored F-05 answers no post). Built by code from the postings on file and the confirmed facts only (D-007).
export function fitFileView(title: string, rows: { e: ShortlistEntry; p: any }[], facts: any[], now: number): Record<string, unknown> {
  // D-007 (round 4 of #901): the chat's facts hold what the person stated in chat (chatScreenFacts marks them `stated`), shown
  // apart from the confirmed ones and never called confirmed.
  const { confirmed: c, stated: st } = splitFacts(facts);
  const confirmed = c.slice(0, 4), stated = st.slice(0, 4);
  const mine = `${confirmed.length ? `Your confirmed facts: ${confirmed.join("; ")}.` : "None of your facts are confirmed yet."}${stated.length ? ` You said (not confirmed): ${stated.join("; ")}.` : ""}`;
  return {
    token: "", title, review: null, updatedAt: new Date(now).toISOString(), sourcesChecked: "Postings on file", back: null, readOnly: true,
    rows: rows.map(({ e, p }, i) => ({
      ref: `fit${i + 1}`, logo: null, snippet: "", full: null, status: null, tag: null, resume: null, byHand: false,
      payShown: null, payGroup: "unlisted", payNote: null, payConv: null, place: String(e.location ?? p?.location ?? "location unknown"),
      checkedAt: p?.last_seen_at ?? null,
      job: { job_id: String(e.id ?? ""), company: String(e.company ?? ""), title: String(e.title ?? ""), location: String(e.location ?? ""), url: String(e.url ?? ""), pay: null, level: null,
        remote: /\bremote\b/i.test(String(e.location ?? "")) ? "remote" : null, posted_at: p?.posted_at ?? null, first_seen_at: p?.first_seen_at ?? null, deadline: null, source: null,
        reasons: [], gaps: [], company_domain: null },
      why: [`The posting asks for: ${requirementsOf(p)}. ${mine}`],
      uncertain: "Not checked against every requirement: this is what the posting lists beside your facts, not a finding that you qualify.",
    })),
  };
}
// D-110 (4): the handler's side-ask wiring (handler-career.ts), as pure code. The networking turn is handed the outreach half of a
// compound ask (R9-G's reach), else a messy ask's side ask, else the message; its drafts are shown beside the queue reply, and a
// side ask it did not take is said back as not done. Nothing is sent either way: each send needs its own yes.
export function sideDraftInput(queued: ApplyChatResult | null | undefined, reach: { outreach: string } | null | undefined, message: string): string {
  return queued && reach ? reach.outreach : queued?.side?.length ? queued.side[0] : message;
}
export function sideReply(queued: { reply: string; side?: string[] }, networking: { reply: string; parts?: string[] | null } | null): { reply: string; parts?: string[] } | null {
  if (!queued.side?.length) return null;
  if (!networking) return { reply: `${queued.reply} I couldn't draft "${queued.side.join("; ")}" in this message, so nothing was drafted or sent; say it on its own and I'll draft it.` };
  const parts = networking.parts ? [queued.reply, ...networking.parts] : null;
  return { reply: `${queued.reply}\n\n${networking.reply}`, ...(parts ? { parts } : {}) };
}
export async function messyManyTurn(o: ApplyChatDeps, r0: MassRead): Promise<ApplyChatResult> {
  const intent = APPLY_QUEUE_INTENT;
  const threadList = (o.shortlist ?? []).filter((e) => e && (e.url || e.id));
  // "all 8 of them except google" on a list of 8 is every one of them, minus Google: the count is the list, not a cut.
  const r: MassRead = r0.list && r0.n && r0.n >= threadList.length ? { ...r0, n: null } : r0;
  const fromList = threadList.length > 0;
  // `said` is redrawn once the employers to skip are found among the postings (review of #901: "skipping Amazon (you wrote amzon)").
  // D-007 (round 4 of #901): "confirmed" only when every fact read is; a stated fact is said as not confirmed.
  const factsAs = factsWordOf(o.facts ?? []);
  // D-110 (4), N7 of the review of #913: a side ask on a path that queues nothing is said back as not done, never dropped; there is
  // no "each one" to draft to, so nothing is handed on to the networking turn.
  const held = (x: ApplyChatResult): ApplyChatResult => r0.also.length ? { ...x, reply: `${x.reply} I haven't done "${r0.also.join("; ")}": nothing was queued, so say it on its own and I'll do it.` } : x;
  let said = `I read that as: ${restateOf(r, { listSize: fromList && r.list ? threadList.length : undefined, factsAs })}.`;
  if (r.list && !fromList) return held({ reply: `${said} There's no list of postings in this thread yet, so nothing was queued. Say "find <role> jobs in <place>" and I'll list them.`, status: "no_list", intent, queued: [], refused: [] });
  const raw = new Map<string, any>();
  const recOf = async (e: ShortlistEntry) => {
    const k = String(e.id ?? "");
    if (raw.has(k)) return raw.get(k);
    let p: any = null;
    try { p = e.id && o.posting ? await o.posting(String(e.id)) : null; } catch { p = null; }
    raw.set(k, p);
    return p;
  };
  let cands: ShortlistEntry[] = [];
  const out: { why: string; es: ShortlistEntry[] }[] = [];
  const leave = (why: string, test: (e: ShortlistEntry) => boolean | Promise<boolean>) => async () => {
    const gone: ShortlistEntry[] = [];
    const keep: ShortlistEntry[] = [];
    for (const e of cands) (await test(e) ? gone : keep).push(e);
    if (gone.length) out.push({ why, es: gone });
    cands = keep;
  };
  const roleWhat = r.list ? null : manyWhatOf(r.role);
  if (fromList) {
    // The thread's list, filtered by everything the ask names; nothing outside it is searched or added.
    cands = threadList.slice();
    if (roleWhat?.words.length) cands = cands.filter((e) => roleWhat.words.every((w) => titleHas(String(e.title ?? ""), w)));
    const places = r.places.map((p) => p.key);
    if (places.length) cands = cands.filter((e) => places.some((p) => placeOk(e, p)));
    if (r.sponsor) await leave("say they do not sponsor visas", async (e) => { const p = await recOf(e); return !!p && refusesSponsorship(`${p?.title ?? ""} ${p?.description ?? ""}`); })();
  } else {
    const seen = new Set<string>(), perPlace: ShortlistEntry[][] = [], noSp: ShortlistEntry[] = [];
    for (const pl of r.places.length ? r.places : [null]) {
      const what = manyWhatOf(`${pl?.key === "remote" ? "remote " : ""}${r.role}${pl && pl.key !== "remote" ? ` in ${pl.key}` : ""}`);
      if (!what) continue;
      let found;
      try { found = await postingsFor(o, { ...what, ...(r.sponsor ? { sponsor: true as const } : {}) }); }
      catch { return held({ reply: `${said} I couldn't search the postings just now, so nothing was queued. Ask again in a minute.`, status: "unreadable", intent, queued: [], refused: [] }); }
      for (const [k, v] of found.raw ?? []) raw.set(k, v);
      perPlace.push(found.list.filter((e) => { const k = String(e.id ?? e.url); if (seen.has(k)) return false; seen.add(k); return true; }));
      noSp.push(...found.noSponsor);
    }
    // Two places: taken in turn, so a count is never filled by the first place alone.
    for (let i = 0; perPlace.some((l) => i < l.length); i++) for (const l of perPlace) if (i < l.length) cands.push(l[i]);
    if (noSp.length) out.push({ why: "say they do not sponsor visas", es: noSp });
  }
  // "except 2 and 7" on the thread's list: its own numbers.
  if (fromList && r.list && r.skipEmployers.length && r.skipEmployers.every((n) => /^#?\d{1,3}$/.test(n))) {
    const at = new Set(r.skipEmployers.map((n) => Number(n.replace("#", ""))));
    await leave("by their numbers on the list", (e) => at.has(threadList.indexOf(e) + 1))();
    r.skipEmployers = [];
  }
  // Review of #901: an employer to skip is one of THESE postings' employers, by its name or a slip of it ("amzon" is Amazon), and
  // is said by its real name. A name none of them is near ("the sketchy ones" read as "Sketchy", or an employer not here) is
  // never a filter: nothing is queued and the one question asks which employer they mean.
  const typedNames = r.skipEmployers.slice(), unknownNames: string[] = [], hitCos = new Map<string, string>(), twoWays: string[] = [];
  const pool = cands.slice();
  const bare = (c: unknown) => String(c ?? "").replace(/\s*\(TEST\)\s*$/i, "").trim();
  for (const n of typedNames) {
    const same = pool.find((e) => sameEmployerName(e.company, n) || nearEmployer(n, e.company) === "same");
    // A slip equally near two employers ("amazin": Amazon and Amazing Labs) is asked, never guessed (re-review of #901).
    let slip: ShortlistEntry | null = null;
    if (!same) {
      const scored = pool.map((e) => ({ e, d: employerDistance(n, e.company) })).filter((x) => x.d !== null) as { e: ShortlistEntry; d: number }[];
      const best = scored.length ? Math.min(...scored.map((x) => x.d)) : null;
      const tied = [...new Set(scored.filter((x) => x.d === best).map((x) => bare(x.e.company)))];
      if (tied.length > 1) { twoWays.push(`"${lower(n)}" (${tied.slice(0, 3).join(" or ")})`); continue; }
      slip = scored.find((x) => x.d === best)?.e ?? null;
    }
    const hit = same ?? slip;
    if (!hit) { unknownNames.push(n); continue; }
    const real = String(hit.company ?? n).replace(/\s*\(TEST\)\s*$/i, "").trim();
    hitCos.set(n, real);
  }
  r.skipEmployers = typedNames.filter((n) => hitCos.has(n)).map((n) => { const real = hitCos.get(n)!; return lower(real) === lower(n) || nearEmployer(n, real) === "same" ? real : `${real} (you wrote ${lower(n)})`; });
  said = `I read that as: ${restateOf(r, { listSize: fromList && r.list ? threadList.length : undefined, factsAs })}.`;
  // Every exclusion read, applied and named with what it left out.
  const named = new Set<string>(typedNames.filter((n) => hitCos.has(n)));
  const skipCos = typedNames.filter((n) => hitCos.has(n)).map((n) => hitCos.get(n)!);
  if (skipCos.length) await leave("you said to skip", (e) => skipCos.some((c) => sameEmployerName(e.company, c) || nearEmployer(c, e.company) === "same"))();
  // Round 4 of #901: the families the restatement names, left out by the same table (career_messy_ask.ts TITLE_FAMILIES).
  if (r.skipTitles.length) await leave(`${r.skipTitles.join(" or ")} in the title`, (e) => titleInFamilies(String(e.title ?? ""), r.skipTitles))();
  if (r.onlyTitles?.length) await leave(`without ${r.onlyTitles.join(" or ")} in the title`, (e) => !titleInFamilies(String(e.title ?? ""), r.onlyTitles!))();
  if (r.skipPlaces.length) await leave(`in places you said to skip`, (e) => r.skipPlaces.some((p) => placeOk(e, p)))();
  if (r.skipApplied) {
    let apps: TrackedApp[];
    try { apps = trackedFromRows(await o.apps()); }
    catch { return held({ reply: `${said} I couldn't read your applications just now, so I couldn't leave out the ones you applied to; nothing was queued. Ask again in a minute.`, status: "unreadable", intent, queued: [], refused: [] }); }
    await leave("you already applied to", (e) => apps.some((a) => (a.url && e.url && samePostingUrl(a.url, e.url)) || (sameCompany(a.company, String(e.company ?? "")) && lower(a.role) === lower(e.title))))();
  }
  const notMatched: string[] = [];
  // Said as the clean reader says them (sponsorNote, skipNote), so a messy and a clean ask read the same.
  const noSp = out.find((x) => x.why.startsWith("say they do not sponsor"))?.es ?? [];
  const silent = r.sponsor ? (await Promise.all(cands.map(async (e) => raw.get(String(e.id ?? "")) ?? await recOf(e)))).filter((p) => !SPONSOR_MENTION.test(String(p?.description ?? ""))).length : 0;
  const skippedEs = out.find((x) => x.why.startsWith("you said to skip"))?.es ?? [];
  let leftOut = [r.sponsor ? sponsorNote({ role: "", words: [], place: null, sponsor: true }, noSp, silent).trim() : "", skipNote(skippedEs, notMatched).trim(),
    ...out.filter((x) => !x.why.startsWith("say they do not sponsor") && !x.why.startsWith("you said to skip")).map((x) => `Left out ${x.es.length} ${x.why}: ${listed(x.es.map(nameOf), 5)}.`)].filter(Boolean).join(" ");
  const where = r.places.map((p) => p.name).join(" or ");
  if (!cands.length) {
    const cant = r.unread.length ? ` I can't read ${r.unread.map((u) => `"${u}"`).join(" or ")} as a filter yet.` : "";
    return held({ reply: `${said}${cant} ${fromList ? `None of the ${threadList.length} on the list I showed fits that` : `I have no open ${r.role} on file${where ? ` in ${where}` : ""}`}${leftOut ? ` (${leftOut.replace(/\.$/, "")})` : ""}, so nothing was queued. Say "find <role> jobs in <place>" to look wider.`, status: "none", intent, queued: [], refused: [] });
  }
  // Round 5 (N1, N5): the ask to say back is whole and grammatical: "apply to all of them" on the list, "every <role>" singular.
  const one = (x: string) => x.replace(/\b(roles|jobs|positions|postings|openings)\b/, (w) => w.replace(/s$/, "")).replace(/\binternships\b/, "internship");
  const plain = r.list ? (r.n ? `apply to the first ${r.n} of them` : "apply to all of them") : `apply to every ${one(r.role)}${where && !fromList ? ` in ${where}` : ""}`;
  const found = `${fromList ? `${cands.length} of the ${threadList.length} on the list I showed fit` : `I found ${cands.length} open on file`}${r.n && cands.length < r.n ? `, not ${r.n}` : ""}.`;
  if (twoWays.length) {
    return held({ reply: `${said} ${twoWays.join(" and ")} could be either employer, so I haven't queued anything. ${found} ${shownList(cands)}. Which one should I leave out?`, status: "none", intent, queued: [], refused: [] });
  }
  // Review of #901: a name to skip that none of these postings' employers is near: nothing queued, one question.
  // Round 5 (N4): an employer to skip that none of these postings is at leaves nothing out: said, and the ask proceeds, as the
  // clean path does. A slip equally near two employers still asks (above).
  if (unknownNames.length) leftOut = `None of the matches is at ${unknownNames.map((n) => lower(n).replace(/\b\w/g, (c) => c.toUpperCase())).join(" or ")}.${leftOut ? ` ${leftOut}` : ""}`;
  // Review of #901: a hedge ("thinking about applying to 50 ..."): said back, the matches shown, an offer; nothing queued.
  if (r.hedge) {
    return held({ reply: `${said} ${found} ${leftOut ? `${leftOut} ` : ""}${shownList(cands)}. Nothing is queued. Want me to apply to these? Say "${r.n ? plain.replace(/^apply to every /, `apply to ${r.n} `) : plain}" and I'll queue them for your card.`, status: "none", intent, queued: [], refused: [] });
  }
  // A fit ask: the matches and what each posting asks for, never an eligibility claim, never queued (MA01 ruling).
  if (r.qualify) {
    const sp = (() => { try { return scoringProfileFor({ facts: o.facts ?? [] }); } catch { return null; } })();
    let fit = cands;
    if (sp) fit = cands.filter((e) => { try { const p = raw.get(String(e.id ?? "")); const f = fitOf({ ...(p ?? {}), title: p?.title ?? e.title, company: p?.company ?? e.company, location: p?.location ?? e.location }, sp); return !f.excluded && (f.bucket === "Match" || f.bucket === "Safety"); } catch { return false; } });
    const shown = (fit.length ? fit : cands).slice(0, r.n ?? undefined);
    const req = (e: ShortlistEntry) => `needs: ${requirementsOf(raw.get(String(e.id ?? "")))}`;
    const fileTitle = `Fit check: ${restateOf({ ...r, qualify: false })}`.slice(0, 80);
    const file = o.roleFile ? await o.roleFile(fileTitle, fitFileView(fileTitle, shown.map((e) => ({ e, p: raw.get(String(e.id ?? "")) })), o.facts ?? [], o.now)).catch(() => null) : null;
    const lead = !sp ? `None of your facts are confirmed yet, so I can't tell which of the ${cands.length} match them; here they are with what each posting asks for` :
      fit.length ? `${fit.length} of the ${cands.length} match ${factsAs} on what the postings list (I haven't checked every requirement against you)` :
      `None of the ${cands.length} is a clear match for ${factsAs}; here they are with what each posting asks for`;
    const pick = shown.slice(0, 3).map((e) => `the ${e.title} role at ${e.company}`).join(" and ");
    return held({ reply: `${said} ${found} ${leftOut ? `${leftOut} ` : ""}${lead}: ${shownList(shown, 8, req)}.${file ? `\n${file}\n` : " "}Nothing is queued on a fit ask. Say "apply to ${pick}" for the ones you want, or "${plain}" for all ${cands.length}.`, status: "none", intent, queued: [], refused: [] });
  }
  // A limit the postings can't show: search and show, at most one question, nothing queued.
  // Round 4 of #901: a clause it can't read, and nothing else in question: one short line, nothing queued.
  if (r.unread.length && !r.kinds.length) {
    return held({ reply: `${said} I can't read ${r.unread.map((u) => `"${u}"`).join(" or ")} as a filter yet, so I haven't queued anything. Say "${plain}" to queue the ${cands.length} I found without it.`, status: "none", intent, queued: [], refused: [] });
  }
  if (r.kinds.length || r.unread.length) {
    const unread = r.unread.map((u) => `I can't read "${u}" as a filter yet`).join("; ");
    const kinds = r.kinds.length ? `${unread ? "; and " : ""}I can't tell ${r.kinds.join(" or ")} apart from the postings` : "";
    const ask = r.kinds.length ? ` Which of these employers should I leave out as ${r.kinds.join(" or ")}?` : ` Say "${plain}" to queue all ${cands.length} without it.`;
    return held({ reply: `${said} ${unread}${kinds}, so I haven't queued anything. ${found} ${leftOut ? `${leftOut} ` : ""}${shownList(cands)}.${ask}`, status: "none", intent, queued: [], refused: [] });
  }
  // D-110 (4): a second ask in the same message. Every draft-only side task is done now: tailoring is part of each preparation;
  // an outreach draft ("message the recruiters") is the networking turn's, which the handler runs on `side` (drafts shown,
  // nothing sent; any send needs its own yes). Cover letters are said plainly to be unavailable. Anything else is named back.
  const OUTREACH = /\b(?:message|msg|email|e-mail|text|dm|reach\s+out|write\s+to|draft\s+(?:a\s+)?(?:note|message|email)s?)\b/;
  const side = r.also.filter((a) => OUTREACH.test(a) && !/\bcover\s*letters?\b/.test(a));
  const lines: string[] = [];
  if (r.also.some((a) => /\btailor/.test(a))) lines.push("Each application gets a resume tailored to it when it's prepared.");
  if (r.also.some((a) => /\bcover\s*letters?\b/.test(a))) lines.push("Cover letters aren't available yet, so none were written.");
  const rest = r.also.filter((a) => !/\btailor/.test(a) && !/\bcover\s*letters?\b/.test(a) && !side.includes(a));
  if (rest.length) lines.push(`I haven't done "${rest.join("; ")}" in this message; send it on its own and I'll do it.`);
  const also = lines.length ? ` ${lines.join(" ")}` : "";
  // Round 5 (N3): entries from the thread's list were listed earlier; they are checked open again before they are queued.
  const res = (await applyManyTurn(o, { list: cands, missing: [], note: `${said} ${found} ${leftOut ? `${leftOut} ` : ""}`, ...(r.n ? { n: r.n } : {}), ...(fromList ? { recheck: true } : {}) }))!;
  // A turn that stops before the queue (no resume on file, the pace unread) still says its reading first.
  // N7: "each one" / "them" in an outreach side ask is the employers of what was just queued, so the networking turn can draft to them.
  const firms = [...new Set((res.queued ?? []).map((q) => String(q.company ?? "").replace(/\s*\(TEST\)\s*$/i, "").trim()).filter(Boolean))];
  const firmsSaid = firms.length > 1 ? `${firms.slice(0, -1).join(", ")} and ${firms.at(-1)}` : firms[0] ?? "";
  if (side.length && firms.length) side.splice(0, side.length, ...side.map((x) => x.replace(/\b(?:each\s+(?:one|of\s+them|company|employer)|every\s+one(?:\s+of\s+them)?|all\s+of\s+them|each|them|those(?:\s+companies)?|these(?:\s+companies)?|those\s+places)\b/i, firmsSaid)));
  if (side.length && res.queued?.length) return { ...res, side, reply: `${res.reply.startsWith(said) ? "" : `${said} `}${res.reply}${also}`.trim() };
  // Nothing queued (no resume on file, the pace unread): an outreach side ask is said back as not done, never dropped.
  const sideHeld = side.length && !res.queued?.length ? ` I haven't done "${side.join("; ")}": nothing was queued, so say it on its own and I'll do it.` : "";
  return { ...res, reply: `${res.reply.startsWith(said) ? "" : `${said} `}${res.reply}${also}${sideHeld}`.trim() };
}
export async function applyManyTurn(o: ApplyChatDeps, given?: { list: ShortlistEntry[]; missing: Missing[]; note: string; n?: number; recheck?: boolean }): Promise<ApplyChatResult | null> {
  let ask: ManyAsk | null = given ? { kind: "all" } : applyManyAsk(o.message);
  if (!ask) return null;
  const intent = APPLY_QUEUE_INTENT;
  // R13 (rubric MA06/MA07/MA11/MA14): "apply to all/every <role> [in <place>]" with no list on this thread is the search and
  // the batch in one message, as "find <role> in <place> and apply to all of them" is. With a list on the thread it stays that
  // list's filter (D-MS-2). A clause it cannot read whole (an exclusion, "that I qualify for", a place it does not know)
  // asks, and nothing is searched or queued.
  const threadList = (o.shortlist ?? []).filter((e) => e && (e.url || e.id));
  if (!given && ask.kind === "all" && !ask.what && !threadList.length && ask.search) {
    if (ask.search.unread) return { reply: unreadReply(ask.search.unread, ask.search), status: "none", intent, queued: [], refused: [] };
    ask = { kind: "all", what: ask.search };
  }
  // R13 (review of #890): with a list on the thread, the search an "all/every" ask names is THAT list's filter (role words,
  // place, the employers to skip, the sponsorship limit), never the whole list. An unread clause, or a filter nothing on the
  // list matches, asks; nothing is queued.
  let fromThread: ShortlistEntry[] | null = null, threadNote = "";
  // A D-MS-2 filter that says all the search says ("all marketing ones", "all remote ones") stays that filter's own path.
  const searchAddsToFilter = (f: ManyWhat) => !!(f.unread || f.sponsor || f.exclude?.length || (f.place && f.place !== "remote"));
  if (!given && ask.kind === "all" && !ask.what && threadList.length && ((ask.search && (!ask.filter || searchAddsToFilter(ask.search))) || ask.listExclude || ask.unreadList)) {
    const none = (why: string) => ({ reply: why, status: "none", intent, queued: [], refused: [] } as ApplyChatResult);
    if (ask.unreadList) return none(`I can't read "${ask.unreadList}" as a filter on the ${threadList.length} I listed, so nothing was queued. Say "apply to all of them", "apply to all of them except <employer>", or name which ones ("apply to 1 and 3").`);
    if (ask.listExclude) {
      const skipNames: string[] = ask.listExclude;
      // "all of them except 2 and 5": the list's own numbers.
      if (skipNames.every((n) => /^#?\d{1,4}$/.test(n))) {
        const at = skipNames.map((n) => Number(n.replace("#", ""))), bad = at.filter((i) => i < 1 || i > threadList.length);
        if (bad.length) return none(`I listed ${threadList.length}, so there is no ${bad.map((i) => `#${i}`).join(" or ")}; nothing was queued. Say which of the ${threadList.length} to leave out.`);
        fromThread = threadList.filter((_, i) => !at.includes(i + 1));
        if (!fromThread.length) return none(`That leaves none of the ${threadList.length} I listed, so nothing was queued.`);
        threadNote = `Left out ${at.length === 1 ? `#${at[0]}` : at.map((i) => `#${i}`).join(", ")} as you said (${listed(threadList.filter((_, i) => at.includes(i + 1)).map(nameOf), 5)}). `;
      } else {
      const miss = skipNames.filter((n) => !threadList.some((e) => sameEmployerName(e.company, n)));
      if (miss.length) return none(`None of the ${threadList.length} I listed is at ${miss.join(" or ")}, so I haven't queued anything. Say which ones to leave out by their number ("apply to all of them except 2").`);
      fromThread = threadList.filter((e) => !skipNames.some((n) => sameEmployerName(e.company, n)));
      const out = threadList.filter((e) => !fromThread!.includes(e));
      if (!fromThread.length) return none(`That leaves none of the ${threadList.length} I listed, so nothing was queued.`);
      threadNote = `Left out ${out.length} you said to skip (${listed(out.map(nameOf), 5)}). `;
      }
    } else {
      const f = ask.search!;
      if (f.unread) return none(unreadReply(f.unread, f).replace("I haven't searched or queued anything", `nothing on the ${threadList.length} I listed was queued`));
      const place = f.place ? lower(f.place) : null, pm = place && place !== "remote" ? placePattern(place) : null;
      let kept = threadList.filter((e) => f.words.every((w) => titleHas(String(e.title ?? ""), w))
        && (!place || (place === "remote" ? /\bremote\b/i.test(`${e.location ?? ""} ${e.title ?? ""}`) : (pm ? pm.test(String(e.location ?? "")) : lower(e.location).includes(place)))));
      const skip = f.exclude ?? [], out = kept.filter((e) => skip.some((n) => sameEmployerName(e.company, n)));
      kept = kept.filter((e) => !out.includes(e));
      let noSp: ShortlistEntry[] = [], silent = 0;
      if (f.sponsor && kept.length) {
        const recs = await Promise.all(kept.map(async (e) => { try { return e.id && o.posting ? await o.posting(String(e.id)) : null; } catch { return null; } }));
        if (recs.some((r) => !r)) return none(`I couldn't read ${recs.filter((r) => !r).length} of the postings I listed to check what they say about sponsorship, so nothing was queued. Ask again in a minute.`);
        noSp = kept.filter((_, i) => refusesSponsor(`${recs[i]?.title ?? ""} ${recs[i]?.description ?? ""}`));
        silent = kept.filter((_, i) => !noSp.includes(kept[i]) && !SPONSOR_MENTION.test(String(recs[i]?.description ?? ""))).length;
        kept = kept.filter((e) => !noSp.includes(e));
      }
      const said = `${f.role || "matching"}${f.place ? ` in ${f.place.replace(/\b\w/g, (c) => c.toUpperCase())}` : ""}${f.sponsor ? " that don't refuse sponsorship" : ""}${skip.length ? ` (not at ${skip.join(" or ")})` : ""}`;
      if (!kept.length) return none(`None of the ${threadList.length} I listed ${threadList.length === 1 ? "is" : "are"} ${said}, so nothing was queued. Say "find ${f.role || "<role>"} jobs${f.place ? ` in ${f.place}` : ""}" to search for them, or name which ones to apply to ("apply to 1 and 3").`);
      fromThread = kept;
      threadNote = `${kept.length} of the ${threadList.length} I listed ${kept.length === 1 ? "is" : "are"} ${said}: those ${kept.length === 1 ? "one" : String(kept.length)}. ${sponsorNote(f, noSp, silent)}${skipNote(out, skip.filter((n) => !threadList.some((e) => sameEmployerName(e.company, n))))}`;
    }
    ask = { kind: "all" };
  }
  // MASS APPLY: "the top N <role> in <place>" is searched for here, not read from the thread's last list.
  const what = ask.kind === "first" || ask.kind === "all" ? ask.what : undefined;
  let list: ShortlistEntry[], rankedBy: "fit" | "newest" = "newest", noSponsor: ShortlistEntry[] = [], skipped: ShortlistEntry[] = [], skipNone: string[] = [], silent = 0;
  if (what) {
    if (what.unread) return { reply: unreadReply(what.unread, what), status: "none", intent, queued: [], refused: [] };
    try { ({ list, rankedBy, noSponsor, skipped, skipNone, silent } = await postingsFor(o, what)); }
    catch { return { reply: `I couldn't search the postings just now, so nothing was queued. Ask again in a minute.`, status: "unreadable", intent, queued: [], refused: [] }; }
    if (!list.length) return { reply: `I have no open ${what.role || "matching"} postings${what.company ? ` at ${what.company.replace(/\b\w/g, (c) => c.toUpperCase())}` : ""}${what.place ? ` in ${what.place.replace(/\b\w/g, (c) => c.toUpperCase())}` : ""} on file${what.sponsor ? " that don't refuse sponsorship" : ""}${noSponsor.length ? ` (${noSponsor.length} there say they do not sponsor visas: ${listed(noSponsor.map(nameOf), 5)})` : ""}, so nothing was queued. Say "find <role> jobs in <place>" to look wider.`, status: "none", intent, queued: [], refused: [] };
  } else list = given ? given.list : fromThread ?? threadList;
  // SERIAL-1440 (2): with no list on this thread the ask still gets an answer that says what to say, never a catch-all.
  if (!list.length && given) {
    return { reply: `${coverageLine(0, given.missing.length)} Not queued: ${listed(given.missing.map((r) => `${r.title}: ${r.reason}`), 8)}.`, status: "none", intent, queued: [], refused: given.missing, coverage: { queued: 0, total: given.missing.length } };
  }
  if (!list.length) {
    return { reply: `I can't apply to those yet because there's no list of postings in this thread, so nothing was queued. Name one ("apply to the <role> role at <Company>"), or say "find <role> jobs in <place>" and then "apply to these". Which role should I search for?`, status: "no_list", intent, queued: [], refused: [] };
  }
  let slice: ShortlistEntry[], note = given?.note ?? threadNote, numbered = "", beyond = "";
  const missing: Missing[] = given ? given.missing.slice() : [];
  if (ask.kind === "nth") {
    if (ask.i > list.length) return { reply: `I listed ${list.length}, so there is no ${["first", "second", "third", "fourth", "fifth"][ask.i - 1] ?? `#${ask.i}`} one; nothing was queued. Say which of the ${list.length} you mean.`, status: "none", intent };
    slice = list.slice(ask.i - 1, ask.i);
  } else if (ask.kind === "first") {
    if (ask.n < 1) return null;
    if (what) {
      // Every match goes through the screens below; the first N that pass are queued (never N cut before the screens).
      slice = list.slice();
      const want = ask.n;
      const order = rankedBy === "fit" ? "best fit for your confirmed facts first" : "newest first (I couldn't rank them by fit)";
      note = `${list.length < want ? `I found ${list.length} open, not ${want}. ` : ""}${sponsorNote(what, noSponsor, silent)}${skipNote(skipped, skipNone)}Ranked ${order}. `;
    } else {
      slice = list.slice(0, ask.n);
      if (ask.n > list.length) note = `I listed ${list.length}, not ${ask.n}, so these ${list.length}. `;
      // WO-G (fix 12): "top" is the order of the numbered list this thread showed; the targets are named by those numbers
      // before anything is prepared, so the person sees exactly which postings the ask means.
      if (slice.length <= 8) numbered = `From the list I showed, by its numbers: ${slice.map((e, i) => `#${i + 1} ${nameOf(e)}`).join("; ")}.`;
      // R10 fix 12: the rest of "the top N" is named from the same search one step wider, said as not on the list and not queued.
      if (ask.n > list.length && o.nearby) {
        const extra = (await o.nearby(ask.n - list.length, list).catch(() => [])).filter((e) => e && e.company && e.title);
        if (extra.length) {
          const one = extra.length === 1;
          beyond = `Not on that list, ${one ? "the nearest verified open match" : `the ${extra.length} nearest verified open matches`} just outside its place (checked open just now): ` +
            `${extra.map((e) => `${nameOf(e)}${e.location ? ` (${e.location})` : ""}`).join("; ")}. ${one ? "It is" : "They are"} not queued; say "apply to ${extra[0].company}" to add ${one ? "it" : "one"}.`;
        }
      }
    }
  } else if (ask.kind === "pick") {
    // FEATURE 1: "apply to 1 and 3": the positions on the list; one past its end is named, never guessed.
    const inRange = ask.is.filter((i) => i <= list.length), outRange = ask.is.filter((i) => i > list.length);
    if (!inRange.length) return { reply: `I listed ${list.length}, so there is no ${outRange.map((i) => `#${i}`).join(" or ")}; nothing was queued. Say which of the ${list.length} you mean.`, status: "none", intent };
    slice = inRange.map((i) => list[i - 1]);
    for (const i of outRange) missing.push({ job_id: null, company: "", title: `#${i}`, reason: `not on the list I showed (I listed ${list.length})` });
  } else if (ask.good) {
    // MASS APPLY END TO END: "the good ones": only what their confirmed facts fit, by the same fit the search ranks by. With
    // no confirmed facts to rank against, nothing is guessed: nothing is queued and the reply says how to answer instead.
    const sp = (() => { try { return scoringProfileFor({ facts: o.facts ?? [] }); } catch { return null; } })();
    if (!sp) return { reply: `I can't tell which of the ${list.length} I listed fit you: none of your facts are confirmed yet, so I have nothing to rank them against and I won't guess; nothing was queued. Say "apply to all of them", or name which ones ("apply to 1 and 3").`, status: "none", intent, queued: [], refused: [] };
    const recs = await Promise.all(list.map(async (e) => { try { return e.id && o.posting ? await o.posting(String(e.id)) : null; } catch { return null; } }));
    const fits = list.map((e, i) => { try { return fitOf({ ...(recs[i] ?? {}), title: recs[i]?.title ?? e.title, company: recs[i]?.company ?? e.company, location: recs[i]?.location ?? e.location }, sp); } catch { return null; } });
    slice = list.filter((_, i) => { const f = fits[i]; return !!f && !f.excluded && (f.bucket === "Match" || f.bucket === "Safety"); });
    if (!slice.length) return { reply: `None of the ${list.length} I listed is a strong fit for your confirmed facts, so nothing was queued. Say "apply to all of them", or name which ones ("apply to 1 and 3").`, status: "none", intent, queued: [], refused: [] };
    note = `${slice.length} of the ${list.length} I listed fit your confirmed facts (a match or better, nothing that rules you out): those ${slice.length === 1 ? "one" : String(slice.length)}. `;
  } else if (ask.filter) {
    // D-MS-2: "all remote ones": the listed postings that match, all of them, as one batch; none matching queues nothing.
    slice = list.filter((e) => matchesFilter(e, ask.filter!));
    if (!slice.length) {
      return { reply: `None of the ${list.length} I listed ${list.length === 1 ? "is" : "are"} ${ask.filter.said}, so nothing was queued. Say "apply to all of them", or name which ones ("apply to 1 and 3").`, status: "none", intent, queued: [], refused: [] };
    }
    if (slice.length < list.length) note = `${slice.length} of the ${list.length} I listed ${slice.length === 1 ? "is" : "are"} ${ask.filter.said}: those ${slice.length === 1 ? "one" : String(slice.length)}. `;
  } else if (what) {
    // R9-G: "find <role> in <place> and apply to all of them": every match (D-092), ranked as the search ranks.
    slice = list.slice();
    const order = rankedBy === "fit" ? "best fit for your confirmed facts first" : "newest first (I couldn't rank them by fit)";
    note = `I found ${list.length} open ${what.role || "matching"} posting${list.length === 1 ? "" : "s"}${what.place ? ` in ${what.place.replace(/\b\w/g, (c) => c.toUpperCase())}` : ""} on file. ${sponsorNote(what, noSponsor, silent)}${skipNote(skipped, skipNone)}Ranked ${order}. `;
  } else slice = list.slice();
  let total = slice.length + missing.length;
  const listedPicks: Pick[] = slice.map((e) => ({ job_id: e.id ?? undefined, url: e.url ?? undefined, company: e.company ?? undefined, title: e.title ?? undefined, location: e.location ?? undefined }));
  // FEATURE 1: each listed posting by its record on file; a closed one, or one not found with no link, is refused by name.
  // (A searched ask's postings were just read open from the file: no second read per posting.)
  const onFile = what || (given && !given.recheck) ? { ok: listedPicks, refused: [] } : await checkListed(listedPicks, o.posting);
  const picks: Pick[] = onFile.ok;
  missing.push(...onFile.refused);
  let apps: TrackedApp[];
  try { apps = trackedFromRows(await o.apps()); }
  catch { return { reply: "I couldn't read your applications just now, so I couldn't rule out one already sent to any of these; nothing was queued. Ask again in a minute.", status: "unreadable", intent }; }
  // Each posting through the same screens as a single ask, on its own: their current employer, this exact posting already applied to.
  const screened = screenPicks(picks, { apps, facts: o.facts ?? [], now: o.now, resolved: await answersOf(o) });
  // MASS APPLY: the searched ask takes the first N that passed every screen; the rest of the matches are not queued.
  // Only the matches up to the Nth that passed are this ask's: refusals past it are not named, and the count is of those.
  // R13 messy intent: a searched list handed in with its count (messyManyTurn) is cut the same way.
  if ((what && ask.kind === "first") || given?.n) {
    const want = given?.n ?? (ask as { n: number }).n, ok = new Set(screened.ok.map((p) => p.job_id));
    let kept = 0, cut = picks.length;
    for (let i = 0; i < picks.length; i++) if (ok.has(picks[i].job_id) && ++kept === want) { cut = i + 1; break; }
    const inAsk = new Set(picks.slice(0, cut).map((p) => p.job_id));
    screened.ok = screened.ok.filter((p) => inAsk.has(p.job_id));
    screened.refused = screened.refused.filter((r) => inAsk.has(r.posting.job_id ?? undefined));
    total = cut;
  }
  // SERIAL-1491: the possible-match question attaches to its own posting; the rest of the batch goes on.
  const asking = screened.refused.filter((r) => r.ask === "employer");
  const refused = [...missing, ...screened.refused.filter((r) => r.ask !== "employer").map((r) => ({ job_id: r.posting.job_id, company: r.posting.company, title: r.posting.title, reason: r.reason, said: r.said }))];
  // FEATURE 1: with no confirmed resume on file nothing can be prepared, so nothing is queued; each posting is named.
  const resumeMissing = screened.ok.length ? await noResume(o) : false;
  if (resumeMissing === "unknown") return { reply: `${coverageLine(0, total)} ${RESUME_UNREAD}`, status: "resume_unreadable", intent, queued: [], refused, coverage: { queued: 0, total } };
  // OWNER RULE (2026-10-26): never queued without a confirmed resume, prepare on or off.
  if (resumeMissing) {
    for (const p of screened.ok) refused.push({ job_id: p.job_id ?? null, company: String(p.company ?? ""), title: String(p.title ?? ""), reason: NO_RESUME_REASON });
    return { reply: `${coverageLine(0, total)} Not queued: ${listed(refused.map((r) => `${nameOf(r)}: ${r.said ?? r.reason}`), 8)}. ${NO_RESUME_NEXT}`, status: "no_resume", intent, queued: [], refused, coverage: { queued: 0, total } };
  }
  let queued: { job_id: string; company: string; title: string }[] = [], already = 0;
  if (screened.ok.length) {
    const pace = await readPace(o.limits);
    if (pace.unknown !== undefined) return { reply: PACE_UNKNOWN, status: "pace_unknown", intent, queued: [], refused };
    if (pace.limits?.unreadable !== undefined) return { reply: PACE_UNREADABLE(pace.limits.unreadable), status: "pace_unreadable", intent, queued: [], refused };
    const r = await queueWants(o.wants, o.userId, screened.ok, o.now, { limits: pace.limits, tz: o.tz });
    queued = r.items.map((w) => ({ job_id: w.posting_key, company: w.company, title: w.title }));
    already = r.already;
    for (const x of r.refused) refused.push({ job_id: x.posting.job_id, company: x.posting.company, title: x.posting.title, reason: x.reason, said: x.said });
  }
  const kick = queued.length && !resumeMissing ? await prepareFor(o, queued.map((q) => q.job_id)) : null;
  const parts: string[] = [coverageLine(queued.length, total, already)];
  // "at <company>": exactly that employer (our company records name no subsidiaries, so none are added); said by name.
  if (what?.company && queued.length) parts.push(`Companies included: ${[...new Set(queued.map((q) => q.company))].join(", ")} (only that employer; no subsidiaries are on record).`);
  if (queued.length) parts.push(`Queued ${queued.length}${total > queued.length ? ` of the ${total}` : ""}${given ? " you asked for" : ask.kind === "all" && !note ? " I listed" : ""}: ${listed(queued.map(nameOf))}.`);
  if (numbered && queued.length) parts.push(numbered);
  const ahead = prepareSentence(kick, queued.length);
  if (ahead) parts.push(ahead);
  if (resumeMissing && queued.length) parts.push(NO_RESUME_WAIT);
  if (already) parts.push(queued.length ? `${already} already in your queue, unchanged.` : `${already === slice.length ? (slice.length === 1 ? "That one is" : "Those are") : `${already} of them are`} already in your queue, so nothing changed.`);
  // The batch summary of the screen: counts and short reasons; held postings and the one question per missing fact.
  const gs = gateSummary(screened.gate, nameOf);
  const shownRefused = refused.filter((r) => !/^(screened out|held, not guessed)/.test(r.reason));
  if (shownRefused.length) parts.push(`Not queued: ${listed(byReason(shownRefused), 8)}.`);
  if (gs) parts.push(gs);
  if (asking.length) parts.push(askText(asking.map((r) => r.posting), o.facts ?? []));
  if (beyond) parts.push(beyond);
  const status = queued.length ? "queued" : already ? "already" : asking.length ? "asking_employer" : "refused";
  const tail = queued.length || already ? ` ${NOTHING_SENT_MANY(prepareRunsNow(o))}` : "";
  return { reply: `${note}${parts.join(" ")}${tail}`.trim(), status, intent, queued, refused, coverage: { queued: queued.length, total }, screen: screened.gate, ...(kick ? { prepare: kick } : {}),
    ...(asking.length ? { ask: asking.map((r) => ({ job_id: r.posting.job_id, url: r.posting.url, company: r.posting.company, title: r.posting.title })) } : {}) };
}

// ---------------------------------------------------------------------------------- the possible-match question (SERIAL-1490/1491)
const answersOf = async (o: { employerAnswers?: ApplyChatDeps["employerAnswers"] }): Promise<EmployerAnswer[]> => { try { return (await o.employerAnswers?.()) ?? []; } catch { return []; } };
const factAbout = (company: string, facts: any[]) => {
  const f = (facts ?? []).find((x) => x && !x.needs_confirmation && x.status !== "draft" && /\b(work|employ|current|now|present)/i.test(String(x.text ?? x.value ?? "")));
  return f ? String(f.text ?? f.value ?? "").slice(0, 160) : null;
};
// One question per posting held back; with several, the answer names the company ("Acme Robotics: no").
function askText(postings: { job_id: string | null; company: string; title: string }[], facts: any[]): string {
  const one = postings.length === 1;
  const qs = postings.map((p) => `${p.title || "the posting"} at ${p.company}: ${employerQuestion(p.company)}`);
  const basis = factAbout(postings[0].company, facts);
  return `${one ? "One question before I queue it" : `${postings.length} questions before I queue these`}${basis ? ` (you told me: "${basis}")` : ""}: ${qs.join(" ")} ` +
    `Reply ${one ? '"yes" or "no"' : `with the company and yes or no ("${postings[0].company}: no")`}; nothing is queued there until you do.`;
}
export const EMPLOYER_ASK_INTENT = "career_apply_employer_ask";
export const EMPLOYER_ANSWER_INTENT = "career_apply_employer_answer";
// Where the thread's last word and the person's earlier answers are kept: agent_messages meta (the handler writes
// employer_question on the asking reply and employer_answers on the answering one).
export interface EmployerAskStore {
  lastAssistant(threadId: string): Promise<{ intent: string | null; meta: Record<string, any> } | null>;
  answers(threadId: string): Promise<EmployerAnswer[]>;
}
// deno-lint-ignore no-explicit-any
export function supabaseEmployerAskStore(admin: any): EmployerAskStore {
  const rows = async (threadId: string, limit: number) => {
    const r = await admin.from("agent_messages").select("meta").eq("thread_id", threadId).eq("role", "assistant").order("id", { ascending: false }).limit(limit);
    if (r.error) throw new Error(`read the thread's replies: ${r.error.message}`);
    return (r.data ?? []) as { meta: Record<string, any> | null }[];
  };
  return {
    async lastAssistant(threadId) {
      const [row] = await rows(threadId, 1);
      return row ? { intent: row.meta?.intent ?? null, meta: row.meta ?? {} } : null;
    },
    async answers(threadId) {
      const out: EmployerAnswer[] = [];
      for (const row of (await rows(threadId, 200)).reverse()) for (const a of (row.meta?.employer_answers ?? []) as any[]) if (a?.company) out.push({ company: String(a.company), is_employer: !!a.is_employer });
      return out;
    },
  };
}
export function memoryEmployerAskStore(messages: { role: string; thread_id: string; meta?: Record<string, any> | null }[]): EmployerAskStore {
  const mine = (threadId: string) => messages.filter((m) => m.role === "assistant" && m.thread_id === threadId);
  return {
    async lastAssistant(threadId) { const row = mine(threadId).at(-1); return row ? { intent: row.meta?.intent ?? null, meta: row.meta ?? {} } : null; },
    async answers(threadId) { return mine(threadId).flatMap((m) => ((m.meta?.employer_answers ?? []) as any[]).map((a) => ({ company: String(a.company), is_employer: !!a.is_employer }))); },
  };
}
// The answer, if this text is one: yes (it is where they work) or no (it is not), with the company when they name it.
// A bare yes or no, or one followed by its own words ("no, I don't work there"); "no idea what you mean" is not an answer.
const YES_ANS = /^(?:(?:yes|yep|yeah|yup)(?=$|[,.!;:]| (?:it is|that'?s|i (?:do|still)? ?work|i work|correct|right|i do))|it is|that'?s (?:right|correct|where i work)|i (?:do|still) work there|i work there|that'?s my (?:employer|company)|correct|right)\b/;
const NO_ANS = /^(?:(?:no|nope|nah)(?=$|[,.!;:]| (?:i (?:don'?t|do not|no longer) work|i left|it'?s not|it isn'?t|that'?s not|not (?:my|where)|wrong|i don'?t))|it'?s not|it isn'?t|that'?s not (?:my|where)|i (?:don'?t|do not|no longer) work (?:there|at|for)|i left|not (?:my|where i) (?:employer|work)|not any ?more)\b/;
export function employerAnswerAsk(message: string): { kind: "yes" | "no"; company: string | null } | null {
  const raw = String(message ?? "").trim();
  const m = /^([A-Za-z][\w&.'’ -]{0,80}?)\s*[:,-]\s*(.+)$/.exec(raw);
  const company = m && !/^(yes|no|nope|yeah|yep)\b/i.test(m[1]) ? m[1].trim() : null;
  const t = (company ? m![2] : raw).toLowerCase().replace(/[’`]/g, "'").replace(/[!.]+$/, "").replace(/\s+/g, " ").trim();
  const kind = answerKind(t);
  return kind ? { kind, company } : null;
}
// Owner rules (2026-10-29): a yes or no followed by more words ("yes, send them", "yes, but", "no, don't send them", "yeah
// right") answers only when those words are that answer's own ("no, I don't work there", "yes, that's right"); anything
// else (a hedge, a condition, sarcasm, an unrelated instruction) is not an answer: nothing is queued and no fact recorded.
function answerKind(t: string): "yes" | "no" | null {
  if (/^(?:yeah|yea|ya|yes),? right\b/.test(t)) return null;
  const more = /^(?:yes|yep|yeah|yup|no|nope|nah)\s*[,.!;:]+\s*(.+)$/.exec(t);
  if (more) {
    const own = answerKind(more[1]);
    return own && own === (/^(?:yes|yep|yeah|yup)\b/.test(t) ? "yes" : "no") && !/^(?:yes|yep|yeah|yup|no|nope|nah)\b/.test(more[1]) ? own : null;
  }
  if (YES_ANS.test(t) && !/\bnot\b/.test(t.split(/[,;]/)[0])) return "yes";
  if (NO_ANS.test(t)) return "no";
  return null;
}
export type EmployerAnswerResult = { reply: string; status: "queued" | "already" | "refused" | "is_employer" | "which" | "stands" | "pace_unknown" | "pace_unreadable" | "unreadable"; intent: string; pending?: EmployerQuestion[]; answers?: EmployerAnswer[] };
// The turn that answers the question, only while the question is this thread's last word; a repeated yes or no right after
// the answer is told that the answer stands (nothing asked again, nothing queued twice).
export async function employerAnswerTurn(o: Omit<ApplyChatDeps, "postings" | "shortlist"> & { threadId: string; store: EmployerAskStore }): Promise<EmployerAnswerResult | null> {
  const ans = employerAnswerAsk(o.message);
  if (!ans) return null;
  const last = await o.store.lastAssistant(o.threadId);
  if (!last) return null;
  if (last.intent === EMPLOYER_ANSWER_INTENT && !ans.company) {
    const prior = (last.meta.employer_answers ?? []) as EmployerAnswer[];
    if (!prior.length) return null;
    const lines = prior.map((a) => a.is_employer ? `${a.company} is where you work, so nothing was queued there` : `${a.company} was queued once`);
    return { reply: `That stands: ${lines.join("; ")}. Nothing was asked again and nothing more was queued.`, status: "stands", intent: EMPLOYER_ANSWER_INTENT, answers: prior };
  }
  if (last.intent !== EMPLOYER_ASK_INTENT) return null;
  const pending = ((last.meta.employer_question ?? []) as EmployerQuestion[]).filter((q) => q && q.company);
  if (!pending.length) return null;
  const chosen = ans.company ? pending.filter((q) => sameCompany(q.company, ans.company)) : pending.length === 1 ? pending : [];
  if (!chosen.length) {
    const names = pending.map((q) => q.company);
    return { reply: `Which one? ${names.map((n) => `${n}: ${employerQuestion(n)}`).join(" ")} Reply with the company and yes or no ("${names[0]}: no").`, status: "which", intent: EMPLOYER_ASK_INTENT, pending };
  }
  const rest = pending.filter((q) => !chosen.includes(q));
  const answers: EmployerAnswer[] = chosen.map((q) => ({ company: q.company, is_employer: ans.kind === "yes" }));
  const intent = rest.length ? EMPLOYER_ASK_INTENT : EMPLOYER_ANSWER_INTENT;
  const more = rest.length ? ` Still open: ${rest.map((q) => `${q.company}: ${employerQuestion(q.company)}`).join(" ")}` : "";
  if (ans.kind === "yes") {
    return { reply: `Noted: ${chosen.map((q) => q.company).join(", ")} is where you work now, so ${chosen.map(nameOf).join("; ")} stays out of your queue; nothing was queued.${more}`, status: "is_employer", intent, pending: rest, answers };
  }
  let apps: TrackedApp[];
  try { apps = trackedFromRows(await o.apps()); }
  catch { return { reply: "I couldn't read your applications just now, so I couldn't rule out one already sent there; nothing was queued. Say no again in a minute.", status: "unreadable", intent: EMPLOYER_ASK_INTENT, pending }; }
  const resolved = [...await answersOf(o), ...answers];
  // The posting screen needs the posting's own record: read it again (the question only kept its identity). A closed one is
  // refused by checkListed; a record that cannot be read leaves the pick as it was, and the screen runs on what is known.
  const onFile = await checkListed(chosen.map((q) => ({ job_id: q.job_id ?? undefined, url: q.url, company: q.company, title: q.title })), o.posting);
  const picks: Pick[] = onFile.ok;
  const screened = screenPicks(picks, { apps, facts: o.facts ?? [], now: o.now, resolved });
  const refused = [...onFile.refused.map((r) => `${nameOf(r)}: ${r.reason}`), ...screened.refused.map((r) => `${nameOf(r.posting)}: ${r.said ?? r.reason}`)];
  let queued: string[] = [], already = 0;
  if (screened.ok.length) {
    const pace = await readPace(o.limits);
    if (pace.unknown !== undefined) return { reply: PACE_UNKNOWN, status: "pace_unknown", intent: EMPLOYER_ASK_INTENT, pending };
    if (pace.limits?.unreadable !== undefined) return { reply: PACE_UNREADABLE(pace.limits.unreadable), status: "pace_unreadable", intent: EMPLOYER_ASK_INTENT, pending };
    const r = await queueWants(o.wants, o.userId, screened.ok, o.now, { limits: pace.limits, tz: o.tz });
    queued = r.items.map(nameOf); already = r.already;
    for (const x of r.refused) refused.push(`${nameOf(x.posting)}: ${x.said ?? x.reason}`);
  }
  const parts: string[] = [];
  if (queued.length) parts.push(`Noted, not your employer. Queued: ${queued.join("; ")}.`);
  if (already) parts.push(`Already in your queue, unchanged.`);
  if (refused.length) parts.push(`Not queued: ${refused.join("; ")}.`);
  const tail = queued.length || already ? ` ${NOTHING_SENT_MANY(prepareRunsNow(o))}` : "";
  return { reply: `${parts.join(" ")}${more}${tail}`.trim(), status: queued.length ? "queued" : already ? "already" : "refused", intent, pending: rest, answers };
}

// ------------------------------------------------------------------------------------- FEATURE E2E: links and boards
// "apply me to this: <link>": the posting the link names (on file, or read from its ATS now and stored), then the single
// ask's screens. A link to a posting its board no longer lists, or a board that cannot be read, queues nothing and says so.
async function linkApplyTurn(o: ApplyChatDeps): Promise<ApplyChatResult | null> {
  const intent = APPLY_QUEUE_INTENT;
  const ask = linkAsk(o.message);
  if (!ask) {
    const named = possessiveAsk(o.message);
    return named ? await roleFromBoard(o, named.company, named.role, true) : null;
  }
  const found = await postingForLink({ ask, db: o.link!.db, fetchFeed: o.link!.fetchFeed, now: o.now }).catch((e) => ({ kind: "unreadable" as const, why: String(e?.message ?? e) }));
  if (found.kind === "unreadable") {
    return { reply: `${coverageLine(0, 1)} I couldn't read that posting from ${ask.family === "ashby" ? "Ashby" : ask.family === "lever" ? "Lever" : "Greenhouse"} just now, so nothing was queued. Send the link again in a minute.`, status: "unreadable", intent, coverage: { queued: 0, total: 1 } };
  }
  if (found.kind === "not_on_board" || found.kind === "closed") {
    return { reply: `${coverageLine(0, 1)} Not queued: ${ask.url} is not among the open postings its board lists right now (it may have closed), so there is nothing to apply to.`, status: "none", intent, coverage: { queued: 0, total: 1 } };
  }
  return await applyPicked(o, found.posting);
}

// R9-G (e2e E05): several posting links in one apply ask ("apply to these 20: <links>"): each posting its link names (on file,
// or read from its ATS now and stored, as linkApplyTurn does for one), then ONE batch through applyManyTurn: one card of
// what is prepared, each application bound to its own payload hash when the card is built. Every link of the message (D-092);
// one no board lists, or one no reader knows is named with its reason, never guessed at.
async function linksApplyTurn(o: ApplyChatDeps, many: { asks: LinkAsk[]; unread: string[] }): Promise<ApplyChatResult> {
  const take = many.asks;
  const missing: Missing[] = many.unread.map((u) => ({ job_id: null, company: "", title: u, reason: "not a posting link I can read (Greenhouse, Lever or Ashby)" }));
  const found = await Promise.all(take.map((ask) => postingForLink({ ask, db: o.link!.db, fetchFeed: o.link!.fetchFeed, now: o.now })
    .catch((e) => ({ kind: "unreadable" as const, why: String(e?.message ?? e) }))));
  const list: ShortlistEntry[] = [], seen = new Set<string>();
  found.forEach((f, i) => {
    const url = take[i].url;
    if (f.kind === "unreadable") missing.push({ job_id: null, company: "", title: url, reason: "its board could not be read just now" });
    else if (f.kind !== "found") missing.push({ job_id: null, company: "", title: url, reason: "not among the open postings its board lists (it may have closed)" });
    else if (!seen.has(String(f.posting.job_id))) {
      seen.add(String(f.posting.job_id));
      list.push({ id: f.posting.job_id, title: f.posting.title, company: f.posting.company, location: f.posting.location ?? null, url: f.posting.url ?? url });
    }
  });
  return (await applyManyTurn(o, { list, missing, note: "" }))!;
}

// A role at a company with nothing on file: the company's registered board (121 BOARD_REGISTRY), read now. Exactly one
// open posting whose title carries every word of the role is queued only when the person named it by the company's
// possessive and the board is the registry's; more than one, or none, is listed with links and nothing is queued.
async function roleFromBoard(o: ApplyChatDeps, company: string, role: string, mayQueue = false): Promise<ApplyChatResult | null> {
  const intent = APPLY_QUEUE_INTENT;
  const r = await postingsForRole({ company, role, fetchFeed: o.link!.fetchFeed }).catch(() => null);
  if (!r) return null; // no registered board: the router answers as before
  if ("why" in r) return { reply: `${coverageLine(0, 1)} I couldn't read ${r.board.company}'s job board just now, so nothing was queued. Ask again in a minute, or paste the posting's link.`, status: "unreadable", intent, coverage: { queued: 0, total: 1 } };
  if (!r.hits.length) return { reply: `${coverageLine(0, 1)} ${r.board.company}'s job board lists no open posting for "${role}" right now, so nothing was queued. Paste the posting's link if you have it.`, status: "none", intent, coverage: { queued: 0, total: 1 } };
  if (r.hits.length > 1 || !mayQueue) {
    const list = r.hits.slice(0, 5).map((p, i) => `${i + 1}. ${p.title}${p.location ? ` (${p.location})` : ""}: ${p.url}`).join("\n");
    return { reply: `${r.board.company}'s job board lists ${r.hits.length === 1 ? "one open posting" : `${r.hits.length} open postings`} for "${role}":\n${list}\nSay "apply me to <link>" with the one you want; nothing was queued yet.`, status: "which", intent };
  }
  const p = r.hits[0], at = new Date(o.now).toISOString();
  const posting = { ...p, provider: r.board.provider, board: r.board.board.toLowerCase(), first_seen_at: at, last_seen_at: at, closed_at: null };
  const onFile = await o.link!.db.get(p.job_id).catch(() => null);
  if (onFile) posting.first_seen_at = onFile.first_seen_at;
  await o.link!.db.put(posting);
  return await applyPicked(o, posting);
}
