#!/usr/bin/env bash
# The $0 regression gate: runs the two deterministic product evals, scores them, and fails if any metric drops below
# the baseline committed in evals/baselines/regress-baseline.json.
#
#   bash scripts/evals/regress.sh                    # run, score, compare (exit 1 on regression)
#   bash scripts/evals/regress.sh --update-baseline  # run, score, and write the new baseline (only after a reviewed improvement)
#   SKIP_RUN=1 MA=<ma.json> SLOP=<slop.json> bash scripts/evals/regress.sh   # score existing results
#
# What runs (no model calls, no network beyond 127.0.0.1, about 1-3 minutes plus the slop variants):
#   evals/career/mass-apply-conversations/run.ts   15 mass-apply conversation scenarios through the real handler
#   evals/career/mass-apply-conversations/slop.ts  each scenario rewritten into texting slop (seed 20261129, 5 variants)
#   scripts/evals/feel.ts                          the feel check over the mass-apply replies (no model calls)
# Needs Deno and Postgres 16 binaries (PGBIN, or on PATH).
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
BASE=evals/baselines/regress-baseline.json
HIST=evals/baselines/regress-history.jsonl
LABEL="regress-$(git rev-parse --short HEAD)-$(date -u +%Y%m%d%H%M%S)"
R=evals/career/mass-apply-conversations/results
export PGBIN="${PGBIN:-$(dirname "$(command -v postgres 2>/dev/null || echo /opt/homebrew/opt/postgresql@16/bin/postgres)")}"
T="${TMPDIR_REGRESS:-/tmp/rg$$}"; mkdir -p "$T"      # short: Postgres puts its socket here (103-byte limit on macOS)
trap 'rm -rf "$T"' EXIT
if [ -z "${SKIP_RUN:-}" ]; then
  env -u ANTHROPIC_API_KEY -u ANTHROPIC_AUTH_TOKEN TMPDIR="$T" deno run -A evals/career/mass-apply-conversations/run.ts --label "$LABEL" >"$T/ma.log" 2>&1 \
    || { tail -40 "$T/ma.log"; echo "mass-apply runner failed"; exit 1; }
  env -u ANTHROPIC_API_KEY -u ANTHROPIC_AUTH_TOKEN TMPDIR="$T" deno run -A evals/career/mass-apply-conversations/slop.ts --label "$LABEL" >"$T/slop.log" 2>&1 \
    || { tail -40 "$T/slop.log"; echo "slop runner failed"; exit 1; }
  MA="$R/$LABEL.json"; SLOP="$R/slop-$LABEL.json"
  grep -E "^MA[0-9]+ |mean" "$T/ma.log" | sed 's/^/  /' || true
fi
mkdir -p evals/baselines
# The $0 feel check over the mass-apply replies: the owner's S-caps, gated in the regression direction (no reply or
# scenario gains words or questions; a new reply is held to its S-cap); the earlier length/points checks are reported.
deno run -A scripts/evals/feel.ts "$MA" "$T/feel.json"
python3 scripts/evals/score.py collect "$MA" "$SLOP" "$T/scores.json" "$T/feel.json"
# History is recorded only when asked (RECORD=1, as CI does) or when the baseline moves, so a local run leaves no diff.
if [ -n "${RECORD:-}" ] || [ "${1:-}" = "--update-baseline" ]; then
  python3 -c "import json;d=json.load(open('$T/scores.json'));print(json.dumps(d,sort_keys=True))" >> "$HIST"
fi
if [ "${1:-}" = "--update-baseline" ]; then
  cp "$T/scores.json" "$BASE"; echo "baseline written: $BASE"; exit 0
fi
[ -f "$BASE" ] || { echo "no baseline at $BASE: run with --update-baseline first"; exit 1; }
python3 scripts/evals/score.py compare "$T/scores.json" "$BASE"
