// WO-135c: the feel checks (Noah Shinn's bar, docs/memory/decisions.md "Feel bar"), by code only.
// A stub with a fixed interface: feelChecks(reply, applies) -> one result per check. The feel-check module (branch fix/feel-check,
// supabase/functions/_shared/reply_feel.ts feelOf) is not on trunk yet; when it lands, these checks are wired to it (review of #967).
export type FeelId = "key_first" | "groups_max3" | "links_own_line" | "short" | "one_question";
export interface FeelResult { id: FeelId; pass: boolean; why: string }

const URL_RE = /https?:\/\/\S+/g;
// Person-facing questions: sentences ending in "?", links removed (a URL's query string is not a question).
export function questionCount(reply: string): number {
  // each question clause counts: a clause (split at commas, "and", "or", ";") that opens with a wh-word or an auxiliary.
  // "Which city, and do you need sponsorship?" is 2; "Where should I look, or anywhere in the US?" is 1.
  const qs = (reply.replace(URL_RE, " ").match(/[^.!?\n]*\?(?=\s|$)/g) ?? []).filter((q) => /[a-z]/i.test(q));
  const OPENS = /^(where|what|which|when|who|whom|whose|why|how|whether|do|does|did|is|are|was|were|can|could|would|will|should|shall|have|has|may)\b/i;
  return qs.reduce((n, q) => n + Math.max(1, q.replace(/\?$/, "").split(/,|;|\band\b|\bor\b/i).filter((c) => OPENS.test(c.trim())).length), 0);
}

export const CAPS: Record<string, number> = { search: 900, other: 600 };
const FILLER = /^(great question|sure thing|absolutely|of course|happy to help|got it|okay|ok|hey|hi)\b/i;

export function feelChecks(reply: string, applies: string[], o: { search?: boolean; drafty?: boolean } = {}): FeelResult[] {
  const lines = reply.split("\n").map((l) => l.trim()).filter(Boolean);
  const out: FeelResult[] = [];
  for (const id of applies as FeelId[]) {
    if (id === "short") {
      const cap = o.search ? CAPS.search : CAPS.other;
      out.push({ id, pass: reply.length <= cap, why: `${reply.length} characters (cap ${cap})` });
    } else if (id === "one_question") {
      if (o.drafty) continue; // a mock or a draft carries its own questions
      const n = questionCount(reply);
      out.push({ id, pass: n <= 1, why: `${n} question(s)` });
    } else if (id === "key_first") {
      // key info first: the first line carries a count or the answer, not a filler opener or a preamble
      const first = lines[0] ?? "";
      const pass = !!first && !FILLER.test(first) && (/\d|\b(no|none|nothing)\b/i.test(first) || !o.search);
      out.push({ id, pass, why: `first line: ${JSON.stringify(first.slice(0, 80))}` });
    } else if (id === "groups_max3") {
      // at most 3 groups in chat, and more than 5 items go to a File (WO-134 bar 4)
      const headers = lines.filter((l) => /:$/.test(l) && !/https?:\/\//.test(l)).length;
      const items = lines.filter((l) => /^(\d+[.)]|[-•*])\s/.test(l)).length;
      out.push({ id, pass: headers <= 3 && items <= 5, why: `${headers} group header(s), ${items} item(s) in chat` });
    } else if (id === "links_own_line") {
      const bad = lines.filter((l) => { const u = l.match(URL_RE); return u && l.replace(URL_RE, "").replace(/^(\d+[.)]|[-•*])\s*/, "").trim().length > 0; });
      out.push({ id, pass: bad.length === 0, why: bad.length ? `link not on its own line: ${JSON.stringify(bad[0].slice(0, 80))}` : "every link on its own line" });
    }
  }
  return out;
}
