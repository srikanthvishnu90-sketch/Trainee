#!/usr/bin/env bash
# S3 subscription sitting (D-091): 5 passes of the dev set on the owner's Claude subscription, at one trunk SHA.
#
#   bash scripts/release/sitting.sh <40-hex sha>        # creates ~/trainee-s3-<sha> (detached) and runs the passes
#
# Stops early when a pass has more than one failure (the bar is 37/38 on every pass). Prints "PASS n RESULT a / b [ids]"
# per pass and "=== SITTING DONE" at the end. Pack and push the record with scripts/release/pack-sitting.sh.
# Keep the machine quiet while this runs: no full suites, load tests or Playwright sweeps (docs/memory/conventions.md).
set -uo pipefail
SHA="${1:?usage: sitting.sh <40-hex sha>}"
[[ "$SHA" =~ ^[0-9a-f]{40}$ ]] || { echo "need a full 40-hex SHA" >&2; exit 2; }
REPO_DIR="${REPO_DIR:-$HOME/repos/Trainee}"
WT="${SITTING_DIR:-$HOME/trainee-s3-$SHA}"
[ -d "$WT" ] || git -C "$REPO_DIR" worktree add --detach "$WT" "$SHA" || exit 1
cd "$WT" || exit 1
for p in 1 2 3 4 5; do
  echo "=== PASS $p start $(date -u)"
  # Subscription only: never let an API key reach the eval (the CLI must report apiKeySource none).
  env -u ANTHROPIC_API_KEY -u ANTHROPIC_AUTH_TOKEN deno run -A evals/career/run.ts --subscription --brain staged --set dev \
    --label "s3sub-$SHA-p$p" || { echo "PASS $p exited nonzero"; break; }
  f="evals/career/results/s3sub-$SHA-p$p.json"
  python3 -c "import json;d=json.load(open('$f'));print('PASS $p RESULT',d['passed'],'/',d['total'],[i['id'] for i in d['items'] if not i['pass']])"
  n=$(python3 -c "import json;d=json.load(open('$f'));print(d['total']-d['passed'])")
  if [ "$n" -gt 1 ]; then echo "PASS $p BELOW BAR ($n fails) - stopping"; break; fi
done
echo "=== SITTING DONE $(date -u)"
