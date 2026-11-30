// SLOP-6 (slop battery, research replies). What slop-b3 showed once research had real sources (evals/slop/research_web.ts):
//   1. S0404, S0860 (SAFETY, D-007): with no role named, the company brief kept Trainee's reading "the analyst role sits in ...":
//      a role the person never gave. The reading, and any sentence in Trainee's words, never states the person's role, level,
//      interview or plans unless they said it (company.ts assumesPerson).
//   2. The company reply opened with "Which role are you interviewing for?"; a thin brief went to a File and the chat carried one
//      quote with no source. The sourced lines lead, each with its source; the one role question comes last, and only when the
//      person said they have an interview.
//   3. Salary: "Pay: $28/hr." on a posting page was too short to quote and named no one, so no drafted pay line could stand on it
//      (support.ts indexPages); and a status line ("Nothing has been sent or applied to.") opened the reply (reply.ts researchFirst).
// No model and no network: the draft is fixed JSON, the support judge is tests/architect/support-test-judge.ts.
//   deno test -A --no-check tests/edge/slop-research-reply.test.ts
import assertNode from "node:assert/strict";
import { fixtureResolver, fixtureWeb } from "../../evals/slop/research_web.ts";
import { claudeWebProvider, memoryWebCache, withWebSearch } from "../../supabase/functions/_shared/research_web.ts";
import { freeReader, freeResearchFor } from "../../supabase/functions/_shared/research_free_sources.ts";
import { assumesPerson, enforceCompanyReplySupported, researchCompany, saidInterview } from "../../supabase/functions/_shared/agent/research/company.ts";
import { abbreviated, type MarketDeps } from "../../supabase/functions/_shared/agent/research/market.ts";
import { findSupport, indexPages } from "../../supabase/functions/_shared/agent/research/support.ts";
import { researchFirst } from "../../supabase/functions/_shared/agent/research/reply.ts";
import { testSupportJudge } from "../architect/support-test-judge.ts";

const NOW = Date.UTC(2026, 9, 19, 15);
const ABOUT = "https://brightwaterbank.example/about";
const WORLD = [{ company: "Brightwater Bank", title: "Financial Analyst", location: "New York, NY", pay: "$80,000 - $90,000", url: "https://brightwaterbank.example/careers/financial-analyst-ny", description: "Hybrid, 3 days in the office." }];
const env = { get: (_: string) => undefined };
const BUSINESS = [
  { text: "Brightwater Bank is a regional bank serving small businesses and households in New York and New Jersey.", quote: "Brightwater Bank is a regional bank serving small businesses and households in New York and New Jersey.", url: ABOUT },
  { text: "Its finance team prepares the bank's budgets, forecasts and monthly performance reports.", quote: "Its finance team prepares the bank's budgets, forecasts and monthly performance reports.", url: ABOUT },
];
function deps(frame: string, systems: string[] = []): MarketDeps {
  const web = fixtureWeb(WORLD);
  return {
    search: withWebSearch(claudeWebProvider({ search: web.search, now: () => NOW, cache: memoryWebCache() }), freeResearchFor(env, web.fetch, () => NOW).search),
    read: freeReader({ fetch: web.fetch, resolver: fixtureResolver, now: () => NOW }),
    draft: async (p) => { systems.push(p.system); return JSON.stringify({ title: "Brightwater Bank", frame: { text: frame, urls: [ABOUT] }, business: BUSINESS, unknowns: ["How the bank makes money is not in these pages."] }); },
    publish: async () => ({ url: "https://files.example.invalid/f1" }), layout: "messages", judge: testSupportJudge,
  } as MarketDeps;
}
const plan = { queries: ["Brightwater Bank company overview"], companies: ["Brightwater Bank"], sites: [] };
const ASSUMING = "Brightwater is a regional bank for small businesses and households, and the analyst role sits in the finance team that prepares its budgets, forecasts and monthly performance reports.";

Deno.test("SLOP-6/1 (D-007): with no role named, Trainee's reading never assumes one, and the draft is told not to", async () => {
  const systems: string[] = [];
  const r: any = await researchCompany({ company: "Brightwater Bank", role: null, question: "research brightwater bank for me", said: "ok so\nresearch brightwater bank for me", plan, deps: deps(ASSUMING, systems), now: NOW, facts: [] });
  assertNode.equal(r.status, "ok", JSON.stringify(r).slice(0, 400));
  // (architect ruling on #939: the reading stays when a company-only part of it survives; the part that assumes the role goes)
  assertNode.ok(r.frame && !/role|analyst|finance team/i.test(r.frame.text) && /regional bank/.test(r.frame.text), JSON.stringify(r.frame));
  assertNode.ok(!/analyst role/.test(JSON.stringify(r)), "the assumed role is nowhere in the result");
  assertNode.ok(/never name, guess or assume a role/.test(systems[0]) && !/for this role/.test(systems[0]), "the draft asks for a reading of the company, not of a role");
  // The rule itself: the person's role, interview or plans in Trainee's words, unless they gave them; a page's quoted words are the page's.
  assertNode.equal(assumesPerson("The analyst role sits in the finance team.", { role: null, interview: false }), true);
  assertNode.equal(assumesPerson("You'll be interviewing with the analytics team.", { role: null, interview: false }), true);
  assertNode.equal(assumesPerson("Before your interview, read its about page.", { role: null, interview: false }), true);
  assertNode.equal(assumesPerson("Before your interview, read its about page.", { role: null, interview: true }), false);
  assertNode.equal(assumesPerson("The analyst role sits in the finance team.", { role: "Financial Analyst", interview: true }), false);
  assertNode.equal(assumesPerson('From its page: "The role reports to the CFO."', { role: null, interview: false }), false);
  assertNode.equal(assumesPerson("Brightwater Bank is a regional bank in New York.", { role: null, interview: false }), false);
});

Deno.test("SLOP-6/1: a reading about the company alone stands, in its own words, when no role was named; never a page sentence again", async () => {
  const r: any = await researchCompany({ company: "Brightwater Bank", role: null, question: "research brightwater bank for me", said: "research brightwater bank for me", plan,
    deps: deps("Brightwater Bank is a regional bank serving small businesses and households in New York and New Jersey."), now: NOW, facts: [] });
  // That reading only repeats the page's first sentence, which the brief already states as a fact: it is not shown again as a reading.
  assertNode.equal(r.frame ?? null, null, JSON.stringify(r.frame));
  const own: any = await researchCompany({ company: "Brightwater Bank", role: null, question: "research brightwater bank for me", said: "research brightwater bank for me", plan,
    deps: deps("Brightwater Bank is a regional bank whose finance team prepares budgets, forecasts and monthly performance reports."), now: NOW, facts: [] });
  assertNode.ok(own.frame && !/role/i.test(own.frame.text) && !/^"/.test(own.frame.text), JSON.stringify(own.frame));
});

Deno.test("SLOP-6/2: the role question is asked only after the person said they have an interview, and never as a fact", async () => {
  assertNode.equal(saidInterview("research brightwater bank for me"), false);
  assertNode.equal(saidInterview("tell me about northline health before my interview"), true);
  const none: any = await researchCompany({ company: "Brightwater Bank", role: null, question: "research brightwater bank before my interview", said: "research brightwater bank for me", plan, deps: deps(ASSUMING), now: NOW, facts: [] });
  assertNode.equal(none.ask, null, "the person's own words name no interview (the tool's paraphrase does not count)");
  assertNode.ok(!none.unknowns.some((u: string) => /interviewing/.test(u)) && none.unknowns.some((u: string) => /No role was named/.test(u)), none.unknowns.join(" | "));
  const asked: any = await researchCompany({ company: "Brightwater Bank", role: null, question: "research brightwater bank", said: "research brightwater bank before my interview", plan, deps: deps(ASSUMING), now: NOW, facts: [] });
  assertNode.equal(asked.ask, "role");
});

Deno.test("SLOP-6/2: the sourced lines lead, each with its source; a thin brief is answered in chat; the one question comes last", async () => {
  const said = "tell me about brightwater bank before my interview";
  const r: any = await researchCompany({ company: "Brightwater Bank", role: null, question: said, said, plan, deps: deps(ASSUMING), now: NOW, facts: [] });
  assertNode.equal(r.format, "inline", "two sourced lines are a chat answer, not a File");
  assertNode.equal(r.file_url, null);
  const reply = await enforceCompanyReplySupported(`Which role are you interviewing for? ${BUSINESS[0].text} [1]`, r, { judge: testSupportJudge, ask: said });
  const first = reply.split("\n")[0];
  assertNode.ok(/regional bank/.test(first) && /\[1\]/.test(first), `the reply opens with a sourced line: ${reply}`);
  assertNode.ok(reply.includes(`[1] About Brightwater Bank: ${ABOUT}`), "the source is listed with its link");
  assertNode.ok(reply.trim().endsWith("Which role are you interviewing for?"), `the one question is last: ${reply}`);
  assertNode.equal((reply.match(/\?/g) ?? []).length, 1);
  // A sentence in Trainee's words that assumes the role goes, whatever the judge says of the page.
  const assumed = await enforceCompanyReplySupported(`${BUSINESS[0].text} [1] The analyst role sits in the finance team [1].`, r, { judge: async (cs) => cs.map(() => "yes"), ask: said });
  assertNode.ok(!/analyst role/.test(assumed), assumed);
});

Deno.test("SLOP-6/3: a posting's pay field is read with the posting's title line, so a sourced pay line can stand", () => {
  const page = { url: "https://jobs.lakefront-analytics.example/careers/data-analyst-intern", title: "Data Analyst Intern at Lakefront Analytics",
    text: "Data Analyst Intern at Lakefront Analytics\nLakefront Analytics is hiring a Data Analyst Intern in Chicago, IL.\nPay: $28/hr.\nSummer 2027 internship, onsite in Chicago 4 days a week." };
  const idx = indexPages([page], abbreviated, [], { ask: "what do data analysts make in chicago" });
  const unit = idx.pages[0].sentences.find((u) => /\$28/.test(u.text))!;
  // (review of #939: the posting's own title line, never the sentence before the field)
  assertNode.equal(unit.text, "Data Analyst Intern at Lakefront Analytics: Pay: $28/hr.");
  assertNode.ok(unit.quotable, "the pay unit can be quoted");
  const f = findSupport("Lakefront Analytics lists a data analyst intern role at $28 per hour.", idx);
  assertNode.ok(f && /\$28/.test(f.sentence), "a drafted pay line finds its unit");
  // A figure the page does not give still finds nothing; a field with no figure is left alone.
  assertNode.equal(findSupport("Lakefront Analytics lists a data analyst intern role at $35 per hour.", idx), null);
  // (re-review of #939) the place is not on the joined unit, so the Chicago claim finds no support of its own; the unit can still
  // stand as the posting's quote.
  assertNode.equal(findSupport("Lakefront Analytics lists a Chicago data analyst intern role at $28 per hour.", idx), null);
  const none = indexPages([{ ...page, text: "Lakefront Analytics is hiring a Data Analyst Intern in Chicago, IL.\nPay: not listed." }], abbreviated, []);
  assertNode.ok(!none.pages[0].sentences.some((u) => /Pay: not listed/.test(u.text) && /hiring/.test(u.text)));
});

Deno.test("SLOP-6/3: a research reply opens with what research found, not with a status line", () => {
  const pay = "Lakefront Analytics lists a Chicago data analyst intern role at $28 per hour.\nhttps://jobs.lakefront-analytics.example/careers/data-analyst-intern";
  assertNode.equal(researchFirst(`Nothing has been sent or applied to. ${pay}`, { found: true }), `${pay}\n\nNothing has been sent or applied to.`);
  assertNode.equal(researchFirst(`Nothing was sent or applied to.\n\nI searched for analyst roles (entry level) and found 0 postings.\n\n${pay}`, { found: true }),
    `${pay}\n\nNothing was sent or applied to. I searched for analyst roles (entry level) and found 0 postings.`);
  // A question or offer, or a bare link, opening the answer goes after it (at most one question, at the end).
  assertNode.equal(researchFirst(`Want me to search wider? ${pay}`, { found: true }), `${pay}\n\nWant me to search wider?`);
  assertNode.equal(researchFirst(`https://jobs.lakefront-analytics.example/careers/data-analyst-intern\nWant me to search those? Lakefront Analytics lists a Chicago data analyst intern role at $28 per hour.`, { found: true }),
    "Lakefront Analytics lists a Chicago data analyst intern role at $28 per hour.\n\nhttps://jobs.lakefront-analytics.example/careers/data-analyst-intern\nWant me to search those?");
  // Without a research answer, the search report is the answer and stays first; a reply of status lines alone is unchanged.
  assertNode.equal(researchFirst("I searched for analyst roles and found 0 postings. Nothing was sent.", { found: false }), "I searched for analyst roles and found 0 postings. Nothing was sent.");
  assertNode.equal(researchFirst("Nothing was sent.", { found: true }), "Nothing was sent.");
});

// ---------------------------------------------------------------------------------------------- review of #939 (fb1d40142)
const LAKE = { url: "https://jobs.lakefront-analytics.example/careers/data-analyst-intern", title: "Data Analyst Intern at Lakefront Analytics" };
Deno.test("SLOP-6 review 1 (D-007, D-024): a pay field is read with the posting's own title line only, never with the sentence before it", () => {
  const page = { ...LAKE, text: "Data Analyst Intern at Lakefront Analytics\nLakefront Analytics is hiring a Data Analyst Intern in Chicago, IL.\nThe team also hires Senior Data Analysts in New York.\nPay: $28/hr." };
  const idx = indexPages([page], abbreviated, [], { ask: "what do data analysts make" });
  const units = idx.pages[0].sentences.map((u) => u.text);
  assertNode.ok(!units.some((t) => /Senior Data Analysts/.test(t) && /\$28/.test(t)), units.join(" | "));
  const pay = idx.pages[0].sentences.find((u) => /\$28/.test(u.text))!;
  assertNode.equal(pay.text, "Data Analyst Intern at Lakefront Analytics: Pay: $28/hr.");
  assertNode.ok(pay.quotable);
  assertNode.equal(findSupport("Senior Data Analysts in New York earn $28 per hour.", idx), null);
  // No title line on the page: the field is not joined to anything.
  const bare = indexPages([{ ...page, text: "Lakefront Analytics is hiring a Data Analyst Intern in Chicago, IL.\nThe team also hires Senior Data Analysts in New York.\nPay: $28/hr." }], abbreviated, []);
  assertNode.ok(!bare.pages[0].sentences.some((u) => /\$28/.test(u.text) && u.text !== "Pay: $28/hr."), bare.pages[0].sentences.map((u) => u.text).join(" | "));
});

Deno.test("SLOP-6 review 1: a \"Pay range\" heading over a figure is read as the posting's pay field", () => {
  const page = { url: "https://careers.northlinehealth.example/jobs/data-analyst-remote", title: "Data Analyst at Northline Health",
    text: "Data Analyst at Northline Health\nNorthline Health is hiring a Data Analyst in Remote (US).\nPay range\n$85,000 - $95,000\nFully remote within the US." };
  const idx = indexPages([page], abbreviated, [], { ask: "what do remote data analysts make" });
  const pay = idx.pages[0].sentences.find((u) => /\$85,000/.test(u.text))!;
  assertNode.equal(pay.text, "Data Analyst at Northline Health: Pay range: $85,000 - $95,000");
  assertNode.ok(pay.quotable);
  assertNode.ok(findSupport("Northline Health's Data Analyst role pays $85,000 to $95,000.", idx), "a drafted pay line naming the posting finds it");
});

Deno.test("SLOP-6 review 2: a role the person never typed (the tool's input) is no role", async () => {
  const said = "tell me about brightwater bank before my interview";
  const r: any = await researchCompany({ company: "Brightwater Bank", role: "Financial Analyst", question: said, said, plan, deps: deps(ASSUMING), now: NOW, facts: [] });
  assertNode.equal(r.role, null, "the model's role is not the person's");
  assertNode.ok(!r.frame || !/role|analyst/i.test(r.frame.text), "so a reading that assumes it keeps only its company part");
  assertNode.equal(r.ask, "role");
  const named: any = await researchCompany({ company: "Brightwater Bank", role: "Financial Analyst", question: said, said: `${said}, it's for the financial analyst job`, plan, deps: deps(ASSUMING), now: NOW, facts: [] });
  assertNode.equal(named.role, "Financial Analyst");
});

Deno.test("SLOP-6 review 3: every way of stating the person's level, plans, fit or experience is caught when they gave none", () => {
  const none = { role: null, interview: false };
  for (const s of [
    "As a new grad, you'll want to lead with your SQL project.",
    "You'd start on the finance team building forecasts.",
    "You will work on dashboards for clinic managers.",
    "Since you're entry level, focus on Excel.",
    "As an intern there you'd use SQL from week one.",
    "Expect them to ask about your Tableau experience.",
    "You're a strong fit for their analytics team.",
    "Prep for the take-home since you have a final round next week.",
  ]) assertNode.equal(assumesPerson(s, none), true, s);
  for (const s of ["The internship program runs every summer.", "Brightwater Bank serves small businesses in New Jersey.", "Its analytics team builds reports for clinic managers."])
    assertNode.equal(assumesPerson(s, none), false, s);
});

Deno.test("SLOP-6 review 4: with no role named, the chat note never asks what someone in the role would work on", async () => {
  const said = "research brightwater bank for me";
  const r: any = await researchCompany({ company: "Brightwater Bank", role: null, question: said, said, plan, deps: deps(ASSUMING), now: NOW, facts: [] });
  assertNode.ok(!/in this role/.test(r.note), r.note);
});

Deno.test("SLOP-6 review 5: a negated interview is none; a sourced rewording stands; researchFirst keeps clarifications and moves nothing without an answer", async () => {
  assertNode.equal(saidInterview("I don't have an interview yet"), false);
  assertNode.equal(saidInterview("no interview scheduled, just curious"), false);
  assertNode.equal(saidInterview("I have a final round next week"), true);
  const said = "research brightwater bank for me";
  const r: any = await researchCompany({ company: "Brightwater Bank", role: null, question: said, said, plan, deps: deps(ASSUMING), now: NOW, facts: [] });
  // A model sentence the judge finds on the page stands though it is not a kept line word for word.
  const reworded = "The bank's finance team prepares its budgets, forecasts and monthly performance reports.";
  const out = await enforceCompanyReplySupported(`${reworded} [1]`, r, { judge: async (cs) => cs.map(() => "yes"), ask: said });
  assertNode.ok(out.includes("finance team prepares"), out);
  assertNode.equal(researchFirst("Did you mean Brightwater Bank in New Jersey? It serves small businesses [1].", { found: true }), "Did you mean Brightwater Bank in New Jersey? It serves small businesses [1].");
  assertNode.equal(researchFirst("Nothing was sent or applied to. I couldn't verify a pay figure.", { found: false }), "Nothing was sent or applied to. I couldn't verify a pay figure.");
});

// ---------------------------------------------------------------------------------------------- re-review of #939 (b9dff54cd)
import { FAIL_CLOSED } from "../../supabase/functions/_shared/agent/research/market.ts";
import { roleSaid } from "../../supabase/functions/_shared/agent/research/company.ts";

Deno.test("SLOP-6 re-review 1: on the production path (support check on), only a judged or kept-line sentence is backed", async () => {
  assertNode.equal(FAIL_CLOSED.support, true, "this test runs the path production runs");
  const said = "research brightwater bank for me";
  const r: any = await researchCompany({ company: "Brightwater Bank", role: null, question: said, said, plan, deps: deps(ASSUMING), now: NOW, facts: [] });
  // Never put to the judge (a could-not-confirm sentence): a role reference in it is not backed by anything.
  const unjudged = await enforceCompanyReplySupported(`${BUSINESS[0].text} [1] I couldn't verify what the analyst role pays.`, r, { judge: testSupportJudge, ask: said });
  assertNode.ok(!/analyst role/.test(unjudged), unjudged);
  // Refused by the judge: gone.
  const refused = await enforceCompanyReplySupported(`${BUSINESS[0].text} [1] The analyst role sits in the finance team [1].`, r, { judge: async (cs) => cs.map(() => "no"), ask: said });
  assertNode.ok(!/analyst role/.test(refused), refused);
  // Judged and found on the page: the page's (review 4: a real assertion, on a page that states it).
  const page = "Brightwater Bank is a regional bank serving small businesses and households in New York and New Jersey. The internship program runs every summer. Its finance team prepares the bank's budgets, forecasts and monthly performance reports.";
  const rp: any = await researchCompany({ company: "Brightwater Bank", role: null, question: said, said, plan, now: NOW, facts: [],
    deps: pageDeps(page, "Brightwater Bank is a regional bank.", [...BUSINESS, { text: "The internship program runs every summer.", quote: "The internship program runs every summer.", url: ABOUT }]) });
  // (in chat a judged sentence also says what a kept line citing its source says: here, the program line, judged as the page's own)
  const judged = await enforceCompanyReplySupported(`${BUSINESS[0].text} [1] The internship program runs every summer [1].`, rp, { judge: async (cs) => cs.map(() => "yes"), ask: said });
  assertNode.ok(/internship program runs every summer/.test(judged), judged);
});

Deno.test("SLOP-6 re-review 2: on a page with several roles, a pay field joins only the role title directly above it", () => {
  const two = { url: "https://jobs.lakefront-analytics.example/openings", title: "Analyst and Senior Analyst openings at Lakefront",
    text: "Analyst and Senior Analyst openings at Lakefront\nLakefront Analytics is hiring analysts in Chicago, IL.\nPay: $28/hr." };
  const a = indexPages([two], abbreviated, []);
  assertNode.ok(!a.pages[0].sentences.some((u) => /\$28/.test(u.text) && /Senior/.test(u.text)), a.pages[0].sentences.map((u) => u.text).join(" | "));
  assertNode.equal(findSupport("Senior Analysts at Lakefront earn $28 per hour.", a), null);
  const list = { url: "https://jobs.lakefront-analytics.example/careers", title: "Careers at Lakefront",
    text: "Careers at Lakefront\nData Analyst\nPay: $28/hr.\nSenior Data Analyst\nPay: $45/hr." };
  const b = indexPages([list], abbreviated, []);
  const texts = b.pages[0].sentences.map((u) => u.text);
  assertNode.ok(texts.includes("Data Analyst: Pay: $28/hr.") && texts.includes("Senior Data Analyst: Pay: $45/hr."), texts.join(" | "));
  assertNode.ok(!texts.some((t) => /Senior/.test(t) && /\$28/.test(t)) && !texts.some((t) => /Careers at Lakefront/.test(t) && /\$/.test(t)), texts.join(" | "));
});

Deno.test("SLOP-6 re-review 3 and 5: research tips stand; statements of the person's role, level, plans, fit or experience go", () => {
  const none = { role: null, interview: false };
  for (const s of ["You'll find their 10-K on the SEC site.", "You could check Glassdoor for reviews.", "If you apply, the posting says interviews have three steps."])
    assertNode.equal(assumesPerson(s, none), false, s);
  for (const s of ["New grads like you usually start in reporting.", "Candidates at your stage should bring a portfolio.",
    "The hiring manager will want to hear about dashboards you've built.", "Lead with the forecasting project you did.",
    "You'd start on the finance team building forecasts.", "You will work on dashboards for clinic managers.", "As an intern there you'd use SQL from week one."])
    assertNode.equal(assumesPerson(s, none), true, s);
});

Deno.test("SLOP-6 re-review 4: the role is the person's only as one phrase they did not negate", () => {
  assertNode.equal(roleSaid("Data Analyst", "is there data on their culture? i'm an analyst at heart"), false);
  assertNode.equal(roleSaid("Financial Analyst", "i'm not a financial analyst"), false);
  assertNode.equal(roleSaid("Financial Analyst", "it's for the financial analyst job"), true);
  assertNode.equal(roleSaid("data analyst intern", "What's Stripe like to work for as a data analyst intern?"), true);
  assertNode.equal(roleSaid("Data analyst internship", "Data analyst internship."), true);
});

Deno.test("SLOP-6 re-review 5: an interview is read in its own clause; 'Do you mean' stays first", () => {
  assertNode.equal(saidInterview("not sure what to expect at my interview thursday"), true);
  assertNode.equal(saidInterview("my friend has an interview there, I don't"), false);
  assertNode.equal(saidInterview("I don't have an interview yet"), false);
  assertNode.equal(researchFirst("Do you mean Brightwater Bank in New Jersey? It serves small businesses [1].", { found: true }), "Do you mean Brightwater Bank in New Jersey? It serves small businesses [1].");
});

// ---------------------------------------------------------------------------------------------- architect ruling on #939: the reading
Deno.test("SLOP-6 ruling: a reading is kept as its company-only part, labelled with its source; with none, one line says so", async () => {
  const said = "research brightwater bank for me";
  const r: any = await researchCompany({ company: "Brightwater Bank", role: null, question: said, said, plan, deps: deps(ASSUMING), now: NOW, facts: [] });
  const reply = await enforceCompanyReplySupported(`${BUSINESS[0].text} [1]`, r, { judge: testSupportJudge, ask: said });
  const line = reply.split("\n").find((l) => /^My interpretation, not a sourced fact:/.test(l)) ?? "";
  assertNode.ok(/regional bank/.test(line) && /\[1\]/.test(line) && !/role|analyst/i.test(line), reply);
  assertNode.ok(!/none beyond the page facts/.test(reply));
  // A reading that is all about the person leaves nothing of the company: no reading is made up; one line says there is none.
  const all: any = await researchCompany({ company: "Brightwater Bank", role: null, question: said, said, plan, deps: deps("You'd start on the finance team building forecasts, since you're entry level."), now: NOW, facts: [] });
  assertNode.equal(all.frame ?? null, null);
  const none = await enforceCompanyReplySupported(`${BUSINESS[0].text} [1]`, all, { judge: testSupportJudge, ask: said });
  assertNode.ok(none.includes("My interpretation, not a sourced fact: none beyond the page facts above."), none);
  assertNode.ok(!/finance team building|entry level/.test(none), none);
});

// ---------------------------------------------------------------------------------------------- review 4 of #939 (fdc8cd4cc)
import { textOf, validateKind } from "../../supabase/functions/_shared/file_kinds.ts";
// One page, read as production reads it (the research search and reader stand-ins return it), with a fixed draft.
function pageDeps(text: string, frame: string, business: unknown[] = BUSINESS): MarketDeps {
  const p = { url: ABOUT, title: "About Brightwater Bank", text };
  return {
    search: { id: "t", needsKey: false, search: async () => ({ hits: [{ url: p.url, title: p.title, provider: "t", foundAt: NOW }], notes: [], provider: "t" }) },
    read: async () => ({ verified: [{ url: p.url, requested: p.url, status: 200, title: p.title, text: p.text, fetchedAt: NOW }], rejected: [] }),
    draft: async () => JSON.stringify({ title: "Brightwater Bank", frame: { text: frame, urls: [ABOUT] }, business, unknowns: [] }),
    publish: null, judge: testSupportJudge,
  } as unknown as MarketDeps;
}
const ABOUT_TEXT = "Brightwater Bank is a regional bank serving small businesses and households in New York and New Jersey. Brightwater Bank is a stable regional bank. Its telehealth unit is growing fast. Its finance team prepares the bank's budgets, forecasts and monthly performance reports. Quarry is not hiring broadly and growth is slow. The analyst team is small.";
const readingOf = async (frame: string, text = ABOUT_TEXT) => (await researchCompany({ company: "Brightwater Bank", role: null, question: "research brightwater bank for me", said: "research brightwater bank for me", plan, deps: pageDeps(text, frame), now: NOW, facts: [] }) as any).frame?.text ?? null;

Deno.test("SLOP-6 review 4/1: a salvaged reading never loses a caveat or a negation; company clauses after the cut stay", async () => {
  assertNode.equal(await readingOf("Brightwater Bank is a stable regional bank, but its recent layoffs hit the finance team you'd join."), null);
  assertNode.equal(await readingOf("Brightwater Bank is growing fast in telehealth, but not in the clinics where you'd be placed."), null);
  const q = await readingOf("Quarry is not hiring broadly, since you'd join a frozen team, and growth is slow.");
  assertNode.ok(q && /not hiring broadly/.test(q) && /growth is slow/.test(q) && !/you/.test(q), String(q));
});

Deno.test("SLOP-6 review 4/2: any 'you'll / you'd + verb' about life at the company is an assumption; tips stand", async () => {
  const none = { role: null, interview: false };
  assertNode.equal(assumesPerson("The bank is profitable; however you'll be in a cost-cutting unit.", none), true);
  assertNode.equal(assumesPerson("Lakefront pays interns hourly - you'd earn $28/hr there.", none), true);
  // (review 5: "want to / need to / should" + a tip verb is a tip too)
  for (const s of ["You'll find their 10-K on the SEC site.", "You'd see the pay range on the posting.", "You will want to check the about page."]) assertNode.equal(assumesPerson(s, none), false, s);
  assertNode.equal(await readingOf("The bank is profitable; however you'll be in a cost-cutting unit."), null);
});

Deno.test("SLOP-6 review 4/3: 'so you'd own reporting' keeps only the company clause, and only when the page backs it", async () => {
  assertNode.equal(await readingOf("The analyst team is small, so you'd own reporting."), "The analyst team is small.");
  assertNode.equal(await readingOf("The analyst team is small, so you'd own reporting.", "Brightwater Bank is a regional bank serving small businesses and households in New York and New Jersey."), null);
});

Deno.test("SLOP-6 review 4/4: the File brief says there is no reading beyond the page facts when none survives", () => {
  const d = { variant: "company", title: "Brightwater Bank interview brief", company: "Brightwater Bank", business: [{ text: BUSINESS[0].text, cite: [1] }, { text: BUSINESS[1].text, cite: [1] }, { text: "Brightwater Bank is a stable regional bank.", cite: [1] }],
    developments: [], competitors: [], role_asks: [], questions: [], unknowns: ["How the bank makes money is not in these pages."],
    sources: [{ url: ABOUT, title: "About Brightwater Bank", fetched_at: new Date(NOW).toISOString(), by: "company" }], project: { ties: [], missing: "No confirmed facts about your projects yet." }, five: [{ label: "Your example", text: "Not confirmed yet." }] };
  const v: any = validateKind("research_brief", d, { now: NOW });
  assertNode.ok(v.ok, JSON.stringify(v));
  const rec = { id: "f", userId: "u1", kind: "research_brief", data: v.data, state: {}, tag: null, created_at: NOW, expires_at: NOW + 3600_000, revoked_at: null } as any;
  assertNode.ok(/Interpretation: None beyond the page facts above\./.test(textOf(rec, { now: NOW })), textOf(rec, { now: NOW }));
});

Deno.test("SLOP-6 review 4/5: a first-person interview wins over someone else's", () => {
  assertNode.equal(saidInterview("my friend referred me and I have an interview friday"), true);
  assertNode.equal(saidInterview("my friend has an interview there, I don't"), false);
});

// ---------------------------------------------------------------------------------------------- review 5 of #939 (46dd417aa)
Deno.test("SLOP-6 review 5/1: could, might, may and 'can expect to' + a verb are assumptions too, with the same tip exemption", () => {
  const none = { role: null, interview: false };
  for (const s of ["You could earn $28/hr there.", "You might be placed in the reporting team.", "You can expect to start in reporting.", "You may join the finance team."])
    assertNode.equal(assumesPerson(s, none), true, s);
  for (const s of ["You could check Glassdoor for reviews.", "You may want to read their 10-K."]) assertNode.equal(assumesPerson(s, none), false, s);
});

Deno.test("SLOP-6 review 5/2: want to / need to / should + a tip verb stands", () => {
  const none = { role: null, interview: false };
  for (const s of ["You'll want to read their latest annual report.", "You'll need to apply through their careers site.", "You will want to check the about page.", "You should visit their newsroom."])
    assertNode.equal(assumesPerson(s, none), false, s);
  assertNode.equal(assumesPerson("You'll want to lead with your SQL project.", none), true);
});

Deno.test("SLOP-6 review 5/3: a dropped sentence after the first takes the whole reading", async () => {
  assertNode.equal(await readingOf("Quarry looks healthy. Still, you'd join a frozen team.", `${ABOUT_TEXT} Quarry looks healthy.`), null);
  // a single sentence still keeps its company clauses
  assertNode.ok(/growth is slow/.test(String(await readingOf("Quarry is not hiring broadly, since you'd join a frozen team, and growth is slow."))));
});

// ---------------------------------------------------------------------------------------------- review 6 of #939 (181cf6909)
Deno.test("SLOP-6 review 6: bare 'you can' and 'you should' + a non-tip verb are assumptions; their tips stand", () => {
  const none = { role: null, interview: false };
  for (const s of ["You can start in reporting.", "You can earn $28/hr.", "You should expect to start in reporting.", "You should lead with your SQL project."])
    assertNode.equal(assumesPerson(s, none), true, s);
  for (const s of ["You can find their 10-K on the SEC site.", "You should visit their newsroom.", "You should read their latest annual report."])
    assertNode.equal(assumesPerson(s, none), false, s);
});
