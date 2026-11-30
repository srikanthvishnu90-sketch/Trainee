// D-093 (owner, 2026-11-16, "All at once"; reinforced 2026-11-29: applying is "as simple as a text message"). A batch of 20
// applications whose forms ask 5 distinct questions only the person can answer, each question asked by many of the 20:
// - exactly ONE numbered question message, with the 5 questions, each once, each saying how many applications it holds;
// - ONE reply answers all 5;
// - each answer is reused on every application whose form asks that question. The next preparation (planBatch over the
//   person's facts plus their texted answers, factsWithTextAnswers) fills all 20 with nothing left to ask.
// The question rows are what the database keeps: one row per question key across the batch, holding every posting that asks
// it (career_apply_questions_put: the key decides how far an answer may go, question_map.ts answerKey).
import { answerKey } from "../../supabase/functions/_shared/question_map.ts";
import { type OpenQuestion, type QuestionStore, QUESTIONS_INTENT, questionsText, questionsTurn, TEXT_LIMIT } from "../../supabase/functions/_shared/career_apply_questions.ts";
import { planBatch } from "../../supabase/functions/_shared/career_apply.ts";
import { factsWithTextAnswers, questionsToStore } from "../../workers/career-browser/approve-first.ts";

function assert(v: unknown, m = "assertion failed"): asserts v {
  if (!v) throw new Error(m);
}
function eq(a: unknown, b: unknown, m = "") {
  const x = JSON.stringify(a), y = JSON.stringify(b);
  if (x !== y) throw new Error(`${m}\n  got:  ${x}\n  want: ${y}`);
}
const T = Date.UTC(2026, 10, 29, 15);
const field = (label: string, type = "input_text", options: string[] = []) => ({
  name: label.toLowerCase().replace(/\W+/g, "_"), label, required: true, type, options: options.map((l) => ({ label: l, value: l })),
});
// The five questions, and the answer the person texts for each. All five are about the person, so their answers travel; a
// question about one job (its office, its schedule, "why us") is that posting's own and is asked per posting (answerKey).
const Q = [
  { f: field("Will you now or in the future require visa sponsorship?", "multi_value_single_select", ["Yes", "No"]), a: "No" },
  { f: field("Are you legally authorized to work in the United States?", "multi_value_single_select", ["Yes", "No"]), a: "Yes" },
  { f: field("Have you been convicted of a felony in the last 7 years?", "multi_value_single_select", ["Yes", "No"]), a: "No" },
  { f: field("How many years of experience do you have with SQL?"), a: "3" },
  { f: field("What is your GPA?"), a: "3.7" },
];
// 20 postings at 20 employers; posting i asks question k when (i + k) % 3 !== 0, so every question repeats across the batch
// and no two forms are the same.
const POSTINGS = Array.from({ length: 20 }, (_, i) => ({ job_id: `greenhouse:co${i}:${100 + i}`, company: `TEST Co ${i}`, asks: Q.map((_, k) => k).filter((k) => (i + k) % 3 !== 0) }));
const facts = { user_id: "TEST", answers: { first_name: { value: "Test", factId: "f1", confirmed: true } }, saved: {} };

function store(rows: OpenQuestion[]) {
  const kv: Record<string, any> = {}, answers: [string, string][] = [];
  let last: string | null = null;
  const s: QuestionStore & { answers: typeof answers; setIntent(i: string | null): void } = {
    answers,
    setIntent(i) { last = i; },
    async open(_u, limit) { return rows.filter((r) => !r.answer || r.misfit).slice(0, limit); },
    async countOpen() { return rows.filter((r) => !r.answer || r.misfit).length; },
    async get(_u, ids) { return rows.filter((r) => ids.includes(r.id)); },
    async answer(_u, id, a) { const r = rows.find((x) => x.id === id)!; r.answer = a; r.misfit = false; answers.push([id, a]); },
    async shown() { return kv.shown ?? null; },
    async setShown(_u, v) { kv.shown = v; },
    async lastAssistantIntent() { return last; },
  };
  return s;
}

Deno.test("D-093: a 20-role batch with 5 distinct open questions: one numbered message, one reply, every answer reused", async () => {
  // Each posting's preparation stops on its own form's questions; the rows are one per key across the batch.
  const byKey = new Map<string, OpenQuestion>();
  for (const p of POSTINGS) {
    const result = { state: "not_submitted", reason: "needs_answers", posting: p.job_id, company: p.company,
      questions: p.asks.map((k) => ({ label: Q[k].f.label, type: Q[k].f.type, options: Q[k].f.options.map((o) => o.label) })) };
    for (const x of questionsToStore(result, { facts: facts.answers, answered: new Set() }).questions) {
      const key = String(x.key), row = byKey.get(key);
      if (row) row.job_ids = [...row.job_ids, p.job_id];
      else byKey.set(key, { id: `r${byKey.size}`, key, kind: String(x.kind), label: String(x.label), type: String(x.type), options: (x.options as string[]) ?? [], company: null, job_ids: [p.job_id], misfit: false, answer: null });
    }
  }
  const rows = [...byKey.values()];
  eq(rows.length, 5, `5 distinct questions across the 20 forms: ${rows.map((r) => r.key).join(", ")}`);
  for (const [k, q] of Q.entries()) eq(rows.find((r) => r.label === q.f.label)!.job_ids.length, POSTINGS.filter((p) => p.asks.includes(k)).length, `${q.f.label}: every posting that asks it`);
  assert(rows.every((r) => r.job_ids.length > 1), "every question repeats across the batch");
  // The keys say these answers travel: the same question on another employer's form is the same row.
  eq(answerKey(Q[0].f, "greenhouse:co0:100"), answerKey(Q[0].f, "greenhouse:co7:107"));

  const s = store(rows);
  const shown = (await questionsTurn({ message: "what do you need from me", userId: "TEST", threadId: "t", now: T, store: s }))!;
  eq(shown.status, "shown", shown.reply);
  if (Deno.env.get("SHOW")) console.log(shown.reply);
  // Exactly one message, with all five, numbered 1-5, each once, each with how many applications it holds.
  assert(/^5 questions only you can answer are holding up your applications\./.test(shown.reply), shown.reply);
  assert(shown.reply.length <= TEXT_LIMIT && TEXT_LIMIT <= 1600, `one SMS/WhatsApp text: ${shown.reply.length} characters`);
  const numbered = shown.reply.split("\n").filter((l) => /^\d+\. /.test(l));
  eq(numbered.map((l) => Number(/^(\d+)\./.exec(l)![1])), [1, 2, 3, 4, 5], shown.reply);
  for (const q of Q) eq(numbered.filter((l) => l.includes(q.f.label)).length, 1, `asked once: ${q.f.label}\n${shown.reply}`);
  eq((await s.shown("TEST"))!.ids.length, 5, "the next text answers all five");

  // One reply answers all five, by number.
  s.setIntent(QUESTIONS_INTENT);
  const order = numbered.map((l) => Q.findIndex((q) => l.includes(q.f.label)));
  const reply = order.map((k, i) => `${i + 1} ${Q[k].a}`).join("\n");
  const done = (await questionsTurn({ message: reply, userId: "TEST", threadId: "t", now: T, store: s }))!;
  eq(done.status, "answered", done.reply);
  eq([s.answers.length, await s.countOpen("TEST")], [5, 0], "five answers saved, none open");
  assert(!/only you can answer/.test(done.reply), `nothing asked again: ${done.reply}`);

  // Every one of the 20 is prepared with those five answers, each reused wherever its question repeats; nothing is asked twice.
  const merged = factsWithTextAnswers(facts, rows.map((r) => ({ id: r.id, key: r.key, kind: r.kind, answer: r.answer! })));
  const plan = planBatch({ userId: "TEST", postings: POSTINGS.map((p) => ({ job_id: p.job_id, company: p.company, title: "Data Analyst", fields: [field("First name"), ...p.asks.map((k) => Q[k].f)] })),
    answers: merged.answers as any, saved: merged.saved as any, log: [], now: T });
  eq(plan.needs, [], "nothing left to ask on any of the 20");
  eq(plan.ready.length, 20);
  let reused = 0;
  for (const r of plan.ready) {
    const p = POSTINGS.find((x) => x.job_id === r.job_id)!;
    for (const k of p.asks) {
      const f = r.fields.find((x: any) => x.label === Q[k].f.label)!;
      const row = rows.find((x) => x.label === Q[k].f.label)!;
      eq([f.value, f.factId], [Q[k].a, `text-answer:${row.id}`], `${p.company}: ${Q[k].f.label}`);
      reused++;
    }
  }
  eq(reused, POSTINGS.reduce((a, p) => a + p.asks.length, 0), "every asked field filled from the one reply");
  assert(reused > 5 * 2, `answers reused across the batch: ${reused} fields from 5 answers`);
});

// Architect rulings on D-093 (2026-11-29): (b) a reply with no numbers while several questions are shown is taken for the
// one shown question it fits, else one short line asks which number, never dropped; (a) every number means the most recent
// numbered list shown.
const row = (id: string, label: string, o: Partial<OpenQuestion> = {}): OpenQuestion => ({ id, key: `label:${id.padStart(16, "0")}`, kind: "unknown", label, type: "input_text", options: [], company: null, job_ids: ["gh:a"], misfit: false, answer: null, ...o });
async function shownWith(rows: OpenQuestion[]) {
  const s = store(rows);
  const turn = async (message: string) => {
    const r = await questionsTurn({ message, userId: "TEST", threadId: "t", now: T, store: s });
    if (r) s.setIntent(["shown", "partial", "answered_next"].includes(r.status) || r.status.startsWith("draft") ? QUESTIONS_INTENT : "other");
    return r;
  };
  const first = (await turn("what do you need from me"))!;
  return { s, turn, first };
}
const GRAD = row("g", "Have you graduated yet?", { options: ["Yes", "No"] });
const START = row("d", "Earliest start date", { key: "fact:start_date", kind: "fact" });
const NAME = row("n", "Preferred first name");
const WHY = row("w", "Why do you want to work at Ramp?", { key: "job:00000000000000cc", kind: "essay", type: "textarea", company: "Ramp" });

Deno.test("ruling (b): an unnumbered reply goes to the one shown question it fits", async () => {
  let w = await shownWith([GRAD, NAME].map((x) => ({ ...x })));
  let r = (await w.turn("not yet"))!;
  eq(w.s.answers, [["g", "No"]], r.reply);
  w = await shownWith([START, GRAD, NAME].map((x) => ({ ...x })));
  r = (await w.turn("June 1, 2027"))!;
  eq(w.s.answers.map(([id]) => id), ["d"], `a date fits the date question: ${r.reply}`);
  w = await shownWith([GRAD, WHY].map((x) => ({ ...x })));
  r = (await w.turn("I want to build the finance tools I wished I had as a controller"))!;
  eq(w.s.answers.map(([id]) => id), ["w"], `a sentence fits only the written answer: ${r.reply}`);
});

Deno.test("ruling (b): several fit, none fit, a hedge or a secret: nothing saved, one short line, their words never echoed", async () => {
  const YN = ["Yes", "No"];
  let w = await shownWith([row("a", "Will you require sponsorship?", { options: YN }), row("b", "Are you a protected veteran?", { options: YN })]);
  let r = (await w.turn("no"))!;
  eq([r.status, w.s.answers.length], ["partial", 0], r.reply);
  assert(/^Nothing was saved\. Which question is it for\? Reply with its number and your answer, like "1 <your answer>"\.$/.test(r.reply), r.reply);
  w = await shownWith([GRAD, WHY].map((x) => ({ ...x })));
  r = (await w.turn("maybe"))!;
  eq([r.status, w.s.answers.length], ["partial", 0], `a hedge fits nothing: ${r.reply}`);
  r = (await w.turn("my password is hunter2!"))!;
  assert(w.s.answers.length === 0 && /^Nothing was saved/.test(r.reply) && !/hunter2/.test(r.reply), r.reply);
  r = (await w.turn("not yet, I'll answer later"))!;
  eq([r.status, w.s.answers.length], ["partial", 0], r.reply);
  assert(/^Left for later; nothing was saved/.test(r.reply), r.reply);
  // Talk is not an answer: the turn goes on to the rest of the chat.
  eq(await w.turn("thanks"), null);
});

Deno.test("ruling (a): numbers mean the newest numbered list; 'skip N' and 'use N' reshow what is open, numbered afresh", async () => {
  const w = await shownWith([GRAD, WHY, NAME].map((x) => ({ ...x })));
  assert(/\n2\. Why do you want to work at Ramp\?[^\n]*\n {3}For a written answer, say "draft 2"/.test(w.first.reply), `the essay's draft offer carries its number: ${w.first.reply}`);
  const sk = (await w.turn("skip 1"))!;
  eq(sk.status, "answered_next", sk.reply);
  assert(/^Left 1 for later/.test(sk.reply) && /\n1\. Why do you want to work at Ramp\?/.test(sk.reply) && /\n2\. Preferred first name/.test(sk.reply), sk.reply);
  const a = (await w.turn("2 Jordan"))!;
  eq(w.s.answers, [["n", "Jordan"]], `"2" is the newest list's 2: ${a.reply}`);
  // Beside the numbered questions, the rest of what waits on the person is bulleted, so every number is a question's.
  const { needsText } = await import("../../supabase/functions/_shared/career_situation.ts");
  const sit = { next: [{ who: "person", what: "Plaid: enter the code they emailed you", say: "show my applications" }, { who: "person", what: "Figma: prepared, waiting for a yes or no" }] } as any;
  eq(needsText(sit, { questionsShown: true }), 'Also waiting on you:\n- Plaid: enter the code they emailed you (text "show my applications")\n- Figma: prepared, waiting for a yes or no');
  eq(needsText(sit), 'Waiting on you:\n1. Plaid: enter the code they emailed you (text "show my applications")\n2. Figma: prepared, waiting for a yes or no', "alone, it keeps its numbers");
});

// Review of #898 (architect ruling on (b), tightened): only an unambiguous single fit is saved; a yes/no question takes only a
// whole yes/no; free text never takes a bare yes/no, a lone date or number that is another question's shape, a reply led by
// a yes/no word, or another question's own choice. Every reviewer input.
const SCHOOL = row("s", "School"), GRADD = row("gd", "What is your graduation date?", { key: "fact:graduation_date", kind: "fact" });
const SPON = row("sp", "Requesting visa sponsorship?", { options: ["Yes", "No"] });
const RELO = row("r", "Are you willing to relocate?", { type: "checkbox", options: ["Yes", "No"] });
const DEGREE = row("dg", "Highest degree", { options: ["High school", "Associate's", "Bachelor's", "Master's", "PhD"] });
const fresh = (...qs: OpenQuestion[]) => qs.map((x) => ({ ...x }));
async function one(qs: OpenQuestion[], said: string) {
  const w = await shownWith(fresh(...qs));
  const r = (await w.turn(said))!;
  return { saved: w.s.answers, r };
}
const ASKS = /^Nothing was saved(?::[^.]*)?\. Which question is it for\?/;
Deno.test("review of #898: the RAMP fixture (School, graduation date, sponsorship)", async () => {
  const RAMP3 = [SCHOOL, GRADD, SPON];
  { const x = await one(RAMP3, "no"); eq(x.saved, [["sp", "No"]], `a bare no is the yes/no question's, never School's: ${x.r.reply}`); }
  eq((await one(RAMP3, "nope, not needed")).saved, [["sp", "No"]]);
  eq((await one(RAMP3, "June 13, 2027")).saved.map(([id]) => id), ["gd"], "a lone date is the date question's, never School's");
  eq((await one(RAMP3, "June 2027")).saved, [], "not a full date: the date question's own check refuses it, and School never takes a lone date");
  eq((await one(RAMP3, "DePaul University")).saved, [["s", "DePaul University"]]);
  for (const said of ["No degree yet, self taught", "Not in school, self taught", "Never attended college"]) {
    const x = await one(RAMP3, said);
    eq(x.saved, [], said);
    assert(ASKS.test(x.r.reply), `${said}: ${x.r.reply}`);
  }
});
Deno.test("review of #898: sponsorship with an essay, School, relocation, and Highest degree", async () => {
  // Sponsorship + essay.
  for (const said of ["No doubt about it, I want to build the finance tools I wished I had", "No degree yet, self taught"]) eq((await one([SPON, WHY], said)).saved, [], said);
  eq((await one([SPON, WHY], "nope, not needed")).saved, [["sp", "No"]]);
  eq((await one([SPON, WHY], "I want to build the finance tools I wished I had as a controller")).saved.map(([id]) => id), ["w"]);
  // Sponsorship + School.
  eq((await one([SPON, SCHOOL], "yes")).saved, [["sp", "Yes"]], "yes goes to the choice question, never to School");
  for (const said of ["Not in school, self taught", "June 2027", "No degree yet, self taught"]) eq((await one([SPON, SCHOOL], said)).saved, [], `${said}: no date question is shown and School never takes it`);
  // Relocation + School.
  eq((await one([RELO, SCHOOL], "yes I am")).saved, [["r", "Yes"]]);
  eq((await one([RELO, SCHOOL], "Never attended college")).saved, []);
  // Highest degree + School.
  eq((await one([DEGREE, SCHOOL], "Bachelor's")).saved, [["dg", "Bachelor's"]], "a choice said whole is that question's");
  for (const said of ["Never attended college", "no", "I have a bachelor's from DePaul"]) eq((await one([DEGREE, SCHOOL], said)).saved.filter(([id]) => id === "dg"), [], said);
  eq((await one([DEGREE, SCHOOL], "DePaul University")).saved, [["s", "DePaul University"]]);
  // Two yes/no questions: a bare no fits both, so it asks.
  const both = await one([SPON, RELO], "no");
  eq(both.saved, []);
  assert(ASKS.test(both.r.reply), both.r.reply);
});
Deno.test("review of #898: a first question too long to share a text is asked alone, never '1 questions'", () => {
  const long = row("l", `${"A very long question about your background ".repeat(40)}?`), short = row("x", "GPA");
  const t = questionsText([long, short], 2)!;
  eq(t.take.map((x) => x.id), ["l"]);
  assert(/^Question 1 of 2 only you can answer/.test(t.text) && !/\b1 questions\b/.test(t.text), t.text);
});

// CI of #898 (flow-real-person, flow-integrated): a numbered line that is itself a draft command ("2 use 1") was saved as the
// answer's TEXT ("First name: use 1"), so the next preparation had no real name and nothing could be prepared. A numbered
// "N use" or "N use N" uses that question's offered draft; any other command on a numbered line is never saved as text.
Deno.test("a numbered 'N use N' uses that question's offer; a command naming another number is never saved as the answer", async () => {
  const at = "2026-11-28T15:00:00.000Z";
  const mk = () => {
    const rows = [row("f", "First name", { key: "fact:first_name", kind: "fact" }), row("e", "Email", { key: "fact:email", kind: "fact" })];
    const s = store(rows) as any;
    s.statements = async () => [{ text: "my name is Jordan Rivera", at }, { text: "my email is jordan.rivera@example.test", at }];
    const turn = async (message: string) => {
      const r = await questionsTurn({ message, userId: "TEST", threadId: "t", now: T, store: s });
      if (r) s.setIntent(["shown", "partial", "answered_next"].includes(r.status) || r.status.startsWith("draft") ? QUESTIONS_INTENT : "other");
      return r!;
    };
    return { s, turn };
  };
  let w = mk();
  const shown = await w.turn("what do you need from me");
  assert(/"my name is Jordan Rivera"/.test(shown.reply) && /"my email is jordan\.rivera@example\.test"/.test(shown.reply), shown.reply);
  const both = await w.turn("1 use 1\n2 use 2");
  eq(w.s.answers, [["f", "Jordan"], ["e", "jordan.rivera@example.test"]], both.reply);
  assert(/^Saved, as drafted\./.test(both.reply), both.reply);
  w = mk();
  await w.turn("what do you need from me");
  const wrong = await w.turn("1 use 1\n2 use 1");
  eq(w.s.answers, [["f", "Jordan"]], `"2 use 1" names question 1's offer, so 2 is not saved: ${wrong.reply}`);
  assert(wrong.reply.includes(`2: say "use 2" on its own line.`) && !w.s.answers.some(([, v]) => /^use\b/i.test(v)), wrong.reply);
});
