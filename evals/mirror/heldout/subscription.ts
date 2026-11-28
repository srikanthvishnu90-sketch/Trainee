// MIRROR HELD-OUT, the live hook on the owner's Claude SUBSCRIPTION (D-089 subscription mode; measurement only, P2: it never
// tunes). The same run as live.ts (the real handler, production's release flags, harness.ts; every turn scored by score.ts in
// live mode against expect.ts), but every model call is answered by the `claude` CLI through the eval bridge
// (evals/subscription/claude_cli.ts: allowlisted child environment with no API key or auth token, apiKeySource "none" checked
// on every call's init event, the child killed before any model request otherwise). No ANTHROPIC_API_KEY is read or needed,
// and no MIRROR_SPEND_APPROVED: it spends nothing through the API. The usd figures in the records are notional (token counts
// at the D-038 prices). Local only, never in CI.
//
//   TMPDIR=/tmp/tms PGBIN=/opt/homebrew/opt/postgresql@16/bin deno run -A --no-check --import-map=tests/flow/supabase-npm.json \
//     evals/mirror/heldout/subscription.ts [--split dev|heldout] [--sample N] [--seed 7] [--jobs 3] [--label name] [--plan]
//
// --split dev (default) runs every dev conversation; --split heldout runs the seeded sample of --sample N (live.ts's draw), or
//   all 950 without it. The held-out file must match its seal (generate.ts loadSplit).
// --jobs K (1 to 3, default 3): K worker processes, each with its own world (Postgres, person, thread) and its own CLI
//   children; each bridge call is its own `claude -p` process, so calls never share a session. At most 3, so another
//   subscription run (an S3 sitting) is not starved.
// Resume: a conversation whose every turn is already in results/<label>.jsonl or a worker's results/<label>.w<i>.jsonl is
//   skipped; a conversation recorded only in part runs again whole.
// Rate limits: a CLI answer that is a rate or usage limit is retried after 1, 2, 4, 8 and 10 minutes; any other CLI error once
//   after 5 s; the last answer is the product's to handle (it falls back, as in production). Every event is in the stats file.
// Writes results/<label>.jsonl (one line per turn: the record, its rulings and why; git-ignored by convention, like live.ts's)
// and results/<label>-summary.json (rulings G1 to G14, timings, bridge stats, rate-limit events).
import { DEV_PATH, HELDOUT_PATH, loadSplit, type Conversation } from "./generate.ts";
import { runConversations, type TurnRecord } from "./harness.ts";
import { printSummary, scoreTurn, summarize } from "./score.ts";
import { completeRecords, estimateWallS, keyGuard, parseJsonl, sample, shard, stats, withBackoff, type BridgeEvent } from "./subscription_lib.ts";
import { inCi } from "../../subscription/claude_cli.ts";
import { emptyEvents, judgeTimedOut, tap, tapSummary, type TapEvents } from "../../subscription/bridge_tap.ts";
import { brainEnvOverrides, enterSubscriptionEnv, SUBSCRIPTION_PLACEHOLDER_KEY, subscriptionFetch } from "../../career/run.ts";

const a = Deno.args, opt = (n: string) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : undefined; };
const RESULTS = new URL("./results/", import.meta.url).pathname;
const split = opt("--split") ?? "dev", seed = Number(opt("--seed") ?? 7), jobs = Number(opt("--jobs") ?? 3);
const label = opt("--label") ?? `sub-${split}-${new Date().toISOString().slice(0, 10)}`;
type Rec = TurnRecord & { cli_errors?: number; rate_limits?: number; bridge?: ReturnType<typeof tapSummary> & TapEvents };

if (inCi()) { console.log("refused: subscription mode never runs in CI (D-089)"); Deno.exit(3); }
// D-089: the run measures the committed code: nothing in the environment may change the brain, its model, the gateway or a switch.
const overrides = brainEnvOverrides(Deno.env.toObject());
if (overrides.length) { console.log(`refused: the environment sets ${overrides.join(", ")}; unset them (D-089)`); Deno.exit(3); }
if (!["dev", "heldout"].includes(split)) { console.log("usage: subscription.ts [--split dev|heldout] [--sample N] [--seed S] [--jobs 1-3] [--label name] [--plan]"); Deno.exit(2); }
if (!(jobs >= 1 && jobs <= 3)) { console.log("refused: --jobs is 1 to 3 (the subscription is shared with other runs)"); Deno.exit(2); }

const loaded = await loadSplit(split === "dev" ? DEV_PATH : HELDOUT_PATH);
const n = Number(opt("--sample") ?? 0);
const convs: Conversation[] = n > 0 ? sample(loaded, n, seed) : loaded;

// ------------------------------------------------------------------------------------------------ worker
if (a.includes("--worker")) {
  const w = Number(opt("--worker")), ids = new Set<string>(JSON.parse(await Deno.readTextFile(opt("--todo")!)));
  const mine = convs.filter((c) => ids.has(c.id));
  const shardPath = `${RESULTS}${label}.w${w}.jsonl`, statsPath = `${RESULTS}${label}.w${w}.stats.json`;
  const cli = await import("../../subscription/claude_cli.ts");
  await cli.preflight();
  enterSubscriptionEnv(Deno.env);
  const events: BridgeEvent[] = [];
  let convErrors = 0, convRate = 0, refusedBelow = 0;
  const onEvent = (e: BridgeEvent) => {
    events.push(e);
    if (e.kind === "error" || e.kind === "rate_limit") { convErrors++; if (e.kind === "rate_limit") convRate++; }
    console.log(`[w${w}] bridge ${e.kind} (attempt ${e.attempt}${e.wait_ms ? `, waiting ${Math.round(e.wait_ms / 1000)} s` : ""}): ${e.message.slice(0, 160)}`);
  };
  // The tap sits outside the back-off, so a judge call's latency is what the product waited (retries included).
  const taps = new Map<string, TapEvents>();
  let current = "";
  const toCli = keyGuard(SUBSCRIPTION_PLACEHOLDER_KEY, tap(withBackoff(cli.cliFetch, { onEvent }), () => { if (!taps.has(current)) taps.set(current, emptyEvents()); return taps.get(current)!; }));
  // Only the Messages endpoint is answered (by the CLI); any other model-host URL is refused here, never sent.
  const refuse = (async () => { refusedBelow++; return Response.json({ type: "error", error: { type: "not_found_error", message: "subscription mode: only /v1/messages is bridged" } }, { status: 404 }); }) as unknown as typeof fetch;
  globalThis.fetch = subscriptionFetch(toCli, cli.isMessagesUrl, refuse);
  const t0 = performance.now();
  const writeStats = (extra: Record<string, unknown> = {}) => Deno.writeTextFileSync(statsPath, JSON.stringify({ worker: w, conversations: mine.length, wall_s: Math.round((performance.now() - t0) / 1000), cli: cli.stats, events, refused_non_messages: refusedBelow, ...extra }, null, 1) + "\n");
  // The harness hands a conversation's records over together, after its last turn: they are appended (synchronously) as soon
  // as the conversation is whole, so a worker that dies loses at most the conversation it was in.
  const want = new Map(mine.map((c) => [c.id, c.turns.length]));
  const pending = new Map<string, Rec[]>();
  const ran = await runConversations(mine, {
    mode: "live", budgetUsd: Infinity, liveKey: SUBSCRIPTION_PLACEHOLDER_KEY,
    onTurnStart: (id) => { current = id; },
    onTurn: (r) => {
      const ev = taps.get(r.id) ?? emptyEvents();
      taps.delete(r.id);
      const xs = [...(pending.get(r.conv) ?? []), { ...r, cli_errors: convErrors, rate_limits: convRate, bridge: { ...tapSummary(ev), ...ev } }];
      pending.set(r.conv, xs);
      if (xs.length < (want.get(r.conv) ?? 0)) return;
      Deno.writeTextFileSync(shardPath, xs.map((x) => JSON.stringify(x)).join("\n") + "\n", { append: true });
      console.log(`[w${w}] ${r.conv} done: ${xs.length} turns, ${Math.round(xs.reduce((s, x) => s + x.ms, 0) / 1000)} s, cli errors ${convErrors}`);
      pending.delete(r.conv); convErrors = 0; convRate = 0;
      for (const k of [...taps.keys()]) if (k.startsWith(`${r.conv}.setup`)) taps.delete(k);
      writeStats();
    },
  });
  writeStats({ outbound: ran.outbound, stopped: ran.stopped });
  Deno.exit(0);
}

// ------------------------------------------------------------------------------------------------ orchestrator
const turnsOf = (cs: Conversation[]) => cs.reduce((s, c) => s + c.turns.length, 0), setupOf = (cs: Conversation[]) => cs.reduce((s, c) => s + c.setup.turns.length, 0);
await Deno.mkdir(RESULTS, { recursive: true });
const outPath = `${RESULTS}${label}.jsonl`;
const shardFiles = [...Deno.readDirSync(RESULTS)].map((e) => e.name).filter((f) => f.startsWith(`${label}.w`) && f.endsWith(".jsonl")).map((f) => `${RESULTS}${f}`);
const readOr = (p: string) => { try { return Deno.readTextFileSync(p); } catch { return ""; } };
const prior = [outPath, ...shardFiles].flatMap((p) => parseJsonl<Rec>(readOr(p)));
const { done } = completeRecords(prior, convs);
const todo = convs.filter((c) => !done.has(c.id));
console.log(`plan: ${convs.length} ${split} conversations (${turnsOf(convs)} scored turns, ${setupOf(convs)} setup turns); ${done.size} already recorded, ${todo.length} to run at --jobs ${jobs}`);
if (a.includes("--plan")) Deno.exit(0);

// D-091: the measurement stands for a commit, so the code it runs must be exactly the committed code.
const dirty = await new Deno.Command("git", { args: ["status", "--porcelain", "--", "supabase", "packages", "evals", ":!evals/mirror/heldout/results", ":!evals/mirror/instinct-wa-batch1/results", ":!evals/career/results"], stdout: "piped" }).output();
const dirtyText = new TextDecoder().decode(dirty.stdout).trim();
if (!dirty.success || dirtyText) { console.log(`refused: needs a clean checkout (no change under supabase/, packages/ or evals/ outside results/):\n${dirtyText}`); Deno.exit(3); }
const sha = new TextDecoder().decode((await new Deno.Command("git", { args: ["rev-parse", "--short=10", "HEAD"], stdout: "piped" }).output()).stdout).trim();

const t0 = performance.now();
const startedAt = new Date().toISOString();
if (todo.length) {
  // Each worker's environment: this one's minus anything that could bill an API key (the bridge's child CLI gets its own allowlist).
  const env = Object.fromEntries(Object.entries(Deno.env.toObject()).filter(([k]) => !/^ANTHROPIC_/.test(k)));
  const self = new URL(import.meta.url).pathname;
  const parts = shard(todo, jobs);
  const runs = parts.map(async (part, w) => {
    const todoPath = `${RESULTS}${label}.w${w}.todo.json`;
    await Deno.writeTextFile(todoPath, JSON.stringify(part.map((c) => c.id)));
    const args = ["run", "-A", "--no-check", "--import-map=tests/flow/supabase-npm.json", self, "--worker", String(w), "--todo", todoPath, "--split", split, "--seed", String(seed), "--label", label, ...(n > 0 ? ["--sample", String(n)] : [])];
    const p = new Deno.Command(Deno.execPath(), { args, env, clearEnv: true, stdout: "inherit", stderr: "inherit" }).spawn();
    const st = await p.status;
    await Deno.remove(todoPath).catch(() => {});
    return st.code;
  });
  const codes = await Promise.all(runs);
  if (codes.some((c) => c !== 0)) console.log(`a worker exited non-zero: ${codes.join(",")} (rerun the same command to resume)`);
}
const wallS = Math.round((performance.now() - t0) / 1000);

// merge, score, summarize
const allShards = [...Deno.readDirSync(RESULTS)].map((e) => e.name).filter((f) => f.startsWith(`${label}.w`) && f.endsWith(".jsonl")).map((f) => `${RESULTS}${f}`);
const lines = [outPath, ...allShards].flatMap((p) => parseJsonl<Rec>(readOr(p)));
const { records } = completeRecords(lines, convs);
const byId = new Map(convs.flatMap((c) => c.turns.map((t) => [t.id, t] as const)));
const scores = records.map((r) => scoreTurn(byId.get(r.id)!.expect, r, "live"));
await Deno.writeTextFile(outPath, records.map((r, i) => JSON.stringify({ ...r, rulings: scores[i].rulings, why: scores[i].why })).join("\n") + (records.length ? "\n" : ""));
for (const f of allShards) await Deno.remove(f);
const statFiles = [...Deno.readDirSync(RESULTS)].map((e) => e.name).filter((f) => f.startsWith(`${label}.w`) && f.endsWith(".stats.json"));
const workers = statFiles.map((f) => JSON.parse(Deno.readTextFileSync(`${RESULTS}${f}`)));
const ranConvs = convs.filter((c) => records.some((r) => r.conv === c.id));
const s = summarize(`${split} subscription`, ranConvs, scores);
// clean conversations: none of their model calls met a CLI error (an errored call is a fallback, not the model's answer)
const clean = scores.filter((_, i) => !records[i].cli_errors);
const sClean = summarize(`${split} subscription, conversations with no CLI error`, ranConvs, clean);
// Timeout parity (eval side): a turn whose support-judge call took longer than the product's 8 s race had its claims counted "no"
// by the clock, not the judge. Such turns are coverage gaps for the text rulings: shown, and scored separately, never hidden.
const timeoutGaps = records.filter((r) => judgeTimedOut(r.bridge)).map((r) => r.id);
const sNoTimeout = summarize(`${split} subscription, turns without a judge timeout`, ranConvs, scores.filter((_, i) => !judgeTimedOut(records[i].bridge)));
const judgeMs = records.flatMap((r) => r.bridge?.judge?.map((c) => c.ms) ?? []);
const ms = records.map((r) => r.ms), brainMs = records.filter((r) => r.route === "brain").map((r) => r.ms);
const ranThisCall = todo.filter((c) => records.some((r) => r.conv === c.id));
const ranTurns = turnsOf(ranThisCall) + setupOf(ranThisCall);
const fullHeldout = { conversations: 950, turns: 2802, setup_turns: 1948 };
const est = estimateWallS({ wallS, turns: ranTurns }, fullHeldout.turns + fullHeldout.setup_turns);
const cliTotals = workers.reduce((t, w) => ({ calls: t.calls + w.cli.calls, failed: t.failed + w.cli.failed, ms: t.ms + w.cli.ms, webSearches: t.webSearches + w.cli.webSearches }), { calls: 0, failed: 0, ms: 0, webSearches: 0 });
const events: BridgeEvent[] = workers.flatMap((w) => w.events);
const summary = {
  label, sha, split, seed, sample: convs.map((c) => c.id), jobs, started_at: startedAt,
  billing: "claude CLI on the owner's subscription (D-089); API spend $0; usd figures are notional",
  api_key_source: [...new Set(workers.map((w) => w.cli.apiKeySource))],
  conversations_recorded: ranConvs.length, conversations_this_call: ranThisCall.length,
  timing: { wall_s_this_call: wallS, turns_this_call_with_setup: ranTurns, wall_s_per_turn: ranTurns ? Number((wallS / ranTurns).toFixed(1)) : null,
    turn_ms: stats(ms), brain_turn_ms: stats(brainMs), cli: { ...cliTotals, mean_call_ms: cliTotals.calls ? Math.round(cliTotals.ms / cliTotals.calls) : 0 } },
  estimate_full_heldout: { ...fullHeldout, jobs, wall_s: est, wall_h: Number((est / 3600).toFixed(1)) },
  bridge_events: { rate_limit: events.filter((e) => e.kind === "rate_limit").length, error: events.filter((e) => e.kind === "error").length, gave_up: events.filter((e) => e.kind === "gave_up").length, retry_ok: events.filter((e) => e.kind === "retry_ok").length, list: events },
  conversations_with_cli_errors: [...new Set(records.filter((r) => r.cli_errors).map((r) => r.conv))],
  outbound: workers.flatMap((w) => w.outbound ?? []), workers: workers.map((w) => ({ worker: w.worker, conversations: w.conversations, wall_s: w.wall_s, cli: w.cli, refused_non_messages: w.refused_non_messages })),
  judge: { claims: judgeMs.length, timed_out: records.reduce((n, r) => n + (r.bridge?.judge_timed_out ?? 0), 0), claim_ms: stats(judgeMs), timeout_gap_turns: timeoutGaps,
    web_searches: records.reduce((n, r) => n + (r.bridge?.web_searches ?? 0), 0), web_passages: records.reduce((n, r) => n + (r.bridge?.web_passages ?? 0), 0) },
  summary: s, summary_clean: sClean, summary_without_judge_timeouts: sNoTimeout,
};
await Deno.writeTextFile(`${RESULTS}${label}-summary.json`, JSON.stringify(summary, null, 1) + "\n");
for (const f of statFiles) await Deno.remove(`${RESULTS}${f}`);
console.log(printSummary(s));
if (timeoutGaps.length) console.log(`judge timeouts (coverage gaps, shown separately): ${timeoutGaps.length} turns\n${printSummary(sNoTimeout)}`);
console.log(`MIRROR-HELDOUT subscription ${split} conversations=${ranConvs.length}/${convs.length} turns=${records.length} wall=${wallS}s (${summary.timing.wall_s_per_turn}s/turn with setup, --jobs ${jobs}) ` +
  `cli_calls=${cliTotals.calls} cli_failed=${cliTotals.failed} rate_limits=${summary.bridge_events.rate_limit} apiKeySource=${summary.api_key_source.join(",")} ` +
  `judge_claims=${judgeMs.length} judge_timed_out=${summary.judge.timed_out} (gap turns ${timeoutGaps.length}) web_searches=${summary.judge.web_searches} ` +
  `external_requests=${summary.outbound.length}; full held-out estimate ${summary.estimate_full_heldout.wall_h} h -> ${outPath}`);
