"""Step 6: intents that come from structure, not from questions: O*NET detailed work activities (on-the-job work help), one
"explore this occupation" intent per O*NET occupation, and the career-center topic grids (curated_topics.py).
Output (OUTSIDE the repo; 07 assembles): $RAW/derived/structured_intents.jsonl"""
import collections, csv, json, os, sys
sys.path.insert(0, os.path.dirname(__file__))
import curated_topics as T
RAW = os.environ.get("TRAINEE_DATA_RAW", os.path.expanduser("~/trainee-data-raw"))
D = f"{RAW}/onet/db_30_2_text"
def rows(name):
    with open(f"{D}/{name}.txt", encoding="utf-8") as f: yield from csv.DictReader(f, delimiter="\t", quoting=csv.QUOTE_NONE)
gwa = {r["Element ID"]: r["Element Name"] for r in rows("Content Model Reference")}
occ_per_dwa = collections.Counter()
seen = set()
for r in rows("Tasks to DWAs"):
    if (r["O*NET-SOC Code"], r["DWA ID"]) not in seen: seen.add((r["O*NET-SOC Code"], r["DWA ID"])); occ_per_dwa[r["DWA ID"]] += 1
out = []
for r in sorted(rows("DWA Reference"), key=lambda r: r["DWA ID"]):
    t = r["DWA Title"].rstrip(".")
    verb = t[0].lower() + t[1:]
    out.append({"family": "on_the_job", "sub_family": "doing-the-work: " + gwa.get(r["Element ID"], r["Element ID"]).lower(),
      "label": f"Do this work task well: {t}", "example_text": f"part of my job now is to {verb}. how do i do that well and not look new at it?",
      "source": "onet_dwa", "source_ref": r["DWA ID"], "frequency": {"signal": "onet_occupations_with_activity", "occupations": occ_per_dwa[r["DWA ID"]]}})
titles = collections.defaultdict(list)
for r in rows("Sample of Reported Titles"):
    titles[r["O*NET-SOC Code"]].append((r["Shown in My Next Move"] != "Y", r["Reported Job Title"]))
for r in sorted(rows("Occupation Data"), key=lambda r: r["O*NET-SOC Code"]):
    c = r["O*NET-SOC Code"]; t = sorted(titles.get(c, []))
    name = t[0][1] if t else r["Title"]
    out.append({"family": "career_change_upskilling", "sub_family": "explore-an-occupation", "label": f"Explore becoming a {name} ({r['Title']})",
      "example_text": f"what would it take for me to become a {name.lower()}? like school, pay, and how long it takes",
      "source": "onet_occupation", "source_ref": c, "frequency": {"signal": "none_structural"}})
def grid(fam, sub, items, actions, key):
    for it in items:
        for lab, txt in actions:
            out.append({"family": fam, "sub_family": sub, "label": lab.format(**{key: it}), "example_text": txt.format(**{key: it}),
                        "source": "career_center_grid", "source_ref": f"{sub}:{it}", "frequency": {"signal": "none_curated"}})
grid("students", "lms-and-online-courses", T.LMS, T.LMS_ACTIONS, "p")
grid("students", "homework-exams-grades", T.SUBJECTS, T.HOMEWORK_ACTIONS, "s")
grid("students", "majors-degrees-and-programs", T.MAJORS, T.MAJOR_ACTIONS, "m")
grid("immigration_work_auth", "us-work-authorization-types", T.US_AUTH, T.US_AUTH_Q, "v")
grid("immigration_work_auth", "country-work-routes", T.COUNTRY_ROUTES, T.COUNTRY_Q, "v")
grid("layoffs_unemployment", "unemployment-benefits", T.STATES, T.STATE_Q, "st")
for fam, sub, lab, txt in T.TOPICS:
    out.append({"family": fam, "sub_family": sub, "label": lab, "example_text": txt, "source": "career_center_topic", "source_ref": None, "frequency": {"signal": "none_curated"}})
with open(f"{RAW}/derived/structured_intents.jsonl", "w") as f:
    for o in out: f.write(json.dumps(o, ensure_ascii=False) + "\n")
print(collections.Counter(o["source"] for o in out), len(out))
