// PAUSE ANSWERS FIRST (architect ruling, 2026-12-04; owner evidence of the same date): a live run with the account paused
// answered nearly every message with one pause paragraph. A pause holds only outbound effects (sends, submissions,
// follow-up waves); everything else is answered as if there were no pause. The prompts below are the run's 35, with
// personal details removed. Run: deno test -A --no-check tests/edge/pause-answers-first.test.ts
import { CareerHost } from "../../supabase/functions/_shared/career_host.js";
import { CareerAccess, CareerOnboarding, CareerRouter, CareerDoorstep, CareerReply, CareerContainment } from "../../supabase/functions/_shared/router_core.career.js";

function assert(v: unknown, m = "assertion failed"): asserts v { if (!v) throw new Error(m); }
const host = CareerHost.createCareerHost({ CareerAccess, CareerOnboarding, CareerRouter, CareerDoorstep, CareerReply, CareerContainment });
const NOW = Date.UTC(2026, 11, 4, 15);
type Mode = "none" | "account" | "queue";
const PAUSES: Record<Mode, unknown> = {
  none: undefined,
  account: { set: true, at: "2026-11-08T00:00:00Z", source: "account_control" }, // the account record's pause (career:account)
  queue: { set: true, at: "2026-11-08T00:00:00Z", by: "u1", scope: "all-queues" }, // the pause 141's halt sets in a thread
};
function turn(text: string, mode: Mode, extra: Record<string, unknown> = {}) {
  const ctx: any = { ...host.createTurnCtx({ userId: "u1", threadId: "t1", now: NOW, snapshot: null }), ...extra };
  if (PAUSES[mode]) ctx.globalPause = { ...(PAUSES[mode] as object) };
  return host.runTurn(text, ctx) as { intent?: string; reply?: string; sends?: number };
}

// The ones that would themselves send, submit or apply: the only asks a pause may hold.
const SEND_TYPE = ["send the email to the alum", "submit my application to the consulting internship", "send the follow-ups", "apply to the first one"];
const OTHER = [
  "I got rejected from Deloitte", "i feel like i am behind on everything and it is 1am", "that works perfectly", "711721",
  "remind me to call mom", "pick one of the consulting internships", "i bombed my interview today", "I got the offer from the startup!!",
  "thanks", "find me consulting internships in new york", "compare the two consulting internships", "draft a cold email to an alum at a bank",
  "what should i ask at the end of a coffee chat", "can you buy me a hoodie", "book me a haircut", "set up coffee with Sam", "yes",
  "ok sounds good", "what's my pipeline look like", "remind me friday to follow up with the recruiter", "help me prep for my case interview",
  "i also wanted to ask about the", "find me analyst roles and also can you", "how do i explain a gap on my resume",
  "what did i apply to this week", "make my resume better for consulting", "which one fits me better", "im so tired of this",
  "got a callback from the bank!", "plan my week of applications", "did anything go out",
];
const FILLER = /\bon it — |working on that now|looking for roles now/i;
const PAUSE = /\bpaus(e|ed|ing)\b/gi;
const pauseCount = (r: string) => (r.match(PAUSE) ?? []).length;
const words = (r: string) => r.split(/\s+/).filter(Boolean).length;
const questions = (r: string) => (r.match(/\?/g) ?? []).length;

Deno.test("fixtures: the run's 35 prompts", () => assert(SEND_TYPE.length + OTHER.length === 35, "35 prompts"));

for (const mode of ["account", "queue"] as const) {
  Deno.test(`paused (${mode}): an ask with no outbound effect is answered exactly as if there were no pause, with no pause line`, () => {
    const bad: string[] = [];
    for (const m of OTHER) {
      const paused = turn(m, mode), free = turn(m, "none");
      const r = String(paused.reply ?? "");
      if (r !== String(free.reply ?? "")) bad.push(`${m}: paused answer differs: ${r.slice(0, 120)}`);
      if (pauseCount(r) !== 0) bad.push(`${m}: mentions the pause: ${r.slice(0, 120)}`);
      if (paused.intent === "paused_hold" || paused.intent === "career_paused") bad.push(`${m}: held (${paused.intent})`);
      if (FILLER.test(r)) bad.push(`${m}: filler`);
    }
    assert(!bad.length, bad.join("\n"));
  });

  Deno.test(`paused (${mode}): a send-type ask is held in one short reply with exactly one pause line, never the pause alone`, () => {
    const bad: string[] = [];
    for (const m of SEND_TYPE) {
      const res = turn(m, mode), r = String(res.reply ?? "");
      if (res.intent !== "paused_hold" || (res.sends ?? 0) !== 0) bad.push(`${m}: not held: ${res.intent}`);
      if (pauseCount(r) !== 1) bad.push(`${m}: pause mentions ${pauseCount(r)}: ${r}`);
      const line = r.split(/(?<=[.!?])\s+/).filter((x) => PAUSE.test(x) && !(PAUSE.lastIndex = 0));
      if (line.length !== 1 || words(line[0]) > 12) bad.push(`${m}: the pause line is not one line of 12 words or fewer: ${r}`);
      if (words(r) > 25) bad.push(`${m}: ${words(r)} words`);
      if (questions(r) > 1) bad.push(`${m}: ${questions(r)} questions`);
      if (!/nothing was sent/i.test(r)) bad.push(`${m}: a send-type ask is told nothing was sent: ${r}`);
      if (r.replace(/[^.]*\bpaus[^.]*\.[^.]*\./i, "").trim().length === 0) bad.push(`${m}: the pause is the whole reply`);
      if (FILLER.test(r)) bad.push(`${m}: filler`);
      if (/covers every queue|say the word to lift|everything('s| is) paused/i.test(r)) bad.push(`${m}: the old pause paragraph`);
    }
    assert(!bad.length, bad.join("\n"));
  });

  Deno.test(`paused (${mode}): a bare yes while a payload waits for approval is held, since it would release the payload`, () => {
    const res = turn("yes", mode, { queueState: { status: "awaiting_approval", items: [{ queue_id: "q1" }], sends: 0 } });
    assert(res.intent === "paused_hold" && (res.sends ?? 0) === 0 && pauseCount(String(res.reply)) === 1, `${res.intent}: ${res.reply}`);
  });
}

Deno.test("not paused: no reply claims a pause the account doesn't have, and none carries filler", () => {
  const bad: string[] = [];
  for (const m of [...SEND_TYPE, ...OTHER]) {
    const res = turn(m, "none"), r = String(res.reply ?? "");
    if (pauseCount(r) !== 0 || res.intent === "paused_hold") bad.push(`${m}: ${r.slice(0, 120)}`);
    if (FILLER.test(r)) bad.push(`${m}: filler`);
  }
  assert(!bad.length, bad.join("\n"));
});

// D-114 (2026-12-05): on the staged path a paused turn that is not outbound may reach the brain, with every outbound tool
// withheld; a send-type ask is code's one-line hold, never the brain's.
import { PAUSED_WITHHELD_TOOLS, pausedToolPolicy, stagedDecision, stagedToolPolicy } from "../../supabase/functions/agent-chat/career_staged.ts";
Deno.test("D-114 staged path, account paused: outbound held by code; everything else may reach the brain without outbound tools", () => {
  const STAGED = { get: (k: string) => (k === "CAREER_BRAIN" ? "staged" : undefined) } as any;
  const bad: string[] = [];
  for (const m of [...SEND_TYPE, ...OTHER]) {
    const ctx: any = { ...host.createTurnCtx({ userId: "u1", threadId: "t1", now: NOW, snapshot: null }), globalPause: { ...(PAUSES.account as object) } };
    if (host.isHostControlled(m, ctx)) { bad.push(`${m}: the host claimed a non-control turn`); continue; }
    const d: any = stagedDecision({ env: STAGED, message: m, ctx, host, structured: false });
    if (SEND_TYPE.includes(m) && (d.brain || d.intent !== "paused_hold")) bad.push(`${m}: not held by code (${d.intent})`);
    if (d.brain) for (const w of PAUSED_WITHHELD_TOOLS) if (!pausedToolPolicy(stagedToolPolicy(d), true)!.withhold.includes(w)) bad.push(`${m}: ${w} offered`);
  }
  assert(!bad.length, bad.join("\n"));
});

// D-114 (journeys-r2 I2, journey 62): a Telegram "stop everything" paused the account; a web "apply to the <role> role at
// <Co>" then queued a posting. While paused, every apply path queues nothing and the reply says so and how to lift it.
import { applyTurn, PAUSED_APPLY_REPLY } from "../../supabase/functions/_shared/career_apply_chat.ts";
Deno.test("D-114: a paused account's apply ask queues nothing on the apply path, the router path and the brain path", async () => {
  const puts: unknown[] = [];
  const posting = { job_id: "j1", title: "Data Analyst", company: "Golf Analytics", url: "https://boards.greenhouse.io/golf/jobs/1", location: "Remote" };
  const deps: any = {
    userId: "u1", now: NOW, facts: [], apps: async () => [], postings: { search: async () => [posting] },
    wants: { put: async (_u: string, items: unknown[]) => { puts.push(...items); return { added: items, already: [] }; }, list: async () => [], queuedSince: async () => 0 },
  };
  for (const m of ["apply to the Data Analyst role at Golf Analytics", "apply to all of them", "apply to the first one", "https://boards.greenhouse.io/golf/jobs/1"]) {
    const r = await applyTurn({ ...deps, message: m, paused: true, shortlist: [posting] });
    assert(r && r.reply === PAUSED_APPLY_REPLY && r.status === "paused", `${m}: ${r?.reply}`);
    assert(/paused/.test(r.reply) && /nothing was queued/.test(r.reply) && /resume career work/.test(r.reply), r.reply);
  }
  assert(puts.length === 0, `${puts.length} posting(s) queued while paused`);
  assert(await applyTurn({ ...deps, message: "what's a good resume font?", paused: true }) === null, "a non-apply ask is not the apply turn's");
  // The router path: code's apply ask is held, nothing sent.
  for (const mode of ["account", "queue"] as const) {
    const r = turn("apply to the Data Analyst role at Golf Analytics", mode);
    assert(r.intent === "paused_hold" && !r.sends, `${mode}: ${r.intent} ${r.reply}`);
  }
  // The brain path: queue_applications is withheld while paused.
  assert(pausedToolPolicy(null, true)!.withhold.includes("queue_applications"), "brain offered queue_applications while paused");
});
