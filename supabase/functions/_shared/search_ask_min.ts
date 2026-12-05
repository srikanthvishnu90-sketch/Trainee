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
import { STATE_NAMES, US_CITIES } from "./posting_place.ts";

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
  // "near me": the confirmed city on record, or the one place question whatever the spread (never "me", never a guess).
  if ((o.ask as any).nearMe) {
    const rec = placeOnRecord(o.profile);
    if (rec?.place) return { question: null, ask: { ...o.ask, place: rec.place, remote: false, remoteOnly: false }, from: "record" };
    return { question: placeQuestion(o.spread?.places ?? 0), ask: o.ask, from: null };
  }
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
  if (places < 2) return "Which city should I search, or is remote or anywhere in the US fine?";
  return `Openings like this are posted in ${places} different places. Where should I look: a city, remote, or anywhere in the US?`;
}

// "near me", "close to me", "around me", "nearby": the person's confirmed city, never the literal "me".
export const NEAR_ME = /\b(?:near|close to|around)\s+me\b|\bnearby\b/i;
// Review of #965 (HIGH 1): only a recognised place answers the waiting question. Short names map to the city searched for.
const PLACE_ALIAS: Record<string, string> = { chi: "chicago", chitown: "chicago", nyc: "new york", "new york city": "new york", manhattan: "new york", ny: "new york",
  sf: "san francisco", "bay area": "san francisco", "sf bay area": "san francisco", "the bay": "san francisco", la: "los angeles", dc: "washington",
  "washington dc": "washington", "washington d.c.": "washington", philly: "philadelphia", atl: "atlanta", nola: "new orleans" };
// One part of an answer ("chi", "in CA", "texas") as the place searched for, or null: not a place Trainee knows.
export function recognisedPlace(part: string): string | null {
  const t = String(part ?? "").toLowerCase().replace(/[.!]+$/, "").replace(/^(?:in|around|near|the)\s+/, "").replace(/\s+(?:please|pls|plz|area)$/, (m) => m.trim() === "area" ? " area" : "").trim();
  if (!t) return null;
  if (PLACE_ALIAS[t]) return PLACE_ALIAS[t];
  if (US_CITIES.has(t)) return t;
  // A two-letter state code only as a code ("CA", "in TX"), never a word ("ok", "hi", "me", "or", "oh", "in", "id").
  const code = /^(?:in\s+|around\s+|near\s+)?([A-Z]{2})[.!]?$/.exec(String(part ?? "").trim())?.[1]?.toLowerCase();
  if (code && STATE_NAMES[code] && !/^(?:ok|hi|me|or|oh|in|id)$/.test(code)) return STATE_NAMES[code];
  if (Object.values(STATE_NAMES).includes(t)) return t;
  return null;
}
const ANYWHERE_ANSWER = /^(?:idk\s+|i don'?t care,?\s+|doesn'?t matter,?\s+)?(?:any ?where|wherever|nationwide|any location|(?:anywhere\s+)?(?:in\s+)?(?:the\s+)?(?:us|usa|u\.s\.?|united states))(?:\s+(?:in\s+)?(?:the\s+)?(?:us|usa|u\.s\.?|united states))?(?:\s+(?:is )?fine)?[.!]?$/i;

// The answer to the place question asked on the last turn: the waiting search with that place, remote, or no place at all.
// Null (the question keeps waiting until it expires, and the message routes as usual): no question waits, it has expired, or the
// message is not wholly a recognised place, remote, or anywhere. A multi-place answer ("chicago or nyc") is not taken as one
// place: it is not an answer (review of #965, MEDIUM 3), so no place is silently dropped.
export function pendingPlaceAsk(message: string, discovery: unknown, now: number = Date.now()): SearchAsk | null {
  const d = discovery as { pendingAsk?: SearchAsk; pendingAskAt?: number } | null;
  const ask = d?.pendingAsk;
  if (!ask || typeof ask !== "object" || typeof ask.role !== "string" || !ask.role.trim()) return null;
  if (typeof d?.pendingAskAt !== "number" || now < d.pendingAskAt || now - d.pendingAskAt > PENDING_WINDOW_MS) return null;
  const t = String(message ?? "").trim();
  if (!t || t.length > 60 || /\?\s*$/.test(t)) return null;
  if (ANYWHERE_ANSWER.test(t)) return { ...ask, place: null, remote: false, remoteOnly: false };
  const parts = t.split(/\s*(?:,|\/|\bor\b|\band\b|&)\s*/i).map((x) => x.trim()).filter(Boolean);
  const remote = parts.some((x) => /^(?:fully\s+)?remote(?:\s+(?:is\s+)?fine)?[.!]?$/i.test(x));
  const places = parts.filter((x) => !/^(?:fully\s+)?remote(?:\s+(?:is\s+)?fine)?[.!]?$/i.test(x)).map(recognisedPlace);
  if (places.some((x) => x === null)) return null;
  if (places.length > 1) return null;
  const place = places[0] ?? null;
  if (!place && !remote) return null;
  return { ...ask, place, remote, remoteOnly: remote && !place };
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
