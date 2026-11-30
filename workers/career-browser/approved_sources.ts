// The person's own answers as an application may use them: ONE definition, read by the preparation that builds the card
// (prepare-ahead.ts, the cloud preparation sandbox) and by the send-time check that the approved sources still hold
// (workers/career-cloud/engine_input.ts, read by current_sources.ts before the engine and again before Submit).
// A source one side derives and the other does not reads as withdrawn at send (APPROVED_SOURCE_WITHDRAWN), so nothing
// may be derived anywhere else.
//
// FEATURE E2E (2026-10-26): a form that asks "Name" (fact:full_name) of a person who already answered their first and last
// name was asked again: the ask-once rule broken by a field's shape. Their full name is exactly their own two answers, in
// that order, joined by a space; it is added as one more text answer whose id names both (text-answer:<first>+<last>),
// so the trust contract (trustedManifest) keeps it with that provenance. Never when they answered a full name themselves.
// Nothing else is derived: no value is invented (D-007), only their two confirmed words joined.
export interface SourceRow { id: string; key: string; answer: string }

export function withFullName<T extends SourceRow>(rows: T[]): T[] {
  const said = (k: string) => (rows || []).find((r) => r && r.key === `fact:${k}` && typeof r.answer === "string" && r.answer.trim());
  const first = said("first_name"), last = said("last_name");
  if (!first || !last || said("full_name")) return rows || [];
  return [...rows, { ...first, id: `${first.id}+${last.id}`, key: "fact:full_name", answer: `${first.answer.trim()} ${last.answer.trim()}` }];
}

// Architect ruling (coordinator, 2026-11-30, on #898): an application approved with the derived full name
// (text-answer:<first>+<last>) stays sendable when the person later types a full name of their own that is the SAME text:
// the same first and last answers still stand, unchanged, and their own full name equals the two joined, compared on case and
// whitespace only (an accent, a middle name, any other difference is a different answer, so the approval is stale and
// refused, as before). Nothing is derived here: it only says whether the source the approval used still holds.
const nameText = (s: unknown) => String(s ?? "").toLowerCase().replace(/\s+/g, " ").trim();
export function derivedFullNameHolds(factId: string, approvedValue: unknown, rows: SourceRow[]): boolean {
  const m = /^text-answer:([^+\s]+)\+([^+\s]+)$/.exec(String(factId ?? ""));
  if (!m) return false;
  const first = (rows || []).find((r) => r && r.id === m[1] && r.key === "fact:first_name" && typeof r.answer === "string");
  const last = (rows || []).find((r) => r && r.id === m[2] && r.key === "fact:last_name" && typeof r.answer === "string");
  const own = (rows || []).filter((r) => r && r.key === "fact:full_name" && r.id !== `${m[1]}+${m[2]}` && typeof r.answer === "string");
  if (!first || !last || own.length !== 1) return false;
  const joined = `${first.answer.trim()} ${last.answer.trim()}`;
  return joined === approvedValue && nameText(own[0].answer) === nameText(joined);
}

// The approved-source rows from what the person answered: their rows as given, plus what withFullName derives.
export const approvedTextAnswers = withFullName;
