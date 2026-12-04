#!/usr/bin/env python3
"""Weekly shipping log for Trainee, from git history only (no guesses, no network unless --gh).

    python3 scripts/metrics/shipping-log.py [--weeks 12] [--out docs/metrics/shipping-log.md] [--gh]

Per ISO week:
  product PRs   merges into trunk ("Merge pull request #N") that are not ledger-only PRs
  ledger PRs    "S2 ledger: ..." squash merges (review evidence landing)
  lines +/-     added/removed lines of the product merges (diff against the first parent)
  releases      release PRs merged into release/production
  deploys       production deploy runs and how many succeeded (only with --gh; needs `gh` logged in)
Quality trend:
  S3 sittings   every subscription sitting on origin/ci/brain-eval: passes, worst pass, verdict at the 37/38 bar
  regress gate  evals/baselines/regress-history.jsonl, appended by scripts/evals/regress.sh
"""
import argparse, collections, datetime as dt, json, os, re, subprocess, sys

def git(*args):
    return subprocess.run(["git", *args], capture_output=True, text=True, check=True).stdout

def week_of(iso):
    d = dt.datetime.fromisoformat(iso.replace("Z", "+00:00"))
    y, w, _ = d.isocalendar()
    return f"{y}-W{w:02d}"

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--weeks", type=int, default=12)
    ap.add_argument("--out", default="docs/metrics/shipping-log.md")
    ap.add_argument("--gh", action="store_true", help="also count production deploy runs with gh")
    ap.add_argument("--trunk", default="origin/trunk")
    ap.add_argument("--release", default="origin/release/production")
    ap.add_argument("--evidence", default="origin/ci/brain-eval")
    a = ap.parse_args()
    since = f"{a.weeks} weeks ago"
    rows = collections.OrderedDict()
    def row(w):
        return rows.setdefault(w, {"prs": 0, "ledger": 0, "add": 0, "del": 0, "releases": 0, "deploys": 0, "deploys_ok": 0})

    for line in git("log", a.trunk, "--first-parent", f"--since={since}", "--format=%H%x09%cI%x09%P%x09%s").splitlines():
        sha, when, parents, subj = line.split("\t", 3)
        w = week_of(when)
        if subj.startswith("S2 ledger"):
            row(w)["ledger"] += 1
        elif subj.startswith("Merge pull request #") or re.search(r"\(#\d+\)$", subj):
            # merge commits and squash merges ("<title> (#N)") both count
            r = row(w); r["prs"] += 1
            first = parents.split()[0]
            stat = git("diff", "--shortstat", first, sha)
            m = re.search(r"(\d+) insertion", stat); r["add"] += int(m.group(1)) if m else 0
            m = re.search(r"(\d+) deletion", stat); r["del"] += int(m.group(1)) if m else 0

    for line in git("log", a.release, "--first-parent", f"--since={since}", "--format=%cI%x09%s").splitlines():
        when, subj = line.split("\t", 1)
        if subj.startswith("Merge pull request #"):
            # A release is a release-cut branch (or trunk itself) merged in. Before the release path existed, feature
            # PRs merged straight into release/production; those are counted apart, not as releases.
            if re.search(r" from \S+/(release-cut/\S+|trunk)$", subj):
                row(week_of(when))["releases"] += 1
            else:
                row(week_of(when))["direct"] = row(week_of(when)).get("direct", 0) + 1

    if a.gh:
        out = subprocess.run(["gh", "run", "list", "--workflow=deploy-production.yml", "-L", "200",
                              "--json", "createdAt,conclusion"], capture_output=True, text=True, check=True).stdout
        cutoff = dt.datetime.now(dt.timezone.utc) - dt.timedelta(weeks=a.weeks)
        for r in json.loads(out):
            d = dt.datetime.fromisoformat(r["createdAt"].replace("Z", "+00:00"))
            if d >= cutoff:
                x = row(week_of(r["createdAt"])); x["deploys"] += 1; x["deploys_ok"] += r["conclusion"] == "success"

    sittings = []
    try:
        for path in git("ls-tree", "-r", "--name-only", a.evidence, "evals/career/subscription").splitlines():
            if not path.endswith(".json"):
                continue
            d = json.loads(git("show", f"{a.evidence}:{path}"))
            passes = [(p.get("passed"), p.get("total")) for p in d.get("passes", [])]
            when = path.rsplit("/", 1)[-1].replace(".json", "")
            worst = min((p for p, _ in passes), default=None)
            total = passes[0][1] if passes else None
            meets = len(passes) == 5 and all(p * 100 >= t * 95 for p, t in passes)
            sittings.append((when, d.get("sha", "")[:9], passes, worst, total, meets))
    except subprocess.CalledProcessError:
        pass
    sittings.sort()

    regress = []
    hist = "evals/baselines/regress-history.jsonl"
    if os.path.exists(hist):
        for l in open(hist):
            l = l.strip()
            if l:
                regress.append(json.loads(l))

    o = []
    o.append("# Shipping log\n")
    o.append(f"Generated {dt.datetime.now(dt.timezone.utc).strftime('%Y-%m-%d %H:%M UTC')} by `scripts/metrics/shipping-log.py` "
             f"from `{a.trunk}`, `{a.release}` and `{a.evidence}`. Every number below comes from git"
             f"{' and gh' if a.gh else ''}.\n")
    o.append("## Weekly throughput\n")
    hdr = "| ISO week | product PRs merged | review (ledger) PRs | raw lines + | raw lines − | releases | direct-to-release PRs | "
    hdr = hdr.rstrip() + (" deploy runs (ok) |" if a.gh else "")
    o.append(hdr); o.append("|---|---|---|---|---|---|---|" + ("---|" if a.gh else ""))
    for w in sorted(rows):
        r = rows[w]
        line = f"| {w} | {r['prs']} | {r['ledger']} | {r['add']:,} | {r['del']:,} | {r['releases']} | {r.get('direct', 0)} |"
        if a.gh:
            line += f" {r['deploys']} ({r['deploys_ok']}) |"
        o.append(line)
    tp = sum(r["prs"] for r in rows.values()); tr = sum(r["releases"] for r in rows.values())
    o.append(f"\nTotal over {len(rows)} active weeks: {tp} product PRs, {tr} releases. Raw lines include generated bundles and data files.\n")
    o.append("## Release quality: S3 subscription sittings (bar: every pass ≥ 95%, 37/38)\n")
    if sittings:
        o.append("| recorded | candidate | passes | worst | verdict |"); o.append("|---|---|---|---|---|")
        for when, sha, passes, worst, total, meets in sittings:
            ps = ", ".join(f"{p}" for p, _ in passes)
            o.append(f"| {when[:16]} | `{sha}` | {ps} of {total} | {worst} | {'meets' if meets else 'below'} |")
        o.append(f"\n{sum(1 for s in sittings if s[5])} of {len(sittings)} sittings met the bar.\n")
    else:
        o.append(f"No sittings readable on `{a.evidence}` (fetch it first: `git fetch origin ci/brain-eval`).\n")
    o.append("## Regression gate trend (`scripts/evals/regress.sh`, $0, deterministic)\n")
    if regress:
        o.append("| run | commit | mass-apply mean | MUST passed | slop clean | slop variants | same action |")
        o.append("|---|---|---|---|---|---|---|")
        for r in regress:
            o.append(f"| {r.get('run_at','')[:16]} | `{r.get('commit','')[:9]}` | {r.get('ma_mean')} | {r.get('ma_must_passed')}/{r.get('ma_must_total')} | "
                     f"{r.get('slop_clean','-')} | {r.get('slop_variant','-')} | {r.get('slop_same_action','-')} |")
    else:
        o.append("No runs recorded yet.\n")
    os.makedirs(os.path.dirname(a.out) or ".", exist_ok=True)
    open(a.out, "w").write("\n".join(o) + "\n")
    print(f"wrote {a.out}: {tp} product PRs and {tr} releases over {len(rows)} weeks; {len(sittings)} sittings")

if __name__ == "__main__":
    sys.exit(main())
