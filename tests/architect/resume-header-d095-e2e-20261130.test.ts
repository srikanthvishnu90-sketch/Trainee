// D-095 review follow-ups (architect rulings, 2026-11-30), end to end on the real handler, the real preparation and the real
// engine's dry run against a local employer page (as flow-apply-from-chat.test.ts), one person per case:
//   M1   paste, confirm, "delete my resume", "what do you know about me?": the deleted resume's header is not counted and is
//        gone from the stored profile (every thread's copy and the account's).
//   M2/b the phone is asked again in three cases, by prepareAhead: the confirmed header has no phone; the resume is
//        replaced by one whose header has none; the resume is deleted (then a new one with no phone is confirmed). No
//        prepared application that can still be approved carries the old header phone.
//   H1   the person's own latest statement outranks the header: they confirm a header phone, then say a different one; the
//        phone is asked, their words are offered back, and only their "use N" puts that number on the application.
//   c    no resume record and CAREER_ONE_RESUME off: career_apply_profile_for returns no header facts (bound to nothing).
//   deno test -A --no-check tests/architect/resume-header-d095-e2e-20261130.test.ts   (Postgres 16 and the gate's Playwright)
import assertNode from "node:assert/strict";
import { numberedQuestions, questionLine } from "../helpers/one_question.ts";
import { pgBinDir, startPg } from "../flow/pg.ts";
import { engineRunner } from "../../workers/career-browser/approve-first.ts";
import { prepareAhead, storedProfile, tailoredResume } from "../../workers/career-browser/prepare-ahead.ts";
import { edgeRenderer, memoryResumeStore, type ResumeStore } from "../../supabase/functions/_shared/career_tailor.ts";
import { careerHandler, type Chat, supabaseParity } from "../flow/handler.ts";

const ok = (v: unknown, m?: string) => assertNode.ok(v, m);
const eq = (a: unknown, b: unknown, m?: string) => assertNode.deepStrictEqual(a, b, m);
const ROOT = new URL("../..", import.meta.url).pathname.replace(/\/$/, "");
const CI = Deno.env.get("CI") === "true";
function browserEnv(): boolean {
  if (Deno.env.get("UPMORE_PLAYWRIGHT_PATH")) return true;
  try { Deno.statSync(`${ROOT}/tools/node_modules/playwright`); Deno.env.set("UPMORE_PLAYWRIGHT_PATH", `${ROOT}/tools/node_modules/playwright`); return true; } catch { return false; }
}
const FIXTURE = await Deno.readTextFile(`${ROOT}/packages/career-data/fixtures/test-resume.txt`);
const FIXTURE_TOP = "Alex Testcase (TEST)\nChicago, IL (TEST) | alex.testcase@example.test | +1 555-0100 (TEST)";
if (!FIXTURE.includes(FIXTURE_TOP)) throw Error("the fixture resume's header changed; update FIXTURE_TOP");
// The person's own identity on their resume's header; with a phone, or with none. `updated`: one entry changed too, so a
// second paste is a new resume (an unchanged one is "already on your record").
const resume = (phone: string | null, updated = false) => FIXTURE.replace(FIXTURE_TOP, `Jordan Rivera\nChicago, IL | jordan.rivera@example.test${phone ? ` | ${phone}` : ""}`)
  .replace(updated ? "GPA 3.7" : "\u0000", "GPA 3.9");
const OLD_PHONE = "312-555-0142";
const SPONSOR = "Will you now or in the future require sponsorship for employment visa status?";
const COMPANY = "TEST Header Employer", ROLE = "TEST Analyst", JOB = "greenhouse:headertest:9";

function employer() {
  const posts: Record<string, string>[] = [];
  const form = `<!doctype html><title>TEST role</title><h1>${ROLE}</h1><p>${COMPANY}</p><form method="post" action="/apply/submit" enctype="multipart/form-data">` +
    `<label for="first">First name</label><input name="first_name" id="first" required>` +
    `<label for="last">Last name</label><input name="last_name" id="last" required>` +
    `<label for="email">Email</label><input name="email" id="email" type="email" required>` +
    `<label for="phone">Phone</label><input name="phone" id="phone" type="tel" required>` +
    `<label for="resume">Resume</label><input type="file" name="resume" id="resume" required>` +
    `<label for="sponsorship">${SPONSOR}</label><select name="sponsorship" id="sponsorship" required><option value="">Select</option><option value="yes">Yes</option><option value="no">No</option></select>` +
    `<button type="submit">Submit application</button></form>`;
  const server = Deno.serve({ hostname: "127.0.0.1", port: 0, onListen() {} }, async (req) => {
    if (req.method === "POST") { const d = await req.formData(), got: Record<string, string> = {}; for (const [k, v] of d.entries()) got[k] = typeof v === "string" ? v : `file:${v.name}`; posts.push(got); return new Response("<h1>Thank you</h1>", { headers: { "content-type": "text/html" } }); }
    return new URL(req.url).pathname === "/apply" ? new Response(form, { headers: { "content-type": "text/html" } }) : new Response("not found", { status: 404 });
  });
  return { url: `http://127.0.0.1:${(server.addr as Deno.NetAddr).port}/apply`, posts, close: () => server.shutdown() };
}

Deno.test({ name: "D-095 follow-ups end to end: deleted header not counted; phone asked when the header has none, is replaced or deleted; their own differing phone outranks the header; no record reads no header", sanitizeResources: false, sanitizeOps: false, async fn(t) {
  if (!pgBinDir() || !browserEnv()) {
    if (CI) throw Error("needs Postgres 16 binaries and the gate's Playwright browser in CI");
    console.log("NOT_RUN locally: no Postgres binaries or Playwright browser");
    return;
  }
  if (Deno.uid?.() === 0 && !CI) { console.log("NOT_RUN locally as root: run it as an unprivileged user (Chromium's sandbox)"); return; }
  const pg = await startPg();
  const site = employer();
  const work = await Deno.makeTempDir({ prefix: "trainee-d095-e2e-" });
  let h: Awaited<ReturnType<typeof careerHandler>> | null = null;
  try {
    await supabaseParity(pg);
    await pg.sql(`insert into public.career_postings (job_id, provider, board, company, title, location, url, description, first_seen_at, last_seen_at)
      values ('${JOB}', 'greenhouse', 'headertest', '${COMPANY}', '${ROLE}', 'Chicago, IL', 'https://boards.greenhouse.io/headertest/jobs/9', '${ROLE}. Requirements: SQL, Python.', now(), now());`);
    const people: Record<string, string> = {};
    for (const [i, k] of ["m1", "nophone", "replaced", "deleted", "h1", "norecord"].entries()) people[k] = `7b0f8f8e-6a43-4a49-9d2c-00000d0951${String(i).padStart(2, "0")}`;
    for (const u of Object.values(people)) {
      await pg.sql(`insert into auth.users (id, email) values ('${u}', '${u}@example.test'); insert into public.profiles (id) values ('${u}');
        insert into public.career_watch_kv (user_id, key, value) values ('${u}', 'career:account', '{"epoch":0,"version":0,"paused":false}');`);
    }
    const tokens = Object.fromEntries(Object.entries(people).map(([k, u]) => [`tok-${k}`, u]));
    h = await careerHandler(pg, tokens);
    const svc = pg.asService();
    const memory = memoryResumeStore();
    const resumes: ResumeStore = {
      put: async (path, pdf) => { await memory.put(path, pdf); await pg.sql(`insert into storage.objects (bucket_id, name) values ('career-resumes', '${path}') on conflict (bucket_id, name) do nothing`); },
      signedUrl: (path, seconds) => memory.signedUrl(path, seconds),
      removeAll: (u) => memory.removeAll(u),
    };
    const deps = { db: svc, runEngine: engineRunner({ root: ROOT, extra: ["--state-dir", `${work}/engine-state`] }), profileFor: storedProfile(svc), urlFor: () => site.url, resumeFor: tailoredResume({ render: edgeRenderer(), resumes }) };
    const chatOf = (k: string) => { const c: Chat = h!.chat(`tok-${k}`); return async (m: string) => { await pg.sql(`delete from public.agent_rate_limits`); const r = await c.say(m); eq(r.status, 200, r.reply); return r; }; };
    let lastDetail = "";
    const prepare = async (u: string) => { const d = (await prepareAhead(deps as any, { only: { user_id: u, job_ids: [JOB] } })).filter((x) => x.user_id === u); lastDetail = d.map((x) => x.detail).join("; "); return d.map((x) => x.outcome); };
    const openKeys = async (u: string) => (await pg.sql(`select coalesce(string_agg(key, ',' order by key), '') from public.career_apply_questions where user_id = '${u}' and state = 'open'`)).split(",").filter(Boolean);
    const confirmResume = async (say: (m: string) => Promise<any>, text: string) => {
      const pasted = await say(`here is my resume:\n${text}`);
      eq(pasted.intent, "career_resume_ingest", pasted.reply);
      const yes = await say("yes, that's my resume");
      eq([yes.intent, yes.resultStatus], ["career_resume_ingest", "completed"], `${yes.reply}\n-- after the paste: ${pasted.reply.slice(0, 600)}`);
    };
    const headerIds = async (u: string) => JSON.parse(await pg.sql(`select coalesce(json_agg(f->>'id' order by f->>'id'), '[]') from jsonb_array_elements(coalesce(public.career_apply_profile_for('${u}')->'facts', '[]')) f where f->>'id' like 'resume-header:%'`));
    // Every copy the chat keeps: each thread's snapshot and the account's memory.
    const storedHeader = async (u: string) => Number(await pg.sql(`select (select count(*) from public.agent_flow_state s, jsonb_array_elements(case when jsonb_typeof(s.state->'career'->'stores'->'profile'->'facts') = 'array' then s.state->'career'->'stores'->'profile'->'facts' else '[]' end) f where s.user_id = '${u}' and f->>'id' like 'resume-header:%')
      + (select count(*) from public.career_watch_kv k, jsonb_array_elements(case when jsonb_typeof(k.value->'memory'->'profile'->'facts') = 'array' then k.value->'memory'->'profile'->'facts' else '[]' end) f where k.user_id = '${u}' and k.key = 'career:account' and f->>'id' like 'resume-header:%')`));
    const livePhones = async (u: string) => JSON.parse(await pg.sql(`select coalesce(json_agg(f->>'value'), '[]') from public.career_apply_prepared p, jsonb_array_elements(p.payload->'fields') f where p.user_id = '${u}' and p.state in ('ready', 'shown') and f->>'name' = 'phone'`));
    // Answers everything the form asks except what `skip` names, by the numbers of the one message that lists them.
    const answerAll = async (say: (m: string) => Promise<any>, answers: [RegExp, string][]) => {
      for (let round = 0; round < 3; round++) {
        const shown = await say("what do you need from me");
        const many = numberedQuestions(shown.reply);
        // A lone question is answered as it comes, with the whole message (D-093 numbers only a list).
        if (!many.length) { const a = answers.find(([re]) => re.test(questionLine(shown.reply))); if (!a) return shown.reply; const r = await say(a[1]); ok(/Saved/.test(r.reply), r.reply); continue; }
        const lines = many.map(([n, l]) => { const a = answers.find(([re]) => re.test(l)); return a ? `${n} ${a[1]}` : null; }).filter(Boolean);
        if (!lines.length) return shown.reply;
        const r = await say(lines.join("\n"));
        ok(/Saved/.test(r.reply), r.reply);
        if (!numberedQuestions(r.reply).length) return r.reply;
      }
      return "";
    };
    const IDENTITY: [RegExp, string][] = [[/First name/i, "Jordan"], [/Last name/i, "Rivera"], [/Email/i, "jordan.rivera@example.test"], [/sponsorship/i, "No"]];
    // Prepares, answering what is asked (never the phone), until the application is ready or the phone is asked.
    const until = async (u: string, say: (m: string) => Promise<any>): Promise<string> => {
      for (let i = 0; i < 5; i++) {
        const out = await prepare(u);
        if (out.includes("ready")) return "ready";
        if ((await openKeys(u)).includes("fact:phone")) return "phone";
        if (!out.includes("asked") && !(await openKeys(u)).length) return `${out.join(",") || "nothing"}: ${lastDetail}`;
        await answerAll(say, IDENTITY);
      }
      return "stuck";
    };

    await t.step("M1: paste, confirm, 'delete my resume', 'what do you know about me?': the deleted resume's header is not counted or kept", async () => {
      const u = people.m1, say = chatOf("m1");
      await confirmResume(say, resume(OLD_PHONE));
      eq(await headerIds(u), ["resume-header:email", "resume-header:first_name", "resume-header:full_name", "resume-header:last_name", "resume-header:phone"], "the confirmed header's five facts");
      const before = await say("what do you know about me?");
      const counted = Number(/(\d+) confirmed/.exec(before.reply)?.[1] ?? NaN);
      ok(counted >= 10, before.reply);
      const del = await say("delete my resume");
      ok(/Deleted/.test(del.reply), del.reply);
      const after = await say("what do you know about me?");
      eq(Number(/(\d+) confirmed/.exec(after.reply)?.[1] ?? NaN), counted - 5, `the five header facts are no longer counted: ${after.reply}`);
      eq(await storedHeader(u), 0, "no copy of the deleted resume's header is kept");
      eq(await headerIds(u), []);
    });

    await t.step("M2/b (1): the confirmed header has no phone: the phone is asked", async () => {
      const u = people.nophone, say = chatOf("nophone");
      await confirmResume(say, resume(null));
      ok(!(await headerIds(u)).includes("resume-header:phone"), "no header phone");
      eq((await say(`apply to the ${ROLE} role at ${COMPANY}`)).intent, "career_apply_queue");
      eq(await until(u, say), "phone", `the phone is asked: ${await openKeys(u)}`);
    });

    const readyWithHeaderPhone = async (k: string) => {
      const u = people[k], say = chatOf(k);
      await confirmResume(say, resume(OLD_PHONE));
      eq((await say(`apply to the ${ROLE} role at ${COMPANY}`)).intent, "career_apply_queue");
      const got = await until(u, say);
      eq(got, "ready", `the header's phone answers the form; it is never asked (${got}: ${await openKeys(u)})`);
      eq(await livePhones(u), [OLD_PHONE], "prepared with the header's phone");
      return { u, say };
    };

    await t.step("M2/b (2): the resume is replaced by one whose header has no phone: the phone is asked; nothing approvable keeps the old one", async () => {
      const { u, say } = await readyWithHeaderPhone("replaced");
      await confirmResume(say, resume(null, true));
      eq(await headerIds(u), ["resume-header:email", "resume-header:first_name", "resume-header:full_name", "resume-header:last_name"], "only the new header's facts");
      eq(await until(u, say), "phone", `the phone is asked again: ${await openKeys(u)}`);
      eq(await livePhones(u), [], "no prepared application carries the old header phone");
    });

    await t.step("M2/b (3): the resume is deleted: nothing approvable keeps the old phone; a new resume with no phone has it asked", async () => {
      const { u, say } = await readyWithHeaderPhone("deleted");
      ok(/Deleted/.test((await say("delete my resume")).reply));
      eq(await livePhones(u), [], "no prepared application carries the old header phone");
      eq(await headerIds(u), [], "no header facts without a resume");
      // A new resume whose header has no phone; the delete stopped what waited on the old one, so the person asks again.
      await confirmResume(say, resume(null, true));
      eq((await say(`apply to the ${ROLE} role at ${COMPANY}`)).intent, "career_apply_queue");
      eq(await until(u, say), "phone", `the phone is asked: ${await openKeys(u)}`);
      eq(await livePhones(u), []);
    });

    await t.step("H1: their own later, different phone outranks the header: asked, their words offered, used only on their 'use N'", async () => {
      const u = people.h1, say = chatOf("h1");
      await confirmResume(say, resume(OLD_PHONE));
      ok((await headerIds(u)).includes("resume-header:phone"));
      await say("my phone number is 312-555-9999");
      eq(await storedHeader(u) > 0 && !(await headerIds(u)).includes("resume-header:phone"), true, "the header phone is out; the rest of the header stays");
      eq((await say(`apply to the ${ROLE} role at ${COMPANY}`)).intent, "career_apply_queue");
      eq(await until(u, say), "phone", "the phone is asked, not silently filled from the header");
      const shown = await say("what do you need from me");
      ok(shown.reply.includes(`"my phone number is 312-555-9999"`), `their own words are offered back: ${shown.reply}`);
      const n = numberedQuestions(shown.reply).find(([, l]) => /Phone/i.test(l))?.[0];
      ok(n, shown.reply);
      ok(/Saved, as drafted/.test((await say(`use ${n}`)).reply));
      eq(await until(u, say), "ready");
      eq(await livePhones(u), ["312-555-9999"], "their confirmed number, never the header's");
    });

    await t.step("c: no resume record and CAREER_ONE_RESUME off: career_apply_profile_for returns no header facts", async () => {
      const u = people.norecord;
      eq(await pg.sql(`select coalesce((select value from public.career_resume_settings where key = 'CAREER_ONE_RESUME'), 'off')`), "off");
      eq(await pg.sql(`select count(*) from public.career_resume_record where user_id = '${u}'`), "0");
      const fact = (id: string, name: string, value: string, extra = "") => `{"id":"${id}","kind":"profile","name":"${name}","value":"${value}","text":"${name}: ${value}","status":"confirmed","needs_confirmation":false,"provenance":"owner confirmed these resume entries","confirmation_event_id":"e-${id}"${extra}}`;
      await pg.sql(`insert into public.agent_threads (id, user_id) values ('${u}', '${u}') on conflict do nothing;
        insert into public.agent_flow_state (thread_id, user_id, state, updated_at) values ('${u}', '${u}', jsonb_build_object('career', jsonb_build_object('stores', jsonb_build_object('profile',
          jsonb_build_object('user_id', '${u}', 'facts', jsonb_build_array(${["resume-header:phone|Phone|312-555-0142", "resume-header:email|Email|jordan.rivera@example.test"].map((x) => { const [id, n, v] = x.split("|"); return `'${fact(id, n, v, `,"source_ref":{"upload":"agent_messages:1","upload_sha256":"${"d".repeat(64)}"}`)}'::jsonb`; }).join(", ")}, '${fact("F1", "Country", "United States")}'::jsonb))))), now())`);
      eq(await headerIds(u), [], "header facts bound to no record are not read");
      eq(JSON.parse(await pg.sql(`select coalesce(json_agg(f->>'id'), '[]') from jsonb_array_elements(public.career_apply_profile_for('${u}')->'facts') f`)), ["F1"], "every other fact is read as before");
    });
  } finally {
    h?.restore();
    await site.close();
    await pg.stop();
    await Deno.remove(work, { recursive: true }).catch(() => {});
  }
} });
