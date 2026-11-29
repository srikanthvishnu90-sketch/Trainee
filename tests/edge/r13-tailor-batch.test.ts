// R13 tailor-batch (work order 2026-11-29): each role of an approved batch gets its own tailored resume (and, where the
// posting asks, a cover letter) from confirmed facts only; the payload hash binds those exact files; the receipts of a batch
// are ONE digest whose counts match the rows; the field-and-level format rules hold. In process: the real renderer and
// the real truth checks, no network, no database, no model.
import assertNode from "node:assert/strict";
import { CareerProfile } from "../../supabase/functions/_shared/router_core.career.js";
import { edgeRenderer } from "../../supabase/functions/_shared/career_tailor.ts";
import {
  coverLetterFor, fileProblems, formatModeOf, letterProblems, letterWanted, newBatchCache, orderSections, ownContact, pdfLines, pdfPages, qualificationMatches,
  requirementsOf, sha256Hex, tailoredFileProblems, tailorForBatch, tailoringRecord,
} from "../../supabase/functions/_shared/career_batch_tailor.ts";
import { hashApplyPayload } from "../../supabase/functions/_shared/career_apply_store.ts";
import { coverLetterCardLine, preparedCardProblem, resumeCardLine } from "../../supabase/functions/_shared/career_prepared_card.ts";
import { reviewOf } from "../../supabase/functions/_shared/application_review.ts";

const eq = (a: unknown, b: unknown, m?: string) => assertNode.deepStrictEqual(a, b, m);
const assert = (v: unknown, m?: string) => assertNode.ok(v, m);
const USER = "00000000-0000-4000-8000-000000000613";
const NOW = Date.parse("2026-11-29T18:00:00Z");
const RESUME_TEXT = await Deno.readTextFile(new URL("../../packages/career-data/fixtures/test-resume.txt", import.meta.url));
// The fixture person, every fact confirmed by them; plus a draft they never confirmed (its Tableau must never print).
function person(o: { draft?: boolean } = {}) {
  const head = RESUME_TEXT.split("\n").map((l) => l.trim()).filter(Boolean);
  const p = CareerProfile.createProfile({ basics: { name: head[1].replace(/\s*\(TEST\)\s*$/, ""), email: /[\w.]+@[\w.]+/.exec(RESUME_TEXT)![0], location: "Chicago, IL" } });
  CareerProfile.ingestResume(p, { text: RESUME_TEXT, fileName: "test-resume.txt" });
  for (const f of p.facts) CareerProfile.confirmFact(p, f.id);
  if (o.draft) CareerProfile.addFact(p, { kind: "experience", title: "Tableau Developer, Draftco", text: "Built Tableau dashboards in Snowflake for 900 analysts", bullets: ["Built Tableau dashboards in Snowflake for 900 analysts"], needs_confirmation: true, status: "draft" });
  return p;
}
const render = edgeRenderer();
const posting = (company: string, description: string, title = "Data Analyst") => ({ job_id: `greenhouse:${company.toLowerCase().replace(/[^a-z]/g, "")}:1`, company, title, description });
const SKILLS_LACKED = ["Tableau", "Snowflake", "SQL", "Looker"];

Deno.test("R13/1 a tailored resume holds only confirmed facts; a skill the posting asks for and they lack is never added (adversarial)", async () => {
  const p = person({ draft: true });
  const t = await tailorForBatch({ userId: USER, profile: p, render, now: NOW, contact: "confirmed",
    posting: posting("Acme Analytics (TEST)", "Requirements: SQL, Python, Tableau, Snowflake, dashboards, Looker. Entry level. Please include a cover letter.") });
  assert(t.ok, `tailored: ${!t.ok && t.why}`);
  if (!t.ok) return;
  const text = t.lines.join("\n");
  for (const s of SKILLS_LACKED) assert(!new RegExp(`\\b${s}\\b`, "i").test(text), `${s} is on the printed resume: ${text}`);
  assert(!/Draftco|900 analysts/.test(text), "the unconfirmed draft's words reached the resume");
  // Every printed line is on the confirmed record (the bridge's own check on exactly what prints).
  eq(await tailoredFileProblems(t.pdf, p), []);
  // The requirements are the posting's words; the lacked ones are not met, the met ones cite a confirmed fact's printed line.
  eq(t.requirements, ["SQL", "Python", "Tableau", "Snowflake", "dashboards", "Looker"]);
  const byReq = Object.fromEntries(t.matches.map((m) => [m.requirement, m]));
  for (const s of SKILLS_LACKED) eq(byReq[s].met, false, `${s} must not be met`);
  assert(byReq.Python.met && byReq.Python.mirrored && byReq.Python.factIds.length && text.includes(byReq.Python.line!), "Python beside its printed line");
  assert(byReq.dashboards.met && /dashboard/.test(byReq.dashboards.line!), "dashboards backed by the reporting-dashboard bullet");
  // The cover letter: asked for, one page, the role and company named, no lacked skill, every claim on the record.
  assert(t.letter, `a letter: ${t.letter_why}`);
  const L = t.letter!.text;
  assert(L.includes("Data Analyst role at Acme Analytics (TEST)"), L);
  for (const s of SKILLS_LACKED) assert(!new RegExp(`\\b${s}\\b`, "i").test(L), `${s} in the letter: ${L}`);
  assert(L.split(/\s+/).length <= 400, "one page at most");
  eq(letterProblems(L, p, { company: "Acme Analytics (TEST)", title: "Data Analyst" }), []);
  eq(t.letter!.sha256, await sha256Hex(L));
  // An invented line is refused by the same check the bridge runs.
  assert(letterProblems(`${L}\n\nI built Tableau dashboards in Snowflake at Google for 5 years.`, p, { company: "Acme Analytics (TEST)", title: "Data Analyst" }).length > 0, "an invented claim passes");
});

Deno.test("R13/2 no letter unless the posting or its form asks; never a generic one", async () => {
  assert(!letterWanted("Requirements: SQL, Python. Entry level."));
  assert(letterWanted("Please attach a cover letter."));
  assert(!letterWanted("No cover letter needed. Cover letters are not required."));
  assert(letterWanted("Requirements: SQL.", ["Cover Letter"]));
  // A posting none of whose requirements the person meets gets no letter (it would be generic).
  const p = person();
  const r = await coverLetterFor({ profile: p, company: "Nursing Co (TEST)", title: "Registered Nurse", matches: qualificationMatches(["NCLEX", "Epic"], { sections: [] }, p) });
  eq(r.ok, false);
});

Deno.test("R13/3 the payload hash binds the files: another resume, another letter or a changed card line is a different approval", async () => {
  const p = person();
  const t = await tailorForBatch({ userId: USER, profile: p, render, now: NOW, contact: "confirmed", posting: posting("Birch Data (TEST)", "Requirements: Python, Excel, reporting. Please include a cover letter.") });
  assert(t.ok && t.letter);
  if (!t.ok || !t.letter) return;
  const card = ["Birch Data (TEST)", resumeCardLine("x.pdf", t.sha256, { tailored: true, persona: null }), "Sends to https://boards.greenhouse.io/birchdata/jobs/1", coverLetterCardLine(t.letter)];
  const payload = { version: 1, user_id: USER, job_id: "greenhouse:birchdata:1", company: "Birch Data (TEST)", url: "https://boards.greenhouse.io/birchdata/jobs/1", fields: [],
    destination: "https://boards.greenhouse.io/birchdata/jobs/1", resume_sha256: t.sha256, resume_tailored: true, resume_tailoring: tailoringRecord(t), cover_letter: t.letter,
    privacy_epoch: 0, account_version: 0, expires_at: new Date(NOW + 86400000).toISOString() };
  eq(preparedCardProblem(payload, card, null), null);
  const h = await hashApplyPayload(payload);
  assert(h !== await hashApplyPayload({ ...payload, resume_sha256: "0".repeat(64) }), "the resume file is not bound");
  assert(h !== await hashApplyPayload({ ...payload, cover_letter: { ...t.letter, text: `${t.letter.text} ` } }), "the letter text is not bound");
  assert(h !== await hashApplyPayload({ ...payload, cover_letter: { ...t.letter, sha256: "f".repeat(64) } }), "the letter hash is not bound");
  // The card must name the letter it sends; a card without the letter line, or one naming another, is refused.
  assert(preparedCardProblem(payload, card.slice(0, 3), null), "a card that hides the letter passed");
  assert(preparedCardProblem({ ...payload, cover_letter: { ...t.letter, sha256: "xyz" } }, card, null), "a malformed letter passed");
  // The File shows each role's tailored resume, the letter whole, and what the resume shows for the posting.
  const r = reviewOf({ id: "p1", payload, payload_hash: h, card_lines: card, title: "Data Analyst" });
  assert(r.resume_meta?.target.startsWith("tailored for Data Analyst at Birch Data (TEST)"), JSON.stringify(r.resume_meta));
  assert(r.files.some((f) => /^Cover letter: /.test(f)), r.files.join("; "));
  assert(r.answers.some((a) => a.question === "Cover letter" && a.answer.includes("Birch Data (TEST)")));
  assert(r.answers.some((a) => /Tailored for this posting/.test(a.question) && /Python/.test(a.answer)));
  assert(r.covers.some((c) => c.startsWith("the cover letter ")), r.covers.join("; "));
});

Deno.test("R13/4 the role-family cache: one render per family; per-posting matches stay the posting's own", async () => {
  const p = person(), cache = newBatchCache();
  const base = "Requirements: SQL, Python, Excel, dashboards. Entry level.";
  const a = await tailorForBatch({ userId: USER, profile: p, render, cache, now: NOW, contact: "confirmed", posting: posting("A Co (TEST)", `${base} Visa sponsorship available.`) });
  const b = await tailorForBatch({ userId: USER, profile: p, render, cache, now: NOW, contact: "confirmed", posting: posting("B Co (TEST)", `${base} We sponsor visas.`) });
  const c = await tailorForBatch({ userId: USER, profile: p, render, cache, now: NOW, contact: "confirmed", posting: posting("C Co (TEST)", "Requirements: Python, Go, Kubernetes, Docker. Entry level.", "Software Engineer") });
  assert(a.ok && b.ok && c.ok);
  if (!a.ok || !b.ok || !c.ok) return;
  eq([a.cached.resume, b.cached.resume, c.cached.resume], [false, true, false]);
  eq(a.sha256, b.sha256);
  eq(cache.misses.resume, 2);
  assert(c.matches.find((m) => m.requirement === "Kubernetes")?.met, "Kubernetes is theirs");
  const ms: number[] = [];
  for (let i = 0; i < 50; i++) { const t = await tailorForBatch({ userId: USER, profile: p, render, cache, now: NOW, contact: "confirmed", posting: posting(`Co ${i} (TEST)`, `${base}${i % 7 === 0 ? " Please include a cover letter." : ""}`) }); assert(t.ok); ms.push(t.ms); }
  const total = ms.reduce((x, y) => x + y, 0);
  console.log(`  measured: 50 postings of one family tailored in ${total} ms (${(total / 50).toFixed(1)} ms each, cache hits ${cache.hits.resume})`);
  assert(total < 60_000, "50 roles in under a minute");
});

Deno.test("R13/5 format rules per field and level", async () => {
  const p = person();
  const f = (title: string, text = "") => formatModeOf({ title, text, profile: p, now: NOW });
  eq([f("Software Engineer Intern").mode, f("Data Analyst").mode, f("Investment Banking Analyst", "investment bank").mode, f("Registered Nurse").mode,
    f("Postdoctoral Researcher - postdoc").mode, f("Program Analyst", "Apply on USAJOBS. GS-9").mode, f("Marketing Coordinator").mode, f("Associate Consultant").mode],
    ["software", "software", "finance", "nursing", "academic", "federal", "general", "consulting"]);
  const swe = f("Software Engineer Intern");
  eq([swe.level, swe.maxPages], ["student", 1]);
  eq(swe.order.slice(0, 4), ["education", "skills", "experience", "project"]); // MIT CAPD new grad
  eq(f("Investment Banking Analyst", "investment bank").order.slice(0, 3), ["education", "experience", "leadership"]); // Penn / Duke
  eq(f("Registered Nurse").order[0], "certification"); // licensure first
  eq(f("Program Analyst", "USAJOBS GS-9").maxPages, 2); // OPM two-page limit
  eq(f("Postdoctoral Researcher - postdoc").maxPages, null); // CV: no cap
  // The printed order follows the mode (the same cited lines, only reordered).
  const doc = { sections: [{ heading: "Skills", lines: [{ text: "Python", factIds: ["F-007"] }] }, { heading: "Projects", lines: [] }, { heading: "Experience", lines: [] }, { heading: "Education", lines: [{ text: "TEST University", factIds: ["F-001"] }] }] };
  eq(orderSections(doc, swe.order).sections.map((s: any) => s.heading), ["Education", "Skills", "Experience", "Projects"]);
  // On the rendered file: a text PDF within the page cap, no image, under 2 MB, sections in the mode's order.
  const t = await tailorForBatch({ userId: USER, profile: p, render, now: NOW, contact: "confirmed", posting: posting("Gamma (TEST)", "Requirements: Python, Go.", "Software Engineer Intern") });
  assert(t.ok);
  if (!t.ok) return;
  eq(pdfPages(t.pdf), 1);
  assert(t.pdf.length <= 2 * 1024 * 1024);
  eq(await fileProblems(t.pdf, swe), []);
  const heads = t.lines.filter((l) => /^(EDUCATION|SKILLS|EXPERIENCE|PROJECTS|LEADERSHIP)$/i.test(l.trim())).map((l) => l.trim().toLowerCase());
  eq(heads.slice(0, 3), ["education", "skills", "experience"]);
  // The file rules refuse what an ATS cannot parse.
  const img = new TextEncoder().encode("%PDF-1.4\n1 0 obj << /Type /XObject /Subtype /Image >> endobj\n%%EOF\n");
  assert((await fileProblems(img, swe)).some((x) => /image/.test(x)) && (await fileProblems(img, swe)).some((x) => /no text/.test(x)));
  const pages3 = new TextEncoder().encode(`%PDF-1.4\n${"<< /Type /Page >>\n".repeat(3)}%%EOF`);
  assert((await fileProblems(pages3, swe)).some((x) => /3 pages, over this field's 1-page rule/.test(x)));
  assert((await fileProblems(new Uint8Array(2 * 1024 * 1024 + 10).fill(32), swe)).some((x) => /over the 2 MB/.test(x)));
  eq((await pdfLines(t.pdf)).length > 5, true);
});

Deno.test("R13/6 requirements are the posting's own words, basic qualifications only", () => {
  eq(requirementsOf("Data Analyst. Requirements: SQL, Python, Excel, dashboards. Entry level. Visa sponsorship available for this role."), ["SQL", "Python", "Excel", "dashboards"]);
  eq(requirementsOf("About the role: reporting.\nRequirements:\n- Experience with SQL and PostgreSQL\n- Build dashboards\nNice to have: React"), ["SQL", "PostgreSQL", "Build dashboards"]);
  eq(ownContact([{ key: "fact:first_name", answer: "Jordan" }, { key: "fact:work_authorization", answer: "Yes" }, { key: "fact:email", answer: "j@example.test" }]), ["Jordan", "j@example.test"]);
});
