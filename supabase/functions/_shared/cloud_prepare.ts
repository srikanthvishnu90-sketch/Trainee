// FEATURE 17 (2026-10-26): hosted preparation, the half of the cloud runner that makes the card. A person with only a
// phone says "apply me to <link>"; the chat queues the posting (career_apply_wanted) and kicks this door (agent-chat
// kickPrepare, CAREER_PREPARE_AHEAD_URL = <runner>/prepare). The door records the request in the database
// (career_apply_prepare_request_put: only that person's own queued postings), and the dispatcher, at once and on every
// minute's tick, claims requests under the global, per-person-per-day and per-site-per-minute numbers and starts one
// sandbox per request from the runner snapshot. The sandbox runs workers/career-cloud/prepare-runner.ts: the existing
// preparation (prepare-ahead.ts prepareAhead: the engine's dry run, the person's confirmed facts, their questions asked
// once), with the resume they keep for the cloud, as is. It holds no database credential: its token binds the request,
// its lease and the sandbox, and every call it makes goes through the bridge below, for that person and those postings
// only. At the finish the bridge shows the card of what is ready in the person's own thread at once
// (career_apply_card_push_requested_for), which the delivery run sends to their channel within its minute.
//
// Nothing here approves, queues or sends an application: the card does, on the person's own tap of its exact contents.
import { withLinks } from "./application_review.ts";
import { batchFor, batchSummaryText, CARD_HARD_LIMIT, cardFor } from "./career_apply_cards.ts";
import { type OpenQuestion, PUSH_MAX, questionsText } from "./career_apply_questions.ts";
import { type Rpc, type SandboxHost, withRetry } from "./cloud_runner.ts";
import { preparedCardProblem } from "./career_prepared_card.ts";

const enc = new TextEncoder();
const hex = (b: ArrayBuffer) => Array.from(new Uint8Array(b)).map((n) => n.toString(16).padStart(2, "0")).join("");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const sameText = (a: string, b: string) => {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
};
export const PREPARE_SCRIPT = "workers/career-cloud/prepare-runner.ts";
export const RUNNER_UNAVAILABLE_TEXT =
  "I couldn't start preparing the application you asked for: the machine that prepares it didn't start. Nothing was sent, and it is still in your queue. Say \"apply me to\" with the link to try again in a few minutes.";

// The token a preparation sandbox carries: HMAC-SHA256 over the request id, its lease and the sandbox id, under the same
// secret as the send runner's, with its own prefix (a send token never opens a preparation, nor the other way round).
export async function prepareToken(secret: string, id: string, lease: string, sandbox: string): Promise<string> {
  if (!secret || secret.length < 32) throw Error("CLOUD_RUNNER_SECRET must be at least 32 characters");
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, enc.encode(`trainee-cloud-prepare.v1.${id}.${lease}.${sandbox}`)));
}

// perPersonDay / perSiteMinute: a number someone set, or null (none: NO LIMITS).
export interface PrepareLimits { want: number; global: number; perPersonDay: number | null; perSiteMinute: number | null }
export interface PrepareRequestRow { id: string; user_id: string; job_ids: string[]; lease_token: string; state?: string; claimed_at?: string }
export interface PrepareDispatchResult { claimed: number; started: { request: string; sandbox: string }[]; unavailable: { request: string; why: string }[]; claim_error?: string }

// One tick: claim, then one sandbox per claimed request. A sandbox that cannot be started is stopped, the person is told
// (the chat said it had started), and its request finished 'failed' (RUNNER_UNAVAILABLE): nothing was prepared, the
// postings stay in the person's queue.
export async function dispatchPrepare(o: {
  rpc: Rpc; host: SandboxHost; limits: PrepareLimits; secret: string; bridgeUrl: string;
  // Sandboxes created at once in this tick (1 to 32, default 8), as the send tick does (cloud_runner.ts dispatch): a tick that starts
  // 30 preparations must not create them one after another inside its 55 seconds.
  parallel?: number;
  retry?: { tries?: number; baseMs?: number; sleep?: (ms: number) => Promise<void> }; log?: (line: string) => void;
}): Promise<PrepareDispatchResult> {
  const log = o.log ?? ((l: string) => console.log(l));
  const out: PrepareDispatchResult = { claimed: 0, started: [], unavailable: [] };
  let rows: PrepareRequestRow[];
  try {
    rows = await withRetry(async () => {
      const r = await o.rpc("career_apply_prepare_request_claim", { p_want: o.limits.want, p_global: o.limits.global,
        p_per_person_day: o.limits.perPersonDay, p_per_site_minute: o.limits.perSiteMinute });
      if (!Array.isArray(r)) throw Error("PREPARE_QUEUE_UNAVAILABLE");
      return r as PrepareRequestRow[];
    }, { tries: 2, baseMs: o.retry?.baseMs, sleep: o.retry?.sleep });
  } catch (e) {
    out.claim_error = String((e as Error)?.message ?? e).slice(0, 200);
    log(`prepare dispatch: the requests could not be read (${out.claim_error}); nothing claimed`);
    return out;
  }
  out.claimed = rows.length;
  const one = async (r: PrepareRequestRow): Promise<{ request: string; sandbox: string } | { request: string; why: string }> => {
    let sandbox = "";
    try {
      sandbox = await withRetry(() => o.host.create({ name: `trainee-prep-${r.id.slice(0, 8)}-${crypto.randomUUID().slice(0, 8)}` }), o.retry);
      await o.rpc("career_apply_prepare_request_sandbox", { p_id: r.id, p_lease: r.lease_token, p_sandbox: sandbox });
      const token = await prepareToken(o.secret, r.id, r.lease_token, sandbox);
      await withRetry(() => o.host.run(sandbox, { CLOUD_PREPARE_ID: r.id, CLOUD_SANDBOX_ID: sandbox, CLOUD_JOB_TOKEN: token, CLOUD_BRIDGE_URL: o.bridgeUrl }, PREPARE_SCRIPT), o.retry);
      return { request: r.id, sandbox };
    } catch (e) {
      const why = String((e as Error)?.message ?? e).slice(0, 200);
      if (sandbox) await o.host.stop(sandbox).catch(() => {});
      // The chat told them it started; they are told it did not, once, on their channel (never after STOP).
      await o.rpc("career_apply_prepare_request_notice", { p_id: r.id, p_lease: r.lease_token, p_text: RUNNER_UNAVAILABLE_TEXT }).catch(() => {});
      await o.rpc("career_apply_prepare_request_finish", { p_id: r.id, p_lease: r.lease_token, p_state: "failed",
        p_outcome: { reason: "RUNNER_UNAVAILABLE", detail: why }, p_card: null }).catch(() => {});
      return { request: r.id, why };
    }
  };
  // Bounded parallel; reported in the claim's order.
  const n = Math.max(1, Math.min(32, Math.floor(Number(o.parallel)) || 8));
  for (let i = 0; i < rows.length; i += n) {
    for (const x of await Promise.all(rows.slice(i, i + n).map(one))) {
      if ("sandbox" in x) out.started.push(x); else out.unavailable.push(x);
    }
  }
  log(`prepare dispatch: claimed ${out.claimed}, started ${out.started.length}, not started ${out.unavailable.length}`);
  return out;
}

// The chat's kick (agent-chat kickPrepare): { user_id, job_ids }, any number of them (the database splits a big request
// into parts; nothing is cut). 202 when the request is accepted (it runs now or within the minute); 429 only when a
// per-person number was set and today's is used (the chat then says it has not started); 400/409 on anything else. The
// token is checked by the caller.
export async function handlePrepareDoor(body: any, d: { rpc: Rpc; perPersonDay: number | null; kick?: () => void }): Promise<{ status: number; body: unknown }> {
  const user = String(body?.user_id ?? "");
  const ids = Array.isArray(body?.job_ids) ? body.job_ids.map(String).filter((x: string) => x && x.length <= 300) : [];
  if (!UUID.test(user) || !ids.length) return { status: 400, body: { error: "bad request" } };
  let r: any;
  try {
    r = await d.rpc("career_apply_prepare_request_put", { p_user: user, p_job_ids: ids, p_per_person_day: d.perPersonDay });
  } catch (e) {
    const msg = String((e as Error)?.message ?? e);
    return { status: 409, body: { error: /nothing_to_prepare/.test(msg) ? "nothing to prepare" : "refused" } };
  }
  if (!r?.accepted) return { status: 429, body: { request: r?.id ?? null, waiting_for: r?.waiting_for ?? "per_person_day" } };
  d.kick?.();
  return { status: 202, body: { accepted: typeof r.postings === "number" ? r.postings : ids.length, request: r.id } };
}

// ------------------------------------------------------------------------------------------------ the bridge
// What the sandbox may call. Every one names the person from the request row, never from the body; the posting-scoped
// ones must name one of the request's postings.
const PERSON_RPCS = new Set(["career_apply_answers_for", "career_apply_profile_for"]);
const POSTING_RPCS = new Set(["career_apply_prepare_attempt_for", "career_apply_prepare_ask_for", "career_apply_prepare_for"]);
export const PREPARE_OPS = ["request", "rpc", "resume", "tailored", "finish"] as const;
export interface PrepareBridgeDeps {
  rpc: Rpc;
  readRequest: (id: string) => Promise<PrepareRequestRow | null>;
  secret: string;
  stop?: (sandbox: string) => Promise<void>;
  now?: () => number;
  // WO-G: the review File links for a card's applications (application_review_links.ts); absent, the card is as before.
  review?: (user: string, preparedIds: string[]) => Promise<string | null>;
  // D-094: the File of a batch (application_review_links.ts supabaseBatchFile): every application of the batch with its exact
  // payload. Present, a request's parts are ONE batch with ONE card (a summary plus this File) when the batch does not fit one
  // card text; absent, every request shows its own card as before.
  batchFile?: (user: string, rows: any[]) => Promise<{ id: string; url: string } | null>;
  // MASS APPLY CONVERSATIONS: each ready application's role and what its posting states (where, pay and deadline as posted),
  // shown on the card (career_apply_cards.ts withRoles); absent or failing, the card is as before.
  describe?: (user: string, rows: any[]) => Promise<any[]>;
  // R13 (tailor-batch): the sandbox's tailored resume for one posting is checked here and kept for that posting
  // ("tailored": the file rules, and every line it prints on the person's confirmed record); a prepared application that
  // says its resume is tailored must carry that kept file (never the base resume itself), and what it says the file shows
  // (resume_tailoring) is derived again here from the kept bytes and the posting's own words. Absent, "tailored" is
  // refused and a tailored claim is not stored (the kept resume goes, as before).
  tailored?: boolean;
}
// D-094: every outcome a sandbox reports is read (before: the first 100), and the row keeps them within its bound (60,000 bytes,
// 20261026230017): the details are shortened, then dropped, before any outcome is; past that, the counts by outcome stand in.
export function storedOutcomes(all: { job_id: string; outcome: string; detail: string }[]): unknown[] | Record<string, unknown> {
  const fits = (x: unknown) => JSON.stringify(x).length <= 50_000;
  if (fits(all)) return all;
  const short = all.map((o) => ({ ...o, detail: o.detail.slice(0, 60) }));
  if (fits(short)) return short;
  const bare = all.map(({ job_id, outcome }) => ({ job_id, outcome }));
  if (fits(bare)) return bare;
  const counts: Record<string, number> = {};
  for (const o of all) counts[o.outcome] = (counts[o.outcome] ?? 0) + 1;
  return { total: all.length, counts };
}
// D-094: a sanity bound on the outcomes one finish reads (the job_ids bound of 20261116140000), far above any one request.
export const OUTCOMES_READ = 10000;
// MASS APPLY CONVERSATIONS (2026-11-17, ag/ma-10-whole-request-prep; source ag/mass-apply-10 b01849ec0; D-092 and D-094,
// owner 2026-11-16: every posting of a request prepared in one pass; D-NO-LIMITS): the person's candidates are read whole
// when the bounded read does not cover the request. The read was bounded at 25 per person, and the database numbers a
// person's candidates BEFORE it drops the ones already prepared (career_apply_prepare_candidates_for: rn, then "not exists
// prepared"), so after the first 25 were prepared the sandbox's next round read the same 25, all dropped, and stopped: a
// request of 50 postings prepared 25, the card showed those 25, and the other 25 were never prepared, with nothing said
// (eval MA14). CANDIDATES_READ is a sanity bound on the argument only (the function takes any number), far above any one
// request.
export const CANDIDATES_READ = 10000;
const refuse = (status: number, error: string) => ({ status, body: { error } });
// R13: tailored files this process has already checked against the same confirmed record (user | file hash | record hash).
const TAILORED_OK = new Set<string>();
// The resume one posting's application sends (R9-G2): the tailored file kept for that posting when there is one (its row
// names the posting), else the kept resume, as before.
// Review of #899 (D-007): with `fresh` (the bridge's tailored check on, as production runs it), a posting's file is used only
// while every line it prints is still on the person's CURRENT confirmed record: a file made in an earlier round (a batch's or
// their own) that prints an employer, a GPA or anything else they have since corrected or removed is not sent; their kept
// resume goes instead, said as not tailored.
async function resumeFor(rpc: Rpc, user: string, posting: string | null, fresh?: (file: any) => Promise<boolean>): Promise<any> {
  if (posting) {
    const own = await rpc("career_apply_cloud_resume_for_posting", { p_user: user, p_posting: posting });
    if (own && typeof own === "object" && typeof own.filename === "string" && own.posting === posting && (!fresh || await fresh(own))) return own;
  }
  return await rpc("career_apply_cloud_resume_kept_for", { p_user: user });
}
// The check behind `fresh`: the file's bytes against the person's confirmed record as it is now (and their typed contact),
// remembered per (person, file, record) so a batch of 50 checks each file once per record.
function freshCheck(rpc: Rpc, user: string): (file: any) => Promise<boolean> {
  let record: Promise<{ profile: any; own: string[]; key: string }> | null = null;
  return async (file: any) => {
    const { ownContact, sha256Hex, tailoredFileProblems } = await import("./career_batch_tailor.ts");
    record ??= (async () => {
      const profile = await rpc("career_apply_profile_for", { p_user: user });
      const own = ownContact(await rpc("career_apply_answers_for", { p_user: user }).catch(() => []));
      return { profile, own, key: await sha256Hex(JSON.stringify([profile, own])) };
    })();
    const r = await record;
    if (!r.profile || typeof r.profile !== "object") return false;
    const seen = `${user}|${String(file.sha256)}|${r.key}`;
    if (TAILORED_OK.has(seen)) return true;
    let bytes: Uint8Array;
    try { bytes = Uint8Array.from(atob(String(file.b64 ?? "")), (ch) => ch.charCodeAt(0)); } catch { return false; }
    const ok = !(await tailoredFileProblems(bytes, r.profile, r.own)).length;
    if (ok) { TAILORED_OK.add(seen); if (TAILORED_OK.size > 5000) TAILORED_OK.clear(); }
    return ok;
  };
}

export async function handlePrepareBridge(op: string, body: any, d: PrepareBridgeDeps): Promise<{ status: number; body: unknown }> {
  if (!(PREPARE_OPS as readonly string[]).includes(op)) return refuse(404, "unknown operation");
  const id = String(body?.id ?? ""), sandbox = String(body?.sandbox ?? ""), token = String(body?.token ?? "");
  if (!UUID.test(id) || !/^[A-Za-z0-9_-]{1,128}$/.test(sandbox) || !/^[0-9a-f]{64}$/.test(token)) return refuse(400, "invalid request");
  let row: PrepareRequestRow | null;
  try { row = await d.readRequest(id); } catch { return refuse(503, "the requests could not be read"); }
  const now = (d.now ?? Date.now)();
  if (!row || row.state !== "running" || !row.lease_token || !row.claimed_at || Date.parse(row.claimed_at) <= now - 15 * 60_000 ||
    !sameText(token, await prepareToken(d.secret, id, row.lease_token, sandbox))) return refuse(403, "not this sandbox's request");
  const user = row.user_id, lease = row.lease_token, postings = new Set(row.job_ids);
  try {
    switch (op as typeof PREPARE_OPS[number]) {
      case "request":
        return { status: 200, body: { id, user_id: user, job_ids: row.job_ids } };
      case "resume": {
        // R9-G2 (E09): a posting of this request may have its own tailored resume ("tailor ... and apply with it"):
        // that file for that posting, else the kept one. A posting not in this request reads the kept one only.
        const posting = typeof body?.posting === "string" && postings.has(body.posting) ? body.posting : null;
        return { status: 200, body: await resumeFor(d.rpc, user, posting, d.tailored ? freshCheck(d.rpc, user) : undefined) };
      }
      case "tailored": {
        // R13: a resume the sandbox tailored for one of this request's postings. The sandbox read a page nobody trusts, so
        // its file is not trusted either: it is kept only when it obeys the file rules and every line it prints is on the
        // person's confirmed record (career_batch_tailor.ts tailoredFileProblems), then for that posting only.
        if (!d.tailored) return refuse(403, "tailored resumes are not kept here");
        const posting = typeof body?.posting === "string" && postings.has(body.posting) ? body.posting : null;
        if (!posting) return refuse(403, "not one of this request's postings");
        const b64 = typeof body?.b64 === "string" ? body.b64 : "", filename = String(body?.filename ?? "");
        if (!b64 || b64.length > 2_900_000 || !/^[A-Za-z0-9][A-Za-z0-9._ -]{0,150}\.pdf$/.test(filename)) return refuse(400, "invalid tailored resume");
        let pdf: Uint8Array;
        try { pdf = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0)); } catch { return refuse(400, "invalid tailored resume"); }
        const profile = await d.rpc("career_apply_profile_for", { p_user: user });
        const { ownContact, tailoredFileProblems } = await import("./career_batch_tailor.ts");
        const own = ownContact(await d.rpc("career_apply_answers_for", { p_user: user }).catch(() => []));
        // One check per file and record: the same bytes against the same confirmed record and answers give the same answer.
        const { sha256Hex } = await import("./career_batch_tailor.ts");
        const seen = `${user}|${await sha256Hex(pdf)}|${await sha256Hex(JSON.stringify([profile, own]))}`;
        const problems = TAILORED_OK.has(seen) ? [] : profile && typeof profile === "object" ? await tailoredFileProblems(pdf, profile, own) : ["no confirmed profile to check it against"];
        if (!problems.length) { TAILORED_OK.add(seen); if (TAILORED_OK.size > 5000) TAILORED_OK.clear(); }
        if (problems.length) return refuse(422, `tailored resume refused: ${problems.slice(0, 2).join("; ")}`);
        // Kept as the batch's (origin 'batch'): never taken for the person's own tailored file (review of #899).
        const sha = await d.rpc("career_apply_posting_resume_put_batch", { p_user: user, p_posting: posting, p_filename: filename, p_b64: b64 });
        return { status: 200, body: { sha256: typeof sha === "string" ? sha : null } };
      }
      case "rpc": {
        const name = String(body?.name ?? ""), args = body?.args && typeof body.args === "object" && !Array.isArray(body.args) ? body.args : {};
        if (name === "career_apply_prepare_candidates") {
          // Read for THIS person only (the limit counts their rows, never other people's); the filter below is defence in depth.
          const mine = (rows: unknown) => (Array.isArray(rows) ? rows : []).filter((c: any) => c?.user_id === user && postings.has(String(c?.job_id)));
          let got = mine(await d.rpc("career_apply_prepare_candidates_for", { p_user: user, p_now: new Date(now).toISOString(), p_per_person: 25, p_limit: 500 }));
          // Fewer than the request's postings: read again, whole (CANDIDATES_READ), so the rest of the request is prepared too.
          if (got.length < postings.size) got = mine(await d.rpc("career_apply_prepare_candidates_for", { p_user: user, p_now: new Date(now).toISOString(), p_per_person: CANDIDATES_READ, p_limit: CANDIDATES_READ }));
          return { status: 200, body: got };
        }
        if (PERSON_RPCS.has(name)) return { status: 200, body: await d.rpc(name, { p_user: user }) };
        if (POSTING_RPCS.has(name)) {
          if (!postings.has(String(args.p_posting_job_id ?? ""))) return refuse(403, "not one of this request's postings");
          if (args.p_user !== undefined && args.p_user !== user) return refuse(403, "not this request's person");
          if (name === "career_apply_prepare_for") {
            // The sandbox read a page nobody trusts: the application must be for the link this request asked for, and
            // its card must say exactly what it sends (career_prepared_card.ts), or nothing is stored.
            const posting = await d.rpc("career_apply_prepare_request_posting", { p_id: id, p_lease: lease, p_posting: String(args.p_posting_job_id) });
            const payload = args.p_payload;
            if (!posting || typeof posting.url !== "string" || !payload || typeof payload !== "object" || payload.url !== posting.url) {
              return refuse(403, "not the application for this request's posting");
            }
            // The card must name the file this posting's application sends: its tailored resume, else the kept one.
            const kept = await resumeFor(d.rpc, user, String(args.p_posting_job_id), d.tailored ? freshCheck(d.rpc, user) : undefined);
            const problem = preparedCardProblem(payload, args.p_card_lines, kept && typeof kept.filename === "string" ? { filename: kept.filename } : null);
            if (problem) return refuse(422, `card refused: ${problem}`);
            // R13: a resume said to be tailored is the file kept for this posting and not the base resume byte for byte; what
            // the payload says it shows is replaced by the bridge's own derivation from the kept file and the posting (the
            // payload hash is the database's, over what is stored), so nothing the sandbox wrote about it reaches the File.
            if (payload.resume_tailored === true) {
              if (!d.tailored) return refuse(422, "card refused: tailored resumes are not checked here");
              if (!(kept?.posting === String(args.p_posting_job_id) && kept?.sha256 === payload.resume_sha256)) return refuse(422, "card refused: the tailored resume is not the file kept for this posting");
              const base = await d.rpc("career_apply_cloud_resume_kept_for", { p_user: user });
              if (base && base.sha256 === payload.resume_sha256) return refuse(422, "card refused: that file is the base resume, not a tailored one");
              const { pdfLines, tailoringFromFile } = await import("./career_batch_tailor.ts");
              const profile = await d.rpc("career_apply_profile_for", { p_user: user });
              const bytes = Uint8Array.from(atob(String(kept.b64 ?? "")), (ch) => ch.charCodeAt(0));
              args.p_payload = { ...payload, resume_tailoring: tailoringFromFile({ lines: await pdfLines(bytes), title: String(posting.title ?? ""), description: String(posting.description ?? ""), profile, now: now }) };
            } else {
              if (payload.resume_tailoring !== undefined) return refuse(422, "card refused: a tailoring summary on a resume that is not tailored");
              // Review of #899 round 3: an untagged application sends exactly the file this bridge hands out for the posting
              // (already checked against the current record), never another stored file under the base file's name.
              if (!kept || payload.resume_sha256 !== kept.sha256) return refuse(422, "card refused: the resume sent is not the file kept for this posting");
            }
          }
          // A try names no prepared application from the sandbox: only career_apply_prepare_for (checked above) links one, and
          // never with outcome 'ready' (that is what a stored, checked application records itself).
          if (name === "career_apply_prepare_attempt_for" && (args.p_prepared != null || args.p_outcome === "ready")) {
            return refuse(403, "a try cannot name a prepared application");
          }
          return { status: 200, body: await d.rpc(name, { ...args, p_user: user }) };
        }
        return refuse(403, "not a preparation call");
      }
      case "finish": {
        // D-094: every outcome of the request (the first 100 were read before: a request of 122 lost 22).
        const outcomes = Array.isArray(body?.outcomes) ? body.outcomes.slice(0, OUTCOMES_READ).map((o: any) => ({
          job_id: String(o?.job_id ?? "").slice(0, 300), outcome: String(o?.outcome ?? "").slice(0, 20), detail: String(o?.detail ?? "").slice(0, 300),
        })) : [];
        // D-094: the parts of one request are one batch (20261116140000). Each part records that it finished; only the last part
        // to finish shows the batch, all of it, on ONE card. The read failing (the migration not applied yet): as before.
        let batch: { requests: number; open: number } | null = null;
        if (d.batchFile) {
          const b = await d.rpc("career_apply_prepare_batch_done", { p_id: id, p_lease: lease }).catch(() => null);
          if (b && typeof b.open === "number" && typeof b.requests === "number") batch = { requests: b.requests, open: b.open };
        }
        const heldForBatch = !!batch && batch.open > 0, multi = !!batch && batch.requests > 1;
        // The card the person asked for, shown now: every application this request (D-094: its batch) made ready.
        let ready = heldForBatch ? [] : await d.rpc(batch ? "career_apply_prepare_batch_ready" : "career_apply_prepare_request_ready", { p_id: id, p_lease: lease });
        if (d.describe && Array.isArray(ready) && ready.length) ready = await d.describe(user, ready).catch(() => ready);
        let card: string | null = null, push = "nothing_ready";
        const c = Array.isArray(ready) && ready.length ? cardFor(ready.filter((r: any) => { const one = cardFor([r]); return one !== null && "take" in one; })) : null;
        // MASS APPLY (2026-11-01): ONE card for the batch. While the person still has a question open (another posting of
        // the batch waits on their answer), no card is pushed: it would show part of the batch and be replaced by the next.
        // The card goes when the last answer readies the rest.
        // Nor while another of their postings still waits to be prepared (questions are asked a round at a time, so one
        // posting can be ready while the rest have not asked theirs yet). A held card is not lost: "show my applications"
        // and the scheduled push show it.
        const readyNow = new Set(outcomes.filter((o: { outcome: string }) => o.outcome === "ready").map((o: { job_id: string }) => o.job_id));
        const stillAsking = c && "take" in c ? await (async () => {
          const q = await d.rpc("career_apply_questions_open_as", { p_user: user, p_limit: 1 });
          if (Array.isArray(q) && q.length) return true;
          // Every one of the person's candidates is numbered (CANDIDATES_READ, as above: one waiting past the 25th still holds the
          // card), but only readyNow.size + 1 rows come back: the database drops prepared ones itself, so one row not ready now
          // is all this needs (review of ag/mass-apply-10: never 10,000 rows into memory on every finish).
          const more = await d.rpc("career_apply_prepare_candidates_for", { p_user: user, p_now: new Date(now).toISOString(), p_per_person: CANDIDATES_READ, p_limit: readyNow.size + 1 });
          return Array.isArray(more) && more.some((x: any) => x?.user_id === user && !readyNow.has(String(x?.job_id)));
        })().catch(() => false) : false; // unreadable: pushed as before (never hold a card on a read that failed)
        // A card is one message (4,000 characters): when the batch's ready applications do not all fit, a card of the first
        // few would be a second, partial card. They are told the batch is ready instead; "show my applications" shows all of
        // them on one card, in pages, with one Approve.
        const fits = Array.isArray(ready) ? ready.filter((r: any) => { const one = cardFor([r]); return one !== null && "take" in one; }).length : 0;
        const partial = !stillAsking && c && "take" in c && c.take.length < fits;
        // D-094: a batch that does not fit one text (it would need pages) or spans the parts of a request is ONE card: a short
        // summary plus the File of every application, the yes bound to that File's hash (career_apply_card_push_batch_for). A
        // batch that fits one text is shown inline exactly as before. When the File cannot be made or pushed, a one-request
        // batch is shown as before (paged); a batch of several parts is told it is ready.
        let fileFailed = false;
        const fitting = c && "take" in c ? (ready as any[]).filter((r: any) => { const one = cardFor([r]); return one !== null && "take" in one; }) : [];
        const whole = partial ? batchFor(fitting) : null;
        const oneText = !!whole && !("tooLong" in whole) && whole.take.length === fitting.length && !whole.skipped.length && whole.parts.length < 2 && whole.text.length <= CARD_HARD_LIMIT;
        if (heldForBatch) push = "held_for_batch";
        else if (!stillAsking && d.batchFile && c && "take" in c && ((partial && !oneText) || multi)) {
          const all = fitting;
          const file = await d.batchFile(user, all).catch(() => null);
          const text = file ? batchSummaryText(all, file.url) : null;
          const pushed = file && text && text.length <= CARD_HARD_LIMIT ? await d.rpc("career_apply_card_push_batch_for", { p_user: user, p_request: id,
            p_ids: all.map((p: any) => p.id), p_text: text, p_file: file.id, p_now: new Date(now).toISOString() })
            .catch((e: unknown) => { console.error("batch card:", (e as Error)?.message ?? e); return undefined; }) : undefined;
          if (typeof pushed === "string" && /^[0-9a-f-]{36}$/i.test(pushed)) { card = pushed; push = "shown_file"; }
          else if (pushed === null) push = "held";
          else fileFailed = true;
        }
        if (heldForBatch || push === "shown_file" || push === "held") { /* decided above */ }
        else if (fileFailed && multi) {
          const told = !!await d.rpc("career_apply_prepare_request_notice", { p_id: id, p_lease: lease,
            p_text: `All ${fits} applications are ready. Say "show my applications" to see every one on one card and approve them with one tap. Nothing was sent.` });
          push = told ? "told_ready" : "held";
        }
        else if (stillAsking) push = "held_for_answers";
        else if (partial) {
          // R9-G2 (E05, D-MS-1 paged): the whole batch as ONE card in numbered pages ("1/3", "2/3", "3/3"), each one text;
          // the card's one hash covers every application on it, and a yes approves only once every page was delivered
          // (career_apply_card_push_paged_for, career_apply_card_answer_for). Only when that cannot be built is the person
          // told to ask for the card instead, as before.
          const all = (ready as any[]).filter((r: any) => { const one = cardFor([r]); return one !== null && "take" in one; });
          const b = batchFor(all);
          const pages = b && !("tooLong" in b) && b.take.length === all.length && !b.skipped.length && b.parts.length >= 2
            ? b.parts.map((t, i) => `${i + 1}/${b.parts.length}\n${t}`) : [];
          const links = d.review && b && !("tooLong" in b) ? await d.review(user, b.take.map((p) => p.id)).catch(() => null) : null;
          if (pages.length) pages[pages.length - 1] = withLinks(pages[pages.length - 1], links);
          // The paged push is 20261108100000's: where it is not there yet (the owner has not applied it) or refuses, the
          // person is told the batch is ready, exactly as before; nothing is half-shown.
          const paged = pages.length ? await d.rpc("career_apply_card_push_paged_for", { p_user: user, p_request: id, p_ids: (b as any).take.map((p: any) => p.id),
            p_pages: pages, p_now: new Date(now).toISOString() }).catch((e: unknown) => { console.error("paged card:", (e as Error)?.message ?? e); return undefined; }) : undefined;
          // fix/r9-apply-completion: the whole batch on ONE page (more than one pushed card's 1,600 characters, at most a
          // page's 3,800, under a text's 4,000) is pushed as that one card, every application on it: before, it was neither a
          // one-text card nor two pages, so the person was told to ask for it and their yes approved nothing (e2e F-AP-096:
          // 8 links, all prepared, never shown). The same push and the same one hash over exactly what the card shows.
          const onePage = !pages.length && b && !("tooLong" in b) && b.take.length === all.length && !b.skipped.length && b.text.length <= CARD_HARD_LIMIT
            ? await d.rpc("career_apply_card_push_requested_for", { p_user: user, p_request: id, p_ids: b.take.map((p) => p.id), p_text: withLinks(b.text, links),
              p_now: new Date(now).toISOString() }).catch((e: unknown) => { console.error("one-page card:", (e as Error)?.message ?? e); return undefined; })
            : undefined;
          if (typeof paged === "string" && /^[0-9a-f-]{36}$/i.test(paged)) { card = paged; push = "shown_paged"; }
          else if (typeof onePage === "string" && onePage) { card = onePage; push = "shown"; }
          else if (paged === null || onePage === null) push = "held";
          else {
            const told = !!await d.rpc("career_apply_prepare_request_notice", { p_id: id, p_lease: lease,
              p_text: `All ${fits} applications are ready. Say "show my applications" to see every one on one card and approve them with one tap. Nothing was sent.` });
            push = told ? "told_ready" : "held";
          }
        }
        if (c && "take" in c && !stillAsking && !partial && !heldForBatch && !multi && push !== "shown_file" && push !== "held") {
          const links = d.review ? await d.review(user, c.take.map((p) => p.id)).catch(() => null) : null;
          card = await d.rpc("career_apply_card_push_requested_for", { p_user: user, p_request: id, p_ids: c.take.map((p) => p.id), p_text: withLinks(c.text, links),
            p_now: new Date(now).toISOString() });
          push = card ? "shown" : "held";
        }
        // Nothing ready because the form asks what they have not told Trainee: those questions, texted now, numbered as
        // "what do you need from me" shows them, so their numbered answers are saved by the questions turn.
        let questions = 0;
        if (!card) {
          const open = await d.rpc("career_apply_prepare_request_questions", { p_id: id, p_lease: lease });
          const t = Array.isArray(open) && open.length ? questionsText(open as OpenQuestion[], open.length, undefined, null, PUSH_MAX) : null;
          if (t && await d.rpc("career_apply_questions_push_requested_for", { p_user: user, p_request: id, p_ids: t.take.map((q) => q.id),
            p_text: t.text, p_now: new Date(now).toISOString() })) { questions = t.take.length; push = "questions"; }
        }
        // Nothing to show and nothing to ask: they are told why, in their words, once.
        let told = false;
        if (!card && !questions && push !== "held" && push !== "held_for_answers" && push !== "held_for_batch" && push !== "told_ready" && !outcomes.some((o: { outcome: string }) => o.outcome === "asked" || o.outcome === "ready")) {
          told = !!await d.rpc("career_apply_prepare_request_notice", { p_id: id, p_lease: lease, p_text: notPreparedText(outcomes) });
          if (told) push = "told";
        }
        const r = await d.rpc("career_apply_prepare_request_finish", { p_id: id, p_lease: lease, p_state: "done",
          p_outcome: { outcomes: storedOutcomes(outcomes), ready: Array.isArray(ready) ? ready.length : 0, card: push, questions, ...(batch ? { batch } : {}) }, p_card: card });
        if (d.stop) await d.stop(sandbox).catch(() => {});
        return { status: 200, body: { state: r?.state ?? null, card, push, questions } };
      }
    }
  } catch (e) {
    return refuse(409, String((e as Error)?.message ?? e).slice(0, 300));
  }
  return refuse(404, "unknown operation");
}

// Why nothing could be prepared, per posting, in the person's words: never an engine code, and always that nothing was sent.
const NOT_READY: Record<string, string> = {
  no_resume: "I don't have your resume file to attach. Send your resume here as a PDF or Word file, say it's yours, then ask again",
  refused: "the employer's form could not be filled ahead of time",
  error: "preparing it failed on my side",
};
export function notPreparedText(outcomes: { outcome: string }[]): string {
  const whys = [...new Set(outcomes.filter((o) => o.outcome !== "ready" && o.outcome !== "asked").map((o) => NOT_READY[o.outcome] ?? NOT_READY.error))];
  if (!outcomes.length) {
    return "I couldn't prepare the application you asked for, and I don't know why: nothing was tried and I did not check the reason. It may be no longer open on file, already prepared or tried, or applied to in the last 30 days, but I have not confirmed which. Nothing was sent.";
  }
  return `I couldn't prepare the application you asked for: ${whys.join("; ") || NOT_READY.error}. Nothing was sent.`;
}
