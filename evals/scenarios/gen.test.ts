// WO-135b: the generator's labels follow the text the person sent and the state the product can see (review of #964).
import { assert, assertEquals } from "jsr:@std/assert@1";
import { ruleViolations, scenario } from "./gen.ts";

const first = (f: (s: ReturnType<typeof scenario>) => boolean, n = 50_000) => { for (let i = 0; i < n; i++) { const s = scenario(i); if (f(s)) return s; } throw new Error("none found"); };
const ask = (s: ReturnType<typeof scenario>) => s.turns.slice(s.ask_from).join(" ");

Deno.test("SC0000044: 'remote' misheard as 'remove' is no place; with none on record, the one question is where", () => {
  const s = scenario(44);
  assert(ask(s).includes("remove only"));
  assertEquals([s.heard.place, s.labels.filters.remote, s.labels.questions.which], [false, false, "where"]);
});

Deno.test("'around Angeles like the': the city did not survive, so no city filter from the ask", () => {
  const s = first((x) => ask(x).includes("around Angeles like the"));
  assertEquals([s.heard.place, s.labels.filters.city === "Los Angeles"], [false, false]);
});

Deno.test("'anywhere in the sorry i meant states': the place phrase was broken, so no US-only filter from the ask", () => {
  const s = first((x) => ask(x).includes("anywhere in the sorry i meant states"));
  assertEquals([s.heard.place, s.labels.filters.us_only], [false, false]);
});

Deno.test("a major on record neither fills the family nor suppresses the role question", () => {
  const s = first((x) => x.intent === "find" && !x.want.family_said && x.who.on_record.includes("major"));
  assertEquals([s.labels.filters.family, s.labels.questions.which], [null, "role"]);
});

Deno.test("no label depends on a resume the harness cannot hold: every plain apply is a refuse with the resume question", () => {
  for (let i = 0; i < 20_000; i++) {
    const s = scenario(i);
    assertEquals(s.who.resume, false);
    if (s.intent === "apply" && s.variant === "plain") assertEquals([s.labels.action, s.labels.questions.which], ["refuse", "resume"]);
  }
});

Deno.test("apply, research and prep carry no place filter unless a place was said; no rule violations in 100,000", () => {
  const s = first((x) => ["apply", "research", "prep"].includes(x.intent) && x.who.on_record.includes("city"));
  assertEquals([s.labels.filters.city, s.labels.filters.remote, s.labels.filters.us_only], [null, false, false]);
  let bad = 0;
  for (let i = 0; i < 100_000; i++) bad += ruleViolations(scenario(i)).length ? 1 : 0;
  assertEquals(bad, 0);
});
