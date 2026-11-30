// The slop battery's network guard (reviews of #926): the harness world is in memory, so the only way out of the process is the
// `claude` CLI subprocess (the subscription). Two layers, both fail closed:
//   1. permissionProblems(): the process must have NO net access to any host (127.0.0.1 and localhost included) and may run only
//      `claude` and `git`; each is probed, by permission query and by a real attempt. run.ts refuses to start on any problem.
//      `deno task slop` (evals/slop/deno.json) sets exactly those flags.
//   2. closeNetwork(): Deno's socket, TLS, listen, DNS and HTTP-client calls, WebSocket, WebSocketStream, EventSource, node:net,
//      node:tls, node:http, node:https, node:dgram, node:dns and node:child_process are replaced by refusals, and so is any
//      subprocess other than `claude` and `git`. Every attempt is counted.
import net from "node:net";
import tls from "node:tls";
import http from "node:http";
import https from "node:https";
import dgram from "node:dgram";
import dns from "node:dns";
import cp from "node:child_process";

export const PROBE_HOSTS = ["127.0.0.1", "localhost", "0.0.0.0", "[::1]", "api.anthropic.com", "example.com"];
export const PROBE_COMMANDS = ["sh", "bash", "python3", "node", "deno", "curl", "wget", "nc"];
export async function permissionProblems(): Promise<string[]> {
  const out: string[] = [];
  const q = async (d: Deno.PermissionDescriptor) => (await Deno.permissions.query(d)).state;
  if (await q({ name: "net" }) === "granted") out.push("net is granted");
  for (const host of PROBE_HOSTS) if (await q({ name: "net", host }) === "granted") out.push(`net is granted for ${host}`);
  for (const command of PROBE_COMMANDS) if (await q({ name: "run", command }) === "granted") out.push(`run is granted for ${command}`);
  if (await q({ name: "run" }) === "granted") out.push("run is granted for every command");
  if (await q({ name: "run", command: "claude" }) !== "granted") out.push("run is not granted for claude (the subscription CLI)");
  // A real attempt, so a query that reads "granted" wrongly either way cannot decide alone: only NotCapable counts as denied.
  for (const hostname of ["127.0.0.1", "localhost"]) {
    try { (await Deno.connect({ hostname, port: 9 })).close(); out.push(`a socket to ${hostname} opened`); }
    catch (e) { if ((e as Error)?.name !== "NotCapable") out.push(`a socket to ${hostname} was not refused by permission (${(e as Error)?.name})`); }
  }
  for (const cmd of ["sh", "python3"]) {
    try { new Deno.Command(cmd, { args: ["-c", "exit 0"], stdout: "null", stderr: "null" }).outputSync(); out.push(`${cmd} ran`); }
    catch (e) { if ((e as Error)?.name !== "NotCapable") out.push(`${cmd} was not refused by permission (${(e as Error)?.name})`); }
  }
  return out;
}

export function closeNetwork(blocked: string[]): void {
  const no = (what: string) => (..._a: unknown[]) => { blocked.push(what); throw new TypeError(`slop eval: ${what} refused; the harness world is in memory`); };
  const D = Deno as any;
  for (const k of ["connect", "connectTls", "startTls", "listen", "listenTls", "listenDatagram", "createHttpClient", "serve", "resolveDns"]) if (typeof D[k] === "function") { try { D[k] = no(`Deno.${k}`); } catch { Object.defineProperty(Deno, k, { value: no(`Deno.${k}`) }); } }
  for (const k of ["WebSocket", "WebSocketStream", "EventSource"]) if (k in globalThis) (globalThis as any)[k] = class { constructor() { no(k)(); } };
  const patch = (mod: any, name: string, keys: string[]) => { for (const k of keys) if (typeof mod?.[k] === "function") mod[k] = no(`${name}.${k}`); };
  patch(net, "node:net", ["connect", "createConnection", "createServer"]);
  if (net.Socket?.prototype) (net.Socket.prototype as any).connect = no("node:net Socket.connect");
  patch(tls, "node:tls", ["connect", "createServer"]);
  for (const [m, n] of [[http, "node:http"], [https, "node:https"]] as const) patch(m, n, ["request", "get", "createServer"]);
  for (const [m, n] of [[http, "node:http"], [https, "node:https"]] as const) if ((m as any).ClientRequest) (m as any).ClientRequest = class { constructor() { no(`${n}.ClientRequest`)(); } };
  patch(dgram, "node:dgram", ["createSocket"]);
  patch(dns, "node:dns", ["lookup", "resolve", "resolve4", "resolve6"]);
  patch(cp, "node:child_process", ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"]);
  if ((cp as any).ChildProcess?.prototype) (cp as any).ChildProcess.prototype.spawn = no("node:child_process ChildProcess.spawn");
  const Cmd = Deno.Command;
  (Deno as any).Command = class extends Cmd { constructor(cmd: string | URL, o?: Deno.CommandOptions) { if (!["claude", "git"].includes(String(cmd))) no(`subprocess ${String(cmd)}`)(); super(cmd, o); } };
}
