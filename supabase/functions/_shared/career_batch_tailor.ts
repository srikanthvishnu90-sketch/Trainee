// R13 (work order "tailor-batch", 2026-11-29): every role in an approved batch gets its own tailored resume and, where the
// posting or its form asks for one, its own cover letter, both part of the exact payload the person's one yes approves.
//
// Nothing here writes a fact. The resume is career_tailor.ts tailorForPosting (the WO-028 engine: confirmed facts only,
// the truth audit twice, the materials guard, the ATS parse check); this module only
//   requirementsOf      reads the posting's basic qualifications in its own words ("Requirements: SQL, Python, dashboards")
//   formatModeOf        picks the field-and-level rules (the market research's "Format by field and level" table) and the
//                       section order they set; the renderer prints the same cited lines in that order (formattedRenderer)
//   fileProblems        the ATS file rules on the bytes: a text PDF, 2 MB or less, single column, no images, within the
//                       mode's page cap (research "The file rules that survive every ATS")
//   qualificationMatches each requirement beside the printed line that backs it and the confirmed fact it cites; a
//                       requirement the person has no confirmed fact for is listed as not met and never printed
//   coverLetterFor      one page at most, specific to the role and company: the posting's own words for the role and the
//                       requirements met, each backed by a confirmed fact's own sentence, then the person's own contact.
//                       Checked by the materials guard (no skill, name, title, date or number off the record)
//   tailorForBatch      one posting, with a cache per role family (same confirmed record, same requirement set, same mode:
//                       the same file) and per company-and-role for the letter, so a batch of 50 renders each file once
// The yes binds the files: the payload carries resume_sha256 (the tailored file), cover_letter {text, sha256, fact_ids} and
// resume_tailoring (what matched), and its hash covers all of them (career_apply_store.ts hashApplyPayload).
import { CareerProfile, CareerRender, CareerTailor } from "./router_core.career.js";
import { guardMaterials } from "./career_materials_guard.ts";
import { confirmedOnly, memoryResumeStore, type ResumeRenderer, tailorForPosting } from "./career_tailor.ts";

const enc = new TextEncoder();
export async function sha256Hex(b: Uint8Array | string): Promise<string> {
  const bytes = typeof b === "string" ? enc.encode(b) : b;
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource))).map((n) => n.toString(16).padStart(2, "0")).join("");
}
const one = (s: unknown, n = 200) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
const low = (s: unknown) => ` ${String(s ?? "").toLowerCase().replace(/[^\p{L}\p{N}+#]+/gu, " ").trim()} `;
// "dashboards" and "dashboard", "statistics" and "statistic": the same word for matching (never for printing).
const stem = (w: string) => w.toLowerCase().replace(/(ies)$/, "y").replace(/(?<!s)s$/, "");
const wordsOf = (s: string) => low(s).trim().split(" ").filter(Boolean).map(stem);
const has = (hay: string, needle: string) => {
  const h = wordsOf(hay), n = wordsOf(needle);
  if (!n.length) return false;
  for (let i = 0; i + n.length <= h.length; i++) if (n.every((w, k) => h[i + k] === w)) return true;
  return false;
};

// ------------------------------------------------------------------------------------------------ the posting's requirements
// The posting's basic qualifications as it words them: the items of a "Requirements" / "Qualifications" / "Basic
// qualifications" / "Must have" / "What you'll need" passage (a list on one line or bullets under it), then any required
// skill the JD parser found that the passage did not name. Never "Nice to have" or "Preferred": those are not basic.
const REQ_HEAD = /\b(?:basic qualifications|minimum qualifications|requirements|required|qualifications|must[- ]haves?|what you(?:'|’)ll need|you have)\s*:/i;
const STOP_HEAD = /\b(?:nice to have|preferred|bonus|pluses|about (?:us|the role)|benefits|pay|salary|apply by)\b/i;
export function requirementsOf(text: string, jd?: any): string[] {
  const t = String(text ?? "");
  const out: string[] = [];
  const push = (s: string) => {
    const x = one(s.replace(/^(?:[-*•]\s*)/, "").replace(/^(?:experience (?:with|in)|proficiency (?:with|in)|knowledge of|familiarity with|strong|solid)\s+/i, "").replace(/[.;:]+$/, ""), 80);
    if (x && x.split(" ").length <= 6 && !out.some((y) => y.toLowerCase() === x.toLowerCase())) out.push(x);
  };
  const m = REQ_HEAD.exec(t);
  if (m) {
    const rest = t.slice(m.index + m[0].length);
    const lines = rest.split("\n");
    // Inline: "Requirements: SQL, Python, Excel, dashboards. Entry level." (up to the sentence's end).
    const inline = lines[0].split(/(?<=[a-z0-9)])\.\s/i)[0];
    if (inline.trim()) for (const part of inline.split(/,|;|\band\b|\bor\b/)) push(part);
    for (const l of lines.slice(1)) {
      if (STOP_HEAD.test(l) && /:/.test(l)) break;
      if (!/^\s*[-*•]/.test(l)) { if (l.trim() && out.length) break; continue; }
      for (const part of l.split(/,|;|\band\b/)) push(part);
    }
  }
  for (const s of (jd?.mustHaveSkills ?? []) as string[]) push(String(s));
  // Words that are not qualifications ("Entry level", "Visa sponsorship available for this role").
  return out.filter((r) => !/\b(?:level|sponsor|visa|remote|hybrid|onsite|located?|years? old)\b/i.test(r));
}

// ------------------------------------------------------------------------------------------------ format by field and level
export type FormatMode = "software" | "finance" | "consulting" | "nursing" | "academic" | "federal" | "general";
export interface FormatRules {
  mode: FormatMode; level: "student" | "experienced"; maxPages: number | null; order: string[]; rules: string[]; source: string;
}
const ORDERS: Record<FormatMode, { student: string[]; experienced: string[] }> = {
  // MIT CAPD: new grad Education, Skills (grouped), Experience, Projects; experienced: Experience first.
  software: { student: ["education", "skills", "experience", "project", "leadership"], experienced: ["experience", "skills", "project", "education", "leadership"] },
  // Penn, Duke: Education, Work and Leadership, Skills, Activities and Interests.
  finance: { student: ["education", "experience", "leadership", "skills", "project"], experienced: ["experience", "education", "leadership", "skills", "project"] },
  consulting: { student: ["education", "experience", "leadership", "skills", "project"], experienced: ["experience", "education", "leadership", "skills", "project"] },
  // Pepperdine, GCU: Licensure and Certifications first, Education, Clinical Rotations, Experience, Skills.
  nursing: { student: ["certification", "licens", "education", "clinical", "experience", "skills"], experienced: ["certification", "licens", "experience", "clinical", "education", "skills"] },
  academic: { student: ["education", "research", "publication", "teaching", "experience", "skills"], experienced: ["education", "research", "publication", "teaching", "experience", "skills"] },
  federal: { student: ["experience", "education", "skills", "leadership", "project"], experienced: ["experience", "education", "skills", "leadership", "project"] },
  // Harvard FAS, Iowa: Education, Experience, Leadership, Skills.
  general: { student: ["education", "experience", "leadership", "skills", "project"], experienced: ["experience", "education", "leadership", "skills", "project"] },
};
export function formatModeOf(o: { title: string; text: string; jd?: any; profile: any; now?: number }): FormatRules {
  const t = `${o.title}\n${o.text}`, title = String(o.title ?? "");
  const family = String(o.jd?.family ?? "");
  const mode: FormatMode = /\busajobs\b|\bgs-\d{1,2}\b|\bfederal (?:government|agency|position)\b/i.test(t) ? "federal"
    : /\b(?:postdoc|post-doctoral|professor|faculty|lecturer)\b/i.test(title) ? "academic"
    : /\b(?:registered nurse|\brn\b|nurse|nursing)\b/i.test(title) ? "nursing"
    : /\b(?:investment bank|ib analyst|private equity|equity research|sales (?:and|&) trading)\b/i.test(t) || family === "finance" ? "finance"
    : /\bconsult(?:ant|ing)\b/i.test(title) ? "consulting"
    : /\b(?:software|engineer|developer|data (?:analyst|scientist|engineer)|machine learning|analytics)\b/i.test(title) || family === "software" || family === "data_ml" ? "software"
    : "general";
  const facts = (CareerProfile.confirmedFacts(o.profile || {}) as any[]) || [];
  const year = new Date(o.now ?? Date.now()).getUTCFullYear();
  // A student or new graduate: an education fact still to finish, or ending this year or later, or the posting's own level.
  const student = facts.some((f) => f?.kind === "education" && (/\b(?:graduating|expected|candidate)\b/i.test(`${f.title} ${f.text}`) ||
    (String(`${f.title} ${f.text}`).match(/\b(20\d\d)\b/g) ?? []).some((y) => Number(y) >= year))) || /new-grad|junior|intern|entry/i.test(String(o.jd?.level ?? ""));
  const level = student ? "student" : "experienced";
  const maxPages = mode === "academic" ? null : mode === "federal" ? 2 : student ? 1 : 2;
  const rules: string[] = [
    "single column, standard headings, no photo, no images, no text boxes",
    "a text PDF of 2 MB or less",
    maxPages ? `${maxPages} page${maxPages === 1 ? "" : "s"} at most` : "no page cap (academic CV)",
    `sections: ${ORDERS[mode][level].join(", ")}`,
    "every date, title, GPA and number exactly as you confirmed it (never rounded up)",
  ];
  if (mode === "finance") rules.push("cumulative GPA shown when it is on your record");
  if (mode === "federal") rules.push("title and employer on every role; fonts and margins never shrunk to fit");
  if (mode === "nursing") rules.push("licensure and certifications first");
  const source = { software: "MIT CAPD", finance: "Penn, Duke Econ", consulting: "Harvard FAS", nursing: "Pepperdine, GCU", academic: "MIT CAPD CVs", federal: "OPM, USAJOBS", general: "Harvard FAS, Iowa" }[mode];
  return { mode, level, maxPages, order: ORDERS[mode][level], rules, source };
}
// The same sections and cited lines, in the mode's order (an unknown heading keeps its place after the known ones).
// deno-lint-ignore no-explicit-any
export function orderSections(doc: any, order: string[]): any {
  const rank = (h: string) => { const x = String(h ?? "").toLowerCase(); const i = order.findIndex((k) => x.includes(k)); return i < 0 ? order.length : i; };
  const sections = [...(doc?.sections ?? [])].map((s, i) => ({ s, i })).sort((a, b) => rank(a.s.heading) - rank(b.s.heading) || a.i - b.i).map((x) => x.s);
  return { ...doc, sections, lines: sections.flatMap((s: any) => (s.lines ?? []).map((l: any) => ({ ...l, section: s.heading }))) };
}
export function formattedRenderer(render: ResumeRenderer, f: FormatRules): ResumeRenderer {
  return (resume, opts) => render(orderSections(resume, f.order), opts);
}

// ------------------------------------------------------------------------------------------------ the file rules
export const MAX_FILE_BYTES = 2 * 1024 * 1024;
let PDF_R: any = null;
async function pdfReader(): Promise<any> {
  if (PDF_R) return PDF_R;
  const [zlib, crypto, b] = await Promise.all([import("node:zlib"), import("node:crypto"), import("node:buffer")]);
  PDF_R = (CareerRender as any).withRuntime({ zlib, crypto, Buffer: b.Buffer });
  return PDF_R;
}
export async function pdfLines(pdf: Uint8Array): Promise<string[]> {
  const R = await pdfReader();
  try { return (R.extractPdfLines(R.toBuffer(pdf)) as string[]).map((l) => String(l)); } catch { return []; }
}
export function pdfPages(pdf: Uint8Array): number {
  const s = new TextDecoder("latin1").decode(pdf);
  return (s.match(/\/Type\s*\/Page(?![a-z])/g) ?? []).length;
}
export async function fileProblems(pdf: Uint8Array, f: Pick<FormatRules, "maxPages">): Promise<string[]> {
  const out: string[] = [];
  if (!pdf?.length || new TextDecoder("latin1").decode(pdf.slice(0, 5)) !== "%PDF-") out.push("not a PDF");
  if (pdf.length > MAX_FILE_BYTES) out.push(`${(pdf.length / 1048576).toFixed(2)} MB, over the 2 MB file rule`);
  const s = new TextDecoder("latin1").decode(pdf);
  if (/\/Subtype\s*\/Image\b/.test(s)) out.push("it holds an image");
  const lines = await pdfLines(pdf);
  if (!lines.length) out.push("no text can be read from it (an image or scanned file does not parse)");
  const pages = pdfPages(pdf);
  if (f.maxPages && pages > f.maxPages) out.push(`${pages} pages, over this field's ${f.maxPages}-page rule`);
  return out;
}

// ------------------------------------------------------------------------------------------------ requirement beside line
export interface Match { requirement: string; met: boolean; line: string | null; section: string | null; factIds: string[]; mirrored: boolean; why: string }
// For each requirement in the posting's words: the printed line that shows it (a bullet of an entry before the Skills line,
// since a bullet is evidence and a skills list is a claim), with the confirmed facts that line cites. Met only when a
// confirmed fact says it; `mirrored` when the posting's own word prints on the resume.
// deno-lint-ignore no-explicit-any
export function qualificationMatches(reqs: string[], doc: any, profile: any): Match[] {
  const clean = confirmedOnly(profile);
  const facts = (clean.facts ?? []) as any[];
  const lines: { text: string; section: string; factIds: string[]; type?: string }[] = (doc?.sections ?? []).flatMap((s: any) => (s.lines ?? []).map((l: any) => ({ text: String(l.text ?? ""), section: String(s.heading ?? ""), factIds: (l.factIds ?? []).map(String), type: l.type })));
  const forms = (r: string): string[] => { try { return [r, ...(((CareerProfile as any).skillForms?.(r) ?? []) as string[])]; } catch { return [r]; } };
  return reqs.map((requirement) => {
    const fs = forms(requirement);
    const fact = facts.find((f) => fs.some((x) => has(`${f.title ?? ""} ${f.name ?? ""} ${f.text ?? ""} ${(f.bullets ?? []).join(" ")} ${(f.skills ?? []).join(" ")}`, x)));
    if (!fact) return { requirement, met: false, line: null, section: null, factIds: [], mirrored: false, why: "no confirmed fact shows it, so it is not on the resume" };
    const shows = lines.filter((l) => fs.some((x) => has(l.text, x)));
    const pick = shows.find((l) => l.type !== "skills" && !/skill/i.test(l.section)) ?? shows[0] ?? null;
    if (!pick) return { requirement, met: true, line: null, section: null, factIds: [String(fact.id)], mirrored: false, why: "on your confirmed record, but no printed line names it" };
    return { requirement, met: true, line: pick.text, section: pick.section, factIds: pick.factIds, mirrored: has(pick.text, requirement) || shows.some((l) => has(l.text, requirement)), why: "a confirmed fact shows it" };
  });
}

// ------------------------------------------------------------------------------------------------ the cover letter
const LETTER_ASK = /\bcover letters?\b|\bletter of (?:interest|motivation)\b|\bmotivation letter\b/i;
const LETTER_NOT = /\bno cover letters?\b|\bcover letters? (?:is|are) (?:not required|optional)|\bdo not (?:send|include) (?:a )?cover letter/i;
// The posting asks for one in its text, or its form has a cover letter field.
export function letterWanted(postingText: string, formLabels: string[] = []): boolean {
  if (formLabels.some((l) => LETTER_ASK.test(String(l)))) return true;
  return LETTER_ASK.test(String(postingText ?? "")) && !LETTER_NOT.test(String(postingText ?? ""));
}
export interface CoverLetter { text: string; sha256: string; fact_ids: string[]; filename: string }
export const LETTER_MAX_WORDS = 400; // one page at 11 pt with margins is about 450-500 words
// The person's own sentence from a fact that backs a requirement: a bullet when the fact has one naming it, else its text.
// deno-lint-ignore no-explicit-any
function factSentence(f: any, req: string): string | null {
  const bullets = Array.isArray(f?.bullets) && f.bullets.length ? f.bullets : String(f?.text ?? "").split(/(?<=[a-z0-9)])\.\s+|\s(?=Built |Cut |Led |Prepared |Organised |Organized |Designed |Created |Managed |Ran |Wrote |Analy[sz]ed |Developed |Automated )/);
  const hit = bullets.map((b: unknown) => one(b, 300)).find((b: string) => has(b, req) && b.split(" ").length >= 4);
  return hit ? hit.replace(/[.\s]+$/, "") : null;
}
// deno-lint-ignore no-explicit-any
export async function coverLetterFor(o: { profile: any; company: string; title: string; matches: Match[] }): Promise<{ ok: true; letter: CoverLetter } | { ok: false; why: string }> {
  const clean = confirmedOnly(o.profile);
  const name = one(clean.basics?.name ?? clean.resume_header?.name, 80), email = one(clean.basics?.email ?? clean.resume_header?.email, 120);
  if (!name || !email) return { ok: false, why: "no confirmed name and email to sign it with" };
  const company = one(o.company, 100), title = one(o.title, 100);
  const facts = (clean.facts ?? []) as any[];
  // One paragraph per fact sentence; requirements the same sentence shows share it ("Python and reporting: ...").
  const paras: { reqs: string[]; s: string; where: string }[] = [], fids = new Set<string>();
  for (const m of o.matches.filter((x) => x.met)) {
    const f = facts.find((x) => m.factIds.includes(String(x.id)) && x.kind !== "skill" && factSentence(x, m.requirement))
      ?? facts.find((x) => x.kind !== "skill" && factSentence(x, m.requirement));
    const s = f ? factSentence(f, m.requirement) : null;
    if (!f || !s) continue;
    const same = paras.find((p) => p.s === s);
    if (same) { same.reqs.push(m.requirement); continue; }
    if (paras.length >= 3) continue;
    paras.push({ reqs: [m.requirement], s, where: one(String(f.title ?? "").split(/,\s*(?:[A-Z][a-z]+ \d{4}|\d{4})/)[0], 120) });
    fids.add(String(f.id));
  }
  if (!paras.length) return { ok: false, why: "no requirement of this posting is backed by a sentence from a confirmed fact, so a letter would be generic" };
  const shown = paras.flatMap((p) => p.reqs);
  const lines = [
    `Dear ${company} hiring team,`,
    `I am applying for the ${title} role at ${company}. Of the qualifications your posting lists, this is where my record shows ${listOf(shown)}:`,
    ...paras.map((p) => `${listOf(p.reqs)}: ${p.s}${p.where && !has(p.s, p.where) ? ` (${p.where})` : ""}.`),
    `Thank you for your time. My email is ${email}.`,
    `${name}`,
  ];
  const text = lines.join("\n\n");
  if (text.split(/\s+/).length > LETTER_MAX_WORDS) return { ok: false, why: "longer than one page" };
  const problems = letterProblems(text, o.profile, { company, title });
  if (problems.length) return { ok: false, why: problems.slice(0, 2).join("; ") };
  const fact_ids = [...fids].slice(0, 20);
  return { ok: true, letter: { text, sha256: await sha256Hex(text), fact_ids, filename: `${name.replace(/[^A-Za-z0-9]+/g, "_")}_Cover_Letter_${company.replace(/[^A-Za-z0-9]+/g, "_").slice(0, 40)}.txt` } };
}
const listOf = (xs: string[]) => xs.length <= 1 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;
// The letter against the person's confirmed record (the materials guard: no skill, employer, title, date or number off it),
// the posting's company and role being the only other words allowed. The bridge runs this again before it stores one.
// deno-lint-ignore no-explicit-any
export function letterProblems(text: string, profile: any, posting: { company: string; title: string }, own: string[] = []): string[] {
  const paras = String(text ?? "").split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  if (!paras.length) return ["the letter is empty"];
  if (String(text).split(/\s+/).length > LETTER_MAX_WORDS) return ["longer than one page"];
  // The posting's own words (company and role) are said as the posting's, so they are not claims about the person.
  const strip = (p: string) => [posting.company, posting.title].filter(Boolean).reduce((s, w) => s.split(w).join(" "), p);
  const g = guardMaterials(paras.map(strip), profile, own);
  return g.ok ? [] : g.refused.flatMap((r) => r.reasons);
}

// The person's own typed contact answers (career_apply_answers_for rows): what the form path prints at the top of a resume.
export function ownContact(rows: unknown): string[] {
  const keys = new Set(["fact:first_name", "fact:last_name", "fact:full_name", "fact:name", "fact:email", "fact:phone"]);
  return (Array.isArray(rows) ? rows : []).filter((r: any) => r && keys.has(String(r.key)) && typeof r.answer === "string" && r.answer.trim()).map((r: any) => one(r.answer, 200));
}

// ------------------------------------------------------------------------------------------------ one posting of a batch
export interface BatchPosting { job_id: string; company: string; title: string; description: string; formLabels?: string[] }
export interface Tailored {
  ok: true; pdf: Uint8Array; sha256: string; filename: string; mode: FormatRules; matches: Match[]; requirements: string[];
  letter: CoverLetter | null; letter_why: string | null; lines: string[]; cached: { resume: boolean; letter: boolean }; ms: number;
}
export type TailorBatchOut = Tailored | { ok: false; why: string; ms: number };
export interface BatchCache { resumes: Map<string, Promise<any>>; letters: Map<string, Promise<any>>; hits: { resume: number; letter: number }; misses: { resume: number; letter: number } }
export const newBatchCache = (): BatchCache => ({ resumes: new Map(), letters: new Map(), hits: { resume: 0, letter: 0 }, misses: { resume: 0, letter: 0 } });
// The confirmed record a file is built from, as a key: the same record and the same requirement set make the same file.
// deno-lint-ignore no-explicit-any
async function recordKey(profile: any): Promise<string> {
  const c = confirmedOnly(profile);
  return await sha256Hex(JSON.stringify({ b: c.basics ?? {}, h: c.resume_header ?? null, f: (c.facts ?? []).map((f: any) => [f.id, f.kind, f.title, f.name, f.text, f.bullets, f.skills]) }));
}
// deno-lint-ignore no-explicit-any
export async function tailorForBatch(o: { userId: string; profile: any; posting: BatchPosting; render: ResumeRenderer; cache?: BatchCache; now?: number; contact?: "typed" | "confirmed" }): Promise<TailorBatchOut> {
  const t0 = performance.now(), ms = () => Math.round(performance.now() - t0);
  const cache = o.cache ?? newBatchCache();
  const text = `${o.posting.title} at ${o.posting.company}\n\n${o.posting.description ?? ""}`;
  const jd = CareerTailor.parseJD(text);
  const requirements = requirementsOf(o.posting.description ?? "", jd);
  const mode = formatModeOf({ title: o.posting.title, text: o.posting.description ?? "", jd, profile: o.profile, now: o.now });
  // The role family: the same record, the same requirements (in any order), the same rules and the posting's family and level.
  const rk = await recordKey(o.profile);
  const famKey = await sha256Hex(JSON.stringify([rk, o.contact ?? "typed", mode.mode, mode.level, jd.family ?? null, jd.level ?? null, [...requirements].map((r) => r.toLowerCase()).sort(), [...(jd.mustHaveSkills ?? [])].map((s: string) => s.toLowerCase()).sort(), [...(jd.niceToHaveSkills ?? [])].map((s: string) => s.toLowerCase()).sort()]));
  const hitR = cache.resumes.has(famKey);
  if (hitR) cache.hits.resume++; else cache.misses.resume++;
  if (!hitR) {
    cache.resumes.set(famKey, (async () => {
      const store = memoryResumeStore();
      const t = await tailorForPosting({ userId: o.userId, profile: o.profile, posting: { text, job_id: o.posting.job_id, company: o.posting.company }, deps: { render: formattedRenderer(o.render, mode), resumes: store }, now: o.now ?? Date.now(), contact: o.contact ?? "typed" });
      if (!t.ok) return { ok: false, why: `${t.refused}: ${t.reason}` };
      const pdf = t.detail.pdf, problems = await fileProblems(pdf, mode);
      if (problems.length) return { ok: false, why: `the file breaks the ATS file rules: ${problems.join("; ")}` };
      const printed = orderSections(t.detail.doc, mode.order);
      return { ok: true, pdf, sha256: t.sha256, filename: t.filename, doc: printed, lines: await pdfLines(pdf) };
    })());
  }
  const r = await cache.resumes.get(famKey)!;
  if (!r.ok) return { ok: false, why: r.why, ms: ms() };
  // Matches are per posting (its own words), on the family's printed lines.
  const matches = qualificationMatches(requirements, r.doc, o.profile);
  let letter: CoverLetter | null = null, letter_why: string | null = null, hitL = false;
  if (letterWanted(o.posting.description ?? "", o.posting.formLabels ?? [])) {
    const lk = await sha256Hex(JSON.stringify([rk, o.posting.company, o.posting.title, matches.map((m) => [m.requirement, m.met, m.factIds])]));
    hitL = cache.letters.has(lk);
    if (hitL) cache.hits.letter++; else { cache.misses.letter++; cache.letters.set(lk, coverLetterFor({ profile: o.profile, company: o.posting.company, title: o.posting.title, matches: matches.map((m) => ({ ...m, factIds: [...m.factIds] })) })); }
    const l = await cache.letters.get(lk)!;
    if (l.ok) letter = l.letter; else letter_why = l.why;
  }
  return { ok: true, pdf: r.pdf, sha256: r.sha256, filename: r.filename, mode, matches, requirements, letter, letter_why, lines: r.lines, cached: { resume: hitR, letter: hitL }, ms: ms() };
}

// What the payload carries about the tailoring (shown on the File; covered by the payload hash). Bounded.
export function tailoringRecord(t: Tailored): { mode: string; level: string; rules: string[]; met: { requirement: string; line: string | null; mirrored: boolean }[]; not_met: string[] } {
  return {
    mode: t.mode.mode, level: t.mode.level, rules: t.mode.rules.slice(0, 8),
    met: t.matches.filter((m) => m.met).slice(0, 12).map((m) => ({ requirement: one(m.requirement, 80), line: m.line ? one(m.line, 240) : null, mirrored: m.mirrored })),
    not_met: t.matches.filter((m) => !m.met).slice(0, 12).map((m) => one(m.requirement, 80)),
  };
}

// The bridge's check of a tailored file before it is kept for a posting: the bytes obey the file rules, and every line the
// file prints (its header included) is on the person's confirmed record (the materials guard on exactly what prints).
// deno-lint-ignore no-explicit-any
// `own` are the person's own typed contact answers (first and last name, email, phone), which the form path prints at the top.
export async function tailoredFileProblems(pdf: Uint8Array, profile: any, own: string[] = []): Promise<string[]> {
  const out = await fileProblems(pdf, { maxPages: 2 });
  if (out.length) return out;
  const heads = new Set(["skills", "projects", "experience", "education", "leadership", "relevant experience", "additional experience", "certifications", "activities"]);
  const lines = (await pdfLines(pdf)).filter((l) => !heads.has(l.trim().toLowerCase()));
  const g = guardMaterials(lines, profile, own);
  return g.ok ? [] : g.refused.slice(0, 3).map((r) => `"${one(r.text, 80)}": ${r.reasons.slice(0, 2).join("; ")}`);
}
