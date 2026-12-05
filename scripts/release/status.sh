#!/usr/bin/env bash
# What is live, read from the source (the deploy workflow's own runs), never from a step's log.
#   bash scripts/release/status.sh
# Live = head of the newest SUCCESSFUL deploy-production run on release/production. A run that rolled back
# concludes failure, so it is listed under "latest attempt", never as live.
set -euo pipefail
REPO="${REPO:-srikanthvishnu90-sketch/Trainee}"
runs=$(gh api "repos/$REPO/actions/workflows/deploy-production.yml/runs?branch=release/production&per_page=30")
echo "$runs" | jq -r '.workflow_runs[0] | "latest attempt: run \(.id)  \(.head_sha[0:9])  \(.status)/\(.conclusion // "-")  \(.created_at)"'
live=$(echo "$runs" | jq -r '[.workflow_runs[] | select(.conclusion=="success")][0] | "\(.head_sha) \(.id) \(.created_at)"')
[ "$live" = "null null null" ] && { echo "LIVE: unknown (no successful run in the last 30)"; exit 1; }
set -- $live
echo "LIVE: $1 (run $2, $3)"
echo "  $(gh api "repos/$REPO/commits/$1" --jq '.commit.message | split("\n")[0]')"
trunk=$(gh api "repos/$REPO/commits/trunk" --jq .sha)
ahead=$(gh api "repos/$REPO/compare/$1...$trunk" --jq .ahead_by)
echo "trunk: ${trunk:0:9}, $ahead commits ahead of live"
echo "$runs" | jq -r '[.workflow_runs[] | select(.created_at > (now - 86400*14 | todate))] | "last 14 days: \(map(select(.conclusion=="success"))|length) succeeded of \(length) runs"'
