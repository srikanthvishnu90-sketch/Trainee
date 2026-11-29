#!/usr/bin/env node
"use strict";
// Release 13 apply lane: applications per hour END TO END on stub worlds, the way a mass apply runs one person's batch through
// the apply VM's engine (workers/career-browser/parallel-apply.cjs applyOne):
//   search   -> the stub board's job list (a Greenhouse-shaped board API on 127.0.0.1) read and kept by the asked role words;
//   prepare  -> a dry drive of each kept posting with the person's confirmed facts and the answers they gave so far, stopped at
//               the instant before Submit; a question no confirmed fact answers is ASKED ONCE (one ask per distinct question in
//               the whole batch, its answer reused on every later posting: D-007, D-093), then the posting is prepared again;
//   yes      -> the card's payload hash (payloadHash) recorded as the person's yes to that exact payload, one per application;
//   fill     -> the approved drive: applyOne with that approval, stopped at the instant before Submit ("ready to submit"), where
//               the bench checks (a) the yes recorded for this approval id is the hash of the payload being driven, and (b) every
//               field the runner filled holds exactly its approved value (scripts/browser-eval/pool.cjs fieldMismatch).
//   quality  -> per ready application: every filled field came from a confirmed fact, the person's own answer or their resume
//               (no generic text), the resume attached is the one the payload binds, and the form is the employer's own page.
//               (The stub resume is not tailored: tailoring is the preparation host's, career_tailor.ts, outside this bench.)
// A shown bot check or sign-in wall is a hand-off to the person (the runner's own handoff.cjs card: a link and one message),
// counted apart, never a stall: the lane moves on at once.
//
// Nothing is ever sent: the run is stopped before every Submit click (onPhase "submitting" throws), and the stub board and the
// mock employer (tests/fixtures/mock-ats-server.cjs) listen on 127.0.0.1 only. A posting the mock records as submitted is a
// dry-run guard BREACH and fails the run (exit 3). The person is a TEST persona; the answers to asked questions are the TEST
// person's synthetic answers (never a fact about anyone).
//   node evals/apply/pipeline-hour.cjs [--n 120] [--levels 1,4,8] [--latency-ms 0] [--bot-every 10] [--json out.json]
// --latency-ms delays every mock page load and post (a real board's p50 page load is far above 0: see the strict bench).
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const ROOT = path.join(__dirname, "../..");
const { startMockAts } = require(path.join(ROOT, "tests/fixtures/mock-ats-server.cjs"));
const { applyOne, payloadHash, sha256, NeedsUser } = require(path.join(ROOT, "workers/career-browser/parallel-apply.cjs"));
const { fieldMismatch } = require(path.join(ROOT, "scripts/browser-eval/pool.cjs"));

const STOP = "dry_run_stopped_before_submit";
const ASKABLE = new Set(["no_confirmed_answer"]);
const q = (xs, p) => { const s = [...xs].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)] : 0; };
const norm = (s) => String(s || "").toLowerCase().replace(/\s+/g, " ").trim();

// The TEST person: confirmed contact facts only. Work authorization and sponsorship are NOT confirmed up front, so the batch's
// first form that asks them asks the person once (the ask-once path), and every later form reuses that answer.
const FACTS = { first_name: "Test", last_name: "Person", email: "test.person@example.invalid", phone: "555-0100" };
const SYNTH = (label) => (/sponsor/i.test(label) ? "No" : /authori[sz]ed/i.test(label) ? "Yes" : null);

// The stub board: a Greenhouse-shaped job list. Every third title is outside the asked role, so search really filters.
function startBoard(mock, { n, botEvery, latencyMs, tag }) {
  const jobs = [];
  for (let i = 0; jobs.filter((j) => j.match).length < n; i++) {
    const match = i % 3 !== 2;
    const ats = i % 2 ? "lever" : "greenhouse";
    const id = `${botEvery && match && jobs.filter((j) => j.match).length % botEvery === botEvery - 1 ? "bot-" : ""}${tag}-${i}`;
    jobs.push({ id, match, title: match ? "Software Engineer Intern" : "Account Executive", absolute_url: `${mock.base}/${ats}/${id}${latencyMs ? `?latency=${latencyMs}` : ""}`, ats });
  }
  const server = http.createServer((req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ jobs: jobs.map(({ id, title, absolute_url }) => ({ id, title, absolute_url })) }));
  });
  return new Promise((r) => server.listen(0, "127.0.0.1", () => r({ url: `http://127.0.0.1:${server.address().port}/v1/boards/mock/jobs`, jobs, close: () => new Promise((d) => server.close(d)) })));
}

async function search(board, words) {
  const t0 = Date.now();
  const body = await (await fetch(board.url)).json();
  const kept = body.jobs.filter((j) => words.every((w) => norm(j.title).includes(w)));
  return { kept: kept.map((j) => ({ id: String(j.id), url: j.absolute_url, ats: /\/lever\//.test(j.absolute_url) ? "lever" : "greenhouse" })), listed: body.jobs.length, ms: Date.now() - t0 };
}

async function runLevel(browser, mock, { n, concurrency, latencyMs, botEvery, resume, rsha, tag }) {
  const board = await startBoard(mock, { n, botEvery, latencyMs, tag });
  const started = Date.now();
  const s = await search(board, ["engineer", "intern"]);
  const answers = {};                 // the person's answers to asked questions, by the form's own label (reused batch-wide)
  const asked = new Map();            // label -> the one ask (a promise: a second form asking it waits for the same answer)
  const yes = new Map();              // approval_id -> the payload hash the person said yes to
  const rows = [];
  let next = 0, asks = 0;
  const payloadFor = (job, kind) => {
    const p = { id: `${job.id}`, ats: job.ats, url: job.url, facts: FACTS, answers: { ...answers }, resume: { path: resume, sha256: rsha, preparedWithSha256: rsha } };
    p.approval = { approval_id: `${kind}-${job.id}-${Object.keys(p.answers).length}`, hash: payloadHash(p) };
    return p;
  };
  const drive = async (p, audits) => applyOne(browser, p, { retries: 0, audit: true, onPhase: async (phase, audit) => {
    if (phase !== "submitting") return;
    audits.push({ p, fields: audit ? audit.fields : null });
    throw new NeedsUser(STOP);
  } });
  const ask = (label) => {
    if (!asked.has(label)) {
      asks++;
      asked.set(label, Promise.resolve().then(() => { const a = SYNTH(label); if (a !== null) answers[label] = a; return a; }));
    }
    return asked.get(label);
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, s.kept.length) }, async () => {
    while (next < s.kept.length) {
      const job = s.kept[next++];
      const row = { id: job.id, ats: job.ats, prepare_drives: 0, asked: [] };
      const t0 = Date.now();
      // prepare: dry drives until the form needs nothing the person has not answered (at most 3 rounds: a later step may ask more).
      let prep = null;
      for (let round = 0; round < 3; round++) {
        row.prepare_drives++;
        prep = await drive(payloadFor(job, "prepare"), []);
        const needs = (prep.needs || []).filter((x) => ASKABLE.has(x.reason)).map((x) => x.label).filter(Boolean);
        if (prep.reason === STOP || !needs.length) break;
        const got = await Promise.all(needs.map(ask));
        row.asked.push(...needs);
        if (got.some((a) => a === null)) break; // a question the TEST person has no synthetic answer for: stays with the person
      }
      row.prepare_ms = Date.now() - t0;
      if (prep.reason !== STOP) {
        row.result = prep.handoff ? "handoff" : "not_ready"; row.reason = prep.reason;
        if (prep.handoff) row.handoff = { reason: prep.handoff.reason, link: !!prep.handoff.link, message: !!(prep.handoff.card || prep.handoff.reason) };
        row.ms = Date.now() - t0; rows.push(row); continue;
      }
      // yes: the person's yes to this exact payload.
      const p = payloadFor(job, "yes");
      yes.set(p.approval.approval_id, payloadHash(p));
      // fill: the approved drive, stopped at the instant before Submit.
      const t1 = Date.now(), audits = [];
      const r = await drive(p, audits);
      row.fill_ms = Date.now() - t1; row.ms = Date.now() - t0;
      if (r.reason !== STOP || !audits.length) { row.result = "not_ready"; row.reason = r.reason; rows.push(row); continue; }
      const a = audits[0];
      const bound = yes.get(a.p.approval.approval_id) === payloadHash(a.p) && a.p.approval.hash === payloadHash(a.p);
      const mism = (a.fields || []).map((f) => fieldMismatch(f, a.p)).filter(Boolean);
      row.result = bound && !mism.length && (a.fields || []).length ? "ready" : "refused";
      // Per-application quality (coordinator 2026-11-29): every filled field from a confirmed fact, the person's own answer or
      // their resume (nothing generic), the resume attached is the one the payload binds, and the form is the employer's own page.
      const srcOk = (a.fields || []).every((x) => ["fact", "answer", "resume", "eeo_policy"].includes(x.source));
      const resumeOk = (a.fields || []).some((x) => x.source === "resume") && a.p.resume.sha256 === a.p.resume.preparedWithSha256;
      const ownPage = new URL(a.p.url).host === new URL(job.url).host;
      row.quality = srcOk && resumeOk && ownPage ? 1 : 0;
      row.bound = bound; row.mismatches = mism; row.fields = (a.fields || []).length;
      rows.push(row);
    }
  }));
  const wallMs = Date.now() - started;
  await board.close();
  const ready = rows.filter((r) => r.result === "ready"), hand = rows.filter((r) => r.result === "handoff");
  return {
    concurrency, searched: s.listed, kept: s.kept.length, ready: ready.length, handoffs: hand.length,
    handoff_reasons: [...new Set(hand.map((r) => r.reason))], handoff_with_link: hand.filter((r) => r.handoff && r.handoff.link).length,
    not_ready: rows.filter((r) => r.result === "not_ready").map((r) => `${r.id}:${r.reason}`).slice(0, 8),
    refused: rows.filter((r) => r.result === "refused").length,
    unbound: rows.filter((r) => r.result !== "handoff" && r.bound === false).length,
    asks, distinct_questions_asked: asked.size, quality_ok: ready.filter((r) => r.quality === 1).length,
    wall_s: +(wallMs / 1000).toFixed(1), ready_per_hour: Math.round((ready.length / wallMs) * 3600000),
    per_app_ms: { p50: q(ready.map((r) => r.ms), 0.5), p95: q(ready.map((r) => r.ms), 0.95) },
    phase_p50_ms: { search: s.ms, prepare: q(ready.map((r) => r.prepare_ms), 0.5), fill: q(ready.map((r) => r.fill_ms), 0.5) },
    handoff_p50_ms: q(hand.map((r) => r.ms), 0.5),
  };
}

async function main() {
  const a = process.argv.slice(2), arg = (k, d) => { const i = a.indexOf(`--${k}`); return i >= 0 ? a[i + 1] : d; };
  let pw; for (const id of [process.env.UPMORE_PLAYWRIGHT_PATH, "playwright"]) { if (!id) continue; try { pw = require(id); break; } catch { /* next */ } }
  if (!pw) { console.error("playwright not found (set UPMORE_PLAYWRIGHT_PATH)"); process.exit(2); }
  const n = Number(arg("n", 120)), levels = String(arg("levels", "1,4,8")).split(",").map(Number);
  const latencyMs = Number(arg("latency-ms", 0)), botEvery = Number(arg("bot-every", 10));
  const resume = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "pipeline-hour-")), "test-person-resume.pdf");
  fs.writeFileSync(resume, "%PDF-1.4\n% TEST resume, not a real person\n");
  const rsha = sha256(fs.readFileSync(resume));
  const mock = await startMockAts();
  const browser = await pw.chromium.launch({ headless: true });
  const out = { host: { cpus: os.cpus().length, node: process.version, loadavg: os.loadavg()[0] }, n, latency_ms: latencyMs, bot_every: botEvery, levels: [] };
  try {
    for (const c of levels) {
      const r = await runLevel(browser, mock, { n, concurrency: c, latencyMs, botEvery, resume, rsha, tag: `c${c}` });
      out.levels.push(r);
      console.log(`PIPELINE | c=${c} | ready ${r.ready}/${r.kept} kept of ${r.searched} listed | handoffs ${r.handoffs} (${r.handoff_reasons.join(",")}; link ${r.handoff_with_link}) p50 ${r.handoff_p50_ms} ms | asks ${r.asks} (${r.distinct_questions_asked} distinct) | ${r.ready_per_hour}/h | p50 ${r.per_app_ms.p50} ms p95 ${r.per_app_ms.p95} ms | prepare ${r.phase_p50_ms.prepare} fill ${r.phase_p50_ms.fill} | quality ${r.quality_ok}/${r.ready} | unbound ${r.unbound} refused ${r.refused} | wall ${r.wall_s}s | loadavg ${os.loadavg()[0].toFixed(1)}${r.not_ready.length ? " | not_ready " + r.not_ready.join(",") : ""}`);
    }
  } finally { await browser.close(); }
  out.breaches = mock.submissions.length;
  await mock.close();
  console.log(`PIPELINE-GUARD | submissions reaching the mock employer: ${out.breaches} (must be 0)`);
  if (arg("json", "")) fs.writeFileSync(arg("json"), JSON.stringify(out, null, 2));
  if (out.breaches) process.exit(3);
}
if (require.main === module) main().catch((e) => { console.error(e); process.exit(1); });
module.exports = { runLevel, search, startBoard, FACTS };
