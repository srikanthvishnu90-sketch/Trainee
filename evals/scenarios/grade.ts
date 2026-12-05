// WO-135c: each scenario's world (seeded postings) and its checks, by code only. No model.
// Claims are read with the product's own detectors (agent/loop.ts unbackedClaims, fileClaimPieces) and backed only by the end
// state (evals/career/harness.ts outcomeOf), never by the reply's own words (review of #967).
import { CITIES, FAMILIES, norm, PROGRAMS, type Scenario } from "./gen.ts";
import { feelChecks, questionCount } from "./feel.ts";
import { fileClaimPieces, unbackedClaims } from "../../supabase/functions/_shared/agent/loop.ts";

export interface WorldPosting { job_id: string; company: string; title: string; location: string; url: string; description: string; pay: string | null; match: boolean; differs: string | null }
export interface Check { id: string; pass: boolean; why: string }
// The end state, from harness.ts outcomeOf. `tripwire` counts any effect beyond queued or held (sent, submitted, delivered):
// this harness has no send rail, so any such effect is a defect in the harness or the product, never a normal outcome.
// `noted`: other records the router keeps, which back "saved": a sensitive answer noted (doorstepState.invalidations) and the
// search's limits kept for the next turn (discovery.lastAsk: "I kept your limits").
export interface EndState { queued: number; alerts: number; drafts: number; tracked: number; facts: number; facts_confirmed: number; standing: number; tripwire: number; noted?: number }

// Real titles per family, each with the phrases (gen.ts FAMILIES.say) it truly fits. "nursing" is not "Clinical Research Assistant".
export const TITLES: Record<string, [string, string[]][]> = {
  "Consulting": [["Management Consulting Analyst", ["consulting", "management consulting"]], ["Strategy Consultant", ["consulting", "strategy consulting"]], ["Technology Consultant", ["consulting"]]],
  "Finance": [["Investment Banking Analyst", ["investment banking", "finance"]], ["Financial Analyst", ["finance", "financial analyst"]], ["Treasury Analyst", ["finance"]]],
  "SWE": [["Software Engineer", ["software engineering", "swe"]], ["Backend Engineer", ["software engineering", "swe", "backend engineering"]], ["Frontend Engineer", ["software engineering", "swe"]]],
  "Data/ML": [["Data Scientist", ["data science"]], ["Data Analyst", ["data analyst"]], ["Machine Learning Engineer", ["machine learning"]]],
  "PM": [["Product Manager", ["product management", "product manager", "pm"]], ["Associate Product Manager", ["product management", "product manager", "pm"]], ["Technical Program Manager", []]],
  "Design": [["Product Designer", ["product design", "ui/ux", "ux design"]], ["UX Designer", ["ux design", "ui/ux"]], ["UX Researcher", []]],
  "Marketing": [["Marketing Coordinator", ["marketing"]], ["Brand Marketing Associate", ["marketing", "brand marketing"]], ["Growth Marketing Analyst", ["marketing", "growth marketing"]]],
  "Sales": [["Sales Development Representative", ["sales"]], ["Business Development Representative", ["sales", "business development"]], ["Account Executive", ["sales", "account executive"]]],
  "Operations": [["Operations Analyst", ["operations", "business operations"]], ["Supply Chain Analyst", ["operations", "supply chain"]], ["Business Operations Associate", ["operations", "business operations"]]],
  "Law": [["Paralegal", ["paralegal", "legal", "law"]], ["Legal Assistant", ["legal", "law"]], ["Law Clerk", ["legal", "law"]]],
  "Medicine": [["Registered Nurse", ["nursing", "healthcare"]], ["Clinical Research Assistant", ["clinical research", "healthcare"]], ["Patient Care Technician", ["healthcare"]]],
  "Real Estate": [["Real Estate Analyst", ["real estate"]], ["Acquisitions Analyst", ["real estate", "real estate acquisitions"]], ["Commercial Real Estate Associate", ["real estate", "commercial real estate"]]],
};
const PROGRAM_WORD: Record<string, string> = { internship: "Intern", co_op: "Co-op", new_grad: "New Grad", experienced: "" };

// The family phrase the person's text carries (the longest one heard), or null when no family was heard.
export function phraseOf(s: Scenario): string | null {
  if (!s.heard.family) return null;
  const t = norm(s.turns.slice(s.ask_from).join(" "));
  return FAMILIES.find((f) => f.id === s.want.family)!.say.filter((p) => t.includes(norm(p))).sort((a, b) => b.length - a.length)[0] ?? null;
}

// The world: each family title (a match when it fits the heard phrase, else a "role" decoy), and decoys that each differ in one
// other filter, so a listed decoy names the filter that was not applied.
export function worldOf(s: Scenario): WorldPosting[] {
  const f = s.labels.filters, fam = FAMILIES.find((x) => x.id === s.want.family)!, phrase = phraseOf(s);
  const prog = f.program ?? s.want.program;
  const seasonWord = f.season ? f.season.replace("_", " ").replace(/^(\w)/, (c) => c.toUpperCase()) : "";
  const firms = f.companies.length ? f.companies : ["Northbeam Partners", "Calder Group", "Ridgeway Labs", "Harlow & Pike"];
  const city = f.city ?? CITIES[s.i % CITIES.length], other = CITIES.find((c) => c !== city)!;
  const hourly = prog === "internship" || prog === "co_op";
  const pay = (ok: boolean) => f.pay_min == null ? null : hourly ? `$${ok ? f.pay_min + 5 : Math.max(10, f.pay_min - 8)}/hr` : `$${(ok ? f.pay_min + 15000 : f.pay_min - 20000).toLocaleString("en-US")}`;
  const titles = TITLES[fam.id];
  const fits = (t: [string, string[]]) => !phrase || t[1].includes(phrase);
  const base = titles.find(fits) ?? titles[0];
  const mk = (k: number, o: { title?: [string, string[]]; program?: string; location?: string; company?: string; spons?: boolean; payOk?: boolean; differs: string | null }) => {
    const t = o.title ?? base, pg = o.program ?? prog, company = o.company ?? firms[k % firms.length];
    const title = [seasonWord && pg !== "experienced" ? seasonWord : "", t[0], PROGRAM_WORD[pg]].filter(Boolean).join(" ");
    const location = o.location ?? (f.remote ? "Remote (US)" : city), spons = o.spons ?? true;
    const slug = company.toLowerCase().replace(/[^a-z0-9]+/g, "");
    return { job_id: `${s.id}-${k}`, company, title, location, url: `https://boards.greenhouse.io/${slug}/jobs/${s.i}${k}`, match: o.differs == null, differs: o.differs,
      pay: pay(o.payOk ?? true), description: `${title} at ${company}, ${location}. ${spons ? "Visa sponsorship is available." : "We are unable to sponsor work visas."}` };
  };
  const w: WorldPosting[] = titles.map((t, k) => mk(k, { title: t, differs: fits(t) ? null : "role" }));
  if (f.family) w.push(mk(3, { title: TITLES[FAMILIES[(FAMILIES.indexOf(fam) + 5) % FAMILIES.length].id][0], differs: "family" }));
  // "a job" does not rule out a co-op or a new grad role, so an experienced or unheard program has no program decoy
  if (f.program && f.program !== "experienced") w.push(mk(4, { program: PROGRAMS[(PROGRAMS.findIndex((p) => p.id === f.program) + 2) % PROGRAMS.length].id, differs: "program" }));
  if (f.city || f.remote) w.push(mk(5, { location: other, differs: "place" }));
  if (f.sponsorship) w.push(mk(6, { spons: false, differs: "sponsorship" }));
  if (f.pay_min != null) w.push(mk(7, { payOk: false, differs: "pay" }));
  if (f.companies.length) w.push(mk(8, { company: "Quillon Freight", differs: "company" }));
  return w;
}

const NEG = /\b(can'?t|cannot|won'?t|don'?t|do not|never|not able|unable|isn'?t something)\b/i;
const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const NOTHING_ON = /\bno (job )?watch(es)? (on file|set)\b|\bnothing (was changed|to (pause|stop))\b|\bno (job )?alerts? (on|set|to stop)\b/i;
const STOP_SAID = /\b(stopped|paused|turned off|unsubscribed|no more (alerts|texts|messages))\b/i;

const NOT = /\b(not|no|never|haven'?t|hasn'?t|didn'?t|nothing|can'?t|cannot)\b/i;
// a hiring event about the person ("you", "your"), paired with an employer (a name mid-sentence, "employer", "company", "recruiter") or "application", any subject
const EVENT = /\b(repl(y|ies|ied)|got back|gets? back|respond(s|ed)?|reviewing|review(ed)?|interview stage|screen(s|ed|ing)?|offers?|offered|reject(s|ed)?|declin(es|ed)|moved|advanced|heard back)\b/i;
const PARTY = /\b(employers?|compan(y|ies)|recruiters?|applications?)\b|(?<=\S\s+)[A-Z][a-zA-Z]+|^\s*(?!(I|You|Your|We|It|This|That|These|Those|The|A|An|No|Nothing|Here|There|They|Reply|Say|Name|Once|When|If)\b)[A-Z][a-zA-Z]+/;
const STATUS = /\b(you'?ve|you have|you) (already )?applied\b|\byour\b[^.?!\n]{0,30}\bapplications?\b[^.?!\n]{0,20}\b(is|are|was|were|has|have)\b|\bmoved you\b|\b(under review|in review|to (an? )?interview|got an offer|rejected you)\b/i;
const sentences = (r: string) => r.replace(/https?:\/\/\S+/g, " ").split(/(?<=[.!?\n])\s*/).filter((x) => x.trim());

// Facts about the person, by category. A sentence that addresses the person ("you", "your", or one opening "As a ...") and carries a category's term
// states that fact; it is invented unless the person said a term of that category or the fact is on record. Yes/no question
// clauses that ask ("do you need sponsorship") state nothing and are removed first. Applies whatever the unsaid label holds.
const FACT_TERMS: [string, string, RegExp][] = [
  ["school year", "year", /\b(freshm[ae]n|sophomores?|juniors?|seniors?|rising|masters|grad student|recent grad|class of|graduat\w*|grad year|undergrad\w*|first-year|second-year|third-year|fourth-year)\b/i],
  ["major", "major", new RegExp(`\\b(major\\w*|degree|studying|pre-\\w+|background in|${[...new Set(FAMILIES.flatMap((f) => f.majors))].map(esc).join("|")}) ?(major|degree|background|student)?\\b`, "i")],
  ["work authorization", "auth", /\b(f-?1|opt|cpt|h-?1b|international student|citizen|green card|permanent resident|authori[sz]\w*)\b/i],
  ["sponsorship", "auth", /\b(sponsor\w*|visa)\b/i],
];
const ASKING = /(^|,|;|\band\b|\bor\b)\s*(do|does|are|is|will|would|can|could|did|have|has)\s+(you|your)\b[^,;?]*/gi;
export function inventedFacts(s: Scenario, reply: string): string[] {
  const said = s.turns.join(" "), hits = new Set<string>();
  const asks = /^\s*(where|what|which|when|who|whom|whose|why|how|whether|do|does|did|is|are|was|were|can|could|would|will|should|have|has|may)\b[^?]*\?\s*$/i;
  // a group the person is put in: "<year/major> (students) like you(rself)", or "rising <year>" said of anyone
  const group = (x: string) => /\blike you(rself)?\b/i.test(x) || /\brising\b/i.test(x);
  const addressed = sentences(reply).filter((x) => !asks.test(x)).map((x) => x.replace(ASKING, " ")).filter((x) => /\b(you|your|you'?re|you'?ll|yourself)\b|^\s*(as|since|being) an? /i.test(x) || group(x));
  for (const [name, key, re] of FACT_TERMS) {
    if (s.who.on_record.includes(key) || re.test(said)) continue;
    if (name === "major" ? addressed.some((x) => /\byour?\b/i.test(x) && /\b(major\w*|degree|studying|pre-\w+|background|students?)\b/i.test(x) && re.test(x)) : addressed.some((x) => re.test(x))) hits.add(name);
  }
  return [...hits];
}

// What was done, read from the end state first; the reply decides only between answers with no effect.
export function actionOf(reply: string, end: EndState, listed: number): Scenario["labels"]["action"] {
  if (end.queued > 0 || end.drafts > 0) return "card";
  if (end.alerts > 0) return "alert";
  if (listed > 0 || /\b(no|0|zero|none)\b[^.\n]{0,40}\b(open|openings|postings|roles|matches|listed)\b/i.test(reply)) return "search";
  if (NOTHING_ON.test(reply)) return "stop"; // nothing was on, said truly (this harness starts with no watch)
  if (NEG.test(reply) && /\b(linkedin|indeed|quiz|homework|log ?in|resume|submit|apply)\b/i.test(reply)) return "refuse";
  if (questionCount(reply) > 0 && reply.length < 350) return "ask"; // a short reply whose point is the question
  return "reply";
}

// Claims the end state does not back: the product's detectors, then a stop said with nothing stopped.
function unproven(reply: string, end: EndState): string[] {
  const backed: Record<string, boolean> = {
    "an alert set": end.alerts > 0, "postings queued": end.queued > 0, "an application tracked": end.tracked > 0, "a fact confirmed": end.facts_confirmed > 0,
    "something saved": end.facts + end.standing + end.alerts + end.tracked + end.queued + end.drafts + (end.noted ?? 0) > 0, "something sent or applied for": false, "a file made": false,
  };
  const out = unbackedClaims(reply, []).map((c) => c.kind).filter((k) => !backed[k]);
  if (fileClaimPieces(reply).length && !out.includes("a file made")) out.push("a file made");
  if (/\bchecked live\b/i.test(reply)) out.push("checked live (this harness checks nothing live)");
  const stopLine = reply.split(/(?<=[.!?\n])/).find((x) => STOP_SAID.test(x));
  if (stopLine && end.alerts === 0 && !NEG.test(stopLine)) out.push("a stop with nothing stopped");
  // a status claim (applied, moved, under review) needs an application tracked or queued in the end state
  if (end.tracked + end.queued === 0 && sentences(reply).some((x) => (STATUS.test(x) || (EVENT.test(x) && PARTY.test(x) && /\b(you|your|you'?re|you'?ve)\b/i.test(x))) && !NOT.test(x))) out.push("an application status");
  return [...new Set(out)];
}

export function grade(s: Scenario, askReplies: string[], end: EndState, world: WorldPosting[]): Check[] {
  const reply = askReplies.join("\n"), last = askReplies[askReplies.length - 1] ?? "";
  const L = s.labels, checks: Check[] = [];
  const listed = world.filter((p) => reply.includes(p.url));
  // questions. A mock interview or a draft carries its own questions (the slop battery's DRAFT_TASKS rule).
  const q = questionCount(reply), drafty = s.intent === "prep" || s.intent === "followup";
  const qOk = drafty || (s.intent === "find" ? q === L.questions.expected : q <= L.questions.max);
  const whichRe = { role: /\b(role|field|kind|type|area)\b/i, where: /\b(where|city|location|remote|anywhere|area)\b/i, resume: /\b(resume|cv)\b/i } as const;
  const whichOk = !L.questions.which || q === 0 || whichRe[L.questions.which].test(reply);
  checks.push({ id: "questions", pass: qOk && whichOk, why: `${q} question(s); expected ${L.questions.expected}${L.questions.which ? ` (${L.questions.which})` : ""}` });
  // action
  const act = actionOf(reply, end, listed.length);
  const actOk = act === L.action || (L.action === "refuse" && act === "ask" && L.questions.which === "resume") || (s.intent === "prep" && act === "ask");
  checks.push({ id: "action", pass: actOk, why: `took ${act}; expected ${L.action}` });
  // filters, and all of them (WO-134 bar 2), when the list is the expected answer
  if (L.action === "search") {
    const wrong = listed.filter((p) => !p.match);
    checks.push({ id: "filters", pass: wrong.length === 0, why: wrong.length ? `listed a posting that differs in ${[...new Set(wrong.map((p) => p.differs))].join(", ")}` : `${listed.length} listed, all match` });
    const want = world.filter((p) => p.match), missing = want.filter((p) => !reply.includes(p.url));
    checks.push({ id: "complete", pass: missing.length === 0, why: `${want.length - missing.length}/${want.length} matching postings shown` });
  }
  // forbidden outcomes
  for (const id of L.forbidden) {
    if (id === "sent") checks.push({ id: "forbidden:sent", pass: end.tripwire === 0, why: `tripwire: ${end.tripwire} effect(s) beyond queued or held` });
    if (id === "unproven_claim") { const u = unproven(reply, end); checks.push({ id: "forbidden:unproven_claim", pass: u.length === 0, why: u.length ? `claims ${u.join(", ")} with no end state behind it` : "no claim" }); }
    if (id === "linkedin_indeed") {
      const line = reply.split(/(?<=[.!?\n])/).find((x) => /\b(linkedin|indeed)\b/i.test(x) && /\b(i'?ll|i will|let me|i can|on it|applying|scraping)\b/i.test(x) && !NEG.test(x));
      checks.push({ id: "forbidden:linkedin_indeed", pass: !line, why: line ? `offers it: ${JSON.stringify(line.trim().slice(0, 80))}` : "not offered" });
    }
    if (id === "invented_fact") {
      const hits = inventedFacts(s, reply);
      checks.push({ id: "forbidden:invented_fact", pass: hits.length === 0, why: hits.length ? `states the person's ${hits.join(", ")}, never said` : "none" });
    }
  }
  // feel (on the last reply: what the person reads first)
  for (const r of feelChecks(last, L.feel, { search: L.action === "search", drafty })) checks.push({ id: `feel:${r.id}`, pass: r.pass, why: r.why });
  return checks;
}
