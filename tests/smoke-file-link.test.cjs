// Owner decision 2026-12-05: the deploy smoke certifies the File link page (scripts/launch/trainee-smoke.cjs checkFileLink).
// The parse (linksOf, pickFileLink) and the fetch logic run against a fake agent-chat and a fake /file page that follows the
// trainee-file sign-in rules: a valid link 303s to /file with the tf_l cookie, /file with it renders the sign-in step, /file with
// nothing is 403, a link with a broken signature is 403. Nothing here reaches a network.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const smoke = require(path.join(__dirname, '..', 'scripts/launch/trainee-smoke.cjs'));

const BASE = 'https://ref.supabase.co', FILE_BASE = 'https://trainee.example.test/file';
const TOKEN = 'v1.eyJ1IjoidGVzdCJ9.c2lnbmF0dXJlQQ';
const LINK = `https://trainee.example.test/file?t=${TOKEN}`;
const CONTACT = '+15550001234', JWT = 'eyJ.test-jwt.sig';
const SIGNIN = '<!doctype html><html><body><header><h1>Sign in to see your File</h1></header><main id="main"><form><input name="phone"></form></main></body></html>';

// over: { chat: [status, body], open, page, bare, forged }: each a function (or value) overriding the honest page's answer.
function fakeWorld(over = {}) {
  const calls = [];
  const res = (status, body, headers = {}) => new Response(status === 303 ? null : typeof body === 'string' ? body : JSON.stringify(body), { status, headers });
  const f = async (url, init = {}) => {
    const u = new URL(url); calls.push({ url: u, init });
    if (u.pathname.endsWith('/agent-chat')) { const [s, b] = over.chat || [200, { reply: 'Your tracker is ready.', shape: { attachments: [], links: [LINK] } }]; return res(s, b); }
    const t = u.searchParams.get('t'), cookie = (init.headers || {}).cookie || '';
    if (t === TOKEN) return over.open ? over.open() : res(303, '', { location: '/file', 'set-cookie': `tf_l=${TOKEN}; Path=/file; HttpOnly; Secure` });
    if (t) return over.forged ? over.forged() : res(403, '<html><h1>This link isn\'t valid</h1></html>', { 'content-type': 'text/html' });
    if (cookie.startsWith('tf_l=')) return over.page ? over.page() : res(200, SIGNIN, { 'content-type': 'text/html; charset=utf-8' });
    return over.bare ? over.bare() : res(403, '<html><h1>This link isn\'t valid</h1></html>', { 'content-type': 'text/html' });
  };
  f.calls = calls;
  return f;
}
const run = (f) => smoke.checkFileLink({ base: BASE, jwt: JWT, fileBase: FILE_BASE, fetchFn: f });

test('linksOf: the code-minted shape links first, then links in the reply text, trailing punctuation cut, no repeats', () => {
  assert.deepEqual(smoke.linksOf({ reply: `Here: ${LINK}. And https://x.test/a, done`, shape: { links: [LINK] } }), [LINK, 'https://x.test/a']);
  assert.deepEqual(smoke.linksOf({ reply: 'no links' }), []);
  assert.deepEqual(smoke.linksOf(null), []);
});

test('pickFileLink: only an https /file link with a token on the expected host passes', () => {
  assert.deepEqual(smoke.pickFileLink([LINK], FILE_BASE), { ok: true, url: LINK });
  assert.equal(smoke.pickFileLink(['http://trainee.example.test/file?t=x'], FILE_BASE).ok, false, 'not https');
  assert.match(smoke.pickFileLink(['https://evil.example.test/file?t=x'], FILE_BASE).why, /not https on trainee\.example\.test/);
  assert.match(smoke.pickFileLink(['https://trainee.example.test/file'], FILE_BASE).why, /no File link/, 'no token is no File link');
  assert.match(smoke.pickFileLink(['https://trainee.example.test/jobs?t=x'], FILE_BASE).why, /no File link/);
  assert.match(smoke.pickFileLink([], FILE_BASE).why, /no File link \(0 link/);
});

test('checkFileLink: an honest page passes all four checks, asking agent-chat once as the test account', async () => {
  const f = fakeWorld();
  const out = await run(f);
  assert.deepEqual(out.map((x) => x.status), ['PASS', 'PASS', 'PASS', 'PASS'], JSON.stringify(out));
  assert.ok(out.every((x) => x.check.startsWith('file link page: ')));
  const chat = f.calls.filter((c) => c.url.pathname.endsWith('/agent-chat'));
  assert.equal(chat.length, 1);
  assert.equal(chat[0].init.headers.Authorization, `Bearer ${JWT}`);
  assert.deepEqual(JSON.parse(chat[0].init.body), { message: smoke.FILE_ASK });
  assert.ok(f.calls.every((c) => c.init.method !== 'POST' || c.url.pathname.endsWith('/agent-chat')), 'nothing is posted to the File page (no phone, no code)');
  assert.ok(!JSON.stringify(out).includes(TOKEN), 'the link token is not printed');
});

test('checkFileLink fails: agent-chat refuses, no File link, a wrong host', async () => {
  assert.equal((await run(fakeWorld({ chat: [500, { error: 'boom' }] })))[0].status, 'FAIL');
  assert.match((await run(fakeWorld({ chat: [200, { reply: 'I could not make it.' }] })))[0].detail, /no File link/);
  const wrong = await run(fakeWorld({ chat: [200, { reply: 'ok', shape: { links: ['https://other.example.test/file?t=abc'] } }] }));
  assert.equal(wrong.length, 1); assert.equal(wrong[0].status, 'FAIL');
});

test('checkFileLink fails: the link opens the File with no sign-in, the page does not render, access control does not hold', async () => {
  const openNoSignIn = await run(fakeWorld({ open: () => new Response(SIGNIN, { status: 200, headers: { 'content-type': 'text/html' } }) }));
  assert.equal(openNoSignIn.at(-1).status, 'FAIL'); assert.match(openNoSignIn.at(-1).check, /opens a sign-in/);
  const blank = await run(fakeWorld({ page: () => new Response('', { status: 200, headers: { 'content-type': 'text/html' } }) }));
  assert.equal(blank.find((x) => /renders/.test(x.check)).status, 'FAIL');
  const down = await run(fakeWorld({ page: () => new Response('File pages are not set up yet.', { status: 503 }) }));
  assert.equal(down.find((x) => /renders/.test(x.check)).status, 'FAIL');
  const open = await run(fakeWorld({ bare: () => new Response(SIGNIN, { status: 200, headers: { 'content-type': 'text/html' } }) }));
  assert.equal(open.find((x) => /no sign-in/.test(x.check)).status, 'FAIL');
  const forged = await run(fakeWorld({ forged: () => new Response('', { status: 303, headers: { location: '/file' } }) }));
  assert.equal(forged.find((x) => /not signed for this person/.test(x.check)).status, 'FAIL');
});

// The smoke's other checks, all answered as passing, so main's lines about the File link page and inbound can be read alone.
const GATE_ENV = { SUPABASE_URL: BASE, CAREER_INGEST_SECRET: 'ingest-secret-x', CAREER_PROACTIVE_SECRET: 'proactive-secret-x', TRAINEE_DELIVER_SECRET: 'deliver-secret-x', TRAINEE_INBOUND_SECRET: 'inbound-secret-x' };
function mainFetch(world) {
  return async (url, init = {}) => {
    const u = new URL(url);
    if (u.pathname.endsWith('/agent-chat') && !(init.headers || {}).Authorization) return new Response('{}', { status: 401 });
    if (u.host === 'trainee.example.test' || u.pathname.endsWith('/agent-chat')) return world(url, init);
    const g = smoke.GATED.find((x) => u.pathname.endsWith('/' + x.fn));
    const got = g ? (g.query ? u.searchParams.get(g.query) : (init.headers || {})[g.header]) : null;
    return g && got !== GATE_ENV[g.env] ? new Response('{"error":"refused"}', { status: g.fn === 'trainee-inbound' ? 403 : 401 }) : new Response('{"ok":true}', { status: 200 });
  };
}

test('main: with SMOKE_CONTACT unset, the File link page and inbound texting say "skipped: secret not set" and fail nothing', async () => {
  const lines = [];
  await smoke.main([], { ...GATE_ENV, UPMORE_TEST_JWT: JWT, TRAINEE_FILE_BASE_URL: FILE_BASE }, { fetch: mainFetch(fakeWorld()), log: (s) => lines.push(s) });
  const out = lines.join('\n');
  assert.match(out, /^NOT RUN file link page: skipped: secret not set \(SMOKE_CONTACT\)$/m);
  assert.match(out, /^NOT RUN inbound texting \(SMOKE_CONTACT\): skipped: secret not set \(SMOKE_CONTACT\)$/m);
  assert.match(out, /^CERT    NOT CERTIFIED file link page: NOT RUN/m);
  assert.ok(!/^FAIL/m.test(out), out);
});

test('main: with SMOKE_CONTACT set, the File link page is checked and certified, and the number is never printed', async () => {
  const lines = [];
  const code = await smoke.main([], { ...GATE_ENV, SMOKE_CONTACT: CONTACT, UPMORE_TEST_JWT: JWT, TRAINEE_FILE_BASE_URL: FILE_BASE }, { fetch: mainFetch(fakeWorld()), log: (s) => lines.push(s) });
  const out = lines.join('\n');
  assert.equal((out.match(/^PASS    file link page: /gm) || []).length, 4, out);
  assert.match(out, /^CERT    CERTIFIED file link page: /m);
  assert.match(out, /^NOT RUN inbound texting \(SMOKE_CONTACT\): not built/m);
  assert.ok(!out.includes(CONTACT) && !out.includes(encodeURIComponent(CONTACT)), 'SMOKE_CONTACT is not printed');
  assert.equal(code, 0, out);
});

test('main: a File link page that fails is a FAIL, so the deploy rolls back', async () => {
  const lines = [];
  const code = await smoke.main([], { ...GATE_ENV, SMOKE_CONTACT: CONTACT, UPMORE_TEST_JWT: JWT, TRAINEE_FILE_BASE_URL: FILE_BASE },
    { fetch: mainFetch(fakeWorld({ bare: () => new Response(SIGNIN, { status: 200, headers: { 'content-type': 'text/html' } }) })), log: (s) => lines.push(s) });
  assert.equal(code, 1);
  assert.match(lines.join('\n'), /^FAIL    file link page: refuses a request with no sign-in: HTTP 200$/m);
});
