// WO-134 (a), the ask-minimizer: before a role search runs, ask only what would change the result set, at most one question,
// and never what the record already holds.
//   - The role, the level and the season are read from the message itself (askFor); they are never asked back.
//   - Where is the one question worth asking, and only when no place is in the message, on the person's record (preferences,
//     a confirmed location or goal fact; D-007: never a stated-but-unconfirmed one), or on the thread's last search, and only when the matches without a place are more than
//     one reply lists and spread over several places. Otherwise nothing is asked: the search runs and the reply offers to narrow.
//   - The question is kept on the thread (discovery.pendingAsk); the next message that names a place, remote or "anywhere"
//     completes that search (pendingPlaceAsk), so the person never repeats the role.
import type { SearchAsk, SearchSources } from "./career_search_judge.ts";
import { searchWords } from "./career_ingest.ts";
import { searchTextOf } from "./posting_constraints.ts";

// How long a place question waits for its answer.
export const PENDING_WINDOW_MS = 30 * 60 * 1000;
// More matches than one reply lists (career_search_judge.ts SHOW_DEFAULT is 8, at most 12), spread over at least this many
// places: only then does a place change what is shown.
export const ASK_ABOVE = 12, ASK_SPREAD = 3;

export type PlaceFrom = "message" | "record" | "thread" | "anywhere";
export interface Placed { place: string | null; remote: boolean; from: PlaceFrom }

const ANYWHERE = /\b(?:any ?where|any location|wherever|nationwide|all over|location doesn'?t matter|any city|open to (?:any|all) (?:locations?|cities))\b/i;

// The place on the person's record (D-007: confirmed only): their saved preference, a confirmed location fact, or a confirmed goal said with a place
// ("consulting in Chicago"). A rejected or withdrawn fact is not the record.
export function placeOnRecord(profile: any): { place: string | null; remote: boolean } | null {
  const p = profile && typeof profile === "object" ? profile : {};
  const pref = p.preferences ?? {};
  const facts: any[] = (Array.isArray(p.facts) ? p.facts : []).filter((f: any) => f && typeof f.text === "string" && f.text.trim() && f.status === "confirmed" && !f.withdrawn_by_owner);
  const remote = /remote/i.test(String(pref.remote ?? "")) || facts.some((f) => (f.kind === "location" || f.kind === "preference") && /\bremote\b/i.test(f.text));
  const locs: unknown[] = [...(Array.isArray(pref.locations) ? pref.locations : []), ...facts.filter((f) => f.kind === "location").map((f) => f.text),
    ...facts.filter((f) => f.kind === "goal").map((f) => (/\b(?:in|near|around|based in)\s+(.+)$/i.exec(f.text) ?? [])[1])];
  for (const l of locs) {
    const s = String(l ?? "").trim();
    if (!s || /^remote$/i.test(s)) continue;
    const read = searchTextOf(`jobs in ${s}`).place;
    if (read) return { place: read, remote };
  }
  return remote ? { place: null, remote: true } : null;
}

// Where the search looks, and from what: the message first, then "anywhere" said in it, then the record, then the thread's
// last search. Null: nothing says where.
export function placeFor(o: { message: string; ask: SearchAsk; profile: any; prior?: any }): Placed | null {
  if (o.ask.place || o.ask.remote) return { place: o.ask.place, remote: !!o.ask.remote, from: "message" };
  if (ANYWHERE.test(o.message)) return { place: null, remote: false, from: "anywhere" };
  const rec = placeOnRecord(o.profile);
  if (rec) return { ...rec, from: "record" };
  const last = o.prior?.lastAsk;
  if (last && typeof last === "object" && (last.place || last.remote)) return { place: last.place ?? null, remote: !!last.remote, from: "thread" };
  return null;
}

// How the matches with no place asked spread: their count and their distinct places (a location's first part, lower case).
export function spreadOf(rows: { location?: string | null }[]): { total: number; places: number } {
  const places = new Set(rows.map((r) => String(r.location ?? "").split(/[,;(|]/)[0].trim().toLowerCase()).filter(Boolean));
  return { total: rows.length, places: places.size };
}

export interface AskPlan {
  // The one question to ask, or null: search now.
  question: string | null;
  // The ask to search with (the place filled from the record or thread when one was there).
  ask: SearchAsk;
  from: PlaceFrom | null;
}
// The plan for a role search. `spread` is how the matches spread with no place asked (null: not read; nothing is asked).
export function planSearchAsk(o: { message: string; ask: SearchAsk; profile: any; prior?: any; spread: { total: number; places: number } | null }): AskPlan {
  const placed = placeFor(o);
  if (placed) {
    const ask = placed.from === "message" || placed.from === "anywhere" ? o.ask : { ...o.ask, place: placed.place, remote: placed.remote, remoteOnly: placed.remote && !placed.place };
    return { question: null, ask, from: placed.from };
  }
  const s = o.spread;
  if (!s || s.total <= ASK_ABOVE || s.places < ASK_SPREAD) return { question: null, ask: o.ask, from: null };
  return { question: placeQuestion(s.places), ask: o.ask, from: null };
}
// One question, one question mark: where, with "anywhere in the US" as an answer that needs no thought.
export function placeQuestion(places: number): string {
  return `Openings like this are posted in ${places} different places. Where should I look: a city, remote, or anywhere in the US?`;
}

// The answer to the place question asked on the last turn: the waiting search with that place, remote, or no place at all.
// Null: there is no question waiting, it has expired, or the message is not an answer to it (it asks something, or names a role).
export function pendingPlaceAsk(message: string, discovery: unknown, now: number = Date.now()): SearchAsk | null {
  const d = discovery as { pendingAsk?: SearchAsk; pendingAskAt?: number } | null;
  const ask = d?.pendingAsk;
  if (!ask || typeof ask !== "object" || typeof ask.role !== "string" || !ask.role.trim()) return null;
  if (typeof d?.pendingAskAt !== "number" || now < d.pendingAskAt || now - d.pendingAskAt > PENDING_WINDOW_MS) return null;
  const t = String(message ?? "").trim();
  if (!t || t.length > 80 || /\?\s*$/.test(t)) return null;
  if (/\b(?:jobs?|roles?|internships?|positions?|openings?|apply|resume|cover letter)\b/i.test(t)) return null;
  if (ANYWHERE.test(t) || /^(?:(?:anywhere\s+)?in\s+)?(?:the\s+)?(?:us|usa|u\.s\.?|united states)\.?$/i.test(t)) return { ...ask, place: null, remote: false, remoteOnly: false };
  const st = searchTextOf(/\b(?:in|near|around)\b/i.test(t) ? `jobs ${t}` : `jobs in ${t}`);
  const remote = /\bremote\b/i.test(t);
  if (!st.place && !remote) return null;
  const orRemote = remote && !!st.place;
  return { ...ask, place: st.place ?? null, remote, remoteOnly: remote && !orRemote };
}

// How the matches spread with no place asked: one page of the live board's open rows whose title carries the role words (and
// "intern" for an internship search). Read only when nothing says where; a read that fails asks nothing (the caller searches).
export async function placeSpread(sources: SearchSources, ask: SearchAsk): Promise<{ total: number; places: number } | null> {
  if (!sources.scoped) return null;
  const intern = !!ask.limits?.bands?.length && ask.limits.bands.every((b) => b === "intern");
  const titleWords = searchWords(ask.role).filter((w) => !/^intern(ship)?s?$/.test(w));
  if (!titleWords.length) return null;
  const rows = await sources.scoped({ titleWords, intern, places: [], remote: false, limit: 300, offset: 0 });
  return spreadOf(rows.filter((r) => !r.closed_at));
}
