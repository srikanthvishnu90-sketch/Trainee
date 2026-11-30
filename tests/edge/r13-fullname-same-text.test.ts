// Architect ruling on #898 (2026-11-30), option (a). An application approved with the derived full name
// (text-answer:<first>+<last>, "Alex Testcase") is still sent when the person later types a full name of their own that is the
// same text, compared on case and whitespace only. A different full name (a middle name, an accent) is a different answer:
// the approval is stale and refused at send (APPROVED_SOURCE_WITHDRAWN, recorded not submitted), as before. Found by
// flow-mass-apply-telegram step 8 under D-093 (every question answered at once; a later form asks "Full Legal Name").
// (fixture copied from tests/architect/approved-sources-fullname.test.ts) R9-G: the preparation (prepare-ahead.ts) and the send-time check (engine_input.ts read by current_sources.ts) must read
// the same approved sources. The preparation derives the full name from the person's texted first and last names; when
// the send check did not, every hosted application whose form asks "Full name" was refused at send with
// APPROVED_SOURCE_WITHDRAWN after the person's yes. Real engineInput, trustedManifest, planner, prepare and hashing; no
// network, no database, no browser.
import { assertEquals, assertThrows } from "jsr:@std/assert@1";
import { engineInput } from "../../workers/career-cloud/engine_input.ts";
import { assertCurrentApprovedSources } from "../../workers/career-cloud/current_sources.ts";
import { approvedTextAnswers, derivedFullNameHolds } from "../../workers/career-browser/approved_sources.ts";
import { engineFacts, prepare } from "../../workers/career-browser/approve-first.ts";
import { trustedManifest } from "../../extension/src/apply_core.ts";
import { applicationApprovalHash, planApplication } from "../../scripts/apply.ts";
import { hashApplyPayload } from "../../supabase/functions/_shared/career_apply_store.ts";

const OWNER = "00000000-0000-4000-8000-00000000ab01";
const URL = "https://jobs.lever.co/synthetic/fullname/apply", JOB = "lever:synthetic:fullname";
const SHA = "b".repeat(64), NOW = 1792627200000;
const row = (n: number, key: string, answer: string) =>
  ({ id: `00000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`, user_id: OWNER, key, kind: "fact", answer, state: "answered" });
const ROWS = [row(1, "fact:first_name", "Alex"), row(2, "fact:last_name", "Testcase"), row(3, "fact:email", "alex@example.test")];
const schema = [
  { name: "name", label: "Full name", type: "text", required: true, options: [] },
  { name: "email", label: "Email", type: "email", required: true, options: [] },
  { name: "resume", label: "Resume/CV", type: "file", required: true, options: [] },
];

// The card exactly as the preparation builds it: prepare-ahead.ts's rows (approvedTextAnswers), its merged facts file,
// the trust contract over both, the planner and approve-first's prepare.
async function preparedCard() {
  const rows = approvedTextAnswers(structuredClone(ROWS));
  const merged = engineFacts({ user_id: OWNER, answers: {}, saved: {} }, rows);
  const manifest = trustedManifest({ owner: OWNER, file: merged, rows, resume: { sha256: SHA } });
  const derived = Object.keys(manifest.byFactId).find((k) => k.includes("+"));
  if (!derived) throw Error("fixture: the preparation kept no derived full name");
  const artifact = { filename: "synthetic.pdf", sha256: SHA };
  const plan = planApplication({ manifest, userId: OWNER, jobId: JOB, employer: "Synthetic", schema, artifact, now: NOW });
  if (!plan.ready) throw Error("fixture planner failed: " + JSON.stringify(plan));
  const schemaHash = await hashApplyPayload(schema);
  const engineHash = await applicationApprovalHash({ userId: OWNER, posting: JOB, destination: URL, fields: plan.fields,
    resumeSha256: SHA, schemaHash, pageFieldNames: [], manifest });
  const p = await prepare({ url: URL, factsPath: "unused.json", resumePath: "unused.pdf", account: { epoch: 1, version: 1 }, now: NOW,
    runEngine: async () => ({ result: { state: "not_submitted", reason: "dry_run" }, evidence: { approval_hash: engineHash, schema,
      fields: plan.fields, sources: manifest.byFactId, replay_sources: Object.values(manifest.byFactId),
      trust: { quarantine_version: manifest.version, manifest_hash: manifest.hash },
      payload: { user_id: OWNER, posting: JOB, company: "Synthetic", destination: URL, resume: artifact, page_fields: {}, schema_hash: schemaHash } } }) } as any);
  if (!p.ready) throw Error("fixture prepare failed");
  return { payload: (p as any).payload, derived, plan };
}


const later = (answer: string) => [...ROWS, row(4, "fact:full_name", answer)];
const sendCheck = async (rows: any[]) => {
  const { payload } = await preparedCard();
  return () => assertCurrentApprovedSources(payload, engineInput({ owner: OWNER, profile: {}, rows: structuredClone(rows), resumeSha256: SHA }));
};

Deno.test("their own later full name, the same text as the joined first and last name: the approval still sends", async () => {
  for (const same of ["Alex Testcase", "alex testcase", "  ALEX   Testcase "]) (await sendCheck(later(same)))();
});

Deno.test("a different own full name (a middle name, an accent, another name) is a different answer: refused at send", async () => {
  for (const other of ["Alex James Testcase", "Alex Téstcase", "Alexandra Testcase", "Testcase Alex"]) {
    assertThrows(await sendCheck(later(other)), Error, "APPROVED_SOURCE_WITHDRAWN", other);
  }
});

Deno.test("nothing else changes: a changed first name, or two own full names, still refuse; no derived id, no pass", async () => {
  const changed = later("Alex Testcase").map((r) => r.key === "fact:first_name" ? { ...r, answer: "Sam" } : r);
  assertThrows(await sendCheck(changed), Error, "APPROVED_SOURCE_WITHDRAWN");
  assertThrows(await sendCheck([...later("Alex Testcase"), row(5, "fact:full_name", "Alex Testcase")]), Error, "APPROVED_SOURCE_WITHDRAWN");
  const rows = later("Alex Testcase");
  assertEquals(derivedFullNameHolds("text-answer:" + rows[0].id, "Alex Testcase", rows), false, "not a derived id");
  assertEquals(derivedFullNameHolds(`text-answer:${rows[0].id}+${rows[1].id}`, "Alex  Testcase", rows), false, "the approved value must be the exact join");
  assertEquals(derivedFullNameHolds(`text-answer:${rows[0].id}+${rows[1].id}`, "Alex Testcase", rows), true);
});
