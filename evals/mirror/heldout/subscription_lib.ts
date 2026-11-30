// MIRROR HELD-OUT, the subscription runner's pure parts (D-089 subscription mode; measurement only). subscription.ts runs
// them; subscription_lib.test.ts pins them. Nothing here starts a process, opens a database or calls a model.

/** A CLI answer that is the subscription's rate or usage limit (or the model host's overload), not a product error. */
export const RATE_LIMIT_RX = /usage limit|rate[ _-]?limit|\b429\b|overloaded|\b529\b|hit your (?:usage )?limit|too many requests|limit reached/i;
export const isRateLimit = (msg: string) => RATE_LIMIT_RX.test(msg);

export interface BridgeEvent { at: string; kind: "rate_limit" | "error" | "retry_ok" | "gave_up"; attempt: number; wait_ms: number; message: string }
export interface BackoffOptions {
  /** waits before each retry after a rate-limit answer; their count is the retries (default 60 s, 2, 4, 8 and 10 min) */
  rateDelaysMs?: number[];
  /** waits before each retry after any other CLI error (default one retry after 5 s) */
  errorDelaysMs?: number[];
  sleep?: (ms: number) => Promise<void>;
  onEvent?: (e: BridgeEvent) => void;
}
export const RATE_DELAYS_MS = [60_000, 120_000, 240_000, 480_000, 600_000];
export const ERROR_DELAYS_MS = [5_000];

/** Wraps the bridge (claude_cli.ts cliFetch): a non-2xx answer is retried, with a long back-off when it is a rate limit. The
 *  last answer is returned as it is (the product handles a model error the way it does in production: it falls back). */
export function withBackoff(call: (req: Request) => Promise<Response>, o: BackoffOptions = {}): (req: Request) => Promise<Response> {
  const rate = o.rateDelaysMs ?? RATE_DELAYS_MS, other = o.errorDelaysMs ?? ERROR_DELAYS_MS;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const emit = (e: Omit<BridgeEvent, "at">) => o.onEvent?.({ at: new Date().toISOString(), ...e });
  return async (req: Request) => {
    const body = await req.clone().text();
    let nRate = 0, nOther = 0;
    for (let attempt = 1; ; attempt++) {
      const res = await call(new Request(req.url, { method: req.method, headers: req.headers, body }));
      if (res.ok) { if (attempt > 1) emit({ kind: "retry_ok", attempt, wait_ms: 0, message: "" }); return res; }
      const msg = (await res.clone().text()).slice(0, 400);
      const limited = isRateLimit(msg);
      const delays = limited ? rate : other, n = limited ? nRate++ : nOther++;
      emit({ kind: limited ? "rate_limit" : "error", attempt, wait_ms: n < delays.length ? delays[n] : 0, message: msg });
      if (n >= delays.length) { emit({ kind: "gave_up", attempt, wait_ms: 0, message: msg }); return res; }
      await sleep(delays[n]);
    }
  };
}

/** Subscription mode: the product holds only the placeholder key; a request carrying any other key is refused, never answered
 *  (as run-conversation.ts does). */
export function keyGuard(placeholder: string, call: (req: Request) => Promise<Response>): (req: Request) => Promise<Response> {
  return async (req: Request) => req.headers.get("x-api-key") === placeholder ? await call(req)
    : Response.json({ type: "error", error: { type: "authentication_error", message: "subscription mode: the request carries a key other than the placeholder (D-089)" } }, { status: 401 });
}

/** The seeded draw of live.ts (same function, same order; live.ts is a script, so it cannot be imported). */
export function sample<T extends { family: string; id: string }>(xs: T[], k: number, s: number): T[] {
  let x = s >>> 0 || 1;
  const rnd = () => ((x = (Math.imul(x ^ (x >>> 15), 2246822507) + 0x9e3779b9) >>> 0) / 4294967296);
  const fams = [...new Set(xs.map((c) => c.family))].sort();
  const queues = fams.map((f) => xs.filter((c) => c.family === f).map((c) => [rnd(), c] as const).sort((p, q) => p[0] - q[0]).map(([, c]) => c));
  const out: T[] = [];
  for (let i = 0; out.length < Math.min(k, xs.length); i++) { const q = queues[i % queues.length]; if (q.length) out.push(q.shift()!); }
  return out;
}

type ConvLike = { id: string; turns: { id: string }[] };
type RecLike = { conv: string; id: string };
/** Resume: the records of every conversation whose every turn is recorded (the last record of a turn id wins); a conversation
 *  with only some turns recorded (a worker that died inside it) is dropped, so it runs again whole. */
export function completeRecords<R extends RecLike>(lines: R[], convs: ConvLike[]): { records: R[]; done: Set<string> } {
  const byId = new Map<string, R>();
  for (const l of lines) byId.set(l.id, l);
  const done = new Set<string>(), records: R[] = [];
  for (const c of convs) {
    const mine = c.turns.map((t) => byId.get(t.id));
    if (mine.length && mine.every((r) => r && r.conv === c.id)) { done.add(c.id); records.push(...(mine as R[])); }
  }
  return { records, done };
}

/** Round robin: conversation i goes to worker i mod k (separate world, person and thread per worker). */
export function shard<T>(xs: T[], k: number): T[][] {
  const out: T[][] = Array.from({ length: Math.max(1, Math.min(k, xs.length)) }, () => []);
  xs.forEach((x, i) => out[i % out.length].push(x));
  return out.filter((s) => s.length);
}

export const parseJsonl = <T>(text: string): T[] => text.split("\n").filter((l) => l.trim()).flatMap((l) => { try { return [JSON.parse(l) as T]; } catch { return []; } });

export function stats(xs: number[]): { n: number; mean: number; median: number; p90: number; max: number } {
  if (!xs.length) return { n: 0, mean: 0, median: 0, p90: 0, max: 0 };
  const s = [...xs].sort((a, b) => a - b), at = (q: number) => s[Math.min(s.length - 1, Math.floor(q * s.length))];
  return { n: s.length, mean: Math.round(s.reduce((a, b) => a + b, 0) / s.length), median: at(0.5), p90: at(0.9), max: s[s.length - 1] };
}

/** Wall time for `turns` more turns (setup included) at the measured throughput: wall seconds per turn at the same --jobs. */
export function estimateWallS(measured: { wallS: number; turns: number }, turns: number): number {
  return measured.turns ? Math.round(measured.wallS / measured.turns * turns) : 0;
}
