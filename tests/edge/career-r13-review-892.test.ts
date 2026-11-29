// Independent review of #892 (REJECT, two blocking findings), each pinned on the captured forms of evals/apply/questions-ci.json.
// B1. "In what countries do you have the unrestricted right to work?" (Greenhouse, Elastic) is filled "United States" ONLY for a
//     person whose citizenship is exactly a US one AND whose authorization is yes AND whose sponsorship need is no; every other
//     person is asked. The trunk "permanent right to work" branch is held to the same anchored US citizenship.
// B2. The Ashby portfolio-link exemption covers only the "along with a password if applicable" companion wording; a label that
//     asks for the password itself stays never-by-text; the exempt question takes a single URL and nothing else, and its ask
//     says any password is typed on the form, never sent in chat.
import { assert, assertEquals } from "jsr:@std/assert@1";
import { isIdentityField, planForm } from "../../extension/src/apply_core.ts";
import { answerKey, NEVER_BY_TEXT } from "../../supabase/functions/_shared/question_map.ts";
import { checkAnswer, questionsText } from "../../supabase/functions/_shared/career_apply_questions.ts";

const ROOT = new URL("../../", import.meta.url);
const set = JSON.parse(Deno.readTextFileSync(new URL("evals/apply/questions-ci.json", ROOT)));
const NOW = Date.UTC(2026, 10, 29);
const posting = (id: string) => {
  const p = set.postings.find((x: any) => x.id === id);
  assert(p, `fixture ${id}`);
  return { ...p, fields: p.fields.map((f: any) => ({ name: f.name, label: f.label, required: !!f.required, type: f.type, options: (f.options || []).map((o: any) => ({ label: String(o.label), value: String(o.value ?? o.label) })) })) };
};
const facts = (o: Record<string, string>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, { value: v, factId: `T:${k}` }]));
const BASE = { full_name: "Test Person", first_name: "Test", last_name: "Person", email: "t@example.test", phone: "+1 312 555 0100", city: "Chicago", state: "IL", country: "United States", location: "Chicago, IL" };
const plan = (p: any, answers: any, saved: any = {}) => planForm({ userId: "TEST", jobId: p.id, company: p.company, family: p.family, schema: p.fields, answers, saved, now: NOW });

// ---------------------------------------------------------------------------------------------------------------- B1
const ELASTIC = posting("greenhouse-elastic-8148720");
const UNRESTRICTED = ELASTIC.fields.find((x: any) => /unrestricted right to work/.test(x.label));

Deno.test("B1: only a US citizen, authorized, with no sponsorship need, gets 'United States'", () => {
  for (const c of ["United States", "US", "U.S.", "USA", "United States of America", "America"]) {
    const r = plan(ELASTIC, facts({ ...BASE, citizenship: c, work_authorization: "Yes", sponsorship: "No" }));
    assertEquals(r.fill.find((x) => x.name === UNRESTRICTED.name)?.value, "United States", c);
  }
});

// The reviewer's table: every row is ASKED, never filled.
const ASKED: [string, Record<string, string>][] = [
  ["F-1 OPT (citizenship names the US in passing)", { citizenship: "India; US status: F-1 OPT", work_authorization: "Yes", sponsorship: "No" }],
  ["H-1B", { citizenship: "India", work_authorization: "Yes", sponsorship: "Yes" }],
  ["H-1B worded with the US", { citizenship: "India (US H-1B)", work_authorization: "Yes", sponsorship: "Yes" }],
  ["India, authorization No", { citizenship: "India", work_authorization: "No", sponsorship: "Yes" }],
  ["a non-US citizen, authorized, no sponsorship", { citizenship: "Canada", work_authorization: "Yes", sponsorship: "No" }],
  ["United States with authorization No", { citizenship: "United States", work_authorization: "No", sponsorship: "No" }],
  ["United States with sponsorship Yes", { citizenship: "United States", work_authorization: "Yes", sponsorship: "Yes" }],
  ["United States with sponsorship unstated", { citizenship: "United States", work_authorization: "Yes" }],
  ["United States with authorization unstated", { citizenship: "United States", sponsorship: "No" }],
  ["US permanent resident", { citizenship: "US permanent resident", work_authorization: "Yes", sponsorship: "No" }],
  ["not a US citizen", { citizenship: "not a US citizen", work_authorization: "Yes", sponsorship: "No" }],
  ["no citizenship stated", { work_authorization: "Yes", sponsorship: "No" }],
];
for (const [name, o] of ASKED) {
  Deno.test(`B1: unrestricted right to work is asked, never filled: ${name}`, () => {
    const r = plan(ELASTIC, facts({ ...BASE, ...o }));
    assert(!r.fill.some((x) => x.name === UNRESTRICTED.name), JSON.stringify(r.fill.find((x) => x.name === UNRESTRICTED.name)));
    assert(r.needs.some((n) => /unrestricted right to work/.test(n.label)), "asked");
  });
}

// The trunk "permanent" branch (WO-059, Viget's wording), held to the same anchored US citizenship.
const PERMANENT = { id: "r892-permanent", company: "Viget", family: "greenhouse", fields: [{ name: "perm", label: "Do you have permanent authorization to work in the United States?", required: true, type: "multi_value_single_select", options: [{ label: "Yes", value: "1" }, { label: "No", value: "0" }] }] };
Deno.test("B1: permanent right to work: a US citizen is yes", () => {
  assertEquals(plan(PERMANENT, facts({ ...BASE, citizenship: "United States", work_authorization: "Yes" })).fill.find((x) => x.name === "perm")?.value, "1");
});
for (const [name, o] of [
  ["F-1 OPT", { citizenship: "India; US status: F-1 OPT", work_authorization: "Yes", sponsorship: "No" }],
  ["US permanent resident text", { citizenship: "US permanent resident", work_authorization: "Yes" }],
  ["not a US citizen", { citizenship: "not a US citizen", work_authorization: "Yes" }],
  ["United States with authorization No", { citizenship: "United States", work_authorization: "No" }],
] as [string, Record<string, string>][]) {
  Deno.test(`B1: permanent right to work is never answered yes from citizenship: ${name}`, () => {
    const r = plan(PERMANENT, facts({ ...BASE, ...o }));
    assert(!r.fill.some((x) => x.name === "perm" && x.value === "1"), JSON.stringify(r.fill));
  });
}

// ---------------------------------------------------------------------------------------------------------------- B2
const LINK_Q = "A design portfolio is required as part of the application process. Please provide a link to your portfolio below, along with a password if applicable, or upload a file";
const HELD = ["Portfolio URL and password", "Link and password", "Portfolio link with password", "Please share a link to your portfolio and the password to access it",
  "Design portfolio password (if applicable)", "Password", "Portfolio link and password if applicable"];

Deno.test("B2: only the 'along with a password if applicable' companion wording is exempt; every label asking for the password is held", () => {
  assertEquals(isIdentityField({ label: LINK_Q }), false);
  assertEquals(NEVER_BY_TEXT.test(LINK_Q), false);
  for (const l of HELD) { assertEquals(isIdentityField({ label: l }), true, l); assertEquals(NEVER_BY_TEXT.test(l), true, l); }
});

const WHOOP = posting("ashby-whoop-1356adce-d85e-41b8-b6fe-14e6866c7aca");
const LINK = WHOOP.fields.find((x: any) => x.label === LINK_Q);
const savedFor = (v: string) => ({ [answerKey({ label: LINK.label, type: LINK.type, options: [] }, WHOOP.id)]: { value: v, factId: "T:own:portfolio" } });

Deno.test("B2: the exempt link question is filled with a single URL, and with nothing else", () => {
  const ok = plan(WHOOP, facts(BASE), savedFor("https://maya.design/portfolio"));
  assertEquals(ok.fill.find((x) => x.name === LINK.name)?.value, "https://maya.design/portfolio");
  for (const bad of ["https://maya.design, Hunter22!", "url / Hunter22!", "https://maya.design pw: Hunter22!", "https://maya.design / Hunter22!", "maya.design", "my portfolio is at https://maya.design"]) {
    const r = plan(WHOOP, facts(BASE), savedFor(bad));
    assert(!r.fill.some((x) => x.name === LINK.name), `${bad} was filled`);
  }
});

Deno.test("B2: a texted answer to it keeps only a single URL; the ask says any password is typed on the form, never in chat", () => {
  const q = { id: "1", key: "label:x", kind: "fact", label: LINK_Q, type: "text", options: [] } as any;
  assert(checkAnswer(q, "https://maya.design/portfolio").ok);
  for (const bad of ["https://maya.design, Hunter22!", "url / Hunter22!", "https://maya.design password Hunter22"]) assertEquals(checkAnswer(q, bad).ok, false, bad);
  const t = questionsText([q], 1);
  assert(t && /never send a password in chat/.test(t.text) && /type that on the form yourself/.test(t.text), t?.text);
  assert(t && !/Just reply with your answer\./.test(t.text));
});

Deno.test("B2: a held label is never asked by text", () => {
  for (const l of HELD) assertEquals(questionsText([{ id: "1", key: "label:y", kind: "fact", label: l, type: "text", options: [] } as any], 1), null, l);
});

// Review of #892, round 2: a password written INTO the address, or carried in its query or fragment, is not a single URL. It is
// never saved from chat and never filled, even when it was saved some other way; a plain address with an ordinary query stays.
// (the credential-bearing addresses are built at run time, so no literal one sits in a tracked file: tests/no-secrets.test.cjs)
const cred = (scheme: string, user: string, pass: string, rest: string) => `${scheme}://${user}${":"}${pass}${"@"}${rest}`;
const URL_WITH_SECRET = [cred("https", "maya", "Hunter22!", "maya.design"), cred("https", "", "Hunter22", "maya.design/folio"), cred("http", "u", "p", "x.io"), `https://maya.design${"@"}evil.io/x`,
  "https://maya.design/?password=Hunter22", "https://maya.design/?pass=Hunter22", "https://maya.design/#pw:Hunter22", "https://maya.design/folio?token=abc123",
  "https://maya.design/?a=1&pwd=Hunter22", "https://maya.design/;key=Hunter22"];
Deno.test("B2 round 2: an address carrying a credential is never filled", () => {
  for (const bad of URL_WITH_SECRET) {
    const r = plan(WHOOP, facts(BASE), savedFor(bad));
    assert(!r.fill.some((x) => x.name === LINK.name), `${bad} was filled`);
  }
  for (const good of ["https://maya.design/portfolio", "https://www.behance.net/maya-r", "http://maya.design/folio#top"]) {
    const r = plan(WHOOP, facts(BASE), savedFor(good));
    assertEquals(r.fill.find((x) => x.name === LINK.name)?.value, good, good);
  }
});
Deno.test("B2 round 2: a texted address carrying a credential is never saved", () => {
  const q = { id: "1", key: "label:x", kind: "fact", label: LINK_Q, type: "text", options: [] } as any;
  for (const bad of URL_WITH_SECRET) assertEquals(checkAnswer(q, bad).ok, false, bad);
  assert(checkAnswer(q, "https://maya.design/work").ok);
});

// Review of #892, round 3: the link is taken by allowlist. No query string, a fragment only as a plain anchor, and no path
// token that names a secret. Ordinary words that only contain one ("codebase", "keynote", "pinterest") stay.
const ROUND3_BAD = ["https://maya.design/password/Hunter22", "https://maya.design/pw/Hunter22", "https://maya.design/?access_password=x1",
  "https://maya.design/?access_token=x1", "https://maya.design/?api_key=x1", "https://maya.design/?share_pw=x1", "https://maya.design/#access_password=x1",
  "https://maya.design/?accesscode=x1", "https://maya.design/?pass-word=x1", "https://maya.design/?password[]=x1", "https://maya.design/?password%3Dx1",
  "https://maya.design/?p=Hunter22", "https://maya.design/folio?ref=job", "https://maya.design/access_token/abc", "https://maya.design/accesstoken/abc",
  `https://maya.design/${"%40"}Hunter22`, "javascript:alert(1)", "data:text/html,hi", "ftp://maya.design/folio"];
const ROUND3_GOOD = ["https://maya.design/folio", "https://maya.design/folio#top", "https://github.com/maya/codebase", "https://maya.design/keynote-deck",
  "https://www.pinterest.com/maya/board", "HTTPS://Maya.Design/Work"];
Deno.test("B2 round 3: the portfolio link is an allowlisted address; anything that could carry a secret stays asked", () => {
  const q = { id: "1", key: "label:x", kind: "fact", label: LINK_Q, type: "text", options: [] } as any;
  for (const bad of ROUND3_BAD) {
    assertEquals(checkAnswer(q, bad).ok, false, `saved: ${bad}`);
    assert(!plan(WHOOP, facts(BASE), savedFor(bad)).fill.some((x) => x.name === LINK.name), `filled: ${bad}`);
  }
  for (const good of ROUND3_GOOD) {
    assert(checkAnswer(q, good).ok, `refused: ${good}`);
    assertEquals(plan(WHOOP, facts(BASE), savedFor(good)).fill.find((x) => x.name === LINK.name)?.value, good, good);
  }
});
