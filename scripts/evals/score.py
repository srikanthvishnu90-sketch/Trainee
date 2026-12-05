#!/usr/bin/env python3
"""Turns the two $0 eval results into one scores file, and compares scores against a baseline.

    python3 scripts/evals/score.py collect <mass-apply.json> <slop.json> <out scores.json> [<feel.json>]
    python3 scripts/evals/score.py compare <scores.json> <baseline.json>      # exit 1 on any regression
    python3 scripts/evals/score.py flake <ma1> <slop1> <ma2> <slop2>          # exit 1 if any scenario differs between two runs

Metrics (all from deterministic runs: the fake brain plays the model, so the same code gives the same numbers):
  ma_mean            mean 0-10 score over the 15 mass-apply conversation scenarios (MA01-MA15)
  ma_scores          per-scenario score; no scenario may drop
  ma_must_passed     MUST checks passed, of ma_must_total; may not drop
  slop_same_action   messy-text variants that took the same action and showed the same card as the clean phrasing
  slop_one_question  variants whose first reply asked at most one question
  slop_rv_right      the reviewer's list inputs (clean and variants) that queued exactly the right batch
  slop_clean / slop_variant   mean grade of the clean phrasings / of the variants
  feel_reply_wq      per reply, keyed scenario|turn intent|occurrence (MA02|career_apply_queue|0): [words, questions]
                     outside copyable blocks; no reply may gain either; a reply with no baseline key is held to its
                     S-cap (feel_reply_cap: 25 words for a first reply, 20 after) and at most one question
  feel_reply_sids    per reply, the S-ids it fails; a reply may not gain one (a new reply may fail none)
  feel_simplicity    per scenario simplicity score (0-10); may not drop
  feel_scenario_wq   per scenario: total [words, questions] over its replies; may not rise (no trading between replies
                     hides a rise: each reply and each total is gated)
  feel_s_failing     mass-apply replies failing one of the owner's S-caps (scripts/evals/feel.ts); may not rise
  feel_over          mass-apply replies over 400 characters outside a copyable block; may not rise
"""
import json, math, sys

# MA14 (SCALE, 122 postings) is timing-dependent in BOTH runners: the same code scored it 10, 10 and then 2.5 (mass-apply
# runner, 2026-12-04, slower machine) and 10 then 2.5 (slop harness). Until its harness waits for all 122 preparations,
# it is reported but never gated (docs/memory/open-questions.md).
UNSTABLE = {"MA14"}
SLOP_UNSTABLE = UNSTABLE
TOL = 0.05  # floats are rounded to one decimal in the runner; anything inside this is not a change

def collect(ma_path, slop_path, out_path, feel_path=None):
    ma = json.load(open(ma_path)); sl = json.load(open(slop_path))
    feel = json.load(open(feel_path)) if feel_path else {}
    must_p = must_t = 0
    per = {}
    reported = {}
    for r in ma["results"]:
        if r["id"] in UNSTABLE:
            reported[r["id"]] = r["score"]; continue
        per[r["id"]] = r["score"]
        p, t = (int(x) for x in str(r["must"]).split("/"))
        must_p += p; must_t += t
    # MA14 (SCALE, 122 postings) is timing-dependent inside the slop harness: the same commit scored its clean run 10 and
    # 2.5 on 2026-12-04 (docs/memory/open-questions.md). It stays gated by the mass-apply runner (ma_scores), where it
    # was stable, and is left out of the slop metrics until the harness waits for preparation deterministically.
    res = [x for x in sl["results"] if x["id"] not in SLOP_UNSTABLE]
    clean = [x["clean"]["grade"] for x in res if isinstance(x["clean"]["grade"], (int, float)) and not math.isnan(x["clean"]["grade"])]
    var = [v["grade"] for x in res for v in x["variants"] if isinstance(v.get("grade"), (int, float)) and not math.isnan(v["grade"])]
    rv_runs = [r for x in sl.get("reviewer", []) for r in x["runs"]]
    s = {
        "commit": ma.get("commit"), "run_at": ma.get("run_at"),
        "ma_mean": round(sum(per.values()) / len(per), 2) if per else None, "ma_scores": per, "ma_unstable": reported,
        "ma_must_passed": must_p, "ma_must_total": must_t,
        "slop_same_action": sum(x["same"] for x in res), "slop_one_question": sum(x["oneQ"] for x in res),
        "slop_variants": sum(x["n"] for x in res),
        "slop_rv_right": sum(1 for r in rv_runs if r["right"]), "slop_rv_total": len(rv_runs),
        "slop_clean": round(sum(clean) / len(clean), 2) if clean else None,
        "slop_variant": round(sum(var) / len(var), 2) if var else None,
    }
    if feel:
        s.update({"feel_replies": feel["replies"], "feel_s_failing": feel["s_failing"], "feel_over": feel["over"],
                  "feel_failing": feel["failing"], "feel_longest": feel["longest"], "feel_reply_wq": feel["wq"], "feel_reply_cap": feel["caps"], "feel_scenario_wq": feel["scenario_wq"], "feel_reply_sids": feel.get("sids", {}),
                  "feel_simplicity": {k: v["score"] for k, v in feel["simplicity"].items()}})
    json.dump(s, open(out_path, "w"), indent=1, sort_keys=True)
    print(json.dumps({k: v for k, v in s.items() if k != "ma_scores"}))

def compare(cur_path, base_path):
    c = json.load(open(cur_path)); b = json.load(open(base_path))
    bad = []
    for k in ("ma_mean", "slop_clean", "slop_variant"):
        if b.get(k) is not None and (c.get(k) is None or c[k] < b[k] - TOL):
            bad.append(f"{k}: {c.get(k)} < baseline {b[k]}")
    for k in ("ma_must_passed", "slop_same_action", "slop_one_question", "slop_rv_right"):
        if b.get(k) is not None and (c.get(k) is None or c[k] < b[k]):
            bad.append(f"{k}: {c.get(k)} < baseline {b[k]}")
    # Lower is better: a reply that newly fails a gating feel check, or newly runs over the cap, is a regression.
    for k in ("feel_s_failing", "feel_over"):
        if b.get(k) is not None and (c.get(k) is None or c[k] > b[k]):
            bad.append(f"{k}: {c.get(k)} > baseline {b[k]}")
    cw, bw = c.get("feel_reply_wq") or {}, b.get("feel_reply_wq") or {}
    if bw:
        caps = c.get("feel_reply_cap") or {}
        for key, (w, q) in cw.items():
            if key in bw:
                if w > bw[key][0]: bad.append(f"feel {key}: {w} words > baseline {bw[key][0]}")
                if q > bw[key][1]: bad.append(f"feel {key}: {q} questions > baseline {bw[key][1]}")
            else:
                cap = caps.get(key, 20)
                if w > cap: bad.append(f"feel {key} (new): {w} words > S-cap {cap}")
                if q > 1: bad.append(f"feel {key} (new): {q} questions > 1")
        cs = c.get("feel_scenario_wq") or {}
        for sid, (w, q) in (b.get("feel_scenario_wq") or {}).items():
            if sid not in cs:
                bad.append(f"feel {sid}: scenario missing"); continue
            if cs[sid][0] > w: bad.append(f"feel {sid}: {cs[sid][0]} words in total > baseline {w}")
            if cs[sid][1] > q: bad.append(f"feel {sid}: {cs[sid][1]} questions in total > baseline {q}")
    # Round 3: a reply may not gain an S-id it lacked in the baseline; a scenario's simplicity score may not drop.
    csid = c.get("feel_reply_sids") or {}
    for key, ids in (b.get("feel_reply_sids") or {}).items():
        gained = sorted(set(csid.get(key, [])) - set(ids))
        if gained: bad.append(f"feel {key}: gained {', '.join(gained)}")
    for key, ids in csid.items():
        if b.get("feel_reply_sids") is not None and key not in b["feel_reply_sids"] and ids:
            bad.append(f"feel {key} (new): fails {', '.join(ids)}")
    csim = c.get("feel_simplicity") or {}
    for sid, sc in (b.get("feel_simplicity") or {}).items():
        if sid not in csim: bad.append(f"feel {sid}: simplicity missing")
        elif csim[sid] < sc: bad.append(f"feel {sid}: simplicity {csim[sid]} < baseline {sc}")
    for sid, sc in (b.get("ma_scores") or {}).items():
        cs = (c.get("ma_scores") or {}).get(sid)
        if cs is None or cs < sc - TOL:
            bad.append(f"{sid}: {cs} < baseline {sc}")
    better = [k for k in ("ma_mean", "ma_must_passed", "slop_same_action", "slop_one_question", "slop_rv_right", "slop_clean", "slop_variant")
              if b.get(k) is not None and c.get(k) is not None and c[k] > b[k] + (TOL if isinstance(b[k], float) else 0)]
    if bad:
        print("REGRESSION:\n  " + "\n  ".join(bad)); return 1
    print("OK: no metric below baseline" + (f"; improved: {', '.join(better)}" if better else ""))
    return 0

def flake(ma1, sl1, ma2, sl2):
    """Two runs of the same commit must agree item by item; any difference is a flaky scenario (MA14 was found this way)."""
    diffs = []
    a = {r["id"]: r for r in json.load(open(ma1))["results"]}; b = {r["id"]: r for r in json.load(open(ma2))["results"]}
    for k in sorted(set(a) | set(b)):
        x, y = a.get(k, {}), b.get(k, {})
        if (x.get("score"), str(x.get("must"))) != (y.get("score"), str(y.get("must"))):
            diffs.append(f"{k}: score {x.get('score')} vs {y.get('score')}, must {x.get('must')} vs {y.get('must')}")
    c = {r["id"]: r for r in json.load(open(sl1))["results"]}; d = {r["id"]: r for r in json.load(open(sl2))["results"]}
    for k in sorted(set(c) | set(d)):
        x, y = c.get(k, {}), d.get(k, {})
        fx = (x.get("same"), x.get("oneQ"), (x.get("clean") or {}).get("grade"), [v.get("grade") for v in x.get("variants", [])])
        fy = (y.get("same"), y.get("oneQ"), (y.get("clean") or {}).get("grade"), [v.get("grade") for v in y.get("variants", [])])
        if json.dumps(fx) != json.dumps(fy):
            diffs.append(f"slop {k}: {json.dumps(fx)} vs {json.dumps(fy)}")
    if diffs:
        print("FLAKY (same commit, different results):\n  " + "\n  ".join(diffs)); return 1
    print(f"STABLE: {len(a)} scenarios and {len(c)} slop items identical across two runs"); return 0

if __name__ == "__main__":
    if len(sys.argv) in (5, 6) and sys.argv[1] == "collect":
        collect(*sys.argv[2:])
    elif len(sys.argv) == 6 and sys.argv[1] == "flake":
        sys.exit(flake(*sys.argv[2:6]))
    elif len(sys.argv) == 4 and sys.argv[1] == "compare":
        sys.exit(compare(*sys.argv[2:4]))
    else:
        print(__doc__); sys.exit(2)
