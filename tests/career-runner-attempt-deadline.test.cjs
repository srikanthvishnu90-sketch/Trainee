"use strict";
// r13 apply lane: one attempt never holds its lane past its deadline. A page whose script never yields (a frozen renderer: a
// page.evaluate never returns, and Playwright's step timeout does not cover it) held a lane for 17 minutes under load in the r13
// throughput run. Now the attempt's own context is closed at the deadline and the item ends not_submitted / attempt_deadline,
// before any click, quickly; the next item in the lane runs. Nothing is posted. Local page.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const { applyOne, runPool, payloadHash, sha256 } = require("../workers/career-browser/parallel-apply.cjs");
const { startMockAts } = require("./fixtures/mock-ats-server.cjs");

let pw = null;
for (const id of [process.env.UPMORE_PLAYWRIGHT_PATH, "playwright", "/opt/npm-tools/node_modules/playwright"].filter(Boolean)) { try { pw = require(id); break; } catch { /* next */ } }
const skip = pw ? false : "PLAYWRIGHT_UNRESOLVABLE: set UPMORE_PLAYWRIGHT_PATH";
// A Greenhouse-shaped form whose script freezes the page a moment after it loads, so the runner's next read never returns.
const FROZEN = `<!doctype html><html><body><h1>Software Engineer Intern</h1><form method="post" action="/greenhouse/frozen/submit" enctype="multipart/form-data">
<label for="first_name">First Name *</label><input id="first_name" name="first_name" required>
<label for="email">Email *</label><input id="email" name="email" type="email" required>
<button type="submit">Submit Application</button></form><script>setTimeout(() => { for (;;) {} }, 150);</script></body></html>`;
let server, base, browser, mock, resume, rsha;
const posts = [];
before(async () => {
  if (skip) return;
  server = http.createServer((req, res) => {
    if (req.method !== "GET") { posts.push(req.url); return res.writeHead(200).end("ok"); }
    res.writeHead(200, { "content-type": "text/html" }).end(FROZEN);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
  mock = await startMockAts();
  resume = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "dl-")), "test-person-resume.pdf"); fs.writeFileSync(resume, "%PDF-1.4 TEST\n"); rsha = sha256(fs.readFileSync(resume));
  browser = await pw.chromium.launch({ headless: true });
});
after(async () => { if (browser) await browser.close(); if (server) server.close(); if (mock) await mock.close(); });

const payload = (id, url) => {
  const p = { id, ats: "greenhouse", url, facts: { first_name: "Test", last_name: "Person", email: "test.person@example.invalid", phone: "555-0100" }, answers: { "Are you legally authorized to work in the United States?": "Yes", "Will you now or in the future require sponsorship for employment visa status?": "No" }, resume: { path: resume, sha256: rsha, preparedWithSha256: rsha } };
  p.approval = { approval_id: `t-${id}`, hash: payloadHash(p) };
  return p;
};

test("a frozen page ends attempt_deadline at the deadline, before any click, and the lane's next item still runs", { skip, timeout: 120000 }, async () => {
  const t0 = Date.now();
  const { results } = await runPool(browser, [payload("frozen", `${base}/greenhouse/frozen`), payload("next", `${mock.base}/greenhouse/next-1`)],
    { concurrency: 1, retries: 2, attemptDeadlineMs: 4000, onPhase: async (phase) => { if (phase === "submitting") throw Object.assign(new Error("stop"), { name: "Stop" }); } }).catch((e) => ({ results: [{ status: "threw", reason: e.message }] }));
  const [frozen, next] = results;
  assert.equal(frozen.status, "not_submitted", JSON.stringify(frozen));
  assert.equal(frozen.reason, "attempt_deadline");
  assert.equal(frozen.attempts, 1, "never driven again by this run");
  assert.ok(frozen.ms < 20000, `ended at its deadline, not minutes later (${frozen.ms} ms)`);
  assert.ok(next && next.status !== "threw", "the next item in the lane ran");
  assert.ok(Date.now() - t0 < 60000);
  assert.deepEqual(posts, []);
});

test("an attempt that finishes inside its deadline is untouched", { skip, timeout: 120000 }, async () => {
  const r = await applyOne(browser, payload("ok", `${mock.base}/greenhouse/ok-1`), { retries: 0, attemptDeadlineMs: 60000, onPhase: async (phase) => { if (phase === "submitting") throw new (require("../workers/career-browser/parallel-apply.cjs").NeedsUser)("dry_run_stopped_before_submit"); } });
  assert.equal(r.reason, "dry_run_stopped_before_submit", JSON.stringify(r));
  assert.equal(mock.submissions.length, 0);
});
