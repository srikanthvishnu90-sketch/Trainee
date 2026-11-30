// R13b (S3 sitting on 2ce1481ed: dev H022 failed on almost every pass). D-100 amended: a clause mapping the person's OWN stated skills
// to what the field commonly involves stands on their words plus the field-knowledge unit together, whichever half is its grammatical
// subject. It never credits a skill they did not state as theirs (review 3 of #884's inputs stay refused).
import { Ledger, verifyTagged } from "../../supabase/functions/_shared/agent/reply_pipeline.ts";
import { careerTools } from "../../supabase/functions/_shared/agent/career_tools.ts";

function ok(v: unknown, m = "assertion failed"): asserts v { if (!v) throw new Error(m); }
const NOW = Date.UTC(2026, 9, 19, 15);
const H022 = "which of my skills match a data analyst role?";
async function emptySearch() {
  const t = careerTools({ postings: async () => [] }).find((x) => x.name === "search_jobs")!;
  const out: any = await t.run({ query: "data analyst" }, { userId: "u", threadId: "t", now: NOW, state: {}, turn: { message: H022 } } as any);
  const l = new Ledger(NOW); l.addRecord([], ["city", "phone", "email"]); l.fromToolResult("search_jobs", out); return l;
}
const pairJudge = () => { const seen: { claim: string; source: string }[] = []; return { seen, fn: async (cs: { claim: string; source: string }[]) => { seen.push(...cs); return cs.map(() => "yes" as const); } }; };
const STATED = ["I know SQL, Excel and Tableau and did 2 years of reporting", H022];
// (the drafts the subscription wrote on H022, traced at dc4629b4a)
const DRAFTS = [
  "All the skills you listed match: SQL as the database query language, Excel as the spreadsheet, Tableau as the dashboard tool, and your 2 years of reporting for the recurring reporting this work commonly involves [E4].",
  "All of what you told me lines up: SQL, Excel, Tableau and your 2 years of reporting match the query language, spreadsheet, dashboard tool and recurring reporting that data analyst work commonly involves [E4].",
  "All the skills you named match: data analyst work commonly involves a database query language (your SQL), a spreadsheet (Excel), a dashboard tool (Tableau) and recurring reporting (your 2 years) [E4].",
  // (traced at 91f7a8c1b: "Excel for spreadsheets, Tableau" read "for spreadsheets, Tableau" as an employer list)
  "All of what you listed matches what data analyst work commonly involves: SQL for database queries, Excel for spreadsheets, Tableau for dashboards, and your 2 years of reporting for the reporting side [E4].",
  // (traced at 91f7a8c1b: "SQL is a database query language" made SQL an employer subject, carried into every later sentence)
  "All of what you listed matches typical data analyst work: SQL is a database query language, Excel a spreadsheet, Tableau a dashboard tool, and your 2 years of reporting lines up with recurring reporting [E4].",
  // (traced at 3ea88503a: the skills listed without "your" in the first clause, "its" the field's in the second)
  "SQL, Excel and Tableau all match what data analyst work commonly involves: a query language, a spreadsheet and a dashboard tool, and your 2 years of reporting relates to its recurring reporting [E4].",
  // (traced at a7d162580: "typical data analyst work" read "typical" as a quantity, so the pair was never asked)
  "All the skills you named match typical data analyst work, which commonly involves a database query language (your SQL), a spreadsheet (Excel), a dashboard tool (Tableau) and recurring reporting (where your 2 years of reporting fits) [E4].",
  // (a count of the clause's own list, and "each one": shapes from the full dev pass at b682e03fa)
  "All four of your skills match: SQL, Excel, Tableau and 2 years of reporting line up with the query language, spreadsheets, dashboard tool and recurring reporting data analyst work commonly involves [E4].",
  "Data analyst work commonly involves a query language, spreadsheets, a dashboard tool and recurring reporting, and your SQL, Excel, Tableau and 2 years of reporting cover each one [E4].",
];
Deno.test("R13b H022: a mapping of their own stated skills to the field stands, judged against their words and the field unit together", async () => {
  const l = await emptySearch();
  for (const d of DRAFTS) {
    const j = pairJudge();
    const v = await verifyTagged(d, l, { ask: H022, judge: j.fn, said: STATED });
    ok(!v.failures.length, `${d}: ${JSON.stringify(v.failures)}`);
    ok(j.seen.some((c) => /What the person said in this chat, and general career knowledge \(two passages\)/.test(c.source)), `judged as the D-100 pair: ${JSON.stringify(j.seen.map((c) => c.source.slice(0, 80)))}`);
    const no = await verifyTagged(d, l, { ask: H022, judge: async (cs) => cs.map(() => "no" as const), said: STATED });
    ok(no.failures.length, "a judge no still drops it");
  }
});
Deno.test("R13b H022: review 3's inputs and unstated skills or figures are still refused, whatever the mapping's wording", async () => {
  const l = await emptySearch();
  const cases: [string[], string][] = [
    ...["Sam knows Tableau and I know SQL", "Sam on my team knows Tableau, I know SQL"].flatMap((s) => DRAFTS.map((d) => [[s, H022], d] as [string[], string])),
    [["I hate Tableau", H022], "Data analyst work commonly involves a dashboard tool, and your Tableau fits it."],
    [["I hate Tableau", H022], DRAFTS[2]],
    [["I'm wondering whether to learn Tableau", H022], "Data analyst work commonly involves a dashboard tool (your Tableau)."],
    [["I'm wondering whether to learn Tableau", H022], DRAFTS[0]],
    [["if I learned Python I could switch fields", H022], "Data analyst work commonly involves Python, which you have."],
    [["I know SQL", H022], "Data analyst work commonly involves SQL and Power BI, both of which you named."],
    [["I know SQL", H022], "Data analyst work commonly involves SQL (yours) and 5 years of reporting (yours)."],
    [["I know SQL, Excel and Tableau and did 2 years of reporting", H022], "All the skills you listed match: SQL, Excel, Tableau and your 3 years of reporting fit data analyst work [E4]."],
    // (a count that is not the clause's own list stays a figure)
    [["I know SQL, Excel and Tableau and did 2 years of reporting", H022], "All five of your skills match: SQL, Excel, Tableau and 2 years of reporting line up with what data analyst work commonly involves [E4]."],
    [["I know SQL", H022], "All four of your skills match what data analyst work commonly involves: SQL [E4]."],
  ];
  for (const [said, d] of cases) {
    const v = await verifyTagged(d, l, { ask: H022, judge: pairJudge().fn, said });
    ok(v.failures.length && !v.text.includes(d.replace(/\s*\[E\d+\]/, "").slice(0, 40)), `still refused: ${said[0]} => ${d} | kept: ${v.text}`);
  }
});

import { employerFrame } from "../../supabase/functions/_shared/agent/reply_pipeline.ts";
Deno.test("R13b employerFrame: names listed before an employer are capitalised as written; lowercase words are no list", () => {
  ok(!employerFrame("Tableau", "Excel for spreadsheets, Tableau for dashboards"));
  for (const [w, t] of [["Stripe", "You would fit right in at Stripe."], ["zorblax", "The team at zorblax would love that"], ["Goldman", "work for Citadel, Goldman or Stripe"], ["Stripe", "interns at Google and Stripe"]]) ok(employerFrame(w, t), `${w} | ${t}`);
});

Deno.test("R13b: a skill of theirs defined in the reply is no employer subject; the sentences after it are not checked against it", async () => {
  const l = await emptySearch();
  const t = "SQL is a database query language that data analyst work commonly involves, and you named it [E4]. Reporting analyst and business analyst are also common starting titles [E3].";
  const v = await verifyTagged(t, l, { ask: H022, judge: pairJudge().fn, said: STATED });
  ok(!v.failures.some((f) => /about SQL/.test(f.reason)), JSON.stringify(v.failures));
  // (an organisation's noun still makes it an employer, and their words never back it)
  const w = await verifyTagged("Stripe is a great company that hires data analysts.", l, { ask: H022, judge: pairJudge().fn, said: ["I worked at Stripe for 2 years", H022] });
  ok(w.failures.length, JSON.stringify(w));
});
