#!/usr/bin/env bash
# Watches a production deploy run until its gate opens or it ends, then prints the job states. It never approves.
#
#   bash scripts/release/gate-watch.sh <run id>
#
# When it prints "GATE WAITING", the owner approves the "production" environment in GitHub (or tells the architect to,
# in chat). After the deploy, read the go-live log: STEP 1-6 must be OK, and smoke must have no FAIL line; a smoke
# failure rolls the functions back automatically (migrations stay).
set -uo pipefail
RUN="${1:?run id}"; REPO="${REPO:-srikanthvishnu90-sketch/Trainee}"
while :; do
  st=$(gh run view "$RUN" -R "$REPO" --json status,conclusion --jq '.status+" "+.conclusion')
  case "$st" in completed*) echo "RUN $st"; gh run view "$RUN" -R "$REPO" --json jobs --jq '.jobs[]|.name+": "+.conclusion'; exit 0;; esac
  n=$(gh api "repos/$REPO/actions/runs/$RUN/pending_deployments" --jq 'length' 2>/dev/null || echo 0)
  if [ "$n" -gt 0 ]; then
    echo "GATE WAITING $(date -u +%H:%M)"
    gh api "repos/$REPO/actions/runs/$RUN/pending_deployments" --jq '.[]|(.environment.id|tostring)+" "+.environment.name'
    gh run view "$RUN" -R "$REPO" --json jobs --jq '.jobs[]|.name+": "+.status+" "+.conclusion'; exit 0
  fi
  sleep 30
done
