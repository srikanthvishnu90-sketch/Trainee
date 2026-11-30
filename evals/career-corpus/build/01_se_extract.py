"""Step 1: Stack Exchange dumps (2024-04-06, CC BY-SA 4.0) -> question metadata, OUTSIDE the repo.
Keeps only: site, title, tags, score, view count, answer count, year. No user ids, no bodies, no post ids leave this step.
Output: $RAW/derived/se_questions.jsonl (not committed)."""
import html, json, os, re, xml.etree.ElementTree as ET
RAW = os.environ.get("TRAINEE_DATA_RAW", os.path.expanduser("~/trainee-data-raw"))
SITES = ["workplace", "academia", "freelancing", "expatriates"]
out = open(f"{RAW}/derived/se_questions.jsonl", "w")
for site in SITES:
    n = 0
    for _, el in ET.iterparse(f"{RAW}/se/x_{site}/Posts.xml", events=("end",)):
        if el.tag != "row": continue
        a = el.attrib
        if a.get("PostTypeId") == "1" and a.get("Title"):
            tags = re.findall(r"[^|<>]+", a.get("Tags", ""))
            out.write(json.dumps({"site": site, "title": html.unescape(a["Title"]), "tags": tags, "score": int(a.get("Score", 0)),
                "views": int(a.get("ViewCount", 0) or 0), "answers": int(a.get("AnswerCount", 0) or 0),
                "closed": bool(a.get("ClosedDate")), "year": int(a.get("CreationDate", "0000")[:4])}) + "\n"); n += 1
        el.clear()
    print(site, n)
