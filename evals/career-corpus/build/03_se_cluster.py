"""Step 3: classify SE questions into the taxonomy and cluster each sub-family into intents (deterministic, seed 20261129).
TF-IDF over title words and tags; KMeans with k = ceil(n / 8) per sub-family; near-duplicate clusters (centroid cosine >= 0.8)
merge. Output (OUTSIDE the repo, it holds sample titles for labelling): $RAW/derived/se_clusters.jsonl"""
import collections, json, math, os, re, sys
import numpy as np
from sklearn.cluster import KMeans
from sklearn.feature_extraction.text import TfidfVectorizer
sys.path.insert(0, os.path.dirname(__file__))
from taxonomy import classify, keep
RAW = os.environ.get("TRAINEE_DATA_RAW", os.path.expanduser("~/trainee-data-raw"))
SEED, PER = 20261129, 8
qs = [json.loads(l) for l in open(f"{RAW}/derived/se_questions.jsonl")]
qs = [q for q in qs if keep(q)]
groups = collections.defaultdict(list)
for q in qs: groups[classify(q)].append(q)
# privacy: keyphrases come only from words used in >= 15 questions overall (no names, no one-off identifiers)
df = collections.Counter(w for q in qs for w in set(re.findall(r"[a-z][a-z0-9+#'-]+", q["title"].lower())))
tagdf = collections.Counter(t for q in qs for t in q["tags"])
out = open(f"{RAW}/derived/se_clusters.jsonl", "w"); total = 0
for (fam, sub) in sorted(groups):
    g = sorted(groups[(fam, sub)], key=lambda q: (-q["views"], q["title"]))
    docs = [q["title"] + " " + " ".join("tag_" + t.replace("-", "_") for t in q["tags"]) for q in g]
    vec = TfidfVectorizer(stop_words="english", token_pattern=r"[A-Za-z][A-Za-z0-9+#'_-]+", sublinear_tf=True, min_df=2)
    try: X = vec.fit_transform(docs)
    except ValueError: X = None
    k = max(1, math.ceil(len(g) / PER))
    if X is None or X.shape[1] == 0 or k == 1: labels = np.zeros(len(g), int); k = 1
    else: labels = KMeans(n_clusters=k, n_init=1, max_iter=60, random_state=SEED).fit_predict(X)
    vocab = np.array(vec.get_feature_names_out()) if X is not None else np.array([])
    cl = collections.defaultdict(list)
    for i, l in enumerate(labels): cl[int(l)].append(i)
    cents = {c: np.asarray(X[ix].mean(axis=0)).ravel() if X is not None else None for c, ix in cl.items()}
    # merge near-duplicate clusters
    keys = sorted(cl, key=lambda c: -len(cl[c])); merged = {}
    for i, a in enumerate(keys):
        if a in merged or cents[a] is None: continue
        for b in keys[i+1:]:
            if b in merged: continue
            na, nb = np.linalg.norm(cents[a]), np.linalg.norm(cents[b])
            if na and nb and float(cents[a] @ cents[b]) / (na * nb) >= 0.8: merged[b] = a
    for b, a in merged.items(): cl[a] += cl.pop(b)
    for c in sorted(cl, key=lambda c: -sum(g[i]["views"] for i in cl[c])):
        ix = cl[c]; mem = [g[i] for i in ix]
        cen = np.asarray(X[ix].mean(axis=0)).ravel() if X is not None else None
        terms = []
        if cen is not None:
            for j in np.argsort(-cen)[:25]:
                t = vocab[j]
                if t.startswith("tag_"):
                    tt = t[4:].replace("_", "-")
                    if tagdf[tt] >= 15: terms.append("#" + tt)
                elif df[t] >= 15: terms.append(t)
        tags = collections.Counter(t for q in mem for t in q["tags"] if tagdf[t] >= 15)
        out.write(json.dumps({"family": fam, "sub_family": sub, "size": len(mem), "score_sum": sum(q["score"] for q in mem),
            "views_sum": sum(q["views"] for q in mem), "answers_sum": sum(q["answers"] for q in mem),
            "sites": dict(collections.Counter(q["site"] for q in mem)), "years": [min(q["year"] for q in mem), max(q["year"] for q in mem)],
            "keyphrases": terms[:8], "top_tags": [t for t, _ in tags.most_common(5)],
            "sample_titles": [q["title"] for q in sorted(mem, key=lambda q: -q["views"])[:4]]}) + "\n"); total += 1
    print(f"{fam}/{sub}: {len(g)} q -> {len(cl)} clusters", file=sys.stderr)
print("clusters", total, "questions", len(qs), file=sys.stderr)
