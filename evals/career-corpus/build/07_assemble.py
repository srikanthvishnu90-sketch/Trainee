"""Step 7: assemble intents.jsonl, coverage.json and stats.json in evals/career-corpus/ (deterministic).
Inputs (outside the repo): se_clusters.jsonl, labels_cache.json, structured_intents.jsonl. The repo files carry no question
titles, no post ids and no user data: only derived labels, freshly written example texts, keyphrases from words used in >= 15
questions, and aggregate counts."""
import collections, hashlib, json, os, re, subprocess, sys
sys.path.insert(0, os.path.dirname(__file__))
from taxonomy import FAMILIES
from coverage_map import FAMILY, SUB, MISSING_CAPABILITY
import importlib.util
spec = importlib.util.spec_from_file_location("label", os.path.join(os.path.dirname(__file__), "05_label.py")); L = importlib.util.module_from_spec(spec); spec.loader.exec_module(L)
RAW = os.environ.get("TRAINEE_DATA_RAW", os.path.expanduser("~/trainee-data-raw"))
HERE = os.path.dirname(os.path.abspath(__file__)); OUTD = os.path.dirname(HERE); REPO = os.path.abspath(os.path.join(OUTD, "..", ".."))
# ---------------------------------------------------------------- coverage evidence must exist
def check_evidence():
    bad = []
    for key, (lvl, ev, note) in list(FAMILY.items()) + list(SUB.items()):
        for path, sym in ev:
            p = os.path.join(REPO, path)
            if not os.path.exists(p): bad.append(f"{key}: missing {path}")
            elif sym and sym not in open(p, encoding="utf-8").read(): bad.append(f"{key}: {sym!r} not in {path}")
    if bad: sys.exit("coverage evidence broken:\n" + "\n".join(bad))
check_evidence()
# ---------------------------------------------------------------- capability
RX = lambda s: re.compile(s, re.I)
LMS = RX(r"\b(canvas|blackboard|moodle|brightspace|google classroom|schoology|lms)\b")
GOV = RX(r"\b(file|filing) for unemployment|\bunemployment claim|\bkeep (my |an )?unemployment|\bclaim active")
ACCT = RX(r"\b(my inbox|check my (email|inbox)|my email for|scan my inbox|my calendar|on my calendar|did i hear back|application status emails)\b")
BROWSER = RX(r"\b(apply me|apply for me|mass apply|fill (out|in) (the|this|my) (rest of )?(this )?application|fill an online application|submit (my|the|this) application)\b")
SEND = RX(r"\b(help me|write|draft|send)\b[^.?!]{0,40}\b(email|message|note|reply|post|letter|dm)\b|\bcold (email|message)|\breach out\b|\bfollow up with\b|\bthank[- ]you (note|email)|\bemail (them|him|her|the)\b|\bmessage \d+ alumni")
FILEGEN = RX(r"\b(resume|résumé|cv|cover letter|portfolio|invoice|spreadsheet|tracker|30 60 90|30-60-90|self[- ]review|resignation letter|statement of purpose|personal statement|research statement|teaching statement|reference list|one[- ]pager|study plan|make me a)\b")
WEB = RX(r"\b(salar(y|ies)|wages?|pay(s)? (more|for)|market rate|hourly rate|worth|is (this|that|it) (good|legal|normal)|rules|law(s)?|legal|eligib\w*|qualify|deadline|timeline|visa|sponsor\w*|opt|h-?1b|green card|unemployment|cobra|severance|tax(es)?|social security|which (companies|employers|cert|programs)|find (jobs|roles|a mentor|employers|the hiring)|job (link|posting)|still open|cost of living|usajobs|government jobs|scam)\b")
ORDER = ["browser_act", "signed_in_account", "external_send_approval", "file_generation", "web_read", "chat_only"]
SUB_DEFAULT = {"outreach-and-cold-contact": "external_send_approval", "referrals": "external_send_approval", "after-the-interview": "external_send_approval",
  "resume-and-cv": "file_generation", "cover-letters-and-portfolios": "file_generation", "search-strategy": "web_read", "recruiters-and-agencies": "web_read",
  "sponsorship-search": "web_read", "work-visas": "web_read", "student-visas-opt-cpt": "web_read", "permanent-residence": "web_read", "us-work-authorization-types": "web_read",
  "country-work-routes": "web_read", "unemployment-benefits": "web_read", "explore-an-occupation": "web_read", "evaluating-offers": "web_read", "academic-job-market": "web_read",
  "invoicing-and-getting-paid": "file_generation", "pricing-and-rates": "web_read", "grad-school-admissions": "web_read", "funding-scholarships-fees": "web_read"}
def capability(fam, sub, label, text):
    s = f"{label} \n {text}"; caps, accounts = {"chat_only"}, []
    if LMS.search(s) or sub == "lms-and-online-courses" and LMS.search(s):
        caps.add("signed_in_account"); accounts.append("lms:" + LMS.search(s).group(1).lower().replace(" ", "_"))
    if GOV.search(s): caps |= {"signed_in_account", "browser_act"}; accounts.append("state_unemployment_portal")
    if ACCT.search(s): caps.add("signed_in_account"); accounts.append("calendar" if "calendar" in s.lower() else "gmail")
    if BROWSER.search(s): caps.add("browser_act")
    if SEND.search(s): caps.add("external_send_approval")
    if FILEGEN.search(s): caps.add("file_generation")
    if WEB.search(s) or fam == "immigration_work_auth": caps.add("web_read")
    if sub in SUB_DEFAULT: caps.add(SUB_DEFAULT[sub])
    if "external_send_approval" in caps and "gmail" not in accounts and fam in ("networking",): accounts.append("gmail")
    return next(c for c in ORDER if c in caps), [c for c in ORDER if c in caps], sorted(set(accounts))
def coverage(fam, sub, accounts):
    if any(a.startswith("lms:") for a in accounts): return "no", "signed_in_lms"
    if "state_unemployment_portal" in accounts: return "no", "signed_in_gov"
    lvl = SUB.get((fam, sub), FAMILY[fam])[0]
    return lvl, f"{fam}/{sub}" if (fam, sub) in SUB else fam
# ---------------------------------------------------------------- build
SUBHUMAN = lambda s: s.replace("-", " ")
# Deterministic wording for clusters the model did not label (example_source "template").
FRAME = {
  "students": ["school question about {kp}, not sure how to handle it", "grad school thing: {kp}. what would you do?", "can you help me think through {kp} for my program"],
  "job_search": ["job search question about {kp}, what should i do", "applying right now and stuck on {kp}", "how do i handle {kp} when applying"],
  "networking": ["networking question: {kp}. how do i approach it", "trying to reach people and not sure about {kp}"],
  "interviewing": ["interview coming up, question about {kp}", "how should i handle {kp} in an interview"],
  "offers_negotiation": ["got an offer, question about {kp}", "how do i handle {kp} with this offer"],
  "onboarding": ["just started a new job, question about {kp}", "new job and unsure about {kp}"],
  "on_the_job": ["work question about {kp}, how should i handle it", "something at work involving {kp}. what do i do", "need advice on {kp} at my job"],
  "career_change_upskilling": ["thinking about a change, question about {kp}", "how do i handle {kp} if i want to move on"],
  "freelancing": ["freelance question about {kp}", "client work thing: {kp}. what do i do"],
  "immigration_work_auth": ["visa or work permit question about {kp}", "work authorization question: {kp}. where do i stand"],
  "layoffs_unemployment": ["lost my job, question about {kp}", "after being let go, how do i handle {kp}"],
  "retirement_transition": ["getting close to retiring, question about {kp}", "retirement and work question: {kp}"],
  "admin": ["paperwork question about {kp}", "work admin thing: {kp}. how do i sort it out"],
}
cl = [json.loads(l) for l in open(f"{RAW}/derived/se_clusters.jsonl")]
cache = json.load(open(f"{RAW}/derived/labels_cache.json")) if os.path.exists(f"{RAW}/derived/labels_cache.json") else {}
raw = []
for c in cl:
    lab = cache.get(L.cid(c)); kp = list(dict.fromkeys(k.lstrip("#").replace("-", " ") for k in c["keyphrases"]))[:3] or [SUBHUMAN(c["sub_family"])]
    if lab and lab["status"] == "model": label, text, how = lab["label"], lab["text"], "model_haiku_checked"
    else:
        h = int(hashlib.sha1(L.cid(c).encode()).hexdigest(), 16)
        frame = FRAME[c["family"]][h % len(FRAME[c["family"]])]
        label, text, how = f"{SUBHUMAN(c['sub_family']).capitalize()}: {', '.join(kp)}", frame.format(kp=" and ".join(kp[:2]), sub=SUBHUMAN(c["sub_family"])), "template"
    raw.append({"family": c["family"], "sub_family": c["sub_family"], "label": label, "example_text": text, "example_source": how, "source": "stack_exchange_cluster",
      "keyphrases": c["keyphrases"], "frequency": {"signal": "stack_exchange", "questions": c["size"], "votes": c["score_sum"], "views": c["views_sum"], "answers": c["answers_sum"], "sites": c["sites"], "years": c["years"]}})
for l in open(f"{RAW}/derived/structured_intents.jsonl"):
    o = json.loads(l); o["example_source"] = "template"; o.pop("source_ref", None) if o["source"] == "career_center_topic" else None; raw.append(o)
# privacy screen on generated text
PII = RX(r"@\w|https?://|www\.|\b[\w.+-]+@[\w-]+\.\w+|\b\d{3}[-. ]\d{3}[-. ]\d{4}\b")
raw = [o for o in raw if not PII.search(o["label"] + " " + o["example_text"])]
# dedupe: same normalized label in the same family merges (frequencies add)
norm = lambda s: re.sub(r"[^a-z0-9]+", " ", s.lower()).strip()
seen, intents, merged = {}, [], 0
for o in raw:
    k = (o["family"], norm(o["label"]))
    if k in seen:
        t = seen[k]; merged += 1
        if t["frequency"].get("signal") == "stack_exchange" and o["frequency"].get("signal") == "stack_exchange":
            for f in ("questions", "votes", "views", "answers"): t["frequency"][f] += o["frequency"][f]
        continue
    seen[k] = o; intents.append(o)
FAM_CODE = {f: f[:3].upper() for f in FAMILIES}; FAM_CODE.update({"on_the_job": "OTJ", "offers_negotiation": "OFR", "career_change_upskilling": "CHG", "immigration_work_auth": "IMM", "layoffs_unemployment": "LAY", "retirement_transition": "RET", "job_search": "JOB", "networking": "NET", "interviewing": "INT", "onboarding": "ONB", "students": "STU", "freelancing": "FRL", "admin": "ADM"})
for o in intents:
    o["id"] = f"ci-{FAM_CODE[o['family']]}-{hashlib.sha1((o['family'] + '|' + o['sub_family'] + '|' + norm(o['label'])).encode()).hexdigest()[:10]}"
    o["capability"], o["capabilities"], o["accounts"] = capability(o["family"], o["sub_family"], o["label"], o["example_text"])
    o["coverage"], o["coverage_key"] = coverage(o["family"], o["sub_family"], o["accounts"])
se = sorted([o for o in intents if o["frequency"].get("signal") == "stack_exchange"], key=lambda o: (-o["frequency"]["views"], o["id"]))
for i, o in enumerate(se): o["frequency"]["demand_rank"] = i + 1
intents.sort(key=lambda o: (list(FAMILIES).index(o["family"]), o["sub_family"], o["id"]))
assert len({o["id"] for o in intents}) == len(intents)
KEYS = ["id", "family", "sub_family", "label", "example_text", "example_source", "capability", "capabilities", "accounts", "coverage", "frequency", "keyphrases", "source", "source_ref"]
for o in intents:
    if o.get("keyphrases"): o["keyphrases"] = list(dict.fromkeys(k.lstrip("#") for k in o["keyphrases"]))[:6]
with open(f"{OUTD}/intents.jsonl", "w") as f:
    for o in intents: f.write(json.dumps({k: o[k] for k in KEYS if k in o and o[k] not in (None, [])}, ensure_ascii=False, separators=(",", ":")) + "\n")
# ---------------------------------------------------------------- coverage.json
by = collections.defaultdict(list)
for o in intents: by[o["family"]].append(o)
cov = {"how": "Grep-checked map (build/coverage_map.py); each evidence path and symbol is verified at build time. Intent level: sub-family override, else family; an intent needing an account rail Trainee lacks is 'no'.",
  "repo_commit": subprocess.run(["git", "-C", REPO, "rev-parse", "HEAD"], capture_output=True, text=True).stdout.strip(), "families": {}}
for fam in FAMILIES:
    lvl, ev, note = FAMILY[fam]; xs = by[fam]
    subs = collections.defaultdict(list)
    for o in xs: subs[o["sub_family"]].append(o)
    cov["families"][fam] = {"description": FAMILIES[fam], "level": lvl, "note": note, "evidence": [f"{p}{' :: ' + s if s else ''}" for p, s in ev],
      "intents": len(xs), "intents_by_coverage": dict(collections.Counter(o["coverage"] for o in xs)),
      "sub_families": {s: {"intents": len(v), "level": SUB.get((fam, s), (lvl,))[0], **({"note": SUB[(fam, s)][2], "evidence": [f"{p}{' :: ' + q if q else ''}" for p, q in SUB[(fam, s)][1]]} if (fam, s) in SUB else {}),
                           "intents_by_coverage": dict(collections.Counter(o["coverage"] for o in v))} for s, v in sorted(subs.items())}}
cov["missing_capabilities"] = MISSING_CAPABILITY
json.dump(cov, open(f"{OUTD}/coverage.json", "w"), indent=1, ensure_ascii=False)
# ---------------------------------------------------------------- stats.json
bysub = collections.defaultdict(list)
for o in intents: bysub[(o["family"], o["sub_family"])].append(o)
stats = {"intents": len(intents), "merged_duplicates": merged, "by_family": {f: len(by[f]) for f in FAMILIES},
  "by_source": dict(collections.Counter(o["source"] for o in intents)), "by_capability": dict(collections.Counter(o["capability"] for o in intents)),
  "by_coverage": dict(collections.Counter(o["coverage"] for o in intents)), "example_source": dict(collections.Counter(o["example_source"] for o in intents)),
  "family_demand": {f: {"se_intents": sum(1 for o in by[f] if o["frequency"].get("signal") == "stack_exchange"), "se_questions": sum(o["frequency"].get("questions", 0) for o in by[f]), "se_views": sum(o["frequency"].get("views", 0) for o in by[f])} for f in FAMILIES},
  "sub_family_demand": sorted([{"family": f, "sub_family": sf, "level": SUB.get((f, sf), FAMILY[f])[0], "se_questions": sum(o["frequency"].get("questions", 0) for o in xs), "se_views": sum(o["frequency"].get("views", 0) for o in xs), "intents": len(xs)}
      for (f, sf), xs in sorted(bysub.items())], key=lambda r: (-r["se_views"], r["family"], r["sub_family"])),
  "top_50_by_views": [{"rank": o["frequency"]["demand_rank"], "id": o["id"], "family": o["family"], "label": o["label"], "views": o["frequency"]["views"], "questions": o["frequency"]["questions"], "coverage": o["coverage"], "capability": o["capability"]} for o in se[:50]]}
json.dump(stats, open(f"{OUTD}/stats.json", "w"), indent=1, ensure_ascii=False)
print(json.dumps({k: stats[k] for k in ("intents", "merged_duplicates", "by_family", "by_source", "by_capability", "by_coverage", "example_source")}, indent=0))
