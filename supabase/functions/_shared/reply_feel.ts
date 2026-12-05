// The "feel" of a chat reply, checked by code (no model calls). The owner's bar (a YC partner's, 2026-12-04): key info
// first; at most 3 scannable points; a length cap (400 characters for a chat reply, not counting copyable blocks);
// copyable items (an email, a message to send, a link) set apart on their own; no robotic filler ("Yes to what? Nothing
// has been discussed yet…"); and a short "Okay, got it. Done." shape for a simple ack.
//
// Three checks gate (scripts/evals/feel.ts fails the $0 eval gate on them): `length` (over the cap, unless the length is
// a deliberate File or draft delivered as a copyable block, which is not counted), `points` (more than 3 list points
// outside a copyable block) and `yes-to-what` (the bare "Yes to what?" family). The rest are reported, not gated.

export const FEEL_CAP = 400;
export const MAX_POINTS = 3;
export const ACK_CAP = 120;

export type FeelId = "length" | "points" | "yes-to-what" | "key-first" | "copyable-apart" | "filler" | "ack-shape";
export const GATING: ReadonlySet<FeelId> = new Set<FeelId>(["length", "points", "yes-to-what"]);
export interface FeelFailure { id: FeelId; gating: boolean; why: string }

const URL_RE = /\bhttps?:\/\/\S+/i;
const EMAIL_RE = /\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/;
const POINT_RE = /^\s*(?:[-*•]|\d{1,3}[.)])\s+\S/;

// A copyable block: a fenced block (```), or a line that is only a link or only an email address. Everything else is prose.
export function splitCopyable(reply: string): { prose: string; blocks: string[] } {
  const blocks: string[] = [], prose: string[] = [];
  const lines = String(reply ?? "").split("\n");
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*```/.test(lines[i])) {
      const start = i;
      i++;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) i++;
      blocks.push(lines.slice(start, i + 1).join("\n"));
      continue;
    }
    const t = lines[i].trim();
    if (t && (new RegExp(`^<?${URL_RE.source}>?$`, "i").test(t) || new RegExp(`^${EMAIL_RE.source}$`).test(t))) { blocks.push(t); continue; }
    prose.push(lines[i]);
  }
  return { prose: prose.join("\n").replace(/\n{3,}/g, "\n\n").trim(), blocks };
}

export function pointsOf(prose: string): number {
  return prose.split("\n").filter((l) => POINT_RE.test(l)).length;
}

// The bare-reply family the owner named: a question back ("Yes to what?") wrapped in a claim about the conversation.
const YES_TO_WHAT = [/\b(?:yes|no|undo|go|ok(?:ay)?)\s+to\s+what\s*\?/i, /\bnothing has been discussed yet\b/i,
  /\bno question is waiting on an? (?:yes|no)\b/i, /\bhave not treated (?:that|it) as (?:approval|a confirmation)\b/i];
const FILLER = [/^here is where that stands\.?$/i, /\bgreat question\b/i, /\bhappy to help\b/i, /\bi hope this helps\b/i,
  /\blet me know if (?:you|there)\b/i, /\bas an ai\b/i, /\bi understand (?:that|your)\b/i, /\bcertainly!/i];
const ACK = /^\s*(?:ok(?:ay)?|k|kk|thanks?(?: you)?|thx|ty|got it|cool|great|nice|perfect|sounds good|done|noted)[\s.!]*$/i;

export function feelOf(reply: string, said?: string): FeelFailure[] {
  const out: FeelFailure[] = [];
  const add = (id: FeelId, why: string) => out.push({ id, gating: GATING.has(id), why });
  const { prose, blocks } = splitCopyable(reply);
  if (prose.length > FEEL_CAP) add("length", `${prose.length} characters of prose (cap ${FEEL_CAP}${blocks.length ? `, ${blocks.length} copyable block(s) not counted` : ""})`);
  const pts = pointsOf(prose);
  if (pts > MAX_POINTS) add("points", `${pts} list points (at most ${MAX_POINTS})`);
  const ytw = YES_TO_WHAT.map((r) => r.exec(prose)).find(Boolean);
  if (ytw) add("yes-to-what", `says "${ytw[0]}"`);
  const first = (prose.split(/(?<=[.!?])\s+|\n/)[0] ?? "").trim();
  if (first.length > 160) add("key-first", `the first sentence is ${first.length} characters`);
  const fill = FILLER.map((r) => r.exec(first) ?? r.exec(prose)).find(Boolean);
  if (fill) add("filler", `says "${fill[0]}"`);
  const inline = prose.split("\n").find((l) => (URL_RE.test(l) || EMAIL_RE.test(l)) && l.replace(URL_RE, "").replace(EMAIL_RE, "").replace(/^\s*(?:[-*•]|\d{1,3}[.)])\s+/, "").trim().length > 40);
  if (inline) add("copyable-apart", `a link or email inside a sentence: "${inline.trim().slice(0, 80)}"`);
  if (said !== undefined && ACK.test(said) && prose.length > ACK_CAP) add("ack-shape", `a ${prose.length}-character answer to "${said.trim()}"`);
  return out;
}

export interface FeelCount { replies: number; failing: number; gating: number; over: number; longest: number }
export function countFeel(rs: { reply: string; said?: string }[]): FeelCount {
  let failing = 0, gating = 0, over = 0, longest = 0;
  for (const r of rs) {
    const f = feelOf(r.reply, r.said);
    if (f.length) failing++;
    if (f.some((x) => x.gating)) gating++;
    const n = splitCopyable(r.reply).prose.length;
    if (n > FEEL_CAP) over++;
    longest = Math.max(longest, n);
  }
  return { replies: rs.length, failing, gating, over, longest };
}
