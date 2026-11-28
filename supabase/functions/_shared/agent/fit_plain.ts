// S3 r12i (dev H022, 2026-11-28): a skills-fit question (do the skills they named fit a given role) is answered from what
// the person said, and needs no search (D-100: search_jobs' description says so; on trunk that is steering only). When the model
// searched anyway and the search found nothing, the turn read no evidence: its only units say the search was empty (and, maybe,
// general entry-route knowledge). The reply pipeline then ran on a turn that rests on no posting, dropped the sentences mapping their
// stated skills, and D-101's floor put "I searched for ... found 0 postings" in place of the answer.
// The ruling here: on such a turn code keeps, from the model's draft, only what it can check against the person's own words
// (fitKept): a sentence naming no employer, posting, place, pay or application status, no name or figure they did not say, and no
// skill or experience credited to them that their words do not hold. When no kept sentence maps one of their stated terms, the
// turn goes the trunk way (the pipeline and D-101's floor). What the search found is code's to say: code's one searched line
// (floor_reply.ts searchedLine, under every B1 rule) follows the answer. No floor, no next-step line: they did not ask for a search.
// Review of #884 (B1): the plain path once kept every sentence but the search reports, so an invented posting ("Zorblax Corp has a
// Data Analyst opening …"), an unstated skill ("your … Tableau certification") and a status claim ("You applied there last week")
// stood beside "found 0 postings".
import { searchedLine, stem } from "./floor_reply.ts";
import { STATE_NAMES, US_CITIES } from "../posting_place.ts";
import type { EvidenceUnit } from "./reply_pipeline.ts";

// About their own skills, experience or background, and how it fits, matches or maps to a role or field.
const SELF = /(?<![\p{L}])(?:my|i|i've|i'm|me|mine)(?![\p{L}])/iu;
const THEIRS = /(?<![\p{L}])(?:skills?|skillset|experience|background|strengths?|qualifications?|tools?|stack|coursework|degree|projects?)(?![\p{L}])/iu;
const FIT = /(?<![\p{L}])(?:match(?:es)?|fit(?:s)?|map(?:s)?|transfer(?:s)?|translate(?:s)?|align(?:s)?|relevant|line\s+up|lines\s+up|qualif(?:y|ies)|suited|useful\s+for|count\s+(?:for|toward)|carry\s+over)(?![\p{L}])/iu;
// A request for postings, openings or a search, roles in the plural, an employer ("at Stripe", "Ramp's"), a place ("in Denver"), or
// an apply: a search ask, never this path (review of #884, B1).
const FIND = /(?<![\p{L}])(?:find|search|show|look\s+for|pull|list|get|any)(?![\p{L}])[^?.!]{0,40}(?<![\p{L}])(?:jobs?|roles?|openings?|postings?|internships?|positions?|listings?)(?![\p{L}])|(?<![\p{L}])(?:jobs|roles|openings?|postings?|listings?|positions|internships|vacanc(?:y|ies)|hiring|near|nearby|remote|onsite|apply|applying|application|where\s+(?:can|should)\s+i)(?![\p{L}])/iu;
const AT_EMPLOYER = /(?<![\p{L}])at\s+\p{Lu}[\p{L}&.-]*|(?<![\p{L}])\p{Lu}[\p{L}&.-]*['’]s(?![\p{L}])/u;
const IN_PLACE = /(?<![\p{L}])(?:in|near|around|at)\s+([\p{L}.]+(?:\s+[\p{L}.]+){0,2})/giu;
function namesPlace(t: string): boolean {
  const low = String(t ?? "").toLowerCase();
  for (const m of low.matchAll(IN_PLACE)) {
    const ws = m[1].split(/\s+/);
    for (let n = ws.length; n >= 1; n--) { const ph = ws.slice(0, n).join(" ").replace(/[.]+$/, ""); if (US_CITIES.has(ph) || Object.values(STATE_NAMES).includes(ph)) return true; }
  }
  return false;
}
export function skillsFitAsk(message: string): boolean {
  const m = String(message ?? "").replace(/[’`]/g, "'");
  // (an employer named mid-sentence; a capital opening the message is no name)
  const employer = AT_EMPLOYER.test(m.replace(/^\W*\p{Lu}/u, (c) => c.toLowerCase()));
  return SELF.test(m) && THEIRS.test(m) && FIT.test(m) && !FIND.test(m) && !employer && !namesPlace(m);
}
// The turn read nothing but empty searches (and code's own general-knowledge suggestion units): no posting, page or other record.
export function onlyEmptySearch(units: readonly EvidenceUnit[]): boolean {
  const ev = units.filter((u) => (u.kind === "page" || u.kind === "chat") && u.source !== "an earlier reply in this chat");
  return ev.length > 0 && ev.every((u) => u.empty === true);
}
// A sentence reporting a search or what it found ("I found 0 postings for ...", "The search returned nothing", "No openings came up").
// A caveat that no live posting was read ("I haven't looked at a live posting", "not checked against a posting") is no report: it stays.
const SEARCH_VERB = /(?<![\p{L}])(?:search(?:ed|es|ing)?|found|returned|turned\s+up|came\s+(?:up|back)|showed\s+up|looked)(?![\p{L}])/iu;
const RESULT_WORD = /(?<![\p{L}])(?:postings?|openings?|listings?|results?|matches|jobs?|roles?|nothing|none|no|zero)(?![\p{L}])|(?<![\p{L}\p{N}])\d+(?![\p{N}])/iu;
const CAVEAT = /(?<![\p{L}])(?:haven'?t|have\s+not|hasn'?t|didn'?t|did\s+not|not|never|without)\s+(?:yet\s+)?(?:been\s+)?(?:looked|checked|compared|read|seen|verified)(?:\s+(?:at|against|with))?\s+(?:a|any|the|one|live|specific|current|real)?\s*(?:live\s+|specific\s+|current\s+|real\s+)?(?:postings?|openings?|listings?|job\s+ads?)(?![\p{L}])/iu;
const CAVEAT_2 = /(?<![\p{L}])not\s+(?:from\s+|based\s+on\s+|tied\s+to\s+)?(?:a|any)\s+(?:specific|live|particular|real|single)\s+(?:posting|job\s+ad)(?:'s|s)?(?![\p{L}])/iu;
export const caveat = (s: string) => { const t = String(s ?? "").replace(/[’`]/g, "'"); return CAVEAT.test(t) || CAVEAT_2.test(t); };
export const reportsSearch = (s: string) => !caveat(s) && SEARCH_VERB.test(s) && RESULT_WORD.test(s);

// ------------------------------------------------------------------------------------------------- what may stand (review B1)
// An employer, a posting, a place, pay, an application status or an outcome: never in a kept sentence (a caveat that no posting was
// read aside).
const NOT_THEIRS = /(?<![\p{L}])(?:postings?|openings?|listings?|vacanc(?:y|ies)|hiring|hire[sd]?|recruit\w*|employers?|compan(?:y|ies)|appl(?:y|ied|ies|ying|ication|ications)|submit\w*|sent|queued|approv\w*|interview\w*|offers?|offered|reject\w*|accept\w*|status|shortlist\w*|tracker|already\s+in|pay|pays|paid|salary|salaries|wage|wages|compensation|earn\w*|\$|€|£)(?![\p{L}])/iu;
const GENERIC = /(?<![\p{L}])(?:most|many|some|nearly\s+all|almost\s+all|typical|plenty\s+of|a\s+lot\s+of|lots\s+of)\s+(?:[\p{L}-]+\s+){0,3}?(?:postings|employers|companies|openings|job\s+ads|hiring\s+managers|recruiters)(?![\p{L}])/giu;
const COMMON_START = new Set(["your", "you", "you're", "you've", "the", "these", "those", "that", "that's", "this", "both", "all", "and", "as", "it", "its", "it's", "for", "with", "each", "so", "plus", "also", "in", "most", "many", "some", "while", "since", "because", "if", "i", "i'd", "i'm", "i've", "i'll", "there", "there's", "here", "here's", "what", "which", "a", "an", "my", "they", "together", "from", "on", "given", "overall", "typically", "usually", "often", "along", "beyond", "between", "yes", "no", "sure", "great", "good", "nice", "taken", "put", "lead", "want", "would", "should", "do", "is", "are", "that'll", "one", "two", "three", "every", "data", "analysts", "analyst", "business", "roles", "role", "work", "general", "based", "going", "before", "for", "to", "then", "next", "start", "try", "focus", "consider"]);
const words = (t: string) => (String(t ?? "").toLowerCase().replace(/[’`]/g, "'").match(/[\p{L}\p{N}][\p{L}\p{N}+#'.-]*/gu) ?? []).map((w) => w.replace(/[.']+$/, ""));
const STOPWORDS = new Set(["the", "and", "for", "with", "you", "your", "yours", "have", "has", "had", "are", "was", "were", "that", "this", "these", "those", "from", "into", "all", "both", "also", "too", "of", "to", "in", "on", "a", "an", "or", "as", "at", "by", "it", "its", "years", "year", "experience", "skills", "skill", "background", "work", "worth", "solid", "strong", "own", "real", "hands-on", "practical", "past", "prior", "recent",
  // (generic words for what they have, never a skill of their own: "all three of your tools", "your core skill set")
  "tools", "tool", "toolkit", "skillset", "set", "abilities", "ability", "stack", "strengths", "strength", "qualifications", "knowledge", "history", "time", "months", "month",
  "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "core", "main", "key", "existing", "current", "technical", "combination", "mix", "these", "those", "listed", "named", "stated", "mentioned"]);
// What follows "your" (or "you know / used / did") up to its verb or a stop: what the sentence credits to them.
const CREDIT = /(?<![\p{L}])(?:your|you(?:'ve|\s+have)?\s+(?:already\s+|also\s+)?(?:know|knew|use|used|have|had|did|done|built|ran|run|do|bring))\s+([^,.;:!?()]+?)(?=\s+(?:is|are|was|were|cover|covers|match|matches|map|maps|fit|fits|line|lines|align|aligns|translate|translates|transfer|transfers|give|gives|show|shows|make|makes|count|counts|carry|carries|would|will|could|can|should|help|helps|apply|applies|stand|stands|speak|speaks|point|points|tie|ties|feed|feeds|directly|nicely|well|all|both|relate|relates|line\s+up|lines\s+up|which|that|with|to|for|as|into|through|like|against|and\s+(?:the|a|an))(?![\p{L}])|[,.;:!?()]|$)/giu;
export function fitKept(sentence: string, theirs: string, ask = ""): boolean {
  const s = String(sentence ?? "").replace(/[’`]/g, "'").replace(/\*+/g, "").trim();
  if (!/\p{L}/u.test(s)) return false;
  const said = `${theirs}\n${ask}`, saidWords = new Set(words(said).map(stem));
  const has = (w: string) => saidWords.has(stem(w));
  // (general knowledge of the field, "most data analyst postings ask for SQL", "many employers want Excel", names no posting: it may
  // stand when nothing else in it does; a named one, a place or a figure is still refused below)
  if (NOT_THEIRS.test(s.replace(GENERIC, " ")) && !caveat(s)) return false;
  if (namesPlace(s)) return false;
  // (a figure they did not say)
  for (const n of s.match(/\d+(?:[.,]\d+)?/g) ?? []) if (!new RegExp(`(?<![\\d.,])${n.replace(/[.]/g, "\\.")}(?![\\d])`).test(said)) return false;
  // (a name they did not say: every capitalized word, the first one too unless it is a common opener)
  const toks = s.match(/[\p{L}][\p{L}\p{N}+#.&'-]*/gu) ?? [];
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i].replace(/[.']+$/, "");
    if (!/^\p{Lu}/u.test(t) || t === "I" || /^I'/.test(t)) continue;
    if (i === 0 && COMMON_START.has(t.toLowerCase())) continue;
    if (!has(t)) return false;
  }
  // (what it credits to them: every content word in their words)
  for (const m of s.matchAll(CREDIT)) for (const w of words(m[1])) if (w.length > 2 && !STOPWORDS.has(w) && !/^\d/.test(w) && !has(w)) return false;
  return true;
}
const MAPS = /(?<![\p{L}])(?:match(?:es|ed)?|fits?|cover(?:s|ed)?|line(?:s)?\s+up|relevant|maps?|translates?|transfers?|aligns?|uses?|used|involves?|core|suits?|pairs?|counts?|helps?|applies|carr(?:y|ies)\s+over|ties?\s+(?:in|to)|lines\s+up|overlap\w*|directly|same\s+as|for\s+(?:pulling|building|querying|cleaning|analy\w+|checking|reporting|dashboards?|visuali\w+))(?![\p{L}])/iu;
// The kept answer, or null when it maps none of their stated terms (the turn then goes the trunk way).
export function fitKeptText(reply: string, theirs: string, ask = ""): string | null {
  const statedTerms = new Set(words(theirs).filter((w) => w.length > 1 && !STOPWORDS.has(w) && !COMMON_START.has(w) && !["know", "did", "used", "use", "i've", "i'm"].includes(w)).map(stem));
  let maps = false;
  const out = String(reply ?? "").split("\n").map((line) => {
    const bullet = /^\s*(?:[-*•]|\d+[.)])\s+/.exec(line)?.[0] ?? "";
    const stated = (x: string) => words(x).some((w) => statedTerms.has(stem(w)));
    // (a sentence that fails whole: its own clauses that pass and name a term they stated stand, each as a sentence)
    const clauses = (x: string) => x.replace(/[.!]+$/, "").split(/;\s+|:\s+|,\s+(?:and|but|so|while)\s+|\s+[\u2014\u2013]\s+/).map((c) => c.trim())
      .filter((c) => /\p{L}/u.test(c) && stated(c) && !reportsSearch(c) && fitKept(c, theirs, ask)).map((c) => `${c.charAt(0).toUpperCase()}${c.slice(1)}.`);
    const kept = line.slice(bullet.length).split(/(?<=[.!?])[ \t]+/).filter((x) => /\p{L}/u.test(x))
      .flatMap((x) => !reportsSearch(x) && fitKept(x, theirs, ask) ? [x] : clauses(x));
    // (it answers only when a kept sentence ties a term they stated to the work: "Business analyst and reporting analyst are other
    // common titles" names their "reporting" and answers nothing; r12i-rv4-probe-1 at 1aa00596a)
    for (const x of kept) if (stated(x) && MAPS.test(x)) maps = true;
    return kept.length ? `${bullet}${kept.join(" ")}` : "";
  }).join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return maps && out ? out : null;
}
// The plain-path reply: the kept answer, then code's searched line, once.
export function fitPlainReply(kept: string, emptyQuery: string, message: string): string {
  const line = searchedLine(emptyQuery, 0, message);
  const k = String(kept ?? "").trim();
  return k.includes(line) ? k : k ? `${k}\n\n${line}` : line;
}
