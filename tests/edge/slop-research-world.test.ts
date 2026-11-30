// SLOP-4 (slop battery: company_research 0/12, salary_research 1/11). Production answers research with CAREER_RESEARCH_REPLY and
// web research on (D-047, D-060); the battery's harness passed no research deps and blocks all network, so every research ask
// had no source. The harness now passes production's deps over an in-memory web for the battery's fictional employers
// (evals/slop/research_web.ts). Here: that web, through the production search (claudeWebProvider + withWebSearch + the free
// provider), the production reader (freeReader) and research_company (company.ts), gives sourced lines for a fixture company
// and nothing for an unknown or misspelled one; a pay query finds the postings in that place, with their pay as listed.
// No model (the draft is a fixed JSON; the support judge is tests/architect/support-test-judge.ts), no network.
//   deno test -A --no-check tests/edge/slop-research-world.test.ts
import assertNode from "node:assert/strict";
import { fixtureResolver, fixtureWeb } from "../../evals/slop/research_web.ts";
import { claudeWebProvider, memoryWebCache, withWebSearch } from "../../supabase/functions/_shared/research_web.ts";
import { freeReader, freeResearchFor } from "../../supabase/functions/_shared/research_free_sources.ts";
import { researchCompany } from "../../supabase/functions/_shared/agent/research/company.ts";
import type { MarketDeps } from "../../supabase/functions/_shared/agent/research/market.ts";
import { testSupportJudge } from "../architect/support-test-judge.ts";

const NOW = Date.UTC(2026, 9, 19, 15);
const WORLD = [
  { company: "Lakefront Analytics", title: "Data Analyst Intern", location: "Chicago, IL", pay: "$28/hr", url: "https://jobs.lakefront-analytics.example/careers/data-analyst-intern", description: "Summer 2027 internship, onsite in Chicago 4 days a week." },
  { company: "Northline Health", title: "Data Analyst", location: "Remote (US)", pay: "$85,000 - $95,000", url: "https://careers.northlinehealth.example/jobs/data-analyst-remote", description: "Fully remote within the US. 0-2 years of experience. SQL, Tableau." },
  { company: "Harbor & Finch", title: "Product Analyst", location: "Seattle, WA", pay: "$110,000 - $125,000", url: "https://harborfinch.example/jobs/product-analyst", description: "Hybrid in Seattle, 3 days onsite." },
];
const env = { get: (_: string) => undefined };
function deps(drafted: string[]): { deps: MarketDeps; web: ReturnType<typeof fixtureWeb> } {
  const web = fixtureWeb(WORLD);
  return { web, deps: {
    search: withWebSearch(claudeWebProvider({ search: web.search, now: () => NOW, cache: memoryWebCache() }), freeResearchFor(env, web.fetch, () => NOW).search),
    read: freeReader({ fetch: web.fetch, resolver: fixtureResolver, now: () => NOW }),
    // The model's draft, fixed: one line quoting the about page, one line the pages never state.
    draft: async (p) => { drafted.push(p.system); return JSON.stringify({ title: "Northline Health interview brief", business: [
      { text: "Northline Health runs outpatient clinics and a telehealth service for patients across the Midwest.", quote: "Northline Health runs outpatient clinics and a telehealth service for patients across the Midwest.", url: "https://careers.northlinehealth.example/about" },
      { text: "Northline Health has 12,000 employees.", quote: "Northline Health has 12,000 employees.", url: "https://careers.northlinehealth.example/about" },
    ] }); },
    publish: null, layout: "messages",
    judge: testSupportJudge, // the architect's word-level support judge (production: the model, research/support.ts)
  } };
}
const plan = (company: string) => ({ queries: [`${company} company overview`], companies: [company], sites: [] });

Deno.test("SLOP-4: a fixture company's research is read from its own pages through the production search and reader", async () => {
  const drafted: string[] = [];
  const { deps: d } = deps(drafted);
  const r: any = await researchCompany({ company: "Northline Health", role: null, question: "tell me about northline health before my interview", focus: "all", format: "inline", audience: null, now: NOW, deps: d, facts: [], plan: plan("Northline Health") });
  assertNode.equal(r.status, "ok", JSON.stringify(r).slice(0, 600));
  const urls = (r.sources ?? []).map((s: any) => s.url);
  assertNode.ok(urls.includes("https://careers.northlinehealth.example/about"), urls.join(" "));
  const text = JSON.stringify(r);
  assertNode.ok(text.includes("outpatient clinics"), "the sourced line is kept");
  assertNode.ok(!text.includes("12,000"), "a line no page states is dropped by company.ts, not by the fixture");
  assertNode.ok(drafted.length >= 1, "the draft is the model's (here fixed), from the pages read");
});

Deno.test("SLOP-4: an unknown or misspelled company finds no source in the fixture web (no special case for the reply)", async () => {
  const { web } = deps([]);
  for (const q of ["Brightawter Bank company overview", "Acme Corp interview process", "data analyst"]) {
    const r = await web.search(`Search the web for: (1) ${q}. Quote the passages that answer it.`);
    assertNode.equal(r.available && r.results.length, 0, q);
  }
});

Deno.test("SLOP-4: a pay query finds the postings for that role and place, with pay as each posting lists it", async () => {
  const { web } = deps([]);
  const r: any = await web.search("Search the web for: (1) data analyst salary chicago. Quote the passages that answer it.");
  const urls = r.results.map((x: any) => x.url);
  assertNode.deepEqual(urls, ["https://jobs.lakefront-analytics.example/careers/data-analyst-intern"]);
  assertNode.ok(r.citations[0].cited_text.includes("Pay: $28/hr."));
  const remote: any = await web.search("Search the web for: (1) remote data analyst salary. Quote the passages that answer it.");
  assertNode.deepEqual(remote.results.map((x: any) => x.url), ["https://careers.northlinehealth.example/jobs/data-analyst-remote"]);
  const page = await (await web.fetch("https://careers.northlinehealth.example/jobs/data-analyst-remote")).text();
  assertNode.ok(page.includes("Pay: $85,000 - $95,000."));
});

Deno.test("SLOP-4 review: pay is read from pay words and money amounts, not from battery wording; roles and places come from the pages", async () => {
  const { web } = deps([]);
  const q = (x: string) => web.search(`Search the web for: (1) ${x}. Quote the passages that answer it.`) as Promise<any>;
  // a general pay word or a money amount finds the posting for that role and place
  for (const x of ["data analyst compensation chicago", "data analyst hourly wage chicago", "is $30 an hour fair for a data analyst intern in chicago"]) {
    assertNode.deepEqual((await q(x)).results.map((r: any) => r.url), ["https://jobs.lakefront-analytics.example/careers/data-analyst-intern"], x);
  }
  // words that are not about pay find nothing without a company name
  for (const x of ["normal data analyst chicago", "good data analyst chicago", "data analyst chicago"]) assertNode.equal((await q(x)).results.length, 0, x);
  // a role or place no page names finds nothing
  for (const x of ["nurse salary chicago", "data analyst salary boston"]) assertNode.equal((await q(x)).results.length, 0, x);
});
