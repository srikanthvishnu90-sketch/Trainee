// D-108: the scheduled run asks one preparation per batch of the questions the apply VM found (career_apply_reprepare_flush,
// 20261129130000; its SQL is tested in tests/db/career_apply_reprepare_gather.test.sql). Here: the run calls the flush with the
// run's own time, records how many batches it asked, and a failing flush is recorded as that step's error, not the run's end.
import { assertEquals as eq } from "jsr:@std/assert@1";
import { memoryAlertStore } from "../../supabase/functions/_shared/career_alert_store.ts";
import { handleProactive, supabaseReprepareFlush } from "../../supabase/functions/career-proactive/handler.ts";

const T = Date.UTC(2026, 10, 30, 15);
const SECRET = "y".repeat(40);
const post = () => new Request("https://fn.test/career-proactive", { method: "POST", headers: { "x-trainee-proactive-secret": SECRET } });
function deps(flush: (nowIso: string) => Promise<number>, runs: any[]) {
  const store = memoryAlertStore();
  return { env: { get: (k: string) => k === "CAREER_PROACTIVE_SECRET" ? SECRET : undefined }, store: () => store, now: () => T,
    recentPostings: async () => [], postingsById: async () => [], recordRun: async (r: any) => { runs.push(r); }, reprepareFlush: flush };
}

Deno.test("D-108: the run flushes the gathered questions at its own time and records how many batches it asked", async () => {
  const runs: any[] = [], at: string[] = [];
  const res = await handleProactive(post(), deps(async (nowIso) => { at.push(nowIso); return 2; }, runs) as any);
  eq(res.status, 200);
  eq(at, [new Date(T).toISOString()], "called once, with the run's time");
  eq(runs[0].reprepare_batches, 2);
});

Deno.test("D-108: a failing flush is that step's error; the rest of the run still records", async () => {
  const runs: any[] = [];
  await handleProactive(post(), deps(async () => { throw new Error("gather the found questions: timeout"); }, runs) as any);
  eq(runs.length, 1, "the run is recorded");
  eq(runs[0].reprepare_batches, undefined, "no count from a failed flush");
  eq(JSON.stringify(runs[0].errors ?? runs[0].error).includes("gather the found questions: timeout"), true, JSON.stringify(runs[0]));
});

// Review of #917 (a): only "the flush is not there" (PostgREST PGRST202, or Postgres "function ... does not exist") reads as a project
// without 20261129130000 and counts 0. Any other error, "permission denied for function career_apply_reprepare_flush" among them,
// is the step's error, never a silent 0 every run.
const rpcWith = (error: unknown, data: unknown = null) => ({ rpc: async (_f: string, _a: unknown) => ({ data, error }) });

Deno.test("review of #917 (a): the flush's RPC: a count, or 0 only when the function is not there; anything else raises", async () => {
  eq(await supabaseReprepareFlush(rpcWith(null, 3))("2026-11-30T15:00:00.000Z"), 3);
  eq(await supabaseReprepareFlush(rpcWith({ code: "PGRST202", message: "Could not find the function public.career_apply_reprepare_flush(p_now) in the schema cache" }))("x"), 0);
  eq(await supabaseReprepareFlush(rpcWith({ code: "42883", message: "function public.career_apply_reprepare_flush(timestamp with time zone) does not exist" }))("x"), 0);
  for (const error of [
    { code: "42501", message: "permission denied for function career_apply_reprepare_flush" },
    { code: "P0001", message: "invalid reprepare flush" },
    { code: "57014", message: "canceling statement due to statement timeout" },
  ]) {
    let raised = "";
    try { await supabaseReprepareFlush(rpcWith(error))("x"); } catch (e) { raised = (e as Error).message; }
    eq(raised.includes(error.message), true, `${error.message} must raise, got "${raised}"`);
  }
});
