#!/usr/bin/env bash
# Packs a finished S3 sitting and pushes it to ci/brain-eval, WHATEVER the verdict.
#
#   bash scripts/release/pack-sitting.sh <40-hex sha>
#
# The first sitting recorded for a reply-code and eval-code tree decides (D-091), so a below-bar sitting must be pushed
# too: hiding it and re-sitting the same tree would be measuring until it passes. Never force-push ci/brain-eval.
set -euo pipefail
SHA="${1:?usage: pack-sitting.sh <40-hex sha>}"
REPO_DIR="${REPO_DIR:-$HOME/repos/Trainee}"
WT="${SITTING_DIR:-$HOME/trainee-s3-$SHA}"
OUT="$HOME/trainee-s3-evidence-$SHA"
BE="$HOME/trainee-brain-eval-$SHA"
git -C "$REPO_DIR" fetch -q origin
# Guard: the brain-eval workflow must ignore subscription records, or pushing them would start a paid CI run.
for r in origin/ci/brain-eval origin/trunk; do
  git -C "$REPO_DIR" show "$r:.github/workflows/brain-eval.yml" | grep -q "evals/career/subscription" \
    || { echo "STOP: $r brain-eval.yml lacks the subscription ignore (a push would spend)"; exit 1; }
done
cd "$WT"
# The packer exits nonzero on a below-bar verdict; the record is still written and must still be pushed.
env -u ANTHROPIC_API_KEY -u ANTHROPIC_AUTH_TOKEN deno run -A scripts/launch/s3-subscription.ts --sha "$SHA" --out "$OUT" \
  $(ls evals/career/results/s3sub-"$SHA"-p*.json) || true
[ -d "$OUT/evals" ] || { echo "STOP: the packer wrote no evidence under $OUT"; exit 1; }
[ -d "$BE" ] || git -C "$REPO_DIR" worktree add --detach "$BE" origin/ci/brain-eval
cp -R "$OUT/evals" "$BE/"
git -C "$BE" add evals/career/subscription
git -C "$BE" commit -q -m "S3 subscription sitting for $SHA (D-091)"
git -C "$BE" push origin HEAD:ci/brain-eval || { git -C "$BE" pull --rebase origin ci/brain-eval && git -C "$BE" push origin HEAD:ci/brain-eval; }
echo PUSHED
