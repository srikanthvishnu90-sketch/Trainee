// SLOP-1 (internal slop test, 2026-11-30, S0017; D-024: every action ends with proof, or the reply says it is unconfirmed). A reply
// on code's path said "Your one-page interview prep File: 5 questions..." with no File created this turn and no link. The brain's
// replies are held to their tool calls (agent/loop.ts unbackedClaims); code's replies had no such check. This is that check, for
// every reply that is not the brain's: a sentence that names a File as made (a "... File:" headline, "I've made / created / built
// ... File", "here's your File", "the File is ready / attached", "... is in the File") stands only when a File was made this turn
// AND that File's link is in the reply. Otherwise the claim is rewritten: a "... File:" headline loses the word File (what it
// lists is still said), any other claiming sentence goes, and the reply says plainly that no File was made. Pure.
//
// "File" with a capital F is Trainee's File (a hosted page); "file" in "company file", "on file", "file my taxes" is not, and a
// sentence that negates the claim ("No File was made", "I couldn't make the File page") or offers it ("Want me to make a File?",
// "If you say yes, I'll put it in a File") claims nothing.
export const NO_FILE_LINE = "No File was made this turn, so there is no link to open.";

const HEADLINE = /^((?:(?:your|the|this|a|an|here(?:'s| is) (?:your|the))\s+)?(?:[\w'-]+\s+){0,5}?)Files?\s*:\s*/i;
const SAID: RegExp[] = [
  /\bI(?:'ve| have)?\s+(?:just\s+|now\s+|also\s+)?(?:made|created|built|generated|put together|prepared|saved|attached|uploaded|set up)\b[^.!?\n]{0,50}\bFiles?\b/,
  /\b(?:here(?:'s| is| are))\s+(?:your|the)\s+(?:[\w'-]+\s+){0,4}?Files?\b/i,
  /\b(?:your|the|this)\s+(?:[\w'-]+\s+){0,4}?Files?\s+(?:is|are|has been|have been)\s+(?:ready|made|attached|linked|below|done|up|live|saved|created)\b/i,
  /\b(?:is|are)\s+(?:all\s+)?in\s+(?:the|your|this)\s+(?:[\w'-]+\s+){0,2}?Files?\b/i,
];
const NEGATED = /\b(?:no|not|never|nothing|none|couldn't|could not|can't|cannot|didn't|did not|won't|wasn't|isn't|unable|failed)\b|n't\b/i;
const OFFERED = /\b(?:want me to|should i|shall i|do you want|would you like|if you|once you|when you|i can|i could|i'll|i will|let me know)\b|\?\s*$/i;
// "File" as Trainee's File: capitalized (the product's word), or "file page".
const PRODUCT_FILE = /\bFiles?\b|\bfile page\b/;

// The sentences of one line, kept with their ends.
const sentencesOf = (line: string) => line.match(/[^.!?]+(?:[.!?]+|$)/g)?.map((x) => x) ?? [line];

function claims(sentence: string): boolean {
  const x = sentence.trim().replace(/^(?:[-*•]|\d+[.)])\s+/, "");
  if (!x || !PRODUCT_FILE.test(x)) return false;
  if (NEGATED.test(x) || OFFERED.test(x)) return false;
  if (HEADLINE.test(x) && /\bFiles?\s*:/.test(x)) return true;
  return SAID.some((rx) => rx.test(x));
}

// Every sentence of the reply that names a File as made.
export function fileClaimSentences(reply: string): string[] {
  const out: string[] = [];
  for (const line of String(reply ?? "").split("\n")) for (const sn of sentencesOf(line)) if (claims(sn)) out.push(sn.trim());
  return out;
}

function rewriteText(text: string): string {
  const lines = String(text ?? "").split("\n").map((line) => sentencesOf(line).map((sn) => {
    if (!claims(sn)) return sn;
    const lead = sn.match(/^\s*/)?.[0] ?? "";
    const body = sn.trim();
    const h = HEADLINE.exec(body);
    if (h && /\bFiles?\s*:/.test(body)) {
      // "Your one-page interview prep File: 5 questions and a plan." -> "Your one-page interview prep: 5 questions and a plan."
      const head = h[1].trim().replace(/\s+(?:one[- ]page|1[- ]page)$/i, "").trim();
      const rest = body.slice(h[0].length);
      return `${lead}${head ? `${head}: ` : ""}${rest}`;
    }
    return "";
  }).join("").replace(/\s{2,}/g, " ").trimEnd());
  return lines.filter((l, i) => l.trim() || (i > 0 && lines[i - 1].trim())).join("\n").trim();
}

export interface ClaimOut { reply: string; parts?: string[]; [k: string]: unknown }
// madeLinks: the links of the Files made this turn (minted by code). A claim stands only when one of them is in the reply.
export function guardFileClaim<T extends ClaimOut>(out: T, madeLinks: string[]): { out: T; rewritten: boolean; claims: string[] } {
  const reply = String(out?.reply ?? "");
  const found = fileClaimSentences(reply);
  if (!found.length) return { out, rewritten: false, claims: [] };
  const text = [reply, ...(Array.isArray(out.parts) ? out.parts : [])].join("\n");
  if (madeLinks.some((u) => typeof u === "string" && u.length > 0 && text.includes(u))) return { out, rewritten: false, claims: found };
  const fixed = rewriteText(reply);
  const next = { ...out, reply: fixed ? `${fixed}\n${NO_FILE_LINE}` : NO_FILE_LINE } as T;
  if (Array.isArray(out.parts)) {
    const parts = out.parts.map((p) => rewriteText(p)).filter((p) => p.trim());
    (next as ClaimOut).parts = [...parts, NO_FILE_LINE];
  }
  return { out: next, rewritten: true, claims: found };
}
