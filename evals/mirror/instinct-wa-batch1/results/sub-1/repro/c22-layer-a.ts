import { Ledger, verifyTagged } from "../../../../../../supabase/functions/_shared/agent/reply_pipeline.ts";
const yes = async (cs: any[]) => cs.map(() => "yes" as const);
const l = new Ledger(Date.parse("2026-11-28T20:00:00Z"));
const ids = l.fromToolResult("search_jobs", { postings: [{ company: "PayPal", title: "Software Engineer Intern - Summer 2027", location: "Chicago, IL", pay: "$28- $49 Hourly (Chicago, Illinois)", url: "https://paypal.wd1.myworkdayjobs.com/en-US/jobs/job/Software-Engineer-Intern---Summer-2027_R0138586" }] });
const ask = "what's the going rate for swe interns in chicago, hourly";
const S = [
  "The one current figure I have is PayPal's Software Engineer Intern - Summer 2027 posting in Chicago, which lists $28-$49 hourly.",
  "That's one employer's range, not the going rate: my job search returned only 1 posting, the PayPal one in Chicago, so I have no verified wider figure.",
  "For this PayPal internship, I'd work from the posted $28-$49 hourly range.",
  "To benchmark PayPal's Chicago range, compare it with stated pay on other software engineering intern postings there, and as a Lakeshore student, try asking your school's career office what it knows.",
];
const tag = (s: string, t: string) => s.replace(/([.!?])$/, ` [${t}]$1`);
for (const s of S) for (const [lab, x] of [["untagged", s], ["tagged E1", tag(s, ids[0])], ["tagged E1 E2", tag(s, `${ids[0]}] [${ids[1]}`)]] as const) {
  const v = await verifyTagged(x, l, { judge: yes, ask });
  console.log(`${lab.padEnd(13)} ${v.failures.length ? "DROP " + v.failures[0].reason : "KEEP"}  <= ${s.slice(0, 70)}`);
}
