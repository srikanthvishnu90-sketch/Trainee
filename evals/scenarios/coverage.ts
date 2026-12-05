// WO-135d: the sourcing coverage report ("find and source at large scale", owner 2026-12-05). For each role family x program x
// season: how many open postings the pool has, from how many companies and boards. Then the gaps: cells with nothing, families
// with no source, and named firms (firm-sets.json) with no live board in board-directory.json.
//
//   deno run -A evals/scenarios/coverage.ts                          the committed sample (alert-labels/candidates.json)
//   deno run -A evals/scenarios/coverage.ts --pool <file.jsonl>      an export of the posting pool, one posting per line
//   deno run -A evals/scenarios/coverage.ts --live [--providers greenhouse,ashby] [--max-boards n] [--concurrency 16]
//        reads the live boards in board-directory.json with the product's own feed reader (career_ingest.ts boardFetchFeed),
//        as the ingest and alert-labels/collect-pool.ts do. Public board APIs only; no model, no spend.
//   options: --out <file.md>   --json <file.json>
// A posting counts when it is open: no closed_at and no inactive_at (owner 2026-12-04: unseen 14+ days is inactive).
// Families are CareerJobs.roleFamily, the product's own classifier. Program and season are read from the title by the rules
// below (the same words the scenario generator uses).
// deno-lint-ignore-file no-explicit-any
import { CareerJobs } from "../../supabase/functions/_shared/router_core.career.js";
import { boardFetchFeed, directoryBoards } from "../../supabase/functions/_shared/career_ingest.ts";
import { FAMILIES, PROGRAMS, SEASONS } from "./gen.ts";

export interface PoolPosting { company: string; title: string; description?: string; provider?: string; board?: string; closed_at?: string | null; inactive_at?: string | null }

export function programOf(title: string): string {
  const t = title.toLowerCase();
  if (/\bco-?op\b/.test(t)) return "co_op";
  if (/\bintern(ship)?s?\b|\bsummer (analyst|associate)\b/.test(t)) return "internship";
  if (/\bnew grad|\bgraduate (program|analyst|scheme)|\bentry[- ]level\b|\buniversity grad|\bcampus\b|\bearly career\b|\bclass of 20\d\d\b/.test(t)) return "new_grad";
  return "experienced";
}
export function seasonOf(title: string, description = ""): string {
  const t = `${title} ${description.slice(0, 400)}`.toLowerCase();
  const m = t.match(/\b(summer|fall|autumn|spring|winter)\s*'?(20)?(2[6-9])\b/);
  if (m) { const s = m[1] === "autumn" ? "fall" : m[1]; const id = `${s}_20${m[3]}`; return SEASONS.some((x) => x.id === id) ? id : `20${m[3]}`; }
  const y = t.match(/\b20(2[7-9])\b/);
  return y ? `20${y[1]}` : "none";
}
const norm = (s: string) => s.toLowerCase().replace(/&/g, "and").replace(/\b(the|inc|llc|ltd|co|company|group|corp|corporation|lp|llp|us|usa)\b/g, "").replace(/[^a-z0-9]/g, "");

export function coverage(pool: PoolPosting[]) {
  const open = pool.filter((p) => !p.closed_at && !p.inactive_at);
  type Cell = { postings: number; companies: Set<string>; boards: Set<string> };
  const cells = new Map<string, Cell>();
  for (const p of open) {
    const fam = CareerJobs.roleFamily(p.title || "", p.description || "");
    const k = `${fam}|${programOf(p.title || "")}|${seasonOf(p.title || "", p.description || "")}`;
    const c = cells.get(k) ?? { postings: 0, companies: new Set(), boards: new Set() };
    c.postings++; c.companies.add(norm(p.company)); c.boards.add(`${p.provider ?? "?"}:${p.board ?? norm(p.company)}`);
    cells.set(k, c);
  }
  const rows = [...cells.entries()].map(([k, c]) => { const [family, program, season] = k.split("|"); return { family, program, season, postings: c.postings, companies: c.companies.size, boards: c.boards.size }; })
    .sort((a, b) => a.family.localeCompare(b.family) || a.program.localeCompare(b.program) || b.postings - a.postings);
  const fams = FAMILIES.map((f) => f.id);
  const byFam = (f: string) => rows.filter((r) => r.family === f).reduce((a, r) => a + r.postings, 0);
  // The cells a student asks for most: every family x the three student programs x the next two hiring seasons.
  const asked = fams.flatMap((f) => ["internship", "co_op", "new_grad"].flatMap((p) => ["summer_2027", "2027"].map((s) => ({ family: f, program: p, season: s }))));
  const emptyCells = asked.filter((x) => !rows.some((r) => r.family === x.family && r.program === x.program && r.season === x.season));
  return { pool: pool.length, open: open.length, rows, families: fams.map((f) => ({ family: f, postings: byFam(f) })), noSource: fams.filter((f) => byFam(f) === 0), emptyCells };
}

// Named firms (firm-sets.json) with no live board in the directory: matched by normalized name or board token.
export function firmGaps(dir: { boards: any[] }, sets: Record<string, { label: string; firms: { name: string; domain?: string }[] }>) {
  const live = dir.boards.filter((b) => b.status === "live");
  const names = new Set(live.flatMap((b) => [norm(b.company), norm(String(b.board_token))]));
  const unsupported = new Set(dir.boards.filter((b) => b.status !== "live").map((b) => norm(b.company)));
  const out: { set: string; firm: string; why: string }[] = [];
  for (const [set, v] of Object.entries(sets)) for (const f of v.firms) {
    const n = norm(f.name), d = norm(String(f.domain ?? "").split(".")[0]);
    if (names.has(n) || (d && names.has(d))) continue;
    out.push({ set, firm: f.name, why: unsupported.has(n) ? "board found, provider not supported" : "no board in the directory" });
  }
  return out;
}

async function livePool(providers: string[], maxBoards: number, conc: number) {
  const dir = JSON.parse(await Deno.readTextFile(new URL("../../packages/career-data/board-directory.json", import.meta.url)));
  const boards = directoryBoards(dir).filter((b) => !providers.length || providers.includes(b.provider)).slice(0, maxBoards);
  const fetchFeed = boardFetchFeed(fetch, { userAgent: "TraineeCoverage/1.0 (job alerts)", timeoutMs: 20000 });
  const pool: PoolPosting[] = []; let next = 0, read = 0, failed = 0;
  await Promise.all(Array.from({ length: conc }, async () => {
    while (next < boards.length) {
      const b = boards[next++];
      try {
        const r: any = await fetchFeed(b); const list: any[] = Array.isArray(r) ? r : r.postings; read++;
        for (const f of list) pool.push({ company: f.company || b.company, title: f.title, description: String(f.description || "").slice(0, 400), provider: b.provider, board: b.board });
      } catch { failed++; }
    }
  }));
  return { pool, note: `live read of ${boards.length} board(s) (${providers.join(",") || "all providers"}): ${read} read, ${failed} failed` };
}

export function report(c: ReturnType<typeof coverage>, gaps: ReturnType<typeof firmGaps>, source: string): string {
  const fmt = (n: number) => n.toLocaleString("en-US");
  const L = [`# Sourcing coverage`, "", `Source: ${source}. ${fmt(c.pool)} postings, ${fmt(c.open)} open.`, "",
    "## Open postings by family", "", "| Family | Open postings |", "|---|---|", ...c.families.map((f) => `| ${f.family} | ${fmt(f.postings)} |`),
    `| Other (no family) | ${fmt(c.rows.filter((r) => r.family === "Other").reduce((a, r) => a + r.postings, 0))} |`, "",
    "## Family x program x season", "", "| Family | Program | Season | Postings | Companies | Boards |", "|---|---|---|---|---|---|",
    ...c.rows.map((r) => `| ${r.family} | ${r.program} | ${r.season} | ${fmt(r.postings)} | ${r.companies} | ${r.boards} |`), "",
    "## Gaps", "", `- Families with no open posting: ${c.noSource.join(", ") || "none"}.`,
    `- Student cells with nothing (family x internship/co-op/new grad x summer 2027 or 2027), ${c.emptyCells.length} of ${FAMILIES.length * 6}:`,
    ...FAMILIES.map((f) => { const e = c.emptyCells.filter((x) => x.family === f.id); return e.length ? `  - ${f.id}: ${e.map((x) => `${PROGRAMS.find((p) => p.id === x.program)?.id} ${x.season}`).join(", ")}` : ""; }).filter(Boolean),
    `- Named firms (firm-sets.json) with no live board, ${gaps.length}:`,
    ...Object.entries(gaps.reduce((a: Record<string, string[]>, g) => { (a[g.set] ??= []).push(`${g.firm}${g.why !== "no board in the directory" ? ` (${g.why})` : ""}`); return a; }, {})).map(([s, f]) => `  - ${s}: ${f.join(", ")}`), ""];
  return L.join("\n");
}

if (import.meta.main) {
  const a = Deno.args, opt = (k: string, d = "") => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] ?? d : d; };
  const dataDir = new URL("../../packages/career-data/", import.meta.url);
  const dir = JSON.parse(await Deno.readTextFile(new URL("board-directory.json", dataDir)));
  const sets = JSON.parse(await Deno.readTextFile(new URL("firm-sets.json", dataDir))).sets;
  let pool: PoolPosting[], source: string;
  if (a.includes("--live")) {
    const r = await livePool(opt("--providers").split(",").filter(Boolean), Number(opt("--max-boards", "1000000")), Number(opt("--concurrency", "16")));
    pool = r.pool; source = r.note;
  } else if (opt("--pool")) {
    pool = (await Deno.readTextFile(opt("--pool"))).split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));
    source = `pool export ${opt("--pool")}`;
  } else {
    const cand = JSON.parse(await Deno.readTextFile(new URL("../career/alert-labels/candidates.json", import.meta.url)));
    pool = cand.rows_data.map((r: any) => r.posting);
    source = `the committed sample evals/career/alert-labels/candidates.json (${cand.rows_data.length} postings drawn from ${cand.postings_seen} seen on ${cand.boards_read} boards, ${cand.collected_at}); pass --pool or --live for the whole pool`;
  }
  const c = coverage(pool), g = firmGaps(dir, sets), md = report(c, g, source);
  if (opt("--out")) await Deno.writeTextFile(opt("--out"), md); else console.log(md);
  if (opt("--json")) await Deno.writeTextFile(opt("--json"), JSON.stringify({ source, ...c, firm_gaps: g }, null, 1));
  console.error(`coverage: ${c.open} open postings, ${c.rows.length} family x program x season cells, ${c.noSource.length} families with no source, ${c.emptyCells.length} empty student cells, ${g.length} named firms with no live board`);
}
