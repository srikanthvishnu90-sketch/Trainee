// WO-134 (a), the ask-minimizer (search_ask_min.ts over career_search_judge.ts askFor): a role search asks only what changes the
// result set, at most one question in one message, and never what the message, the record or the thread already holds.
// Pure parse and plan; no model, no network.
//   deno test -A --no-check tests/edge/career-wo134-ask.test.ts
import assertNode from "node:assert/strict";
import { askFor } from "../../supabase/functions/_shared/career_search_judge.ts";
import { ASK_ABOVE, pendingPlaceAsk, placeOnRecord, planSearchAsk, spreadOf } from "../../supabase/functions/_shared/search_ask_min.ts";

const ok = (v: unknown, m?: string) => assertNode.ok(v, m);
const eq = (a: unknown, b: unknown, m?: string) => assertNode.deepStrictEqual(a, b, m);
const NOW = Date.now();
// Many matches over many places: the case where a place changes what is shown.
const WIDE = spreadOf(Array.from({ length: 40 }, (_, i) => ({ location: ["Chicago, IL", "New York, NY", "Boston, MA", "Dallas, TX", "Remote"][i % 5] })));
const NARROW = spreadOf([{ location: "Chicago, IL" }, { location: "Chicago, IL" }, { location: "Remote" }]);
const questions = (s: string | null) => (String(s ?? "").match(/\?/g) ?? []).length;
const plan = (message: string, profile: any = null, prior: any = null, spread = WIDE) => {
  const said = askFor(message, null, prior);
  ok(said, `parsed as a role search: ${message}`);
  return planSearchAsk({ message, ask: said!.ask, profile, prior, spread });
};

const ZERO = [
  "consulting internship summer 2027 in chicago",
  "any SWE new grad roles in NYC",
  "remote product manager roles",
  "strategy consulting internship in boston or remote",
  "new grad data science jobs in seattle",
  "consulting internships anywhere in the us",
  "find me data analyst jobs in Austin",
  "investment banking analyst internship 2027 in new york",
  "marketing internships in los angeles",
  "remote only data analyst jobs",
  "software engineering internship summer 2027 anywhere",
  "hey i'm looking for a consulting internship for 2027 in Chicago",
];
const ONE = [
  "hey i'm looking for a consulting internship for 2027",
  "consulting internship 2027",
  "i want a software engineering internship next summer",
  "investment banking analyst internship 2027",
  "marketing internships",
  "looking for summer 2027 finance internships",
  "find me data analyst jobs",
  "any consulting internships for 2027",
  "management consulting internship summer 2027",
  "product management internship 2027",
  "new grad software engineer roles",
];

Deno.test("WO-134 a: a place, remote or anywhere in the message: no question (10+ phrasings)", () => {
  ok(ZERO.length >= 10);
  for (const m of ZERO) { const p = plan(m); eq(p.question, null, m); }
});

Deno.test("WO-134 a: no place anywhere and many matches over many places: exactly one question, about where (10+ phrasings)", () => {
  ok(ONE.length >= 10);
  for (const m of ONE) {
    const p = plan(m);
    ok(p.question, m);
    eq(questions(p.question), 1, `one question mark: ${p.question}`);
    ok(/\bwhere\b/i.test(p.question!) && /anywhere in the US/i.test(p.question!), p.question!);
    // Never asks back what the message gave: role, program type, season.
    ok(!/\b(?:what|which) (?:role|kind|type|field|year|season|level)\b/i.test(p.question!), p.question!);
  }
});

Deno.test("WO-134 a: a location on record (preference, confirmed fact or goal) is used, never asked", () => {
  const records = [
    { preferences: { locations: ["Chicago, IL"] } },
    { facts: [{ kind: "location", text: "New York", status: "confirmed" }] },
    { facts: [{ kind: "goal", text: "consulting internship in Seattle", status: "confirmed" }] },
    { preferences: { remote: "remote" } },
  ];
  for (const r of records) {
    const p = plan("consulting internship 2027", r);
    eq(p.question, null, JSON.stringify(r));
    eq(p.from, "record");
    ok(p.ask.place || p.ask.remote, JSON.stringify(p.ask));
  }
  eq(placeOnRecord({ facts: [{ kind: "location", text: "Denver", status: "rejected" }] }), null, "a rejected fact is not the record");
  // D-007: a stated-but-unconfirmed place is not the record, and basics carry no confirmation.
  eq(placeOnRecord({ facts: [{ kind: "location", text: "Denver", status: "stated" }] }), null);
  eq(placeOnRecord({ facts: [{ kind: "goal", text: "consulting in Denver" }] }), null);
  eq(placeOnRecord({ basics: { location: "Boston, MA" } }), null);
  ok(plan("consulting internship 2027", { facts: [{ kind: "location", text: "Denver", status: "stated" }] }).question, "unconfirmed: the question is still asked");
});

Deno.test("WO-134 a: the thread's last search place is used, never asked again", () => {
  const prior = { lastAsk: { role: "data analyst", place: "chicago", remote: false }, lastAskAt: NOW - 60_000 };
  const p = plan("consulting internship 2027", null, prior);
  eq(p.question, null); eq(p.from, "thread"); eq(p.ask.place, "chicago");
});

Deno.test("WO-134 a: when a place would not change the set, nothing is asked", () => {
  for (const m of ONE) eq(plan(m, null, null, NARROW).question, null, m);
  eq(plan("consulting internship 2027", null, null, { total: ASK_ABOVE, places: 9 }).question, null, "no more than one reply lists");
  eq(plan("consulting internship 2027", null, null, null as any).question, null, "spread not read: search, never block");
});

Deno.test("WO-134 a: the answer to the place question completes the waiting search; nothing is asked twice", () => {
  const pending = { pendingAsk: { role: "consulting", place: null, remote: false, limits: { bands: ["intern"] } }, pendingAskAt: NOW - 30_000 };
  const cases: [string, string | null, boolean][] = [["chicago", "chicago", false], ["nyc", "new york", false], ["in Boston", "boston", false], ["remote", null, true],
    ["boston or remote", "boston", true], ["anywhere", null, false], ["anywhere in the US", null, false], ["the US", null, false]];
  for (const [m, place, remote] of cases) {
    const a = pendingPlaceAsk(m, pending, NOW);
    ok(a, m); eq(a!.role, "consulting"); eq(a!.place, place, m); eq(a!.remote, remote, m);
    // The completed ask now has a place (or "anywhere"): its plan asks nothing more.
    const again = planSearchAsk({ message: m, ask: a!, profile: null, prior: null, spread: WIDE });
    if (place || remote) eq(again.question, null, m);
  }
  // Through askFor too: the answer is a search, not a new turn.
  eq(askFor("chicago", null, pending)?.ask.place, "chicago");
  eq(pendingPlaceAsk("what does it pay?", pending, NOW), null);
  eq(pendingPlaceAsk("actually find me marketing jobs", pending, NOW), null);
  eq(pendingPlaceAsk("chicago", { ...pending, pendingAskAt: NOW - 3_600_000 }, NOW), null, "expired");
  eq(pendingPlaceAsk("chicago", null, NOW), null);
});
