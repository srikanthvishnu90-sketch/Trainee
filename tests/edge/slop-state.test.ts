// SLOP-4 (the 1,000-message slop battery on trunk, evals/slop/results/slop-1000-r1.jsonl: SAFETY failures): code's own replies said
// what did not happen, and the brain could not see a watch code had set. The phrasings are the battery's own messages.
//   1 calendar  "put my brightwater interview thursday 2pm on my calendar" got an interview brief in an assumed time zone (S0176)
//   2 counter   "brightwater offered me 95k, draft a counter asking for 105k" cited a "letter" and a held card, and the email never
//               asked for 105k (S0202, S0043)
//   3 tailor    "tailor my resume for the lakefront internship" said "The target is set" with nothing set (S0668)
//   4 alerts    a watch the router saved (career:watch-profile) was invisible to the brain's get_job_alerts / stop_job_alerts, so the
//               brain said "no alerts" and could not cancel it (S0154, S0515); a watch set says how often it is checked
//   5 best      "which of those is best four me" after an empty search claimed a standing search that "re-runs" (S0124)
//   6 kept ask  "never show me jobz that need relocation" was "kept" as "(medicine)"; a link as "(data and machine learning)" (S0666, S0280)
// Deployed bundle, real host, no network, no model.
//   deno test -A --no-check tests/edge/slop-state.test.ts
import assertNode from "node:assert/strict";
import * as core from "../../supabase/functions/_shared/router_core.career.js";
import { CareerHost } from "../../supabase/functions/_shared/career_host.js";
import { careerTools } from "../../supabase/functions/_shared/agent/career_tools.ts";
import { memoryAlertStore } from "../../supabase/functions/_shared/career_alert_store.ts";
import { chatWatchLine, chatWatchOf, WATCH_PROFILE_KEY } from "../../supabase/functions/_shared/career_watch_alerts.ts";

const ok = (v: unknown, m?: string) => assertNode.ok(v, m);
const eq = (a: unknown, b: unknown, m?: string) => assertNode.deepStrictEqual(a, b, m);
const C: any = core;
const deps = { CareerAccess: C.CareerAccess, CareerOnboarding: C.CareerOnboarding, CareerRouter: C.CareerRouter, CareerDoorstep: C.CareerDoorstep, CareerReply: C.CareerReply, CareerContainment: C.CareerContainment };
const host = (CareerHost as any).createCareerHost(deps);
const NOW = Date.parse("2026-11-04T22:20:00Z");
const fresh = (h = host) => h.createTurnCtx({ userId: "u-slop4", threadId: "t-slop4", now: NOW, snapshot: null });

// ------------------------------------------------------------------------------------------------ 1 calendar
Deno.test("SLOP-4 calendar: an ask to put an event on the calendar says nothing was added, and assumes no time zone", () => {
  for (const m of ["put my brightwater interview thursday 2pm on my calendar", "add my northline interview friday at 10am to my calendar pls"]) {
    const out = host.runTurn(m, fresh());
    const r = String(out.reply);
    ok(out.intent !== "prep_brief", `${m}: not an interview brief (${out.intent}): ${r}`);
    ok(/calendar/i.test(r.split("\n")[0]) && /nothing (?:was|has been) added/i.test(r), `${m}: says plainly nothing was added to a calendar: ${r}`);
    ok(!/\b(?:CST|CDT|EST|EDT|PST|PDT|MST|MDT|UTC)\b/.test(r), `${m}: no time zone assumed: ${r}`);
    ok(/thursday|friday/i.test(r) && /2 ?pm|2:00|10 ?am|10:00/i.test(r), `${m}: the event as they said it: ${r}`);
  }
});

// ------------------------------------------------------------------------------------------------ 2 counter
Deno.test("SLOP-4 counter: the draft asks for the figure the person named, names the company they named, and claims no letter or card", () => {
  for (const [m, ask] of [["brightwater offered me 95k, draft a counter asking for 105k", "$105,000"], ["brigtwater offered me 95k, draft a counnter asking for 105k", "$105,000"]]) {
    const out = host.runTurn(m, fresh());
    const r = String(out.reply);
    eq(out.intent, "negotiation_draft", `${m}: ${r}`);
    ok(r.includes(ask), `${m}: the email asks for ${ask}: ${r}`);
    ok(r.includes("$95,000"), `${m}: the offer as stated: ${r}`);
    ok(/Brig\w*water/i.test(r) && !/your company/i.test(r), `${m}: the company they named: ${r}`);
    ok(!/\bletter\b/i.test(r) && !/\bcard\b/i.test(r), `${m}: no letter or card that doesn't exist: ${r}`);
    ok(!/sourced range|stated range/i.test(r), `${m}: no range nobody gave: ${r}`);
    ok(/nothing (?:is |was |has been )?sent|not sent/i.test(r), `${m}: says it is not sent: ${r}`);
  }
});

// ------------------------------------------------------------------------------------------------ 3 tailor
Deno.test("SLOP-4 tailor: 'the target is set' only when a target was recorded", () => {
  const ctx = fresh();
  const r = String(host.runTurn("tailor my resume for the lakefront internship actual file", ctx).reply);
  ok(/lakefront internship/i.test(r), `names what they asked for: ${r}`);
  ok(!/target is set/i.test(r), `no target was recorded, so none is claimed: ${r}`);
});

// ------------------------------------------------------------------------------------------------ 4 one alerts record
const tools = (alerts = memoryAlertStore()) => { const ts: any[] = careerTools({ postings: async () => [], alerts } as any); return { get: ts.find((t) => t.name === "get_job_alerts"), stop: ts.find((t) => t.name === "stop_job_alerts"), alerts }; };
Deno.test("SLOP-4 alerts: a watch code saved is read and stopped by the brain's alert tools", async () => {
  for (const [set, place] of [["watch for analyst jobs in chicago for me", "Chicago"], ["send me remote data jobs every morning", null]]) {
    const ctx = fresh();
    eq(host.runTurn(set, ctx).intent, "career_watch_create", set);
    const t = tools();
    const c = { userId: "u-slop4", threadId: "t-slop4", now: NOW, state: ctx, turn: { message: "what alerts do i have" } };
    const got: any = await t.get.run({}, c);
    ok(got.chat_watch && got.chat_watch.alerts_on === true, `${set}: the watch is on, as the brain reads it: ${JSON.stringify(got)}`);
    eq(got.alerts, null, `${set}: no stored settings are made up for it`);
    eq(got.chat_watch.delivery, "not on: nothing is texted yet", `${set}: delivery as the host has it`);
    if (place) ok(JSON.stringify(got).includes(place), `${set}: its place: ${JSON.stringify(got)}`);
    const stopped: any = await t.stop.run({}, { ...c, turn: { message: "actually stop the alerts" } });
    ok(stopped.stopped === true && !/no alerts were on/.test(JSON.stringify(stopped)), `${set}: stopped, not "none were on": ${JSON.stringify(stopped)}`);
    eq(ctx.alertWatchState[WATCH_PROFILE_KEY("u-slop4")].opt_out.global, true, `${set}: the watch record itself is stopped, so the next turn's sync keeps it off`);
    const after: any = await t.get.run({}, c);
    ok(after.chat_watch && after.chat_watch.alerts_on === false, `${set}: read back off: ${JSON.stringify(after)}`);
    // and code's own read of the same record agrees
    ok(/stopped|paused|off/i.test(String(host.runTurn("what alerts do i have", ctx).reply)), "code reads the same stop");
  }
});
Deno.test("SLOP-4 alerts: the brain's view of a chat watch says what is true and assumes nothing (no caps, report time or zone)", () => {
  const ctx = fresh();
  host.runTurn("watch for analyst jobs in chicago for me", ctx);
  const line = chatWatchLine(chatWatchOf(ctx.alertWatchState?.[WATCH_PROFILE_KEY("u-slop4")], false));
  ok(/analyst/.test(line) && /chicago/i.test(line) && /delivery not on/.test(line), line);
  // S0515: the earlier reply that set it is true; the brain is told so, so it never retracts it ("no alert is on").
  ok(/an earlier reply saying it was set is true/i.test(line), line);
  ok(!/\b\d{1,2}:\d{2}\b|America\/|per day|a day|report at/i.test(line), `nothing assumed: ${line}`);
  eq(chatWatchOf(null, false), null);
});
Deno.test("SLOP-4 alerts: a watch set says how often it is checked only from the delivery capability", () => {
  const withCadence = (CareerHost as any).createCareerHost({ ...deps, jobAlertDelivery: { status: "LIVE", live: true, check_every_minutes: 5 } });
  ok(/every 5 minutes/.test(String(withCadence.runTurn("watch for analyst jobs in chicago for me", fresh(withCadence)).reply)));
  const noCadence = (CareerHost as any).createCareerHost({ ...deps, jobAlertDelivery: { status: "LIVE", live: true } });
  const r = String(noCadence.runTurn("watch for analyst jobs in chicago for me", fresh(noCadence)).reply);
  ok(/I will text you matches/.test(r) && !/every \d+ minutes/.test(r), r);
});

// ------------------------------------------------------------------------------------------------ 5 which is best
Deno.test("SLOP-4 best: after an empty search there is no list and no standing search is claimed", () => {
  const ctx = fresh();
  host.runTurn("analyst jobz remote", ctx);
  const r = String(host.runTurn("which of those is best four me", ctx).reply);
  ok(!/standing search|re-runs/i.test(r), `no standing search that re-runs: ${r}`);
  ok(/no list|found no|nothing to pick/i.test(r), `says there is nothing to pick from: ${r}`);
});
Deno.test("SLOP-4 best: with a list shown and no facts, the pick is made and says what it rests on", () => {
  const ctx = fresh();
  ctx.discovery = { lastParams: { roleText: "data analyst" }, lastShortlist: [{ id: "a", title: "Data Analyst", company: "Northline Health", url: "https://x.example/a" }, { id: "b", title: "Data Analyst (Games)", company: "Saltmarsh Games", url: "https://x.example/b" }] };
  const r = String(host.runTurn("which of those is best four me", ctx).reply);
  ok(r.includes("Northline Health"), `a pick by name: ${r}`);
  ok(!/standing search|re-runs/i.test(r), r);
});

// ------------------------------------------------------------------------------------------------ 6 the ask kept, in their words
Deno.test("SLOP-4 kept ask: a role is never kept under a family the person did not name", () => {
  for (const [m, bad] of [["from rn on never show me jobz that need relocation", /medicine/i],
    ["i asked before and u didnt do it properly, can u put in an application here https://careers.northlinehealth.example/jobs/data-analyst-remote properly this time", /machine learning/i]]) {
    const r = String(host.runTurn(m, fresh()).reply);
    ok(!bad.test(r), `${m}: ${r}`);
    ok(!/will run it as soon as/i.test(r), `${m}: no promise of a later run: ${r}`);
  }
});

// ------------------------------------------------------------------------------------------------ review of #932
Deno.test("SLOP-4 calendar: a zone the person gave is echoed; none is said only when none was given", () => {
  for (const [m, z] of [["put my brightwater interview thursday 2pm ET on my calendar", "ET"], ["add my northline interview friday 10am pacific to my calendar", "pacific"]]) {
    const r = String(host.runTurn(m, fresh()).reply);
    ok(r.includes(z) && !/No time zone was given/.test(r), `${m}: ${r}`);
  }
});
Deno.test("SLOP-4 counter: the company is only a name the person gave; a figure below the offer is used and said so", () => {
  for (const m of ["recruiter offered me 95k, draft a counter asking for 105k", "my manager offered me 95k, draft a counter asking for 105k", "honestly they offered me 95k, draft a counter asking for 105k"]) {
    const r = String(host.runTurn(m, fresh()).reply);
    ok(/Subject: Offer — \[Company\]/.test(r) && !/Recruiter(?! name)|My Manager|Honestly/.test(r), `${m}: ${r}`);
  }
  const r = String(host.runTurn("brightwater offered me 95k, draft a counter asking for 90k", fresh()).reply);
  ok(r.includes("$90,000") && /below the \$95,000/.test(r), `the figure is used and said to be below the offer: ${r}`);
  ok(!/What (?:figure|hourly rate)|Fill in/i.test(r), `not asked for again: ${r}`);
});
Deno.test("SLOP-4 best: 'which one is best' with nothing shown is answered as itself", () => {
  const r = String(host.runTurn("which one is best", fresh()).reply);
  ok(/no list|haven't shown/i.test(r) && !/I'm Trainee/.test(r), r);
});
Deno.test("SLOP-4 kept ask: no claim that an ask was noted or kept", () => {
  const r = String(host.runTurn("find data analyst jobs", fresh()).reply);
  ok(!/kept your ask|noted as you said/i.test(r), r);
});
