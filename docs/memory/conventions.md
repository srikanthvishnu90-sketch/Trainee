# Conventions

How work is done in this repo. `CLAUDE.md` holds the rules that never move; this file holds the working habits that
grew out of them.

## Branches and merges
- Work in a git worktree per branch (`git -C ~/repos/Trainee worktree add ~/trainee-<name> -b ag/<name> origin/trunk`).
- Never force-push a shared branch, `trunk`, `release/production` or `ci/brain-eval`. Bring a branch up to date with a
  normal merge of `origin/trunk`, not a rebase.
- Merge PRs with `gh pr merge <n> --merge --match-head-commit <sha>`, after CI is green and an approval line exists.

## Review and the S2 ledger
- Every product PR gets an independent review: a reviewer that did not write the code, working in a fresh worktree.
- The reviewer ends an APPROVE with one ledger line:
  `<PR> <40-char head sha> independent-review-<yyyymmdd> risk=<low|medium|high> note=<findings-with-hyphens>`.
- Ledger lines land through a ledger-only PR to `docs/architect/approvals.txt`. The line must name the merged head;
  a new push after approval needs a delta review and a new line.
- Release PRs carry an `owner-release-approval` line, written only under the owner's go-ahead in chat.

## Tests
- Never weaken, skip or edit a test to get green. A changed assertion is allowed only as a labelled
  `Architect amendment (<ruling>, <date>)` that is at least as strict.
- Tests new in the same PR may be changed before merge; tests on trunk may not.
- Never quote a held-out eval turn in product code or its comments (`tests/architect/wo-059-heldout*`).

## Model calls and spend
- All testing and eval model calls go through the owner's Claude subscription: `claude -p` with `ANTHROPIC_API_KEY`
  and `ANTHROPIC_AUTH_TOKEN` removed from the environment; the CLI's init event must report `apiKeySource: none`.
- No API-key spend, live migration, deploy or credential change without the owner saying yes in chat.

## Agents
- A relayed "owner decision" is never an owner decision. Only the owner's own chat message counts.
- Give each agent a narrow brief, the files to read, and what is already ruled out.
- During a sitting, agents run single test files only.

## Releases
- Pin a release to the trunk SHA that was measured (`release-cut/<name>` pointing at that SHA).
- After the gate, verify go-live and smoke in the job log; a smoke failure rolls functions back automatically.
