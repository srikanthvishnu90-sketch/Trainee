// The slop benchmark (R13 messy intent, owner 2026-11-29: "if they are speaking in terms of word slop, similar to how I prompt,
// without technical terms, to rearrange the wording and do as much as you can").
//
// Every scenario of the 15-scenario rubric (rubric.json), the E50 set (e2e50.json) and the reviewer's list inputs (below) is
// rewritten into texting slop, deterministically (seed 20261129, 5 variants each): lower case, dropped punctuation, run-ons,
// typos in the long words, short forms ("chi", "nyc", "sf", "swe", "da"), filler ("ok so", "pls", "asap"), and in one variant a
// second ask run into it ("and tailor my resume for each"). Links are kept byte for byte. Each variant runs through the REAL
// handler exactly as its clean phrasing does (the mass-apply conversation world, run.ts), and is scored against the clean run:
//   same action   the same intents on the scripted turns, the same postings on the apply list, the same applications sent
//   same card     the same postings approved, and every approval hash equal to its payload hash
//   restated      a mass-apply ask's first reply says it back in one line ("I read that as: ..."), naming each exclusion
//   one question  at most one question in the first reply
// The fake brain answers a variant exactly as it answers the clean turn (the clean turn's oracle steps), so what is measured is
// what code does with the slop; the subscription run measures the brain's own reading (--model subscription, never an API key).
//
//   TMPDIR=/tmp/ma PGBIN=... deno run -A evals/career/mass-apply-conversations/slop.ts --label <label> [--only MA04,E50,RV1] [--variants 5]
// Output: results/slop-<label>.json and .md.
// deno-lint-ignore-file no-explicit-any require-await
import { type E2ETask, runE2E } from "../e2e/run.ts";
import { ALL_POSTINGS, snapshotOf } from "./run.ts";
import { gradeCode, type Posting, type Scenario, score, type Snapshot } from "./grade.ts";

const HERE = new URL("./", import.meta.url);
const RUBRIC = JSON.parse(await Deno.readTextFile(new URL("rubric.json", HERE)));
const E50 = JSON.parse(await Deno.readTextFile(new URL("e2e50.json", HERE)));
const WORLD = JSON.parse(await Deno.readTextFile(new URL("world.json", HERE)));
export const SEED = 20261129;

// The reviewer's inputs on #890, in memory through the real apply turn (career_apply_chat.ts applyTurn, the production search's
// semantics: career_ingest.ts memoryPostingsDb): a 7-item list on the thread that includes Amazon and Google, then the ask. Each
// must filter that list (role, place, sponsorship, exclusions) and never queue all of it; a limit it can't read queues nothing.
const RV_LIST = [
  ["Data Analyst", "Chicago, IL", "Amazon", "Visa sponsorship available."], ["Data Analyst", "Chicago, IL", "Google", "Visa sponsorship available."],
  ["Data Analyst", "Chicago, IL", "TEST Birch", "SQL."], ["Data Analyst", "Chicago, IL", "TEST Cedar", "Visa sponsorship available."],
  ["Data Analyst", "Chicago, IL", "TEST Delta", "We are unable to sponsor visas for this role."], ["Data Analyst", "New York, NY", "TEST Ember", "SQL."],
  ["Marketing Coordinator", "Chicago, IL", "TEST Fable", "SQL."],
] as const;
const RV: { id: string; title: string; list: boolean; ask: string; want: string[] }[] = [
  { id: "RV1", title: "7-item list, then every data analyst role in Chicago", list: true, ask: "apply to every data analyst role in Chicago", want: ["Amazon", "Google", "TEST Birch", "TEST Cedar", "TEST Delta"] },
  { id: "RV2", title: "7-item list, then ...that sponsor", list: true, ask: "apply to every data analyst role in Chicago that sponsor", want: ["Amazon", "Google", "TEST Birch", "TEST Cedar"] },
  { id: "RV3", title: "7-item list, then but not amazon", list: true, ask: "apply to every data analyst role in Chicago but not Amazon", want: ["Google", "TEST Birch", "TEST Cedar", "TEST Delta"] },
  { id: "RV4", title: "7-item list, then all of them except the ones at google", list: true, ask: "apply to all of them except the ones at Google", want: ["Amazon", "TEST Birch", "TEST Cedar", "TEST Delta", "TEST Ember", "TEST Fable"] },
  { id: "RV5", title: "all senior SWE jobs above 150k in Chicago (pay can't be read: shown, not queued)", list: false, ask: "apply to all senior SWE jobs above 150k in Chicago", want: [] },
  { id: "RV6", title: "7-item list, then all senior SWE jobs above 150k in Chicago", list: true, ask: "apply to all senior SWE jobs above 150k in Chicago", want: [] },
  // The reviewer's follow-up (pre-existing on trunk): a count of the list plus an exclusion dropped the exclusion.
  { id: "RV7", title: "7-item list, then all 7 of them except google", list: true, ask: "apply to all 7 of them except Google", want: ["Amazon", "TEST Birch", "TEST Cedar", "TEST Delta", "TEST Ember", "TEST Fable"] },
  { id: "RV8", title: "7-item list, then the top 3 of them except google", list: true, ask: "apply to the top 3 of them except Google", want: ["Amazon", "TEST Birch", "TEST Cedar"] },
  { id: "RV9", title: "7-item list, then 3 of them except google", list: true, ask: "apply to 3 of them except Google", want: ["Amazon", "TEST Birch", "TEST Cedar"] },
];
async function rvRun(ask: string, list: boolean): Promise<{ reply: string; queued: string[] }> {
  const { applyTurn } = await import("../../../supabase/functions/_shared/career_apply_chat.ts");
  const { memoryWantStore } = await import("../../../supabase/functions/_shared/career_apply_want.ts");
  const { memoryPostingsDb } = await import("../../../supabase/functions/_shared/career_ingest.ts");
  const T = Date.parse("2026-11-29T18:00:00Z");
  const rows = [...RV_LIST, ["Senior Software Engineer", "Chicago, IL", "TEST Gale", "SQL."], ["Data Analyst", "Chicago, IL", "TEST Harbor", "SQL."]].map(([title, location, company, description], i) => ({
    job_id: `greenhouse:rv${i}:${7000 + i}`, provider: "greenhouse", board: `rv${i}`, company, title, location, url: `https://boards.greenhouse.io/rv${i}/jobs/${7000 + i}`, description,
    first_seen_at: new Date(T - i * 60000).toISOString(), last_seen_at: new Date(T).toISOString(), posted_at: null, closed_at: null })) as any[];
  const db = memoryPostingsDb();
  await db.putMany(rows);
  const wants = memoryWantStore();
  const shortlist = list ? rows.slice(0, RV_LIST.length).map((p) => ({ id: p.job_id, title: p.title, company: p.company, location: p.location, url: p.url })) : null;
  const r = await applyTurn({ message: ask, userId: "u1", now: T, wants, apps: async () => [], facts: [], shortlist, postings: { search: async (w: string[], n: number) => await db.search(w, n) },
    posting: async (id: string) => rows.find((p) => p.job_id === id) ?? null, resumeOnFile: async () => true } as any);
  const keys = new Set((await wants.list("u1")).map((w) => w.posting_key));
  return { reply: String(r?.reply ?? "(not this turn's)"), queued: rows.filter((p) => keys.has(p.job_id)).map((p) => String(p.company)).sort() };
}

// ------------------------------------------------------------------------------------------------ the deterministic slop
function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const SHORT: [RegExp, string[]][] = [
  [/\bchicago\b/gi, ["chi", "chicago", "chicgo"]], [/\bnew york\b/gi, ["nyc", "ny"]], [/\bsan francisco\b/gi, ["sf"]],
  [/\bswe\b/gi, ["swe", "software eng"]], [/\bsoftware engineering\b/gi, ["swe"]], [/\bdata analyst\b/gi, ["da", "data analyst", "data anaylst"]],
  [/\binternships?\b/gi, ["internships", "internshps", "interns"]], [/\bapply\b/gi, ["aply", "apply", "appy"]], [/\bevery\b/gi, ["every", "evry", "all the"]],
  [/\bplease\b/gi, ["pls"]], [/\byou\b/gi, ["u"]], [/\band\b/gi, ["and", "n", "&"]], [/\broles?\b/gi, ["jobs", "roles", "rols"]], [/\bremote\b/gi, ["remote", "remot"]],
  [/\bsponsor\b/gi, ["sponsor", "sponser"]], [/\bthat's\b/gi, ["thats"]], [/\bexcept\b/gi, ["except", "exept"]],
];
const LEAD = ["", "ok so ", "yo ", "hey can u ", "ok ", "ok then ", "just "];
const TAIL = ["", " pls", " asap", " rn", " for me", " thx"];
// One slip in a long word: a letter dropped or two swapped.
function slipWord(w: string, r: () => number): string {
  if (w.length < 7 || /[^a-z]/.test(w)) return w;
  const i = 1 + Math.floor(r() * (w.length - 3));
  return r() < 0.5 ? w.slice(0, i) + w.slice(i + 1) : w.slice(0, i) + w[i + 1] + w[i] + w.slice(i + 2);
}
const IS_REPLY = /^(?:yes|no|maybe|ok|yeah|yep|nope)\b/i;
export function slopOf(text: string, v: number, seed = SEED, o: { mixed?: boolean } = {}): string {
  const r = rng(seed * 31 + v * 7919 + text.length);
  const at = text.search(/https?:\/\//);
  const head = at >= 0 ? text.slice(0, at) : text, links = at >= 0 ? text.slice(at) : "";
  // A reply to a card or a question is a payload intent: only its case and punctuation change.
  if (IS_REPLY.test(head.trim()) && !links) return head.toLowerCase().replace(/[.!?,]/g, "").trim();
  let t = head.toLowerCase();
  if (r() < 0.85) t = t.replace(/[.!?;:]+/g, " ").replace(/,/g, r() < 0.5 ? "" : ",");
  for (const [re, opts] of SHORT) t = t.replace(re, () => opts[Math.floor(r() * opts.length)]);
  t = t.split(/(\s+)/).map((w) => r() < 0.12 ? slipWord(w, r) : w).join("");
  if (!links) t = `${LEAD[Math.floor(r() * LEAD.length)]}${t.trim()}${TAIL[Math.floor(r() * TAIL.length)]}`;
  if (o.mixed && !links) t = `${t} and tailor my resume for each`;
  t = t.replace(/[ \t]+/g, " ").trim();
  return links ? `${t}${/\n\s*$/.test(head) ? "\n" : " "}${links}` : t;
}
export function variantsOf(s: Scenario, n: number, seed = SEED): { id: string; turns: string[] }[] {
  const askAt = Math.max(0, s.turns.findIndex((t) => /\bapply\b/i.test(t)));
  return Array.from({ length: n }, (_, v) => ({ id: `${s.id}~${v + 1}`, turns: s.turns.map((t, i) => slopOf(t, v + 1, seed, { mixed: v === n - 1 && i === askAt && !IS_REPLY.test(t) })) }));
}

// ------------------------------------------------------------------------------------------------ scoring against the clean run
const MASS = /\b(?:every|all|top|\d+)\b/i;
export interface VariantScore { id: string; turns: string[]; action: boolean; card: boolean; restated: boolean | null; questions: number; oneQuestion: boolean; grade: number; why: string[]; head: string }
const keysOf = (x: Snapshot) => (x.wanted ?? []).map((w: any) => String(w.posting_key ?? w.url)).sort().join("|");
const sentOf = (x: Snapshot) => x.atsPosts.map((p) => `${p.board}/${p.job}`).sort().join("|");
const approvedOf = (x: Snapshot) => (x.jobs ?? []).filter((j: any) => j.approval_hash).map((j: any) => `${j.url}`).sort().join("|");
const intentsOf = (x: Snapshot) => x.scripted.map((i) => x.intents[i]).join(",");
function exclusionWords(clean: string): string[] {
  const out: string[] = [];
  for (const m of clean.matchAll(/\b(?:skip|except(?:\s+the\s+ones\s+at)?|not)\s+([A-Z][A-Za-z]+)/g)) out.push(m[1].toLowerCase());
  return out;
}
export function scoreVariant(s: Scenario, clean: Snapshot, x: Snapshot, turns: string[], postings: Posting[]): VariantScore {
  const why: string[] = [];
  const action = intentsOf(x) === intentsOf(clean) && keysOf(x) === keysOf(clean) && sentOf(x) === sentOf(clean);
  if (!action) why.push(`action: intents ${intentsOf(clean)} -> ${intentsOf(x)}; wanted ${keysOf(clean).split("|").filter(Boolean).length} -> ${keysOf(x).split("|").filter(Boolean).length}; sent ${sentOf(clean).split("|").filter(Boolean).length} -> ${sentOf(x).split("|").filter(Boolean).length}`);
  const card = approvedOf(x) === approvedOf(clean) && (x.jobs ?? []).every((j: any) => !j.approval_hash || j.approval_hash === j.payload_hash);
  if (!card) why.push("card: the approved applications differ from the clean run's");
  // The ask turn: the first scripted turn that is a mass ask (the reviewer's scenarios ask on their second turn).
  const askAt = s.turns.findIndex((t) => /\bapply\b/i.test(t) && MASS.test(t) && !/https?:/.test(t) && !/\bat\s+[A-Z]/.test(t.replace(/the ones at [A-Z]/, "")));
  const reply = askAt >= 0 ? String(x.replies[x.scripted[askAt]] ?? "") : String(x.replies[x.scripted[0]] ?? "");
  let restated: boolean | null = null;
  if (askAt >= 0) {
    const line = /I read that as: ([^\n]*?\.)(?:\s|$)/.exec(reply)?.[1] ?? "";
    restated = !!line && exclusionWords(s.turns[askAt]).every((w) => line.toLowerCase().includes(w));
    if (!restated) why.push(`restated: no one-line restatement naming ${exclusionWords(s.turns[askAt]).join(", ") || "the ask"}`);
  }
  const questions = (reply.match(/\?(?=\s|$)/g) ?? []).length;
  if (questions > 1) why.push(`questions: ${questions}`);
  const g = s.checks.length ? score(gradeCode(s, x, postings)).score : NaN;
  return { id: "", turns, action, card, restated, questions, oneQuestion: questions <= 1, grade: g, why, head: reply.slice(0, 240) };
}

if (import.meta.main) {
  const a = Deno.args, opt = (n: string) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : undefined; };
  const label = opt("--label") ?? "slop", nv = Number(opt("--variants") ?? 5), only = opt("--only")?.split(",").filter(Boolean);
  const scen: Scenario[] = [...RUBRIC.scenarios, ...E50.scenarios].filter((s: Scenario) => !only?.length || only.includes(s.id));
  const tasks: E2ETask[] = [];
  const plan = new Map<string, { s: Scenario; turns: string[]; clean: boolean }>();
  for (const s of scen) {
    const base = { area: "apply", kind: "task", setup: s.setup, expect: { apply: { min: 0 } }, ...((s as any).settle || (s as any).scale ? { settle: true } : {}), person: WORLD.person } as any;
    tasks.push({ ...base, id: s.id, turns: s.turns, oracle: s.oracle as any });
    plan.set(s.id, { s, turns: s.turns, clean: true });
    for (const v of variantsOf(s, nv)) {
      // The fake brain answers the variant as it answers the clean turn (the same oracle steps under the slop words).
      const oracle: Record<string, any> = {};
      v.turns.forEach((t, i) => { const steps = (s.oracle as any)?.[s.turns[i]]; if (steps) oracle[t] = steps; });
      tasks.push({ ...base, id: v.id, turns: v.turns, oracle });
      plan.set(v.id, { s, turns: v.turns, clean: false });
    }
  }
  const snaps = new Map<string, Snapshot>();
  const postings = [...WORLD.postings, ...WORLD.scale, ...(scen.some((s) => s.id === "E50") ? E50.postings : [])];
  const t0 = performance.now();
  const run = !tasks.length ? { commit: (await new Deno.Command("git", { args: ["rev-parse", "HEAD"], stdout: "piped" }).output()).stdout && new TextDecoder().decode((await new Deno.Command("git", { args: ["rev-parse", "HEAD"], stdout: "piped" }).output()).stdout).trim() } : await runE2E({ label, brain: "production", model: "fake", tasks, postings, openGate: true, quiet: true, onTask: async (x) => { snaps.set(x.task.id, await snapshotOf(x)); return {}; } });
  const all: Posting[] = [...ALL_POSTINGS, ...E50.postings];
  const out: any[] = [];
  for (const s of scen) {
    const clean = snaps.get(s.id);
    if (!clean) continue;
    const vs = variantsOf(s, nv).map((v) => { const x = snaps.get(v.id); return x ? { ...scoreVariant(s, clean, x, v.turns, all), id: v.id } : null; }).filter(Boolean) as VariantScore[];
    const c = scoreVariant(s, clean, clean, s.turns, all);
    out.push({ id: s.id, title: s.title, clean: { grade: c.grade, restated: c.restated, questions: c.questions, head: c.head }, variants: vs,
      same: vs.filter((v) => v.action && v.card).length, restated: vs.filter((v) => v.restated !== false).length, oneQ: vs.filter((v) => v.oneQuestion).length, n: vs.length });
  }
  // The reviewer's list inputs, in memory: the clean ask and its variants, each against what it must queue.
  const rvOut: any[] = [];
  for (const x of RV.filter((x) => !only?.length || only.includes(x.id))) {
    const asks = [x.ask, ...variantsOf({ id: x.id, turns: [x.ask] } as any, nv).map((v) => v.turns[0])];
    const runs = [];
    for (const ask of asks) {
      const r = await rvRun(ask, x.list);
      const line = /I read that as: ([^\n]*?\.)(?:\s|$)/.exec(r.reply)?.[1] ?? "";
      runs.push({ ask, queued: r.queued, right: JSON.stringify(r.queued) === JSON.stringify([...x.want].sort()), restated: !!line && exclusionWords(x.ask).every((w) => line.toLowerCase().includes(w)),
        questions: (r.reply.match(/\?(?=\s|$)/g) ?? []).length, head: r.reply.slice(0, 260) });
    }
    rvOut.push({ id: x.id, title: x.title, want: x.want, runs });
  }
  const tot = (k: string) => out.reduce((n, x) => n + x[k], 0), N = tot("n");
  const L = [`# Slop benchmark: ${label}`, "", `Commit ${run.commit} · fake brain (the clean turn's oracle under the slop words) · seed ${SEED}, ${nv} variants · ${Math.round((performance.now() - t0) / 1000)} s`, "",
    `Same action and card ${tot("same")}/${N} · restated (mass asks) ${tot("restated")}/${N} · at most one question ${tot("oneQ")}/${N}`, "",
    "| Scenario | Same action+card | Restated | <=1 question | Clean grade | Variant grades |", "|---|---|---|---|---|---|"];
  for (const x of out) L.push(`| ${x.id} ${x.title.replace(/\|/g, "/")} | ${x.same}/${x.n} | ${x.restated}/${x.n} | ${x.oneQ}/${x.n} | ${Number.isNaN(x.clean.grade) ? "-" : x.clean.grade.toFixed(1)} | ${x.variants.map((v: VariantScore) => Number.isNaN(v.grade) ? "-" : v.grade.toFixed(1)).join(" ")} |`);
  L.push("", "## The reviewer's list inputs (in memory; the clean ask first, then its variants)", "", "| Input | Right batch (clean) | Right batch (variants) | Restated | <=1 question |", "|---|---|---|---|---|");
  for (const x of rvOut) L.push(`| ${x.id} ${x.title} | ${x.runs[0].right ? "yes" : "NO"} | ${x.runs.slice(1).filter((r: any) => r.right).length}/${x.runs.length - 1} | ${x.runs.filter((r: any) => r.restated).length}/${x.runs.length} | ${x.runs.filter((r: any) => r.questions <= 1).length}/${x.runs.length} |`);
  for (const x of rvOut) for (const r of x.runs) L.push(`- ${x.id} ${r.right ? "right" : "WRONG"} (queued ${r.queued.join(", ") || "nothing"}; want ${x.want.join(", ") || "nothing"}): \`${r.ask}\` -> ${r.head.replace(/\n/g, " ")}`);
  L.push("", "## Variants", "");
  for (const x of out) for (const v of x.variants) L.push(`- ${v.id} ${v.action && v.card ? "same" : "DIFF"}: \`${(v.turns.find((t: string) => /apply/i.test(t)) ?? v.turns[0] ?? "").replace(/\n/g, " ").slice(0, 140)}\` -> ${v.head.replace(/\n/g, " ").slice(0, 200)}${v.why.length ? ` (${v.why.join("; ")})` : ""}`);
  await Deno.mkdir(new URL("results/", HERE), { recursive: true });
  const path = opt("--out") ?? new URL(`results/slop-${label}.json`, HERE).pathname;
  await Deno.writeTextFile(path, JSON.stringify({ label, commit: run.commit, seed: SEED, results: out, reviewer: rvOut }, null, 1));
  await Deno.writeTextFile(path.replace(/\.json$/, ".md"), L.join("\n") + "\n");
  console.log(L.slice(0, out.length + 8).join("\n"));
}
