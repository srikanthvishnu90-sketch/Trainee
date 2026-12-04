# Feature: schoolwork help (tutor-only)

Version: v1 (2026-12-04). Work order: `docs/architect/work-orders/WO-127-school-scope.md`. Rulings: D-103 (per course,
tutor-only when unclear), D-104 (Canvas through the calendar feed first), D-105 (scope widens to all career and school).
Shipped: #923, #928.

## Prompt
```
Change how Trainee helps with schoolwork: <the change>.
Rules:
- Decide per course. When it is unclear whether doing the work is allowed, Trainee tutors (explains, checks, quizzes)
  and does not hand in finished graded work (D-103).
- Canvas: read assignments and due dates from the calendar feed the person pastes; no developer key or LTI yet (D-104).
- Facts about the person and their courses come only from what they confirmed (D-007).
Must hold: <inputs -> behaviour>. Acceptance tests are in WO-127 ("Acceptance (written first)").
```

## Expected output
- The WO-127 acceptance tests pass; the demo in WO-127 runs as written.

## Changelog
- v1: first version.
