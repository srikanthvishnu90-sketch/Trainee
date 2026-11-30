"use strict";
// r13 apply lane: Personio's "Geburtsdatum" is a date box (<input type="date">, captured read-only 2026-11-29,
// tests/fixtures/runner-strict/personio-pioneers-2653491.html). In the r13 strict run every Personio form that asked it ended
// "fill_error: Malformed value": a date box takes only yyyy-mm-dd, the bench's synthetic answer to a German date question was
// not one, and the runner typed it anyway. Now a date answer in that shape is filled and read back; any other answer is handed
// back as answer_not_a_date and never typed. The synthetic answered column knows the boards' words for a date. Local page;
// nothing posted.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const lib = require("../scripts/browser-eval/eval-lib.cjs");
const { strictPosting, answeredPosting } = require("../scripts/browser-eval/strict.cjs");
const { textAnswer } = require("../scripts/browser-eval/synth-answers.cjs");
const { fillForm } = require("../workers/career-browser/ats-fill.cjs");

let pw = null;
for (const id of [process.env.UPMORE_PLAYWRIGHT_PATH, "playwright", "/opt/npm-tools/node_modules/playwright"].filter(Boolean)) { try { pw = require(id); break; } catch { /* next */ } }
const skip = pw ? false : "PLAYWRIGHT_UNRESOLVABLE: set UPMORE_PLAYWRIGHT_PATH";
const html = fs.readFileSync(path.join(__dirname, "fixtures/runner-strict/personio-pioneers-2653491.html"), "utf8");
let server, base, browser;
const posts = [];
before(async () => {
  if (skip) return;
  server = http.createServer((req, res) => {
    if (req.method !== "GET") { posts.push(req.url); return res.writeHead(200).end("ok"); }
    if (req.url === "/robots.txt") return res.writeHead(200, { "content-type": "text/plain" }).end("User-agent: *\nAllow: /\n");
    res.writeHead(200, { "content-type": "text/html" }).end(html);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await pw.chromium.launch({ headless: true });
});
after(async () => { if (browser) await browser.close(); if (server) server.close(); });

test("the answered column's synthetic answer to a German, Spanish or French date question is an ISO date", () => {
  for (const l of ["Geburtsdatum", "Fecha de nacimiento", "Date de naissance", "Frühestmögliches Startdatum", "Geboortedatum"]) assert.match(textAnswer(l, "text"), /^\d{4}-\d{2}-\d{2}$/, l);
});

test("a date box takes a yyyy-mm-dd answer and reads it back; any other answer is handed back, never typed", { skip, timeout: 120000 }, async () => {
  const ctx = await browser.newContext(); const page = await ctx.newPage();
  try {
    await page.goto(`${base}/job/2653491/apply`);
    const facts = { first_name: "Test", last_name: "Person", email: "t@example.invalid" };
    const bad = await fillForm(page, { facts, answers: { Geburtsdatum: "3. März 1990" } });
    const why = [...(bad.needsUser || []), ...(bad.failed || [])].find((x) => x.label === "Geburtsdatum");
    assert.equal(why && why.reason, "answer_not_a_date", JSON.stringify(bad.failed || bad));
    assert.equal(await page.locator("#field-birthday").inputValue(), "");
    await page.reload();
    const ok = await fillForm(page, { facts, answers: { Geburtsdatum: "1990-03-03" } });
    assert.ok(!(ok.failed || []).some((x) => x.label === "Geburtsdatum"), JSON.stringify(ok.failed));
    assert.equal(await page.locator("#field-birthday").inputValue(), "1990-03-03");
  } finally { await ctx.close(); }
  assert.deepEqual(posts, []);
});

test("answered, the Personio form with its date box no longer ends in a fill error at Geburtsdatum", { skip, timeout: 180000 }, async () => {
  const o = { robots: new Map(), pacer: lib.createPacer({ gapMs: 0 }), ua: "test", resumePath: lib.syntheticResume(fs.mkdtempSync(path.join(os.tmpdir(), "pdb-"))) };
  const item = { provider: "personio", url: `${base}/job/2653491` };
  const first = await strictPosting(browser, item, o);
  const w = await answeredPosting(browser, item, o, first);
  assert.ok(!(w.reason === "field_not_filled" && w.field === "Geburtsdatum"), JSON.stringify(w).slice(0, 600));
  assert.deepEqual(posts, []);
});
