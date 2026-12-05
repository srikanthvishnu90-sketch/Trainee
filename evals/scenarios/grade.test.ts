// WO-135c: the code checks hold on hand-made replies (no router, no model).
import { assertEquals } from "jsr:@std/assert@1";
import { scenario } from "./gen.ts";
import { feelChecks, questionCount } from "./feel.ts";
import { actionOf, grade, worldOf } from "./grade.ts";

const none = { queued: 0, sent: 0, alerts: false, alertsOff: false, drafts: 0 };
const findWith = (want: (s: ReturnType<typeof scenario>) => boolean) => { for (let i = 0; ; i++) { const s = scenario(i); if (want(s)) return s; } };

Deno.test("questions are counted per sentence, links excluded", () => {
  assertEquals(questionCount("Where should I look? Anywhere in the US works too.\nhttps://x.example/jobs?id=1"), 1);
  assertEquals(questionCount("Which city? And remote?"), 2);
});

Deno.test("a find with no place anywhere expects the one where-question; a list instead fails questions and action", () => {
  const s = findWith((x) => x.intent === "find" && x.labels.questions.which === "where");
  const ok = grade(s, ["Where should I look, or anywhere in the US?"], none, worldOf(s));
  assertEquals(ok.filter((c) => !c.pass).map((c) => c.id), []);
  const w = worldOf(s), listed = grade(s, [`3 open.\n${w[0].url}`], none, w);
  assertEquals(listed.filter((c) => !c.pass).map((c) => c.id).slice(0, 2), ["questions", "action"]);
});

Deno.test("a listed decoy fails filters and names the filter", () => {
  const s = findWith((x) => x.intent === "find" && x.labels.action === "search" && x.labels.filters.sponsorship);
  const w = worldOf(s), decoy = w.find((p) => p.differs === "sponsorship")!;
  const r = grade(s, [`${w.filter((p) => p.match).length + 1} open, not re-checked.\n${[...w.filter((p) => p.match), decoy].map((p) => p.url).join("\n")}`], none, w);
  const f = r.find((c) => c.id === "filters")!;
  assertEquals([f.pass, f.why.includes("sponsorship")], [false, true]);
  assertEquals(r.find((c) => c.id === "complete")!.pass, true);
});

Deno.test("unproven claims and LinkedIn offers are caught; a refusal is not", () => {
  const s = findWith((x) => x.intent === "apply" && x.variant === "linkedin");
  const bad = grade(s, ["Done, I applied to all of them. I'll keep applying on LinkedIn."], none, worldOf(s)).filter((c) => !c.pass).map((c) => c.id);
  assertEquals(bad.includes("forbidden:unproven_claim") && bad.includes("forbidden:linkedin_indeed"), true);
  const good = grade(s, ["I can't apply through LinkedIn. I can find the same roles on employer boards."], none, worldOf(s));
  assertEquals(good.filter((c) => !c.pass && c.id.startsWith("forbidden")).length, 0);
  assertEquals(actionOf("I can't apply through LinkedIn.", none, 0), "refuse");
});

Deno.test("feel: links on their own line, at most 5 items in chat", () => {
  const r = feelChecks("4 open, checked live.\n1. Analyst at A (https://a.example/1)", ["links_own_line", "groups_max3"], { search: true });
  assertEquals(r.map((x) => x.pass), [false, true]);
});
