#!/usr/bin/env bash
# Lands S2 approval lines in docs/architect/approvals.txt through a ledger-only PR (owner-run; agents never write
# approval lines themselves, they only hand over a reviewer's verbatim line).
#
#   LEDGER_LINES=lines.txt bash scripts/release/ledger.sh             # verify each line against GitHub, open PR, wait CI, merge
#   RELEASE_LINE='<release PR> <40-hex> owner-release-approval risk=high note=...' bash scripts/release/ledger.sh
#   DRY_RUN=1 ...   verify and show the diff only        NO_MERGE=1 ...   open the PR, do not merge
#
# A line is "<PR> <40-hex head> <reviewer> risk=... note=...". Each trunk line must name a PR merged into trunk at that
# exact head, on trunk's first-parent line since the deployed SHA, with a reviewer who is neither its author nor its
# merger. A release line must name a PR into release/production whose head is a trunk commit. Idempotent: lines already
# on trunk are skipped. Use a fresh BRANCH per run (a reused ledger branch name gets a stale-lease push rejection).
set -euo pipefail
REPO="${REPO:-srikanthvishnu90-sketch/Trainee}"
REPO_DIR="${REPO_DIR:-$HOME/repos/Trainee}"
LEDGER="docs/architect/approvals.txt"
BRANCH="${BRANCH:-owner-ledger/$(date -u +%Y%m%d%H%M%S)}"
die() { echo "ERROR: $*" >&2; exit 1; }
say() { echo "== $*"; }
LINE_RE='^([0-9]+) ([0-9a-f]{40}) ([A-Za-z0-9][A-Za-z0-9._@-]*)( .*)?$'
command -v gh >/dev/null || die "gh not installed"; command -v jq >/dev/null || die "jq not installed"
gh auth status >/dev/null 2>&1 || die "gh is not logged in"

LINES=()
if [ -n "${LEDGER_LINES:-}" ]; then while IFS= read -r l; do [ -n "$l" ] && LINES+=("$l"); done < "$LEDGER_LINES"; fi

git -C "$REPO_DIR" fetch -q origin trunk release/production
TRUNK=$(git -C "$REPO_DIR" rev-parse origin/trunk)
if [ -z "${DEPLOYED:-}" ]; then
  # The trunk side (second parent) of the release merge that last deployed successfully.
  RM=$(gh run list -R "$REPO" --workflow=deploy-production.yml --status success -L 1 --json headSha -q '.[0].headSha')
  DEPLOYED=$(git -C "$REPO_DIR" rev-parse "$RM^2")
fi
git -C "$REPO_DIR" merge-base --is-ancestor "$DEPLOYED" "$TRUNK" || die "deployed $DEPLOYED is not an ancestor of origin/trunk"
FP=$(git -C "$REPO_DIR" log --first-parent --format=%H "$DEPLOYED..$TRUNK")
CURRENT=$(git -C "$REPO_DIR" show "origin/trunk:$LEDGER")
say "origin/trunk $TRUNK; $(echo "$FP" | grep -c . || true) first-parent merges since deployed ${DEPLOYED:0:10}"

TO_ADD=()
verify() {
  local line="$1" kind="$2" n sha rv who pr state merged base head author merger mc
  [[ "$line" =~ $LINE_RE ]] || die "malformed line: $line"
  n="${BASH_REMATCH[1]}"; sha="${BASH_REMATCH[2]}"; rv="${BASH_REMATCH[3]}"; who=$(echo "$rv" | tr 'A-Z' 'a-z')
  pr=$(gh api "repos/$REPO/pulls/$n") || die "#$n: cannot read the PR"
  state=$(echo "$pr" | jq -r .state); merged=$(echo "$pr" | jq -r .merged); base=$(echo "$pr" | jq -r .base.ref)
  head=$(echo "$pr" | jq -r .head.sha); mc=$(echo "$pr" | jq -r '.merge_commit_sha // ""')
  author=$(echo "$pr" | jq -r '.user.login // ""' | tr 'A-Z' 'a-z'); merger=$(echo "$pr" | jq -r '.merged_by.login // ""' | tr 'A-Z' 'a-z')
  [ "$head" = "$sha" ] || die "#$n: line names ${sha:0:10} but the PR head is ${head:0:10} (pushed after review? needs a new review)"
  [ -n "$who" ] && [ "$who" != "$author" ] && [ "$who" != "$merger" ] || die "#$n: reviewer '$who' is blank, the author or the merger"
  if [ "$kind" = "trunk" ]; then
    [ "$base" = "trunk" ] && [ "$merged" = "true" ] || die "#$n: not merged into trunk (base=$base merged=$merged)"
    echo "$FP" | grep -qx "$mc" || die "#$n: merge commit ${mc:0:10} is not on trunk's first-parent line since the deploy"
  else
    [ "$base" = "release/production" ] || die "#$n: release line, but base is $base"
    [ "$state" = "open" ] || [ "$merged" = "true" ] || die "#$n: release PR is closed unmerged"
    git -C "$REPO_DIR" merge-base --is-ancestor "$sha" "$TRUNK" || die "#$n: release head ${sha:0:10} is not a trunk commit"
  fi
  if echo "$CURRENT" | awk -v n="$n" -v s="$sha" -v a="$author" -v m="$merger" '
      $1==n && $2==s { r=tolower($3); if (r!="" && r!=a && r!=m) f=1 } END { exit f?0:1 }'; then
    echo "skip #$n: approving line at ${sha:0:10} already on origin/trunk"
  else
    echo "ok   #$n head ${sha:0:10} reviewer $rv (author $author, merged by ${merger:-not yet})"; TO_ADD+=("$line")
  fi
}
for l in "${LINES[@]+"${LINES[@]}"}"; do verify "$l" trunk; done
if [ -n "${RELEASE_LINE:-}" ]; then verify "$RELEASE_LINE" release; fi
if [ "${#TO_ADD[@]}" -eq 0 ]; then say "nothing to add: every line is already on origin/trunk"; exit 0; fi
NUMS=$(printf '%s\n' "${TO_ADD[@]}" | awk '{printf "%s#%s", (NR>1?", ":""), $1}')
say "${#TO_ADD[@]} line(s) to add: $NUMS"

WT=$(mktemp -d "${TMPDIR:-/tmp}/ledger.XXXXXX")
cleanup() { git -C "$REPO_DIR" worktree remove --force "$WT" >/dev/null 2>&1 || true; }
trap cleanup EXIT
git -C "$REPO_DIR" worktree add -q -B "$BRANCH" "$WT" origin/trunk
cd "$WT"
[ -z "$(tail -c 1 "$LEDGER")" ] || printf '\n' >> "$LEDGER"
printf '%s\n' "${TO_ADD[@]}" >> "$LEDGER"
STAT=$(git diff --numstat)
[ "$(echo "$STAT" | wc -l | tr -d ' ')" = "1" ] && echo "$STAT" | awk -v f="$LEDGER" -v k="${#TO_ADD[@]}" '$1==k && $2==0 && $3==f {ok=1} END{exit ok?0:1}' \
  || die "diff is not exactly ${#TO_ADD[@]} added lines in $LEDGER: $STAT"
git --no-pager diff
if [ "${DRY_RUN:-0}" = "1" ]; then say "DRY_RUN=1: stopping before commit"; exit 0; fi

TITLE="S2 ledger: approvals for $NUMS at their merged heads"
git add -- "$LEDGER"
git commit -q -m "$TITLE" -m "Ledger only: ${#TO_ADD[@]} added lines in $LEDGER, each verified against GitHub (PR merged, head = the reviewed SHA, reviewer neither author nor merger)."
git push -q -u origin "$BRANCH"
BODY=$(printf 'Ledger only (%s added lines in `%s`), each at its PR'"'"'s merged head, from independent reviews:\n\n```\n%s\n```\n\nMerge with squash (the default subject keeps `(#N)` for S2). A ledger-only diff is exempt from S2.\n' \
  "${#TO_ADD[@]}" "$LEDGER" "$(printf '%s\n' "${TO_ADD[@]}")")
PR=$(gh pr list -R "$REPO" --head "$BRANCH" --state open --json number -q '.[0].number // empty')
if [ -n "$PR" ]; then gh pr edit "$PR" -R "$REPO" --title "$TITLE" --body "$BODY" >/dev/null; say "updated PR #$PR"
else gh pr create -R "$REPO" --base trunk --head "$BRANCH" --title "$TITLE" --body "$BODY" >/dev/null
  PR=$(gh pr list -R "$REPO" --head "$BRANCH" --state open --json number -q '.[0].number'); say "opened PR #$PR"; fi
FILES=$(gh api "repos/$REPO/pulls/$PR/files" --paginate)
echo "$FILES" | jq -e --arg f "$LEDGER" 'length==1 and .[0].filename==$f and .[0].deletions==0 and .[0].additions>0' >/dev/null \
  || die "PR #$PR is not ledger-only on GitHub"
if [ "${NO_MERGE:-0}" = "1" ]; then say "NO_MERGE=1: PR #$PR open, not merged"; exit 0; fi
for i in $(seq 1 30); do gh pr checks "$PR" -R "$REPO" 2>&1 | grep -qi "no checks reported" || break; sleep 10; done
say "waiting for CI on PR #$PR"
gh pr checks "$PR" -R "$REPO" --watch --interval 60 || die "CI failed on PR #$PR: not merged"
gh pr merge "$PR" -R "$REPO" --squash --delete-branch
git -C "$REPO_DIR" fetch -q origin trunk
say "merged; origin/trunk = $(git -C "$REPO_DIR" rev-parse origin/trunk)"
for l in "${TO_ADD[@]}"; do git -C "$REPO_DIR" show "origin/trunk:$LEDGER" | grep -qxF "$l" || die "line missing on trunk after merge: $l"; done
say "all ${#TO_ADD[@]} lines are on origin/trunk"
