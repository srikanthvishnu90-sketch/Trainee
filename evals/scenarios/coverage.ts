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

export interface PoolPosting { company: string; title: string; description?: string; provider?: string; board?: string; closed_at?: string | null; inactive_at?: string | null;
  start_date?: string | null; term?: string | null; season?: string; season_from?: SeasonFrom }
export type SeasonFrom = "title" | "fields" | "description" | "unstated";
// `directory`: how many boards the board directory holds; gaps are claimed only from a read of all of them.
export interface ReadStats { boards: number; read: number; failed: number; errors: Record<string, number>; directory?: number }
// Above this share of failed boards, no gap is claimed: a gap may be a board that could not be read (review of #968).
export const GAP_FAIL_MAX = 0.10;

export function programOf(title: string): string {
  const t = title.toLowerCase();
  if (/\bco-?op\b/.test(t)) return "co_op";
  if (/\bintern(ship)?s?\b|\bsummer (analyst|associate)\b/.test(t)) return "internship";
  if (/\bnew grad|\bgraduate (program|analyst|scheme)|\bentry[- ]level\b|\buniversity grad|\bcampus\b|\bearly career\b|\bclass of 20\d\d\b/.test(t)) return "new_grad";
  return "experienced";
}
// The season, read from the title first, then the posting's own fields (start_date, term), then the whole description. Where it
// came from is kept: a season read from a description or from nowhere is uncertain, and the report says how many are which.
const SEASON_RE = /\b(summer|fall|autumn|spring|winter)\s*'?(20)?(2[6-9])\b/, YEAR_RE = /\b20(2[7-9])\b/;
function seasonIn(text: string): string | null {
  const t = text.toLowerCase(), m = t.match(SEASON_RE);
  if (m) { const se = m[1] === "autumn" ? "fall" : m[1]; const id = `${se}_20${m[3]}`; return SEASONS.some((x) => x.id === id) ? id : `20${m[3]}`; }
  const y = t.match(YEAR_RE);
  return y ? `20${y[1]}` : null;
}
export function seasonOf(p: Pick<PoolPosting, "title" | "description" | "start_date" | "term">): { season: string; from: SeasonFrom } {
  const fromTitle = seasonIn(p.title || "");
  if (fromTitle) return { season: fromTitle, from: "title" };
  const fromFields = seasonIn([p.term, p.start_date].filter(Boolean).join(" "));
  if (fromFields) return { season: fromFields, from: "fields" };
  const fromDesc = seasonIn(p.description || "");
  return fromDesc ? { season: fromDesc, from: "description" } : { season: "unstated", from: "unstated" };
}
export function errorClass(e: unknown): string {
  const m = String((e as Error)?.message ?? e).toLowerCase(), h = m.match(/\bhttp\s*(\d{3})\b|\b(\d{3})\b(?= (?:not found|forbidden|too many))/);
  if (h) return `http ${h[1] ?? h[2]}`;
  if (/abort|timed? ?out|timeout/.test(m)) return "timeout";
  if (/proxy|tunnel/.test(m)) return "proxy refused";
  if (/dns|lookup|resolve/.test(m)) return "dns";
  if (/connect|reset|refused|network/.test(m)) return "connection";
  if (/json|parse|unexpected token/.test(m)) return "bad body";
  return m.slice(0, 40) || "unknown";
}
const norm = (s: string) => s.toLowerCase().replace(/&/g, "and").replace(/\b(the|inc|llc|ltd|co|company|group|corp|corporation|lp|llp|us|usa)\b/g, "").replace(/[^a-z0-9]/g, "");

export function coverage(pool: PoolPosting[]) {
  const open = pool.filter((p) => !p.closed_at && !p.inactive_at);
  const seasonFrom: Record<SeasonFrom, number> = { title: 0, fields: 0, description: 0, unstated: 0 };
  for (const p of open) seasonFrom[p.season_from ?? seasonOf(p).from]++;
  type Cell = { postings: number; companies: Set<string>; boards: Set<string> };
  const cells = new Map<string, Cell>();
  for (const p of open) {
    const fam = CareerJobs.roleFamily(p.title || "", p.description || "");
    const k = `${fam}|${programOf(p.title || "")}|${p.season ?? seasonOf(p).season}`;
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
  return { pool: pool.length, open: open.length, seasonFrom, rows, families: fams.map((f) => ({ family: f, postings: byFam(f) })), noSource: fams.filter((f) => byFam(f) === 0), emptyCells };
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
  const all = directoryBoards(dir), boards = all.filter((b) => !providers.length || providers.includes(b.provider)).slice(0, maxBoards);
  const fetchFeed = boardFetchFeed(fetch, { userAgent: "TraineeCoverage/1.0 (job alerts)", timeoutMs: 20000 });
  const pool: PoolPosting[] = [], errors: Record<string, number> = {}; let next = 0, read = 0, failed = 0;
  await Promise.all(Array.from({ length: conc }, async () => {
    while (next < boards.length) {
      const b = boards[next++];
      try {
        const r: any = await fetchFeed(b); const list: any[] = Array.isArray(r) ? r : r.postings; read++;
        // the season is read from the whole description here; only a clip is kept
        for (const f of list) { const se = seasonOf(f); pool.push({ company: f.company || b.company, title: f.title, description: String(f.description || "").slice(0, 400), provider: b.provider, board: b.board, season: se.season, season_from: se.from }); }
      } catch (e) { failed++; const k = errorClass(e); errors[k] = (errors[k] ?? 0) + 1; }
    }
  }));
  return { pool, stats: { boards: boards.length, read, failed, errors, directory: all.length } as ReadStats, note: `live read of ${boards.length} board(s) (${providers.join(",") || "all providers"})` };
}

export function report(c: ReturnType<typeof coverage>, gaps: ReturnType<typeof firmGaps>, source: string, stats?: ReadStats, o: { sample?: boolean } = {}): string {
  const fmt = (n: number) => n.toLocaleString("en-US"), LB = stats && stats.failed > 0 ? " (LOWER BOUND)" : "";
  // no gap is claimed from a live read that read nothing (a --providers typo, --max-boards 0) or failed too often
  const rate = stats && stats.boards ? stats.failed / stats.boards : 0, lower = !!stats && stats.failed > 0, none = !!stats && stats.read === 0, claim = !none && rate <= GAP_FAIL_MAX;
  // a read of part of the directory (--max-boards below it, a --providers subset) shows absences, not gaps
  const partial = !!stats && stats.read + stats.failed !== stats.directory;
  // the committed sample is a few hundred postings: a family or cell it lacks is not a gap in the pool
  const G = o.sample ? "## Sample-only absences (not gaps: the sample is not the pool; pass --pool or --live)"
    : partial ? `## Partial-read absences (not gaps: read ${fmt(stats!.read + stats!.failed)} of ${stats!.directory == null ? "an unknown number of" : fmt(stats!.directory)} boards)${LB}` : "## Gaps" + LB;
  const read = stats ? [`Boards: ${fmt(stats.boards)} tried, ${fmt(stats.read)} read, ${fmt(stats.failed)} failed: ${(rate * 100).toFixed(1)}% of boards failed.`,
    ...(stats.failed ? [`Top error classes: ${Object.entries(stats.errors).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, n]) => `${k}: ${n}`).join(", ")}.`] : []),
    ...(lower ? ["**Every count and gap below is a LOWER BOUND**: postings on the boards that failed are not counted."] : []), ""] : [];
  const from = c.seasonFrom;
  const L = [`# Sourcing coverage`, "", `Source: ${source}. ${fmt(c.pool)} postings, ${fmt(c.open)} open${LB}.`, "", ...read,
    `Seasons are read from text and are uncertain: from the title ${fmt(from.title)}, the posting's fields ${fmt(from.fields)}, the description ${fmt(from.description)}, unstated ${fmt(from.unstated)}.`, "",
"## Open postings by family" + LB, "", "| Family | Open postings |", "|---|---|", ...c.families.map((f) => `| ${f.family} | ${fmt(f.postings)} |`),
    `| Other (no family) | ${fmt(c.rows.filter((r) => r.family === "Other").reduce((a, r) => a + r.postings, 0))} |`, "",
    "## Family x program x season" + LB, "", "| Family | Program | Season | Postings | Companies | Boards |", "|---|---|---|---|---|---|",
    ...c.rows.map((r) => `| ${r.family} | ${r.program} | ${r.season} | ${fmt(r.postings)} | ${r.companies} | ${r.boards} |`), "",
    ...(claim ? [] : ["## No gap claimed", "", none ? "**Gaps not claimed**: 0 boards were read, so nothing here says what the pool lacks." : `**Gaps not claimed**: ${(rate * 100).toFixed(1)}% of boards failed, above the ${GAP_FAIL_MAX * 100}% limit. A gap here could be a board that was not read.`, ""]),
    ...(!claim ? [] : [G, "", `- Families with no open posting: ${c.noSource.join(", ") || "none"}.`,
    `- Student cells with nothing (family x internship/co-op/new grad x summer 2027 or 2027), ${c.emptyCells.length} of ${FAMILIES.length * 6}:`,
    ...FAMILIES.map((f) => { const e = c.emptyCells.filter((x) => x.family === f.id); return e.length ? `  - ${f.id}: ${e.map((x) => `${PROGRAMS.find((p) => p.id === x.program)?.id} ${x.season}`).join(", ")}` : ""; }).filter(Boolean),
    ...(o.sample || partial ? ["", "## Named firms with no live board (from the board directory, not the read)", ""] : []), `- Named firms (firm-sets.json) with no live board, ${gaps.length}:`,
    ...Object.entries(gaps.reduce((a: Record<string, string[]>, g) => { (a[g.set] ??= []).push(`${g.firm}${g.why !== "no board in the directory" ? ` (${g.why})` : ""}`); return a; }, {})).map(([s, f]) => `  - ${s}: ${f.join(", ")}`), ""])];
  return L.join("\n");
}

if (import.meta.main) {
  const a = Deno.args, opt = (k: string, d = "") => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] ?? d : d; };
  const dataDir = new URL("../../packages/career-data/", import.meta.url);
  const dir = JSON.parse(await Deno.readTextFile(new URL("board-directory.json", dataDir)));
  const sets = JSON.parse(await Deno.readTextFile(new URL("firm-sets.json", dataDir))).sets;
  let pool: PoolPosting[], source: string, stats: ReadStats | undefined;
  if (a.includes("--live")) {
    const mb = opt("--max-boards", "1000000");
    if (!/^\d+$/.test(mb)) { console.error(`--max-boards must be a whole number of 0 or more, got ${JSON.stringify(mb)}`); Deno.exit(2); }
    const r = await livePool(opt("--providers").split(",").filter(Boolean), Number(mb), Number(opt("--concurrency", "16")));
    pool = r.pool; source = r.note; stats = r.stats;
  } else if (opt("--pool")) {
    pool = (await Deno.readTextFile(opt("--pool"))).split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));
    source = `pool export ${opt("--pool")}`;
  } else {
    const cand = JSON.parse(await Deno.readTextFile(new URL("../career/alert-labels/candidates.json", import.meta.url)));
    pool = cand.rows_data.map((r: any) => r.posting);
    source = `the committed sample evals/career/alert-labels/candidates.json (${cand.rows_data.length} postings drawn from ${cand.postings_seen} seen on ${cand.boards_read} boards, ${cand.collected_at}); pass --pool or --live for the whole pool`;
  }
  const c = coverage(pool), g = firmGaps(dir, sets), md = report(c, g, source, stats, { sample: !stats && !opt("--pool") });
  if (opt("--out")) await Deno.writeTextFile(opt("--out"), md); else console.log(md);
  if (opt("--json")) await Deno.writeTextFile(opt("--json"), JSON.stringify({ source, read: stats ?? null, lower_bound: !!stats?.failed, ...c, firm_gaps: g }, null, 1));
  console.error(`coverage: ${c.open} open postings, ${c.rows.length} family x program x season cells, ${c.noSource.length} families with no source, ${c.emptyCells.length} empty student cells, ${g.length} named firms with no live board`);
}
