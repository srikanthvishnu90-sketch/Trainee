// The brain for the slop battery: evals/career/run.ts makeBrain, copied line for line (run.ts is the release's measured eval and
// is not edited), with five marked additions so the File work the owner asked to see can happen as it does in production:
//   1. files: agent-chat passes a File service on every channel (handler-career.ts, D-061 G11), run.ts's harness passes none, so
//      create_file was never offered there. Here: createFileService over memoryFileStore, links minted on a placeholder host.
//   2. the File links a turn made are appended to the reply, as the handler sends them after the answer (turnFileLinks).
//   3. the end state lists the Files made (state.account.files).
//   5. research: agent-chat passes `market` (research_market, research_company) while CAREER_RESEARCH_REPLY is on (D-047), with
//      Claude's web search added while web research is on (D-060); run.ts passes none, so the battery's research asks had no
//      sources. Here: the deps handler-career.ts builds, over research_web.ts's in-memory web for the battery's fictional
//      employers (gen.ts POSTINGS). Only the page fetch and the web-search call are fixtures; no reply is touched.
// Everything else (the staged decision, the tool policy, the router fallback, the search step, the stores) is run.ts's code.
import { type BrainName, type ModelFn, searchStep } from "../career/harness.ts";
import { brainSupportJudge, BRAIN_TURN_MS, type EvalItem, type Trace } from "../career/run.ts";
import { SLOP_FILE_BASE } from "./grade.ts";
export { SLOP_FILE_BASE };
const arr = (x: unknown): any[] => Array.isArray(x) ? x : [];
// SLOP ADDITION 6: a new support judge for each turn, as production builds one per request.
export const turnJudge = (env: { get(k: string): string | undefined }, model: ModelFn | null) => brainSupportJudge(env, model);
export async function makeSlopBrain(o: { name: BrainName; model: ModelFn | null; env: { get(k: string): string | undefined }; files?: boolean }) {
  const { handleInbound, memoryStore } = await import("../../supabase/functions/_shared/conversation.ts");
  const core = await import("../../supabase/functions/_shared/router_core.career.js");
  const { CareerHost } = await import("../../supabase/functions/_shared/career_host.js");
  const { agentTurn } = await import("../../supabase/functions/agent-chat/career_brain.ts");
  const { stagedDecision, stagedToolPolicy } = await import("../../supabase/functions/agent-chat/career_staged.ts");
  const { memoryAlertStore } = await import("../../supabase/functions/_shared/career_alert_store.ts");
  const { situationFrom } = await import("../../supabase/functions/_shared/career_situation.ts");
  const { memoryBriefStores } = await import("../../supabase/functions/_shared/career_brief_store.ts");
  const { memoryStandingStore } = await import("../../supabase/functions/_shared/agent/memory.ts");
  const { memoryWantStore } = await import("../../supabase/functions/_shared/career_apply_want.ts");
  const { memoryOutreachStore } = await import("../../supabase/functions/_shared/career_outreach.ts");
  const { memoryPostingsDb, searchWords } = await import("../../supabase/functions/_shared/career_ingest.ts");
  // SLOP ADDITION 1: the File service agent-chat passes on every channel (handler-career.ts: createFileService over the File store),
  // here over the in-memory store, with a placeholder https base and a per-process random secret so links can be minted. Nothing
  // is served or fetched: a link is only a string.
  const FS = await import("../../supabase/functions/_shared/file_service.ts");
  const fileSecret = [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, "0")).join("");
  const fileEnv = { get: (k: string) => k === "TRAINEE_FILE_BASE_URL" ? SLOP_FILE_BASE : k === "TRAINEE_FILE_LINK_SECRET" ? fileSecret : undefined };
  const host = CareerHost.createCareerHost({ CareerAccess: core.CareerAccess, CareerOnboarding: core.CareerOnboarding, CareerRouter: core.CareerRouter, CareerDoorstep: core.CareerDoorstep, CareerReply: core.CareerReply, CareerContainment: core.CareerContainment });
  const usesModel = o.name === "agent" || o.name === "staged";
  if (usesModel && !o.model) throw new Error(`the ${o.name} brain needs a model`);
  // SLOP ADDITION 5: production's research deps (handler-career.ts `market:`), over the fixture web (research_web.ts). The web is
  // the battery's whole fictional world (gen.ts POSTINGS): research items seed no job board, and an employer's own pages are on
  // the web whatever the person's board holds.
  const RW = await import("./research_web.ts");
  const WEB_POSTINGS = (await import("./gen.ts")).POSTINGS;
  const { researchReplyOn, researchBriefOn } = await import("../../supabase/functions/_shared/research_reply.ts");
  const { claudeWebProvider, memoryWebCache, webResearchOn, withWebSearch } = await import("../../supabase/functions/_shared/research_web.ts");
  const { freeResearchFor, freeReader } = await import("../../supabase/functions/_shared/research_free_sources.ts");
  const { RESEARCH_DRAFT_MAX_TOKENS } = await import("../../supabase/functions/_shared/agent/research/draft_json.ts");
  const T0 = Date.UTC(2026, 9, 19, 15);
  // SLOP ADDITION 6: the support judge is made per turn (turnJudge), as production makes one per request (handler-career.ts market
  // .judge). research/support.ts decide keeps the judge's time budget per judge object, so one judge for the whole run spent its
  // budget after a few research turns and every later research turn took the outage path ("I couldn't check what these pages say").
  // SLOP ADDITION 4: `seen` receives each reply as it is made, so a turn that fails or times out later still leaves the earlier
  // replies for the code checks (second review of #926).
  return async (turns: string[], item?: Pick<EvalItem, "world">, seen?: string[]): Promise<{ replies: string[]; state: unknown; trace?: Trace }> => {
    const store = memoryStore();
    const alerts = memoryAlertStore();
    const { interviews } = memoryBriefStores();
    const memory = memoryStandingStore();
    const wants = memoryWantStore();
    const outreach = memoryOutreachStore();
    const board = memoryPostingsDb();
    const fileStore = FS.memoryFileStore();
    const files = o.files === false ? null : FS.createFileService({ store: fileStore, env: fileEnv, now: () => now });
    const seeded = arr(item?.world?.postings).map((p: any, i: number) => ({
      provider: "eval", board: "eval", job_id: String(p.job_id ?? `EVAL-${i + 1}`), company: String(p.company ?? ""), title: String(p.title ?? ""),
      location: String(p.location ?? ""), url: String(p.url ?? ""), description: String(p.description ?? ""), pay: p.pay ?? null,
      first_seen_at: new Date(T0 - 3600000 * (i + 1)).toISOString(), last_seen_at: new Date(T0).toISOString(), closed_at: null, ...(p.extra ?? {}),
    }));
    await board.putMany(seeded as any);
    let now = T0;
    // SLOP ADDITION 5 (per item; the handler builds it per turn): search, read, draft, publish, judge.
    const webCache = memoryWebCache(), web = RW.fixtureWeb([...WEB_POSTINGS, ...arr(item?.world?.postings).filter((p: any) => !WEB_POSTINGS.some((w) => w.url === p.url))]);
    const market = (userId: string, supportJudge: ReturnType<typeof turnJudge>) => researchReplyOn(o.env) && o.model ? {
      ...freeResearchFor(o.env, web.fetch, () => now),
      read: freeReader({ fetch: web.fetch, resolver: RW.fixtureResolver, now: () => now }),
      ...(webResearchOn(o.env) ? { search: withWebSearch(claudeWebProvider({ search: web.search, now: () => now, cache: webCache }), freeResearchFor(o.env, web.fetch, () => now).search), layout: "messages" as const } : {}),
      draft: async (p: any) => { const r = await o.model!({ system: p.system, messages: p.messages.map((m: any) => ({ role: m.role, content: [{ type: "text", text: m.content }] })), max_tokens: RESEARCH_DRAFT_MAX_TOKENS }); return (r.content ?? []).filter((b: any) => b?.type === "text").map((b: any) => b.text).join(""); },
      publish: researchBriefOn(o.env) && files ? async (data: unknown) => { const r = await files.create(userId, "research_brief", data); return r.ok && r.url ? { url: r.url } : null; } : null,
      judge: supportJudge,
    } : null;
    const replies: string[] = [], trace: Trace = [];
    const turnFn = async (a: any) => {
      const supportJudge = turnJudge(o.env, o.model); // SLOP ADDITION 6
      const ctx: any = host.createTurnCtx({ userId: a.userId, threadId: a.userId, now, snapshot: a.stores.snapshot ?? null });
      let reply: string;
      // The situation agent-chat reads before every turn (handler-career.ts): the brain's context, and, as ctx.applyLedger,
      // the router's read of the person's applications. D-055: the harness gave it to the brain only; the router saw no ledger.
      const row = await alerts.get(a.userId);
      const today = new Date(now - 86400000).toISOString();
      const upcoming = (await interviews.list(a.userId))
        .map((r) => ({ id: r.key, company: r.company, role: r.role, starts_at: r.starts_at, interview_date: r.date }))
        .filter((r) => (r.starts_at != null && r.starts_at >= today) || (r.interview_date != null && r.interview_date >= today.slice(0, 10)));
      const situation = situationFrom({ jobs: [], wanted: (await wants.list(a.userId)) as any[], prepared: [], card: null, questions: [], outreach: [], mail_drafts: [], interviews: upcoming,
        alerts: row ? { prefs: row.prefs, tz: row.tz } : null, standing: await memory.standing(a.userId),
        threads: [{ thread_id: a.userId, rows: a.stores?.snapshot?.stores?.trackStore?.rows ?? null }],
        connections: [], cloud: null, channel: null, last_search: null, unreadable: [] } as any, now);
      // As the handler: the application rows, the request rows and the tracker; no receipts here (nothing is sent in the harness).
      ctx.applyLedger = { asOf: situation.as_of, tasks: situation.tasks.filter((t: any) => t.kind === "application" || t.kind === "apply_request" || t.kind === "tracked"),
        receipts: [], unreadable: situation.unreadable.filter((u: string) => ["jobs", "wanted", "prepared", "threads"].includes(u)) };
      const stagedPick = o.name === "staged"
        ? stagedDecision({ env: { get: (k: string) => k === "CAREER_BRAIN" ? "staged" : o.env.get(k) }, message: a.message, ctx, host, structured: false })
        : null;
      if (o.name === "agent" || stagedPick?.brain) {
        const errors: string[] = [];
        const model = async (p: any) => { try { return await o.model!(p); } catch (e) { errors.push(String((e as any)?.summary?.() ?? e).slice(0, 300)); throw e; } };
        const t0 = performance.now();
        const t = await agentTurn({ message: a.message, history: a.history, stores: ctx, userId: a.userId, threadId: a.userId, now, alerts, interviews, model,
          memory, wants, posting: (id: string) => board.get(id), postings: (q: string) => board.search(searchWords(q), 150),
          outreach: { store: outreach, model } as any,
          supportJudge,  // D-098: as production (market.judge there)
          ...(files ? { files } : {}),  // SLOP ADDITION 1
          market: market(a.userId, supportJudge),  // SLOP ADDITION 5 (and 6)
          known: { standing: await memory.standing(a.userId), alerts: row ? { prefs: row.prefs, tz: row.tz } : null, pipeline: null, situation },
          ...(stagedPick ? { toolPolicy: stagedToolPolicy(stagedPick) } : {}) });  // as the handler: the router's answer rides as data
        BRAIN_TURN_MS.push(Math.round(performance.now() - t0));
        trace.push({ stopped: String(t.stopped), steps: Number(t.steps ?? 0), tools: (t.tool_calls ?? []).map((c: any) => ({ name: c.name, ok: !!c.ok, ...(c.error ? { error: String(c.error).slice(0, 200) } : {}) })), ...(errors.length ? { errors } : {}),
          ...(stagedPick ? { route: "brain", intent: stagedPick.intent } : {}) });
        if (t.stopped === "model_error" && stagedPick && !(t.tool_calls ?? []).some((c: any) => c.ok && c.effect === "write_own")) {
          reply = host.runTurn(a.message, ctx).reply;
          trace[trace.length - 1].route = "router_fallback";
        } else if (t.stopped === "model_error") throw new Error("agent model unavailable");
        // SLOP ADDITION 2: as the handler (handler-career.ts turnFileLinks -> shape links), a File link this turn made is sent
        // after the answer; here it is appended to the reply on its own line.
        else reply = [t.reply, ...(((t as any).fileLinks ?? []) as string[]).filter((u) => !String(t.reply).includes(u))].join("\n");
      } else {
        // D-055: the router's answer goes through the handler's search step (harness.ts searchStep), as agent-chat sends it.
        const before = ctx.discovery ?? null;
        const routed = host.runTurn(a.message, ctx);
        const step = await searchStep({ message: a.message, out: routed, ctx, before, board, userId: a.userId, now });
        reply = step.reply;
        if (stagedPick) trace.push({ stopped: "router", steps: 0, tools: [], route: "router", intent: stagedPick.intent, reason: stagedPick.reason, ...(step.searched ? { searched: true } : {}) });
      }
      return { reply, stores: { snapshot: host.extractSnapshot(ctx) } };
    };
    for (const text of turns) {
      const out = await handleInbound({ contact: "+15550001000", text, at: now }, { brain: turnFn, store });
      replies.push(out.bubbles.join("\n"));
      seen?.push(out.bubbles.join("\n"));
      now += 60000;
    }
    const p = await store.userFor("+15550001000");
    const snap: any = p ? (await store.stores(p.id)).snapshot : null;
    const uid = p?.id ?? null;
    const account = uid ? {
      standing: await memory.standing(uid), alerts: await alerts.get(uid), interviews: await interviews.list(uid),
      queue: await wants.list(uid), outreach: { drafts: outreach.dump().drafts.filter((d) => d.user_id === uid) },
      // SLOP ADDITION 3: the Files made, by kind and title (the judges and the code checks read them).
      files: fileStore.all().map((f: any) => ({ id: f.id, kind: f.kind, title: String(f.data?.title ?? ""), revoked: f.revoked_at !== null })),
    } : null;
    return { replies, state: { stores: snap ? snap.stores : null, account }, ...(usesModel ? { trace } : {}) };
  };
}
