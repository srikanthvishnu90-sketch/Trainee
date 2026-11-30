// SLOP-1 (internal slop test, 2026-11-30, S0017; D-024: every action ends with proof, or the reply says it is unconfirmed). A reply
// on code's path said "Your one-page interview prep File: 5 questions..." with no File created this turn and no link. The brain's
// replies are held to their tool calls (agent/loop.ts unbackedClaims); this holds every other reply to the same rule, with the same
// detector (review of #915: one detector, agent/loop.ts fileClaimPieces, whose negation and conditions are read in the claim's own
// clause, so "I couldn't find the role but I made your File" still claims one). A piece that names a File, page, PDF or tracker as
// made stands only when a File was made this turn AND that File's link is in the reply. Otherwise the claim is rewritten: a
// "... File:" headline loses the word File (what it lists is still said), any other claiming piece goes, and the reply says plainly
// that no File was made. Pure.
import { fileClaimPieces } from "./agent/loop.ts";
import { pieces, rebuild } from "./agent/reply_guards.ts";

export const NO_FILE_LINE = "No File was made this turn, so there is no link to open.";

const HEADLINE = /^((?:(?:your|the|this|a|an|here(?:'s| is) (?:your|the))\s+)?(?:[\w'-]+\s+){0,5}?)Files?\s*:\s*/i;

// Every piece of the reply that names a File as made.
export function fileClaimSentences(reply: string): string[] {
  const ps = pieces(String(reply ?? ""));
  return fileClaimPieces(String(reply ?? "")).map((i) => ps[i].text.trim());
}

// Re-review of #915: with a document delivered this turn (a tailored resume's PDF, a cover letter), what describes THAT document is
// backed by it and stands; every other claim in the reply (a prep File beside it) is still held to a File made. Follow-up (third
// review): the exemption is per clause, not per sentence, so "Here's your resume PDF and your prep page is ready" keeps the PDF part
// and loses the page claim.
const DOC_NOUN = /\b(?:resumes?|résumés?|cvs?|cover letters?|pdfs?|word (?:file|copy|document)|docx)\b/i;
// ("one page" / "a one-page PDF" is the document's length, not another page.)
const OTHER_NOUN = /\b(?:(?<!\b(?:one|single|two|three|1|2|3|per)[- ])pages?|docs?|documents?|Files?|trackers?|spreadsheets?|sheets?|briefs?)\b/;
// (Ruling on #929: "... is attached with a prep page for Stripe" splits at "with" too, so the true PDF part is kept.)
const CLAUSE_SPLIT = /\s*(?:,\s*(?:and|but|plus)\s+|;\s*|\s[—–-]\s|,\s+|\s+and\s+|\s+but\s+|\s+plus\s+|\s+with\s+(?=(?:a|an|the|your|my)\s))\s*/;
// The kinds of document a clause names: a resume (or CV) and a cover letter are two; "PDF" or "Word copy" alone names none new.
const DOC_KINDS: [string, RegExp][] = [["resume", /\b(?:resumes?|résumés?|cvs?)\b/i], ["cover letter", /\bcover letters?\b/i]];
// (Follow-up to #929: a number said is a count too: "Your two PDFs", "both PDFs", "3 documents".)
const COUNT_WORDS: Record<string, number> = { two: 2, both: 2, "2": 2, three: 3, "3": 3, four: 4, "4": 4, five: 5, "5": 5 };
const kindsIn = (text: string) => {
  const said = /\b(two|both|three|four|five|[2-5])\b(?=[^.,;]{0,30}\b(?:pdfs|documents|files|copies|resumes|cover letters|docs)\b)/i.exec(text);
  return Math.max(DOC_KINDS.filter(([, rx]) => rx.test(text)).length || (DOC_NOUN.test(text) ? 1 : 0), said ? COUNT_WORDS[said[1].toLowerCase()] : 0);
};
// A sentence read clause by clause: docOnly (every claim in it is the delivered document), or the sentence with the other claims cut.
// delivered: how many documents ride the turn (true: some, count unknown). A sentence naming more kinds than were delivered is not
// backed by them (ruling on #929: "resume PDF and cover letter PDF" with one PDF delivered).
function docClauses(sentence: string, delivered: number = Infinity): { docOnly: boolean; kept: string | null } {
  const body = sentence.trim().replace(/[.!]+$/, "");
  const parts = body.split(CLAUSE_SPLIT).filter((x) => x.trim());
  const kept: string[] = [];
  let dropped: string | null = null, doc = false;
  for (const c of parts) {
    const other = OTHER_NOUN.test(c.replace(/\bword (?:file|copy|document)\b/gi, " "));
    if (other || (!DOC_NOUN.test(c) && fileClaimPieces(c).length)) { dropped = c; continue; }
    if (DOC_NOUN.test(c)) doc = true;
    kept.push(c);
  }
  if (!dropped) return { docOnly: doc && kindsIn(kept.join(" ")) <= delivered, kept: null };
  if (!doc || !kept.length) return { docOnly: false, kept: null };
  // A kept list reads as a list: "Your resume PDF and cover letter are attached", never "Your resume PDF, cover letter is attached".
  let text = kept.length > 1 ? `${kept.slice(0, -1).join(", ")} and ${kept[kept.length - 1]}` : kept[0];
  // "Your resume and interview prep document are attached." -> "Your resume is attached."
  const state = /\b(?:is|are)\s+(attached|ready|here|below)\b/i.exec(dropped);
  if (state && !/\b(?:is|are|attached|here'?s|here is|made|put|built|i|i've)\b/i.test(text)) text += ` ${kept.length > 1 ? "are" : "is"} ${state[1]}`;
  return { docOnly: false, kept: `${text}.` };
}
type Delivered = boolean | number | undefined;
const countOf = (d: Delivered) => (d === true ? Infinity : typeof d === "number" ? d : 0);
function claimedPieces(text: string, documentDelivered: Delivered): number[] {
  const ps = pieces(String(text ?? ""));
  const n = countOf(documentDelivered);
  return fileClaimPieces(String(text ?? "")).filter((i) => !(n > 0 && docClauses(ps[i].text, n).docOnly));
}
// The claims a reply makes that no delivered document backs (career_reply_writer.ts reads these too).
export function fileClaimsIn(text: string, o: { documentDelivered?: Delivered } = {}): string[] {
  const ps = pieces(String(text ?? ""));
  return claimedPieces(text, o.documentDelivered).map((i) => ps[i].text.trim());
}
function rewriteText(text: string, documentDelivered: Delivered = false): string {
  const ps = pieces(String(text ?? ""));
  const claimed = new Set(claimedPieces(text, documentDelivered));
  if (!claimed.size) return String(text ?? "").trim();
  const drop = new Set<number>();
  for (const i of claimed) {
    const body = ps[i].text.trim();
    if (countOf(documentDelivered) > 0) {
      // The true PDF part of the sentence is kept; the claims beside it go.
      const d = docClauses(body, countOf(documentDelivered));
      if (d.kept) { ps[i] = { ...ps[i], text: d.kept }; continue; }
    }
    const h = HEADLINE.exec(body);
    if (h) {
      // "Your one-page interview prep File: 5 questions and a plan." -> "Your interview prep: 5 questions and a plan."
      const head = h[1].trim().replace(/\s+(?:one[- ]page|1[- ]page)$/i, "").replace(/\b(?:one[- ]page|1[- ]page)\s+/i, "").trim();
      const rest = body.slice(h[0].length);
      // A headline that is nothing but the File ("File made: ...", "Your File: ...") goes whole.
      if (!head || /^(?:your|the|this|a|an|here(?:'s| is) (?:your|the))$/i.test(head)) { drop.add(i); continue; }
      ps[i] = { ...ps[i], text: `${head}: ${rest}` };
      if (fileClaimPieces(ps[i].text).length) drop.add(i);
    } else drop.add(i);
  }
  return rebuild(ps, drop).trim();
}

export interface ClaimOut { reply: string; parts?: string[]; [k: string]: unknown }
// madeLinks: the links of the Files made this turn (minted by code). A claim stands only when one of them is in the reply.
// o.documentDelivered: how many documents ride this turn (handler-career: turnDocuments, result.documents, artifact.pdf); true: some.
export function guardFileClaim<T extends ClaimOut>(out: T, madeLinks: string[], o: { documentDelivered?: Delivered } = {}): { out: T; rewritten: boolean; claims: string[] } {
  const reply = String(out?.reply ?? "");
  const doc = o.documentDelivered;
  const ps = pieces(reply);
  const found = claimedPieces(reply, doc).map((i) => ps[i].text.trim());
  if (!found.length) return { out, rewritten: false, claims: [] };
  const text = [reply, ...(Array.isArray(out.parts) ? out.parts : [])].join("\n");
  if (madeLinks.some((u) => typeof u === "string" && u.length > 0 && text.includes(u))) return { out, rewritten: false, claims: found };
  const fixed = rewriteText(reply, doc);
  const next = { ...out, reply: fixed ? `${fixed}\n${NO_FILE_LINE}` : NO_FILE_LINE } as T;
  if (Array.isArray(out.parts)) {
    const parts = out.parts.map((p) => rewriteText(p, doc)).filter((p) => p.trim());
    (next as ClaimOut).parts = [...parts, NO_FILE_LINE];
  }
  return { out: next, rewritten: true, claims: found };
}
