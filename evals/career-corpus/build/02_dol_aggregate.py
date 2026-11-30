"""Step 2: DOL OFLC LCA and PERM disclosure files (public, US DOL) -> per-SOC aggregates, OUTSIDE the repo.
Only counts and wage medians per 6-digit SOC code are kept. No employer, attorney, agent or worker field leaves this step.
Output: $RAW/derived/dol_by_soc.json"""
import json, os, statistics, sys
from openpyxl import load_workbook
RAW = os.environ.get("TRAINEE_DATA_RAW", os.path.expanduser("~/trainee-data-raw"))
def norm_soc(s):
    s = str(s or "").strip().replace("-", "").replace(".", "")
    return s[:6] if len(s) >= 6 and s[:6].isdigit() else None
def annual(w, unit):
    try: w = float(str(w).replace(",", "").replace("$", ""))
    except Exception: return None
    m = {"Year": 1, "Hour": 2080, "Week": 52, "Bi-Weekly": 26, "Month": 12}.get(str(unit or "").strip(), None)
    return w * m if m else None
def scan(path, soc_keys, status_key, wage_key, unit_key, label):
    wb = load_workbook(path, read_only=True); ws = wb.worksheets[0]
    rows = ws.iter_rows(values_only=True); head = [str(h or "").strip().upper() for h in next(rows)]
    ix = {k: head.index(k) for k in head}
    sk = next(k for k in soc_keys if k in ix)
    agg = {}; n = 0
    for r in rows:
        n += 1
        soc = norm_soc(r[ix[sk]])
        if not soc: continue
        a = agg.setdefault(soc, {"cases": 0, "certified": 0, "wages": []})
        a["cases"] += 1
        if "CERTIFIED" in str(r[ix[status_key]] or "").upper(): a["certified"] += 1
        if wage_key in ix:
            w = annual(r[ix[wage_key]], r[ix[unit_key]] if unit_key in ix else "Year")
            if w and 10000 < w < 2000000: a["wages"].append(w)
    print(label, "rows", n, "socs", len(agg), file=sys.stderr)
    return {s: {"cases": a["cases"], "certified": a["certified"], "median_offered_annual": round(statistics.median(a["wages"])) if a["wages"] else None} for s, a in agg.items()}
out = {
  "lca": scan(f"{RAW}/dol/LCA_FY2026_Q4.xlsx", ["SOC_CODE"], "CASE_STATUS", "WAGE_RATE_OF_PAY_FROM", "WAGE_UNIT_OF_PAY", "LCA"),
  "perm": scan(f"{RAW}/dol/PERM_FY2026_Q4.xlsx", ["PWD_SOC_CODE", "SOC_CODE", "PW_SOC_CODE"], "CASE_STATUS", "WAGE_OFFER_FROM", "WAGE_OFFER_UNIT_OF_PAY", "PERM"),
}
json.dump(out, open(f"{RAW}/derived/dol_by_soc.json", "w"))
