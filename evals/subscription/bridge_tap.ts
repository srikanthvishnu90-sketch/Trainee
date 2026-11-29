// A tap on the subscription bridge (eval only; no product code): every Messages request the product sends through the eval
// bridge (claude_cli.ts cliFetch) is read on its way in and its answer on its way out, so a run can record what the product's
// trace does not:
//   judge   each support-judge claim (support.ts SUPPORT_JUDGE_SYSTEM, read here as a constant, never changed): the claim, the
//           passage the judge was shown (the cited unit's text), the verdict, the call's latency, and whether it took longer than
//           the product's race (SUPPORT_JUDGE_TIMEOUT_MS, 8 s: support.ts judgeAll then counts every claim of the call as "no",
//           whatever the judge answered later). The bridge ignores the request's AbortSignal, so the late answer still arrives
//           here; `timed_out` is the product's view of that call.
//   web     each web search call: the queries, the results, and the passages as the product receives them (the citations'
//           cited_text, which research_web.ts makes its web passages from), and the searches counted (usage.server_tool_use).
//   research each research draft call (market.ts marketDraftPayload, company.ts: a QUESTION or COMPANY head, then PAGE n / url /
//           title / passages): the pages exactly as the drafting model was given them (the passages as received after the
//           product's own reading), and the lines it drafted. The judge's view of each drafted line is in `judge`.
//   calls   every call's kind and latency (brain, json, judge, web, research).
// The tap never changes a request or an answer.
import { SUPPORT_JUDGE_BUDGET_MS, SUPPORT_JUDGE_SYSTEM, SUPPORT_JUDGE_TIMEOUT_MS } from "../../supabase/functions/_shared/agent/research/support.ts";

export type CallKind = "judge" | "web" | "json" | "brain" | "research";
export interface JudgeClaim { claim: string; source: string; verdict: "yes" | "no" | null; ms: number; timed_out: boolean; answered: boolean }
export interface WebCall { queries: string[]; results: { url: string; title: string }[]; passages: { url: string; cited_text: string }[]; searches: number; ms: number }
export interface ResearchDraft { pages: { url: string; title: string; text: string }[]; draft: string; ms: number }
export interface TapEvents { calls: { kind: CallKind; ms: number; status: number }[]; judge: JudgeClaim[]; web: WebCall[]; research: ResearchDraft[] }
export const emptyEvents = (): TapEvents => ({ calls: [], judge: [], web: [], research: [] });
const RESEARCH_HEAD = /^(?:QUESTION:|COMPANY: )[\s\S]*?\nPAGE 1\nurl: /;

const textOf = (c: unknown): string => typeof c === "string" ? c : Array.isArray(c) ? c.filter((b: any) => b?.type === "text").map((b: any) => String(b.text ?? "")).join("") : "";
const sysOf = (b: any): string => typeof b?.system === "string" ? b.system : textOf(b?.system);

export function kindOf(body: any): CallKind {
  if (sysOf(body) === SUPPORT_JUDGE_SYSTEM) return "judge";
  if ((body?.tools ?? []).some((t: any) => /^web_search/.test(String(t?.type ?? "")))) return "web";
  if (body?.output_config?.format) return "json";
  if (RESEARCH_HEAD.test(textOf(body?.messages?.[0]?.content))) return "research";
  return "brain";
}

/** The support judge's items as sent ({n, claim, source}) and its answer read as support.ts parseVerdicts reads it. */
export function judgeClaims(body: any, answer: any, ms: number, timeoutMs = SUPPORT_JUDGE_TIMEOUT_MS): JudgeClaim[] {
  let items: { claim?: unknown; source?: unknown }[] = [];
  try { const v = JSON.parse(textOf(body?.messages?.[0]?.content)); if (Array.isArray(v)) items = v; } catch { items = []; }
  let verdicts: unknown[] = [];
  try { const v = JSON.parse(textOf(answer?.content).trim()); if (Array.isArray(v)) verdicts = v; } catch { verdicts = []; }
  const answered = verdicts.length === items.length;
  return items.map((x, i) => ({ claim: String(x?.claim ?? ""), source: String(x?.source ?? ""), verdict: answered ? (verdicts[i] === "yes" ? "yes" : "no") : null, ms, timed_out: ms > timeoutMs, answered }));
}

/** A web search answer as model_gateway.ts webSearch reads it: results, citations (the passages), the searches counted. */
export function webCall(answer: any, ms: number): WebCall {
  const out: WebCall = { queries: [], results: [], passages: [], searches: Number(answer?.usage?.server_tool_use?.web_search_requests ?? 0) || 0, ms };
  for (const b of answer?.content ?? []) {
    if (b?.type === "server_tool_use" && b.input?.query) out.queries.push(String(b.input.query));
    if (b?.type === "web_search_tool_result" && Array.isArray(b.content)) for (const r of b.content) if (r?.url) out.results.push({ url: String(r.url), title: String(r.title ?? "") });
    if (b?.type === "text") for (const c of b.citations ?? []) if (c?.type === "web_search_result_location" && c.url) out.passages.push({ url: String(c.url), cited_text: String(c.cited_text ?? "") });
  }
  return out;
}

/** A research draft call: each PAGE block as sent (url, title, its passages; at most 4,000 characters a page) and the draft. */
export function researchDraft(body: any, answer: any, ms: number): ResearchDraft {
  const user = textOf(body?.messages?.[0]?.content);
  const pages = user.split(/\nPAGE \d+\n/).slice(1).map((b) => {
    const m = /^url: (.*)\ntitle: (.*)\n([\s\S]*)$/.exec(b);
    return m ? { url: m[1].trim(), title: m[2].trim(), text: m[3].trim().slice(0, 4000) } : { url: "", title: "", text: b.slice(0, 4000) };
  });
  return { pages, draft: textOf(answer?.content).slice(0, 8000), ms };
}

/** Wraps a Messages handler; `sink()` names where this call's events go (the turn running now). */
export function tap(call: (req: Request) => Promise<Response>, sink: () => TapEvents, now: () => number = () => performance.now()): (req: Request) => Promise<Response> {
  return async (req: Request) => {
    const body = await req.clone().json().catch(() => ({}));
    const kind = kindOf(body), ev = sink(), t0 = now();
    let res: Response;
    try { res = await call(req); } catch (e) {
      // (on the API path the product's own AbortSignal ends a slow call: recorded as an unanswered call, then passed on)
      const ms = Math.round(now() - t0);
      ev.calls.push({ kind, ms, status: 0 });
      if (kind === "judge") ev.judge.push(...judgeClaims(body, null, ms));
      throw e;
    }
    const ms = Math.round(now() - t0);
    ev.calls.push({ kind, ms, status: res.status });
    if (kind === "judge" || kind === "web" || kind === "research") {
      const answer = res.ok ? await res.clone().json().catch(() => null) : null;
      if (kind === "judge") ev.judge.push(...judgeClaims(body, answer, ms));
      else if (kind === "web") ev.web.push(webCall(answer, ms));
      else ev.research.push(researchDraft(body, answer, ms));
    }
    return res;
  };
}

/** Per-turn totals for a record. */
export function tapSummary(e: TapEvents) {
  const j = e.judge, ms = j.map((x) => x.ms);
  return {
    n_calls: e.calls.length, judge_calls: e.calls.filter((c) => c.kind === "judge").length, judge_claims: j.length,
    judge_timed_out: j.filter((x) => x.timed_out).length, judge_unanswered: j.filter((x) => !x.answered).length,
    judge_max_ms: ms.length ? Math.max(...ms) : 0, judge_total_ms: judgeTotalMs(e), judge_over_budget: judgeTotalMs(e) > SUPPORT_JUDGE_BUDGET_MS, web_calls: e.web.length, web_searches: e.web.reduce((s, w) => s + w.searches, 0),
    web_passages: e.web.reduce((s, w) => s + w.passages.length, 0), research_drafts: e.research.length,
  };
}
/** All judge calls of the turn, end to end. support.ts decide() also gives one judge 15 s in all (SUPPORT_JUDGE_BUDGET_MS) and
 *  cuts a later call's race to what is left, so a turn over that total may have had a claim fail closed under 8 s. */
export const judgeTotalMs = (e: { calls?: { kind: string; ms: number }[] } | null | undefined) => (e?.calls ?? []).filter((c) => c.kind === "judge").reduce((s, c) => s + c.ms, 0);
/** A turn whose support judge outran the product's clock (one call over 8 s, or all its calls over 15 s): its drops may be the
 *  clock, not the judge, so it is a coverage gap. */
// (R13: the run records `judge_over_budget` against the clock it ran with, the CLI's on a subscription run since R13; a scorer in
// another process reads that record, never its own clock. A record without it is read against the product's 15 s, as before.)
export const judgeTimedOut = (e: { judge?: { timed_out: boolean }[]; calls?: { kind: string; ms: number }[]; judge_over_budget?: boolean } | null | undefined) =>
  !!e?.judge?.some((x) => x.timed_out) || (typeof e?.judge_over_budget === "boolean" ? e.judge_over_budget : judgeTotalMs(e) > SUPPORT_JUDGE_BUDGET_MS);
