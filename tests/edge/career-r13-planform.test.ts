// r13 apply lane: two planForm fixes found by the mass-apply outcome eval (evals/career/mass-apply-outcomes, 46/48 clean before),
// each pinned on its own captured form (evals/apply/questions-ci.json) and the eval's two synthetic TEST people.
//   1. Ashby (WHOOP): "Please provide a link to your portfolio below, along with a password if applicable" asks for a LINK: it is
//      asked by text and then filled from the person's answer, never held as a never-by-text secret. The separate field
//      "Design portfolio password (if applicable)" still is one.
//   2. Greenhouse (Elastic): "In what countries do you have the unrestricted right to work?" is answered from confirmed facts
//      for a US citizen authorized without sponsorship ("United States"), and asked of anyone else.
import { assert, assertEquals } from "jsr:@std/assert@1";
import { isIdentityField, planForm } from "../../extension/src/apply_core.ts";
import { NEVER_BY_TEXT } from "../../supabase/functions/_shared/question_map.ts";

const ROOT = new URL("../../", import.meta.url);
const set = JSON.parse(Deno.readTextFileSync(new URL("evals/apply/questions-ci.json", ROOT)));
const personas = JSON.parse(Deno.readTextFileSync(new URL("evals/career/mass-apply-outcomes/personas.json", ROOT))).personas;
const NOW = Date.UTC(2026, 10, 29);
const posting = (id: string) => {
  const p = set.postings.find((x: any) => x.id === id);
  assert(p, `fixture ${id} is in questions-ci.json`);
  return { ...p, fields: p.fields.map((f: any) => ({ name: f.name, label: f.label, required: !!f.required, type: f.type, options: (f.options || []).map((o: any) => ({ label: String(o.label), value: String(o.value ?? o.label) })) })) };
};
const answersOf = (who: "A" | "B") => Object.fromEntries(Object.entries(personas[who].confirmed as Record<string, string>)
  .map(([k, v]) => [k, { value: v === "@resume" ? personas[who].resume_sha256 : v, factId: `${who}:${k}` }]));
const plan = (p: any, answers: any, saved: any = {}) => planForm({ userId: "TEST", jobId: p.id, company: p.company, family: p.family, schema: p.fields, answers, saved, now: NOW });

const WHOOP = "ashby-whoop-1356adce-d85e-41b8-b6fe-14e6866c7aca";
const LINK_Q = "A design portfolio is required as part of the application process. Please provide a link to your portfolio below, along with a password if applicable, or upload a file";

// Review of #892, round 4 (architect): the portfolio question that names a password as an optional companion stays
// never-by-text, as on trunk. A chat reply cannot be told apart from a link carrying a secret, so the person fills it on the
// form (a hand-off); it is never asked by text, saved or filled. The password fields themselves stay held too.
Deno.test("a link question that names a password, even as an optional companion, is held as a secret field", () => {
  assertEquals(isIdentityField({ label: LINK_Q }), true);
  assertEquals(NEVER_BY_TEXT.test(LINK_Q), true);
  assertEquals(isIdentityField({ label: "Design portfolio password (if applicable)" }), true);
  assertEquals(isIdentityField({ label: "Password" }), true);
  assertEquals(isIdentityField({ label: "Please enter your password and a link" }), true);
  assertEquals(NEVER_BY_TEXT.test("Create a password"), true);
});

Deno.test("WHOOP's portfolio-with-password question is held for the person, never asked by text and never filled", () => {
  const p = posting(WHOOP);
  const r = plan(p, answersOf("A"));
  assert(r.identity.some((x) => x.label === LINK_Q), "the link question is held for the person");
  assert(!r.needs.some((n) => n.label.startsWith("A design portfolio is required")), "it is not asked by text");
  const f = p.fields.find((x: any) => x.label === LINK_Q);
  const saved = { [`label:${LINK_Q}`]: { value: "https://example.test/maya-portfolio", factId: "A:own:portfolio" } };
  const again = plan(p, answersOf("A"), saved);
  assert(!again.fill.some((x) => x.name === f.name), "a saved answer is never filled into it");
});

Deno.test("Elastic's 'In what countries do you have the unrestricted right to work?': a US citizen without sponsorship need gets 'United States'", () => {
  const p = posting("greenhouse-elastic-8148720");
  const f = p.fields.find((x: any) => /unrestricted right to work/.test(x.label));
  const a = plan(p, answersOf("A"));
  const filled = a.fill.find((x) => x.name === f.name);
  assertEquals(filled?.value, "United States");
  assert(!a.needs.some((n) => /unrestricted right to work/.test(n.label)));
});

Deno.test("the same question is asked of a person authorized only with sponsorship, or with citizenship elsewhere (never 'Yes', never a guess)", () => {
  const p = posting("greenhouse-elastic-8148720");
  const f = p.fields.find((x: any) => /unrestricted right to work/.test(x.label));
  const b = plan(p, answersOf("B"));
  assert(!b.fill.some((x) => x.name === f.name), "B (sponsorship yes, citizen of India) is not answered");
  assert(b.needs.some((n) => /unrestricted right to work/.test(n.label)), "B is asked");
  const noSponsorFact = Object.fromEntries(Object.entries(answersOf("A")).filter(([k]) => k !== "sponsorship"));
  assert(!plan(p, noSponsorFact).fill.some((x) => x.name === f.name), "without a stated sponsorship answer it is asked");
});
