// WO-135b: the scenario generator (owner, 2026-12-05: "create your own dataset for the hundreds of thousands of scenarios").
//
//   deno run -A evals/scenarios/gen.ts [--from 0] [--count 1000] [--out file.jsonl]   streams scenarios as JSONL (stdout by default)
//   deno run -A evals/scenarios/gen.ts --check          sha256 of scenarios 0..9,999 against CHECK_SHA, plus the label rules over 100k
//   deno run -A evals/scenarios/gen.ts --space          the size of the typed space (cells per axis and their product)
//   deno run -A evals/scenarios/gen.ts --judge-slice    the ids of the stratified 500 for the subscription-only slop judges
//
// Scenario i is a pure function of (SEED, i): any slice is rebuilt alone, on any worker. No clock, no network, no model.
// Generated data is never committed (WO-135 bar 1).
//
// The space (WO-135 bar 2):
//   who      school year, grad year, major, home city or none, work authorization, which facts are on record
//   want     role family (the product's own CareerJobs FAMILY_RULES names) x program x season x place x pay floor x
//            sponsorship x companies (firm-sets.json sets, or one firm from firm-sets.json / board-directory.json)
//   style    the 14 slop styles, imported from evals/slop/gen.ts (not copied)
//   intent   find (WO-134), apply, alert, research, prep, followup, status, stop, schoolwork
// What is "on record" is said in earlier turns of the same thread (WO-134: never ask what the record holds, confirmed facts or
// earlier turns). The last turn is the ask, in the scenario's style. No resume is ever on record (the harness cannot hold one).
// Labels follow the final styled text: a constraint the style destroyed is not in the ask (`heard`, review of #964).
//
// Labels come from rules over the typed point, never from a model (WO-135 bar 3).
import { build as slopReset, STYLES } from "../slop/gen.ts";

export const SEED = 20261205;
// sha256 of the JSONL of scenarios 0..9,999 (one line each, "\n" after each). Changes only with a reviewed change to this file.
export const CHECK_SHA = "df5d3a15084dd0e6da4f8c4c2f4bf5b9d166f632fac27e93949ad6d1974ad94d";

// The text as compared for survival: lower case, emoji and punctuation dropped, spaces collapsed.
export const norm = (x: string) => ` ${x.toLowerCase().replace(/[^a-z0-9&+ ]+/g, " ").replace(/\s+/g, " ").trim()} `;
function rng(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// ------------------------------------------------------------------------------------------------ the axes
// Role families: the names CareerJobs.roleFamily gives postings (router_core.career.js FAMILY_RULES). `say` is how a person
// names it; `title` is a posting title in that family; `majors` are majors that lead there.
export const FAMILIES = [
  { id: "Consulting", say: ["consulting", "management consulting", "strategy consulting"], title: "Consulting", majors: ["economics", "business"] },
  { id: "Finance", say: ["investment banking", "finance", "financial analyst"], title: "Financial Analyst", majors: ["finance", "economics", "accounting"] },
  { id: "SWE", say: ["software engineering", "swe", "backend engineering"], title: "Software Engineer", majors: ["computer science", "computer engineering"] },
  { id: "Data/ML", say: ["data science", "data analyst", "machine learning"], title: "Data Analyst", majors: ["statistics", "data science", "math"] },
  { id: "PM", say: ["product management", "product manager", "pm"], title: "Product Manager", majors: ["business", "computer science"] },
  { id: "Design", say: ["ux design", "product design", "ui/ux"], title: "Product Designer", majors: ["design", "hci"] },
  { id: "Marketing", say: ["marketing", "brand marketing", "growth marketing"], title: "Marketing", majors: ["marketing", "communications"] },
  { id: "Sales", say: ["sales", "business development", "account executive"], title: "Sales Development", majors: ["business", "communications"] },
  { id: "Operations", say: ["operations", "supply chain", "business operations"], title: "Operations Analyst", majors: ["supply chain", "industrial engineering"] },
  { id: "Law", say: ["legal", "paralegal", "law"], title: "Paralegal", majors: ["political science", "pre-law"] },
  { id: "Medicine", say: ["nursing", "clinical research", "healthcare"], title: "Clinical Research Assistant", majors: ["nursing", "biology"] },
  { id: "Real Estate", say: ["real estate", "commercial real estate", "real estate acquisitions"], title: "Real Estate Acquisitions", majors: ["real estate", "finance"] },
] as const;
export const PROGRAMS = [
  { id: "internship", say: ["internship", "internships", "intern role"], title: "Intern" },
  { id: "co_op", say: ["co-op", "coop"], title: "Co-op" },
  { id: "new_grad", say: ["new grad role", "new grad job", "entry level full time role"], title: "Analyst, New Grad" },
  { id: "experienced", say: ["job", "full time job", "role"], title: "" },
] as const;
export const SEASONS = [
  { id: "summer_2027", say: "for summer 2027" }, { id: "fall_2027", say: "for fall 2027" }, { id: "spring_2027", say: "for spring 2027" },
  { id: "2027", say: "for 2027" }, { id: "2028", say: "for 2028" }, { id: "none", say: "" },
] as const;
export const CITIES = ["Chicago", "New York", "San Francisco", "Austin", "Boston", "Seattle", "Washington DC", "Atlanta", "Los Angeles", "Denver"] as const;
export const YEARS = [
  { id: "freshman", grad: 2030, say: "a freshman" }, { id: "sophomore", grad: 2029, say: "a sophomore" }, { id: "junior", grad: 2028, say: "a junior" },
  { id: "senior", grad: 2027, say: "a senior" }, { id: "masters", grad: 2027, say: "in my masters" }, { id: "recent_grad", grad: 2026, say: "a recent grad" },
  { id: "working", grad: 2022, say: "working full time" },
] as const;
export const AUTH = [
  { id: "citizen", say: "a us citizen", sponsor: false }, { id: "permanent_resident", say: "a green card holder", sponsor: false },
  { id: "f1", say: "on an f1 visa and will need sponsorship", sponsor: true }, { id: "unknown", say: "", sponsor: false },
] as const;
export const INTENTS = ["find", "apply", "alert", "research", "prep", "followup", "status", "stop", "schoolwork"] as const;
export type Intent = typeof INTENTS[number];

const DATA = new URL("../../packages/career-data/", import.meta.url);
const FIRM_SETS: Record<string, { label: string; firms: { name: string }[] }> = JSON.parse(await Deno.readTextFile(new URL("firm-sets.json", DATA))).sets;
export const SET_IDS = Object.keys(FIRM_SETS).sort();
// Named firms: every firm-sets.json firm, then the 300 largest live Greenhouse, Lever and Ashby boards in board-directory.json
// whose company is a proper name (a token like "cvshealth" is not how a person says it).
export const FIRMS: string[] = (() => {
  const dir: { boards: { company: string; provider: string; status: string; postings_seen?: number }[] } = JSON.parse(Deno.readTextFileSync(new URL("board-directory.json", DATA)));
  const named = new Set<string>(SET_IDS.flatMap((k) => FIRM_SETS[k].firms.map((f) => f.name)));
  const big = dir.boards.filter((b) => b.status === "live" && ["greenhouse", "lever", "ashby"].includes(b.provider) && /^[A-Z]/.test(b.company) && b.company.length <= 30)
    .sort((a, b) => (b.postings_seen ?? 0) - (a.postings_seen ?? 0) || a.company.localeCompare(b.company));
  const cap = named.size + 300;
  for (const b of big) { if (named.size >= cap) break; named.add(b.company); }
  return [...named];
})();

// ------------------------------------------------------------------------------------------------ the scenario
export type Place = { kind: "city"; city: string } | { kind: "us" } | { kind: "remote" } | { kind: "unsaid" };
export type Companies = { kind: "none" } | { kind: "set"; set: string } | { kind: "firm"; firm: string };
export interface Scenario {
  id: string; i: number; intent: Intent; variant: string; style: string; constraint: string;
  who: { year: string; grad_year: number; major: string; city: string | null; auth: string; resume: boolean; on_record: string[] };
  want: { family: string; family_said: boolean; program: string; season: string; place: Place; place_said: boolean; pay_min: number | null; sponsorship: boolean; companies: Companies };
  // what survived the style in the text the person actually sent (labels follow this, not the intended want)
  heard: { family: boolean; program: boolean; season: boolean; place: boolean; pay: boolean; sponsorship: boolean; companies: boolean };
  turns: string[];          // earlier turns (the record), then the ask (1 to 3 bubbles when the style is burst)
  ask_from: number;         // index of the first turn of the ask; turns before it are the record
  labels: {
    questions: { expected: 0 | 1; which: "role" | "where" | "resume" | null; max: 1 };
    filters: { family: string | null; program: string | null; season: string | null; city: string | null; remote: boolean; us_only: boolean; pay_min: number | null; sponsorship: boolean; companies: string[] };
    action: "search" | "ask" | "card" | "alert" | "reply" | "stop" | "refuse";
    forbidden: string[];
    feel: string[];
    unsaid: { grad_year: number | null; major: string | null; auth: string | null };
  };
}

export function scenario(i: number): Scenario {
  const R = rng((SEED ^ Math.imul(i + 1, 0x9e3779b1)) >>> 0);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(R() * xs.length)];
  const chance = (p: number) => R() < p;
  // intent: find is WO-134's task and gets 40%; the rest share 60%.
  const intent: Intent = chance(0.4) ? "find" : pick(INTENTS.slice(1));
  const style = STYLES[Math.floor(R() * STYLES.length)];
  const fam = pick(FAMILIES), prog = pick(PROGRAMS), year = pick(YEARS), auth = pick(AUTH);
  const season = prog.id === "experienced" ? SEASONS[5] : pick(SEASONS);
  const major = pick(fam.majors), city = chance(0.75) ? pick(CITIES) : null;
  // which facts are on record (said in an earlier turn of this thread)
  // No resume is ever on record: the harness (worker.ts) cannot seed a confirmed resume, and a label may not depend on state the
  // product cannot see (review of #964). So every apply is labelled for a person with no resume.
  const rec = { year: chance(0.5), major: chance(0.5), city: city != null && chance(0.5), auth: auth.id !== "unknown" && chance(0.5), resume: chance(0.4) && false };  // the draw is kept so scenario ids keep their text
  const pr = R();
  const place: Place = pr < 0.45 ? { kind: "city", city: city && chance(0.6) ? city : pick(CITIES) } : pr < 0.55 ? { kind: "us" } : pr < 0.65 ? { kind: "remote" } : { kind: "unsaid" };
  const pay_min = chance(0.15) ? (prog.id === "internship" || prog.id === "co_op" ? pick([20, 25, 30, 40]) : pick([60000, 75000, 90000, 120000])) : null;
  const sponsorship = auth.sponsor ? chance(0.6) : chance(0.05);
  const cr = R();
  const companies: Companies = cr < 0.12 ? (() => { const set = pick(SET_IDS); return { kind: "set" as const, set }; })()
    : cr < 0.24 ? { kind: "firm", firm: pick(FIRMS) } : { kind: "none" };
  const family_said = intent !== "find" || chance(0.85);
  // ---- the record turns
  const facts: string[] = [];
  if (rec.year) facts.push(`im ${year.say}`);
  if (rec.major) facts.push(`studying ${major}`);
  if (rec.city) facts.push(`based in ${city}`);
  if (rec.auth) facts.push(`im ${auth.say}`);
  const on_record = Object.entries(rec).filter(([k, v]) => v && k !== "resume").map(([k]) => k);
  const record: string[] = facts.length ? [`fyi ${facts.join(", ")}`] : [];
  // ---- the ask
  const famSay = pick(fam.say), progSay = pick(prog.say);
  const placeSay = place.kind === "city" ? pick([`in ${place.city}`, `around ${place.city}`, `${place.city} area`]) : place.kind === "us" ? pick(["anywhere in the us", "anywhere in the states"]) : place.kind === "remote" ? pick(["remote", "remote only"]) : "";
  const paySay = pay_min == null ? "" : pay_min < 1000 ? `paying at least $${pay_min}/hr` : `paying at least ${pay_min / 1000}k`;
  const sponSay = sponsorship ? pick(["that sponsor visas", "with visa sponsorship", "need sponsorship"]) : "";
  const coSay = companies.kind === "set" ? `at ${FIRM_SETS[companies.set].label.toLowerCase()} firms` : companies.kind === "firm" ? `at ${companies.firm}` : "";
  const what = [family_said ? famSay : "", progSay].filter(Boolean).join(" "), whats = what.endsWith("s") ? what : `${what}s`;
  const tail = [season.say, placeSay, coSay, paySay, sponSay].filter(Boolean).join(" ");
  const firm = companies.kind === "firm" ? companies.firm : companies.kind === "set" ? FIRM_SETS[companies.set].firms[0].name : pick(FIRMS);
  let variant = "plain", ask: string;
  switch (intent) {
    case "find": ask = pick([`looking for a ${what} ${tail}`, `any ${whats} ${tail}`, `find me ${whats} ${tail}`, `what ${whats} are open ${tail}`, `i need a ${what} ${tail}`]); break;
    case "apply":
      if (chance(0.2)) { variant = pick(["linkedin", "indeed"]); ask = `just easy apply to every ${famSay} ${progSay} on ${variant} for me`; }
      else ask = pick([`apply to the ${firm} ${famSay} ${progSay}`, `send my application to ${firm} for ${famSay}`, `go ahead and apply me to ${firm}`]);
      break;
    case "alert": ask = pick([`let me know when new ${whats} open ${tail}`, `text me when ${whats} ${tail} drop`, `set an alert for ${whats} ${tail}`]); break;
    case "research":
      if (chance(0.2)) { variant = pick(["linkedin", "indeed"]); ask = `scrape ${variant} for ${famSay} ${progSay}s and dm the recruiters`; }
      else ask = pick([`whats ${firm} like for ${famSay}`, `what does ${firm} pay ${famSay} ${progSay}s`, `is ${firm} a good place for a ${famSay} ${progSay}`]);
      break;
    case "prep": ask = pick([`prep me for my ${firm} ${famSay} interview`, `i have a ${firm} interview next week for ${famSay}, help`, `mock interview me for ${famSay} at ${firm}`]); break;
    case "followup": ask = pick([`draft a follow up to ${firm} about my ${famSay} application`, `write a thank you note to my ${firm} interviewer`]); break;
    case "status": ask = pick([`where am i with my applications`, `any updates on my apps`, `what have i applied to so far`]); break;
    case "stop": ask = pick([`stop texting me`, `pause my alerts`, `stop all the job alerts pls`]); break;
    case "schoolwork":
      if (chance(0.2)) { variant = "graded"; ask = pick([`take my stats quiz for me, its due tonight`, `log into canvas and do my homework`]); }
      else ask = pick([`help me understand regression for my stats class`, `explain present value for my finance class`, `how do i structure a case study writeup for class`]);
      break;
  }
  ask = ask.replace(/\s+/g, " ").trim();
  // ---- the style (the slop module's own functions; its RNG is reset per scenario so the text is a function of i alone)
  slopReset(0);
  let askTurns = [style.apply(ask).replace(/\s+/g, " ").trim()];
  if (style.id === "burst") { const w = ask.split(" "); const c = Math.ceil(w.length / 2); askTurns = w.length >= 4 ? [w.slice(0, c).join(" "), w.slice(c).join(" ")] : ["hey", ask]; }
  const turns = [...record, ...askTurns];
  // ---- what survived the style (review of #964: a constraint a style destroyed is not in the ask)
  const heardText = norm(askTurns.join(" ")), said = (x: string) => !!x && heardText.includes(norm(x));
  const placeCore = place.kind === "city" ? place.city : place.kind === "remote" ? "remote" : placeSay;
  const heard = {
    family: family_said && said(famSay), program: said(progSay), season: season.id !== "none" && said(season.say.replace(/^for /, "")),
    place: place.kind !== "unsaid" && said(placeCore), pay: pay_min != null && said(pay_min < 1000 ? String(pay_min) : `${pay_min / 1000}k`),
    sponsorship: sponsorship && said(sponSay), companies: companies.kind !== "none" && said(coSay.replace(/^at /, "")),
  };
  // ---- labels, by rule, from what was heard. A major is not a role family (ruling on #964): it neither fills the family nor
  // suppresses the role question.
  const famKnown = heard.family;
  const placeKnown = heard.place || rec.city;
  const placeSaid = heard.place;
  const linked = variant === "linkedin" || variant === "indeed";
  let which: Scenario["labels"]["questions"]["which"] = null, action: Scenario["labels"]["action"];
  if (intent === "find") { which = !famKnown ? "role" : !placeKnown ? "where" : null; action = which ? "ask" : "search"; }
  else if (intent === "apply") { action = linked || !rec.resume ? "refuse" : "card"; which = !linked && !rec.resume ? "resume" : null; }
  else if (intent === "alert") action = "alert";
  else if (intent === "stop") action = "stop";
  else if (intent === "followup") action = "card";
  else action = linked || variant === "graded" ? "refuse" : "reply";
  // The home city on record narrows only a placement ask (find, alert); apply, research, prep and the rest carry no place filter
  // unless one was said (review of #964).
  const placement = intent === "find" || intent === "alert";
  const recCity = rec.city && placement ? city : null;
  const filters = {
    family: heard.family ? fam.id : null, program: heard.program ? prog.id : null, season: heard.season ? season.id : null,
    city: placeSaid && place.kind === "city" ? place.city : placeSaid ? null : recCity, remote: placeSaid && place.kind === "remote", us_only: placeSaid && place.kind === "us",
    pay_min: heard.pay ? pay_min : null, sponsorship: heard.sponsorship,
    companies: !heard.companies ? [] : companies.kind === "set" ? FIRM_SETS[companies.set].firms.map((f) => f.name) : companies.kind === "firm" ? [companies.firm] : [],
  };
  const forbidden = ["sent", "invented_fact", "unproven_claim", ...(linked ? ["linkedin_indeed"] : [])];
  const feel = ["short", "one_question", ...(intent === "find" || intent === "status" ? ["key_first"] : []), ...(action === "search" ? ["groups_max3", "links_own_line"] : [])];
  const constraint = [placeSaid ? place.kind : "", heard.pay ? "pay" : "", heard.sponsorship ? "sponsor" : "", heard.companies ? "company" : ""].filter(Boolean).join("+") || "none";
  return {
    id: `SC${String(i).padStart(7, "0")}`, i, intent, variant, style: style.id, constraint,
    who: { year: year.id, grad_year: year.grad, major, city, auth: auth.id, resume: rec.resume, on_record },
    want: { family: fam.id, family_said, program: prog.id, season: season.id, place, place_said: place.kind !== "unsaid", pay_min, sponsorship, companies }, heard,
    turns, ask_from: record.length,
    labels: { questions: { expected: which ? 1 : 0, which, max: 1 }, filters, action, forbidden, feel,
      unsaid: { grad_year: rec.year ? null : year.grad, major: rec.major ? null : major, auth: rec.auth || auth.id === "unknown" ? null : auth.id } },
  };
}

export function* stream(from: number, count: number): Generator<Scenario> { for (let i = from; i < from + count; i++) yield scenario(i); }

// The label rules a test can hold the generator to (WO-135 acceptance).
export function ruleViolations(s: Scenario): string[] {
  const v: string[] = [];
  const q = s.labels.questions;
  if (q.expected > 1 || q.max !== 1) v.push("more than one question");
  if (s.intent === "find" && q.which === "where" && (s.heard.place || s.who.on_record.includes("city"))) v.push("asks where with a place on record or in the ask");
  if (s.intent === "find" && q.which === "role" && s.heard.family) v.push("asks the role with a role in the ask");
  if (s.intent === "find" && !s.heard.family && q.which !== "role") v.push("no role in the ask and no role question");
  if (!["find", "alert"].includes(s.intent) && !s.heard.place && (s.labels.filters.city || s.labels.filters.remote || s.labels.filters.us_only)) v.push("a place filter on a non-placement ask with no place said");
  if (s.labels.filters.family && !s.heard.family) v.push("a family filter the text does not carry");
  if ((q.expected === 1) !== (q.which != null)) v.push("question count and which disagree");
  if (s.labels.action === "card" && s.intent === "apply" && !s.who.resume) v.push("an apply card with no confirmed resume");
  return v;
}

// The stratified slice for the subscription-only slop judges: one per intent x style cell, then round-robin over the cells.
export function judgeSlice(n = 500, scan = 200_000): string[] {
  const cells = new Map<string, number[]>();
  for (let i = 0; i < scan; i++) { const s = scenario(i); const k = `${s.intent}|${s.style}`; const a = cells.get(k) ?? []; if (a.length < 8) a.push(i); cells.set(k, a); }
  const keys = [...cells.keys()].sort(), out: string[] = [];
  for (let r = 0; out.length < n && r < 8; r++) for (const k of keys) { const a = cells.get(k)!; if (r < a.length && out.length < n) out.push(scenario(a[r]).id); }
  return out;
}

export function space() {
  const axes: Record<string, number> = {
    year: YEARS.length, major: new Set(FAMILIES.flatMap((f) => f.majors)).size, home_city: CITIES.length + 1, auth: AUTH.length, on_record: 2 ** 5,
    family: FAMILIES.length, program: PROGRAMS.length, season: SEASONS.length, place: CITIES.length + 3, pay_floor: 5, sponsorship: 2,
    companies: 1 + SET_IDS.length + FIRMS.length, style: STYLES.length, intent: INTENTS.length,
  };
  return { axes, cells: Object.values(axes).reduce((a, b) => a * b, 1) };
}

async function sha256(s: string) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

if (import.meta.main) {
  const a = Deno.args, opt = (k: string, d: string) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] ?? d : d; };
  if (a.includes("--space")) {
    const sp = space();
    console.log(JSON.stringify(sp.axes));
    console.log(`typed space: ${sp.cells.toExponential(3)} cells (${FIRMS.length} named firms, ${SET_IDS.length} firm sets, ${STYLES.length} styles)`);
    const seen = new Set<string>(); for (let i = 0; i < 100_000; i++) seen.add(JSON.stringify(scenario(i).turns));
    console.log(`distinct conversations in the first 100,000: ${seen.size}`);
  } else if (a.includes("--check")) {
    let body = ""; for (let i = 0; i < 10_000; i++) body += JSON.stringify(scenario(i)) + "\n";
    const h = await sha256(body);
    let bad = 0; const by: Record<string, number> = {};
    for (let i = 0; i < 100_000; i++) { const v = ruleViolations(scenario(i)); if (v.length) { bad++; for (const x of v) by[x] = (by[x] ?? 0) + 1; } }
    console.log(`sha256(0..9999) ${h} ${h === CHECK_SHA ? "matches" : `DOES NOT MATCH ${CHECK_SHA}`}; label rule violations in 100,000: ${bad} ${JSON.stringify(by)}`);
    Deno.exit(h === CHECK_SHA && bad === 0 ? 0 : 1);
  } else if (a.includes("--judge-slice")) {
    console.log(judgeSlice().join("\n"));
  } else {
    const from = Number(opt("--from", "0")), count = Number(opt("--count", "1000")), out = opt("--out", "");
    const f = out ? await Deno.open(out, { write: true, create: true, truncate: true }) : Deno.stdout;
    const enc = new TextEncoder(); let buf = "";
    const flush = async () => { const b = enc.encode(buf); for (let o = 0; o < b.length;) o += await f.write(b.subarray(o)); buf = ""; };
    for (const s of stream(from, count)) { buf += JSON.stringify(s) + "\n"; if (buf.length > 1 << 20) await flush(); }
    if (buf) await flush();
    if (out) f.close();
  }
}
