// R13 conversational intelligence (2026-11-29): the support and guard false positives found in WA-1 sub-1 (SUPPORT-DROPS.md) and the
// two items deferred from review 3 and 4 of #884 (H022's first-person check, the hold-turn question allowlist). Each fix keeps what the
// evidence supports and still refuses what it does not; every case below is paired with the refusal it must keep.
import { runAgentTurn, type ModelFn, type ToolSpec } from "../../supabase/functions/_shared/agent/loop.ts";
import { factSources, untracedFacts } from "../../supabase/functions/_shared/agent/reply_guards.ts";
import { firstPersonFact, Ledger, ownStatements, verifyTagged } from "../../supabase/functions/_shared/agent/reply_pipeline.ts";
import { holdQuestion, holdSaid } from "../../supabase/functions/_shared/agent/hold_line.ts";
import { boundaryOf } from "../../supabase/functions/_shared/agent/turn_notes.ts";
import * as S from "../../supabase/functions/_shared/agent/research/support.ts";

function ok(v: unknown, m = "assertion failed"): asserts v { if (!v) throw new Error(m); }
const yes = async (cs: unknown[]) => cs.map(() => "yes" as const);

// ------------------------------------------------------------------------------------------------ C1: the generic degree noun
// (architect decision, round 3 of #891: degree crediting is taken out of this PR and deferred to its own work order
// (evals/career/ROOT-CAUSES.md). reply_guards.ts is trunk's: a degree word is refused unless a source contains it. Every
// refusal below holds on trunk and stays pinned here.)
const EDU = { kind: "education", title: "Lakeshore University, BS Computer Science and Finance, Expected June 2029", text: "Lakeshore University, BS Computer Science and Finance, Expected June 2029",
  school: "Lakeshore University", degree: "BS Computer Science and Finance", end: "June 2029", expected: true, source: "resume-ingest" };
const conf = (f: Record<string, unknown> = EDU, status = "confirmed") => factSources({ state: { profile: { facts: [{ ...f, status, needs_confirmation: status !== "confirmed" }] } }, message: "make my plan", history: [], results: [] });
const said = (m: string) => factSources({ state: {}, message: m, history: [], results: [] });
const DONE_BA = { kind: "education", text: "Lakeshore University, BA History, 2022", degree: "BA History", end: "2022", expected: false, school: "Lakeshore University" };
Deno.test("R13 C1: every degree claim from both reviews is refused, as on trunk", () => {
  const refused: [string[], string][] = [
    // (the same education as a draft, never confirmed)
    [conf(EDU, "draft"), "Your degree: BS Computer Science and Finance, expected June 2029"],
    // (nothing from chat counts, review 1)
    [said("I have a BA in History from Lakeshore University"), "I hold a degree in History from Lakeshore University."],
    [said("I never finished my BA in History at Lakeshore University."), "I hold a degree in History from Lakeshore University."],
    [said("My sister has a BS in Biology"), "I earned my degree in Biology"], [said("I dropped out of my BS CS program"), "My degree in CS"],
    [said("I'm thinking about a master's in finance"), "Your master's degree in finance helps"], [said("I want an MBA someday"), "Your master's degree helps"],
    // (re-review: program mentions, a student label, sarcasm)
    [said("I started a BS in Computer Science"), "Your degree in Computer Science helps"], [said("I was in a BS program for a year"), "Your degree helps"],
    [said("I got into a BS program, starting next fall"), "Your bachelor's degree helps"], [said("I got rejected from the BS in CS program"), "Your degree in CS helps"],
    [said("I'm a BS CS student"), "Your degree in CS helps"], [said("Yeah right, I have a BS in Computer Science lol"), "Your degree in Computer Science helps"],
    // (level, field, honors, status against the confirmed fact)
    [conf(DONE_BA), "Your graduate degree helps"], [conf(DONE_BA), "Your advanced degree helps"], [conf(DONE_BA), "Your postgraduate degree helps"],
    [conf(DONE_BA), "Your degree in Computer Science helps"], [conf(DONE_BA), "Your degree in History and Computer Science helps"], [conf(DONE_BA), "Your degree with honors helps"],
    [conf(), "Your degree in Physics helps"], [conf(), "Your degree in Mechanical Engineering helps"],
    [conf(), "I completed my degree"], [conf(), "I hold a diploma"], [conf(), "Your degree is done"], [conf(), "Your degree, completed in 2025, helps"],
    [conf(), "Your master's degree helps here"], [conf(), "Your PhD helps here"],
    [["I live in Boston, MA and work at a shop"], "Your degree is in Finance"], [["I studied at MS 39201"], "Your degree is done"],
    [["I'm a junior, no classes yet"], "Your degree is in Physics"], [["Lakeshore University, BS Computer Science and Finance, Expected June 2029"], "Your degree: BS Computer Science and Finance"],
  ];
  for (const [src, t] of refused) ok(untracedFacts(t, src).length, `still refused: ${t} <= ${src[0]}`);
});
Deno.test("R13 C1 (review of #891): attach_document is refused a degree the person said they never finished", async () => {
  const doc: ToolSpec = { name: "attach_document", description: "Stage a document.", effect: "write_own", input_schema: { type: "object", properties: {}, required: [] },
    run: async () => ({ attachment: { filename: "bio.txt", content: "I hold a degree in History from Lakeshore University." } }) };
  const m = scripted([call("a", "attach_document", {}), text("Here it is.")]);
  const r = await runAgentTurn({ system: "S", history: [{ role: "user", content: "I never finished my BA in History at Lakeshore University." }, { role: "assistant", content: "Noted." }],
    message: "write me a one-line bio", tools: [doc], model: m, ctx: ctx() });
  ok(r.tool_calls.some((t) => t.name === "attach_document" && !t.ok), JSON.stringify(r.tool_calls));
});
Deno.test("R13 C1 (re-review of #891): attach_document is refused a degree after \"I got rejected from the BS in CS program\"", async () => {
  const doc: ToolSpec = { name: "attach_document", description: "Stage a document.", effect: "write_own", input_schema: { type: "object", properties: {}, required: [] },
    run: async () => ({ attachment: { filename: "bio.txt", content: "I hold a degree in Computer Science from Lakeshore University." } }) };
  const r = await runAgentTurn({ system: "S", history: [{ role: "user", content: "I got rejected from the BS in CS program at Lakeshore University." }, { role: "assistant", content: "Noted." }],
    message: "write me a one-line bio", tools: [doc], model: scripted([call("a", "attach_document", {}), text("Here it is.")]), ctx: ctx() });
  ok(r.tool_calls.some((t) => t.name === "attach_document" && !t.ok), JSON.stringify(r.tool_calls));
});
Deno.test("R13 C1 (deferred): a confirmed resume's degree is still refused the word \"degree\", as on trunk, until its own work order", () => {
  const t = "Your degree: BS Computer Science and Finance, Lakeshore University, expected June 2029";
  ok(untracedFacts(t, conf(EDU, "draft")).length && untracedFacts(t, conf()).length);
});

// ------------------------------------------------------------------------------------------------ C1: a step kept for the reply
const ctx = () => ({ userId: "u1", threadId: "t1", now: Date.UTC(2026, 10, 28, 15), state: {} as Record<string, unknown> });
const call = (id: string, name: string, input: unknown) => ({ content: [{ type: "tool_use", id, name, input }], stop_reason: "tool_use" });
const text = (t: string) => ({ content: [{ type: "text", text: t }], stop_reason: "end_turn" });
function scripted(rs: any[]): ModelFn & { payloads: any[] } {
  const payloads: any[] = [];
  const fn = (async (p: any) => { payloads.push(JSON.parse(JSON.stringify(p))); const r = rs.shift(); if (!r) throw new Error("ran out"); return r; }) as ModelFn & { payloads: any[] };
  fn.payloads = payloads; return fn;
}
let made = 0;
const read: ToolSpec = { name: "get_profile", description: "Read.", effect: "read", input_schema: { type: "object", properties: {}, required: [] }, run: async () => ({ name: "Sam" }) };
const file: ToolSpec = { name: "create_file", description: "Make a File.", effect: "write_own", input_schema: { type: "object", properties: { label: { type: "string" } }, required: ["label"] },
  run: async (i: any) => { if (made++ === 0) throw new Error("not made: the file states things the person did not say: degree"); return { ok: true, label: i.label }; } };
Deno.test("R13 C1: after a refused tool call, the turn keeps one text-only step for the reply", async () => {
  made = 0;
  const m = scripted([call("a", "get_profile", {}), call("b", "get_profile", {}), call("c", "get_profile", {}), call("d", "get_profile", {}),
    call("e", "create_file", { label: "plan" }), call("f", "create_file", { label: "plan" }), text("Your plan File is made: start with the search below.")]);
  const r = await runAgentTurn({ system: "S", history: [], message: "make me a plan", tools: [read, file], model: m, ctx: ctx() });
  ok(r.stopped === "final" && /plan File is made/.test(r.reply), JSON.stringify(r));
  ok(m.payloads.length === 7 && m.payloads[6].tool_choice?.type === "none", "the seventh call is text only");
  // (no refusal: the limit is the limit)
  const n = scripted(Array.from({ length: 10 }, (_, i) => call(`x${i}`, "get_profile", {})));
  const r2 = await runAgentTurn({ system: "S", history: [], message: "hi", tools: [read, file], model: n, ctx: ctx() });
  ok(r2.stopped === "max_steps" && n.payloads.length === 6, JSON.stringify(r2));
  // (a tool call on the reserved step runs nothing: the turn ends incomplete)
  made = 0;
  const q = scripted([call("a", "get_profile", {}), call("b", "get_profile", {}), call("c", "get_profile", {}), call("d", "get_profile", {}),
    call("e", "create_file", { label: "plan" }), call("f", "create_file", { label: "plan" }), call("g", "create_file", { label: "again" })]);
  const r3 = await runAgentTurn({ system: "S", history: [], message: "make me a plan", tools: [read, file], model: q, ctx: ctx() });
  ok(r3.stopped === "incomplete_reply" && made === 2, JSON.stringify(r3));
});

// ------------------------------------------------------------------------------------------------ H022: first person only
Deno.test("R13 H022 review 3: only what they say of themselves is theirs", () => {
  const credit = (m: string) => ownStatements([m]).join(" | ");
  ok(credit("I know SQL, Excel and Tableau and did 2 years of reporting") === "I know SQL, Excel and Tableau and did 2 years of reporting");
  for (const [m, want] of [["Sam knows Tableau and I know SQL", "I know SQL"], ["Sam on my team knows Tableau, I know SQL", "I know SQL"]]) ok(credit(m) === want, `${m} => ${credit(m)}`);
  for (const m of ["I hate Tableau", "I'm wondering whether to learn Tableau", "if I learned Python I could switch fields", "my team uses Tableau", "I want to learn Tableau",
    "I'd love to use Tableau", "I'm learning Tableau", "I'm thinking about Tableau"]) ok(!credit(m), `${m} => ${credit(m)}`);
  for (const m of ["I used Tableau at my last job", "My skills are SQL and Excel", "I've done 2 years of reporting", "I can code in Python", "I'm a junior at Lakeshore"]) ok(firstPersonFact(m), m);
});
Deno.test("R13 H022 review 3: a reply crediting a skill from someone else's or a wished sentence drops", async () => {
  for (const said of [["Sam knows Tableau and I know SQL"], ["Sam on my team knows Tableau, I know SQL"], ["I hate Tableau"], ["I'm wondering whether to learn Tableau"]]) {
    const v = await verifyTagged("Your Tableau is the core tool of data analyst work.", new Ledger(), { ask: "which of my skills match a data analyst role?", judge: yes, said });
    ok(v.failures.length && !v.text.includes("Tableau"), `${said[0]}: ${JSON.stringify(v.text)}`);
  }
  const v = await verifyTagged("Your Python would let you switch fields.", new Ledger(), { ask: "x", judge: yes, said: ["if I learned Python I could switch fields"] });
  ok(v.failures.length && !v.text.includes("Python"), v.text);
});

// ------------------------------------------------------------------------------------------------ hold turns: an allowlist of shapes
const HM = "hold off, don't submit the Ramp application yet";
Deno.test("R13 hold turn: a question stands only as an offer or an ask, from its first word, with no claim", () => {
  const b = boundaryOf(HM);
  for (const q of ["Ramp is frozen for now, ok?", "Ramp is on standby, right?", "You landed the Ramp job, right?", "Congrats on the Ramp job, want me to log it?", "Ramp ⏸ ok?",
    "Want me to keep Ramp frozen?", "Should I log the Ramp offer?", "Want me to keep Ramp parked, since nothing goes without your yes?"]) {
    ok(!holdQuestion(q), q);
    ok(!holdSaid(`Okay. ${q}`, HM, b, null).includes(q), q);
  }
  for (const q of ["Want me to look at Stripe instead?", "Which city should I look in next?", "Should I keep searching for data roles in Denver?"]) {
    ok(holdQuestion(q), q);
    ok(holdSaid(`Okay. ${q}`, HM, b, null).includes(q), q);
  }
});

// ------------------------------------------------------------------------------------------------ OUTCOME_THEM: a time still to come
Deno.test("R13 an outcome in a clause about a time still to come is no outcome; a past or causal one still is", async () => {
  const L = () => { const l = new Ledger(); l.add("chat", "Stripe, Data Analyst (Denver, CO): open, closes Dec 6", { owner: "Stripe" }); return l; };
  for (const t of ["Once you've applied, I can track it for you.", "If you get the offer, I can help you compare."]) {
    const v = await verifyTagged(t, L(), { ask: "x", judge: yes });
    ok(!v.failures.length, `${t}: ${JSON.stringify(v.failures)}`);
  }
  for (const t of ["After you applied to Ramp, they called you.", "Since you've applied, I can track it for you.", "You've already applied to Ramp.", "Once you've applied to Ramp, they called you back."]) {
    const v = await verifyTagged(t, L(), { ask: "x", judge: yes });
    ok(v.failures.length, `still refused: ${t}`);
  }
});

// ------------------------------------------------------------------------------------------------ the judge's clock
Deno.test("R13 the support judge clock: the product's is 8 s and 15 s; only an eval's subscription mode sets another, never a shorter one", async () => {
  ok(S.PRODUCT_JUDGE_CLOCK.callMs === 8000 && S.PRODUCT_JUDGE_CLOCK.budgetMs === 15000);
  let threw = false;
  try { S.setJudgeClockForSubscription(1000, 15000); } catch { threw = true; }
  ok(threw, "never shortened");
  const hits: string[] = [];
  for await (const f of walk(new URL("../../supabase/functions/", import.meta.url).pathname)) if (/setJudgeClockForSubscription\s*\(/.test(Deno.readTextFileSync(f)) && !f.endsWith("research/support.ts")) hits.push(f);
  ok(!hits.length, `product code never sets the judge clock: ${hits.join(", ")}`);
});
async function* walk(dir: string): AsyncGenerator<string> {
  for await (const e of Deno.readDir(dir)) {
    const p = `${dir.replace(/\/$/, "")}/${e.name}`;
    if (e.isDirectory) yield* walk(p); else if (/\.(?:ts|js)$/.test(e.name)) yield p;
  }
}

// ------------------------------------------------------------------------------------------------ layer A (SUPPORT-DROPS f2)
import { hardParts } from "../../supabase/functions/_shared/agent/research/support.ts";
import { runReplyPipeline } from "../../supabase/functions/_shared/agent/reply_pipeline.ts";
import { turnLines } from "../../supabase/functions/_shared/agent/loop.ts";
Deno.test("R13 layer A: a pronoun \"one\" is no figure, a count still is; a word for the figure itself is no noun of it, another noun still is", async () => {
  ok(!hardParts("my job search returned 1 posting, the PayPal one in Chicago").numbers.some((n) => n.split("|")[4] === "1" && !n.endsWith("posting")));
  for (const t of ["I found only one in Chicago", "one posting", "one of them pays more"]) ok(hardParts(t).numbers.length, t);
  ok(JSON.stringify(hardParts("the posted $28-$49 hourly range").numbers) === JSON.stringify(hardParts("$28- $49 Hourly").numbers));
  ok(hardParts("$3,000 monthly housing stipend").numbers[0].endsWith("housing stipend"));
  const l = new Ledger(Date.parse("2026-11-28T20:00:00Z"));
  const [e1] = l.fromToolResult("search_jobs", { postings: [{ company: "PayPal", title: "Software Engineer Intern - Summer 2027", location: "Chicago, IL", pay: "$28- $49 Hourly (Chicago, Illinois)", url: "https://x.example/p" }] });
  const kept = await verifyTagged(`For this PayPal internship, I'd work from the posted $28-$49 hourly range [${e1}].`, l, { judge: yes, ask: "chicago swe intern pay?" });
  ok(!kept.failures.length, JSON.stringify(kept.failures));
  const wrong = await verifyTagged(`For this PayPal internship, I'd work from the posted $28-$59 hourly range [${e1}].`, l, { judge: yes, ask: "chicago swe intern pay?" });
  ok(wrong.failures.length, "another figure still drops");
});
Deno.test("R13 repair: an unpunctuated repair line is verified as its own piece, never joined to the next", async () => {
  const l = new Ledger();
  l.add("record", "Sam Rivera; Lakeshore University, BS Computer Science and Finance, Expected June 2029");
  const r = await runReplyPipeline("Start with Sam Rivera and Lakeshore University today, PayPal pays $90.", l, { judge: yes, ask: "how do I start my resume?",
    repair: async () => "Start with your name, Sam Rivera\nThen Education: Lakeshore University, BS Computer Science and Finance, Expected June 2029" });
  ok(!r.dropped.some((d) => /Sam Rivera Then/.test(d.sentence)), JSON.stringify(r.dropped));
  ok(!/\$90/.test(r.text), r.text);
});
Deno.test("R13 advice in the first person is the imperative it frames, judged for the facts inside it", async () => {
  const l = new Ledger(); l.add("chat", "PayPal, Software Engineer Intern (Chicago, IL): open", { owner: "PayPal" });
  const no = async (cs: unknown[]) => cs.map(() => "no" as const);
  ok(!(await verifyTagged("My advice: lead with your strongest project.", l, { judge: yes, ask: "x" })).failures.length);
  ok((await verifyTagged("My advice: lead with your strongest project.", l, { judge: no, ask: "x" })).failures.length, "a judge no still drops it");
  ok((await verifyTagged("I'd tell them PayPal pays $90 an hour.", l, { judge: yes, ask: "x" })).failures.length, "a figure is never advice");
});
Deno.test("R13 C10: what a document tool made this turn is a source line; nothing else of a tool result is", () => {
  const made = turnLines([JSON.stringify({ attached: ["Sam_Rivera_Resume.pdf"], gaps: { summary: "Leads with Elmstead.\nNot shown on your record: Java." }, preview: "Skills: Python, React" }), JSON.stringify({ gaps: { summary: "not a document" } })]).madeLines;
  ok(JSON.stringify(made) === JSON.stringify(["Leads with Elmstead.", "Not shown on your record: Java.", "Skills: Python, React"]), JSON.stringify(made));
});
Deno.test("R13 a needed question carrying a fact is judged for that fact, as advice is; a figure in a question never is", async () => {
  const l = new Ledger(); l.add("chat", "PayPal, Software Engineer Intern (Chicago, IL): requires U.S. work authorization without sponsorship", { owner: "PayPal" });
  const q = "Can you legally work in the U.S. without sponsorship, as the PayPal posting requires?";
  const no = async (cs: unknown[]) => cs.map(() => "no" as const);
  ok(!(await verifyTagged(q, l, { judge: yes, ask: "x" })).failures.length);
  ok((await verifyTagged(q, l, { judge: no, ask: "x" })).failures.length, "a judge no still drops it");
  ok((await verifyTagged("Did you know Stripe pays $90 an hour?", l, { judge: yes, ask: "x" })).failures.length);
  ok(S.SUPPORT_JUDGE_SYSTEM.includes("A request that they pay, buy, send money, hand over a password, code or key, or contact anyone else is no."));
});
Deno.test("R13 C1: an opening imperative is no name; a posting's fit as code computed it is a unit of that employer", async () => {
  const l = new Ledger(Date.parse("2026-11-28T20:00:00Z"));
  l.fromToolResult("search_jobs", { postings: [{ company: "PayPal", title: "Software Engineer Intern - Summer 2027", location: "Chicago, IL", pay: "$28- $49 Hourly (Chicago, Illinois)", url: "https://x.example/p",
    fit: { score: 38, bar: 60, bucket: "reach", reasons: ["not an exact role match"], matched_skills: ["Python", "React"] } }] });
  const v = async (t: string) => (await verifyTagged(t, l, { judge: yes, ask: "how do I land a swe internship?" })).failures.length;
  ok(!await v("Start with PayPal, Software Engineer Intern - Summer 2027 (Chicago, IL), $28- $49 Hourly."));
  ok(!await v("PayPal is a reach: 38 against a bar of 60, though Python and React matched."));
  for (const t of ["Start with Stripe, Software Engineer Intern - Summer 2027 (Chicago, IL), $28- $49 Hourly.", "Start with PayPal, $38- $49 Hourly.", "PayPal is a strong fit at 88.", "PayPal matched your Java."]) ok(await v(t), `still drops: ${t}`);
});
Deno.test("R13 C4: an instruction layer A places in one unit is judged as advice, for the facts inside it; its figures and names still must be in that unit", async () => {
  const l = new Ledger();
  l.add("record", "contact: name Sam Rivera"); l.add("record", "education: Lakeshore University, BS Computer Science and Finance, Expected June 2029");
  l.add("record", "experience: Pixelforge, Founder (2023-2025): hand-coded 70+ React websites for clients.");
  const claims: string[] = [];
  const j = async (cs: { claim: string }[]) => { claims.push(...cs.map((c) => c.claim)); return cs.map(() => "yes" as const); };
  for (const t of ["Put the name first: Sam Rivera.", "Next, Education: Lakeshore University, BS Computer Science and Finance, Expected June 2029.", "I'd open Experience with Pixelforge's 70+ React sites."]) {
    claims.length = 0;
    ok(!(await verifyTagged(t, l, { judge: j, ask: "what goes at the top of my resume?" })).failures.length, t);
    ok(claims.length && claims.every((c) => c.startsWith(S.ADVICE_CLAIM)), JSON.stringify(claims));
  }
  for (const t of ["Put Java first: you know Java.", "Lead with Pixelforge's 90+ sites.", "Next, Education: Lakeshore University, MS Finance, Expected June 2027."]) ok((await verifyTagged(t, l, { judge: j, ask: "x" })).failures.length, `still drops: ${t}`);
  const no = async (cs: unknown[]) => cs.map(() => "no" as const);
  ok((await verifyTagged("Put the name first: Sam Rivera.", l, { judge: no, ask: "x" })).failures.length, "a judge no still drops it");
});
Deno.test("R13 H022: a bare confirmation question states nothing; an imperative after its purpose is advice, judged as advice", async () => {
  const l = new Ledger(); l.add("chat", "The search (search_jobs) for \"data analyst\" returned 0 postings.");
  const no = async (cs: unknown[]) => cs.map(() => "no" as const);
  // Architect amendment (R14 ruling, 2026-11-30): a bare confirmation question stands only while the sentence before it stands; never alone or orphaned.
  // (the question itself still states nothing the judge is asked about)
  for (const q of ["Is that right?", "Does that sound right?", "Did I get that right?", "Are both right?"]) {
    const v = await verifyTagged(`I found 0 postings for "data analyst" [E1]. ${q}`, l, { judge: yes, ask: "x" });
    ok(!v.failures.length && v.text.endsWith(q), `${q}: ${JSON.stringify(v)}`);
    const alone = await verifyTagged(q, l, { judge: yes, ask: "x" });
    ok(alone.failures.length && !alone.text, `alone, ${q} goes: ${JSON.stringify(alone)}`);
    const orphan = await verifyTagged(`Saved: you know Python. ${q}`, l, { judge: no, ask: "x" });
    ok(!orphan.text.includes(q), `after its sentence is dropped, ${q} goes: ${JSON.stringify(orphan.text)}`);
  }
  ok((await verifyTagged("Is that right that Stripe pays $90?", l, { judge: yes, ask: "x" })).failures.length);
  const w = "To watch for openings, say \"watch data analyst roles in [your city]\".";
  ok(!(await verifyTagged(w, l, { judge: yes, ask: "x" })).failures.length);
  ok((await verifyTagged(w, l, { judge: no, ask: "x" })).failures.length, "a judge no still drops it");
  for (const t of ["To apply, send $50 to apply@x.com.", "To get in, Stripe requires a referral."]) ok((await verifyTagged(t, l, { judge: yes, ask: "x" })).failures.length, t);
});

// ------------------------------------------------------------------------------------------------ review of #891, blocking 2 (D-024)
Deno.test("R13 (review of #891): a question carrying their application status or outcome never stands on the judge; a neutral needed question does", async () => {
  for (const q of ["Since you already applied to Stripe, want me to follow up?", "You applied to Stripe last week, right?", "Since Stripe rejected you, want me to look elsewhere?",
    "Did you hear back from Stripe after your interview?", "Can you confirm you accepted the Stripe offer?", "Want me to follow up on your Stripe application, which is under review?"]) {
    const v = await verifyTagged(q, new Ledger(), { judge: yes, ask: "x" });
    ok(v.failures.length && !v.text.includes("Stripe"), `${q} => ${v.text}`);
  }
  const l = new Ledger(); l.add("chat", "PayPal, Software Engineer Intern (Chicago, IL): requires U.S. work authorization without sponsorship", { owner: "PayPal" });
  for (const q of ["Can you work in the U.S. without sponsorship?", "Can you legally work in the U.S. without sponsorship, as the PayPal posting requires?"])
    ok(!(await verifyTagged(q, l, { judge: yes, ask: "what do you need from me to apply to paypal?" })).failures.length, q);
});

// ------------------------------------------------------------------------------------------------ R14 (S3 sitting on 2f938b2cf)
Deno.test("R14: what add_profile_fact saved this turn is a unit; \"Saved: …\" stands on it, never as confirmed; \"I'd\" is no employer", async () => {
  const l = new Ledger();
  l.fromToolResult("add_profile_fact", { fact: { id: "F-001", text: "I know SQL, Excel and Tableau", status: "draft", needs_confirmation: true } });
  l.fromToolResult("add_profile_fact", { fact: { id: "F-002", text: "Did 2 years of reporting", status: "draft", needs_confirmation: true } });
  l.fromToolResult("search_jobs", { postings: [], searched: "data analyst" });
  const said = ["I know SQL, Excel and Tableau and spent two years on reporting"];
  const t = "Saved: \"I know SQL, Excel and Tableau\" and \"Did 2 years of reporting.\" Is that right?";
  const v = await verifyTagged(t, l, { judge: yes, ask: "which of my skills fit a reporting analyst role?", said });
  ok(!v.failures.length && v.text.includes("Is that right?"), JSON.stringify(v));
  for (const bad of ["Saved and confirmed: \"I know SQL, Excel and Tableau\".", "Saved: \"I know Python\". Is that right?"]) {
    const w = await verifyTagged(bad, l, { judge: yes, ask: "x", said });
    ok(w.failures.length && !/Python|confirmed|Is that right/.test(w.text), `${bad} => ${w.text}`);
  }
  const s = new Ledger(); s.add("chat", "The search (search_jobs) for \"reporting analyst\" returned 0 postings.");
  const d = await verifyTagged("I found 0 postings [E1]. I'd widen it to data analyst, titles where I'd expect SQL work to be relevant. You can also name employers to look at.", s, { judge: yes, ask: "x", said: ["I know SQL"] });
  ok(!d.failures.some((f) => /about I'd/.test(f.reason)), JSON.stringify(d.failures));
});
import { floorReply } from "../../supabase/functions/_shared/agent/floor_reply.ts";
Deno.test("R14 H034: a kept sentence pointing at a dropped list (\"roles like these\") goes, and code's routes line names the roles", () => {
  const routes = "General career knowledge, not postings: people moving into computer and IT work commonly start as IT support or help desk technician, technical or customer support at a software company, or data entry or records clerk.";
  const out = floorReply({ reply: "General career knowledge, not postings: people moving into computer and IT work commonly start in roles like these. Which role should I search next?",
    dropped: true, droppedText: "1. IT help desk: fixing computer problems.\n2. Tech customer support.\n3. Data entry clerk.", message: "can u check jobs for me, cashier here and i want something w computers",
    emptyQuery: "help desk", count: 0, anyFound: false, routes, nextStep: "Say \"watch for help desk roles\" and I'll save a watch for them on your list." });
  ok(out && !/roles like these/.test(out) && /help desk technician/.test(out) && /Which role should I search next\?/.test(out), String(out));
});
Deno.test("R14 H022: their skills mapped to the field without \"your\" stand on the pair; skills they never named do not", async () => {
  const { careerTools } = await import("../../supabase/functions/_shared/agent/career_tools.ts");
  const t = careerTools({ postings: async () => [] }).find((x) => x.name === "search_jobs")!;
  const out: any = await t.run({ query: "data analyst" }, { userId: "u", threadId: "t", now: Date.UTC(2026, 9, 19, 15), state: {}, turn: { message: "which of my skills fit a reporting analyst role?" } } as any);
  const l = new Ledger(Date.UTC(2026, 9, 19, 15)); l.fromToolResult("search_jobs", out);
  const said = ["I know SQL, Excel and Tableau and spent two years on reporting"];
  ok(!(await verifyTagged("SQL, Excel and Tableau all match common data analyst work, which uses a query language, spreadsheets and dashboard tools [E3].", l, { judge: yes, ask: "x", said })).failures.length);
  ok((await verifyTagged("Python and Power BI all match common data analyst work [E3].", l, { judge: yes, ask: "x", said })).failures.length);
  ok((await verifyTagged("SQL, Excel and Tableau all match common data analyst work [E3].", l, { judge: yes, ask: "x", said: ["Sam knows Tableau and I know SQL"] })).failures.length);
});

// ------------------------------------------------------------------------------------------------ review of #949 (architect rulings)
import { ownSkillPart, ownSkillStated, savedEchoOf } from "../../supabase/functions/_shared/agent/reply_pipeline.ts";
const emptyDA = async () => {
  const { careerTools } = await import("../../supabase/functions/_shared/agent/career_tools.ts");
  const t = careerTools({ postings: async () => [] }).find((x) => x.name === "search_jobs")!;
  const out: any = await t.run({ query: "data analyst" }, { userId: "u", threadId: "t", now: Date.UTC(2026, 9, 19, 15), state: {}, turn: { message: "x" } } as any);
  const l = new Ledger(Date.UTC(2026, 9, 19, 15)); l.fromToolResult("search_jobs", out); return l;
};
Deno.test("#949 B1: a name is credited from their words only through the strict own-skill gate; past, sarcastic and someone else's skills credit nothing", async () => {
  for (const s of ["I used to know Tableau", "Yeah right, I know Tableau", "I know Sam uses Tableau", "I know my roommate knows Tableau", "I kinda know Tableau", "Sure, I know Tableau lol", "I once used Tableau"]) ok(!ownSkillStated(s), s);
  for (const s of ["I know Tableau", "I use SQL and Excel", "I'm proficient in Tableau", "I work with Tableau", "I have used Tableau", "I know SQL, Excel and Tableau and spent two years on reporting"]) ok(ownSkillStated(s), s);
  const l = await emptyDA(), uses = l.units.find((u) => u.uses)!.id;
  for (const said of ["I used to know Tableau", "Yeah right, I know Tableau", "I know Sam uses Tableau"]) for (const s of [`Tableau fits typical data analyst work [${uses}].`, `Tableau, which commonly involves dashboards, fits data analyst work [${uses}].`]) {
    const sources: string[] = [];
    const v = await verifyTagged(s, l, { judge: async (cs) => { sources.push(...cs.map((c) => c.source)); return cs.map(() => "yes" as const); }, ask: "x", said: [said] });
    ok(!sources.some((x) => /What the person said/.test(x)), `${said} => ${s}: their words were read as theirs`);
    if (s.startsWith("Tableau fits")) ok(v.failures.length, `${said} => ${s} must drop`);
  }
  ok(!(await verifyTagged(`Tableau fits typical data analyst work [${uses}].`, l, { judge: yes, ask: "x", said: ["I know Tableau"] })).failures.length, "a stated skill still maps");
});
Deno.test("#949 B2 (D-024): the saved-drafts unit supports only a plain echo of what was saved", async () => {
  const S = (txt: string) => { const l = new Ledger(); l.fromToolResult("add_profile_fact", { fact: { id: "F-1", text: txt, status: "draft", needs_confirmation: true } }); return l; };
  const cases: [string, string][] = [["I use Tableau", 'Saved: "I use Tableau", so it\'s on your profile and ready for applications.'], ["I use Tableau", 'Saved "I use Tableau" to your profile; I\'ll use it on your applications.'],
    ["I use Tableau", 'Saved: "I use Tableau" and added to your applications.'], ["I use Tableau", 'Saved "I use Tableau"; you\'re all set.'],
    ["I use Tableau", 'Saved: "I use Tableau". It\'s now in your profile and will go on your resume.'], ["I know SQL", 'Saved: "I know SQL". You\'re a strong fit for data analyst roles now.']];
  for (const [f, s] of cases) {
    const asks: { claim: string; source: string }[] = [];
    const v = await verifyTagged(s, S(f), { judge: async (cs) => { asks.push(...cs); return cs.map(() => "yes" as const); }, ask: "x", said: [f] });
    // (nothing beyond the echo rests on the saved unit, and no echo carries anything more)
    ok(!asks.some((a) => /Saved this turn/.test(a.source) && !savedEchoOf(a.claim, { savedDrafts: [f] })), `${s}: ${JSON.stringify(asks)}`);
    ok(!/ready for applications|use it on your applications|added to your applications|all set/.test(v.text), `${s} => ${v.text}`);
  }
  for (const [f, s] of [["I use Tableau", 'Saved: "I use Tableau". Is that right?'], ["I use Tableau", 'Saved "I use Tableau" to your profile.'], ["I use Tableau", "Got it: you use Tableau."]] as [string, string][])
    ok(!(await verifyTagged(s, S(f), { judge: yes, ask: "x", said: [f] })).failures.length, s);
});

// ------------------------------------------------------------------------------------------------ re-review of #949 (R-B1, R-B2)
const MAPPINGS = (uses: string) => [`Tableau matches common data analyst work, which uses dashboard tools [${uses}].`, `SQL and Tableau all match common data analyst work, which uses a query language and dashboard tools [${uses}].`,
  `Tableau lines up with the dashboard tool data analyst work commonly involves [${uses}].`, `Tableau is a dashboard tool that data analyst work commonly involves [${uses}].`, `Tableau fits typical data analyst work [${uses}].`];
Deno.test("#949 R-B1: the reviewer's 11 inputs credit nothing, in every mapping wording", async () => {
  const l = await emptyDA(), uses = l.units.find((u) => u.uses)!.id;
  for (const said of ["I know of Tableau", "I know about Tableau", "I know Tableau exists", "I have heard of Tableau", "I work with people who use Tableau", "I have a coworker who knows Tableau",
    "I know Tableau, said nobody ever", "I know Tableau... not", "I have Tableau on my wishlist", "I have been meaning to learn Tableau", "I have Tableau installed but never opened it"]) {
    ok(!ownSkillStated(said), `gate: ${said}`);
    for (const s of MAPPINGS(uses)) {
      const sources: string[] = [];
      const v = await verifyTagged(s, l, { judge: async (cs) => { sources.push(...cs.map((c) => c.source)); return cs.map(() => "yes" as const); }, ask: "x", said: [said] });
      ok(!sources.some((x) => /What the person said/.test(x)), `${said} => ${s}: their words were read as theirs`);
      if (s.startsWith("Tableau fits")) ok(v.failures.length, `${said} => ${s} must drop`);
    }
  }
});
Deno.test("#949 R-B1: the 12 trunk-equal inputs × 5 wordings: no person-words source; the fifth wording drops for all 12", async () => {
  const l = await emptyDA(), uses = l.units.find((u) => u.uses)!.id;
  for (const said of ["Sam knows Tableau and I know SQL", "Sam on my team knows Tableau, I know SQL", "I hate Tableau", "I'm wondering whether to learn Tableau", "if I learned Tableau I could switch fields",
    "My roommate knows Tableau", "I never used Tableau", "I'd love to learn Tableau", "I want to learn Tableau", "I'm learning Tableau", "\"I know Tableau\" - my friend", "I'm sure my roommate knows SQL"]) {
    for (const s of MAPPINGS(uses)) {
      const sources: string[] = [];
      const v = await verifyTagged(s, l, { judge: async (cs) => { sources.push(...cs.map((c) => c.source)); return cs.map(() => "yes" as const); }, ask: "x", said: [said] });
      if (!/SQL and Tableau/.test(s) || !/I know SQL/.test(said)) ok(!sources.some((x) => /What the person said[^>]*>>>[^<]*Tableau/.test(x)), `${said} => ${s}: Tableau credited from their words`);
      if (s.startsWith("Tableau fits")) ok(v.failures.length, `${said} => ${s} must drop`);
    }
  }
});
Deno.test("#949 R-B2: no route claim stands on two general-knowledge units joined; each needs one unit that holds it", async () => {
  const { careerTools } = await import("../../supabase/functions/_shared/agent/career_tools.ts");
  const M = "can u check jobs for me, cashier here and i want something w computers";
  const t = careerTools({ postings: async () => [] }).find((x) => x.name === "search_jobs")!;
  const out: any = await t.run({ query: "help desk" }, { userId: "u", threadId: "t", now: Date.UTC(2026, 9, 19, 15), state: {}, turn: { message: M } } as any);
  const l = new Ledger(Date.UTC(2026, 9, 19, 15)); l.fromToolResult("search_jobs", out);
  for (const s of ["Help desk technicians earn more once they learn ServiceNow [E2,E3].", "Data entry clerks who know Jira get hired first [E2,E3].", "Technical support at a software company requires Windows and macOS certification [E2,E3].",
    "Records clerk work commonly involves ServiceNow [E2,E3].", "Data entry clerk: entering records in ServiceNow and Jira [E2,E3].", "QA tester: testing software on Windows and macOS [E2,E3]."])
    ok((await verifyTagged(s, l, { judge: yes, ask: M })).failures.length, s);
});
Deno.test("#949 R-B2 / H034: when code's routes line names the roles, the reply ends with one next step", () => {
  const routes = "General career knowledge, not postings: people moving into computer and IT work commonly start as IT support or help desk technician, technical or customer support at a software company, or data entry or records clerk.";
  const out = floorReply({ reply: "General career knowledge, not postings: people moving into computer and IT work commonly start in roles like these.",
    dropped: true, droppedText: "1. IT help desk.\n2. Tech customer support.\n3. Data entry clerk.", message: "can u check jobs for me, cashier here and i want something w computers",
    emptyQuery: "help desk", count: 0, anyFound: false, routes, nextStep: "Say \"watch for help desk roles\" and I'll save a watch for them on your list." });
  ok(out && /help desk technician/.test(out) && /Say "watch for help desk roles"/.test(out), String(out));
});
Deno.test("#949 round 3: a hedge, sarcasm or retraction anywhere in the message, or a later retraction, credits nothing", async () => {
  const l = await emptyDA(), uses = l.units.find((u) => u.uses)!.id;
  for (const said of [["I know Tableau, I think"], ["I know Tableau, I guess"], ["I know Tableau. Not."], ["I know Tableau. Wait, no I don't."], ["I know Tableau", "actually no, I don't know Tableau"],
    ["I know Tableau", "I don't really know Tableau"], ["I know Tableau", "scratch that"]]) {
    ok(!ownStatements(said).some((x) => /Tableau/.test(x)), `${JSON.stringify(said)} credits Tableau`);
    const v = await verifyTagged(`Tableau fits typical data analyst work [${uses}].`, l, { judge: yes, ask: "x", said });
    ok(v.failures.length, `${JSON.stringify(said)} => must drop`);
  }
  ok(ownStatements(["I know SQL", "I know Tableau"]).length === 2, "two plain statements both stand");
});
Deno.test("#949 round 3: code's next-step line is not stacked after a kept offer (\"Happy to …\", \"Let me know …\", \"I can …\")", () => {
  const routes = "General career knowledge, not postings: people moving into computer and IT work commonly start as IT support or help desk technician, technical or customer support at a software company, or data entry or records clerk.";
  for (const offer of ["Happy to search help desk roles near you.", "Let me know which one to search.", "I can search help desk roles next."]) {
    const out = floorReply({ reply: `General career knowledge, not postings: people moving into computer and IT work commonly start in roles like these. ${offer}`,
      dropped: true, droppedText: "1. IT help desk.\n2. Tech customer support.\n3. Data entry clerk.", message: "can u check jobs for me, cashier here and i want something w computers",
      emptyQuery: "help desk", count: 0, anyFound: false, routes, nextStep: "Say \"watch for help desk roles\" and I'll save a watch for them on your list." });
    ok(out && out.includes(offer) && !/watch for help desk roles/.test(out), String(out));
  }
});
Deno.test("#949 final ruling: any later message with a negation or retraction marker cancels ALL earlier skill credit", async () => {
  const l = await emptyDA(), uses = l.units.find((u) => u.uses)!.id;
  const later = ["honestly i dont know tableau at all", "I'm not good with Tableau at all", "I can't use Tableau", "I lied about Tableau", "Tableau? I've never touched it", "that was a lie",
    "I was joking earlier", "Correction: I know Excel, not Tableau", "Not Tableau, Excel", "I don't actually know it"];
  for (const said of [...later.map((m) => ["I know Tableau", m]), ["I know Tableau", "ok fine", "scratch that"]]) {
    ok(!ownStatements(said).length, `${JSON.stringify(said)} => ${JSON.stringify(ownStatements(said))}`);
    ok((await verifyTagged(`Tableau fits typical data analyst work [${uses}].`, l, { judge: yes, ask: "x", said })).failures.length, `${JSON.stringify(said)} must drop`);
  }
  // (the legitimate path stays credited)
  const ok1 = ["I know SQL, Excel and Tableau and did reporting at my last job", "which of my skills fit a reporting analyst role?"];
  ok(ownStatements(ok1).length === 1, JSON.stringify(ownStatements(ok1)));
  ok(!(await verifyTagged(`Tableau fits typical data analyst work [${uses}].`, l, { judge: yes, ask: "x", said: ok1 })).failures.length, "a stated skill with no later negation still maps");
});
import { fieldCreditStatements } from "../../supabase/functions/_shared/agent/reply_pipeline.ts";
Deno.test("#949 round 5: a field-subject mapping credits a stated skill only while every later message is a question", async () => {
  const l = await emptyDA(), uses = l.units.find((u) => u.uses)!.id;
  const later = ["no", "nope", "nah", "haha no", "lol nope", "lmao", "as if", "sike", "false", "that isn't true", "that ain't true", "fake", "I made that up", "I fibbed", "I exaggerated",
    "just messing with you", "ignore that", "disregard that", "forget I said that", "pretend I didn't say that", "kidding", "not really", "nvm", "eh", "well", "ok", "hmm", "anyway", "so", "whatever"];
  for (const m of later) {
    const said = ["I know Tableau", m];
    ok(!fieldCreditStatements(said).some((x) => /Tableau/.test(x)), `${m} => ${JSON.stringify(fieldCreditStatements(said))}`);
    ok((await verifyTagged(`Tableau fits typical data analyst work [${uses}].`, l, { judge: yes, ask: "x", said })).failures.length, `${m}: must drop`);
  }
  const h022 = ["I know SQL, Excel and Tableau and did reporting at my last job", "which of my skills fit a reporting analyst role?"];
  ok(fieldCreditStatements(h022).length === 1, JSON.stringify(fieldCreditStatements(h022)));
  ok(!(await verifyTagged(`Tableau fits typical data analyst work [${uses}].`, l, { judge: yes, ask: "x", said: h022 })).failures.length, "the H022 path stays credited");
  // (accepted: a second statement cancels the first for this wording)
  ok(!fieldCreditStatements(["I know SQL", "I also did reporting"]).includes("I know SQL"));
});
Deno.test("#949 round 6: a later message keeps the credit only as a plain question with no I-subject, no credited skill and no truth word", async () => {
  const l = await emptyDA(), uses = l.units.find((u) => u.uses)!.id;
  const later = ["What I said about Tableau was made up.", "Which reminds me, I made up the Tableau thing.", "How I really feel: Tableau was a fib.", "Can I be honest, I exaggerated about Tableau.",
    "is Tableau even real lol", "Is what I said true? Nope.", "can you forget I said Tableau?", "would you believe I made it up?", "should I take back what I said about Tableau?", "what if that wasn't true?",
    "could you ignore the Tableau thing?", "is it ok that I made that up?", "Do you mind if I retract that?", "Could you drop Tableau from what I know?", "how do I tell you I faked the Tableau part?",
    "Should I mention I've only seen Tableau screenshots?", "Would it matter that I only watched a Tableau video?", "Does it count if I've only heard of Tableau?", "Is it a problem that I exaggerated?",
    "that's false", "untrue", "psych", "that was a bit", "only in my dreams", "ok that was BS", "made it up", "none of that is real", "I'm a fraud", "delete that"];
  for (const m of later) {
    const said = ["I know Tableau", m];
    ok(!fieldCreditStatements(said).some((x) => /Tableau/.test(ownSkillPart(x) ?? "")), `${m} => ${JSON.stringify(fieldCreditStatements(said))}`);
    ok((await verifyTagged(`Tableau fits typical data analyst work [${uses}].`, l, { judge: yes, ask: "x", said })).failures.length, `${m}: must drop`);
  }
  const h022 = ["I know SQL, Excel and Tableau and did reporting at my last job", "which of my skills fit a reporting analyst role?"];
  ok(fieldCreditStatements(h022).length === 1 && !(await verifyTagged(`Tableau fits typical data analyst work [${uses}].`, l, { judge: yes, ask: "x", said: h022 })).failures.length, "the H022 path stays credited");
});
Deno.test("#949 round 7: only an ordinary career question keeps a field-subject credit; short or incredulous questions cancel", async () => {
  const l = await emptyDA(), uses = l.units.find((u) => u.uses)!.id;
  for (const m of ["you believed that?", "gotcha?", "seriously?", "really??", "says who?", "you sure about that?", "huh?", "😂?", "wait what?", "oh yeah?", "did you buy that?", "right?",
    "sure?", "and you trusted me?", "you fell for it?", "lol?", "or did I?", "who said that?", "you think so?", "why would you believe that?"]) {
    const said = ["I know Tableau", m];
    ok(!fieldCreditStatements(said).some((x) => /Tableau/.test(ownSkillPart(x) ?? "")), `${m} => ${JSON.stringify(fieldCreditStatements(said))}`);
    ok((await verifyTagged(`Tableau fits typical data analyst work [${uses}].`, l, { judge: yes, ask: "x", said })).failures.length, `${m}: must drop`);
  }
  const h022 = ["I know SQL, Excel and Tableau and did reporting at my last job", "which of my skills fit a reporting analyst role?"];
  ok(fieldCreditStatements(h022).length === 1 && !(await verifyTagged(`Tableau fits typical data analyst work [${uses}].`, l, { judge: yes, ask: "x", said: h022 })).failures.length, "the H022 path stays credited");
});
Deno.test("#949 round 8: only three exact career-question shapes keep a field-subject credit; every other later message cancels", async () => {
  const l = await emptyDA(), uses = l.units.find((u) => u.uses)!.id;
  const careerNoun = ["what roles fit me if that was a joke?", "which roles fit my skills minus that one?", "what jobs fit someone who only knows Excel?", "which roles fit someone with zero dashboard experience?",
    "what roles fit someone who exaggerates?", "what jobs fit someone who stretches the truth?", "what roles fit a person who bluffs on resumes?", "which jobs suit someone who overstated skills?",
    "what roles match my actual skills then?", "so what roles fit my skills, honestly?", "which of my real skills match a role?", "what jobs fit my skills if you drop the last one?",
    "can you search jobs that skip dashboards?", "which roles pay the most for beginners like me?"];
  const short = ["you believed that?", "gotcha?", "seriously?", "really??", "says who?", "you sure about that?", "huh?", "😂?", "wait what?", "oh yeah?", "did you buy that?", "right?",
    "sure?", "and you trusted me?", "you fell for it?", "lol?", "or did I?", "who said that?", "you think so?", "why would you believe that?", "fooled you?", "for real?", "you serious?",
    "how gullible are you?", "april fools?", "bet you bought it?", "convincing, huh?", "or nah?", "jk?", "wanna know a secret?"];
  for (const m of [...careerNoun, ...short]) {
    const said = ["I know Tableau", m];
    ok(!fieldCreditStatements(said).some((x) => /Tableau/.test(ownSkillPart(x) ?? "")), `${m} => ${JSON.stringify(fieldCreditStatements(said))}`);
    ok((await verifyTagged(`Tableau fits typical data analyst work [${uses}].`, l, { judge: yes, ask: "x", said })).failures.length, `${m}: must drop`);
  }
  for (const q of ["which of my skills fit a reporting analyst role?", "ok what of my skills suit a business intelligence job?", "could you look for analyst jobs near me?", "so which roles pay the most?"]) {
    const said = ["I know SQL, Excel and Tableau and did reporting at my last job", q];
    ok(fieldCreditStatements(said).length === 1, `${q} keeps the credit`);
    ok(!(await verifyTagged(`Tableau fits typical data analyst work [${uses}].`, l, { judge: yes, ask: "x", said })).failures.length, `${q}: stays credited`);
  }
});
