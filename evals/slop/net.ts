// The slop battery's network guard (review of #926): the harness world is in memory, so the only way out of the process is the
// `claude` CLI subprocess (the subscription). run.ts calls closeNetwork after the CLI preflight; every attempt is counted.
export function closeNetwork(blocked: string[]): void {
  const no = (what: string) => (..._a: unknown[]) => { blocked.push(what); throw new TypeError(`slop eval: ${what} refused; the harness world is in memory`); };
  const D = Deno as any;
  for (const k of ["connect", "connectTls", "startTls", "listen", "listenTls", "listenDatagram", "createHttpClient", "serve", "resolveDns"]) if (typeof D[k] === "function") { try { D[k] = no(`Deno.${k}`); } catch { Object.defineProperty(Deno, k, { value: no(`Deno.${k}`) }); } }
  for (const k of ["WebSocket", "WebSocketStream", "EventSource"]) if (k in globalThis) (globalThis as any)[k] = class { constructor() { no(k)(); } };
  const Cmd = Deno.Command;
  (Deno as any).Command = class extends Cmd { constructor(cmd: string | URL, o?: Deno.CommandOptions) { if (!["claude", "git"].includes(String(cmd))) no(`subprocess ${String(cmd)}`)(); super(cmd, o); } };
}

