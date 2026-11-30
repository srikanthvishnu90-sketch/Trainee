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

// Re-review of #915: with a document delivered this turn (a tailored resume's PDF, a cover letter), the piece that describes THAT
// document is backed by it and stands; every other claim in the reply (a prep File beside it) is still held to a File made.
const DOCUMENT_PIECE = /\b(?:resumes?|résumés?|cvs?|cover letters?|pdfs?|word (?:file|copy|document)|docx|documents?)\b/i;
const documentPiece = (text: string) => DOCUMENT_PIECE.test(text) && !/\bFiles?\b/.test(text);
function claimedPieces(text: string, documentDelivered: boolean): number[] {
  const ps = pieces(String(text ?? ""));
  return fileClaimPieces(String(text ?? "")).filter((i) => !(documentDelivered && documentPiece(ps[i].text)));
}

function rewriteText(text: string, documentDelivered = false): string {
  const ps = pieces(String(text ?? ""));
  const claimed = new Set(claimedPieces(text, documentDelivered));
  if (!claimed.size) return String(text ?? "").trim();
  const drop = new Set<number>();
  for (const i of claimed) {
    const body = ps[i].text.trim();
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
// o.documentDelivered: a document rides this turn (handler-career: turnDocuments, result.documents, artifact.pdf).
export function guardFileClaim<T extends ClaimOut>(out: T, madeLinks: string[], o: { documentDelivered?: boolean } = {}): { out: T; rewritten: boolean; claims: string[] } {
  const reply = String(out?.reply ?? "");
  const doc = !!o.documentDelivered;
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
