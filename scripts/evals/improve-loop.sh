#!/usr/bin/env bash
# The improve loop: run the $0 eval, summarize what fails, ask Claude (owner's subscription, never an API key) for one
# product-code fix, apply it in a scratch worktree, rerun, and keep it only if nothing drops and something improves.
#
#   bash scripts/evals/improve-loop.sh [--rounds 3] [--model opus]
#
# Kept fixes are committed to a branch ag/improve-<timestamp> for normal independent review. Nothing merges, pushes
# or deploys automatically. Tests, eval data and graders are off-limits to the proposed patch (checked below).
set -uo pipefail
ROUNDS=3; MODEL=opus   # sonnet hit a safeguard false positive on this prompt (2026-12-04)
while [ $# -gt 0 ]; do case "$1" in --rounds) ROUNDS=$2; shift 2;; --model) MODEL=$2; shift 2;; *) echo "unknown $1"; exit 2;; esac; done
ROOT="$(git rev-parse --show-toplevel)"; cd "$ROOT"
export PGBIN="${PGBIN:-$(dirname "$(command -v postgres 2>/dev/null || echo /opt/homebrew/opt/postgresql@16/bin/postgres)")}"
STAMP=$(date -u +%Y%m%d%H%M%S); BR="ag/improve-$STAMP"; WT="$(mktemp -d /tmp/imp.XXXXXX)"
git worktree add -q -b "$BR" "$WT" HEAD || exit 1
cd "$WT"
claude_call() {  # prompt on stdin -> text on stdout; read-only tools in this worktree; subscription billing only (keys stripped, D-089)
  env -u ANTHROPIC_API_KEY -u ANTHROPIC_AUTH_TOKEN claude -p --model "$MODEL" --output-format stream-json --verbose --tools "Read,Grep,Glob" --strict-mcp-config \
    | python3 -c '
import json,sys
src=None; out=""
for l in sys.stdin:
    try: d=json.loads(l)
    except Exception: continue
    if d.get("type")=="system" and d.get("subtype")=="init": src=d.get("apiKeySource")
    if d.get("type")=="result": out=d.get("result") or ""
if src!="none": sys.stderr.write("STOP: apiKeySource is %r, not none\n"%src); sys.exit(3)
print(out)'
}
run_eval() {  # $1 = out scores path
  local t; t=$(mktemp -d /tmp/ie.XXXXXX); local L="imp-$(git rev-parse --short HEAD)-$RANDOM"
  env -u ANTHROPIC_API_KEY -u ANTHROPIC_AUTH_TOKEN TMPDIR="$t" deno run -A evals/career/mass-apply-conversations/run.ts --label "$L" >"$t/ma.log" 2>&1 || { tail -20 "$t/ma.log"; return 1; }
  env -u ANTHROPIC_API_KEY -u ANTHROPIC_AUTH_TOKEN TMPDIR="$t" deno run -A evals/career/mass-apply-conversations/slop.ts --label "$L" >"$t/sl.log" 2>&1 || { tail -20 "$t/sl.log"; return 1; }
  python3 "$ROOT/scripts/evals/score.py" collect "evals/career/mass-apply-conversations/results/$L.json" \
    "evals/career/mass-apply-conversations/results/slop-$L.json" "$1" >/dev/null
  grep -E "^MA[0-9]+ .*/10|^    x " "$t/ma.log" > "${1%.json}.failures.txt" || true
  rm -rf "$t"
}
run_eval /tmp/imp-$STAMP-0.json || { echo "baseline eval failed"; cd "$ROOT"; git worktree remove --force "$WT"; git branch -D "$BR" >/dev/null; exit 1; }
cur=/tmp/imp-$STAMP-0.json
for i in $(seq 1 "$ROUNDS"); do
  echo "== round $i: $(python3 -c "import json;d=json.load(open('$cur'));print('ma_mean',d['ma_mean'],'must',d['ma_must_passed'],'/',d['ma_must_total'])")"
  { sed -n '/^## Prompt/,/^## Expected/p' "$ROOT/prompts/roles/eval-improver.md" | sed '1d;$d' | sed '/^```/d'
    echo; echo "Current scores:"; cat "$cur"; echo; echo "Failing checks:"; cat "${cur%.json}.failures.txt"
    echo; echo "Answer with NO_CHANGE or a cause and ONE unified diff (paths relative to the repo root) in a \`\`\`diff block."
  } | claude_call > /tmp/imp-$STAMP-$i.answer || { echo "model call refused or failed; stopping"; break; }
  grep -q "NO_CHANGE" /tmp/imp-$STAMP-$i.answer && { echo "model says NO_CHANGE"; break; }
  python3 -c "import re,sys;t=open('/tmp/imp-$STAMP-$i.answer').read();m=re.search(r'\`\`\`diff\n(.*?)\`\`\`',t,re.S);sys.stdout.write(m.group(1) if m else '')" > /tmp/imp-$STAMP-$i.diff
  [ -s /tmp/imp-$STAMP-$i.diff ] || { echo "no diff in the answer; stopping"; break; }
  git apply /tmp/imp-$STAMP-$i.diff || { echo "patch does not apply: rejected"; continue; }
  # Every path the patch touched (edits, deletions, renames both ways, new files) must be product code.
  touched=$( { git diff --name-only --no-renames HEAD; git ls-files --others --exclude-standard; } | sort -u)
  if echo "$touched" | grep -E '^(tests/|evals/|scripts/evals/|\.github/|scripts/release/|docs/architect/approvals\.txt)' | grep -v '^evals/career/mass-apply-conversations/results/'; then
    echo "patch touches tests, evals, CI or the ledger: rejected"
    git checkout -q -- . && git clean -qfd -- . ':!evals/career/mass-apply-conversations/results'; continue
  fi
  next=/tmp/imp-$STAMP-$i.json
  if run_eval "$next" && python3 "$ROOT/scripts/evals/score.py" compare "$next" "$cur" | tee /tmp/imp-$STAMP-$i.cmp | grep -q "improved:"; then
    git add -A -- . ':!evals/career/mass-apply-conversations/results' && git commit -q -m "improve loop round $i: $(head -c 120 /tmp/imp-$STAMP-$i.answer | tr '\n' ' ')"
    echo "KEPT round $i"; cur=$next
  else
    cat /tmp/imp-$STAMP-$i.cmp 2>/dev/null; git checkout -q -- . && git clean -qfd -- . ':!evals/career/mass-apply-conversations/results'; echo "REVERTED round $i"
  fi
done
kept=$(git log --oneline HEAD ^"$(git -C "$ROOT" rev-parse HEAD)" | wc -l | tr -d ' ')
if [ "$kept" -eq 0 ]; then cd "$ROOT"; git worktree remove --force "$WT"; git branch -D "$BR" >/dev/null; echo "no change kept; cleaned up"
else echo "branch $BR in $WT: $kept kept change(s). Review it like any PR."; fi
