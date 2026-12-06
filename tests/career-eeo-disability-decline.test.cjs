// F-024 PERMANENT GUARD — the Lever EEO disability decline fill.
// Root cause: evidence/f-024.md in this package (commit c044c98eb message;
// the cited ROOT-CAUSE-F024 doc was never written). Module 149 fills
// every EEO field with "Decline to self-identify"; the helper's option
// matcher (matchOption in scripts/career/portal-browser-helper.cjs) only
// knew the WISH/DECLINE wordings of that one semantic choice, while
// Lever's disability select renders its refusal as "I do not want to
// answer" (the OFCCP CC-305 wording) — so the fill returned
// option_not_found in ~150 ms and the field silently stayed unset, in
// the same drives where the veteran select (rendered "I decline to
// self-identify…") filled fine.
// This guard drives the REAL matcher exported by the helper against the
// option sets as captured from the boards (evals/apply/questions-ci-b.json
// for disability; the FDSE drive record for veteran). It must stay green
// forever: if a future vocabulary edit re-narrows the decline class, the
// disability case goes red before any drive does.
// Check: node --test tests/career-eeo-disability-decline.test.cjs
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const helper = require(path.join(root, "scripts/career/portal-browser-helper.cjs"));
const { matchOption, isDeclineText } = helper;

const DECLINE = "Decline to self-identify"; // 149's EEO_DECLINE (§6.1 default)

// Lever eeo[disability], verbatim from the captured question bank
// (the refusal option's value really does carry a trailing space).
const DISABILITY = [
  { label: "Yes, I have a disability, or have had one in the past", value: "Yes, I have a disability, or have had one in the past" },
  { label: "No, I do not have a disability and have not had one in the past", value: "No, I do not have a disability and have not had one in the past" },
  { label: "I do not want to answer", value: "I do not want to answer " },
];
// Lever eeo[veteran]: the sibling whose decline DID fill in the same drives.
const VETERAN = [
  { label: "I identify as one or more of the classifications of protected veterans listed above", value: "I identify as one or more of the classifications of protected veterans listed above" },
  { label: "I am not a protected veteran", value: "I am not a protected veteran" },
  { label: "I decline to self-identify for protected veteran status", value: "I decline to self-identify for protected veteran status" },
];
// A WISH-worded sibling (gender), green before and after — regression control.
const GENDER = [
  { label: "Male", value: "Male" },
  { label: "Female", value: "Female" },
  { label: "I don't wish to answer", value: "I don't wish to answer" },
];

test("matcher seam is exported by the helper", () => {
  assert.equal(typeof matchOption, "function");
  assert.equal(typeof isDeclineText, "function");
});

test("F-024: disability decline lands on 'I do not want to answer'", () => {
  const hit = matchOption(DISABILITY, DECLINE);
  assert.ok(hit, "decline request must match the disability refusal option");
  assert.equal(hit.label, "I do not want to answer");
});

test("sibling parity: veteran decline still lands on its decline option", () => {
  const hit = matchOption(VETERAN, DECLINE);
  assert.ok(hit);
  assert.equal(hit.label, "I decline to self-identify for protected veteran status");
});

test("sibling parity: WISH-worded refusal (gender) still matches", () => {
  const hit = matchOption(GENDER, DECLINE);
  assert.ok(hit);
  assert.equal(hit.label, "I don't wish to answer");
});

test("explicit user EEO choice in WANT wording lands on the refusal option", () => {
  const hit = matchOption(DISABILITY, "I do not want to answer");
  assert.ok(hit);
  assert.equal(hit.label, "I do not want to answer");
});

test("negative: the substantive No answer exact-matches itself, never the refusal", () => {
  const hit = matchOption(DISABILITY, "No, I do not have a disability and have not had one in the past");
  assert.ok(hit);
  assert.equal(hit.label, "No, I do not have a disability and have not had one in the past");
});

test("negative: the substantive Yes answer exact-matches itself, never the refusal", () => {
  const hit = matchOption(DISABILITY, "Yes, I have a disability, or have had one in the past");
  assert.ok(hit);
  assert.equal(hit.label, "Yes, I have a disability, or have had one in the past");
});

test("negative: a decline request against a set with NO refusal option returns null (never invents)", () => {
  assert.equal(matchOption(DISABILITY.slice(0, 2), DECLINE), null);
});

test("predicate hygiene: no substantive option is decline-class; every refusal wording is", () => {
  for (const o of [...DISABILITY.slice(0, 2), ...VETERAN.slice(0, 2), ...GENDER.slice(0, 2)]) {
    assert.equal(isDeclineText(o.label), false, `substantive option must not be decline-class: ${o.label}`);
  }
  for (const s of ["I do not want to answer", "I decline to self-identify for protected veteran status", "I don't wish to answer", "Decline to self-identify", "Prefer not to answer", "Do not wish to disclose"]) {
    assert.equal(isDeclineText(s), true, `refusal wording must be decline-class: ${s}`);
  }
});

test("consistency: the helper's two decline predicates carry identical vocabulary", () => {
  const src = fs.readFileSync(path.join(root, "scripts/career/portal-browser-helper.cjs"), "utf8");
  const literals = src.match(/\/decline\|prefer not[^/]*\//g) || [];
  assert.equal(literals.length, 2, "expected exactly two decline predicates (matchOption + widget drive)");
  assert.equal(literals[0], literals[1], "the widget drive's decline predicate must not drift from matchOption's");
});
