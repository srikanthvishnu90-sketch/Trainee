// S3 r12i (dev H022, 2026-11-28): a skills-fit question ("which of my skills match a data analyst role?") is answered from what
// the person said, and needs no search (D-100: search_jobs' description says so; on trunk that is steering only). When the model
// searched anyway and the search found nothing, the turn read no evidence: its only units say the search was empty (and, maybe,
// general entry-route knowledge). The reply pipeline then ran on a turn that rests on no posting, dropped the sentences mapping their
// stated skills, and D-101's floor put "I searched for ... found 0 postings" in place of the answer.
// The ruling here: such a turn is the plain path the question would have taken without the search (an advice turn: tags stripped, no
// support check, as on trunk when no search ran). What the search found is code's to say, never the model's: the model's sentences
// that report a search or its results go, and code's one searched line (floor_reply.ts searchedLine, under every B1 rule) follows the
// answer. No floor, no next-step line: they did not ask for a search.
import { searchedLine } from "./floor_reply.ts";
import type { EvidenceUnit } from "./reply_pipeline.ts";

// About their own skills, experience or background, and how it fits, matches or maps to a role or field.
const SELF = /(?<![\p{L}])(?:my|i|i've|i'm|me|mine)(?![\p{L}])/iu;
const THEIRS = /(?<![\p{L}])(?:skills?|skillset|experience|background|strengths?|qualifications?|tools?|stack|coursework|degree|projects?)(?![\p{L}])/iu;
const FIT = /(?<![\p{L}])(?:match(?:es)?|fit(?:s)?|map(?:s)?|transfer(?:s)?|translate(?:s)?|align(?:s)?|relevant|line\s+up|lines\s+up|qualif(?:y|ies)|suited|useful\s+for|count\s+(?:for|toward)|carry\s+over|apply\s+to\s+(?:a|an|the)\s)(?![\p{L}])/iu;
// A request for postings, openings or a search, or a place or employer to search in: a search ask, never this path.
const FIND = /(?<![\p{L}])(?:find|search|show|look\s+for|pull|list|get|any)(?![\p{L}])[^?.!]{0,40}(?<![\p{L}])(?:jobs?|roles?|openings?|postings?|internships?|positions?|listings?)(?![\p{L}])|(?<![\p{L}])(?:openings?|postings?|listings?|hiring|near|nearby|remote|apply\s+(?:for|me)|where\s+(?:can|should)\s+i\s+apply)(?![\p{L}])/iu;
export function skillsFitAsk(message: string): boolean {
  const m = String(message ?? "").replace(/[’`]/g, "'");
  return SELF.test(m) && THEIRS.test(m) && FIT.test(m) && !FIND.test(m);
}
// The turn read nothing but empty searches (and code's own general-knowledge suggestion units): no posting, page or other record.
export function onlyEmptySearch(units: readonly EvidenceUnit[]): boolean {
  const ev = units.filter((u) => (u.kind === "page" || u.kind === "chat") && u.source !== "an earlier reply in this chat");
  return ev.length > 0 && ev.every((u) => u.empty === true);
}
// A sentence reporting a search or what it found ("I found 0 postings for ...", "The search returned nothing", "No openings came up").
const SEARCH_VERB = /(?<![\p{L}])(?:search(?:ed|es|ing)?|found|returned|turned\s+up|came\s+(?:up|back)|showed\s+up|looked)(?![\p{L}])/iu;
const RESULT_WORD = /(?<![\p{L}])(?:postings?|openings?|listings?|results?|matches|jobs?|roles?|nothing|none|no|zero)(?![\p{L}])|(?<![\p{L}\p{N}])\d+(?![\p{N}])/iu;
export const reportsSearch = (s: string) => SEARCH_VERB.test(s) && RESULT_WORD.test(s);
// The plain-path reply: the model's answer with its search reports taken out, then code's searched line, once.
export function fitPlainReply(reply: string, emptyQuery: string, message: string): string {
  const line = searchedLine(emptyQuery, 0, message);
  const kept = String(reply ?? "").split("\n").map((l) => l.split(/(?<=[.!?])[ \t]+/).filter((s) => !reportsSearch(s)).join(" "))
    .join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return kept ? `${kept}\n\n${line}` : line;
}
