// D-095 review follow-ups (architect rulings, 2026-11-30), the parts that need no database or browser:
//   H1  the person's own latest statement outranks a resume header value: a phone, email or name they state that differs
//       from the confirmed header takes that header fact out of their profile, so the field is asked and their words are
//       offered back for the normal confirm ("use N"); the header never silently stands in for what they said.
//   M1  header facts live only while their resume is the confirmed record: the chat's own profile drops every header fact
//       whose upload hash is not the record's (deleted, replaced, or never recorded).
//   L1  evidenceResumeHeader refuses an upload with no sha256; trustedManifest keeps a header fact only with an upload hash,
//       and only that of the resume it is sent with when the caller names it.
//   deno test -A --no-check tests/architect/resume-header-d095-followups-20261130.test.ts
import assertNode from "node:assert/strict";
import { evidenceResumeConfirmation, headerHygiene, heldEvents, sha256Hex } from "../../supabase/functions/_shared/career_router_evidence.ts";
import { trustedManifest } from "../../extension/src/apply_core.ts";

const eq = (a: unknown, b: unknown, m?: string) => assertNode.deepStrictEqual(a, b, m);
const U = "7b0f8f8e-6a43-4a49-9d2c-0000000d1130";
const SHA = "a".repeat(64), OTHER = "b".repeat(64);
const header = (label: string, value: string, sha: string | null = SHA) => ({
  id: `resume-header:${label.toLowerCase().replace(/ /g, "_")}`, kind: "profile", name: label, value, text: `${label}: ${value}`, status: "confirmed",
  needs_confirmation: false, source: "resume-header", provenance: "owner confirmed these resume entries (2026-11-30T00:00:00.000Z)", confirmation_event_id: `e-${label}`,
  confirmed_at: "2026-11-30T00:00:00.000Z", ...(sha === null ? {} : { source_ref: { upload: "agent_messages:1", upload_sha256: sha, header: true } }),
});
const entry = { id: "E1", kind: "education", text: "X College - B.S. Math", status: "confirmed", needs_confirmation: false };
const profile = (facts: unknown[]) => ({ user_id: U, facts });
const ids = (p: { facts: { id: string }[] }) => p.facts.map((f) => f.id).sort();

Deno.test("L1: an upload with no sha256 gives no header facts", async () => {
  const NEW = "Mary Smith\nChicago, IL | mary@example.test | 312-555-0100\n\nEDUCATION\nX College - B.S. Math";
  const after = { facts: [{ ...entry, status: "confirmed", needs_confirmation: false }], resume_header: { name: "Mary Smith", email: "mary@example.test", contactLine: "Chicago, IL | mary@example.test | 312-555-0100", confirmed_at: "2026-11-30T00:00:00Z" } };
  const r = await evidenceResumeConfirmation({ userId: U, now: Date.parse("2026-11-30T00:00:00Z"), message: "yes", before: { facts: [{ ...entry, status: "draft", needs_confirmation: true }] }, after,
    out: { intent: "career_resume_ingest", resultStatus: "completed" }, shown: { text: `At the top: Mary Smith | Chicago, IL | mary@example.test | 312-555-0100\n1. X College - B.S. Math`, message_ids: ["1"] },
    upload: { kind: "message", ref: "agent_messages:9", sha256: "", text: NEW }, events: heldEvents() } as any);
  eq(r.header ?? 0, 0, "no header fact without the upload's hash");
  eq(after.facts.filter((f: any) => String(f.id).startsWith("resume-header:")), []);
  eq(typeof (await sha256Hex(NEW)), "string");
});

Deno.test("L1: trustedManifest keeps a header fact only bound to a resume, and only to the one it is sent with", () => {
  const kept = (facts: unknown[], resume: { sha256: string; upload_sha256?: string } | null) => trustedManifest({ owner: U, file: profile(facts), rows: [], resume }).answers.phone?.value ?? null;
  eq(kept([header("Phone", "312-555-0142")], null), "312-555-0142", "bound, no resume named: kept");
  eq(kept([header("Phone", "312-555-0142")], { sha256: "c".repeat(64), upload_sha256: SHA }), "312-555-0142", "bound to the resume it is sent with: kept");
  eq(kept([header("Phone", "312-555-0142")], { sha256: "c".repeat(64), upload_sha256: OTHER }), null, "another resume's header: not kept");
  eq(kept([header("Phone", "312-555-0142", null)], null), null, "bound to no resume: not kept");
  eq(kept([header("Phone", "312-555-0142", "")], null), null, "an empty hash: not kept");
});

Deno.test("M1: the chat's profile drops header facts not bound to the confirmed record (deleted, replaced, none)", () => {
  const all = () => profile([entry, header("Full name", "Jordan Rivera"), header("Email", "jordan.rivera@example.test"), header("Phone", "312-555-0142")]);
  const same = all();
  eq(headerHygiene(same, { recordSha: SHA }), [], "bound to the record: nothing dropped");
  eq(ids(same).length, 4);
  const replaced = all();
  eq(headerHygiene(replaced, { recordSha: OTHER }).sort(), ["resume-header:email", "resume-header:full_name", "resume-header:phone"], "replaced: all dropped");
  eq(ids(replaced), ["E1"]);
  const deleted = all();
  eq(headerHygiene(deleted, { recordSha: null }).length, 3, "deleted or never recorded: all dropped");
  eq(ids(deleted), ["E1"]);
  const unread = all();
  eq(headerHygiene(unread, {}), [], "the record could not be read: nothing is decided from it");
  eq(ids(unread).length, 4);
});

Deno.test("H1: the person's own differing statement takes the header fact out; the same value, or no statement, leaves it", () => {
  const all = () => profile([entry, header("Full name", "Jordan Rivera"), header("First name", "Jordan"), header("Last name", "Rivera"), header("Email", "jordan.rivera@example.test"), header("Phone", "312-555-0142")]);
  const phone = all();
  eq(headerHygiene(phone, { message: "my phone number is 312-555-9999" }), ["resume-header:phone"]);
  const email = all();
  eq(headerHygiene(email, { message: "my email is jordan.new@example.test" }), ["resume-header:email"]);
  const name = all();
  eq(headerHygiene(name, { message: "my name is Jordan Smith" }).sort(), ["resume-header:first_name", "resume-header:full_name", "resume-header:last_name"]);
  for (const m of ["my phone number is 312-555-0142", "my phone number is (312) 555-0142", "my email is Jordan.Rivera@example.test", "my name is Jordan Rivera",
    "what is my phone number?", "my sister's phone is 312-555-9999", "my phone might be 312-555-9999 soon", "apply to the analyst role"]) {
    const p = all();
    eq(headerHygiene(p, { message: m }), [], m);
  }
});
