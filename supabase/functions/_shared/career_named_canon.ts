// Named roles typed messy (D-110, split from the messy reader): "aply to the da rols at lumen n the da role at stripe" in the
// plain shape the named-role reader takes, or null.
import { BOUNDARY, NOT_A_COMMAND, tidyWords } from "./career_ask_shape.ts";

const title = (s: string) => s.replace(/\b[a-z]/g, (c) => c.toUpperCase());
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
