// deno-lint-ignore-file no-explicit-any
// D-110 (b), N6 of the review of #912: the fit ask's read-only F-05 File through the real File server (trainee-file/handler.ts):
// the page draws with no form that posts, a POST to it is refused and changes nothing, the JSON export is the stored view, and the
// Back link is the bot's. Made by the File service exactly as the chat makes it (createFamily "F-05" with fitFileView). In memory.
import assertNode from "node:assert/strict";
import { fitFileView } from "../../supabase/functions/_shared/career_apply_chat.ts";
import { chatScreenFacts } from "../../supabase/functions/_shared/career_apply_gate.ts";
import { createFileService, memoryFileStore } from "../../supabase/functions/_shared/file_service.ts";
import { verifyFileToken } from "../../supabase/functions/_shared/file_link.ts";
import { handleFile, type FileDeps, type FileStore } from "../../supabase/functions/trainee-file/handler.ts";
import { phonePost, signedIn } from "../architect/file-session-fakes.ts";

const eq = (a: unknown, b: unknown, m?: string) => assertNode.deepStrictEqual(a, b, m);
const ok = (v: unknown, m?: string) => assertNode.ok(v, m);
const NOW = Date.parse("2026-11-30T22:00:00Z");
const BASE = "https://trainee.example/file", BOT = "https://t.me/TraineeBot", SECRET = "file-link-secret-r13-fit-file-0123456789abcdef";
const ENV: Record<string, string> = { TRAINEE_FILE_LINK_SECRET: SECRET, TRAINEE_FILE_BASE_URL: BASE, TRAINEE_BOT_URL: BOT };
const env = { get: (k: string) => ENV[k] };
const U = "55555555-5555-4555-8555-555555555555";
const stub = (): FileStore => ({ async remember() {}, async recall() { return null; }, async rememberList() {}, async recallList() { return null; }, async postings() { return []; },
  async save() { return "saved"; }, async prepared() { return null; }, async want() { throw new Error("nothing may be queued from the fit File"); }, async appRow() { return null; },
  async claimLink() { return true; }, async wanted() { return false; } }) as unknown as FileStore;
const realFetch = globalThis.fetch;
globalThis.fetch = () => Promise.reject(new Error("no network in the fit File test"));
addEventListener("unload", () => { globalThis.fetch = realFetch; });

Deno.test("N6: the read-only F-05 File: page with no posting form, POST refused unchanged, JSON export, Back to the bot", async () => {
  const A = signedIn(), store = memoryFileStore();
  const files = createFileService({ store, env, now: () => NOW });
  const posting = { job_id: "greenhouse:ff1:8001", title: "Data Analyst", company: "TEST Co", location: "Chicago, IL", description: "Requirements: SQL, Python.", last_seen_at: new Date(NOW).toISOString() };
  const view = fitFileView("Fit check: every data analyst job in Chicago", [{ e: { id: posting.job_id, title: posting.title, company: posting.company, location: posting.location, url: "https://boards.greenhouse.io/ff1/jobs/8001" }, p: posting }],
    chatScreenFacts([{ kind: "skill", text: "SQL, 2 years", status: "confirmed" }], [{ kind: "location", value: "Chicago", evidence: "I live in Chicago" }]), NOW);
  const made: any = await files.createFamily!(U, "F-05", "Fit check: every data analyst job in Chicago", view);
  ok(made.ok && typeof made.url === "string", JSON.stringify(made));
  const deps: FileDeps = { ...A.deps, store: stub(), now: () => NOW, env, cards: { async open() { throw new Error("no"); } } as never, tap: {} as never, files } as FileDeps;
  const serve = (url: string, init: { sid?: string; method?: string; body?: string; headers?: Record<string, string> } = {}) =>
    handleFile(new Request(url, { method: init.method ?? "GET", headers: { ...(init.sid ? { cookie: `tf_s=${init.sid}` } : {}), origin: new URL(BASE).origin, ...(init.headers ?? {}) }, body: init.body }), deps);
  const t = await verifyFileToken(new URL(made.url).searchParams.get("t"), SECRET, NOW);
  if (!t.ok) throw new Error(`link token: ${t.why}`);
  await serve(made.url);
  const sid = await A.tok(t.claims.u, t.claims.r, NOW);

  const page = await serve(BASE, { sid });
  const html = await page.text();
  eq(page.status, 200, html.slice(0, 300));
  ok(/The posting asks for: SQL, Python/.test(html) && /Your confirmed facts: SQL, 2 years/.test(html) && /You said \(not confirmed\): I live in Chicago/.test(html), "requirements beside the facts, split");
  ok(!/<form[^>]*method="post"/i.test(html), "no form on the page posts");
  ok(/Listed, not prepared/.test(html) && !/beside what you confirmed/.test(html), "nothing is prepared; the uncertain line does not call a stated fact confirmed");
  ok(html.includes(`href="${BOT}"`), "the Back link is the bot's");

  const before = JSON.stringify(await store.get?.(t.claims.r) ?? null);
  const post = await serve(BASE, await phonePost({ t: sid, action: "dismiss", ref: "fit1" }, SECRET) as never);
  const said = await post.text();
  eq(post.status, 400, said.slice(0, 300));
  ok(/Nothing was changed or sent/.test(said), said.slice(0, 300));
  eq(JSON.stringify(await store.get?.(t.claims.r) ?? null), before, "the stored File is unchanged");

  const json = await serve(`${BASE}?format=json`, { sid });
  eq(json.status, 200);
  ok(/attachment/.test(json.headers.get("content-disposition") ?? ""), "an export");
  const body = JSON.parse(await json.text());
  eq([body.family, body.view?.readOnly, body.view?.rows?.length], ["F-05", true, 1]);
});
