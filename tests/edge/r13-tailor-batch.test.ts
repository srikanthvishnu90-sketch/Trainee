// R13 tailor-batch (work order 2026-11-29; architect decision on #895): each role of an approved batch gets its own tailored
// resume from confirmed facts only; requirements match WHOLE words only; the payload hash binds the file; the bridge keeps a
// tailored file only when every printed line is on the record, never calls the base resume tailored, and derives what the
// file shows itself; the field-and-level format rules hold. No cover letters (out of this change). In process: the real
// renderer and the real truth checks, no network, no database, no model.
import assertNode from "node:assert/strict";
import { CareerProfile } from "../../supabase/functions/_shared/router_core.career.js";
import { edgeRenderer } from "../../supabase/functions/_shared/career_tailor.ts";
import {
  docFromLines, fileProblems, fileWarnings, formatModeOf, hasWhole, newBatchCache, orderSections, ownContact, pdfLines, pdfPages, qualificationMatches,
  requirementsOf, tailoredFileProblems, tailorForBatch, tailoringFromFile, TARGET_FILE_BYTES, tokensOf,
} from "../../supabase/functions/_shared/career_batch_tailor.ts";
import { hashApplyPayload } from "../../supabase/functions/_shared/career_apply_store.ts";
import { preparedCardProblem, resumeCardLine } from "../../supabase/functions/_shared/career_prepared_card.ts";
import { reviewOf } from "../../supabase/functions/_shared/application_review.ts";
import { handlePrepareBridge, prepareToken } from "../../supabase/functions/_shared/cloud_prepare.ts";
import { tailoredOrKept } from "../../workers/career-cloud/prepare-runner.ts";

const eq = (a: unknown, b: unknown, m?: string) => assertNode.deepStrictEqual(a, b, m);
const assert = (v: unknown, m?: string) => assertNode.ok(v, m);
const USER = "00000000-0000-4000-8000-000000000613";
const NOW = Date.parse("2026-11-29T18:00:00Z");
const RESUME_TEXT = await Deno.readTextFile(new URL("../../packages/career-data/fixtures/test-resume.txt", import.meta.url));
// The fixture person, every fact confirmed by them; plus a draft they never confirmed (its Tableau must never print).
function person(o: { draft?: boolean; extra?: { kind: string; title: string; text: string }[] } = {}) {
  const head = RESUME_TEXT.split("\n").map((l) => l.trim()).filter(Boolean);
  const p = CareerProfile.createProfile({ basics: { name: head[1].replace(/\s*\(TEST\)\s*$/, ""), email: /[\w.]+@[\w.]+/.exec(RESUME_TEXT)![0], location: "Chicago, IL" } });
  CareerProfile.ingestResume(p, { text: RESUME_TEXT, fileName: "test-resume.txt" });
  for (const x of o.extra ?? []) CareerProfile.addFact(p, { ...x, bullets: [x.text] });
  for (const f of p.facts) CareerProfile.confirmFact(p, f.id);
  if (o.draft) CareerProfile.addFact(p, { kind: "experience", title: "Tableau Developer, Draftco", text: "Built Tableau dashboards in Snowflake for 900 analysts", bullets: ["Built Tableau dashboards in Snowflake for 900 analysts"], needs_confirmation: true, status: "draft" });
  return p;
}
const render = edgeRenderer();
const posting = (company: string, description: string, title = "Data Analyst") => ({ job_id: `greenhouse:${company.toLowerCase().replace(/[^a-z]/g, "")}:1`, company, title, description });
const LACKED = ["Tableau", "Snowflake", "SQL", "Looker"];

Deno.test("R13/1 a tailored resume holds only confirmed facts; a skill the posting asks for and they lack is never added (adversarial)", async () => {
  const p = person({ draft: true });
  const t = await tailorForBatch({ userId: USER, profile: p, render, now: NOW, contact: "confirmed",
    posting: posting("Acme Analytics (TEST)", "Requirements: SQL, Python, Tableau, Snowflake, dashboards, Looker. Entry level.") });
  assert(t.ok, `tailored: ${!t.ok && t.why}`);
  if (!t.ok) return;
  const text = t.lines.join("\n");
  for (const s of LACKED) assert(!hasWhole(text, s), `${s} is on the printed resume: ${text}`);
  assert(!/Draftco|900 analysts/.test(text), "the unconfirmed draft's words reached the resume");
  eq(await tailoredFileProblems(t.pdf, p), []); // every printed line is on the confirmed record
  eq(t.requirements, ["SQL", "Python", "Tableau", "Snowflake", "dashboards", "Looker"]);
  const byReq = Object.fromEntries(t.matches.map((m) => [m.requirement, m]));
  for (const s of LACKED) eq(byReq[s].met, false, `${s} must not be met`);
  assert(byReq.Python.met && byReq.Python.mirrored && text.includes(byReq.Python.line!), "Python beside its printed line");
  assert(byReq.dashboards.met && /dashboard/.test(byReq.dashboards.line!), "dashboards backed by the reporting-dashboard bullet");
  eq(t.tailoring.not_met, ["SQL", "Tableau", "Snowflake", "Looker"]);
});

Deno.test("R13/2 whole words only: R, Go, C, Scala, .NET, C++ are not met by R&D, go-to-market, CRM or C-suite; R (programming) is met by R", () => {
  eq(tokensOf("an R&D budget, go-to-market for the C-suite; CRM, C++, C#, .NET and TypeScript/JavaScript."),
    ["an", "R&D", "budget", "go-to-market", "for", "the", "C-suite", "CRM", "C++", "C#", ".NET", "and", "TypeScript", "JavaScript"]);
  const p = person({ extra: [
    { kind: "experience", title: "Strategy Intern, TEST Corp, June 2023 - August 2023", text: "Managed an R&D budget and a go-to-market plan for the C-suite in the CRM" },
  ] });
  const doc = { sections: [{ heading: "Experience", lines: [{ text: "Managed an R&D budget and a go-to-market plan for the C-suite in the CRM", factIds: [] }] }] };
  for (const r of ["R", "Go", "C", "Scala", ".NET", "C++"]) {
    const m = qualificationMatches([r], doc, p)[0];
    // Go is the person's own confirmed skill (DeployBoard, Skills): met by THAT fact, never by "go-to-market".
    if (r === "Go") { assert(m.met && m.line === null, `Go is met only by their own Go fact, not by the go-to-market line: ${JSON.stringify(m)}`); continue; }
    eq(m.met, false, `${r} must not be met by R&D / go-to-market / CRM / C-suite`);
  }
  const noGo = person();
  noGo.facts = noGo.facts.filter((f: any) => !/\bGo\b/.test(`${f.title} ${f.text} ${f.name ?? ""}`));
  CareerProfile.addFact(noGo, { kind: "experience", title: "Strategy Intern, TEST Corp, June 2023 - August 2023", text: "Managed a go-to-market plan", bullets: ["Managed a go-to-market plan"] });
  for (const f of noGo.facts) CareerProfile.confirmFact(noGo, f.id);
  eq(qualificationMatches(["Go"], doc, noGo)[0].met, false, "without a Go fact, go-to-market never makes Go met");
  const withR = person({ extra: [{ kind: "project", title: "Survey analysis (TEST project)", text: "Fitted regression models in R for 3 surveys" }] });
  const rDoc = { sections: [{ heading: "Projects", lines: [{ text: "Fitted regression models in R for 3 surveys", factIds: [] }] }] };
  const rm = qualificationMatches(["R (programming)"], rDoc, withR)[0];
  assert(rm.met && rm.line === "Fitted regression models in R for 3 surveys", JSON.stringify(rm));
  assert(!hasWhole("we will go there", "Go"), "the English go is not Go");
  assert(!hasWhole("ASP.NET apps", ".NET") && hasWhole("Built .NET apps", ".NET"));
  assert(!hasWhole("PostgreSQL", "SQL"), "SQL is not a fragment of PostgreSQL");
  // The everyday word is not the skill: a label at a sentence's start, or a word after it that makes it ordinary.
  for (const [h, n] of [["Go: launch checklist", "Go"], ["Go live with the new site", "Go"], ["Organised a Java coffee morning", "Java"], ["Ran the sql user group", "SQL"]]) eq(hasWhole(h, n), false, `${n} in "${h}"`);
  for (const [h, n] of [["Built DeployBoard in Go to deploy apps", "Go"], ["Skill: Go", "Go"], ["Built services in Java and SQL", "Java"], ["Wrote SQL for 3 dashboards", "SQL"]]) eq(hasWhole(h, n), true, `${n} in "${h}"`);
});

Deno.test("R13/3 the payload hash binds the file; the File shows each role's tailored resume and what it shows", async () => {
  const p = person();
  const t = await tailorForBatch({ userId: USER, profile: p, render, now: NOW, contact: "confirmed", posting: posting("Birch Data (TEST)", "Requirements: Python, Excel, reporting.") });
  assert(t.ok);
  if (!t.ok) return;
  const card = ["Birch Data (TEST)", resumeCardLine("x.pdf", t.sha256, { tailored: true, persona: null }), "Sends to https://boards.greenhouse.io/birchdata/jobs/1"];
  const payload = { version: 1, user_id: USER, job_id: "greenhouse:birchdata:1", company: "Birch Data (TEST)", url: "https://boards.greenhouse.io/birchdata/jobs/1", fields: [],
    destination: "https://boards.greenhouse.io/birchdata/jobs/1", resume_sha256: t.sha256, resume_tailored: true, resume_tailoring: t.tailoring,
    privacy_epoch: 0, account_version: 0, expires_at: new Date(NOW + 86400000).toISOString() };
  eq(preparedCardProblem(payload, card, null), null);
  const h = await hashApplyPayload(payload);
  assert(h !== await hashApplyPayload({ ...payload, resume_sha256: "0".repeat(64) }), "the resume file is not bound");
  assert(h !== await hashApplyPayload({ ...payload, resume_tailoring: { ...t.tailoring, met: [] } }), "the tailoring account is not bound");
  const r = reviewOf({ id: "p1", payload, payload_hash: h, card_lines: card, title: "Data Analyst" });
  assert(r.resume_meta?.target.startsWith("tailored for Data Analyst at Birch Data (TEST)"), JSON.stringify(r.resume_meta));
  assert(r.answers.some((a) => /Tailored for this posting/.test(a.question) && /Python/.test(a.answer)));
  assert(!JSON.stringify(payload).includes("cover_letter") && !r.files.some((f) => /cover letter/i.test(f)), "no cover letter in this change");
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
  assert(c.matches.find((m) => m.requirement === "Kubernetes")?.met, "Kubernetes is theirs");
  const ms: number[] = [];
  for (let i = 0; i < 50; i++) { const t = await tailorForBatch({ userId: USER, profile: p, render, cache, now: NOW, contact: "confirmed", posting: posting(`Co ${i} (TEST)`, base) }); assert(t.ok); ms.push(t.ms); }
  const total = ms.reduce((x, y) => x + y, 0);
  console.log(`  measured: 50 postings of one family tailored in ${total} ms (${(total / 50).toFixed(1)} ms each, cache hits ${cache.hits.resume})`);
  assert(total < 60_000, "50 roles in under a minute");
});

Deno.test("R13/5 format rules per field and level: section order and the page cap by level", async () => {
  const student = person();
  const f = (title: string, text = "", p = student) => formatModeOf({ title, text, profile: p, now: NOW });
  eq([f("Software Engineer Intern").mode, f("Data Analyst").mode, f("Investment Banking Analyst", "investment bank").mode, f("Registered Nurse").mode,
    f("Postdoctoral Researcher - postdoc").mode, f("Program Analyst", "Apply on USAJOBS. GS-9").mode, f("Marketing Coordinator").mode, f("Associate Consultant").mode],
    ["software", "software", "finance", "nursing", "academic", "federal", "general", "consulting"]);
  eq(f("Software Engineer Intern").order.slice(0, 4), ["education", "skills", "experience", "project"]); // MIT CAPD new grad
  eq(f("Investment Banking Analyst", "investment bank").order.slice(0, 3), ["education", "experience", "leadership"]); // Penn / Duke
  eq(f("Registered Nurse").order[0], "certification"); // licensure first
  // Page caps by level (architect, #895): students 1 page in every field but federal (2) and academic (no cap).
  eq([f("Software Engineer Intern").maxPages, f("Investment Banking Analyst", "investment bank").maxPages, f("Marketing Coordinator").maxPages,
    f("Program Analyst", "USAJOBS GS-9").maxPages, f("Postdoctoral Researcher - postdoc").maxPages], [1, 1, 1, 2, null]);
  // Experienced: finance and consulting 1 page under 10 years, 2 at 10 or more; others 2.
  const exp = (first: number) => {
    const p = CareerProfile.createProfile({ basics: { name: "Sam Example", email: "sam@example.test" } });
    CareerProfile.addFact(p, { kind: "experience", title: `Analyst, TEST Bank, June ${first} - Present`, text: "Built models in Excel", bullets: ["Built models in Excel"] });
    CareerProfile.addFact(p, { kind: "education", title: "TEST University - B.A. Economics, 2010", text: "B.A. Economics" });
    for (const x of p.facts) CareerProfile.confirmFact(p, x.id);
    return p;
  };
  eq([f("Vice President", "private equity", exp(2020)).maxPages, f("Vice President", "private equity", exp(2012)).maxPages, f("Senior Consultant", "", exp(2019)).maxPages,
    f("Senior Consultant", "", exp(2014)).maxPages, f("Senior Software Engineer", "", exp(2020)).maxPages, f("Office Manager", "", exp(2021)).maxPages], [1, 2, 1, 2, 2, 2]);
  const doc = { sections: [{ heading: "Skills", lines: [{ text: "Python", factIds: ["F-007"] }] }, { heading: "Projects", lines: [] }, { heading: "Experience", lines: [] }, { heading: "Education", lines: [{ text: "TEST University", factIds: ["F-001"] }] }] };
  eq(orderSections(doc, f("Software Engineer Intern").order).sections.map((s: any) => s.heading), ["Education", "Skills", "Experience", "Projects"]);
  // On the rendered file: a text PDF within the page cap, no image, under the 1 MB target, sections in the mode's order.
  const t = await tailorForBatch({ userId: USER, profile: student, render, now: NOW, contact: "confirmed", posting: posting("Gamma (TEST)", "Requirements: Python, Go.", "Software Engineer Intern") });
  assert(t.ok);
  if (!t.ok) return;
  eq(pdfPages(t.pdf), 1);
  eq(t.warnings, []);
  eq(await fileProblems(t.pdf, { maxPages: 1 }), []);
  const heads = t.lines.filter((l) => /^(EDUCATION|SKILLS|EXPERIENCE|PROJECTS|LEADERSHIP)$/i.test(l.trim())).map((l) => l.trim().toLowerCase());
  eq(heads.slice(0, 3), ["education", "skills", "experience"]);
  // The file rules: an image, a scanned file, a page over the cap and over 2 MB are refused; over 1 MB is a warning.
  const img = new TextEncoder().encode("%PDF-1.4\n1 0 obj << /Type /XObject /Subtype /Image >> endobj\n%%EOF\n");
  const ip = await fileProblems(img, { maxPages: 1 });
  assert(ip.some((x) => /image/.test(x)) && ip.some((x) => /no text/.test(x)));
  assert((await fileProblems(new TextEncoder().encode(`%PDF-1.4\n${"<< /Type /Page >>\n".repeat(3)}%%EOF`), { maxPages: 1 })).some((x) => /3 pages, over this field's 1-page rule/.test(x)));
  assert((await fileProblems(new Uint8Array(2 * 1024 * 1024 + 10).fill(32), { maxPages: 1 })).some((x) => /over the 2 MB/.test(x)));
  eq(fileWarnings(new Uint8Array(TARGET_FILE_BYTES + 1)).length, 1);
  eq(fileWarnings(new Uint8Array(TARGET_FILE_BYTES)).length, 0);
  eq((await pdfLines(t.pdf)).length > 5, true);
});

Deno.test("R13/6 requirements are the posting's own words, basic qualifications only", () => {
  eq(requirementsOf("Data Analyst. Requirements: SQL, Python, Excel, dashboards. Entry level. Visa sponsorship available for this role."), ["SQL", "Python", "Excel", "dashboards"]);
  eq(requirementsOf("About the role: reporting.\nRequirements:\n- Experience with SQL and PostgreSQL\n- Build dashboards\nNice to have: React"), ["SQL", "PostgreSQL", "Build dashboards"]);
  eq(ownContact([{ key: "fact:first_name", answer: "Jordan" }, { key: "fact:work_authorization", answer: "Yes" }, { key: "fact:email", answer: "j@example.test" }]), ["Jordan", "j@example.test"]);
});

// ------------------------------------------------------------------------------------------------ the bridge
const SECRET = "s".repeat(40), RID = "11111111-1111-4111-8111-111111111111", LEASE = "22222222-2222-4222-8222-222222222222", POST = "greenhouse:birchdata:1";
const URL_ = "https://boards.greenhouse.io/birchdata/jobs/1";
async function bridgeWorld(o: { base: Uint8Array; tailored?: Uint8Array | null; profile: any; description: string; tailoredOn?: boolean }) {
  const b64 = (u: Uint8Array) => { let s = ""; for (const x of u) s += String.fromCharCode(x); return btoa(s); };
  const sha = async (u: Uint8Array) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", u as BufferSource))).map((n) => n.toString(16).padStart(2, "0")).join("");
  const baseRow = { filename: "Alex_Testcase_Resume.pdf", sha256: await sha(o.base), b64: b64(o.base) };
  let kept: any = o.tailored ? { filename: "Alex_Testcase_Resume.pdf", sha256: await sha(o.tailored), b64: b64(o.tailored), posting: POST, origin: "person" } : baseRow;
  let profile = o.profile;
  const stored: any[] = [];
  const deps = {
    secret: SECRET, tailored: o.tailoredOn !== false,
    readRequest: async () => ({ id: RID, user_id: USER, job_ids: [POST], lease_token: LEASE, state: "running", claimed_at: new Date().toISOString() }),
    rpc: async (name: string, args: any) => {
      if (name === "career_apply_prepare_request_posting") return { job_id: POST, url: URL_, company: "Birch Data (TEST)", title: "Data Analyst", description: o.description };
      if (name === "career_apply_cloud_resume_for_posting") return kept;
      if (name === "career_apply_cloud_resume_kept_for") return baseRow;
      if (name === "career_apply_profile_for") return profile;
      if (name === "career_apply_answers_for") return [];
      if (name === "career_apply_posting_resume_put" || name === "career_apply_posting_resume_put_batch") {
        kept = { filename: args.p_filename, sha256: await sha(Uint8Array.from(atob(args.p_b64), (c) => c.charCodeAt(0))), b64: args.p_b64, posting: args.p_posting, origin: name.endsWith("_batch") ? "batch" : "person" };
        return kept.sha256;
      }
      if (name === "career_apply_prepare_for") { stored.push(args); return { id: "p1" }; }
      return null;
    },
  };
  const token = await prepareToken(SECRET, RID, LEASE, "sbx_A");
  const call = (op: string, extra: any = {}) => handlePrepareBridge(op, { id: RID, sandbox: "sbx_A", token, ...extra }, deps as any);
  return { call, stored, baseRow, kept: () => kept, setProfile: (p: any) => { profile = p; } };
}
const prepared = (sha: string, extra: Record<string, unknown> = {}) => ({
  name: "career_apply_prepare_for", args: { p_posting_job_id: POST, p_card_lines: ["Birch Data (TEST)", resumeCardLine("Alex_Testcase_Resume.pdf", sha, extra.resume_tailored ? { tailored: true, persona: null } : null), `Sends to ${URL_}`],
    p_payload: { version: 1, user_id: USER, job_id: POST, company: "Birch Data (TEST)", url: URL_, fields: [], destination: URL_, resume_sha256: sha, ...extra } },
});

Deno.test("R13/7 the bridge: keeps a checked file, derives what it shows itself, never calls the base resume tailored, refuses an invented line", async () => {
  const p = person(), description = "Data Analyst. Requirements: SQL, Python, Excel, dashboards, Tableau. Entry level.";
  const t = await tailorForBatch({ userId: USER, profile: p, render, now: NOW, contact: "confirmed", posting: posting("Birch Data (TEST)", description) });
  const base = await tailorForBatch({ userId: USER, profile: p, render, now: NOW, contact: "confirmed", posting: posting("Other (TEST)", "Requirements: Go, Kubernetes.", "Software Engineer") });
  assert(t.ok && base.ok && t.sha256 !== base.sha256);
  if (!t.ok || !base.ok) return;
  const b64 = (u: Uint8Array) => { let s = ""; for (const x of u) s += String.fromCharCode(x); return btoa(s); };
  // Kept: the bridge's own check passes, and it answers with the hash.
  const w = await bridgeWorld({ base: base.pdf, profile: p, description });
  const put = await w.call("tailored", { posting: POST, filename: "Alex_Testcase_Resume.pdf", b64: b64(t.pdf) });
  eq([put.status, (put.body as any).sha256], [200, t.sha256]);
  // A payload whose account of the file is the sandbox's invention: stored with the bridge's own derivation instead.
  const lie = { ...t.tailoring, met: [{ requirement: "Tableau", line: "Built Tableau dashboards", mirrored: true }], not_met: [] };
  const r = await w.call("rpc", prepared(t.sha256, { resume_tailored: true, resume_tailoring: lie }));
  eq(r.status, 200, JSON.stringify(r.body));
  const kept = w.stored[0].p_payload.resume_tailoring;
  eq(kept, tailoringFromFile({ lines: await pdfLines(t.pdf), title: "Data Analyst", description, profile: p, now: NOW }));
  assert(kept.not_met.includes("Tableau") && !kept.met.some((m: any) => m.requirement === "Tableau"), JSON.stringify(kept));
  // The base resume byte for byte is never stored as tailored; a tailoring account on an untailored resume is refused.
  const w2 = await bridgeWorld({ base: base.pdf, tailored: base.pdf, profile: p, description });
  eq((await w2.call("rpc", prepared(base.sha256, { resume_tailored: true }))).status, 422);
  const w3 = await bridgeWorld({ base: base.pdf, profile: p, description });
  eq((await w3.call("rpc", prepared(base.sha256, { resume_tailoring: t.tailoring }))).status, 422);
  // Without the bridge's tailored check switched on, nothing tailored is kept or stored.
  const w4 = await bridgeWorld({ base: base.pdf, profile: p, description, tailoredOn: false });
  eq((await w4.call("tailored", { posting: POST, filename: "Alex_Testcase_Resume.pdf", b64: b64(t.pdf) })).status, 403);
  // A file that prints a line off the record is refused (here: another person's record, so the name and lines are not theirs).
  const stranger = CareerProfile.createProfile({ basics: { name: "Pat Other", email: "pat@example.test" } });
  CareerProfile.addFact(stranger, { kind: "experience", title: "Cook, TEST Diner, 2020 - 2021", text: "Cooked", bullets: ["Cooked"] });
  for (const f of stranger.facts) CareerProfile.confirmFact(stranger, f.id);
  const w5 = await bridgeWorld({ base: base.pdf, profile: stranger, description });
  eq((await w5.call("tailored", { posting: POST, filename: "Alex_Testcase_Resume.pdf", b64: b64(t.pdf) })).status, 422);
  // The derivation reads the file's own lines (docFromLines), so the File's lines are lines the file prints.
  for (const m of kept.met) if (m.line) assert(docFromLines(await pdfLines(t.pdf)).sections.some((s) => s.lines.some((l) => l.text === m.line)), m.line);
});

Deno.test("R13/8 D-007 repro: a file a batch made in round 1 is never sent in round 2 once the person corrected their record", async () => {
  // Round 1: their record has Bar Inc and GPA 3.7; the batch tailors a file that prints both, and the bridge keeps it.
  const round1 = person({ extra: [{ kind: "experience", title: "Data Intern, Bar Inc, June 2023 - August 2023", text: "Built weekly Excel reports for Bar Inc sales" }] });
  const description = "Data Analyst. Requirements: Python, Excel, dashboards. Entry level.";
  const t1 = await tailorForBatch({ userId: USER, profile: round1, render, now: NOW, contact: "confirmed", posting: posting("Birch Data (TEST)", description) });
  const base = await tailorForBatch({ userId: USER, profile: round1, render, now: NOW, contact: "confirmed", posting: posting("Other (TEST)", "Requirements: Go, Kubernetes.", "Software Engineer") });
  assert(t1.ok && base.ok);
  if (!t1.ok || !base.ok) return;
  const printed1 = t1.lines.join("\n");
  assert(printed1.includes("Bar Inc") && printed1.includes("GPA 3.7"), printed1);
  const w = await bridgeWorld({ base: base.pdf, profile: round1, description });
  const b64 = (u: Uint8Array) => { let x = ""; for (const c of u) x += String.fromCharCode(c); return btoa(x); };
  eq((await w.call("tailored", { posting: POST, filename: "Alex_Testcase_Resume.pdf", b64: b64(t1.pdf) })).status, 200);
  eq(w.kept().origin, "batch", "a batch-made file is marked as the batch's, never the person's own");
  // They remove Bar Inc and correct the GPA to 3.5.
  const round2 = structuredClone(round1);
  round2.facts = round2.facts.filter((f: any) => !/Bar Inc/.test(`${f.title} ${f.text}`));
  for (const f of round2.facts) if (f.kind === "education") { f.title = String(f.title).replace("GPA 3.7", "GPA 3.5"); f.text = String(f.text).replace("GPA 3.7", "GPA 3.5"); }
  w.setProfile(round2);
  // The bridge no longer hands the round-1 file out for that posting: the base resume instead.
  const r = await w.call("resume", { posting: POST });
  eq((r.body as any).sha256, w.baseRow.sha256, "the stale file is not handed out");
  // A payload that still sends the round-1 file as tailored is refused; the base resume, not tailored, is stored.
  eq((await w.call("rpc", prepared(t1.sha256, { resume_tailored: true }))).status, 422);
  // Nor untagged: the stale file under the base file's name (review of #899 round 3).
  eq((await w.call("rpc", prepared(t1.sha256))).status, 422, "the stale round-1 file, untagged, is refused");
  eq((await w.call("rpc", prepared(w.baseRow.sha256))).status, 200);
  // The sandbox in round 2: the posting's old file is not theirs, so the resume is made again from the record as it is now.
  const call = async (op: string, extra: Record<string, unknown> = {}) => { const x = await w.call(op, extra); if (x.status !== 200) throw new Error(`${op}: ${x.status}`); return x.body; };
  const dir = await Deno.makeTempDir();
  try {
    const cand = { user_id: USER, job_id: POST, company: "Birch Data (TEST)", title: "Data Analyst", description };
    const got = await tailoredOrKept(call, { render, cache: newBatchCache() })(cand, dir, round2);
    assert(got && got.tag?.tailored && got.sha256 !== t1.sha256, `round 2 is a new file: ${JSON.stringify(got && { sha: got.sha256, tag: got.tag })}`);
    const printed2 = (await pdfLines(await Deno.readFile(got!.path))).join("\n");
    assert(!printed2.includes("Bar Inc") && !printed2.includes("GPA 3.7") && printed2.includes("GPA 3.5"), printed2);
    // When tailoring cannot be done in round 2 (no confirmed name and email to print), the TRUE base resume goes, untagged,
    // never the posting's old file.
    eq((await w.call("tailored", { posting: POST, filename: "Alex_Testcase_Resume.pdf", b64: b64(t1.pdf) })).status, 422, "the stale file cannot be kept again either");
    const noContact = structuredClone(round2); noContact.basics = {};
    const fallback = await tailoredOrKept(call, { render, cache: newBatchCache() })(cand, dir, noContact);
    eq([fallback?.sha256, fallback?.tag ?? null], [w.baseRow.sha256, null], "the base resume, not tailored");
  } finally { await Deno.remove(dir, { recursive: true }); }
});

Deno.test("R13/9 a person's own tailored file that no longer matches their record falls back safely to the base resume", async () => {
  const p = person({ extra: [{ kind: "experience", title: "Data Intern, Bar Inc, June 2023 - August 2023", text: "Built weekly Excel reports for Bar Inc sales" }] });
  const description = "Data Analyst. Requirements: Python, Excel. Entry level.";
  const own = await tailorForBatch({ userId: USER, profile: p, render, now: NOW, contact: "confirmed", posting: posting("Birch Data (TEST)", description) });
  const base = await tailorForBatch({ userId: USER, profile: p, render, now: NOW, contact: "confirmed", posting: posting("Other (TEST)", "Requirements: Go, Kubernetes.", "Software Engineer") });
  assert(own.ok && base.ok);
  if (!own.ok || !base.ok) return;
  // Their own file ("tailor ... and apply with it", origin person) is used while it matches their record.
  const w = await bridgeWorld({ base: base.pdf, tailored: own.pdf, profile: p, description });
  eq(((await w.call("resume", { posting: POST })).body as any).sha256, own.sha256);
  eq((await w.call("rpc", prepared(own.sha256))).status, 200);
  // Once they remove Bar Inc, the guard rejects that file: the base resume is handed out and only it can be stored.
  const fixed = structuredClone(p);
  fixed.facts = fixed.facts.filter((f: any) => !/Bar Inc/.test(`${f.title} ${f.text}`));
  w.setProfile(fixed);
  eq(((await w.call("resume", { posting: POST })).body as any).sha256, w.baseRow.sha256);
  eq((await w.call("rpc", prepared(own.sha256))).status, 422);
  eq((await w.call("rpc", prepared(w.baseRow.sha256))).status, 200);
});
