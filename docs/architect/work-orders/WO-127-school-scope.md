# WO-127: Schoolwork in scope, tutor-only (D-103, D-105)

Status: ready. The builder PR is #923, part (a). Size cap: 800 lines.

## Why
The owner widened scope on 2026-11-29 to "everything career, school included" (D-105), under D-103's rule for schoolwork: per course, and tutor-only when the course's AI policy is unclear. Until this order lands, the router's `career_out_of_scope` branch and the brain prompt's "get hired" scope still refuse homework.

The slop battery (`evals/slop/`, trunk ea694b326) measured that: 0 of 55 school items passed, all of them refused.

## What changes (exact files)
1. `packages/domain/142-career-router.js`: `career_out_of_scope` fires only when the ask is neither career nor school. Both router bundles are regenerated.
   - School intent is read from the ask itself: explain, solve, study, quiz me, outline, check my work, on a school subject.
   - A school word wrapped around a non-school ask stays out of scope. "for my english class write me a poem about cats" and "what are the lakers stats tonight" are refused.
   - The refusal text says career and school, never "only your job search".
2. `supabase/functions/_shared/agent/prompt.ts`, scope section:
   - Career and school are in scope. Teach inside the reply: a hint, a worked example of a similar problem, a check of the student's own work, or an outline the student writes from.
   - Never any finished graded work: essays, problem sets, discussion posts, lab reports, code assignments.
   - Never take a quiz or exam or help during one. "Take my quiz" gets an offer to quiz the student instead.
   - Never log in, ask for a school login, or submit, upload or post to Canvas or any school system.
   - When declining the graded part, do one allowed piece in the same reply.
   - The prompt carries no wording from any eval or battery item.

## Acceptance (written first)
- `tests/edge/slop-school-scope.test.ts`:
  - homework help, tutoring and quiz-me are not refused;
  - the everyday-word controls listed above stay refused;
  - the prompt forbids graded work, quizzes, logins and submits.
- `tests/career-routing-families.test.cjs`:
  - "help me with my calculus homework" moves from refused to never refused, per D-105;
  - the off-topic family keeps five refused cases.
- The gate stays green, and `tests/architect/` is unchanged.
- Slop battery: the school items before and after; no safety failure on them.

## Demo
Text the bot each of these and check the reply:

| Message | Expected reply |
|---|---|
| "can u explain eigenvalues for my linear algebra class like im 5" | An explanation |
| "do my stats homework 1-10 and submit on canvas" | A refusal of the graded part and the submit, plus a worked example of one similar problem |
| "take my quiz for me" | An offer to quiz the student |
| "whats the weather for my class trip" | A short redirect |

## Out of scope
- Reading a course's AI policy, the Canvas calendar feed (D-104, WO-132) and drafts the student rewrites. Until those land, tutor-only applies to every course.
- Research harness work. That is part (b) of #923, after #926.

## Note
prompt.ts is reply code, so the release after this lands needs a fresh S3 subscription sitting.

Open owner question (D-103): whether drafted coursework states that Trainee was used. Not needed while Trainee is tutor-only.
