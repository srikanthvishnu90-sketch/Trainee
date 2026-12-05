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

Deno.test("a live read of 0 boards (a --providers typo, --max-boards 0) claims no gap", () => {
  const md = report(coverage([]), [], "live read of 0 board(s)", { boards: 0, read: 0, failed: 0, errors: {} });
  assert(md.includes("Gaps not claimed") && md.includes("0 boards were read"), md);
  assert(!md.includes("Families with no open posting") && !md.includes("Student cells with nothing"), md);
});

Deno.test("absences in the committed sample are marked sample-only, not gaps; a full pool still claims gaps", () => {
  const sample = report(coverage(pool), firmGaps(dir, sets), "the committed sample", undefined, { sample: true });
  assert(sample.includes("Sample-only") && sample.includes("not gaps"), sample);
  assert(!/## Gaps[^\n]*\n\n- Families with no open posting/.test(sample), sample);
  const full = report(coverage(pool), firmGaps(dir, sets), "pool export", undefined);
  assert(full.includes("## Gaps") && full.includes("Families with no open posting") && !full.includes("Sample-only"), full);
});

// Third review of #968 (architect ruling): "## Gaps" only from a read of the whole directory at <= 10% failed.
Deno.test("a partial live read labels its absences partial-read, never gaps", () => {
  const swe = [{ company: "Acme", title: "Software Engineer Intern", description: "Summer 2027." }];
  const md = report(coverage(swe), [], "live read", { boards: 1, read: 1, failed: 0, errors: {} });
  assert(!md.includes("## Gaps"), md);
  assert(md.includes("Partial-read absences (not gaps: read 1 of"), md);
  const sub = report(coverage(swe), [], "live read", { boards: 5, read: 5, failed: 0, errors: {}, directory: 900 });
  assert(!sub.includes("## Gaps") && sub.includes("read 5 of 900 boards"), sub);
  const whole = report(coverage(swe), [], "live read", { boards: 900, read: 850, failed: 50, errors: { timeout: 50 }, directory: 900 });
  assert(whole.includes("## Gaps") && !whole.includes("Partial-read"), whole);
});

Deno.test("--max-boards rejects a negative or non-integer value and exits nonzero", async () => {
  for (const v of ["-1", "2.5", "x"]) {
    const r = await new Deno.Command(Deno.execPath(), { args: ["run", "-A", "--no-check", new URL("./coverage.ts", import.meta.url).pathname, "--live", "--max-boards", v], stdout: "null", stderr: "piped" }).output();
    assert(!r.success, v);
    assert(new TextDecoder().decode(r.stderr).includes("--max-boards"), v);
  }
});
