"""Step 4: occupations.json, every O*NET 30.2 occupation with tasks, skills, knowledge, technology, entry education, job zone,
OEWS median wage (BLS API v1, May 2025 estimates), DOL LCA/PERM filing counts per SOC, and the ESCO crosswalk.
Deterministic: same inputs, same bytes."""
import csv, collections, json, os
RAW = os.environ.get("TRAINEE_DATA_RAW", os.path.expanduser("~/trainee-data-raw"))
OUT = os.path.join(os.path.dirname(__file__), "..", "occupations.json")
D = f"{RAW}/onet/db_30_2_text"
def rows(name):
    with open(f"{D}/{name}.txt", encoding="utf-8") as f:
        yield from csv.DictReader(f, delimiter="\t", quoting=csv.QUOTE_NONE)
occ = {r["O*NET-SOC Code"]: {"code": r["O*NET-SOC Code"], "title": r["Title"], "description": r["Description"]} for r in rows("Occupation Data")}
jz = {r["O*NET-SOC Code"]: int(r["Job Zone"]) for r in rows("Job Zones")}
cat = {(r["Element ID"], r["Scale ID"], r["Category"]): r["Category Description"] for r in rows("Education, Training, and Experience Categories")}
edu = collections.defaultdict(list)
for r in rows("Education, Training, and Experience"):
    if r["Scale ID"] == "RL": edu[r["O*NET-SOC Code"]].append((float(r["Data Value"]), int(r["Category"])))
imp = {(r["O*NET-SOC Code"], r["Task ID"]): float(r["Data Value"]) for r in rows("Task Ratings") if r["Scale ID"] == "IM"}
tasks = collections.defaultdict(list)
for r in rows("Task Statements"):
    tasks[r["O*NET-SOC Code"]].append((-(imp.get((r["O*NET-SOC Code"], r["Task ID"]), 0)), r["Task Type"] != "Core", r["Task ID"], r["Task"]))
def scored(name, n, floor):
    out = collections.defaultdict(list)
    for r in rows(name):
        if r["Scale ID"] == "IM" and r.get("Recommend Suppress") != "Y": out[r["O*NET-SOC Code"]].append((-float(r["Data Value"]), r["Element Name"]))
    return {k: [e for v, e in sorted(x) if -v >= floor][:n] for k, x in out.items()}
skills, know = scored("Skills", 8, 3.0), scored("Knowledge", 6, 3.0)
tech = collections.defaultdict(list)
for r in rows("Technology Skills"):
    tech[r["O*NET-SOC Code"]].append((r["Hot Technology"] != "Y", r["In Demand"] != "Y", r["Example"]))
titles = collections.defaultdict(list)
for r in rows("Sample of Reported Titles"): titles[r["O*NET-SOC Code"]].append(r["Reported Job Title"])
dwa_title = {r["DWA ID"]: r["DWA Title"] for r in rows("DWA Reference")}
dwas = collections.defaultdict(collections.Counter)
for r in rows("Tasks to DWAs"): dwas[r["O*NET-SOC Code"]][r["DWA ID"]] += 1
esco = collections.defaultdict(list)
with open(f"{RAW}/esco/onet_esco.csv", encoding="utf-8-sig") as f:
    lines = f.read().splitlines()
start = next(i for i, l in enumerate(lines) if l.startswith("O*NET Id,"))
for r in csv.DictReader(lines[start:]):
    if r["O*NET Id"] and r["ESCO or ISCO URI"]:
        esco[r["O*NET Id"]].append({"uri": r["ESCO or ISCO URI"], "title": r["ESCO or ISCO Title"], "match": r["Type of Match"]})
wages = json.load(open(f"{RAW}/bls/oews_cache.json"))
dol = json.load(open(f"{RAW}/derived/dol_by_soc.json")) if os.path.exists(f"{RAW}/derived/dol_by_soc.json") else {"lca": {}, "perm": {}}
out = []
for code in sorted(occ):
    o = occ[code]; soc = code[:7].replace("-", "")
    e = sorted(edu.get(code, []), key=lambda x: (-x[0], x[1]))
    w = wages.get(soc)
    l, p = dol["lca"].get(soc), dol["perm"].get(soc)
    out.append({**o,
      "job_zone": jz.get(code),
      "entry_education": cat.get(("2.D.1", "RL", str(e[0][1]))) if e and e[0][0] > 0 else None,
      "entry_education_share_pct": round(e[0][0], 1) if e and e[0][0] > 0 else None,
      "sample_titles": titles.get(code, [])[:6],
      "top_tasks": [t[3] for t in sorted(tasks.get(code, []))[:8]],
      "top_skills": skills.get(code, []), "top_knowledge": know.get(code, []),
      "technology": list(dict.fromkeys(t[2] for t in sorted(tech.get(code, []))))[:12],
      "work_activities": [dwa_title[d] for d, _ in sorted(dwas.get(code, {}).items(), key=lambda x: (-x[1], x[0]))[:8]],
      "bls": {"soc": soc, "median_annual_wage_usd": int(w["median_annual"]) if w and w.get("median_annual", "-").isdigit() else None,
              "wage_year": w["year"] if w else None, "wage_status": "ok" if w and w.get("median_annual", "-").isdigit() else ("not_published" if soc in wages else "not_fetched"),
              "outlook": None},
      "dol_foreign_labor": {"lca_cases": l["cases"] if l else 0, "lca_certified": l["certified"] if l else 0, "lca_median_offered_annual_usd": l["median_offered_annual"] if l else None,
                            "perm_cases": p["cases"] if p else 0, "perm_certified": p["certified"] if p else 0},
      "esco": esco.get(code, [])[:5],
    })
json.dump({"source_note": "See README.md for sources, licenses and dates.", "count": len(out), "occupations": out}, open(OUT, "w"), ensure_ascii=False, indent=0, sort_keys=False)
st = collections.Counter(o["bls"]["wage_status"] for o in out)
print("occupations", len(out), "wages", dict(st), "esco", sum(1 for o in out if o["esco"]), "lca>0", sum(1 for o in out if o["dol_foreign_labor"]["lca_cases"]), "edu", sum(1 for o in out if o["entry_education"]))
