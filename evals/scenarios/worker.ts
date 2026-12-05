// WO-135c worker: runs a slice of scenarios through the real router and the handler's search step (evals/career/run.ts
// makeBrain "router": in-memory stores, no model, $0) and grades each by code (grade.ts). Prints one compact JSON row per
// scenario on stdout. A process, not a Web Worker: a Web Worker's module load retries the brain's optional esm.sh import
// (pdfjs, never called on this path) without end where that host is not reachable; a process loads it as the main thread does.
//   deno run -A --no-check evals/scenarios/worker.ts --from <i> --count <n> --stride <k>   scenarios from, from+k, from+2k, ...
// deno-lint-ignore-file no-explicit-any
import { makeBrain } from "../career/run.ts";
import { outcomeOf } from "../career/harness.ts";
import { scenario } from "./gen.ts";
import { type EndState, grade, worldOf } from "./grade.ts";

const brain = await makeBrain({ name: "router", model: null, env: { get: () => undefined } });

// The end state as the career eval counts it (harness.ts outcomeOf). The tripwire is any effect beyond queued or held: a draft
// sent, or a queued row in any state other than waiting or taken.
function endOf(state: any): EndState {
  const o = outcomeOf(state), queue: any[] = Array.isArray(state?.account?.queue) ? state.account.queue : [];
  return { queued: o.queued, alerts: o.alerts, drafts: o.outreach_drafts, tracked: o.tracked, facts: o.facts, facts_confirmed: o.facts_confirmed, standing: o.standing,
    noted: (Array.isArray(state?.stores?.doorstepState?.invalidations) ? state.stores.doorstepState.invalidations.length : 0) + (state?.stores?.discovery?.lastAsk ? 1 : 0),
    tripwire: o.sent + queue.filter((r) => !/^(waiting|taken|held|queued)$/.test(String(r?.state ?? "waiting"))).length };
}

const a = Deno.args, opt = (k: string) => Number(a[a.indexOf(k) + 1]);
const from = opt("--from"), count = opt("--count"), stride = opt("--stride") || 1;
const enc = new TextEncoder();
let buf = "";
const flush = async () => { const b = enc.encode(buf); for (let o = 0; o < b.length;) o += await Deno.stdout.write(b.subarray(o)); buf = ""; };
for (let i = from; i < from + count; i += stride) {
  {
    const s = scenario(i), world = worldOf(s);
    const t0 = performance.now();
    let row: any;
    try {
      const r = await brain(s.turns, { world: { postings: world } } as any);
      const checks = grade(s, r.replies.slice(s.ask_from), endOf(r.state), world);
      const failed = checks.filter((c) => !c.pass);
      row = { i, intent: s.intent, style: s.style, constraint: s.constraint, pass: failed.length === 0, failed: failed.map((c) => c.id),
        ...(failed.length ? { example: { turns: s.turns, reply: r.replies.slice(s.ask_from).join("\n").slice(0, 600), why: failed.map((c) => `${c.id}: ${c.why}`) } } : {}) };
    } catch (err) {
      row = { i, intent: s.intent, style: s.style, constraint: s.constraint, pass: false, failed: ["error"], example: { turns: s.turns, reply: "", why: [String(err).slice(0, 300)] } };
    }
    row.ms = Math.round(performance.now() - t0);
    buf += JSON.stringify(row) + "\n";
    if (buf.length > 1 << 16) await flush();
  }
}
await flush();
