# Resumable fetch of OEWS national annual median wage (datatype 13) via the keyless BLS Public Data API v1.
# v1 limits: 25 queries/day, 25 series/query. Cache: ~/trainee-data-raw/bls/oews_cache.json
import json, os, sys, time, urllib.request
RAW = os.environ.get("TRAINEE_DATA_RAW", os.path.expanduser("~/trainee-data-raw"))
cache_p = f"{RAW}/bls/oews_cache.json"
cache = json.load(open(cache_p)) if os.path.exists(cache_p) else {}
socs = set()
for i, line in enumerate(open(f"{RAW}/onet/db_30_2_text/Occupation Data.txt", encoding="utf-8")):
    if i == 0: continue
    socs.add(line.split("\t")[0][:7].replace("-", ""))
todo = sorted(s for s in socs if s not in cache)
maxq = int(sys.argv[1]) if len(sys.argv) > 1 else 23
print(len(socs), "socs;", len(todo), "todo")
for q in range(maxq):
    batch = todo[q*25:(q+1)*25]
    if not batch: break
    ids = [f"OEUN0000000000000{s}13" for s in batch]
    req = urllib.request.Request("https://api.bls.gov/publicAPI/v1/timeseries/data/", data=json.dumps({"seriesid": ids}).encode(), headers={"Content-Type": "application/json"})
    d = json.load(urllib.request.urlopen(req, timeout=60))
    if d.get("status") != "REQUEST_SUCCEEDED":
        print("stop:", d.get("status"), d.get("message")); break
    for s in d["Results"]["series"]:
        soc = s["seriesID"][17:23]
        pts = [p for p in s["data"] if p.get("latest") == "true"] or s["data"]
        cache[soc] = {"median_annual": pts[0]["value"], "year": pts[0]["year"]} if pts else None
    json.dump(cache, open(cache_p, "w"))
    print("q", q, "cached", len(cache)); time.sleep(1)
