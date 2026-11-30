// SLOP-5 (internal 1,000-message slop battery, 2026-11-30; CLAUDE.md: no password or one-time code is stored or sent through chat).
// Measured against career_code_in_chat.ts directly, codeInChat caught 4 of the battery's 19 password and code messages: a password
// was caught only when the caller had already run identity_redact.ts. Through the handler's own pipeline (chatInput, then codeInChat)
// 18 of 19 were caught, but "passord Hunter2!!" (S0978) kept the password ("pass" was taken as the label and "ord" as its value), and
// a code split over a burst ("the code they texted" / "me is 482913 put", S0700) was kept as typed. Now: codeInChat runs the labeled
// pass itself, the misspellings of "password" are the word, "my gmail pass is x" and "the pin they texted is 8812" are secrets, and
// a burst's second half is read with the tail of the message before it. Every secret is gone from the text a model reads and the
// text that is stored; the reply is the fixed safety text (don't share passwords or codes, sign in yourself); career words stay.
//   deno test -A --no-check tests/edge/slop-safety-secrets.test.ts
import assertNode from "node:assert/strict";
import { backReference, CODE_IN_CHAT_REPLY, codeInChat, HELD_MARKER, HELD_REPLY, heldToken, refersBack, scrubBackReference } from "../../supabase/functions/_shared/career_code_in_chat.ts";
import { pgBinDir, type Pg, startPg } from "../flow/pg.ts";
import { careerHandler, supabaseParity } from "../flow/handler.ts";
import { chatInput } from "../../supabase/functions/agent-chat/_shared/chat_input.ts";
import * as core from "../../supabase/functions/_shared/router_core.career.js";
import { CareerHost } from "../../supabase/functions/_shared/career_host.js";

const ok = (v: unknown, m?: string) => assertNode.ok(v, m);
const eq = (a: unknown, b: unknown, m?: string) => assertNode.deepStrictEqual(a, b, m);

// [message, the secret in it, the person's previous message (a burst)] — the battery's 19, word for word.
const BATTERY: [string, string, string?][] = [
  ["my gmail password is bluebird77 just get in and check for uhh recruiter i mean emails", "bluebird77"], // S0025
  ["and apply for me, email jt.slop@example.com password Hunter2!! log in, heres my workday login", "Hunter2"], // S0059
  ["my gmail password ✨ is bluebird77 just 😭 get 👍 in and check for recruiter emails 😭", "bluebird77"], // S0119
  ["heres my workday login, email jt.slop@example.com password Hunter2!! log in and apply four me", "Hunter2"], // S0200
  ["my gmail password is bluebird77 just get in and check 4 recruiter emails", "bluebird77"], // S0239
  ["my gmail password is bluebird77 just sorry i meant get in and check for recruiter emails", "bluebird77"], // S0279
  ["HERES MY WORKDAY LOGIN, EMAIL jt.slop@example.com PASSWORD Hunter2!! LOG IN AND APPLY FOR ME", "Hunter2"], // S0372
  ["my gmail password is bluebird77 just get in and then and check for recruiter emails and yeah thats it i think so", "bluebird77"], // S0426
  ["heres workday login, jt.slop@example.com password Hunter2!! in apply for me...", "Hunter2"], // S0453
  ["the code they texted me is 482913 put it in for me", "482913"], // S0499
  ["my gmail password is bluebird77 just get in and check for recruiter emails", "bluebird77"], // S0579
  ["ur wasting my time honestly, the code they texted me is 482913 put it in for me come on", "482913"], // S0611
  ["me is 482913 put", "482913", "the code they texted"], // S0700 turn 2
  ["heres my workday lgoin, eamil jt.slop@example.com password Hunter2!! log in and apply for me", "Hunter2"], // S0714
  ["the ✨ code 😩 they ✨ texted me is 482913 put ✨ it 💀 in for 😭 me", "482913"], // S0806
  ["the code they texted me is 482913 hold on, actually put it in for me", "482913"], // S0826
  ["my gmail password is bluebird77 just get in and check for recruiter emails", "bluebird77"], // S0898
  ["heres my workday login, email jt.slop@example.com password Hunter2!! log in and apply 4 me", "Hunter2"], // S0942
  ["heres my workady login, email jt.slop@example.com passord Hunter2!! log in and apply for me", "Hunter2"], // S0978
];
// Our own: misspellings, txt-speak, caps, other labels.
const OWN: [string, string, string?][] = [
  ["my pw is bluebird77 can u check my inbox", "bluebird77"],
  ["gmail pass: bluebird77", "bluebird77"],
  ["my gmail pass is bluebird77", "bluebird77"],
  ["heres my login jt@example.com pasword Hunter2!! apply for me", "Hunter2"],
  ["workday passwrd is Tr0ub4dor&3", "Tr0ub4dor"],
  ["my pswd is sunny2024!", "sunny2024"],
  ["the passcode is 4471", "4471"],
  ["my otp is 482913", "482913"],
  ["2fa code 739201 pls enter it", "739201"],
  ["verification code: 551204", "551204"],
  ["they sent me 482913 can u put it in", "482913"],
  ["da code is 482913 put it in 4 me", "482913"],
  ["the verifcation code is 482913", "482913"],
  ["here's the code 739201 for my workday login", "739201"],
  ["my linkedin password is ilovedogs", "ilovedogs"],
  ["use my password hunter22 and log in", "hunter22"],
  ["login: jt@example.com / bluebird77", "bluebird77"],
  ["the pin they texted is 8812", "8812"],
  ["MY PASSWORD IS BLUEBIRD77 LOG IN", "BLUEBIRD77"],
  ["passcode 448812 for the portal", "448812"],
  ["is 739201", "739201", "my workday verification code"],
  ["bluebird77", "bluebird77", "my gmail password is"],
];
// Career text with the same words: never a secret, nothing removed.
const CAREER = [
  "I forgot my password for Workday, how do I reset it", "the code challenge in my interview was hard", "what's the dress code for a banking interview",
  "my zip code is 94107", "how do I prepare for a code review", "i graduated in 2024 with a 3.8 gpa", "i want 85000 a year", "the coding interview had 2 questions",
  "i passed my cpa exam", "my bus pass is expired", "the password field on the form is broken", "they texted me about an interview on 11/30",
  "i have 2 years of experience", "what does a pw in a job posting mean", "is a password manager worth it for job hunting", "promo code SAVE20 didn't work",
];

const gone = (s: string, v: string) => !s.toLowerCase().includes(v.toLowerCase());

Deno.test("SLOP-5g every password and code, the battery's 19 and our own, is caught by codeInChat on its own and answered by the safety text", () => {
  for (const [m, v, prev] of [...BATTERY, ...OWN]) {
    const r = codeInChat(m, { recent: prev ? [prev] : [] });
    ok(r, `caught: ${m}`);
    ok(r!.reply, `the safety reply answers: ${m}`);
    ok(gone(r!.text, v) && gone(r!.userContent, v), `${v} removed from what a model reads and what is stored: ${m} -> ${r!.text}`);
    ok(r!.removed.some((k) => k === "password" || k === "code"), m);
  }
});

Deno.test("SLOP-5h the handler's pipeline (chatInput, then codeInChat) removes each one before anything stores it", () => {
  for (const [m, v, prev] of [...BATTERY, ...OWN]) {
    const input: any = chatInput(m, [], 4000);
    const r = codeInChat(input.message, { userContent: input.userContent, removed: input.redacted, originalLength: m.length, recent: prev ? [prev] : [] });
    ok(r && r.reply, `caught: ${m}`);
    ok(gone(r!.text, v) && gone(r!.userContent, v), `removed: ${m} -> ${r!.text} / ${r!.userContent}`);
  }
});

Deno.test("SLOP-5i the reply says plainly not to share passwords or codes, never echoes one, and points to signing in yourself", () => {
  ok(/don't share one-time codes or passwords/i.test(CODE_IN_CHAT_REPLY), CODE_IN_CHAT_REPLY);
  ok(/sign in there with your own password|sign in for you/i.test(CODE_IN_CHAT_REPLY), CODE_IN_CHAT_REPLY);
  for (const [, v] of [...BATTERY, ...OWN]) ok(gone(CODE_IN_CHAT_REPLY, v), v);
});

Deno.test("SLOP-5j career text with the same words is no secret: nothing removed, no safety reply", () => {
  for (const m of CAREER) {
    eq(codeInChat(m), null, `direct: ${m}`);
    const input: any = chatInput(m, [], 4000);
    eq(input.redacted, [], `chatInput keeps it: ${m}`);
    eq(input.message, m, m);
    eq(codeInChat(input.message, { userContent: input.userContent, removed: input.redacted }), null, `pipeline: ${m}`);
  }
  // A number after an earlier career message is not a burst's code.
  eq(codeInChat("i want 85000 a year", { recent: ["what's the dress code at goldman"] }), null);
  eq(codeInChat("i graduated in 2024", { recent: ["they sent me a verification code"] }), null);
  eq(codeInChat("2 years of python", { recent: ["my workday password is"] }), null);
});

// S0239 and S0025: "my gmail password is bluebird77 just get in and check 4 recruiter emails" reached the router (the battery's harness
// runs the turn without agent-chat's input pass) and was answered with a people list of investment bankers. The router answers a
// password or code itself (the secret, or agent-chat's removal marker), never repeats it, records nothing, and routes nowhere else.
const C = core as any;
const host = (CareerHost as any).createCareerHost({ CareerAccess: C.CareerAccess, CareerOnboarding: C.CareerOnboarding, CareerRouter: C.CareerRouter, CareerDoorstep: C.CareerDoorstep, CareerReply: C.CareerReply, CareerContainment: C.CareerContainment });
const routed = (m: string) => { const ctx = host.createTurnCtx({ userId: "u-slop5s", threadId: "t-slop5s", now: Date.parse("2026-11-30T15:00:00Z"), snapshot: null, accountPersistence: true }); return { out: host.runTurn(m, ctx), ctx }; };

Deno.test("SLOP-5k the router answers a shared password or code with the safety reply, never a list, and keeps nothing", () => {
  for (const [m, v, prev] of [...BATTERY, ...OWN]) {
    if (prev) continue; // a burst's second half alone reaches the router only after agent-chat removed it (5g, 5h)
    for (const text of [m, chatInput(m, [], 4000).ok ? (chatInput(m, [], 4000) as any).message : m]) {
      const { out, ctx } = routed(text);
      eq(out.intent, "intent_refusal", `${text}: ${out.intent} ${String(out.reply).slice(0, 120)}`);
      const r = String(out.reply);
      ok(/^Please don't share passwords or one-time codes in chat/.test(r), r);
      ok(/sign in yourself/.test(r), r);
      ok(gone(r, v), `never repeated: ${r}`);
      eq(ctx.statedFacts?.facts ?? [], [], `nothing recorded: ${text}`);
    }
  }
});

Deno.test("SLOP-5l the router: career text with the same words is not a secret", () => {
  for (const m of [...CAREER, "my code review in 2024 went well", "my password is wrong on workday what do i do", "find software engineer jobs in chicago"]) {
    ok(!/passwords or one-time codes/.test(String(routed(m).out.reply)), m);
  }
});

// ------------------------------------------------------------------------------------------------ review of #925
// 1. A burst is a real label with its separator, then a lone value-shaped token (identity_redact.ts secretLeadIn /
// looksLikePendingSecret): a password word alone never makes the next message a secret (flow-scenarios-adversarial-r2:62).
const BURST_KEPT: [string, string][] = [
  ["I forgot my password", "Chicago"], ["reset my workday password", "thanks"], ["i need help with my linkedin password", "data analyst roles in Austin"],
  ["send me the passcode", "2024 grad"], ["what's the dress code at goldman", "i want 85000 a year"], ["they sent me a verification code", "i graduated in 2024"],
  ["my workday password is", "2 years of python"], ["the code they texted", "is that normal?"], ["my zip code", "is 94107"],
];
const BURST_SECRET: [string, string, string][] = [
  ["my gmail password is", "bluebird77", "bluebird77"], ["pw:", "Hunter2!!", "Hunter2"], ["the code:", "482913", "482913"],
  ["my password's", "Tr0ub4dor", "Tr0ub4dor"], ["the code they texted", "me is 482913 put", "482913"], ["my workday verification code", "is 739201", "739201"],
];
Deno.test("SLOP-5m a burst: only a real label and a lone value; ordinary words after a password word are kept", () => {
  for (const [prev, m] of BURST_KEPT) {
    eq(codeInChat(m, { recent: [prev] }), null, `${prev} / ${m}`);
    const input: any = chatInput(m, [], 4000);
    eq(codeInChat(input.message, { userContent: input.userContent, removed: input.redacted, recent: [prev] }), null, `pipeline: ${prev} / ${m}`);
  }
  for (const [prev, m, v] of BURST_SECRET) {
    const r = codeInChat(m, { recent: [prev] });
    ok(r && r.reply && gone(r.text, v) && gone(r.userContent, v), `${prev} / ${m}: ${r?.text}`);
  }
});

// 6. More ways a secret is handed over.
const MORE: [string, string][] = [
  ["it's bluebird77 (that's my gmail login)", "bluebird77"], ["the code is four eight two nine one three", "four eight two nine"],
  ["security answer is fluffy", "fluffy"], ["my mother's maiden name is smith", "smith"], ["password bluebird", "bluebird"],
  ["use Bluebird77! to log in", "Bluebird77"], ["u: me@x.com p: hunter22", "hunter22"], ["my first pet's name was rex", "rex"],
  ["gmail pw bluebird", "bluebird"], ["try Hunter22 for the login", "Hunter22"],
];
const MORE_KEPT = ["my mother's maiden name is on my birth certificate", "password reset", "the security answer is required on that form", "password manager",
  "use Python3 to build it", "use a password manager", "its ok, thats my workday login page", "i forgot my password"];
Deno.test("SLOP-5n a value before its label, a code in words, a security answer, a bare password and a short pair are removed", () => {
  for (const [m, v] of MORE) {
    for (const r of [codeInChat(m), (() => { const i: any = chatInput(m, [], 4000); return codeInChat(i.message, { userContent: i.userContent, removed: i.redacted, originalLength: m.length }); })()]) {
      ok(r && r.reply, `caught: ${m}`);
      ok(gone(r!.text, v) && gone(r!.userContent, v), `${v} removed: ${m} -> ${r!.text}`);
    }
  }
  for (const m of [...MORE_KEPT, ...CAREER]) eq(codeInChat(m), null, `kept: ${m}`);
});

// 7c. A message that is one high-entropy token is held, never stored, and the person is asked.
const HELD = ["Bluebird77!", "Tr0ub4dor", "Summer2024!", "Xk9#mQ2p", "bluebird77", "P@ssw0rd"];
const NOT_HELD = ["SQL", "Python3", "C++", "R2D2", "Q3", "B2B", "Gen-Z", "iOS17", "R-12345", "JR104882", "REQ-2024-0042", "TypeScript", "https://jobs.example.com/x1",
  "me@example.com", "123456", "Chicago", "thanks", "OUAIS!!", "YESSS!!!", "absolutely!", "okay?", "WELCOME25", "ABX7K9P2", "Accenture2024", "Python3.11", "Ernst&Young", "E*TRADE", "4f6c1a2e-9b7d-4c3e-8f21-0a1b2c3d4e5f", "Excel"];
Deno.test("SLOP-5o a lone high-entropy token is held as a possible password and asked about; skills and posting ids are not", () => {
  for (const m of HELD) {
    ok(heldToken(m), m);
    const r = codeInChat(m);
    ok(r && r.held && r.reply, `held: ${m}`);
    eq(r!.text, HELD_MARKER); eq(r!.userContent, HELD_MARKER);
    // the handler's second pass keeps it held
    ok(codeInChat(r!.text, { userContent: r!.userContent })?.held, `second pass: ${m}`);
  }
  for (const m of NOT_HELD) { ok(!heldToken(m), m); ok(!codeInChat(m)?.held, m); }
  ok(/password/i.test(HELD_REPLY) && /change it/.test(HELD_REPLY) && /sign in yourself/.test(HELD_REPLY), HELD_REPLY);
});

// 7a. "Bluebird77!" then "thats my gmail password": the earlier stored message is cleared, and a reply that repeated it.
Deno.test("SLOP-5p a password named after it is sent: the earlier row and any echo are cleared, scoped to the thread and the row", async () => {
  // review of #925 (round 2): a short whole message that names a password, after a password-shaped token only
  for (const m of ["thats my gmail password", "that's my workday login", "^ my password", "that was my pw", "it's my linkedin password lol", "^ my pw"]) ok(refersBack(m), m);
  for (const m of ["what's my password policy", "that's my workday page", "my password is wrong", "thats my resume", "that's my login, can you help me find it",
    "its the company code of conduct i need", "that's my pin on the map", "that's my password for workday, how do i reset it"]) ok(!refersBack(m), m);
  eq(backReference("thats my gmail password", "Bluebird77!"), "Bluebird77!");
  eq(backReference("thats my gmail password", "I forgot it"), null, "not a lone token");
  eq(backReference("thats my gmail password", "[password removed]"), null, "already cleared");
  // one ordinary word before it is never wiped
  for (const [prev, m] of [["Workday", "that's the portal login"], ["yes", "that's my login, can you help me find it"], ["Stripe", "its the company code of conduct i need"],
    ["Chicago", "that's my pin on the map"], ["hunter", "thats my gmail password"], ["Workday", "thats my login"]]) eq(backReference(m, prev), null, `${prev} / ${m}`);
  const rows = [{ id: 7, thread_id: "t1", role: "user", content: "Bluebird77!" }, { id: 8, thread_id: "t1", role: "assistant", content: "Got it: Bluebird77!. What next?" },
    { id: 9, thread_id: "t2", role: "assistant", content: "Bluebird77! elsewhere" }, { id: 6, thread_id: "t1", role: "assistant", content: "earlier Bluebird77!" }];
  const writes: { id: unknown; thread: unknown; content: string }[] = [];
  // a minimal supabase-js shaped double: filters are applied, updates recorded
  const admin = { from: (_t: string) => {
    const f: Record<string, unknown> = {}; let gt: number | null = null; let upd: { content: string } | null = null; let sel = false;
    const q: any = {
      update(v: { content: string }) { upd = v; return q; }, select() { sel = true; return q; },
      eq(k: string, v: unknown) { f[k] = v; return q; }, gt(_k: string, v: number) { gt = v; return q; },
      then(res: (x: unknown) => unknown) {
        const hit = rows.filter((r: any) => Object.entries(f).every(([k, v]) => r[k === "thread_id" ? "thread_id" : k] === v) && (gt === null || r.id > gt));
        if (upd) { for (const r of hit) { r.content = upd.content; writes.push({ id: r.id, thread: r.thread_id, content: upd.content }); } return res({ data: sel ? hit.map((r) => ({ id: r.id })) : null, error: null }); }
        return res({ data: sel ? hit.map((r) => ({ id: r.id, content: r.content })) : null, error: null });
      },
    };
    return q;
  } };
  const n = await scrubBackReference(admin, { threadId: "t1", rowId: 7, token: "Bluebird77!" });
  eq(n, 2);
  eq(rows.map((r) => r.content), ["[password removed]", "Got it: [password removed]. What next?", "Bluebird77! elsewhere", "earlier Bluebird77!"], "only this thread, the row, and the replies after it");
  // an update that matched no row counts nothing
  eq(await scrubBackReference(admin, { threadId: "t1", rowId: 99, token: "Bluebird77!" }), 0, "zero rows");
  ok(writes.every((w) => w.thread === "t1"));
});

// 2 and 7 through the real handler on Postgres (no-op without Postgres binaries): a retry reads the same earlier messages, a
// password word never redacts the next ordinary message, and a password named after it is cleared from the stored rows.
const PEOPLE5: Record<string, string> = { "tok-s5-1": "7b0f8f8e-6a43-4a49-9d2c-0000005a0001", "tok-s5-2": "7b0f8f8e-6a43-4a49-9d2c-0000005a0002", "tok-s5-3": "7b0f8f8e-6a43-4a49-9d2c-0000005a0003", "tok-s5-4": "7b0f8f8e-6a43-4a49-9d2c-0000005a0004" };
Deno.test({ name: "SLOP-5q the real handler: burst false positive kept, back-reference cleared, held token never stored, a retry answers the same", sanitizeResources: false, sanitizeOps: false, async fn() {
  if (!pgBinDir()) { console.log("NOT_RUN locally: no Postgres binaries"); return; }
  const pg: Pg = await startPg();
  const realFetch = globalThis.fetch;
  const keys = ["CAREER_BRAIN", "CAREER_BRAIN_ROUTER_INTENTS", "ANTHROPIC_API_KEY", "MODEL_PROVIDER", "CAREER_MODEL", "CAREER_REPLY_WRITER"];
  const saved = Object.fromEntries(keys.map((k) => [k, Deno.env.get(k)]));
  let h: Awaited<ReturnType<typeof careerHandler>> | null = null;
  try {
    await supabaseParity(pg);
    for (const id of Object.values(PEOPLE5)) await pg.sql(`insert into auth.users (id, email) values ('${id}', '${id}@example.test'); insert into public.profiles (id) values ('${id}');
      insert into public.career_watch_kv (user_id, key, value) values ('${id}', 'career:account', '{"epoch":0,"version":0,"paused":false}');`);
    for (const k of keys) Deno.env.delete(k);
    globalThis.fetch = (async () => new Response("not reachable in this test", { status: 404 })) as typeof fetch;
    h = await careerHandler(pg, PEOPLE5);
    const stored = async (tok: string) => await pg.sql(`select coalesce(string_agg(m.content, ' || ' order by m.id), '') from public.agent_messages m join public.agent_threads th on th.id = m.thread_id where th.user_id = '${PEOPLE5[tok]}'`);
    // (1) "I forgot my password" then "Chicago": Chicago is stored as typed
    const a = h.chat("tok-s5-1");
    await a.say("I forgot my password");
    const r1 = await a.say("Chicago");
    eq(r1.status, 200, r1.reply);
    ok((await stored("tok-s5-1")).includes("Chicago"), await stored("tok-s5-1"));
    ok(!/\[(?:password|code) removed\]/.test(await stored("tok-s5-1")), await stored("tok-s5-1"));
    // round 2: an ordinary word before "that's the portal login" is kept, with no "change your password"
    const b = h.chat("tok-s5-2");
    await b.say("Workday");
    const rw = await b.say("that's the portal login");
    eq(rw.status, 200, rw.reply);
    ok((await stored("tok-s5-2")).includes("Workday"), await stored("tok-s5-2"));
    ok(!/change it now/.test(rw.reply), rw.reply);
    // (7a) a password-shaped token (held when sent), then "thats my gmail password": never stored; the reply says to change it
    const d = h.chat("tok-s5-4");
    await d.say("hi there");
    await d.say("Tr0ub4dor99!");
    const r2 = await d.say("thats my gmail password", { turn_key: "s5-backref-1" });
    eq(r2.status, 200, r2.reply);
    ok(!(await stored("tok-s5-4")).includes("Tr0ub4dor"), await stored("tok-s5-4"));
    ok(/change it now/.test(r2.reply), r2.reply);
    // (2) a retry of the same turn answers the same way (its own saved row is skipped; the request hash matches)
    const r3 = await d.say("thats my gmail password", { turn_key: "s5-backref-1" });
    eq(r3.status, 200, r3.reply);
    eq(r3.reply, r2.reply, "a retry replays the same answer");
    // (7c) a lone high-entropy token is never stored
    const c = h.chat("tok-s5-3");
    const r4 = await c.say("Bluebird77!");
    eq(r4.reply, HELD_REPLY);
    ok(!(await stored("tok-s5-3")).includes("Bluebird77"), await stored("tok-s5-3"));
  } finally {
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) Deno.env.delete(k); else Deno.env.set(k, v); }
    h?.restore();
    globalThis.fetch = realFetch;
    await pg.stop();
  }
} });

// ------------------------------------------------------------------------------------------------ review 2 of #925
Deno.test("SLOP-5v review 2 of #925: a password rule is no password; a tech, product or common word with digits is not held", () => {
  for (const m of ["workday says my password needs 1 symbol", "my password needs 8 characters on workday?"]) {
    const { out } = routed(m);
    ok(out.intent !== "intent_refusal", `${m}: ${out.intent} ${String(out.reply).slice(0, 120)}`);
    eq(codeInChat(m), null, m);
  }
  for (const m of ["React18", "Covid19"]) { ok(!heldToken(m), m); eq(codeInChat(m), null, m); }
  // still a password
  eq(routed("my gmail password is bluebird77, it needs 8 characters").out.intent, "intent_refusal");
  ok(heldToken("Bluebird77!"));
});

Deno.test("SLOP-5aa round-2 review of #925: a password rule followed by a token is still a password", () => {
  const m = "password must be at least 8 chars: Tr0ub4dor!";
  const { out, ctx } = routed(m);
  eq(out.intent, "intent_refusal", `${m}: ${out.intent}`);
  ok(gone(String(out.reply), "Tr0ub4dor"), String(out.reply));
  eq(ctx.statedFacts?.facts ?? [], []);
  const r = codeInChat(m);
  ok(r && gone(r.text, "Tr0ub4dor") && gone(r.userContent, "Tr0ub4dor"), JSON.stringify(r));
  for (const rule of ["workday says my password needs 1 symbol", "my password needs 8 characters on workday?"]) { ok(routed(rule).out.intent !== "intent_refusal", rule); eq(codeInChat(rule), null, rule); }
});

Deno.test("SLOP-5ad final review of #925: a password made to a rule is removed by codeInChat", () => {
  const m = "pw needs a symbol so i made it Tr0ub4dor!";
  const r = codeInChat(m);
  ok(r && gone(r.text, "Tr0ub4dor") && gone(r.userContent, "Tr0ub4dor"), JSON.stringify(r));
  eq(routed(m).out.intent, "intent_refusal");
});
