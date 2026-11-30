"use strict";
// evals/apply/pipeline-hour.cjs, the r13 end-to-end stub-world bench (search -> prepare with ask-once -> yes -> fill, stopped
// before Submit): on a small batch every ready application is bound to the person's yes for its exact payload hash, holds only
// its approved values from facts, answers and the resume, a bot check is a hand-off with a link, a question is asked once for
// the whole batch, and nothing ever reaches the mock employer. Local only (127.0.0.1); nothing is sent anywhere.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { runLevel } = require("../evals/apply/pipeline-hour.cjs");
const { startMockAts } = require("./fixtures/mock-ats-server.cjs");
const { sha256 } = require("../workers/career-browser/parallel-apply.cjs");

let pw = null;
for (const id of [process.env.UPMORE_PLAYWRIGHT_PATH, "playwright", "/opt/npm-tools/node_modules/playwright"].filter(Boolean)) { try { pw = require(id); break; } catch { /* next */ } }
const skip = pw ? false : "PLAYWRIGHT_UNRESOLVABLE: set UPMORE_PLAYWRIGHT_PATH";

test("pipeline-hour: ready means bound to the yes, approved values only, asked once, bot checks handed off, nothing sent", { skip, timeout: 240000 }, async () => {
  const resume = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "ph-test-")), "test-person-resume.pdf");
  fs.writeFileSync(resume, "%PDF-1.4\n% TEST resume\n");
  const mock = await startMockAts();
  const browser = await pw.chromium.launch({ headless: true });
  try {
    const r = await runLevel(browser, mock, { n: 6, concurrency: 2, latencyMs: 0, botEvery: 3, resume, rsha: sha256(fs.readFileSync(resume)), tag: "t" });
    assert.equal(r.kept, 6, "search keeps only the asked role");
    assert.ok(r.searched > r.kept);
    assert.equal(r.handoffs, 2); assert.equal(r.handoff_with_link, 2); assert.deepEqual(r.handoff_reasons, ["bot_check"]);
    assert.equal(r.ready, 4, JSON.stringify(r.not_ready));
    assert.equal(r.unbound, 0); assert.equal(r.refused, 0); assert.equal(r.quality_ok, r.ready);
    assert.equal(r.asks, r.distinct_questions_asked, "each question asked once for the batch");
    assert.equal(mock.submissions.length, 0, "the dry-run stop held: nothing reached the employer");
  } finally { await browser.close(); await mock.close(); }
});
