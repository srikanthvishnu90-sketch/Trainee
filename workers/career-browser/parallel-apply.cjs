"use strict";
// Deterministic browser apply worker (no model calls, no network beyond the page it is given): takes prepared
// application payloads and fills + submits Greenhouse-style and Lever-style forms in a bounded pool of headless
// Chromium contexts, with retries.
//
// Rules it enforces in code (CLAUDE.md, D-007):
//  - exact payload: the job input must carry `approval: { approval_id, hash }`. `hash` must equal the hash of
//    {url, ats, facts, answers, resume.sha256} (computed here, at the start AND again just before the submit click); an
//    absent approval, an empty approval_id or any mismatch refuses the run. NOTE: a hash only proves integrity. This
//    module cannot know whether `approval_id` is a real approval, so the CALLER (the apply-VM worker, #279) MUST verify
//    approval_id against the stored approval record (exists, not revoked/expired, bound to this payload) BEFORE calling.
//  - one resume: the file at resume.path must hash to resume.sha256 and resume.preparedWithSha256 (the file the
//    application was prepared with); it is the only file ever uploaded.
//  - no invented facts: a field is filled only from payload.facts / payload.answers. A required field with no value stops
//    the run as needs_user naming the field. An optional field with no value is left blank.
//  - no bot-check work: a SHOWN check (a reCAPTCHA / hCaptcha / Turnstile widget or challenge frame, or "verify you are
//    human" in the visible text; SHOWN_CHECK below) stops the run as needs_user/bot_check whether or not the page has a
//    form, on load and again right before submit. A captcha script alone (invisible reCAPTCHA) is not a stop.
//    Never solved, never submitted past.
//  - hard denylist: linkedin.com, indeed.com, joinhandshake.com and every subdomain are refused before any navigation,
//    independent of `allowHosts`. Every main-frame navigation (redirects included) and the form action (checked before the
//    submit click) must be on an allowed host too, else the run is refused.
//  - sign-in walls (WO-L): an SSO redirect (to an identity provider, or to a sign-in path), a password field, a
//    create-account or sign-in-to-apply page, on load or after the one "Apply" control is opened, stops the run as
//    needs_user/login_required; a page asking for a code the employer emailed stops it as needs_user/email_code. Nothing
//    is typed into such a page (no field at all, so never a credential), nothing is sent, and the person signs in
//    themselves. The reason words are HANDOFF_REASONS, the same in apply-vm.cjs and scripts/apply.ts.
//  - at most once: a failure BEFORE the submit click is retried (fresh context); once submit is clicked the run is never
//    retried: a missing confirmation is unknown_outcome.
//  - local only by default: only loopback hosts are driven. Real employer hosts need `allowHosts` from the caller
//    (the owner-run approve-first path), and this module never discovers or logs in anywhere.
const fs = require("node:fs");
const { rowsOtherCountry, nationalOnly, resumeSetsOf, fillForm, heldNow, recheckFilled, driftedFills, MARK_SIGNIN, EXTRACT, answerFor, factValue, factsFrom } = require("./ats-fill.cjs");
const { APPLY_TEXT, NEVER_CLICK, OVERLAY_APPLY, CLOSED_MARK, CLOSED_TEXT, applyUrlFor } = require("./apply-entry.cjs");
const { buildHandoff, PERSON_REASONS, pageDigest, unconfirmedDefaults } = require("./handoff.cjs");
const NOT_OFFERED = new Set(["no_matching_option", "ambiguous_option"]);
const crypto = require("node:crypto");

const sha256 = (b) => crypto.createHash("sha256").update(b).digest("hex");
const canonical = (v) => JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x)
  ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x));
function payloadHash(p) {
  return sha256(canonical({ url: p.url, ats: p.ats, facts: p.facts, answers: p.answers || {}, resume: p.resume && p.resume.sha256 }));
}

// The same hosts as apply-vm.cjs REFUSED and apply-scheduler.cjs NEVER_HOSTS (lnkd.in is LinkedIn's link shortener).
const DENY_HOSTS = ["linkedin.com", "lnkd.in", "indeed.com", "joinhandshake.com", "handshake.com"];
// The browser itself cannot resolve a denied host (x-audit, 2026-11-10): every request to one, including a redirect hop
// the route handler never sees (a POST's 303, a hop inside a frame), fails with ERR_NAME_NOT_RESOLVED before it leaves the
// machine. Every runner that launches Chromium for an application launches it with denyLaunchOptions(). A proxy would
// resolve names itself, so the denied hosts also bypass any proxy (a --proxy-server flag, or the https_proxy environment
// Chromium reads on Linux): Chromium resolves them here, and they do not resolve.
const DENY_HOST_RULES = DENY_HOSTS.flatMap((d) => [`MAP ${d} ~NOTFOUND`, `MAP *.${d} ~NOTFOUND`]).join(", ");
const DENY_LAUNCH_ARGS = [`--host-resolver-rules=${DENY_HOST_RULES}`,
  `--proxy-bypass-list=${DENY_HOSTS.flatMap((d) => [d, `*.${d}`]).join(";")}`];
function denyLaunchOptions(o = {}, env = process.env) {
  const base = o.env || env;
  const noProxy = [base.no_proxy || base.NO_PROXY || "", ...DENY_HOSTS, ...DENY_HOSTS.map((d) => `.${d}`)].filter(Boolean).join(",");
  return { ...o, args: [...(o.args || []), ...DENY_LAUNCH_ARGS], env: { ...base, no_proxy: noProxy, NO_PROXY: noProxy } };
}
const LOOPBACK = ["127.0.0.1", "localhost", "::1", "[::1]"];
const normHost = (h) => String(h || "").toLowerCase().replace(/\.+$/, "");
const isDeniedHost = (h) => { const n = normHost(h); return DENY_HOSTS.some((d) => n === d || n.endsWith(`.${d}`)); };
// Verdict for a URL a page is about to load or post to. The denylist always wins over allowHosts.
function urlVerdict(u, allowHosts = []) {
  let url;
  try { url = new URL(u); } catch { return { ok: false, reason: "host_not_allowed", host: String(u).slice(0, 80) }; }
  const host = normHost(url.hostname);
  if (isDeniedHost(host)) return { ok: false, reason: "host_denied", host };
  if (!/^https?:$/.test(url.protocol)) return { ok: false, reason: "host_not_allowed", host: url.protocol };
  if (!LOOPBACK.includes(host) && !allowHosts.map(normHost).includes(host)) return { ok: false, reason: "host_not_allowed", host };
  return { ok: true, host };
}
// WO-M (architect, 2026-11-09): stop only when a check is actually SHOWN, never because a page loads a captcha script. An
// invisible reCAPTCHA / hCaptcha script (Greenhouse, Ashby load one on every form) put the word "captcha" in the page source,
// and the old test (BOT_RE over page.content()) stopped every such form before it was filled. Shown means one of:
//  - an explicit widget the person must complete (.g-recaptcha, .h-captcha, .cf-turnstile, not data-size="invisible");
//  - a challenge frame rendered on the page at a real size (reCAPTCHA anchor/bframe that is not size=invisible, hCaptcha,
//    Cloudflare challenges / Turnstile);
//  - the challenge's words in the text a person sees (innerText, never the source), or a Cloudflare interstitial page.
// Still never solved, never submitted past: a shown check stops the run as needs_user / bot_check.
function SHOWN_CHECK() {
  const vis = (e) => !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length);
  // Shown means a person can see it: at least 60x40 of it on the page (scrolling allowed), and neither it nor any parent hidden, collapsed or
  // transparent. reCAPTCHA keeps its challenge frame (bframe) on every page, hidden and off-screen until it raises one (every
  // Ashby form, strict benchmark run 42707036468).
  const onScreen = (e) => {
    // On the page, not parked above or left of it (a person scrolls down to a check below the fold; never to top:-10000px).
    const r = e.getBoundingClientRect(), top = r.top + scrollY, left = r.left + scrollX;
    const pageW = Math.max(document.documentElement.scrollWidth, innerWidth);
    if (r.width <= 60 || r.height <= 40 || top + r.height <= 0 || left + r.width <= 0 || left >= pageW) return false;
    for (let n = e; n && n.nodeType === 1; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (cs.display === "none" || cs.visibility === "hidden" || cs.visibility === "collapse" || Number(cs.opacity) < 0.05) return false;
    }
    return true;
  };
  const text = ((document.body && document.body.innerText) || "").slice(0, 20000);
  if (/verify\s+(?:that\s+)?you(?:\s+are|['\u2019]re)\s+(?:a\s+)?(?:human|not a robot)|are you a robot|i['\u2019]?m not a robot|complete the (security )?check|press (and|&) hold/i.test(text)) return "text";
  if (/^(just a moment|attention required)/i.test(document.title || "")) return "interstitial";
  // Round 2: a challenge asked as a question (an image of characters to type, "prove you are human"): a check, never a question
  // handed to the person as one of the form's own.
  if (/\b(?:type|enter) the (?:characters|letters|text|code|word)s? (?:shown|you see|displayed|from|in) (?:in |on )?(?:the |this )?(?:image|picture|box)|prove (?:that )?you(?:\s+are|['\u2019]re) (?:a )?human|security question to prove/i.test(text)) return "question";
  const img = [...document.querySelectorAll("img[alt*='captcha' i], img[src*='captcha' i], img[id*='captcha' i], img[class*='captcha' i]")].find(vis);
  if (img) return "question image";
  // A reCAPTCHA or hCaptcha container the page runs invisibly at its own click is not shown either: a hidden *-captcha-response
  // field with a hidden submit button in the same form (every captured Lever form), or the reCAPTCHA badge (Greenhouse, Ashby).
  // The 2026-11-09 benchmark (run 42676274898) saw 0 shown checks on these boards (architect ruling of 2026-10-19).
  const hiddenEl = (b) => !vis(b) || b.hidden || /(^|\s)hidden(\s|$)/.test(b.className || "");
  const runsInvisibly = (e) => {
    if (!e.matches(".g-recaptcha, .h-captcha")) return false;
    // A box the widget has drawn at a real size is shown, whatever else the page runs beside it (a v3 badge, a hidden token field).
    if (onScreen(e)) return false;
    const scope = e.closest("form") || document;
    const token = [...scope.querySelectorAll("[name$='-captcha-response']")].some((t) => t.type === "hidden" || !vis(t));
    const hiddenSubmit = [...scope.querySelectorAll("button[type=submit], input[type=submit]")].some(hiddenEl);
    return (token && hiddenSubmit) || (e.matches(".g-recaptcha") && !!document.querySelector(".grecaptcha-badge"));
  };
  // Round 2: the other providers' own containers, by class, id or data attribute (Friendly Captcha, Arkose / FunCaptcha, GeeTest,
  // DataDome, PerimeterX / HUMAN, AWS WAF, MTCaptcha, Cloudflare Turnstile), shown at a real size.
  const other = [...document.querySelectorAll(".frc-captcha, [data-e2e='enforcement-frame'], #arkose, #FunCaptcha, [id^='funcaptcha' i], [class*='geetest' i], #datadome-captcha, [id^='ddChallenge' i], #px-captcha, [class*='px-captcha' i], awswaf-captcha, #captcha-container.amzn-captcha, .amzn-captcha-modal, .mtcaptcha, [data-captcha-provider]")].find(onScreen);
  if (other) return `widget ${other.tagName.toLowerCase()}${other.id ? "#" + other.id : ""}.${String(other.className || "").slice(0, 40)} ${other.offsetWidth}x${other.offsetHeight}`;
  const widget = [...document.querySelectorAll(".g-recaptcha, .h-captcha, .cf-turnstile, #challenge-form, #cf-challenge-running")]
    .find((e) => (e.getAttribute("data-size") || "").toLowerCase() !== "invisible" && !/invisible/i.test(e.getAttribute("data-badge") || "") && !runsInvisibly(e)
      // A reCAPTCHA or hCaptcha container is shown only once it has drawn its checkbox: an empty 680x0 box (every live Lever
      // form, strict benchmark run 42696835430) is not something a person can see or tick.
      && (!e.matches(".g-recaptcha, .h-captcha") || onScreen(e)));
  const desc = (e) => `${e.tagName.toLowerCase()}${e.id ? "#" + e.id : ""}${[...e.classList].slice(0, 3).map((c) => "." + c).join("")} ${e.offsetWidth}x${e.offsetHeight}${e.getAttribute("data-size") ? " size=" + e.getAttribute("data-size") : ""}${e.children.length ? " children=" + e.children.length : ""}`;
  if (widget) return `widget ${desc(widget)}`;
  const frame = [...document.querySelectorAll("iframe")].find((f) => {
    const src = f.src || "";
    if (!/recaptcha\/(?:api2|enterprise)\/(?:anchor|bframe)|\/recaptcha\/anchor|hcaptcha\.com\/captcha|challenges\.cloudflare\.com|captcha-delivery\.com|arkoselabs\.com|funcaptcha|\/fc\/gc\/|geetest|perimeterx|px-cdn|px-cloud|awswaf|friendlycaptcha|mtcaptcha/i.test(src)
      && !/captcha|verification challenge|security check/i.test(`${f.title || ""} ${f.getAttribute("aria-label") || ""}`)) return false;
    if (/[?&]size=invisible\b/i.test(src)) return false;
    // hCaptcha's enclave frame (hcaptcha-enclave.html, #frame=enclave) is its background scoring frame on every Lever form, never
    // a challenge (strict benchmark run 42707036468); its checkbox and challenge frames are.
    if (/hcaptcha-enclave\.html|[#&]frame=enclave\b/i.test(src)) return false;
    return onScreen(f);
  });
  if (!frame) return null;
  let src = ""; try { const u = new URL(frame.src); src = u.host + u.pathname.slice(0, 50); } catch { /* opaque */ }
  return `frame ${src} ${frame.offsetWidth}x${frame.offsetHeight}`;
}
// The needs_user reasons a sign-in or verification wall gives, in every runner (apply-vm.cjs, scripts/apply.ts).
const HANDOFF_REASONS = ["login_required", "bot_check", "email_code"];
// Identity providers an employer's SSO sends a candidate to. Any host here, or any path that names a sign-in step, is a
// sign-in wall, not just a host the run may not drive.
const IDP_HOSTS = ["accounts.google.com", "login.microsoftonline.com", "login.live.com", "login.windows.net", "appleid.apple.com"];
const IDP_SUFFIXES = ["okta.com", "oktapreview.com", "okta-emea.com", "auth0.com", "onelogin.com", "pingone.com", "pingidentity.com", "duosecurity.com", "b2clogin.com", "jumpcloud.com"];
const SIGNIN_PATH = /\/(?:login|log-in|signin|sign-in|sso|saml2?|oauth2?|openid|oidc|authorize)(?:[/?#.;]|$)/i;
// Is this blocked navigation an SSO sign-in? Never for a denied host (LinkedIn's sign-in stays refused, not handed over).
function ssoSignIn(u) {
  let url;
  try { url = new URL(u); } catch { return false; }
  const host = normHost(url.hostname);
  if (isDeniedHost(host)) return false;
  if (IDP_HOSTS.includes(host) || IDP_SUFFIXES.some((d) => host === d || host.endsWith(`.${d}`))) return true;
  return SIGNIN_PATH.test(url.pathname);
}
// What kind of wall the page in front of the run is, or null. Read only: nothing on the page is touched.
// A password field anywhere is a wall (as before WO-L). A create-account or sign-in page counts only when the page has no
// file upload (an application form always asks for the resume), so a form that merely mentions an account is not one.
async function signInWall(page) {
  if (await page.$('input[type="password"]')) return "password";
  return page.evaluate(() => {
    const seen = (e) => !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length);
    const text = ((document.body && document.body.innerText) || "").replace(/\s+/g, " ");
    const inputs = [...document.querySelectorAll("input")].filter((i) => seen(i) && !["hidden", "submit", "button"].includes(i.type));
    const named = (i) => `${i.name} ${i.id} ${i.autocomplete} ${i.getAttribute("aria-label") || ""} ${i.placeholder || ""}`;
    const codeBox = inputs.some((i) => i.autocomplete === "one-time-code" || /code|otp|one.?time|passcode/i.test(named(i)));
    if (codeBox && /\b(?:enter|type)\b.{0,40}\bcode\b|\bcode (?:we|that we) (?:sent|emailed)|\b(?:sent|emailed) (?:you )?(?:a|an) (?:\d[- ]digit |verification |security |one-time )?(?:code|passcode)/i.test(text)) return "email_code";
    if (document.querySelector('input[type="file"]')) return null;
    const emailBox = inputs.some((i) => i.type === "email" || /e-?mail/i.test(named(i)));
    if (emailBox && /\bcreate (?:an |your )?(?:candidate )?account\b|\bsign up to apply\b|\bregister to apply\b/i.test(text)) return "create_account";
    if (/\b(?:sign|log) ?in to (?:apply|continue)\b|\bplease (?:sign|log) ?in\b|\bsign in with (?:your )?(?:sso|company|work|google|microsoft)/i.test(text)) return "sign_in";
    return null;
  });
}
async function stopAtWall(page, url) {
  const w = await signInWall(page);
  if (w) throw new NeedsUser(w === "email_code" ? "email_code" : "login_required", url, w);
}
// The one "Apply" control on a job page that has no form yet: opened (never a control inside a form, never a new tab), so
// the wall or the form behind it can be read. Opening it sends nothing; the same host rules guard where it leads.
// A field of an application: inside a form, or (a board without a <form>, Ashby) the resume upload or an email box on the page.
const FIELD_SEL = "form input, form select, form textarea, input[type=file], input[type=email]";
async function openApply(page, timeout) {
  // Job pages repeat their Apply control (top and bottom of the posting): several controls are one control when they all lead
  // to the same address. Controls that lead to different places, or buttons with no address, stay ambiguous unless there is one.
  const h = (await page.evaluateHandle(([at, nc, overlay]) => {
    const re = new RegExp(at, "i"), never = new RegExp(nc, "i");
    // Round 2: a control that mentions LinkedIn or Indeed anywhere (words, accessible name, title, address, data attributes, an
    // image's alt), or leads to either, is never opened.
    const dec = (t) => [...String(t || "").matchAll(/atob\(\s*['"]([A-Za-z0-9+/=]+)['"]\s*\)/g)].map((m) => { try { return atob(m[1]); } catch { return ""; } }).join(" ");
    const li = (e) => /linkedin|lnkd\.in|indeed/i.test([e.innerText, e.getAttribute("aria-label"), e.getAttribute("title"), e.getAttribute("href"), e.href, e.getAttribute("formaction"), e.getAttribute("onclick"), dec(e.getAttribute("onclick")), String(e.getAttribute("onclick") || "").replace(/['"`+,\s]|\.join\(\)/g, ""), String(e.className || ""),
      ...[...e.attributes].filter((a) => a.name.startsWith("data-")).map((a) => `${a.name}=${a.value}`), ...[...e.querySelectorAll("img, svg")].map((i) => `${i.getAttribute("alt") || ""} ${i.getAttribute("aria-label") || ""} ${i.getAttribute("src") || ""}`)].join(" "));
    // Teamtailor's Apply control by its declared action (apply-entry.cjs OVERLAY_APPLY), outside every form, not a submit: the first
    // visible one (the board draws it twice, in the page and as a bar fixed to the bottom).
    const ov = [...document.querySelectorAll(overlay)].find((e) => !e.closest("form") && (e.offsetWidth || e.offsetHeight) && (e.getAttribute("type") || "").toLowerCase() !== "submit" && !li(e));
    if (ov) return ov;
    const c = [...document.querySelectorAll("a, button, [role=button]")].filter((e) => {
      const t = (e.innerText || e.getAttribute("aria-label") || "").trim();
      return !e.closest("form") && (e.offsetWidth || e.offsetHeight) && re.test(t) && !never.test(t) && !li(e) && !e.disabled;
    });
    if (!c.length) return null;
    // Repeats of one control: every link goes to the same address and every button carries a link's words (Personio), or
    // there are no links and every button says the same thing (BambooHR). Anything else is ambiguous and is not clicked.
    const words = (e) => (e.innerText || e.getAttribute("aria-label") || "").trim().toLowerCase();
    const links = c.filter((e) => e.tagName === "A" && e.href), buttons = c.filter((e) => !(e.tagName === "A" && e.href));
    let pick = null;
    if (links.length) {
      const hrefs = new Set(links.map((e) => e.href)), lw = new Set(links.map(words));
      if (hrefs.size === 1 && buttons.every((b) => lw.has(words(b)))) pick = links[0];
    } else if (new Set(buttons.map(words)).size === 1) pick = buttons[0];
    if (!pick) return null;
    pick.removeAttribute("target");
    return pick;
  }, [APPLY_TEXT.source, NEVER_CLICK.source, OVERLAY_APPLY])).asElement();
  if (!h) return false;
  await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded", timeout }).catch(() => null), h.click()]);
  // A board that renders its form in place (no navigation) gets a moment to draw it.
  await page.waitForSelector(FIELD_SEL, { timeout: Math.min(timeout, 8000) }).catch(() => null);
  return true;
}
// D-072 (item 4): a shown check that sits INSIDE the application form (BambooHR draws a reCAPTCHA checkbox above its Submit on every
// form, strict benchmark run 43192269304: 76 of 80 postings) is a wall at the end of the form, not at its door: everything else
// is filled and read back first, and the run stops at the check, untouched, as needs_user / bot_check with wall check_in_form.
// A check over the whole page (a Cloudflare or DataDome challenge, an interstitial, a check outside any form) still stops the
// run on load, before anything is typed. Read only: the check is never clicked, typed into or scored.
function CHECK_IN_FORM() {
  const sel = ".g-recaptcha, .h-captcha, .cf-turnstile, iframe[src*='recaptcha/api2/anchor'], iframe[src*='recaptcha/enterprise/anchor'], iframe[src*='hcaptcha.com/captcha'], iframe[src*='challenges.cloudflare.com'], "
    + ".frc-captcha, [data-e2e='enforcement-frame'], #arkose, [class*='geetest' i], #px-captcha, awswaf-captcha, .mtcaptcha, iframe[title*='captcha' i], iframe[title*='challenge' i], iframe[src*='arkoselabs'], iframe[src*='/fc/gc/'], img[alt*='captcha' i], img[src*='captcha' i]";
  if (/^(just a moment|attention required)/i.test(document.title || "")) return false;
  const checks = [...document.querySelectorAll(sel)].filter((e) => e.offsetWidth > 60 && e.offsetHeight > 40);
  if (!checks.length) return false;
  return checks.every((e) => {
    const f = e.closest("form");
    if (!f || f.hasAttribute("data-upmore-signin")) return false;
    const fields = [...f.querySelectorAll("input, select, textarea")].filter((i) => !["hidden", "submit", "button"].includes(i.type) && !/captcha/i.test(i.name || ""));
    // A whole-page challenge covers the page; an in-form check is a small box among the form's own questions.
    return fields.length >= 3 && e.offsetWidth < innerWidth * 0.8 && e.offsetHeight < 200;
  });
}
// D-072: the posting's own page says it is gone (Greenhouse ?error=true, Workable ?not_found=true, BambooHR / Breezy sending the
// posting's link back to the job list). Named posting_closed, the real reason, instead of "no application form found".
function closedAfterLoad(asked, landed) {
  let a, b;
  try { a = new URL(asked); b = new URL(landed); } catch { return false; }
  return /[?&](?:error|not_found)=true\b/.test(b.search) && !/[?&](?:error|not_found)=true\b/.test(a.search);
}
// Review of #797: the posting's link sent to the same host's front page or job list (BambooHR, Breezy) says the link moved, not
// that the posting is closed (a renamed slug, a board that routes through its list). Closed only when that page says so
// (closedOnPage); otherwise the run stops as posting_not_confirmed_closed: nothing on a job list is this posting's form.
function sentToJobList(asked, landed) {
  let a, b;
  try { a = new URL(asked); b = new URL(landed); } catch { return false; }
  return b.host === a.host && a.pathname.replace(/\/+$/, "").length > 1 && a.pathname.replace(/\/+$/, "") !== b.pathname.replace(/\/+$/, "")
    && /^\/(?:careers|jobs)?\/?$/.test(b.pathname);
}
// Review of #797: a shown check is remembered for the whole run. `seen` is the in-form check an earlier gate noted, `shown` what is
// on the page now, `inForm` whether that is inside the application form. On the way in ("enter") an in-form check is noted and the
// step is filled first; any other shown check stops the run. Before the step form's Continue ("continue") and before Submit
// ("submit") a check shown now OR seen on any earlier step stops the run: a step that hides its check has not passed it. The stop
// is the hand-off to the person (needs_user / bot_check); the check is never clicked, typed into or scored.
function checkGate(seen, shown, inForm, phase) {
  if (phase === "enter") {
    if (!shown) return { seen: seen || null, stop: null };
    if (inForm) return { seen: seen || shown, stop: null };
    return { seen: seen || null, stop: { wall: seen ? "check_in_form" : null, detail: shown } };
  }
  if (!shown && !seen) return { seen: null, stop: null };
  return { seen: seen || shown, stop: { wall: seen || inForm ? "check_in_form" : null, detail: shown || seen } };
}
// Review of #797: which form is the application and which control is its Submit, decided here on what the page-side reader (SNAP)
// saw, so the rule is one tested function. The words are the boards' own (D-072 round 2: Recruitee's "Sūtīt", "Wyślij").
//  - An application form has a file upload (the resume), or two or more questions of which one is more than an email box, a
//    tick box or a search box (a name, a phone, a question of the employer's); a newsletter, job-alert or search box is not
//    one, and neither its fields nor its button are ever used.
//  - The Submit is a control OF that form: inside it, or tied to it by its own form attribute. A control outside every form is never
//    a form's Submit. When an application form has no Submit of its own and the page shows a Submit-worded control outside it, the
//    run is refused before anything is filled (submit_not_tied_to_form); `opener` says every such control is in the Apply words
//    (apply-entry.cjs), so it may be opened once, as a job page's Apply control always was, and the page read again.
//  - A board with no <form> at all (Ashby): the page is the form when its own fields are an application's and it has exactly one
//    visible Submit-worded control.
const SUBMIT_WORD = /^\s*(submit|send|apply)( (my|your))?( application| now)?\s*$|^\s*(complete application|finish|finish application)\s*$|^\s*(bewerbung )?(absenden|senden|abschicken)\s*$|^\s*(sollicitatie )?(versturen|verzenden|verstuur|indienen)\s*$|^\s*(envoyer|enviar|verzenden|skicka|sende|send inn|send s[øo]knad|send ans[øo]gning|indsend|l[äa]het[äa]|wy[śs]lij|s[ūu]t[īi]t|si[ųu]sti|saada|odeslat|odosla[ťt]|invia|inviare|trimite|g[öo]nder|k[üu]ld[ée]s|po[šs]alji|po[šs]lji|изпрати|отправить|надіслати|αποστολή|υποβολή)( .{0,24})?$/i;
const NEXT_WORD = /^\s*(continue|next|next step|review|review application|review your application|weiter|suivant|siguiente|volgende|avanti|pr[oó]ximo)\s*[›»>→]?\s*$/i;
const PLAIN_SUBMIT = /^\s*(submit|send|apply)( (my|your))?( application| now)?\s*$/i;
// Round 2 (review of #818): a wrong click on an employer's site cannot be undone, so every control the engine presses is pressed
// on positive evidence, never because it is "the only button".
//  - controlLabel: a control is a Submit (or a Continue) only when its visible words are on the list (SUBMIT_WORD / NEXT_WORD), no
//    word of SUBMIT_DENY is in its words or its accessible name, and the two do not disagree (one on the list, the other not, or
//    no visible words at all behind an accessible name: "conflict", which refuses the form as ambiguous_submit).
//  - LinkedIn and Indeed (the rule that never moves): a control or link that mentions either, in its words, accessible name,
//    title, address, form address, data attributes or an image's alt (SNAP's `blob`), is never pressed, as a Submit or as an opener.
const SUBMIT_DENY = /\b(withdraw|delete|remove|cancel|save|draft|later|sign ?in|log ?in|create (an |your )?account|register|subscribe|google|facebook|apple|sso|easy apply|refer|share|back|previous|reset|clear|upload)\b|linkedin|indeed/i;
const LI_INDEED = /linkedin|lnkd\.in|indeed/i;
const labelNorm = (x) => String(x || "").toLowerCase().replace(/[\s ]+/g, " ").replace(/^[\s!.»>→›]+|[\s!.»>→›]+$/g, "");
function controlLabel(c, list = SUBMIT_WORD) {
  if (c.disabled || LI_INDEED.test(c.blob || "")) return "no";
  // Round 3: a glyph ("✈", "→") is no words; a control that shows only an icon is named by its accessible name alone; an accessible
  // name that only adds "form" or "button" to the same words agrees with them.
  const raw = labelNorm(c.text), text = /[\p{L}\p{N}]/u.test(raw) ? raw : "", name = labelNorm(c.aria), ok = (x) => list.test(x) && !SUBMIT_DENY.test(x);
  // An icon-only control is taken by its accessible name only when it also declares itself the form's Submit (type=submit, or a
  // <button> with no type): an icon button of type=button named "Submit application" may be anything (a trash can).
  if (!text) return name && (ok(name) || ok(name.replace(/\s+(form|button)$/, ""))) ? (c.icon && ((c.tag === "BUTTON" && (c.type === "submit" || c.type === "")) || (c.tag === "INPUT" && c.type === "submit")) ? "yes" : "conflict") : "no";
  if (SUBMIT_DENY.test(text) || (name && SUBMIT_DENY.test(name))) return ok(text) || (name && list.test(name)) ? "conflict" : "no";
  const nameOk = !!name && (ok(name) || ok(name.replace(/\s+(form|button)$/, "")));
  if (name && name !== text && ok(text) !== nameOk) return "conflict";
  return ok(text) ? "yes" : "no";
}
//  - isApplicationForm: a form may be given the person's data only on positive evidence that it is the application: a resume / CV
//    upload, or a name question AND an email question AND one more application question (phone, cover letter, work
//    authorisation, experience, ...). And never against contrary evidence: a password box, or the words of a contact, demo,
//    newsletter, talent-community, job-alert, search, sign-in, returning-candidate, refer-a-friend or feedback form in its
//    headings, buttons, address (`head`) or its labels and placeholders (`labels`).
const NOT_APP_HEAD = /contact us|talk to sales|(request|book|get) a demo|newsletter|subscribe|talent (community|network|pool)|job alerts?|returning candidate|already have an account|refer a (friend|colleague|candidate)|\brefer\b|feedback|was this (page )?helpful|\bsign ?in\b|\blog ?in\b|\blogin\b|find jobs|search jobs|job search/i;
const NOT_APP_LABEL = /contact us|(request|book|get) a demo|returning candidate|refer a (friend|colleague)|keyword|search (jobs|roles|positions|openings)/i;
// A field's own name or label that says what the form is for (a newsletter's email box, a site search).
const NOT_APP_FIELD = /newsletter|subscri|job.?alert|talent.?(community|network|pool)|search.?(jobs|query|term|keyword)|^\s*keyword\b/i;
const Q_NAME = /(?<!user|company|file)[ _-]?name\b|vorname|nachname|pr[ée]nom|\bnom\b|nombre|apellido|naam|navn|namn|nimi|imi[eę]|nazwisko|vardas|v[āa]rds|jm[ée]no|cognome/i;
const Q_RESUME = /resume|r[ée]sum[ée]|\bcv\b|curriculum|lebenslauf|vita\b/i;
const Q_MORE = /phone|telefon|mobile|\btel\b|cover|anschreiben|motivation|authori[sz]|sponsor|visa|right to work|experience|erfahrung|linkedin|portfolio|website|salary|notice period|start date|location|city/i;
// `own`: what the form's own Submit adds (pickControls): 1 when it passes controlLabel, 2 when its words also name the application
// ("Submit application", "Apply now", "Bewerbung absenden"). The coordinator's rule asks for name AND email AND one more
// application question; the repo's own recorded forms include boards whose first step asks only name and email (Personio,
// Recruitee, Teamtailor) and forms with an email and the employer's questions under "Submit application", so the form's own
// Submit stands in for the third question (own 1 beside a name and an email; own 2 beside an email). STRICT_EVIDENCE = true
// drops that and holds the rule to the letter.
const STRICT_EVIDENCE = false;
const NAMES_APPLICATION = /appl|bewerb|sollicit|candidat|postul|ans[öo]k|s[øo]k|hakemu/i;
function isApplicationForm(form = [], own = 0) {
  const f = Array.isArray(form) ? { fields: form } : form, fields = f.fields || [];
  if (f.password || fields.some((x) => x.type === "password") || NOT_APP_HEAD.test(`${f.head || ""} ${f.action || ""}`) || NOT_APP_LABEL.test(f.labels || "") || fields.some((x) => !["checkbox", "radio"].includes(x.type) && NOT_APP_FIELD.test(x.hint || ""))) return false;
  const files = fields.filter((x) => x.type === "file"), has = (re) => fields.some((x) => re.test(x.hint || ""));
  if (files.some((x) => Q_RESUME.test(x.hint || "")) || files.length === 1) return true;
  const email = fields.some((x) => x.type === "email" || /e-?mail/i.test(x.hint || "")), more = files.length > 0 || fields.some((x) => x.type === "tel") || has(Q_MORE);
  if (STRICT_EVIDENCE) return has(Q_NAME) && email && more;
  return email && ((has(Q_NAME) && (more || own >= 1)) || (own >= 2 && fields.length >= 2));
}
// Boards whose own Submit is disabled until their required questions are answered, read from a capture (Personio, 2026-11-16:
// tests/fixtures/runner-strict/personio-adragos-2840187.html).
const DISABLED_UNTIL_VALID = new Set(["personio"]);
function pickControls(snap) {
  const none = { form: null, submit: null, next: null, refuse: null };
  const ctl = (snap.controls || []).filter((c) => !c.signin);
  const forms = (snap.forms || []).map((f, i) => ({ ...f, i })).filter((f) => f.hasControl && !f.signin);
  // The application lives in a frame of this page (an ATS's embedded form): no form of the parent page is the application.
  if (snap.frameApp) return { ...none, refuse: "application_in_frame" };
  // `was`: this run already took the form as the application (a board that swaps the upload's input for a chip once the resume is set).
  // A form's own Submit that the page keeps disabled until its required questions are answered (Personio's "Bewerbung senden",
  // strict run of 2026-11-16: 19 of 20 Personio postings read as "no form" once a disabled control stopped counting) is still that
  // form's Submit for finding the form: the pick says `disabled`, and the control is pressed only once the page has enabled it
  // (attempt: submit_disabled otherwise). A disabled control is never pressed and never opened.
  // Only on a board whose recorded behaviour is exactly that (DISABLED_UNTIL_VALID): anywhere else a disabled Submit stays no Submit
  // and nothing is typed (round 2, review of #818: tests/career-engine-round2-targeting-browser.test.cjs "disabled").
  const asEnabled = (c) => (c.disabled && snap.waitsForValid ? { ...c, disabled: false } : c);
  const ownSubmit = (f) => Math.max(0, ...ctl.filter((c) => c.form === f.i && controlLabel(asEnabled(c)) === "yes").map((c) => (NAMES_APPLICATION.test(c.text) ? 2 : 1)));
  const apps = forms.filter((f) => f.was || isApplicationForm(f, ownSubmit(f)));
  const chose = (f, c) => ({ ...none, form: f.i, submit: c.c, ...(c.disabled ? { disabled: true } : {}) });
  for (const f of apps) {
    const own = ctl.filter((c) => c.form === f.i && c.vis), labels = own.map((c) => controlLabel(asEnabled(c))), cands = own.filter((c, i) => labels[i] === "yes");
    if (labels.includes("conflict")) return { ...none, refuse: "ambiguous_submit" };
    if (cands.length === 1) return chose(f, cands[0]);
    // Two or more Submit-worded controls in one form: only when exactly one is the form's declared Submit and it is the last of them.
    const declared = cands.filter((c) => c.type === "submit" && (c.tag === "BUTTON" || c.tag === "INPUT"));
    if (cands.length > 1) { if (declared.length === 1 && declared[0] === cands[cands.length - 1]) return chose(f, declared[0]); return { ...none, refuse: "ambiguous_submit" }; }
  }
  // A form shown in steps (Breezy): one visible "Continue" (not a submit, so pressing it posts nothing) with the form's Submit
  // drawn but hidden until the last step. Two such controls, a submit-typed one, or no hidden Submit beside it: not a step form.
  for (const f of apps) {
    const mine = ctl.filter((c) => c.form === f.i && c.inside), nexts = mine.filter((c) => c.vis && controlLabel(c, NEXT_WORD) === "yes");
    const hiddenSubmit = mine.some((c) => !c.vis && (c.tag === "BUTTON" || c.tag === "INPUT") && PLAIN_SUBMIT.test(c.text) && !LI_INDEED.test(c.blob || ""));
    if (nexts.length === 1 && hiddenSubmit && nexts[0].type !== "submit" && (nexts[0].tag !== "BUTTON" || nexts[0].type === "button")) return { ...none, form: f.i, next: nexts[0].c };
  }
  const loose = ctl.filter((c) => c.vis && c.form < 0 && SUBMIT_WORD.test(c.text));
  if (!forms.length) { const yes = ctl.filter((c) => c.vis && c.form < 0 && controlLabel(c) === "yes"); return isApplicationForm({ fields: snap.loose, head: snap.head }) && loose.length === 1 && yes.length === 1 ? { ...none, form: -1, submit: yes[0].c } : none; }
  // The one exception (BambooHR, D-072: its Submit is drawn just outside its one form): outsideSubmitOf, every condition or none.
  const tied = outsideSubmitOf(snap, forms, ctl);
  if (tied) return { ...none, form: tied.form, submit: tied.submit, outside: true };
  // An outside control in the Apply words is opened (once) only when it is a link of the page; a button beside an application
  // form that is already there is never pressed.
  // (Any form that asks more than an email counts here, so the refusal names the real reason; nothing is filled either way.)
  const near = forms.filter((f) => apps.includes(f) || (f.fields || []).some((x) => x.type === "file") || ((f.fields || []).length >= 2 && f.fields.some((x) => !["email", "checkbox", "search"].includes(x.type))));
  if (near.length && loose.length) return { ...none, refuse: "submit_not_tied_to_form", opener: loose.every((c) => (c.link || c.tag === "A") && APPLY_TEXT.test(c.text) && !NEVER_CLICK.test(c.text) && !LI_INDEED.test(c.blob || "")) };
  return none;
}
// Review of #797, follow-up: a Submit drawn outside the form is that form's Submit only when ALL of this holds; anything else stays
// submit_not_tied_to_form. (1) The page, every frame counted, has exactly one form. (2) That form is an application by its own
// fields: a name or email question AND a resume upload or two or more application questions. (3) The page shows exactly one
// submit-like control outside the form and none inside it. (4) That control is not a link (no href, not role=link) and says
// Submit, Submit application, Apply or Send application. (5) It sits in the form's own container, or directly after the form in
// the page's order, with no other form-like region (a search, newsletter or sign-in box: any field outside the form) between.
const OUTSIDE_LABEL = /^\s*(submit|submit application|apply|send application)\s*$/i;
function outsideSubmitOf(snap, forms, ctl) {
  if ((snap.forms || []).length !== 1 || (snap.otherFrameForms || 0) !== 0 || forms.length !== 1) return null;
  const f = forms[0], fields = f.fields || [];
  const who = fields.some((x) => x.type === "email" || /(?<!user)name|e-?mail/i.test(x.hint || ""));
  const questions = fields.filter((x) => !["email", "checkbox", "search"].includes(x.type)).length;
  if (!who || !(fields.some((x) => x.type === "file") || questions >= 2) || (!f.was && !isApplicationForm({ ...f, fields: [...fields, { type: "tel", hint: "" }] }))) return null;
  const like = (c) => c.vis && (SUBMIT_WORD.test(c.text) || (c.tag === "BUTTON" && (c.type === "submit" || c.type === "")) || (c.tag === "INPUT" && c.type === "submit"));
  const out = ctl.filter((c) => c.form < 0 && like(c));
  if (out.length !== 1 || ctl.some((c) => c.form === f.i && like(c))) return null;
  const b = out[0];
  if (b.link || !OUTSIDE_LABEL.test(b.text) || controlLabel(b) !== "yes" || b.gap !== 0 || !(b.sameBox || b.follows)) return null;
  return { form: f.i, submit: b.c };
}
// Page side: every form (its questions as { type, hint }, shadow roots included), the fields outside every form, and every control
// a person could press, numbered (data-upmore-c) so the one Node picks can be marked. Read only but for that number.
function SNAP() {
  const vis = (e) => !!(e.offsetWidth || e.offsetHeight) && getComputedStyle(e).visibility !== "hidden";
  const squash = (x) => String(x || "").replace(/\s+/g, " ").trim();
  const deep = (root, sel) => { const out = []; const walk = (n) => { for (const c of n.children) { if (c.matches(sel)) out.push(c); if (c.shadowRoot) walk(c.shadowRoot); walk(c); } }; walk(root); return out; };
  const isField = (i) => !["hidden", "submit", "button", "image", "reset"].includes(i.type);
  const field = (i) => ({ type: i.type || "", hint: squash(`${(i.labels && i.labels[0] && i.labels[0].innerText) || ""} ${i.getAttribute("aria-label") || ""} ${i.placeholder || ""} ${i.name || ""} ${i.id || ""} ${i.autocomplete || ""}`).slice(0, 240) });
  const forms = [...document.querySelectorAll("form")];
  // What a control says to a person (text), to assistive technology (aria: aria-label, aria-labelledby, title), and everything it
  // carries that can name where it leads (blob: both, its address, its form's address, its data attributes, its images' alt).
  const aria = (b) => squash(b.getAttribute("aria-label") || (b.getAttribute("aria-labelledby") || "").split(/\s+/).map((id) => (document.getElementById(id) || {}).innerText || "").join(" ") || b.getAttribute("title") || "");
  // Round 3: its click handler's text too, and any atob('...') literal in it decoded (an encoded LinkedIn address).
  const decoded = (t) => [...String(t || "").matchAll(/atob\(\s*['"]([A-Za-z0-9+/=]+)['"]\s*\)/g)].map((m) => { try { return atob(m[1]); } catch { return ""; } }).join(" ");
  const blob = (b) => squash([b.innerText || b.value, aria(b), b.getAttribute("href"), b.getAttribute("formaction"), b.getAttribute("onclick"), decoded(b.getAttribute("onclick")), String(b.getAttribute("onclick") || "").replace(/['"`+,\s]|\.join\(\)/g, ""), b.className && String(b.className), b.name, b.id,
    ...[...b.attributes].filter((a) => a.name.startsWith("data-") && !a.name.startsWith("data-upmore")).map((a) => `${a.name}=${a.value}`), ...[...b.querySelectorAll("img, svg")].map((i) => `${i.getAttribute("alt") || ""} ${i.getAttribute("aria-label") || ""} ${i.getAttribute("src") || ""}`)].join(" ")).slice(0, 600);
  // A form's own words: its headings, legends and buttons and the heading just before it (head); its labels and placeholders (labels).
  const head = (f) => { let h = ""; for (let p = f.previousElementSibling, i = 0; p && i < 2; p = p.previousElementSibling, i++) if (/^H[1-6]$/.test(p.tagName)) { h = p.innerText; break; }
    return squash([h, f.id, f.getAttribute("name"), f.getAttribute("role"), f.getAttribute("aria-label"), ...[...f.querySelectorAll("h1, h2, h3, h4, h5, h6, legend, button:not([type]), button[type=submit], input[type=submit]")].map((e) => e.innerText || e.value)
      // A third party's own button inside the application ("Apply with LinkedIn", "Sign in with Google") says nothing of the form.
      .filter((t) => !/linkedin|indeed|google|facebook|apple|github|microsoft|autofill|auto-fill/i.test(t || ""))].join(" | ")).slice(0, 800); };
  const labels = (f) => squash([...f.querySelectorAll("label, [placeholder]")].map((e) => (e.tagName === "LABEL" ? e.innerText : e.getAttribute("placeholder"))).join(" | ")).slice(0, 1500);
  const controls = [...document.querySelectorAll("button, [role=button], input[type=button], input[type=submit]")].map((b, c) => {
    b.setAttribute("data-upmore-c", String(c));
    const f = b.form || b.closest("form"), one = forms.length === 1 ? forms[0] : null;
    // Where an outside control sits against the page's one form (outsideSubmitOf): after it in the page's order, in its container,
    // and how many fields outside the form lie between the two (or share that container).
    const follows = !f && !!one && !!(one.compareDocumentPosition(b) & 4), sameBox = !f && !!one && one.parentElement !== document.body && one.parentElement.contains(b);
    const gap = f || !one ? 0 : deep(document.body, "input, select, textarea, [role=search], [contenteditable=true], [contenteditable='']").filter((i) => i.type !== "hidden" && !one.contains(i)
      && ((sameBox && one.parentElement.contains(i)) || (follows && (one.compareDocumentPosition(i) & 4) && (i.compareDocumentPosition(b) & 4)))).length;
    return { c, aria: aria(b), blob: blob(b), icon: !/[\p{L}\p{N}]/u.test(b.innerText || b.value || "") && !!b.querySelector("svg, img, i, [class*='icon' i]") || (!/[\p{L}\p{N}]/u.test(b.innerText || "") && /\S/.test(b.innerText || "")), disabled: !!b.disabled || b.getAttribute("aria-disabled") === "true", follows, sameBox, gap, link: b.tagName === "A" || b.hasAttribute("href") || b.getAttribute("role") === "link", form: f ? forms.indexOf(f) : -1, inside: !!b.closest("form"), vis: vis(b), text: squash(b.innerText || b.value).slice(0, 120), tag: b.tagName, type: (b.getAttribute("type") || "").toLowerCase(), signin: !!b.closest("[data-upmore-signin]") };
  });
  return { controls, head: squash([...document.querySelectorAll("h1, h2, h3")].map((e) => e.innerText).join(" | ")).slice(0, 400), forms: forms.map((f) => ({ head: head(f), labels: labels(f), action: f.getAttribute("action") || "", password: !!f.querySelector("input[type=password]"), signin: f.hasAttribute("data-upmore-signin"), was: f.hasAttribute("data-upmore-app-seen"), hasControl: !!f.querySelector("input, select, textarea"), fields: deep(f, "input, select, textarea").filter(isField).map(field) })),
    loose: deep(document.body, "input, select, textarea").filter((i) => isField(i) && !i.closest("form") && !i.closest("[data-upmore-signin]")).map(field) };
}
// Page side: mark what pickControls chose: the application form (data-upmore-app: the one form ats-fill reads and fills), its
// Submit (data-upmore-submit) or its one Continue (data-upmore-next). Every older mark is cleared first.
function MARK(pick) {
  for (const a of ["data-upmore-submit", "data-upmore-next", "data-upmore-app"]) for (const e of document.querySelectorAll(`[${a}]`)) e.removeAttribute(a);
  const f = pick.form >= 0 ? document.querySelectorAll("form")[pick.form] : null;
  if (f) { f.setAttribute("data-upmore-app", "1"); f.setAttribute("data-upmore-app-seen", "1"); }
  for (const [k, a] of [["submit", "data-upmore-submit"], ["next", "data-upmore-next"]]) { const e = pick[k] === null || pick[k] === undefined ? null : document.querySelector(`[data-upmore-c="${pick[k]}"]`); if (e) e.setAttribute(a, "1"); }
}
// The last look before the click: the control about to be pressed belongs to the form that was filled, and every filled question
// is in that form. `t` is read from the page (attempt): formless (no form was marked), anyForm, sameForm, filledOutside.
// `outside`: pickControls took the control by the one narrow exception (outsideSubmitOf); it must still belong to no form.
const CAPTCHA_QUESTION = /captcha|characters (?:shown|you see|displayed|in the image)|(?:text|code|letters) (?:shown |you see )?in the (?:image|picture)|prove (?:that )?you(?:'re| are) (?:a )?human|not a robot/i;
// Round 2 (review of #818): the in-page guard, armed as the last step before the click. FORM_SNAP is what the application form
// would send (its FormData, an upload by its name and size, opaque tokens left out) at the last look; GUARD compares the form with
// it now (a difference refuses before the click) and again at the instant it is sent: on the Submit control's click (capture, before
// the page's own click handlers) and on the form's submit (bubbling to window, after the page's own submit handlers). A difference
// there stops the browser from sending it (preventDefault) and leaves a flag; when the page's own script had already taken the
// submission (it prevented the default to send it itself), the flag says late: it may have been sent. Read after the click by
// guardVerdict. A board with no <form> has nothing to snapshot and no guard.
function FORM_SNAP(opaque) {
  const f = document.querySelector("form[data-upmore-app]");
  if (!f) return null;
  const tok = new RegExp(opaque, "i"), rows = [], dom = [];
  const val = (v) => (typeof v === "string" ? v.replace(/\r\n/g, "\n") : `file:${v.name}:${v.size}`);
  for (const [k, v] of new FormData(f)) if (!tok.test(k)) rows.push([k, val(v)]);
  // What the form's own controls hold, as the browser would list them, with no page script in between (a formdata handler can add
  // or change entries of a FormData, never of this list).
  for (const e of f.elements) {
    if (!e.name || e.disabled || ["submit", "button", "reset", "image"].includes(e.type) || e.tagName === "BUTTON" || e.tagName === "FIELDSET" || e.tagName === "OUTPUT" || tok.test(e.name)) continue;
    if ((e.type === "checkbox" || e.type === "radio") && !e.checked) continue;
    if (e.tagName === "SELECT") { for (const o of e.selectedOptions) dom.push([e.name, o.value]); continue; }
    if (e.type === "file") { if (e.files.length) for (const x of e.files) dom.push([e.name, val(x)]); else dom.push([e.name, "file::0"]); continue; }
    dom.push([e.name, (e.type === "checkbox" || e.type === "radio") ? e.value || "on" : String(e.value).replace(/\r\n/g, "\n")]);
  }
  return JSON.stringify({ rows, dom });
}
// The guard (armed as the last step before the click): the form compared with the last look now, on the Submit control's click
// (capture), and on the form's submit (bubbling to window, after the page's own handlers); and every request the page's own script
// sends while it is armed (fetch, XMLHttpRequest) with a form or JSON body is compared too: one that adds or changes an answer is
// never sent (its fetch is rejected), and the guard's flag says so.
function GUARD([want, opaque, rules]) {
  const f = document.querySelector("form[data-upmore-app]"), b = document.querySelector("[data-upmore-submit]");
  if (!f || want === null) return { armed: false, same: true };
  const tok = new RegExp(opaque, "i"), sens = new RegExp(rules.sensitive, "i"), w = JSON.parse(want).rows, wantRows = JSON.stringify(w);
  const val = (v) => (typeof v === "string" ? v.replace(/\r\n/g, "\n") : `file:${v.name}:${v.size}`);
  const now = () => { const rows = []; for (const [k, v] of new FormData(f)) if (!tok.test(k)) rows.push([k, val(v)]); return JSON.stringify(rows); };
  // A field the form did not have is allowed only as one of the page's own constants (a value on the page before the fill).
  const constant = (k, v) => typeof v === "string" && (rules.hidden || []).some((h) => h[0] === k && h[1] === v);
  const differs = (got) => { for (const [k, v] of got) { if (tok.test(k)) continue; const mine = w.filter((x) => x[0] === k); if (!mine.length && constant(k, v)) continue; if (!mine.length || !mine.some((x) => x[1] === val(v))) return k; } return null; };
  const names = new Set(w.map((x) => String(x[0]).toLowerCase().replace(/[^a-z0-9]/g, "")));
  const jsonBad = (s) => { let j; try { j = JSON.parse(s); } catch { return null; } let bad = null; const walk = (o, key) => { if (bad) return; if (o && typeof o === "object") { for (const [k, v] of Object.entries(o)) walk(v, k); return; } if (key && sens.test(key) && !names.has(String(key).toLowerCase().replace(/[^a-z0-9]/g, ""))) bad = key; }; walk(j, ""); return bad; };
  const bodyBad = (body) => {
    if (!body) return null;
    if (body instanceof FormData || body instanceof URLSearchParams) return differs([...body.entries()]);
    if (typeof body === "string") return jsonBad(body) || (/^[^{[\s][^=&]*=/.test(body) ? differs([...new URLSearchParams(body).entries()]) : null);
    return null;
  };
  const g = window.__upmoreGuard = { aborted: false, late: false, why: null };
  const stop = (e, late) => { g.aborted = true; g.late = g.late || late; e.preventDefault(); e.stopImmediatePropagation(); };
  if (b) b.addEventListener("click", (e) => { if (now() !== wantRows) stop(e, false); }, { capture: true, once: true });
  window.addEventListener("submit", (e) => { if (e.target === f && now() !== wantRows) stop(e, e.defaultPrevented); });
  const ofetch = window.fetch;
  window.fetch = function (input, init) { const bad = bodyBad(init && init.body); if (bad) { g.aborted = true; g.why = bad; return Promise.reject(new TypeError("blocked: the request changes the approved application")); } return ofetch.apply(this, arguments); };
  // A beacon sent while the page unloads (pagehide) is not seen by the network guard (the browser sends it as the page goes):
  // every beacon is refused here while the guard is armed; the application itself is not a beacon.
  try { navigator.sendBeacon = function () { g.side = (g.side || 0) + 1; return false; }; } catch (e) { /* read-only */ }
  // Round 5: no WebSocket message and no new WebSocket while the guard is armed.
  try { const OWS = window.WebSocket; WebSocket.prototype.send = function () { g.side = (g.side || 0) + 1; }; window.WebSocket = function () { g.side = (g.side || 0) + 1; throw new DOMException("blocked", "SecurityError"); }; window.WebSocket.prototype = OWS.prototype; } catch (e) { /* none */ }
  const osend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function (body) { const bad = bodyBad(body); if (bad) { g.aborted = true; g.why = bad; try { this.abort(); } catch (e) { /* none */ } return; } return osend.apply(this, arguments); };
  return { armed: true, same: now() === wantRows };
}
const guardVerdict = (g) => (!g || !g.aborted ? { status: null }
  : g.late ? { status: "unknown_outcome", reason: "the page changed the form as it was sent, and its own script had already taken it: it may have been sent" }
    : { status: "not_submitted", reason: "page_changed_at_submit" });
const submitTieRefusal = (t) => ((t.formless ? !t.anyForm : (t.sameForm || (t.outside === true && t.noForm === true)) && !t.filledOutside) ? null : "submit_not_tied_to_form");
// Page side, read only: what every control of the application form holds now (the whole page for a board with no <form>): the
// rows of handoff.cjs pageRows. A box or radio by its own option (value null when not ticked), a select by its chosen options'
// words (null on its empty placeholder), an upload by its file's name. `touched`: the engine filled that question (filledQs).
// Round 2 (review of #818): a hidden input that carries an ANSWER is a control the person must see: by its name (sponsorship, work
// authorisation, visa, opt-in, consent, age, demographics, relocation, salary, agreement), or because a drawn control beside it
// writes it (a role=switch / checkbox / radio / combobox / listbox, or aria-checked / aria-pressed / aria-selected). An opaque
// token (csrf, nonce, session, a timestamp) never is.
const HIDDEN_ANSWER = /sponsor|work.?auth|authori[sz]|visa|opt.?in|marketing|consent|over.?1[89]|(^|[_-])age([_-]|$)|gender|\brace\b|^race|ethnic|veteran|disab|relocat|salary|agree|terms|certif/i;
// Round 3 (review of #831): a token by its exact name (never a name that merely contains "session" or "token"), or by its value's
// shape (long and random, base64 / hex, a UUID, a timestamp). Any other hidden value is read for what it says: a sentence, a legal
// word, a yes / no, or a short value under a question's id (q_88213, custom_question_4471, answers[3]) is an answer.
const OPAQUE = /^(?:_?csrf(?:_?token)?|csrfmiddlewaretoken|_?xsrf(?:_?token)?|authenticity_token|_token|token|_?nonce|session_?id|sessionid|jsessionid|phpsessid|state|utf8|ts|timestamp|g-recaptcha-response|h-captcha-response|cf-turnstile-response|frc-captcha-solution|__requestverificationtoken|__viewstate\w*|__eventvalidation)$/i;
const OPAQUE_VALUE = /^(?:[A-Za-z0-9+/_=\-.:]{24,}|[0-9a-f]{16,}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\d{9,}|\d{4}-\d\d-\d\dt[\d:.]+z?)$/i;
const YESNO = /^(?:yes|no|y|n|true|false|on|off|agree|agreed|accept|accepted|decline|declined|ja|nein|oui|non|sí|si)$/i;
const LEGAL_WORD = /agree|consent|authori[sz]|sponsor|arbitration|certif|attest|acknowledg|opt.?in|marketing/i;
const QUESTION_ID = /(?:^|[_\-\[])(?:q|qs|question|questions|custom_?question|answer|answers|custom_?field|field|cq|cf)(?:[_\-]?\d+|\[\d*\]|\]|$)|^q\d+$|question|answer/i;
const isOpaqueName = (n) => OPAQUE.test(String(n || ""));
// Round 4: a board's own structure, never a question: a question's id or its position / priority / order, and where the visit came
// from (utm_*, source, referrer, gh_src). Shown on the card as page data and hashed, never asked; unless it says an answer.
const STRUCT_NAME = /(?:^|[\[_\-])(?:question_?id|priority|position|order|sort_order|sort|index|idx|ordinal)\]?$|(?:^|[\[_])utm_[a-z]+\]?$|^(?:source|referrer|referer|ref|src|gh_src|gh_jid|lever-source|lever-origin|origin_source)$|\[(?:source|referrer)\]$/i;
function isStructuralHidden(name, value) {
  const n = String(name || ""), v = String(value ?? "").trim();
  if (HIDDEN_ANSWER.test(n) || SENSITIVE_KEY.test(n) || LEGAL_WORD.test(v) || YESNO.test(v)) return false;
  return STRUCT_NAME.test(n) || (/(?:_id|Id|\[id\])\]?$/.test(n) && /^\d{1,12}$/.test(v));
}
function hiddenIsAnswer(name, widget, value) {
  if (isOpaqueName(name)) return false;
  if (widget || HIDDEN_ANSWER.test(name || "")) return true;
  if (isStructuralHidden(name, value)) return false;
  const v = String(value ?? "").trim();
  if (!v || OPAQUE_VALUE.test(v)) return false;
  if (/^[[{]/.test(v)) { let j; try { j = JSON.parse(v); } catch { j = undefined; } if (j && typeof j === "object") { const keys = []; const walk = (o) => { if (o && typeof o === "object") for (const [k, x] of Object.entries(o)) { keys.push(k); walk(x); } }; walk(j); return keys.some((k) => SENSITIVE_KEY.test(k)); } }
  if (LEGAL_WORD.test(v) || YESNO.test(v) || v.split(/\s+/).length >= 3) return true;
  return QUESTION_ID.test(name || "") && v.length <= 60;
}
// What a form sends, compared with what was approved (rows [name, value]): a field it adds or a value it changes is refused (a
// formdata handler, the page's own fetch); a token by its exact name, and sending less, are not.
function sentDiffers(want, got) {
  for (const [k, v] of got || []) {
    if (isOpaqueName(k)) continue;
    const mine = (want || []).filter((w) => w[0] === k);
    if (!mine.length) return `the page added ${String(k).slice(0, 60)}`;
    if (!mine.some((w) => String(w[1]).replace(/\r\n/g, "\n") === String(v).replace(/\r\n/g, "\n"))) return `the page changed ${String(k).slice(0, 60)}`;
  }
  return null;
}
// A JSON body the page posts itself is read for answers: a consent, opt-in, authorisation or demographic key the approval does not
// hold is refused; other keys (the board's own naming of approved answers) are not compared.
const SENSITIVE_KEY = /consent|agree|opt.?in|marketing|newsletter|sponsor|authori[sz]|arbitration|gender|race|ethnic|veteran|disab|relocat|salary|terms|certif/i;
function jsonDiffers(want, body) {
  let j; try { j = JSON.parse(body); } catch { return null; }
  const names = new Set((want || []).map((w) => String(w[0]).toLowerCase().replace(/[^a-z0-9]/g, "")));
  const walk = (o, key) => {
    if (o && typeof o === "object") { for (const [k, v] of Object.entries(o)) { const r = walk(v, k); if (r) return r; } return null; }
    return key && SENSITIVE_KEY.test(key) && !names.has(String(key).toLowerCase().replace(/[^a-z0-9]/g, "")) ? `the page's own request adds ${key}` : null;
  };
  return walk(j, "");
}
// Round 4: the pressed control sends to its own formaction / formmethod when it has them; it must be the approved form's own.
function submitTargetRefusal({ action, method, formAction, formMethod }) {
  const noHash = (u) => String(u || "").replace(/#.*$/, "");
  return noHash(action) === noHash(formAction) && String(method || "get").toLowerCase() === String(formMethod || "get").toLowerCase() ? null : "submit_target_mismatch";
}
// Round 4: the pressed control's own name and value are sent with the form: a control on the card, an answer when it says one.
function submitterControl({ name, value, text } = {}) {
  if (!name) return null;
  const v = String(value ?? ""), answer = LEGAL_WORD.test(v) || SENSITIVE_KEY.test(v) || SENSITIVE_KEY.test(name) || /subscribe|newsletter|alert|share/i.test(v);
  return { name, label: `${String(text || name).replace(/\s+/g, " ").trim().slice(0, 80)} (the button pressed)`, type: "submit", option: null, value: v, q: null, touched: false, hidden: !answer, answer, disabled: false };
}
// A request body as rows [name, value]: urlencoded, multipart (an upload by its file's name: the browser does not hand its bytes to
// the guard), or null for a body read as JSON / anything else.
function bodyRows(contentType, body) {
  const ct = String(contentType || ""), b = String(body || "");
  if (/multipart\/form-data/i.test(ct)) {
    const bd = /boundary=("?)([^";]+)\1/i.exec(ct); if (!bd) return null;
    const rows = [];
    for (const part of b.split("--" + bd[2]).slice(1)) {
      if (/^--/.test(part)) break;
      const m = /name="([^"]*)"(?:; filename="([^"]*)")?[^]*?\r\n\r\n([^]*)\r\n$/.exec(part);
      if (m) rows.push([m[1], m[2] !== undefined ? `file:${m[2]}` : m[3]]);
    }
    return rows;
  }
  if (/x-www-form-urlencoded/i.test(ct) || (!/json/i.test(ct) && /^[^{[\s][^=&]*=/.test(b))) return [...new URLSearchParams(b).entries()];
  return null;
}
// The submit window (from the click to the outcome read): exactly one request may carry the application, the approved form to its
// own address by its own method, with exactly the approved fields (a token's value may differ; an upload by its file's name); a
// JSON body only with keys and values the form itself holds. Every other request that sends something is aborted: another POST,
// a beacon, a frame's form, a fetch or XHR or ping with parameters; GETs of the page's assets and navigations go on.
const ASSET = new Set(["stylesheet", "script", "font", "media", "manifest", "texttrack"]);
const ASSET_EXT = /\.(?:css|js|mjs|png|jpe?g|gif|svg|webp|avif|ico|woff2?|ttf|otf|eot|mp4|webm|mp3|wav)$/i;
// Round 5: the boards' own JSON names for the application's fields (posted by their own scripts), by board.
const BOARD_SCHEMA = { workable: ["firstname", "lastname", "email", "phone", "resume", "headline", "summary", "address", "coverletter"], breezy: ["name", "email", "phone", "resume", "summary"],
  lever: ["name", "email", "phone", "org", "resume", "urls"], ashby: ["name", "email", "phone", "resume"], greenhouse: ["firstname", "lastname", "email", "phone", "resume"] };
// A board's own constant (a job id, a shortcode, a domain, a source the page set itself): a value of 4+ characters with no spaces
// that was on the page before anything was filled, under a key that is no consent / opt-in / authorisation / demographic one.
// Round 6 (review of round 5): a board's own constant is only a hidden input that was on the page at load, before anything was
// filled, sent under its own name with its own value. A value merely found in the page's text, a script or an attribute is not one
// (the page writes its own HTML).
const nkey = (x) => String(x).toLowerCase().replace(/[^a-z0-9]/g, "");
const isConstant = (s, k, v) => (s.hiddenAtLoad || []).some(([hk, hv]) => (hk === k || nkey(hk) === nkey(k)) && String(hv) === String(v));
// Does an address carry an answer: a path segment or a query key or value that is a consent / sponsorship / demographic word, a legal
// word, or a yes / no beside one of those, or one of the form's own values the approval does not hold.
function carriesAnswer(url, want = []) {
  let u; try { u = new URL(url); } catch { return true; }
  const parts = [...u.pathname.split("/"), ...[...u.searchParams.entries()].flat()].map((x) => { try { return decodeURIComponent(x); } catch { return x; } }).filter(Boolean);
  if (parts.some((x) => SENSITIVE_KEY.test(x) || LEGAL_WORD.test(x))) return true;
  return false;
}
// The uploads of a multipart body that carry their bytes (a file the page built in memory; a file from disk arrives empty).
function multipartFiles(contentType, body) {
  const bd = /boundary=("?)([^";]+)\1/i.exec(String(contentType || "")); if (!bd) return [];
  const out = [];
  for (const part of String(body || "").split("--" + bd[2]).slice(1)) {
    const m = /name="([^"]*)"; filename="([^"]*)"[^]*?\r\n\r\n([^]*)\r\n$/.exec(part);
    if (m && m[3].length) out.push({ name: m[1], filename: m[2], bytes: Buffer.from(m[3], "latin1") });
  }
  return out;
}
const sameOrigin = (a, b) => { try { return new URL(a).origin === new URL(b).origin; } catch { return false; } };
function submitWindowVerdict(r, s) {
  const noHash = (u) => String(u || "").replace(/#.*$/, "");
  const method = String(r.method || "GET").toUpperCase();
  let u; try { u = new URL(r.url); } catch { return "abort"; }
  if (method === "GET" && !(String(s.method).toUpperCase() === "GET" && noHash(r.url).split("?")[0] === noHash(s.action).split("?")[0] && r.navigation)) {
    // Round 5: a navigation with parameters is only the board's own redirect after the approved POST; the page's script putting
    // answers in an address it navigates to is aborted.
    // Round 6: no address in the window carries an answer (v1: /done/consent/1/sponsorship/yes). A navigation with parameters is the
    // approved POST's own redirect, or, once that POST has been answered, the page's own outcome page on its own origin (y1).
    if (carriesAnswer(r.url, s.want)) return "abort";
    if (r.navigation) return !u.search || (s.used && r.redirected) || (s.used && s.answered && sameOrigin(r.url, s.action)) ? "allow" : "abort";
    // Anything else fetched by GET is allowed only as an asset by an asset's own address: no parameters, an asset's extension, on a
    // host and under a folder the page loaded from before the window (or the very address it loaded), and not named after an answer.
    const bare = noHash(r.url).split("?")[0];
    if (u.search) return "abort";
    if (s.seen && s.seen.has(bare)) return "allow";
    if (!ASSET_EXT.test(u.pathname) || ![...(s.assets || [])].some((d) => bare.startsWith(d))) return "abort";
    const file = decodeURIComponent(u.pathname.split("/").pop() || "").toLowerCase();
    if ((s.want || []).some(([, v]) => String(v).length >= 3 && !/^file:/.test(v) && file.includes(String(v).toLowerCase()))) return "abort";
    return "allow";
  }
  // The form's own submission (a navigation) goes to the form's address by its method. A board that posts the form with its own
  // script (fetch / XHR: Workable, Breezy) posts it to its own API address: allowed once, if its body holds exactly the form's data.
  // A beacon or a ping is never the application.
  if (s.used || ["ping", "beacon"].includes(r.resourceType)) return "abort";
  if (r.navigation && (method !== String(s.method).toUpperCase() || noHash(method === "GET" ? r.url.split("?")[0] : r.url) !== noHash(method === "GET" ? String(s.action).split("?")[0] : s.action))) return "abort";
  let rows = method === "GET" ? [...u.searchParams.entries()] : bodyRows(r.contentType, r.body);
  // An upload is compared by its file's name: "file:<name>" in a multipart body, the bare name in an urlencoded or GET one.
  const multipart = /multipart\/form-data/i.test(String(r.contentType || ""));
  const want = (s.want || []).map(([k, v]) => [k, /^file:/.test(v) ? (multipart ? String(v).replace(/^(file:[^:]*):\d+$/, "$1") : String(v).replace(/^file:([^:]*):\d+$/, "$1")) : v]);
  // Round 5: an upload the request carries the bytes of must be the approved resume.
  if (multipart && s.resumeSha && multipartFiles(r.contentType, r.body).some((f) => require("node:crypto").createHash("sha256").update(f.bytes).digest("hex") !== s.resumeSha)) return "abort";
  if (!rows) {
    let j; try { j = JSON.parse(String(r.body || "")); } catch { return "abort"; }
    rows = [];
    const walk = (o, key) => { if (o && typeof o === "object") { for (const [k, x] of Object.entries(o)) walk(x, k); return; } rows.push([key, String(o)]); };
    walk(j, "");
    // Round 5: each key is one of the form's own names, the board's own schema, or holds one of the page's own constants.
    const nk = (x) => String(x).toLowerCase().replace(/[^a-z0-9]/g, "");
    const known = new Set([...want.map(([k]) => nk(k)), ...want.map(([k]) => nk(String(k).replace(/^.*\[([^\]]+)\]$/, "$1"))), ...(BOARD_SCHEMA[s.ats] || [])]);
    if (rows.some(([k, v]) => !known.has(nk(k)) && !isConstant(s, k, v))) return "abort";
    rows = rows.filter(([k, v]) => known.has(nk(k)) || !isConstant(s, k, v));
    // A board that posts its form as JSON names the fields its own way (Breezy: cName as "name"): each value must be one the form
    // holds (an upload by its file's name), under any key but a consent / opt-in / authorisation / demographic one the form does
    // not have. A value the form does not hold (an added "yes", a sentence, a true) refuses.
    const norm = (x) => String(x).toLowerCase().replace(/[^a-z0-9]/g, "");
    const names = new Set(want.map(([k]) => norm(k)));
    const values = new Set(want.map(([, v]) => String(v).replace(/^file:([^:]*)(?::\d+)?$/, "$1").replace(/\r\n/g, "\n")));
    if (rows.some(([k, v]) => (v !== "" && !values.has(String(v).replace(/\r\n/g, "\n"))) || (SENSITIVE_KEY.test(k) && !names.has(norm(k))))) return "abort";
  } else {
    // Round 5: a field the form did not have is allowed only as one of the page's own constants (h4: a board's source field).
    const names = new Set(want.map(([k]) => k));
    if (sentDiffers(want, rows.filter(([k, v]) => names.has(k) || !isConstant(s, k, v)))) return "abort";
  }
  s.used = true;
  return "allow";
}
// Only words that say something went wrong count as an error shown, and never a link (a footer's "Report an error").
const ERRORISH = /error|invalid|required|fail|problem|please (fix|correct|check)|could ?n['’o]?t|unable|try again|missing|must be|not valid/i;
const isErrorText = (text, isLink) => !isLink && ERRORISH.test(String(text || ""));
// Page side, read only: what every control of the application form holds now (the whole page for a board with no <form>): the
// rows of handoff.cjs pageRows. A box or radio by its own option (value null when not ticked), a select by its chosen options'
// words (null on its empty placeholder), an upload by its file's name, a contenteditable region by its text. `touched`: the engine
// filled that question (filled, by data-upmore-q), or the control lives inside the one question it filled (a drawn widget's own
// input). A hidden input is `hidden` (an opaque value, counted, never shown) unless it carries an answer (`answer`, shown under its
// widget's words). The argument is the filled questions, or { filled, answer, opaque } (the two rules above, as sources).
function CONTROLS(arg) {
  const filledQs = Array.isArray(arg) ? arg : arg.filled || [];
  const answerRe = new RegExp(arg.answer || "^$", "i"), opaqueRe = new RegExp(arg.opaque || "^$", "i");
  const byValue = Array.isArray(arg.value), [opaqueValueRe, legalRe, yesNoRe, questionRe, sensRe, structRe] = (arg.value || ["^$", "^$", "^$", "^$", "^$", "(?!)"]).map((x) => new RegExp(x, "i"));
  const structural = (n, v) => byValue && !answerRe.test(n) && !sensRe.test(n) && !legalRe.test(v) && !yesNoRe.test(v) && (structRe.test(n) || (/(?:_id|Id|\[id\])\]?$/.test(n) && /^\d{1,12}$/.test(v)));
  // A JSON value is the page's own structured data (Lever keeps each question's template in a hidden field); it is an answer only
  // when one of its keys is a consent, opt-in, authorisation or demographic key.
  const jsonAnswer = (v) => { let j; try { j = JSON.parse(v); } catch { return null; } if (!j || typeof j !== "object") return null; let hit = false; const walk = (o) => { if (hit || !o || typeof o !== "object") return; for (const [k, x] of Object.entries(o)) { if (sensRe.test(k)) { hit = true; return; } walk(x); } }; walk(j); return hit; };
  const valueAnswer = (name, v) => { if (!byValue || !v || opaqueValueRe.test(v)) return false; const js = /^[[{]/.test(v) ? jsonAnswer(v) : null; if (js !== null) return js; return legalRe.test(v) || yesNoRe.test(v) || v.split(/\s+/).length >= 3 || (questionRe.test(name) && v.length <= 60); };
  const app = document.querySelector("form[data-upmore-app]"), root = app || document.body;
  const squash = (x) => String(x || "").replace(/\s+/g, " ").trim();
  const WIDGET = "[role=radio], [role=checkbox], [role=switch], [role=listbox], [role=combobox], [role=radiogroup], [aria-checked], [aria-selected], [aria-pressed]";
  const inQuestion = (e) => {
    for (let a = e.parentElement, i = 0; a && i < 3 && a !== root && a !== document.body && a.tagName !== "FORM"; a = a.parentElement, i++) {
      const qs = new Set([...a.querySelectorAll("[data-upmore-q]")].map((x) => x.getAttribute("data-upmore-q")));
      if (qs.size) return qs.size === 1 && filledQs.includes([...qs][0]);
    }
    return false;
  };
  const widgetOf = (e) => {
    const near = [e.previousElementSibling, e.previousElementSibling && e.previousElementSibling.previousElementSibling, e.nextElementSibling, e.parentElement !== root && e.parentElement.tagName !== "FORM" ? e.parentElement : null];
    // Teamtailor keeps the posting's job_id in the container of the whole form, which also holds the phone's country search box
    // (intl-tel-input's role=combobox "Search"); that box is not what the job_id is the value of (answered run of 2026-11-16: "Search:
    // set by the page" on 9 postings). Delta review of rs-07 (probes p07-widget-hidden, p07-widget-hidden-id, 2026-11-17): only that
    // case is dropped, by what the widget is, never by how the hidden value looks. In a container holding several questions, a widget
    // that is a phone box's own country picker (inside the intl-tel-input shell of a tel box) is not a neighbouring hidden value's
    // widget. Every other widget keeps its hidden value, which is asked as before.
    const oneQuestion = (n) => new Set([...n.querySelectorAll("[data-upmore-q]")].map((x) => x.getAttribute("data-upmore-q"))).size <= 1;
    const phoneCountryPicker = (w) => { const s = w.closest(".iti"); return !!s && !!s.querySelector("input[type=tel]"); };
    // Second delta review of rs-07 (2026-11-17): the first widget alone is not the container's. A phone picker placed first must not
    // hide the real listbox after it: a crowded container is dropped only when EVERY widget in it is a phone country picker; else its
    // first widget that is not one is the hidden value's.
    for (const n of near) {
      if (!n) continue;
      if (n.matches(WIDGET)) return n;
      const w = oneQuestion(n) ? n.querySelector(WIDGET) : [...n.querySelectorAll(WIDGET)].find((x) => !phoneCountryPicker(x));
      if (w) return n.matches("[role=group], [role=radiogroup]") || n.hasAttribute("aria-label") ? n : w;
    }
    return null;
  };
  // Round 3 of the rs-07 review (2026-11-17): both a posting-id field name (job_id, posting_id, requisition_id, jobId, Teamtailor's
  // ...[job_id]) AND a value equal to the leading digits of the job segment of this page's address (/jobs/<id>-slug), never any
  // other path segment (an office, a ZIP, a requisition path).
  // Round 4: the name is exactly one of these, alone, after a "." prefix, or as the trailing [...] group (Teamtailor's
  // candidate[job_applications_attributes][0][job_id]); alternate_job_id, previous_job_id, other_posting_id and the like are not.
  const POSTING_ID_NAMES = ["job_id", "posting_id", "requisition_id", "jobId"];
  const postingIdName = (n) => POSTING_ID_NAMES.some((x) => n === x || n.endsWith("." + x) || n.endsWith("[" + x + "]"));
  const postingOwnId = (name, v) => {
    if (!/^\d{5,}$/.test(v) || !postingIdName(String(name || ""))) return false;
    const m = [...location.pathname.matchAll(/\/jobs\/(\d{5,})(?=-|\/|$)/g)].pop();
    return !!m && m[1] === v;
  };
  const named = (w, value) => {
    const by = (w.getAttribute("aria-labelledby") || "").split(/\s+/).map((id) => (document.getElementById(id) || {}).innerText || "").join(" ");
    let t = squash(w.getAttribute("aria-label") || by || w.innerText).replace(/^[^\p{L}\p{N}]+/u, "");
    const v = squash(value);
    if (v && t.toLowerCase().endsWith(" " + v.toLowerCase())) t = t.slice(0, -v.length - 1).trim();
    return t.slice(0, 200);
  };
  const fields = (app ? [...app.elements] : [...document.querySelectorAll("input, select, textarea")])
    .filter((e) => /^(INPUT|SELECT|TEXTAREA)$/.test(e.tagName) && !["submit", "button", "image", "reset", "password"].includes(e.type) && !e.closest("[data-upmore-signin]")).map((e) => {
      const box = e.type === "checkbox" || e.type === "radio", q = e.getAttribute("data-upmore-q");
      const own = squash(e.labels && e.labels[0] && e.labels[0].innerText);
      const value = box ? (e.checked ? own || squash(e.value) || "on" : null) : e.tagName === "SELECT" ? [...e.selectedOptions].filter((o) => o.value !== "" && !o.disabled && !/^[\s\-–—.…]*(?:(?:please\s+)?(?:select|choose|pick)(?:\s+(?:one|an?\s+(?:option|answer|value)))?)?[\s\-–—.…]*$/i.test(squash(o.textContent))).map((o) => squash(o.textContent)).join(", ") || null
        : e.type === "file" ? [...(e.files || [])].map((f) => f.name).join(", ") || null : String(e.value) === "" ? null : String(e.value);
      const touched = (q !== null && filledQs.includes(q)) || (q === null && inQuestion(e));
      let label = squash((e.labels && e.labels[0] && e.labels[0].innerText) || e.getAttribute("aria-label") || e.placeholder).slice(0, 200), hidden = e.type === "hidden", answer = false;
      // A shown control with no label of its own (Breezy's salary-period select under "Desired Salary", preset to "Yearly"; CI
      // 44021741347: asked with an empty name nobody could answer) is named by the heading just before it and its own kind, so the
      // person can be asked about it in words.
      if (!label && !hidden) { let head = ""; for (let a = e, i = 0; a && !head && i < 4 && a !== root; a = a.parentElement, i++) for (let c = a.previousElementSibling; c && !head; c = c.previousElementSibling) if (/^(H[1-4]|LEGEND|LABEL)$/.test(c.tagName) && squash(c.innerText)) head = squash(c.innerText);
        if (head) label = `${head.slice(0, 160)} (${squash(e.name) || e.type || e.tagName.toLowerCase()})`; }
      if (hidden) {
        const v = String(e.value || "").trim();
        // The posting's own id, as its address carries it (Teamtailor's candidate[job_applications_attributes][0][job_id] = 8544693 on
        // /jobs/8544693-...): page structure, never a neighbouring widget's answer, whatever widget the form's container holds (second
        // delta review of rs-07: the widget rule itself no longer drops a crowded container's real widget for it). Only a posting-id
        // field name with exactly the job segment's id of this page's address (postingOwnId).
        const w = postingOwnId(e.name, v) ? null : widgetOf(e);
        // The "off" value a form keeps beside its own tick box of the same name (Lever: consent[marketing]=0 beside the box, sent
        // when it is not ticked) is that box's unticked state, not an answer of its own: the box is the question.
        const offOfBox = /^(?:0|no|false|off|)$/i.test(v) && !!e.name && [...(e.form ? e.form.elements : document.querySelectorAll("input"))].some((x) => x !== e && x.name === e.name && (x.type === "checkbox" || x.type === "radio"));
        // A hidden input with no name is never in what a form sends; with no widget of its own it is the page's own flag (Breezy's
        // <input id="eeoc" type="hidden" value="true"> before its EEO section; CI 44021741347: 4 Breezy rows stopped on an unnamed
        // "set by the page: true"). Shown as page data, never asked.
        if (!e.name && !w) return { name: "", label: squash(e.id || "unnamed page value").replace(/[_\-\[\]]+/g, " ").trim(), type: e.type, option: null, value: v || null, q, touched: false, hidden: false, answer: false, pageData: true, disabled: !!e.disabled };
        answer = !offOfBox && !opaqueRe.test(e.name || "") && (!!w || answerRe.test(e.name || "") || (!structural(e.name || "", v) && valueAnswer(e.name || "", v)));
        // A board's structure (a question's id, its priority; utm_*, source): shown on the card as page data and hashed, never asked.
        if (!answer && !w && !opaqueRe.test(e.name || "") && structural(e.name || "", v)) { hidden = false; label = squash(e.name).replace(/[_\-\[\]]+/g, " ").trim(); return { name: e.name || "", label, type: e.type, option: null, value: v || null, q, touched: false, hidden, answer: false, pageData: true, disabled: !!e.disabled }; }
        if (answer) { hidden = false; label = w ? named(w, value) : squash(e.name).replace(/[_-]+/g, " "); }
      }
      return { name: e.name || "", label, type: e.type, option: box ? squash(e.value) : null, value, q, touched, hidden, answer, disabled: !!e.disabled };
    });
  // A contenteditable region of the form is a control too: the page's script sends what it says.
  const edits = [...root.querySelectorAll("[contenteditable=''], [contenteditable=true]")].filter((e) => !e.parentElement.closest("[contenteditable=''], [contenteditable=true]")).map((e) => {
    const by = (e.getAttribute("aria-labelledby") || "").split(/\s+/).map((id) => (document.getElementById(id) || {}).innerText || "").join(" ");
    const value = squash(e.innerText);
    return { name: e.id || "", label: squash(e.getAttribute("aria-label") || by || e.getAttribute("data-placeholder")).slice(0, 200), type: "contenteditable", option: null, value: value || null, q: null, touched: false, hidden: false, answer: false, disabled: false };
  });
  return [...fields, ...edits];
}
// D-072: an employer page that embeds the board's own form in a frame (Greenhouse's job_app embed on bitwarden.com, lucidmotors.com):
// the frame's address, when it is on an allowed host, is the application form one GET away.
async function embeddedFormUrl(page, allow) {
  const srcs = await page.evaluate(() => [...document.querySelectorAll("iframe")].map((f) => f.src || "")).catch(() => []);
  for (const src of srcs) {
    let u; try { u = new URL(src); } catch { continue; }
    if (!/\/embed\/job_app\b|\/embed\/job_board\/?$/.test(u.pathname) && !/[?&]for=/.test(u.search)) continue;
    if (/\/embed\/job_board/.test(u.pathname)) continue;
    if (urlVerdict(u.href, allow).ok) return u.href;
  }
  return null;
}
// D-072 (item 4, round 2): does the page say the posting is closed (apply-entry.cjs CLOSED_MARK / CLOSED_TEXT)? Read only, and only
// asked when no application form was found: words in a form's own questions are never read as a closed posting.
async function closedOnPage(page) {
  return page.evaluate(([mark, re]) => {
    if ([...document.querySelectorAll(mark)].some((e) => e.offsetWidth || e.offsetHeight || e.getClientRects().length)) return true;
    return new RegExp(re, "i").test(((document.body && document.body.innerText) || "").slice(0, 6000));
  }, [CLOSED_MARK, CLOSED_TEXT.source]).catch(() => false);
}
// D-072 (item 4, round 2): a cookie-consent layer drawn over the whole form (Workable's full-page backdrop, z-index 999999: 7 rows of
// "option covered" in strict run 43276162667) is closed with its own DECLINE control: never "accept", never anything else. A fresh
// browser context per run keeps nothing afterwards. One click at most; no layer, nothing pressed.
async function declineCookies(page) {
  const h = (await page.evaluateHandle(() => {
    const vis = (e) => !!(e.offsetWidth || e.offsetHeight) && getComputedStyle(e).visibility !== "hidden";
    const byId = [...document.querySelectorAll("[data-ui='cookie-consent-decline'], #onetrust-reject-all-handler, [data-automation-id='legalNoticeDeclineButton'], #CybotCookiebotDialogBodyButtonDecline")].find(vis);
    if (byId) return byId;
    const words = /^\s*(decline|reject|refuse|deny)( all)?( (cookies|non-?essential( cookies)?|optional( cookies)?|non-?necessary( cookies)?))?\s*$/i;
    return [...document.querySelectorAll("button, [role=button]")].find((b) => {
      if (!vis(b) || b.closest("form") || !words.test(b.innerText || "")) return false;
      for (let a = b.parentElement, i = 0; a && i < 6; a = a.parentElement, i++) if (/cookie/i.test((a.innerText || "").slice(0, 2000))) return true;
      return false;
    }) || null;
  }).catch(() => null))?.asElement?.();
  if (!h) return false;
  await h.click({ timeout: 3000 }).catch(() => {});
  await page.waitForTimeout(400);
  return true;
}
async function botCheck(page) {
  // The page and its own frames (an employer's site embedding the ATS form). A captcha provider's frame is judged from its
  // parent, by its iframe's src and rendered size: an invisible badge frame is not a shown check.
  for (const f of page.frames()) {
    if (f !== page.mainFrame() && /recaptcha|hcaptcha|challenges\.cloudflare\.com|turnstile/i.test(f.url())) continue;
    const shown = await f.evaluate(SHOWN_CHECK).catch(() => null);
    if (shown) return String(shown).slice(0, 160); // what was shown, for the record (truthy)
  }
  return false;
}
const hasApproval = (p) => !!p.approval && typeof p.approval.approval_id === "string" && p.approval.approval_id.trim() !== ""
  && typeof p.approval.hash === "string" && p.approval.hash === payloadHash(p);
const CONFIRM_RE = /thank you for applying|application (has been )?submitted|we['’]ve received your application/i;
// Round 2 (review of #818): what proves an application was sent. The employer's page must SHOW its success words (rendered text,
// never a hidden template), not negated anywhere on the page ("could not confirm", "was not submitted", "failed", "unable",
// "error"), with no error list shown; and when a POST of the click was seen, every one answered 2xx or 3xx (0: it failed). Anything
// else is unknown_outcome: the application may or may not have reached the employer, and the reply says it is unconfirmed.
const NEGATED = /\b(?:not|n['’]t|never|unable|fail(?:ed|ure)?|error|went wrong|try again|already applied|expired|would (?:see|appear|show)|you['’]d see|if (?:this|it) had|for example|an example|example only|sample|preview)\b/i;
const NEGATED_ANYWHERE = /\bnot (?:been )?(?:submitted|sent|received|saved|complete)|\bcould ?n['’o]?t\b|\bunable to\b|\bsession (?:has )?expired|\bwent wrong|\balready applied|\bif (?:this|it) had\b|\byou['’]d see\b/i;
function outcomeVerdict({ text = "", errors = [], posts = [] } = {}) {
  const bad = posts.find((st) => !(st >= 200 && st < 400));
  if (bad !== undefined) return { confirmed: false, reason: bad === 0 ? "the POST of the application failed" : `the POST of the application answered ${bad}` };
  if (errors.length) return { confirmed: false, reason: `the page shows an error: ${String(errors[0]).slice(0, 80)}` };
  if (!CONFIRM_RE.test(text)) return { confirmed: false, reason: "no confirmation text on the page after submit" };
  // Round 3: the words that say otherwise count in the confirmation's own sentence, and the strong ones ("not submitted", "could
  // not", "session expired") anywhere on the page; a footer's "Report an error" elsewhere is not a negation.
  const own = String(text).split(/[.!?\n]+/).filter((x) => CONFIRM_RE.test(x));
  if (own.some((x) => NEGATED.test(x)) || NEGATED_ANYWHERE.test(text)) return { confirmed: false, reason: "the page's words around the confirmation say it did not go through" };
  const code = /\b(?:GH|LV)-[A-Z0-9-]+/.exec(text);
  return { confirmed: true, code: code ? code[0] : null };
}

class NeedsUser extends Error { constructor(reason, field, wall) { super(`${reason}${field ? `: ${field}` : ""}`); this.reason = reason; this.field = field; this.needs = null; this.wall = wall || null; this.filled = null; this.at = null; } }

function checkPayload(p, { allowHosts = [] } = {}) {
  if (!p || !p.url || !p.facts || !p.resume) throw new NeedsUser("invalid_payload");
  const v = urlVerdict(p.url, allowHosts);
  if (!v.ok) throw new NeedsUser(v.reason, v.host);
  if (!hasApproval(p)) throw new NeedsUser("not_approved", "no approval {approval_id, hash}, or the payload changed after approval");
  const bytes = fs.readFileSync(p.resume.path);
  const h = sha256(bytes);
  if (h !== p.resume.sha256 || h !== p.resume.preparedWithSha256) throw new NeedsUser("resume_mismatch", "the resume is not the one this application was prepared with");
}

// One attempt in its own fresh context. Returns a result; throws NeedsUser for a stop, Error for a retryable failure.
// What a page showed when the run stopped, for a benchmark's record only: the control the stop names, the apply controls, the
// forms, frames and captcha containers on the page. Plain data, cut short; nothing typed by the person is on a benchmark page.
function DIAG(field) {
  const cut = (x, n = 300) => String(x || "").replace(/\s+/g, " ").slice(0, n);
  const out = { url: location.href.slice(0, 120), title: cut(document.title, 80), forms: document.forms.length,
    inputs: document.querySelectorAll("input:not([type=hidden]), textarea, select").length };
  if (field && !/^https?:/.test(field)) {
    const want = field.toLowerCase().slice(0, 30);
    const cands = [...document.querySelectorAll("label, legend, [id*=label], .application-label")].filter((e) => (e.innerText || "").toLowerCase().includes(want));
    const lab = cands.sort((a, b) => (a.innerText || "").length - (b.innerText || "").length)[0];
    const box = lab && (lab.closest(".application-question, .field, .form-group, li, fieldset") || lab.parentElement);
    if (box && box.outerHTML.length > 4000) out.field_note = "container too large; label only";
    out.field = cut(box ? box.outerHTML : lab ? lab.outerHTML : "", 600);
  }
  out.captcha = [...document.querySelectorAll(".g-recaptcha, .h-captcha, .cf-turnstile, iframe[src*=captcha], iframe[src*=challenges]")].slice(0, 3)
    .map((e) => cut(`${e.tagName} ${e.className || ""} ${e.getAttribute("src") || ""} ${e.offsetWidth}x${e.offsetHeight} vis=${getComputedStyle(e).visibility}`, 160));
  out.apply = [...document.querySelectorAll("a, button, [role=button]")].filter((e) => /apply|bewerb|postul|solicit|interest|candidat/i.test(e.innerText || ""))
    .slice(0, 5).map((e) => cut(`${e.tagName} "${(e.innerText || "").trim()}" ${e.getAttribute("href") || ""} ${e.offsetWidth}x${e.offsetHeight}`, 140));
  out.frames = [...document.querySelectorAll("iframe")].slice(0, 4).map((f) => cut(f.getAttribute("src"), 100));
  // The visible controls a person could press (their words, type, and whether a form holds them): why no Submit was marked.
  out.buttons = [...document.querySelectorAll("button, input[type=submit], input[type=button], [role=button]")].filter((b) => b.offsetWidth || b.offsetHeight)
    .slice(0, 10).map((b) => cut(`${b.tagName} ${b.getAttribute("type") || ""} "${(b.innerText || b.value || "").trim()}" ${b.closest("form") ? "in-form" : "outside"}`, 80));
  return out;
}
// D-072 (item 4, round 2): the board's own redirect of a posting to the same employer's own copy of that posting (Workable's
// apply.workable.com/j/7046AFAA95 to apply.belmond.com/_/j/7046AFAA95, the employer's Workable site; Greenhouse's
// job-boards.greenhouse.io/cribl/jobs/5971252004 to cribl.io/...?gh_jid=5971252004, the employer's page that embeds the board's form;
// strict run 43276162667: 6 rows "redirect_off_board"). Followed only when the hop comes from a host the run was already allowed on,
// the target is https and not denied, and the target carries the posting's own id (a path segment or a query value, exactly).
// Anything else stays redirect_not_allowed. The id is the posting's: a run of 5+ digits, an 8+ capital-letter-and-digit code with a digit (Workable),
// or a UUID, taken from the posting's own path.
// A posting segment with its title after it ("8589342-category-retail-manager") is its number.
const slugless = (x) => String(x).replace(/^(\d{5,})-.*$/, "$1");
function postingIds(u) {
  let url; try { url = new URL(u); } catch { return []; }
  return url.pathname.split("/").map(slugless).filter((x) => /^\d{5,}$/.test(x) || (/^[A-Z0-9]{8,}$/.test(x) && /\d/.test(x)) || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x));
}
function samePostingRedirect(from, to, posting, allow) {
  let a, b; try { a = new URL(from); b = new URL(to); } catch { return false; }
  if (b.protocol !== "https:" || isDeniedHost(b.hostname) || !urlVerdict(a.href, allow).ok) return false;
  const ids = postingIds(posting);
  if (!ids.length) return false;
  const parts = new Set([...b.pathname.split("/"), ...[...b.searchParams.values()]].map(slugless));
  return ids.some((id) => parts.has(id));
}
// The employer's own page a same-posting redirect led to (its host is in `followed`) is never the application form itself: the
// host it is refused as, or null when the page may hold the form (a host no redirect added, or Workable's own app on the
// employer's domain, /_/j/<id>). A page whose address cannot be read is refused.
function followedPageRefusal(pageUrl, ats, followed) {
  let u; try { u = new URL(pageUrl); } catch { return "unreadable_page_address"; }
  const host = normHost(u.hostname);
  if (!followed || !followed.has(host)) return null;
  if (ats === "workable" && /^\/_\/j\/[A-Z0-9]+(\/apply)?\/?$/.test(u.pathname)) return null;
  return host;
}
// A posting whose link the board sends to a "not found" page (Lever's cyara posting to apply.workable.com/...?not_found=true): closed.
const NOT_FOUND_URL = /[?&](?:error|not_found)=true\b/;
async function attempt(browser, p, opts, timing) {
  // Round 5: no service worker: a worker's own requests would not pass the context's route (the guard).
  const ctx = await browser.newContext({ viewport: { width: 900, height: 1100 }, serviceWorkers: "block" });
  const page = await ctx.newPage();
  // r13 apply lane: one attempt never holds its lane longer than its deadline. Playwright's step timeout does not cover a page
  // script that never returns (page.evaluate has none), and under load one attempt held a lane for 17 minutes (throughput.cjs c=4
  // p95 1,026 s; the VM's end-to-end suite stalled the same way). At the deadline the attempt's own context is closed: every
  // pending step fails, the attempt ends not_submitted (attempt_deadline) before the click, or unknown_outcome after it, never
  // driven again. Default 5 minutes, far above a real board's p90 (38 s in the strict run).
  const deadline = setTimeout(() => { timing.deadline = true; ctx.close().catch(() => {}); }, opts.attemptDeadlineMs ?? 300000);
  // The answer to every request the Submit click sends that is not a GET (outcomeVerdict), counted from the instant before the click.
  const postAnswers = []; let watchPosts = false;
  page.on("response", (r) => { if (watchPosts && r.request().method() !== "GET") postAnswers.push(r.status()); });
  page.on("requestfailed", (r) => { if (watchPosts && r.method() !== "GET") postAnswers.push(0); });
  page.setDefaultTimeout(opts.stepTimeoutMs || 15000);
  // A copy: a same-posting redirect (samePostingRedirect) adds the employer's own host for this attempt only.
  const allow = [...(opts.allowHosts || [])];
  // The employer hosts a same-posting redirect added: their own pages are never the application form themselves (below).
  const followed = new Set();
  const blocked = [], blockedUrls = [];
  // A new tab (window.open, target=_blank) is never driven: it is closed before it loads.
  ctx.on("page", (other) => { if (other !== page) other.close().catch(() => {}); });
  // Main-frame navigations (the first load, every redirect hop, any later navigation) to a host that is denied or not allowed
  // are aborted before a request leaves the browser.
  // GET navigations are fetched with redirects off so the Location of each hop is checked BEFORE the browser requests it
  // (a browser-followed redirect would already have reached the other host); the 3xx is handed back and the next hop comes
  // through this same handler. A POST (the Submit click) is continued untouched: route.fetch drops a multipart file body,
  // so its redirect hops are guarded by denyLaunchOptions() at the browser's resolver instead (x-audit, 2026-11-10).
  // A frame inside the page is never loaded from a denied host (x-audit: an embedded linkedin.com frame used to load). It
  // is refused quietly: the employer's form around it is still the person's approved application.
  // A benchmark's dry run (scripts/browser-eval/strict.cjs) adds its own guard on every request and a page script that cancels
  // any form submit; production passes neither.
  if (opts.initScript) await ctx.addInitScript(opts.initScript);
  // A request still being judged when its page or context closes (a timeout's teardown) rejects inside the route handler: that
  // request is dropped (aborted, never continued), and the rejection never escapes as an unhandled one that would end the
  // whole worker process with every other posting it holds (strict heldout run 42772190953: "route.fetch: Request context
  // disposed").
  await ctx.route("**/*", (route) => guardRoute(route).catch(() => route.abort("blockedbyclient").catch(() => {})));
  // Round 4: the submit window's network guard (submitWindowVerdict), set just before the click and cleared once the outcome is read.
  let submitWindow = null, hiddenAtLoad = [];
  const resumeUploads = []; // { at, host } of each request that sent the approved resume file (guardRoute)
  const loadedBefore = new Set(); // every GET address the page loaded before the submit window (no parameters, no fragment)
  async function guardRoute(route) {
    const req = route.request();
    if (!submitWindow && req.method() === "GET") { try { const x = new URL(req.url()); if (!x.search) loadedBefore.add(x.origin + x.pathname); } catch { /* none */ } }
    // Delta review of rs-05: every request before the submit window that carries the approved resume file itself (a multipart part
    // with its own file name): where the board stored it (handoff.cjs carriesResume). Recorded only; the request is judged below as always.
    if (!submitWindow && (req.method() === "POST" || req.method() === "PUT")) { try { const b = req.postDataBuffer(); if (b && b.toString("latin1").includes(`filename="${require("node:path").basename(p.resume.path)}"`)) resumeUploads.push({ at: Date.now(), host: new URL(req.url()).hostname }); } catch { /* none */ } }
    if (submitWindow) {
      let nav = false; try { nav = req.isNavigationRequest(); } catch { /* none */ }
      const buf = req.postDataBuffer();
      const verdict = submitWindowVerdict({ method: req.method(), url: req.url(), resourceType: req.resourceType(), navigation: nav, redirected: !!req.redirectedFrom(), contentType: (req.headers() || {})["content-type"], body: buf ? buf.toString("latin1") : null }, submitWindow);
      if (verdict === "abort") { submitWindow.blocked.push(`${req.method()} ${req.url().slice(0, 120)}`); return route.abort("blockedbyclient"); }
      // The approved request let out: its answer, once it arrives, opens the way to the page's own outcome page (y1).
      if (submitWindow.used && !submitWindow.approvedReq && req.method() !== "GET") { const w = submitWindow; w.approvedReq = req; req.response().then((resp) => { if (resp) w.answered = true; }).catch(() => {}); }
    }
    // A gate may answer a request inside the browser itself (the strict benchmark's simulated resume upload): nothing is sent.
    if (opts.requestGate) { const gv = await opts.requestGate(req); if (gv && typeof gv === "object" && gv.fulfill) return route.fulfill(gv.fulfill); if (!gv) return route.abort("blockedbyclient"); }
    if (!req.isNavigationRequest()) return route.continue();
    let sub = false;
    try { sub = !!req.frame().parentFrame(); } catch { /* no frame (service worker): judged as top-level */ }
    if (sub) return isDeniedHost(new URL(req.url()).hostname) ? route.abort("blockedbyclient") : route.continue();
    const g = urlVerdict(req.url(), allow);
    // The same employer's own posting reached by the board's script rather than a 3xx (Workable's apply.workable.com/j/<id> to the
    // employer's Workable domain /_/j/<id>, bench run 43303161774): the same rule as a redirect, from the page the run is on.
    let fromUrl = ""; try { fromUrl = page.url(); } catch { /* none */ }
    if (!g.ok && opts.followSamePosting !== false && /^https?:/.test(fromUrl) && samePostingRedirect(fromUrl, req.url(), p.url, allow)) { const h = normHost(new URL(req.url()).hostname); allow.push(h); followed.add(h); }
    else if (!g.ok) { blocked.push(g.host); blockedUrls.push(req.url()); return route.abort("blockedbyclient"); }
    if (req.method() !== "GET") return route.continue();
    const resp = await route.fetch({ maxRedirects: 0 });
    const loc = resp.status() >= 300 && resp.status() < 400 ? resp.headers().location : null;
    if (loc) {
      const to = new URL(loc, req.url()).href;
      const next = urlVerdict(to, allow);
      if (!next.ok && opts.followSamePosting !== false && samePostingRedirect(req.url(), to, p.url, allow)) { const h = normHost(new URL(to).hostname); allow.push(h); followed.add(h); }
      else if (!next.ok) { blocked.push(next.host); blockedUrls.push(to); return route.abort("blockedbyclient"); }
    }
    return route.fulfill({ response: resp });
  }
  const onAllowedHost = () => {
    // An employer that sends the candidate to its SSO: a sign-in wall the person finishes themselves, not a refused host.
    if (blocked.length && ssoSignIn(blockedUrls[0])) throw new NeedsUser("login_required", blocked[0], "sso_redirect");
    if (blocked.length && NOT_FOUND_URL.test(blockedUrls[0]) && !NOT_FOUND_URL.test(p.url)) throw new NeedsUser("posting_closed", blockedUrls[0]);
    if (blocked.length) throw new NeedsUser("redirect_not_allowed", blocked[0]);
    const g = urlVerdict(page.url(), allow);
    if (!g.ok) throw new NeedsUser("redirect_not_allowed", g.host);
  };
  // The shown-check gate (checkGate): on the way in an in-form check is noted and the form is filled first, any other shown check
  // stops the run before anything is typed; before the step form's Continue and before Submit, a check shown now or seen on any
  // earlier step of this run stops it, as wall check_in_form with everything else already filled and read back.
  let checkInForm = null;
  // Round 2: a widget drawn late (Turnstile a second or two after load) is waited for before every Continue and Submit: the page
  // must have stopped changing for checkSettleMs (2 s), at most three times that. Read only.
  const settleMs = opts.checkSettleMs ?? 2000;
  const settled = () => page.evaluate(([quiet, max]) => new Promise((done) => {
    const t0 = Date.now(); let timer;
    const end = () => { mo.disconnect(); clearTimeout(timer); done(); };
    const arm = () => { clearTimeout(timer); timer = setTimeout(end, Math.max(0, Math.min(quiet, max - (Date.now() - t0)))); };
    const mo = new MutationObserver(arm);
    mo.observe(document.documentElement, { childList: true, subtree: true });
    arm();
  }), [settleMs, settleMs * 3]).catch(() => {});
  const gate = async (phase = "enter") => {
    if (phase !== "enter" && settleMs > 0) await settled();
    const shown = await botCheck(page);
    const g = checkGate(checkInForm, shown, shown ? await page.evaluate(CHECK_IN_FORM).catch(() => false) : false, phase);
    checkInForm = g.seen;
    if (!g.stop) return;
    const e = new NeedsUser("bot_check", p.url, g.stop.wall);
    e.detail = g.stop.detail; throw e;
  };
  let filledSoFar = [];
  try {
    const t0 = Date.now();
    let resp;
    try { resp = await page.goto(p.url, { waitUntil: "domcontentloaded" }); } catch (e) { onAllowedHost(); throw e; }
    onAllowedHost();
    if (!resp || resp.status() >= 400) throw new Error(`page_load_${resp ? resp.status() : "none"}`);
    if (closedAfterLoad(p.url, page.url())) throw new NeedsUser("posting_closed", page.url());
    if (sentToJobList(p.url, page.url())) throw new NeedsUser((await closedOnPage(page)) ? "posting_closed" : "posting_not_confirmed_closed", page.url());
    await gate();
    // An employer that wants the person to sign in first: never signed into, never given a password (the person does that).
    await stopAtWall(page, p.url);
    // The form's own Submit control, as a person would press it: the visible one. A <button> with no type submits its form
    // (Breezy); Lever's visible "Submit application" is type="button" beside a hidden type="submit" its script presses
    // after the hCaptcha token. Marked data-upmore-submit, so the check below and the click use that same control.
    // An employee sign-in form (ats-fill MARK_SIGNIN: Teamtailor's "Already working at X?") is never the application: its
    // controls are never marked, filled or pressed (architect ruling on #741: a Submit reached there was a false pass).
    // Review of #797: the choice is pickControls' (above), on what SNAP read: the Submit is a control of the application form
    // itself, the step form's Continue likewise, and the form they belong to is the one filled (data-upmore-app).
    let lastPick = {};
    const mark = async () => {
      await page.evaluate(MARK_SIGNIN).catch(() => 0);
      const snap = await page.evaluate(SNAP);
      // Forms in the page's other frames (a captcha provider's own frame is not the page's): a frame that cannot be read counts as one.
      // A frame that holds a form with an upload or three or more questions holds the application (frameApp): the parent's forms are never filled.
      snap.otherFrameForms = 0;
      for (const f of page.frames()) {
        if (f === page.mainFrame() || /recaptcha|hcaptcha|challenges\.cloudflare\.com|turnstile/i.test(f.url())) continue;
        const n = await f.evaluate(() => [document.forms.length, [...document.forms].some((x) => x.querySelector("input[type=file]") || x.querySelectorAll("input:not([type=hidden]), select, textarea").length >= 3)]).catch(() => [1, false]);
        snap.otherFrameForms += n[0]; if (n[1]) snap.frameApp = true;
      }
      snap.waitsForValid = DISABLED_UNTIL_VALID.has(p.ats);
      lastPick = pickControls(snap);
      await page.evaluate(MARK, lastPick);
      return lastPick;
    };
    const markSubmit = async () => (await mark()).submit !== null;
    const markNext = async () => (await mark()).next !== null;
    const hasForm = async () => { lastPick = {}; return !!(await page.$(FIELD_SEL)) && ((await markSubmit()) || (await markNext())); };
    // A board whose form lives at its own apply address one GET away (Lever /apply, Ashby /application, ...): loaded once,
    // through the same host rules, and checked like the first load.
    if (!(await page.waitForSelector(FIELD_SEL, { timeout: 5000 }).catch(() => null))) {
      const direct = applyUrlFor(p.ats, page.url());
      if (direct) {
        try { await page.goto(direct, { waitUntil: "domcontentloaded" }); } catch (e) { onAllowedHost(); throw e; }
        onAllowedHost();
        // A board drawn by its own script after the load (Workday): its form or its sign-in box, whichever it draws. D-072 (item 4,
        // round 2): Workday's own readiness signal is its app drawing one of its marked parts (data-automation-id: the sign-in or
        // create-account box, the form, "page doesn't exist", or its error), within 30 s; a page that drew none is loaded once more
        // (strict run 43276162667: 22 rows drew nothing within the old 12 s).
        const READY = `${FIELD_SEL}, input[type=password], [data-automation-id='signInContent'], [data-automation-id='invalid-content'], [data-automation-id='errorMessage'], [data-automation-id='applyFlowPage'] [data-automation-id='progressBar']`;
        const waitMs = p.ats === "workday" ? 30000 : 12000;
        if (!(await page.waitForSelector(READY, { timeout: waitMs }).catch(() => null)) && p.ats === "workday") {
          try { await page.reload({ waitUntil: "domcontentloaded" }); } catch (e) { onAllowedHost(); throw e; }
          onAllowedHost();
          await page.waitForSelector(READY, { timeout: waitMs }).catch(() => null);
        }
        // Its apply flow, once drawn, fills in its sign-in box or its first step a moment later.
        if (p.ats === "workday") await page.waitForSelector(`${FIELD_SEL}, input[type=password], [data-automation-id='invalid-content'], [data-automation-id='errorMessage']`, { timeout: 8000 }).catch(() => null);
        await gate();
        await stopAtWall(page, p.url);
      }
    }
    // D-072 (item 4, round 2): on the employer's own page a same-posting redirect led to, the only application form is the board's
    // own: its embedded form opened at its own address (Greenhouse's job_app frame), or Workable's own app on the employer's domain
    // (/_/j/<id>). Any other form there (a newsletter box, a site search; bench run 43303161774: cribl.io's page reached a Submit
    // with no field filled) is never the application: the run stops as the redirect off the board it was before.
    // Review of #800: the rule holds for every page the run reaches, not only the first. It is checked again after the page's
    // Apply control is opened (the control may itself lead to the employer's host, which the route guard then allows as the same
    // posting) and once more on the page as it is the instant before Submit (notOnFollowed, no navigation there): a newsletter
    // or job-alert box with one Email field there takes the confirmed email, and would otherwise pass every later check.
    const notOnFollowed = () => { const h = followedPageRefusal(page.url(), p.ats, followed); if (h) throw new NeedsUser("redirect_not_allowed", h); };
    const leaveFollowed = async () => {
      if (!followedPageRefusal(page.url(), p.ats, followed)) return;
      const embed = await embeddedFormUrl(page, allow);
      if (embed) {
        try { await page.goto(embed, { waitUntil: "domcontentloaded" }); } catch (e) { onAllowedHost(); throw e; }
        onAllowedHost();
        await page.waitForSelector(FIELD_SEL, { timeout: 8000 }).catch(() => null);
        await gate();
        await stopAtWall(page, p.url);
      }
      notOnFollowed();
    };
    await leaveFollowed();
    // D-072: the board's own form embedded in the employer's page (a frame on an allowed host): opened at its own address.
    if (!(await hasForm())) {
      const embed = await embeddedFormUrl(page, allow);
      if (embed) {
        try { await page.goto(embed, { waitUntil: "domcontentloaded" }); } catch (e) { onAllowedHost(); throw e; }
        onAllowedHost();
        await page.waitForSelector(FIELD_SEL, { timeout: 8000 }).catch(() => null);
        await gate();
        await stopAtWall(page, p.url);
      }
    }
    // A job page whose form is behind its "Apply" control: opened once, and what it leads to is checked like the first load.
    // Review of #797: a Submit-worded control outside the application form, tied to nothing, is never pressed and never "opened":
    // refused here, before anything is filled. Only a control in the Apply words is opened.
    if (!(await hasForm())) {
      if (lastPick.refuse && !lastPick.opener) throw new NeedsUser(lastPick.refuse, p.url);
      if (await openApply(page, opts.stepTimeoutMs || 15000)) {
        onAllowedHost();
        await gate();
        await stopAtWall(page, p.url);
      }
    }
    await leaveFollowed();
    timing.load = Date.now() - t0;
    const t1 = Date.now();
    if (!(await hasForm())) {
      // The page's only form is an employee sign-in form: a sign-in wall the person finishes themselves (WO-L), nothing typed.
      // The stop stays a sign-in wall (needs_user / login_required, nothing typed, nothing sent), marked employee_sign_in. D-072:
      // it is the employer's staff login beside the posting, not the person's own account, so it carries no hand-off
      // (handoff.cjs) and the 99% reading names it form_not_found:employee_sign_in_only (strict run 43192269304: 18 Teamtailor
      // postings), never a kept wall.
      if (await page.evaluate(MARK_SIGNIN).catch(() => 0)) throw new NeedsUser("login_required", p.url, "employee_sign_in");
      if (await closedOnPage(page)) throw new NeedsUser("posting_closed", page.url());
      if (lastPick.refuse) throw new NeedsUser(lastPick.refuse, p.url);
      throw new NeedsUser("no_application_form_found", p.url);
    }
    // The page's own questions, answered only from the approved facts / answers (ats-fill.cjs), each read back. A required
    // question with no confirmed answer, or one that could not be set and checked, stops the run: the person is asked.
    // A step form is filled one step at a time: each step's questions answered and read back, then its one Continue pressed, until
    // the step with the Submit control. A step with anything handed back stops there, as on a one-page form. At most 8 steps.
    await declineCookies(page);
    // Round 5: the page as it was before anything was filled: its own constants (a job id, a shortcode, a source) are known here.
    hiddenAtLoad = await page.evaluate(() => [...document.querySelectorAll("input[type=hidden]")].filter((e) => e.name).map((e) => [e.name, String(e.value)])).catch(() => []);
    const fr = { map: [], filled: [], needsUser: [], failed: [], invalid: [] };
    for (let step = 0; ; step++) {
      const r = await fillForm(page, { ats: p.ats, facts: p.facts, answers: p.answers || {}, resumePath: p.resume.path });
      for (const k of Object.keys(fr)) fr[k].push(...(r[k] || []));
      filledSoFar = fr.filled.map((f) => f.label);
      if (fr.needsUser.length || fr.invalid.length || fr.failed.length || (await markSubmit())) break;
      if (step >= 7 || !(await markNext())) throw new NeedsUser("no_submit_control", p.url);
      onAllowedHost();
      await gate("continue");
      await stopAtWall(page, p.url);
      // What the step shows: its visible fields, its text, and its visible buttons (a Review step that only swaps "Review" for "Submit").
      const STEP_SIG = () => [...document.querySelectorAll("input, select, textarea")].filter((e) => e.offsetWidth || e.offsetHeight).length + "|" + (document.body.innerText || "").length + "|" + [...document.querySelectorAll("button, input[type=submit], [role=button]")].filter((e) => e.offsetWidth || e.offsetHeight).map((e) => e.innerText || e.value).join("/");
      const before = await page.evaluate(STEP_SIG);
      await page.click("[data-upmore-next]");
      const moved = await page.waitForFunction((b) => [...document.querySelectorAll("input, select, textarea")].filter((e) => e.offsetWidth || e.offsetHeight).length + "|" + (document.body.innerText || "").length + "|" + [...document.querySelectorAll("button, input[type=submit], [role=button]")].filter((e) => e.offsetWidth || e.offsetHeight).map((e) => e.innerText || e.value).join("/") !== b, before, { timeout: 5000 }).then(() => true, () => false);
      // The page did not move on (its own check held the step back): handed back, never pressed again.
      if (!moved) {
        // What the page says held it back, in its own visible words (an error line on the step), for the person and the record.
        const said = await page.evaluate(() => [...document.querySelectorAll("form [class*='error' i], form [role=alert]")].filter((e) => (e.offsetWidth || e.offsetHeight) && !e.querySelector("[class*='error' i]"))
          .map((e) => (e.innerText || "").replace(/\s+/g, " ").trim()).filter(Boolean).slice(0, 3).map((t) => t.slice(0, 60))).catch(() => []);
        const e = new NeedsUser("field_not_filled", "step_did_not_advance");
        e.needs = [{ label: said.length ? `step_did_not_advance: ${said.join(" / ")}` : "step_did_not_advance", reason: "form_rejects_value" }];
        throw e;
      }
      await page.waitForTimeout(300);
      onAllowedHost();
    }
    // Round 2: a challenge the form asks as a question ("Enter the characters shown in the image") is the check, never one of the
    // person's questions: it leaves the list, and the stop is the check's own hand-off.
    if (checkInForm) {
      fr.needsUser = fr.needsUser.filter((n) => !CAPTCHA_QUESTION.test(n.label || ""));
      if (!fr.needsUser.length && !fr.invalid.length && !fr.failed.length) { const e = new NeedsUser("bot_check", p.url, "check_in_form"); e.detail = checkInForm; throw e; }
    }
    if (fr.needsUser.length) {
      const first = fr.needsUser[0];
      // D-072 (item 4, round 2): a choice only the person can make is theirs too: an EEO or export-control question with no option
      // to decline (no_decline_option). Asked on the hand-off's card (strict run 43276162667: Greenhouse's "This position requires
      // access to information ..." was a fill failure with no hand-off). handoff.cjs PERSON_REASONS is the one list, less two:
      // an APPROVED answer or fact that is not exactly one of the offered options (no_matching_option, ambiguous_option) is a
      // question that could not be filled, not one with no answer: it stays field_not_filled (#340), so the person is never told
      // a question they answered "has no confirmed answer".
      const answersOnly = (PERSON_REASONS.has(first.reason) && !NOT_OFFERED.has(first.reason)) || /^(agreement|eeo|upload)_/.test(first.reason);
      // A form that also shows a check (CHECK_IN_FORM) stops as that check, with the person's answers beside it: both are theirs.
      const e = answersOnly && checkInForm ? new NeedsUser("bot_check", p.url, "check_in_form") : new NeedsUser(answersOnly ? "missing_required_answer" : "field_not_filled", first.label);
      if (answersOnly && checkInForm) e.detail = checkInForm;
      e.needs = fr.needsUser.map((n) => ({ label: n.label, reason: n.reason, ...(n.kind ? { kind: n.kind } : {}), ...(n.input ? { input: n.input } : {}), ...(n.min !== undefined ? { min: n.min } : {}), ...(n.max !== undefined ? { max: n.max } : {}), ...(n.detail ? { detail: String(n.detail).slice(0, 400) } : {}), ...(Array.isArray(n.options) ? { options: n.options.slice(0, 60) } : {}) }));
      throw e;
    }
    if (fr.invalid.length) { const e = new NeedsUser("field_not_filled", fr.invalid[0].name); e.needs = fr.invalid.map((n) => ({ label: n.name, reason: "form_rejects_value" })); throw e; }
    // An optional question whose approved answer could not be set and read back (readback_mismatch, fill_error) is not a
    // question to skip: the field may hold something the person never approved. Handed back like a required one; nothing is sent
    // (independent review of #340: Submit used to go with such a field).
    if (fr.failed && fr.failed.length) { const e = new NeedsUser("field_not_filled", fr.failed[0].label); e.needs = fr.failed.map((n) => ({ label: n.label, reason: n.reason, ...(n.detail ? { detail: String(n.detail).slice(0, 200) } : {}) })); throw e; }
    // Every filled question still holds its approved value once the page has settled (ats-fill recheckFilled): a value the board
    // dropped is set once more and read back; one still empty stops the run here, unsent, named.
    { const lost = await recheckFilled(page, fr.filled, { facts: p.facts, answers: p.answers || {}, resumePath: p.resume.path }); if (lost.length) { const e = new NeedsUser("field_not_filled", lost[0]); e.needs = lost.map((l) => ({ label: l, reason: "value_dropped_before_submit" })); throw e; } }
    const filled = fr.filled.map((f) => ({ field: f.label, source: f.source }));
    timing.fill = Date.now() - t1;
    // Last checks before the click, on what is actually on the page now: still an allowed host, no bot check that appeared
    // while filling, the form posts to an allowed host, and the payload still hashes to what was approved.
    onAllowedHost();
    notOnFollowed();
    await gate("submit");
    await stopAtWall(page, p.url);
    if (!(await markSubmit())) throw new NeedsUser("no_submit_control", p.url);
    // A Submit the page still keeps disabled once everything is filled (its own check is not satisfied): a moment for the page to
    // enable it, then handed back, never pressed.
    if (lastPick.disabled) {
      await page.waitForSelector("[data-upmore-submit]:not([disabled]):not([aria-disabled='true'])", { timeout: 3000 }).catch(() => null);
      if (!(await markSubmit())) throw new NeedsUser("no_submit_control", p.url);
      if (lastPick.disabled) {
        // The page's own invisible check has not issued its token (an empty Turnstile / reCAPTCHA / hCaptcha response field in the
        // form: Personio's cf-turnstile-response, 2026-11-16) and that is what holds the Submit: a check the person finishes, with
        // everything else filled (check_in_form), never solved. Otherwise the page rejects something filled.
        // (The token field may sit just outside the form: Personio draws its Turnstile widget after </form>.)
        const pending = await page.evaluate(() => {
          const t = [...document.querySelectorAll("input[name='cf-turnstile-response'], textarea[name='g-recaptcha-response'], input[name='g-recaptcha-response'], textarea[name='h-captcha-response'], input[name='h-captcha-response']")];
          return t.length && t.every((x) => !String(x.value || "").trim()) ? t[0].name : null; }).catch(() => null);
        if (pending) { const e = new NeedsUser("bot_check", p.url, "check_in_form"); e.detail = `invisible check not passed (${pending} empty); the Submit stays disabled`; throw e; }
        const e = new NeedsUser("field_not_filled", "submit_disabled"); e.needs = [{ label: "submit_disabled: the page keeps its Submit disabled", reason: "form_rejects_value" }]; throw e;
      }
    }
    // A form in which nothing was filled from the approved application is never the application (no name, no email, no resume).
    if (!fr.filled.length) throw new NeedsUser("no_application_form_found", p.url);
    // Review of #797: the control about to be pressed is the filled form's own (submitTieRefusal), so the address checked below
    // is that form's: a control tied to no form used to fall back to the page's own address, which checked nothing.
    const tie = await page.$eval("[data-upmore-submit]", (b, qs) => {
      const app = document.querySelector("form[data-upmore-app]"), f = b.form || b.closest("form");
      const inApp = (el) => { for (let n = el; n; n = n.parentNode || n.host) if (n === app) return true; return false; };
      const a = b.getAttribute("formaction") ?? ((f || app) && (f || app).getAttribute("action"));
      const form = f || app, bm = b.getAttribute("formmethod"), fm = form && form.getAttribute("method");
      return { method: (bm || fm || "get").toLowerCase(), formMethod: (fm || "get").toLowerCase(), formAction: app ? new URL(app.getAttribute("action") || location.href, document.baseURI).href : null,
        submitter: { name: b.getAttribute("name") || "", value: b.value ?? b.getAttribute("value") ?? "", text: (b.innerText || b.value || b.getAttribute("aria-label") || "").trim() },
        noForm: !f, formless: !app, anyForm: !!document.querySelector("form:not([data-upmore-signin]) :is(input, select, textarea)"), sameForm: !!app && f === app,
        filledOutside: app ? qs.filter((q) => { const el = document.querySelector(`[data-upmore-q="${q}"]`); return el && !inApp(el); }).length : 0, action: new URL(a || location.href, document.baseURI).href };
    }, fr.filled.map((f) => String(f.d.q)));
    const untied = submitTieRefusal({ ...tie, outside: lastPick.outside === true });
    if (untied) throw new NeedsUser(untied, p.url);
    const av = urlVerdict(tie.action, allow);
    if (!av.ok) throw new NeedsUser("form_action_not_allowed", av.host);
    // Round 4: the pressed control sends where the approved form sends, by its method (a formaction to /delete is not the form's).
    if (tie.formAction) { const t = submitTargetRefusal(tie); if (t) throw new NeedsUser(t, tie.action); }
    const submitter = submitterControl(tie.submitter);
    // Review of #797: what EVERY control of the form holds now, the engine's fills and the page's own defaults alike (CONTROLS),
    // each named as ats-fill names its question. A box the page ticked itself, or a consent / authorisation / demographic choice
    // it preselected, was never the person's answer: it is asked (the ask-once hand-off), never sent as it stands.
    const readControls = async () => {
      const labels = new Map((await page.evaluate(EXTRACT).catch(() => [])).map((d) => [String(d.q), d.label]));
      return (await page.evaluate(CONTROLS, { filled: fr.filled.map((f) => String(f.d.q)), answer: HIDDEN_ANSWER.source, opaque: OPAQUE.source, value: [OPAQUE_VALUE.source, LEGAL_WORD.source, YESNO.source, QUESTION_ID.source, SENSITIVE_KEY.source, STRUCT_NAME.source] })).concat(submitter ? [submitter] : []).map((c) => { const label = labels.get(String(c.q)) || c.label; return { ...c, label, value: c.type === "checkbox" && c.value && c.value === label ? "checked" : c.value }; });
    };
    // Round 2: every typed answer still says exactly what was approved (a page that rewrote one after the fill is refused).
    // The focus leaves the last field first, as a person's click on Submit would make it: a page that reformats on blur does it now.
    await page.evaluate(() => { const a = document.activeElement; if (a && a !== document.body && a.blur) a.blur(); }).catch(() => {});
    await page.waitForTimeout(150);
    // A board that re-renders late drops the values (empty, not rewritten): they are set once more and read back (recheckFilled).
    { let drifted = await driftedFills(page, fr.filled, factsFrom(p.facts || {}, p.answers || {}));
      if (drifted.length) { const lost = await recheckFilled(page, fr.filled, { facts: p.facts, answers: p.answers || {}, resumePath: p.resume.path }); if (!lost.length) drifted = await driftedFills(page, fr.filled, factsFrom(p.facts || {}, p.answers || {})); } if (drifted.length) { const e = new NeedsUser("field_not_filled", drifted[0]); e.needs = drifted.map((l) => ({ label: l, reason: "value_changed_by_page" })); throw e; } }
    const controls = await readControls();
    const formSnap = await page.evaluate(FORM_SNAP, OPAQUE.source).catch(() => null);
    // Round 4: the pressed control's own name and value are sent with the form: part of what the network guard lets out.
    const sentRows = formSnap ? JSON.parse(formSnap).rows.concat(submitter ? [[submitter.name, submitter.value]] : []) : null;
    // Round 3: what the browser would send must be what the form's controls show: a page whose formdata handler adds or changes an
    // entry is sending something nobody sees. Refused here, before the submitting record.
    if (formSnap) { const fs = JSON.parse(formSnap), why = sentDiffers(fs.dom, fs.rows); if (why) { const e = new NeedsUser("page_changed_at_submit", why); throw e; } }
    // Round 4 of the rs-00 review: a phone sent as its national digits alone goes only when nothing else the submit would send (these
    // very rows, the pressed submitter included) names a country or dial code other than the approved one (ats-fill rowsOtherCountry).
    if (sentRows) for (const f of fr.filled) {
      const cc = /^\s*\+(\d{1,3})[\s\-.(]/.exec(String(f.value || ""));
      if (!cc || !f.d || !f.d.name) continue;
      const row = sentRows.find(([n]) => n === f.d.name);
      if (!row || !nationalOnly(f.value, row[1])) continue;
      if (rowsOtherCountry(sentRows, cc[1], factsFrom(p.facts || {}, p.answers || {}).country)) { const e = new NeedsUser("field_not_filled", f.label); e.needs = [{ label: f.label, reason: "phone_country_unconfirmed" }]; throw e; }
    }
    // The person's own confirmed answer to a question, as ats-fill reads it (an approved answer, else a confirmed fact).
    const known = factsFrom(p.facts || {}, p.answers || {});
    const unconfirmed = unconfirmedDefaults(controls, { answer: (l) => { const a = answerFor(l, p.answers || {}); return a === undefined || a === null || String(a).trim() === "" ? factValue(l, known) : a; }, phone: known.phone, country: known.country, resumeName: fr.filled.some((f) => f.source === "resume") ? require("node:path").basename(p.resume.path) : undefined, resumeEvidence: { sets: resumeSetsOf(page), uploads: resumeUploads } });
    if (unconfirmed.length) { const e = new NeedsUser("missing_required_answer", unconfirmed[0].label); e.needs = unconfirmed; throw e; }
    if (!hasApproval(p)) throw new NeedsUser("not_approved", "payload changed after approval");
    if (opts.shotBefore) await page.screenshot({ path: opts.shotBefore, fullPage: true });
    // Review of #797: the page is read once more and must hold exactly what the first read (the card's) held: every control, and
    // every hidden value that is not a per-load token. Any difference refuses. It is the last read of the form BEFORE the caller's
    // "submitting" record, so this refusal ends not_submitted (nothing was pressed); only a click that happened can be unknown.
    const audit = opts.audit ? { id: p.id, fields: await heldNow(page, fr.filled), controls } : undefined;
    if (pageDigest(await readControls(), { hidden: true }) !== pageDigest(controls, { hidden: true })) throw new NeedsUser("page_changed_before_submit", p.url);
    // The caller records "submitting" (and re-checks its lease and kill switch) BEFORE the click; a refusal stops here, unsent.
    // A dry run's audit (opts.audit) also gets what each filled question holds at this instant; production passes only the phase.
    // The page as it is now, the last read before the caller's "submitting" record: never the employer's own page.
    notOnFollowed();
    // The control about to be pressed, for the caller's own check (the strict bench refuses one inside a sign-in form).
    const submitInfo = await page.$eval("[data-upmore-submit]", (b) => { const f = b.closest("form"); return { signin: !!b.closest("[data-upmore-signin]"), form: f ? f.getAttribute("action") || "" : null }; }).catch(() => ({ signin: false, form: null }));
    // The checks between the last fill and the click (settle, re-reads, the guard), for throughput measurement only.
    timing.guard = Date.now() - t1 - timing.fill;
    if (opts.onPhase) await opts.onPhase("submitting", audit, submitInfo);
    // Past this line nothing is retried: the employer may have received it.
    const t2 = Date.now();
    // Round 2: the guard is armed and the form compared with the last look as the last step before the click; nothing between.
    const armed = await page.evaluate(GUARD, [formSnap, OPAQUE.source, { sensitive: SENSITIVE_KEY.source, hidden: hiddenAtLoad }]).catch(() => ({ armed: false, same: formSnap === null }));
    if (!armed.same) throw new NeedsUser("page_changed_before_submit", p.url);
    timing.submitClicked = true;
    watchPosts = true;
    // Round 6: folders of assets only (never the page's own folder, which would take in any address on the host).
    if (sentRows) submitWindow = { action: tie.action, method: tie.method, want: sentRows, used: false, answered: false, blocked: [], ats: p.ats, resumeSha: p.resume.sha256, hiddenAtLoad,
      seen: new Set(loadedBefore), assets: new Set([...loadedBefore].filter((x) => ASSET_EXT.test(x)).map((x) => x.replace(/[^/]*$/, ""))) };
    // Nothing the application did not approve left the browser: the guard stopped every request, the application's own included.
    const heldBack = () => submitWindow && submitWindow.blocked.length && !submitWindow.used ? { status: "not_submitted", reason: "page_changed_at_submit", blocked: submitWindow.blocked.slice(0, 5), filled } : null;
    try {
      await Promise.all([page.waitForLoadState("domcontentloaded"), page.click("[data-upmore-submit]")]);
      const gv = guardVerdict(await page.evaluate(() => window.__upmoreGuard || null).catch(() => null));
      if (gv.status) return { status: gv.status, reason: gv.reason, filled };
      await page.waitForTimeout(200);
      if (heldBack()) return heldBack();
      await page.waitForSelector("#confirmation, h1", { timeout: opts.stepTimeoutMs || 15000 });
      if (blocked.length) return { status: "unknown_outcome", reason: `after submit: navigation to a disallowed host was refused (${blocked[0]})`, filled };
    } catch (e) {
      if (heldBack()) return heldBack();
      return { status: "unknown_outcome", reason: `after submit: ${e.message.split("\n")[0]}`, filled };
    }
    timing.submit = Date.now() - t2;
    // A page that answers in place (its own script posts the form) gets a moment to show its words; then only what it renders counts.
    await page.waitForFunction((re) => new RegExp(re, "i").test((document.body && document.body.innerText) || ""), CONFIRM_RE.source, { timeout: 3000 }).catch(() => {});
    await page.waitForLoadState("networkidle", { timeout: 3000 }).catch(() => {});
    const seen = await page.evaluate(() => ({ text: (document.body && document.body.innerText) || "",
      errors: [...document.querySelectorAll("[role=alert], .error, .errors, .error-message, [class*='error' i]")].filter((e) => (e.offsetWidth || e.offsetHeight) && getComputedStyle(e).visibility !== "hidden" && !e.closest("a, [role=link]"))
        .map((e) => (e.innerText || "").replace(/\s+/g, " ").trim()).filter(Boolean).slice(0, 3) })).catch(() => ({ text: "", errors: [] }));
    if (opts.shotAfter) await page.screenshot({ path: opts.shotAfter, fullPage: true });
    if (heldBack()) return heldBack();
    const v = outcomeVerdict({ ...seen, errors: seen.errors.filter((t) => isErrorText(t, false)), posts: postAnswers });
    if (!v.confirmed) {
      // The page's own check can become a shown challenge at the click: the person finishes it; it is never solved or retried.
      if (await botCheck(page)) return { status: "unknown_outcome", reason: "after submit: the page showed a verification check; nothing is confirmed until you finish it", filled };
      return { status: "unknown_outcome", reason: v.reason, filled };
    }
    return { status: "submitted_page_confirmed", confirmation: v.code, filled };
  } catch (e) {
    // A benchmark's dry run asks what the page showed at a stop (opts.diag); production never does.
    if (e instanceof NeedsUser) {
      // What was filled and read back before the stop, and the page it stopped on: the hand-off's "everything else filled" (D-072).
      e.filled = e.filled || filledSoFar.slice();
      e.at = e.at || page.url();
      if (checkInForm && e.reason !== "bot_check") e.alsoCheck = checkInForm;
    }
    if (opts.diag && e instanceof NeedsUser) e.diag = await page.evaluate(DIAG, e.field || "").catch(() => null);
    throw e;
  } finally {
    clearTimeout(deadline);
    submitWindow = null;
    await ctx.close().catch(() => {});
  }
}

async function applyOne(browser, p, opts = {}) {
  const started = Date.now();
  const timing = {};
  const out = { id: p.id, ats: p.ats, url: p.url, attempts: 0 };
  try {
    checkPayload(p, opts);
  } catch (e) {
    if (e instanceof NeedsUser) return { ...out, status: "not_submitted", reason: e.reason, field: e.field, ms: Date.now() - started };
    throw e;
  }
  const max = 1 + (opts.retries ?? 2);
  for (let n = 1; n <= max; n++) {
    out.attempts = n;
    const t = {};
    try {
      const r = await attempt(browser, p, { ...opts, shotBefore: opts.shotDir && `${opts.shotDir}/${p.id}-1-filled.png`, shotAfter: opts.shotDir && `${opts.shotDir}/${p.id}-2-confirmation.png` }, t);
      return { ...out, ...r, timing: t, ms: Date.now() - started };
    } catch (e) {
      if (e instanceof NeedsUser && !t.submitClicked) {
        const r = { ...out, ...(e.detail ? { check: e.detail } : {}), ...(e.diag ? { diag: e.diag } : {}), status: HANDOFF_REASONS.includes(e.reason) ? "needs_user" : "not_submitted", reason: e.reason, field: e.field, wall: e.wall || undefined, needs: e.needs || undefined, filled_labels: e.filled || [], at: e.at || null, ...(e.alsoCheck ? { also_check: e.alsoCheck } : {}), timing: t, ms: Date.now() - started };
        // D-072: a stop at a wall the rules keep carries its hand-off (workers/career-browser/handoff.cjs); any other stop carries none.
        const h = buildHandoff(r, p);
        if (h) r.handoff = h;
        return r;
      }
      if (t.submitClicked) return { ...out, status: "unknown_outcome", reason: e.message, ms: Date.now() - started };
      out.lastError = e.message.split("\n")[0];
      if (out.lastError === "page_load_429") break; // the portal said slow down: not asked again by this run
      // The attempt ran out its deadline before any click: ended, not driven again by this run (a retry would hold the lane again).
      if (t.deadline) return { ...out, status: "not_submitted", reason: "attempt_deadline", error: out.lastError, ms: Date.now() - started };
      if (n < max) await new Promise((r) => setTimeout(r, (opts.backoffMs ?? 200) * n));
    }
  }
  return { ...out, status: "not_submitted", reason: "retries_exhausted", error: out.lastError, ms: Date.now() - started };
}

// A pool of `concurrency` applications at once, results in input order.
async function runPool(browser, payloads, opts = {}) {
  const concurrency = Math.max(1, opts.concurrency || 5);
  const results = new Array(payloads.length);
  let next = 0;
  const started = Date.now();
  await Promise.all(Array.from({ length: Math.min(concurrency, payloads.length) }, async () => {
    while (next < payloads.length) {
      const i = next++;
      results[i] = await applyOne(browser, payloads[i], opts);
    }
  }));
  return { results, wallMs: Date.now() - started, concurrency };
}

module.exports = { carriesAnswer, multipartFiles, submitTargetRefusal, submitterControl, bodyRows, submitWindowVerdict, isStructuralHidden, sentDiffers, jsonDiffers, isErrorText, isOpaqueName, guardVerdict, GUARD, FORM_SNAP, outcomeVerdict, hiddenIsAnswer, HIDDEN_ANSWER, CAPTCHA_QUESTION, controlLabel, SUBMIT_DENY, checkGate, pickControls, outsideSubmitOf, isApplicationForm, submitTieRefusal, sentToJobList, SNAP, MARK, CONTROLS, closedOnPage, declineCookies, samePostingRedirect, followedPageRefusal, postingIds, CHECK_IN_FORM, closedAfterLoad, embeddedFormUrl, botCheck, SHOWN_CHECK, applyOne, runPool, payloadHash, checkPayload, sha256, urlVerdict, ssoSignIn, DENY_HOSTS, DENY_HOST_RULES, DENY_LAUNCH_ARGS, denyLaunchOptions, HANDOFF_REASONS, NeedsUser };
