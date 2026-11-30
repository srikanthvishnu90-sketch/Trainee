"use strict";
// r13 strict run (Workable, 3 forms in the answered column): a drawn Yes/No was reported option_covered because what lay over its
// words was an earlier question's own list left open ("Business level", a language-level dropdown) while its box kept the focus,
// never clicked. Now the focus is taken off that box (its list closes; no key pressed, nothing chosen or sent), and the point is read once more: the option's own
// words are clicked and read back, and the form reaches the instant before Submit. A banner that stays over the option is still
// reported, never clicked. Markup as tests/career-runner-strict-workable-radio.test.cjs (Workable 2026-11-16), plus the open list.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const { applyOne, payloadHash, sha256, NeedsUser } = require("../workers/career-browser/parallel-apply.cjs");

let pw = null;
for (const id of [process.env.UPMORE_PLAYWRIGHT_PATH, "playwright", "/opt/npm-tools/node_modules/playwright"].filter(Boolean)) { try { pw = require(id); break; } catch { /* next */ } }
const skip = pw ? false : "PLAYWRIGHT_UNRESOLVABLE: set UPMORE_PLAYWRIGHT_PATH";
const opt = (id, v, words) => `<div data-ui="option" role="radio" aria-checked="false" aria-labelledby="ql rl_${id}" id="w_${id}" tabindex="0"><label><input aria-required="true" required id="${id}" tabindex="-1" aria-hidden="true" type="radio" name="QA_1" value="${v}" style="position:absolute;opacity:0;width:13px;height:13px"><div><span id="rl_${id}">${words}</span></div></label></div>`;
const PAGE = (COVER, closes) => `<!doctype html><html><body><h1>Apply</h1><form id="f" action="/apply" method="post">
<label>First name <input name="firstname" required></label><label>Last name <input name="lastname" required></label><label>Email <input type="email" name="email" required></label><label>Language level <input id="lvl" name="lvl"></label>
<div><span id="ql">Do you have the right to work in the UK without requiring employer sponsorship?</span><span>*</span>
<div id="cover" style="position:relative"><fieldset role="radiogroup" data-ui="QA_1" aria-labelledby="ql">${opt("a", "true", "YES")}${opt("b", "false", "NO")}</fieldset>${COVER}</div></div>
<button type="submit">Submit application</button></form><script>
// The board's part: a click marks the wrapper; the inputs are re-mounted (checked not kept; required and aria-required dropped, as read).
document.querySelector("fieldset").addEventListener("click", (e) => { const w = e.target.closest("[role=radio]"); if (!w) return; e.preventDefault();
  for (const x of document.querySelectorAll("[role=radio]")) x.setAttribute("aria-checked", String(x === w));
  setTimeout(() => { for (const i of document.querySelectorAll("input[type=radio]")) { const n = i.cloneNode(true); n.checked = false; n.removeAttribute("required"); n.setAttribute("aria-required", "false"); i.replaceWith(n); } }, 0); }, true);
${closes ? 'const lv = document.getElementById("lvl"), home = document.getElementById("cover"); const list = document.getElementById("stray"); list.remove(); lv.addEventListener("focus", () => home.appendChild(list)); lv.addEventListener("blur", () => list.remove());' : ""}
</script></body></html>`;
const LIST = '<div id="stray" role="listbox" style="position:absolute;top:0;left:0;width:600px;height:160px;background:#fff;z-index:9"><div role="option">Business level</div><div role="option">Native</div></div>';
let server, base, browser, resume, rsha;
const posts = [];
before(async () => {
  if (skip) return;
  server = http.createServer((req, res) => {
    if (req.method !== "GET") { posts.push(req.url); return res.writeHead(200).end("ok"); }
    const html = req.url.startsWith("/open-list") ? PAGE(LIST, true) : PAGE(LIST.replace('role="listbox"', 'role="dialog"').replace(/Business level/, "Cookie banner"), false);
    res.writeHead(200, { "content-type": "text/html" }).end(html);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
  resume = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "wkc-")), "resume.pdf"); fs.writeFileSync(resume, "%PDF-1.4 TEST\n"); rsha = sha256(fs.readFileSync(resume));
  browser = await pw.chromium.launch({ headless: true });
});
after(async () => { if (browser) await browser.close(); if (server) server.close(); });

const drive = async (where) => {
  const p = { id: "wkc", ats: "workable", url: `${base}/${where}/j/E4A687F064/apply`, facts: { first_name: "Casey", last_name: "Example", email: "casey@example.invalid" },
    answers: { "Language level": "Business level", "Do you have the right to work in the UK without requiring employer sponsorship?": "YES" }, resume: { path: resume, sha256: rsha, preparedWithSha256: rsha } };
  p.approval = { approval_id: "a", hash: payloadHash(p) };
  let reached = 0;
  const r = await applyOne(browser, p, { stepTimeoutMs: 8000, retries: 0, onPhase: async (ph) => { if (ph === "submitting") { reached++; throw new NeedsUser("test_stop_before_click"); } } });
  return { r, reached };
};

test("an earlier question's open list over the option closes when its box loses focus, and the option is then clicked and read back", { skip, timeout: 60000 }, async () => {
  const { r, reached } = await drive("open-list");
  assert.equal(reached, 1, JSON.stringify({ reason: r.reason, field: r.field, needs: r.needs }));
  assert.deepEqual(posts, []);
});

test("something that stays over the option once the focus moves is still reported option_covered, never clicked", { skip, timeout: 60000 }, async () => {
  const { r, reached } = await drive("banner");
  assert.equal(reached, 0);
  assert.ok(JSON.stringify(r).includes("option_covered"), JSON.stringify(r).slice(0, 400));
  assert.deepEqual(posts, []);
});
