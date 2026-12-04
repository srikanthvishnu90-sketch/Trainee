# Shipping log

Generated 2026-12-04 19:14 UTC by `scripts/metrics/shipping-log.py` from `origin/trunk`, `origin/release/production` and `origin/ci/brain-eval`. Every number below comes from git and gh.

## Weekly throughput

| ISO week | product PRs merged | review (ledger) PRs | raw lines + | raw lines − | releases | direct-to-release PRs | deploy runs (ok) |
|---|---|---|---|---|---|---|---|
| 2026-W42 | 12 | 0 | 35,169 | 9,298 | 0 | 0 | 0 (0) |
| 2026-W43 | 107 | 0 | 570,261 | 11,447 | 0 | 90 | 0 (0) |
| 2026-W44 | 155 | 0 | 433,211 | 11,690 | 0 | 139 | 30 (5) |
| 2026-W45 | 183 | 0 | 148,580 | 39,990 | 13 | 12 | 18 (5) |
| 2026-W46 | 181 | 7 | 155,142 | 7,634 | 1 | 0 | 1 (0) |
| 2026-W47 | 17 | 0 | 9,792 | 257 | 0 | 0 | 0 (0) |
| 2026-W48 | 16 | 10 | 186,247 | 612 | 4 | 0 | 3 (1) |
| 2026-W49 | 27 | 11 | 10,256 | 442 | 1 | 0 | 2 (0) |

Total over 8 active weeks: 698 product PRs, 19 releases. Raw lines include generated bundles and data files.

## Release quality: S3 subscription sittings (bar: every pass ≥ 95%, 37/38)

| recorded | candidate | passes | worst | verdict |
|---|---|---|---|---|
| 2026-11-18T04-01 | `66118fb7a` | 36, 35 of 38 | 35 | below |
| 2026-11-19T17-58 | `8e80264f2` | 36 of 38 | 36 | below |
| 2026-11-19T19-44 | `2789d3090` | 37, 36 of 38 | 36 | below |
| 2026-11-20T18-13 | `4312fcc9d` | 38 of 38 | 38 | below |
| 2026-11-20T20-18 | `52e2025c9` | 37, 37, 36 of 38 | 36 | below |
| 2026-11-22T05-50 | `72e15122e` | 37, 36 of 38 | 36 | below |
| 2026-11-23T21-52 | `6b02ea49a` | 38, 37, 38, 38, 36 of 38 | 36 | below |
| 2026-11-24T01-43 | `8b1e34f78` | 38, 37, 38, 36 of 38 | 36 | below |
| 2026-11-24T18-51 | `8e1a4bd18` | 37, 37, 38, 38, 38 of 38 | 37 | meets |
| 2026-11-29T04-05 | `18c6e9b83` | 37, 37, 37, 37, 37 of 38 | 37 | meets |
| 2026-11-30T01-08 | `2ce1481ed` | 37, 37, 38, 37, 36 of 38 | 36 | below |
| 2026-11-30T04-00 | `9a6af06cf` | 38, 37, 37, 37, 38 of 38 | 37 | meets |
| 2026-11-30T18-18 | `2f938b2cf` | 37, 37, 38, 36 of 38 | 36 | below |

3 of 13 sittings met the bar.

## Regression gate trend (`scripts/evals/regress.sh`, $0, deterministic)

| run | commit | mass-apply mean | MUST passed | slop clean | slop variants | same action |
|---|---|---|---|---|---|---|
| 2026-12-04T19:02 | `ad87ec3a9` | 8.87 | 113/125 | 8.77 | 5.61 | 26 |
| 2026-12-04T19:09 | `ad87ec3a9` | 8.87 | 113/125 | 8.77 | 5.61 | 26 |
