// SLOP-3 (internal slop test on the staged brain): after a data analyst search in Houston, "no wait i meant remote not houston"
// searched the role "its wait meant (remote)". A correction of the last search's constraints changes only those constraints and
// keeps the role from the last search; filler words (wait, meant, no, its, actually, ok so, pls, u, rn) never become role words.
// Pure parse (search_correction.ts, career_search_judge.ts askFor, posting_constraints.ts searchTextOf) and the router's own
// follow-up read (142 handleDiscoveryDelta), on the deployed bundle. No model, no network.
//   deno test -A --no-check tests/edge/slop-search-correction.test.ts
import assertNode from "node:assert/strict";
import * as core from "../../supabase/functions/_shared/router_core.career.js";
import { CareerHost } from "../../supabase/functions/_shared/career_host.js";
import { correctedAsk, correctionOf } from "../../supabase/functions/_shared/search_correction.ts";
import { askFor } from "../../supabase/functions/_shared/career_search_judge.ts";
import { searchTextOf } from "../../supabase/functions/_shared/posting_constraints.ts";

const ok = (v: unknown, m?: string) => assertNode.ok(v, m);
const eq = (a: unknown, b: unknown, m?: string) => assertNode.deepStrictEqual(a, b, m);
const NOW = Date.now();
const LIMITS = { bands: null, pay: null, company: null, term: null, needsSponsor: false };
const last = (role = "data analyst", place: string | null = "Houston") => ({ lastAsk: { role, place, remote: false, remoteOnly: false, limits: { ...LIMITS } }, lastAskAt: NOW - 60_000 });
const FILLER = /\b(?:wait|meant|mean|no|its|it's|actually|ok|okay|so|pls|plz|u|rn|um|uh|hmm|sorry|oops|lol|nah)\b/;

const TO_REMOTE = [
  "no wait i meant remote not houston",
  "no wait i meant remote, not houston",
  "actually i meant remote not houston",
  "ok so i meant remote not houston pls",
  "wait no i meant remote instead of houston",
  "sorry i meant remote roles not houston",
  "nah i meant remote, not in houston",
  "i meant remote not houston rn",
  "remote not houston",
];
Deno.test("SLOP-3a 'i meant remote not <place>' is a remote-only correction: the role of the last search is kept, the place dropped", () => {
  for (const m of TO_REMOTE) {
    const c = correctionOf(m);
    ok(c && c.remoteOnly, `${m}: read as remote only: ${JSON.stringify(c)}`);
    const fixed = correctedAsk(m, last(), NOW);
    ok(fixed, m);
    eq(fixed!.ask.role, "data analyst", `${m}: the role is the last search's`);
    eq([fixed!.ask.remote, fixed!.ask.remoteOnly, fixed!.ask.place], [true, true, null], m);
    const said = askFor(m, { intent: "career_discovery" }, last());
    eq(said?.ask.role, "data analyst", `${m}: askFor keeps the role: ${JSON.stringify(said?.ask)}`);
  }
});

const TO_PLACE: [string, string][] = [
  ["no wait i meant austin not houston", "Austin"],
  ["actually i meant Denver, not houston", "Denver"],
  ["ok so i meant chicago instead of houston", "Chicago"],
  ["wait i meant seattle pls", "Seattle"],
  ["no i meant dallas not houston", "Dallas"],
  ["sorry i meant boston, not houston", "Boston"],
];
Deno.test("SLOP-3b 'i meant <place> not <place>' changes only the place; the role is kept", () => {
  for (const [m, place] of TO_PLACE) {
    const fixed = correctedAsk(m, last(), NOW);
    ok(fixed, `${m}: a correction`);
    eq([fixed!.ask.role, fixed!.ask.place, fixed!.ask.remote], ["data analyst", place, false], m);
  }
});

Deno.test("SLOP-3c a role correction keeps the role words only: no filler is a role word", () => {
  for (const [m, role] of [["no wait i meant data scientist roles", "data scientist"], ["actually i meant ux designer pls", "ux designer"], ["ok so i meant product analyst not data analyst", "product analyst"], ["sorry i meant software engineer roles rn", "software engineer"], ["nah i meant marketing coordinator", "marketing coordinator"], ["wait i meant financial analyst, not data analyst", "financial analyst"]] as const) {
    const fixed = correctedAsk(m, last(), NOW);
    ok(fixed, m);
    eq(fixed!.ask.role, role, m);
    eq(fixed!.ask.place, "Houston", `${m}: the place is kept`);
  }
});

Deno.test("SLOP-3d filler words never become role words in a search read from the message", () => {
  for (const m of ["no wait i meant remote not houston", "its wait meant remote", "ok so pls find u data analyst jobs rn", "um actually find me remote marketing jobs pls", "no wait find nurse jobs in Austin", "hmm ok so u got any ux designer roles in Denver"]) {
    const st = searchTextOf(m);
    ok(!FILLER.test(st.role), `${m}: role "${st.role}"`);
  }
  // A place the person says NOT to search is not the search's place.
  eq(searchTextOf("no wait i meant remote not houston").place, null);
});

// The router's own follow-up read (handleDiscoveryDelta), as the router path speaks it.
const host = (CareerHost as any).createCareerHost({ CareerAccess: (core as any).CareerAccess, CareerOnboarding: (core as any).CareerOnboarding, CareerRouter: (core as any).CareerRouter, CareerDoorstep: (core as any).CareerDoorstep, CareerReply: (core as any).CareerReply, CareerContainment: (core as any).CareerContainment });
Deno.test("SLOP-3e the router's follow-up: 'i meant remote not houston' keeps the role, goes remote only, and drops Houston", () => {
  for (const m of TO_REMOTE.filter((x) => /meant/.test(x))) {
    const ctx = host.createTurnCtx({ userId: "u-slop3", threadId: "t-slop3", now: Date.parse("2026-11-04T22:20:00Z"), snapshot: null, accountPersistence: true });
    host.runTurn("find data analyst jobs in Houston", ctx);
    const out = host.runTurn(m, ctx);
    const r = String(out.reply);
    ok(!/the role is .*(?:remote|houston|wait|meant)/i.test(r), `${m}: no garbled role: ${r}`);
    ok(!/\b(?:wait|meant|its)\b/i.test(r.replace(/\bI meant\b/g, "")), `${m}: no filler read back: ${r}`);
    ok(/remote only/i.test(r), `${m}: remote only: ${r}`);
    const p = ctx.discovery && ctx.discovery.lastParams;
    ok(p && /data analyst/.test(String(p.roleText)) && !p.whereText, `${m}: ${JSON.stringify(p)}`);
  }
});
