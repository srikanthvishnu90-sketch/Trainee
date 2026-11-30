// deno-lint-ignore-file require-await
// The slop battery's research world: an in-memory web for its fictional employers (the item's world postings, gen.ts POSTINGS),
// so research_market and research_company run in the battery as production runs them (D-047 CAREER_RESEARCH_REPLY, D-060 web
// research), with no network.
//
// What is a fixture and what is production code:
//   - fixtureWeb(postings).fetch (brain.ts passes the battery world, gen.ts POSTINGS): the pages, on the postings' own made-up hosts (*.example). Every other URL is a 404, so the free
//     first-party sources (SEC, BLS, Wikipedia, ...) find nothing, as they would for companies that do not exist.
//   - fixtureWeb(postings).search: stands in for the gateway's Claude web search (model_gateway.ts webSearch, the one network call):
//     results and the passages it quotes, picked by the words of the turn's own queries. A query that names no fixture company
//     (and, for pay, no role on the board) finds nothing, so research on an unknown or misspelled company still has no source.
//   - Everything else is production code, wired in brain.ts as handler-career.ts wires it: claudeWebProvider + withWebSearch (with
//     the free provider) for search, freeReader (DNS check, robots, never-list) for reading, the eval's model for drafting, the
//     File service for the brief, and research/market.ts and company.ts deciding what is kept and shown. No reply is touched here.
//
// Content: each posting page restates its posting (title, place, pay as listed, description). Each company page is short,
// invented for this fictional world, and states only what an employer's own about page would; no real company is described.
import type { WebSearchResult } from "../../supabase/functions/_shared/model_gateway.ts";
import { US_CITIES } from "../../supabase/functions/_shared/posting_place.ts";

export type WorldPosting = { company: string; title: string; location: string; pay?: string | null; url: string; description?: string };
type Page = { url: string; title: string; body: string[]; words: string[]; posting: boolean };
export interface FixtureWeb { pages: Page[]; fetch: typeof fetch; search: (query: string) => Promise<WebSearchResult> }

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const wordsOf = (s: string) => String(s).toLowerCase().replace(/&/g, " and ").split(/[^a-z0-9]+/).filter((w) => w.length > 1);
const COMPANY_STOP = new Set(["and", "the", "labs", "lab", "systems", "media", "games", "energy", "bank", "health", "analytics", "civic", "robotics"]);
// A company's own words ("northline", "harbor", "finch"): what a query must name to find its pages.
const nameWords = (company: string) => wordsOf(company).filter((w) => !COMPANY_STOP.has(w));

const ABOUT: Record<string, string[]> = {
  "Northline Health": [
    "Northline Health runs outpatient clinics and a telehealth service for patients across the Midwest.",
    "Its analytics team builds the reports clinic managers use to track wait times, no-show rates and staffing.",
    "Interviews for analyst roles have three steps: a recruiter call, a take-home SQL exercise, and a panel with the analytics team.",
  ],
  "Harbor & Finch": [
    "Harbor & Finch makes inventory and pricing software for independent retailers.",
    "The company was founded in 2015 and is headquartered in Seattle.",
    "Every Harbor & Finch opening is posted on harborfinch.example/jobs, and the company never asks candidates to pay for equipment or training.",
    "Recruiters email only from harborfinch.example addresses.",
  ],
  "Brightwater Bank": [
    "Brightwater Bank is a regional bank serving small businesses and households in New York and New Jersey.",
    "Its finance team prepares the bank's budgets, forecasts and monthly performance reports.",
    "Analyst interviews include a modeling exercise in Excel and a conversation with a finance manager.",
  ],
  "Lakefront Analytics": [
    "Lakefront Analytics is a Chicago consulting firm that builds dashboards and forecasts for retail and logistics clients.",
    "Interns join client teams and work in SQL and Excel from the first week.",
  ],
  "Quarry Systems": [
    "Quarry Systems builds data pipelines for manufacturers, moving machine and order data into one warehouse.",
    "Its engineering teams work in Python, SQL and Airflow.",
  ],
  "Saltmarsh Games": [
    "Saltmarsh Games makes mobile puzzle games.",
    "Its player analytics team studies how players progress and where they stop playing, in SQL and Looker.",
  ],
};

// The fixture hosts resolve to a documentation address (TEST-NET-3), so the production reader's DNS check passes them.
export const fixtureResolver = async () => ["203.0.113.10"];

// The turn's queries, as claudeWebProvider writes them (research_web.ts webQueryText): "Search the web for: (1) a (2) b. Quote ...".
function queriesOf(text: string): string[] {
  const m = /Search the web for:\s*([\s\S]*?)\.\s*Quote the passages/.exec(text);
  return (m ? m[1] : text).split(/\(\d\)\s*/).map((q) => q.trim()).filter(Boolean);
}
// Pay is read from pay words or a money amount ("$30", "95k", "85,000"); roles are the words of the pages' own titles, and a
// place the query names (a US city in production's place list, or remote) must be the posting's.
const PAY = new Set(["pay", "paid", "salary", "salaries", "wage", "wages", "earn", "earns", "earning", "earnings", "compensation", "income", "hourly"]);
const MONEY = /^\$?\d[\d,]*(?:\.\d+)?k?$/;
const TITLE_STOP = new Set(["at", "of", "the", "and", "a", "an", "about", "us", "games"]);
const placesIn = (q: string) => {
  const t = ` ${wordsOf(q).join(" ")} `;
  return [...US_CITIES].filter((c) => t.includes(` ${c} `)).concat(/ remote /.test(t) ? ["remote"] : []);
};
// A page is found when a query names its company, or (a posting page) when a pay query names role words its title has, and every
// place the query names is the posting's.
export function fixtureHits(pages: Page[], text: string): Page[] {
  const roleWords = new Set(pages.filter((p) => p.posting).flatMap((p) => wordsOf(p.title.split(" at ")[0])).filter((w) => !TITLE_STOP.has(w)));
  const scored = new Map<string, number>();
  for (const q of queriesOf(text)) {
    const w = new Set(wordsOf(q).flatMap((x) => x.length > 3 && x.endsWith("s") ? [x, x.slice(0, -1)] : [x]));
    const pay = [...w].some((x) => PAY.has(x)) || String(q).split(/\s+/).some((x) => MONEY.test(x.replace(/[^\d$,.k]/gi, "")) && /\d/.test(x));
    const role = [...w].filter((x) => roleWords.has(x)), places = placesIn(q);
    for (const p of pages) {
      const named = nameWords(p.title.replace(/^About /, "").split(" at ").pop()!).filter((x) => w.has(x)).length;
      const loc = ` ${wordsOf(p.title + " " + p.body[0]).join(" ")} `;
      const roleHit = p.posting && pay && role.length > 0 && role.every((x) => p.words.includes(x)) && places.every((c) => loc.includes(` ${c} `));
      const score = named * 10 + (roleHit ? 3 : 0);
      if (score > 0) scored.set(p.url, Math.max(scored.get(p.url) ?? 0, score));
    }
  }
  return pages.filter((p) => scored.has(p.url)).sort((a, b) => scored.get(b.url)! - scored.get(a.url)!).slice(0, 6);
}

// The web for one item's world: its postings' pages, and an about page for each fixture company with a posting there.
export function fixtureWeb(postings: WorldPosting[]): FixtureWeb {
  const pages: Page[] = [];
  const https = (p: WorldPosting) => /^https:\/\//.test(String(p.url ?? ""));
  for (const p of postings.filter(https)) {
    pages.push({ url: p.url, title: `${p.title} at ${p.company}`, posting: true, words: [...nameWords(p.company), ...wordsOf(p.title), ...wordsOf(p.location)],
      body: [`${p.company} is hiring a ${p.title} in ${p.location}.`, p.pay ? `Pay: ${p.pay}.` : "Pay: not listed.", String(p.description ?? "")].filter(Boolean) });
  }
  for (const [company, body] of Object.entries(ABOUT)) {
    const posting = postings.filter(https).find((p) => p.company === company);
    if (posting) pages.push({ url: `${new URL(posting.url).origin}/about`, title: `About ${company}`, posting: false, words: nameWords(company), body });
  }
  const fetchPage = (async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input).replace(/\/$/, "");
    const p = pages.find((x) => x.url === url);
    if (!p) return new Response("not found", { status: 404, headers: { "content-type": "text/html" } });
    return new Response(`<!doctype html><html><head><title>${esc(p.title)}</title></head><body>${p.body.map((b) => `<p>${esc(b)}</p>`).join("")}</body></html>`,
      { headers: { "content-type": "text/html; charset=utf-8" } });
  }) as typeof fetch;
  const search = async (query: string): Promise<WebSearchResult> => {
    const hits = fixtureHits(pages, query);
    return { available: true, query, results: hits.map((p) => ({ url: p.url, title: p.title, page_age: null })),
      citations: hits.map((p) => ({ url: p.url, title: p.title, cited_text: p.body.slice(0, 2).join(" ") })),
      answer: "", searches: 1, errors: [], cost_usd: 0, usage: null, stop_reason: "end_turn", shape: [] };
  };
  return { pages, fetch: fetchPage, search };
}
