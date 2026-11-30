"""Step 5: fresh wording for each Stack Exchange cluster: a short intent label and an example text message.
Model: Claude Haiku through the subscription CLI only (claude -p, API key variables removed, 1 stream, no tools).
The model sees keyphrases and up to 3 public titles; it must write new words. Every output is checked: any 6-word run shared
with a cluster title is rejected (the cluster then gets a deterministic template instead). Cache: $RAW/derived/labels_cache.json.
Run:  python3 05_label.py [max_calls]"""
import hashlib, json, os, re, subprocess, sys, time
RAW = os.environ.get("TRAINEE_DATA_RAW", os.path.expanduser("~/trainee-data-raw"))
CACHE = f"{RAW}/derived/labels_cache.json"
BATCH = 100
def cid(c): return hashlib.sha1((c["family"] + "|" + c["sub_family"] + "|" + "|".join(c["sample_titles"])).encode()).hexdigest()[:12]
def grams(s, n=6):
    w = re.findall(r"[a-z0-9']+", s.lower()); return {" ".join(w[i:i+n]) for i in range(len(w) - n + 1)}
def copied(text, titles): return any(grams(text) & grams(t) for t in titles)
PROMPT = """You are building a taxonomy of career-help needs for a texting career assistant.
Below are clusters of real public questions (family / sub-family, keyphrases, sample titles). For EACH cluster write:
- "label": the underlying need as a short generic phrase, 4-10 words, starting with a verb or noun (e.g. "Negotiate salary after a verbal offer").
- "text": one message a person might text the assistant about this need: first person, casual, 8-30 words, specific but invented.
Rules: write NEW wording; never copy or closely paraphrase a title; no real names of people; no usernames; keep companies generic.
Return ONLY a JSON array, one object per cluster, in order: [{"id": "...", "label": "...", "text": "..."}].

"""
def call(batch):
    lines = [json.dumps({"id": cid(c), "where": f"{c['family']} / {c['sub_family']}", "keyphrases": c["keyphrases"][:6], "titles": c["sample_titles"][:3]}, ensure_ascii=False) for c in batch]
    env = {k: v for k, v in os.environ.items() if k not in ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN")}
    p = subprocess.run(["claude", "-p", "--model", "haiku", "--output-format", "json", "--tools", "", "--strict-mcp-config"],
                       input=PROMPT + "\n".join(lines), capture_output=True, text=True, env=env, timeout=600, cwd="/tmp")
    res = json.loads(p.stdout)["result"]
    m = re.search(r"\[.*\]", res, re.S)
    return json.loads(m.group(0)) if m else []
def main():
    maxc = int(sys.argv[1]) if len(sys.argv) > 1 else 10**6
    cl = [json.loads(l) for l in open(f"{RAW}/derived/se_clusters.jsonl")]
    cache = json.load(open(CACHE)) if os.path.exists(CACHE) else {}
    # most-viewed clusters first, so a capped run labels the highest-demand intents
    todo = sorted((c for c in cl if cid(c) not in cache), key=lambda c: (-c["views_sum"], cid(c)))
    print(len(cl), "clusters;", len(todo), "to label", file=sys.stderr)
    for k in range(0, min(len(todo), maxc * BATCH), BATCH):
        b = todo[k:k+BATCH]; byid = {cid(c): c for c in b}
        try: got = call(b)
        except Exception as e:
            print("call failed:", repr(e)[:200], file=sys.stderr); time.sleep(20); continue
        ok = 0
        for g in got:
            c = byid.get(str(g.get("id")))
            if not c or not g.get("label") or not g.get("text"): continue
            bad = copied(g["text"], c["sample_titles"]) or copied(g["label"], c["sample_titles"])
            cache[cid(c)] = {"label": g["label"].strip(), "text": g["text"].strip(), "status": "rejected_copy" if bad else "model"}; ok += 1
        json.dump(cache, open(CACHE, "w"))
        print(f"batch {k // BATCH}: {ok}/{len(b)} labelled; cache {len(cache)}", file=sys.stderr)
if __name__ == "__main__": main()
