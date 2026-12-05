#!/usr/bin/env bash
# Runs the $0 eval twice on the same commit and fails if any scenario differs between the runs (a flaky scenario,
# like MA14 on 2026-12-04, which was found by luck). Nightly in CI (.github/workflows/eval-flake.yml).
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
R=evals/career/mass-apply-conversations/results
export PGBIN="${PGBIN:-$(dirname "$(command -v postgres 2>/dev/null || echo /opt/homebrew/opt/postgresql@16/bin/postgres)")}"
T="${TMPDIR_REGRESS:-/tmp/fl$$}"; mkdir -p "$T"; trap 'rm -rf "$T"' EXIT
for n in 1 2; do
  L="flake$n-$(git rev-parse --short HEAD)-$(date -u +%Y%m%d%H%M%S)"
  env -u ANTHROPIC_API_KEY -u ANTHROPIC_AUTH_TOKEN TMPDIR="$T" deno run -A evals/career/mass-apply-conversations/run.ts --label "$L" >"$T/ma$n.log" 2>&1 || { tail -30 "$T/ma$n.log"; exit 1; }
  env -u ANTHROPIC_API_KEY -u ANTHROPIC_AUTH_TOKEN TMPDIR="$T" deno run -A evals/career/mass-apply-conversations/slop.ts --label "$L" >"$T/slop$n.log" 2>&1 || { tail -30 "$T/slop$n.log"; exit 1; }
  eval "L$n=$L"
done
python3 scripts/evals/score.py flake "$R/$L1.json" "$R/slop-$L1.json" "$R/$L2.json" "$R/slop-$L2.json"
