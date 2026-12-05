// WO-135d: the coverage report says how much it could not read, and never claims a gap it cannot see (review of #968).
import { assert, assertEquals } from "jsr:@std/assert@1";
import { coverage, errorClass, firmGaps, report, type ReadStats, seasonOf } from "./coverage.ts";

const pool = [{ company: "Acme", title: "Software Engineer Intern", description: "Join us for Summer 2027 in Austin." }];
const dir = { boards: [{ company: "Acme", board_token: "acme", provider: "greenhouse", status: "live" }] };
const sets = { s: { label: "S", firms: [{ name: "Nobody Partners" }] } };
const stats = (read: number, failed: number, errors: Record<string, number> = {}): ReadStats => ({ boards: read + failed, read, failed, errors });

Deno.test("seasonOf reads the full description and the posting's own fields, and says where the season came from", () => {
  assertEquals(seasonOf({ title: "Software Engineer Intern", description: `${"x ".repeat(2000)} This is a Summer 2027 internship.` }), { season: "summer_2027", from: "description" });
  assertEquals(seasonOf({ title: "Analyst Intern (Fall 2027)" }), { season: "fall_2027", from: "title" });
  assertEquals(seasonOf({ title: "Analyst Intern", start_date: "2027-06-01" } as any), { season: "2027", from: "fields" });
  assertEquals(seasonOf({ title: "Analyst Intern" }).from, "unstated");
});

Deno.test("errors are classed", () => {
  assertEquals(errorClass(new Error("board fetch failed: HTTP 404")), "http 404");
  assertEquals(errorClass(new Error("The signal has been aborted")), "timeout");
});

Deno.test("any failed board marks every count and gap a LOWER BOUND, with the failure rate and the top error classes", () => {
  const md = report(coverage(pool), firmGaps(dir, sets), "test", stats(98, 2, { "http 404": 2 }));
  assert(md.includes("LOWER BOUND"));
  assert(/2(\.0)?% of boards failed/.test(md), md.slice(0, 300));
  assert(md.includes("http 404: 2"));
  assert(md.includes("Nobody Partners"));
});

Deno.test("above a 10% failure rate no gap is claimed", () => {
  const md = report(coverage(pool), firmGaps(dir, sets), "test", stats(80, 20, { timeout: 20 }));
  assert(md.includes("Gaps not claimed"));
  assert(!md.includes("Nobody Partners"));
});

Deno.test("no failures: no lower-bound mark", () => {
  assert(!report(coverage(pool), firmGaps(dir, sets), "test", stats(1, 0)).includes("LOWER BOUND"));
});
