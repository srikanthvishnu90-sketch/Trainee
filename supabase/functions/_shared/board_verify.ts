// WO-134 (b), live verification: before a search calls any posting open, every matching posting on a Greenhouse, Lever or Ashby
// board is re-checked in the same turn against that board's live public API. Each board is read once (its whole list of open
// postings), so every match is checked, not only the first page shown.
//   open       the board's live list holds the posting: shown, said "checked live just now".
//   gone       the board answered and its list does not hold the posting (the owner's West Monroe 6161660004 on 2026-12-04):
//              never shown as open, and the count drops.
//   unchecked  the board errored, timed out or answered something that is not its list, or the posting is on no board API
//              Trainee reads: kept, and said to be unchecked (D-024), never called open.
// A posting already marked inactive or closed by ingest (inactive_at, closed_at) is gone before any read.
// Merging (mergeSources): the same opening from several sources (the posting pool, the snapshot, a board read) is one row,
// keyed by its board id, else its apply address; every source's rows are kept, never only a first page.
import { BOARD_SLUG, guardedText, parseJson, type Resolve, sameBoard } from "./posting_fetch.ts";
import { postingKey } from "./posting_key.ts";

export type BoardState = "open" | "gone" | "unchecked";
export type BoardFamily = "greenhouse" | "lever" | "ashby";
export const BOARD_LABEL: Record<BoardFamily, string> = { greenhouse: "Greenhouse", lever: "Lever", ashby: "Ashby" };
// A board's list address (its public API), by family and board slug.
export function boardListUrl(family: BoardFamily, board: string): string | null {
  if (!BOARD_SLUG.test(board)) return null;
  if (family === "greenhouse") return `https://boards-api.greenhouse.io/v1/boards/${board}/jobs`;
  if (family === "lever") return `https://api.lever.co/v0/postings/${board}?mode=json`;
  return `https://api.ashbyhq.com/posting-api/job-board/${board}`;
}
// The board a posting is on, from its job_id ("greenhouse:<board>:<id>") or its address. Null: on no board API read here.
export function boardOf(p: { job_id?: string | null; url?: string | null }): { family: BoardFamily; board: string; id: string } | null {
  const fromId = /^(greenhouse|lever|ashby):([A-Za-z0-9._-]+):([A-Za-z0-9-]+)$/i.exec(String(p.job_id ?? ""));
  const key = fromId ? null : postingKey(String(p.url ?? ""));
  const m = fromId ?? (key ? /^(greenhouse|lever|ashby):([A-Za-z0-9._-]+):([A-Za-z0-9-]+)$/i.exec(key) : null);
  if (!m || !BOARD_SLUG.test(m[2])) return null;
  return { family: m[1].toLowerCase() as BoardFamily, board: m[2].toLowerCase(), id: m[3].toLowerCase() };
}
// The ids a board's list answer holds; null when the answer is not that board's list.
export function idsOfList(family: BoardFamily, body: unknown): Set<string> | null {
  const b = body as any;
  const list = family === "lever" ? (Array.isArray(b) ? b : null) : (Array.isArray(b?.jobs) ? b.jobs : null);
  if (!list) return null;
  return new Set(list.map((j: any) => String(j?.id ?? "").toLowerCase()).filter(Boolean));
}

export interface BoardRead { family: BoardFamily; board: string; ok: boolean; error?: string }
export type BoardReader = (family: BoardFamily, board: string) => Promise<Set<string> | { error: string }>;
// The production reader: one guarded GET per board (posting_fetch.ts: https, the board's own hosts on every hop), its list read to
// 16 MB under one time limit. A 404 is a board that is gone (every posting on it is gone); anything else not a list is an error.
export function liveBoardReader(f: typeof fetch, o: { timeoutMs?: number; userAgent?: string; resolve?: Resolve } = {}): BoardReader {
  return async (family, board) => {
    const url = boardListUrl(family, board);
    if (!url) return { error: "not a board name" };
    try {
      const r = await guardedText(f as any, url, { method: "GET", headers: { "user-agent": o.userAgent ?? "Trainee job link check", accept: "application/json" } },
        { allow: sameBoard(url), resolve: o.resolve, timeoutMs: o.timeoutMs ?? 6000, max: 16 * 1024 * 1024 });
      if (r.status === 404) return new Set<string>();
      if (!r.ok) return { error: `HTTP ${r.status}` };
      const ids = idsOfList(family, parseJson(r.text));
      return ids ?? { error: "the answer was not the board's list" };
    } catch (e) { return { error: (e as Error)?.name === "TimeoutError" ? "timeout" : "the request failed" }; }
  };
}

const closed = (p: any) => !!(p?.closed_at || p?.inactive_at);
// `notChecked`: rows whose board was past the cap or the time budget (D-113), said in the reply as not checked.
export interface Verified<T> { rows: (T & { board_state: BoardState; board?: string })[]; gone: number; unchecked: number; open: number; notChecked: number; boards: BoardRead[] }
// D-113 (relayed ruling, 2026-12-05): a board's list read is one read per board, cached for the turn; at most BOARD_CAP boards per
// turn, in parallel, within BOARD_BUDGET_MS. Boards past the cap or the budget leave their rows unchecked: never open.
export const BOARD_CAP = 25, BOARD_BUDGET_MS = 6000;
// Every posting checked: each distinct board read once, in parallel (at most `parallel` at a time). Gone rows are left out (counted).
export async function verifyOnBoards<T extends { job_id?: string | null; url?: string | null }>(postings: T[], read: BoardReader, o: { parallel?: number; cap?: number; budgetMs?: number } = {}): Promise<Verified<T>> {
  const boards = new Map<string, { family: BoardFamily; board: string }>();
  for (const p of postings) { const b = closed(p) ? null : boardOf(p); if (b) boards.set(`${b.family}:${b.board}`, b); }
  const lists = new Map<string, Set<string> | { error: string }>();
  const queue = [...boards.entries()].slice(0, Math.max(0, o.cap ?? BOARD_CAP)), par = Math.max(1, o.parallel ?? 8);
  const work = Promise.all(Array.from({ length: Math.min(par, queue.length) }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) { const [k, b] = next; const got = await read(b.family, b.board).catch(() => ({ error: "the request failed" })); if (!lists.has(k)) lists.set(k, got); }
  }));
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([work, new Promise((r) => { timer = setTimeout(r, o.budgetMs ?? BOARD_BUDGET_MS); })]);
  clearTimeout(timer);
  // Past the budget: what has not answered is closed off now (a late answer is ignored).
  for (const k of boards.keys()) if (!lists.has(k)) lists.set(k, { error: "not checked (cap or time budget)" });
  const rows: Verified<T>["rows"] = [];
  let gone = 0, unchecked = 0, open = 0, notChecked = 0;
  for (const p of postings) {
    if (closed(p)) { gone++; continue; }
    const b = boardOf(p), list = b ? lists.get(`${b.family}:${b.board}`) : undefined;
    if (b && list && !(list instanceof Set) && /^not checked/.test(list.error)) notChecked++;
    if (!b || !list || !(list instanceof Set)) { unchecked++; rows.push({ ...p, board_state: "unchecked", ...(b ? { board: BOARD_LABEL[b.family] } : {}) }); continue; }
    if (!list.has(b.id)) { gone++; continue; }
    open++; rows.push({ ...p, board_state: "open", board: BOARD_LABEL[b.family] });
  }
  const reads: BoardRead[] = [...boards.entries()].map(([k, b]) => { const l = lists.get(k); return { ...b, ok: l instanceof Set, ...(l && !(l instanceof Set) ? { error: l.error } : {}) }; });
  return { rows, gone, unchecked, open, notChecked, boards: reads };
}

// One row per opening across every source, first source first; a later source fills only what the first left empty.
export function mergeSources<T extends { job_id?: string | null; url?: string | null }>(...sources: T[][]): T[] {
  const byKey = new Map<string, T>();
  const keyOf = (p: T) => { const b = boardOf(p); return b ? `${b.family}:${b.board}:${b.id}` : String(p.url || p.job_id || "").toLowerCase().replace(/[?#].*$/, "").replace(/\/+$/, ""); };
  for (const list of sources) for (const p of list ?? []) {
    const k = keyOf(p);
    if (!k) continue;
    const had = byKey.get(k);
    if (!had) { byKey.set(k, p); continue; }
    const fill: any = { ...had };
    for (const [f, v] of Object.entries(p)) if ((fill[f] === null || fill[f] === undefined || fill[f] === "") && v !== null && v !== undefined && v !== "") fill[f] = v;
    // Closed in any source is closed.
    if (closed(p)) { fill.closed_at = (p as any).closed_at ?? fill.closed_at ?? null; fill.inactive_at = (p as any).inactive_at ?? fill.inactive_at ?? null; }
    byKey.set(k, fill);
  }
  return [...byKey.values()];
}
