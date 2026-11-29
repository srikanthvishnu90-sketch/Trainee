# Task universe: everything career, one engine (spec, 2026-11-29)

Owner of this document: the architect. Owner directive, 2026-11-29, verbatim: "the goal is to have the best career agent for
everything career, so think of exactly how instinct operates, but for a career, so mass applying, cold emailing, networking,
emailing, completing assignments, connecting to canvas and helping with HW, these are just a few examples, but to do this
requires the ability from text to browser to task completion, so do research and be incredibly bullish on tasks and understand
that these examples are only 0.01% and we should do everything at a high level." Same day, scaling it up: "be very bullish; if
it's 1000 incredible features, and immense internal training data, so be it."

This spec changes no product code. It maps the universe, the engine that serves it, the rules that keep it safe, how it is
measured, and the next ten work orders. Data files, all built deterministically by one script:

| File | What it is |
|---|---|
| `evals/task-universe/taxonomy.json` | 315 task types in 24 families: example text, deliverable, capabilities, accounts, today (yes / partial / no) with the real code path, value, frequency, rank, integrity flags. |
| `evals/task-universe/features.json` | 1,078 features: each task type in each concrete form (as asked, proactive, at scale, as a File, with follow-through, from a photo, on a named ATS / LMS / mail provider), with engine dependencies, size (S/M/L), score, rank and build wave. Also the engine table and the waves. |
| `evals/task-universe/build.py` | The builder. `python3 -I evals/task-universe/build.py evals/task-universe/taxonomy.json evals/task-universe/features.json` writes both files byte for byte. |

Read at trunk `9e86d67df`. "Today" is what the code on trunk does, not what is deployed or live (FEATURES.md, dated 2026-10-30,
has the deployed and live columns; most live counts there are 0).

**The parallel corpus.** Another lane is building `evals/career-corpus` (O*NET occupations, 10,000+ career intents, coverage, a
benchmark generator) on branch `data/career-corpus` (worktree `~/trainee-career-corpus`). When this spec was written the folder
did not exist yet on that branch, so nothing here copies it. The two are designed as two axes of one grid: the corpus is the
WHO axis (occupation, level, field, intent phrasing); this universe is the WHAT axis (task family, task type, feature form,
engine). Section 5 crosses them. When the corpus lands, its intent ids map onto `taxonomy.json` task ids (one intent, one
task id; an intent with no task id is a gap in this file, and is added here, not there).

---

## 1. Instinct's operating model, distilled

Evidence: the owner's real WhatsApp run, 23 scenarios and 26 messages, with Instinct's replies verbatim
(`evals/mirror/instinct-wa-batch1/`); MIRROR-RULINGS G1-G14 and P1-P7 (D-061) traced from it; INSTINCT-HEAD-TO-HEAD.md; and
public descriptions (TechCrunch's text-agent roundups, Built In, eesel and Vellum's breakdown, Vellum being a competitor).
Public sources describe Instinct as an invite-only agent reached by iMessage, WhatsApp, SMS and calls. It runs on a persistent
cloud computer with a browser, reads mail, messaging, calendar and the screen, works between messages, and texts first.

### 1.1 How a text becomes an outcome

| Step | What Instinct does (benchmark turn) | Ruling |
|---|---|---|
| **Understand** | It reads the ask as a task with a deliverable, not as a keyword. "lock in for recruiting" (C1) becomes a plan, named live roles and a File. "have i applied to anything" (C6) becomes an evidence-scoped history. It holds the boundary in the same message ("don't send", "don't apply", "just research"). | G1, G6 |
| **Plan** | It plans silently. Two asks texted close together share one deliverable (C1 and C3 got one reply and one File, 638 s and 550 s of work). It never sends a plan for approval when nothing leaves the account. | G13, G10 |
| **Act** | It reads the outside source the task needs: live postings including Workday (C1, C3, C18), three Gmail accounts (C6, C16), Citadel's own pages and levels.fyi (C9, C22), public profile search excerpts (C19). It writes the artifact: a tailored PDF (C10, C20) and a Google Sheet tracker (C16). It runs the practice like an interviewer (C5, C21). | G14, G11, G12 |
| **Prove** | Every claim carries its source tier. "Citadel's official ... posting lists" is official; "per your resume" is the person's record; "candidate accounts describe" is anecdote; "I'd lean" is judgement. Links go on their own line. What was not checked is said in the same sentence ("submissions without confirmation emails could be missing"). | G4, G5 |
| **Promise** | It promises only what it measured. On C12 ("50 internships in one night?") it said: "I couldn't responsibly promise 50 completed applications overnight: we haven't verified that pace ... I'd measure a small approved batch first." Every turn that touched an external effect ends with the boundary: "Nothing was submitted." / "Nobody was contacted." It corrected itself out loud (C16: "the two confirmations I called Payroll Co were actually Golf Co"). | G6, G9, D-024 |

### 1.2 Turn shape and voice

- **Answer first.** The first sentence is the answer: "Yes, it's still open right now on PayPal's official careers site" (C18).
- **Length by kind** (G3, D-058, D-066): a draft runs 150-360 characters, or under 200 when it is casual (C13 is 104). A practice
  question runs 200-300, a recall one or two sentences (C23), an answer 300-500. Research is long, split one topic per message,
  each with its link (C9, C22).
- **Latency by kind:** 5-11 s for practice and recall, 21-49 s for drafts and advice, 84-175 s for mail and File work, 550-638 s
  for search plus File. A person waits for real work when the reply says what is coming.
- **Voice:** plain and specific, opinionated when asked ("I'd lean Chicago unless..."), blunt when asked (C21f: "that's a plot
  summary, not an interview answer"), no filler and no internal words. It challenges a premise (C7: "same kind of role isn't
  necessarily the same opportunity").
- **Placeholders over questions:** a draft with no recipient uses `[Name]` and `[job link]` and asks nothing (C2, D-059).
- **The thread is memory:** "that referral draft from earlier" (C14), "that citadel process" (C23).
- **Hypotheticals stay hypothetical** (C7, C15): nothing is saved.

### 1.3 Boundaries and capability gaps

- **The gap is stated, never papered over.** On C11, behind a sign-in wall: "The application questions are behind sign-in,
  so I can't yet promise those are the only missing details." On C19: "I couldn't verify the live profiles."
- **Secure sign-in is named, never asked for in chat** (C11: "access to a PayPal careers account through a secure login flow").
- **Volume is earned:** a small batch is measured first (C12).

### 1.4 What Trainee adopts and what it does not

Trainee adopts the shape: understand, plan, act, prove, promise, with the voice above. It does not adopt what public reports
say Instinct does outside the benchmark: cached credentials, actions taken without asking, a password reset done on its own
to finish a purchase, an email sent without a check. CLAUDE.md forbids each one. In practice Trainee does exactly what
Instinct did in the owner's benchmark, where Instinct respected every boundary, and never what the public reports describe.
The approval card is Trainee's one structural difference. It is shown only when something leaves the account. Instinct's
benchmark replies already prepared up to that line ("I'd show you the exact answers ... before requesting final submission
approval", C11).

---

## 2. The task universe

24 families, 315 task types and 1,078 features. The full rows are in the two JSON files and in Appendix A. The capability codes
are C (chat only), W (web read), B (browser act), A (an account the person signed in to: Gmail, Outlook, Calendar, Canvas,
another LMS, Drive, GitHub, a school portal or an employer portal), F (file generation) and X (an external send that needs
exact-payload approval).

### 2.1 Families, and what exists today

Task types are counted yes / partial / no. Features are each task type in each of its forms.

| Family | Name | Task types | yes/partial/no | Features | yes/partial/no |
|---|---|---|---|---|---|
| F01 | Job search, discovery and alerts | 18 | 8/8/2 | 67 | 8/28/31 |
| F02 | Mass apply and applications | 19 | 10/7/2 | 110 | 19/22/69 |
| F03 | Application materials | 20 | 12/7/1 | 47 | 12/7/28 |
| F04 | Cold email, networking, referrals and follow-ups | 20 | 7/13/0 | 75 | 7/27/41 |
| F05 | Inbox and email | 12 | 4/7/1 | 58 | 4/19/35 |
| F06 | Calendar and scheduling | 10 | 2/4/4 | 32 | 2/6/24 |
| F07 | Interviews and prep | 18 | 12/4/2 | 47 | 12/16/19 |
| F08 | Offers and negotiation | 15 | 13/2/0 | 51 | 13/2/36 |
| F09 | School: Canvas and the LMS | 19 | 0/1/18 | 162 | 0/1/161 |
| F10 | Homework help, tutoring and studying | 18 | 0/15/3 | 56 | 0/15/41 |
| F11 | Internships and recruiting seasons | 14 | 8/4/2 | 38 | 8/12/18 |
| F12 | Research on companies and people | 14 | 6/8/0 | 54 | 6/13/35 |
| F13 | Skills and courses | 11 | 3/7/1 | 22 | 3/7/12 |
| F14 | Visas and work authorization (information) | 10 | 3/7/0 | 20 | 3/7/10 |
| F15 | Personal brand: portfolio, GitHub, site, profiles | 11 | 3/6/2 | 25 | 3/6/16 |
| F16 | Career changes and direction | 10 | 8/2/0 | 19 | 8/2/9 |
| F17 | On the job: first 90 days, reviews, promotions, work | 18 | 9/7/2 | 43 | 9/7/27 |
| F18 | Freelancing and side work | 10 | 3/5/2 | 26 | 3/7/16 |
| F19 | Admin: forms, references, background checks, onboarding | 12 | 3/9/0 | 49 | 3/10/36 |
| F20 | Tracking, planning and standing | 12 | 9/2/1 | 24 | 9/12/3 |
| F21 | Grad school and fellowships | 7 | 0/6/1 | 23 | 0/7/16 |
| F22 | Rejection, motivation and wellbeing | 5 | 5/0/0 | 5 | 5/0/0 |
| F23 | Workplace rights and money at work (information) | 6 | 0/6/0 | 10 | 0/6/4 |
| F24 | Events, communities and visibility | 6 | 2/3/1 | 15 | 2/3/10 |
| | **Total** | **315** | **130/140/45** | **1,078** | **139/242/697** |

The feature counts for F02 and F04 already leave out the redundant "at scale" form of tasks that are batches by nature. The
builder's output is the authority on every count.

### 2.2 What the grep found

- **Strong today (yes):** job search and posting reads, including Workday's public CXS. Also mass apply on Greenhouse, Lever,
  Ashby and SmartRecruiters through the cloud runner and the extension; tailored PDF and DOCX resumes; draft-first outreach
  and follow-ups; Gmail and Outlook reads; the tracker; the text mock and briefs; offers (DOL LCA); web research with source
  tiers (D-060); public alumni search (D-062); reminders; and memory. Tool names: `_shared/agent/career_tools.ts` (43 tools) and
  `_shared/agent/capability_tools.ts` (read_application_mail, export_tracker, find_people, find_email, draft_email_reply).
- **Partial:**
  - Calendar: `_shared/career_calendar.ts` does free/busy and approved events, but `supabase/functions/gmail-oauth/index.ts:207`
    never requests calendar scopes, because they are not in the Google verification submission.
  - Work files: `_shared/work/xlsx.ts` and `formula.ts` are built and tested (WO-124b), but no tool calls them.
  - Hosted sign-in windows: `_shared/manual_browser.ts` and `manual_connect.ts` hold the person-signs-in-themselves machinery,
    with Upmore playbooks only.
  - The File registry `_shared/file_kinds.ts` has 9 kinds and no general document maker.
- **Absent (no):**
  - No Canvas or LMS code at all (grep for canvas, instructure, brightspace, moodle, blackboard: none in product code).
  - No PPTX, ICS or CSV maker, no code sandbox (D-087 is open), no image intake beyond resumes, and voice is off.
- **Actively refused:** `packages/domain/142-career-router.js:13378` classes "homework", "calculus" and "algebra" as
  `career_out_of_scope`. The staged brain (`agent-chat/career_staged.ts:51`) then gets the turn, under a system prompt
  (`_shared/agent/prompt.ts`) that says Trainee "helps one person get hired". The whole of F10 is therefore "partial" at best,
  and is inconsistent by design today.

### 2.3 What people actually spend career time on (public evidence)

- NACE's 2025 Student Survey (13,684 students): the Class of 2025 averaged 10 applications (6 for 2024), started 6.4 months
  before graduation, and 84% had an internship or other experiential learning. Only 33% used AI in the search, mostly for cover
  letters, interview prep and resumes. Most of a student's career week is not applications: it is coursework deadlines, prep,
  email and scheduling. F05, F06, F09 and F10 are frequent (frequency 4 to 5) for exactly this reason.
- Browser-agent capability is real but brittle on live sites. ClawBench (153 live tasks, including Greenhouse applications)
  reports top models at about 33% on live sites, against 65-75% on traditional benchmarks. This is why E4 below is
  person-present and approval-gated, and why every action needs proof (D-024).
- LMS agents are already a live integrity fight. Instructure sent a cease-and-desist to "Einstein", an agent marketed to
  complete Canvas courses. Colleges report agentic browsers completing Canvas quizzes and ask Instructure for agent blocking.
  Section 4 exists because of this.

### 2.4 Ranking

`score = value x frequency` (each 1-5); rank 1 is the highest. The top 10 features that are not yet "yes" are FT-0300 inbox
triage (partial, wave 1), FT-0488 and FT-0497 Canvas "what's due" and "due today" (no, Canvas), FT-0650 and FT-0653 explain a
concept and hint without the answer (partial, study mode), FT-0002 proactive job finding (watchers), FT-0003 search at scale,
FT-0069 apply at scale, FT-0071 apply with follow-through, and the Workday and SmartRecruiters apply forms (FT-0075, FT-0076).

---

## 3. The general engine

### 3.1 One pipeline for every task

```
text ─► UNDERSTAND (staged brain: intent, deliverable, boundary, hypothetical, several asks)      career_staged.ts, turn_notes.ts
     ─► PLAN (task ledger: steps, inputs, which engines, which step leaves the account)           E1 (career_planner.ts today)
     ─► TOOLS
          read:     web read E2 · account readers E3.* · page read in the person's browser E4-read
          produce:  file maker E5 · code sandbox E6 · drafts (followup_draft.ts, essay_draft.ts)
          act:      browser act E4 · send rail (career_send_rail.ts) · calendar event · LMS upload
                    (all "external": approval card, exact payload hash, D-MS-1)
          watch:    watcher E7 (source + condition + cadence -> proactive text via career_outbox)
     ─► PROVE (receipt per step: page text, screenshot, provider id, mail confirmation)           D-024; application_proof kind
     ─► REPLY (answer first, source tiers, boundary line, the gap said plainly)                   reply_pipeline.ts, MIRROR_RULES
```

New tasks must come from engines plus data, not bespoke code. A new task type is one taxonomy row, plus at most a contract
(`agent/task_contracts.ts`, attached to the tool that ran, D-096) and a playbook (`agent/knowledge/playbooks`). A task that
needs new code is a sign that an engine is missing.

### 3.2 Mapping onto the existing architecture

| Engine | What exists | What is missing |
|---|---|---|
| E0 staged brain | `career_staged.ts`, `career_brain.ts`, `agent/loop.ts`, about 50 tools with the capability and file tools, effect classes read / write_own / external (ARCHITECTURE 3.1) | A family-agnostic prompt: `prompt.ts` is scoped to "get hired", and that excludes F09, F10, F13 and F17 |
| E1 task runtime | `agent-chat/career_planner.ts`; the TASK-INTELLIGENCE spec's plan model (sections 3 and 4) | One ledger of task steps per person, resumable on any channel, with one approval grammar; follow-through as a step |
| E2 web read | `research_web.ts`, `research_free_sources.ts`, `research_never.ts` (the never-list) | Structured extraction for any page (deadlines, requirements, events), not only research answers |
| E3 connectors | `connectors.ts` registry; Gmail (`career_mail_gmail.ts`), Outlook (`outlook_connector.ts`), calendar free/busy (`career_calendar.ts`) | Calendar scopes in the verification submission (owner); Canvas; other LMSs; Drive (`drive.file`); GitHub |
| E4 browser act | `extension/` (Greenhouse, Lever and Ashby fill and submit; Workday fill only); `cloud_runner.ts`; `manual_browser.ts` (a person-signed-in live window) | A general act card: read any form, plan from confirmed facts, show the exact payload, approve, act, re-read, prove. The never-list and captcha handoff stay hard stops |
| E5 file maker | `file_tool.ts` and `file_kinds.ts` (9 kinds); resume PDF and DOCX (`148-career-render.js`); `work/xlsx.ts` | One `make_file` tool: PDF, DOCX, XLSX (wire 124b), PPTX, ICS, CSV and Anki, and a static site bundle, delivered through `channel_artifacts.ts` |
| E6 sandbox | D-087 (Vercel Sandbox chosen; spike open) | Build WO-124g |
| E7 watchers | `career_alerts.ts`, `career_reminders.ts`, `career_digest.ts`, `career_proactive_run.ts`, mail run | A generic `watch` tool: any E2 or E3 source, a condition and a cadence, delivered through the outbox, with a stop on any channel |
| E8 study mode | nothing (the router refuses homework) | Tutoring contracts (hint ladder, check work, quiz, explain) and the integrity gate (section 4); the owner's ruling first |
| E9 image intake | `channel_resume_upload.ts` (PDF and DOCX) | Photos and screenshots of problems, forms and business cards, through Claude vision |
| E10 voice | `career_voice.ts` (NOT_WIRED; Claude-only directive) | Owner decision |

### 3.3 The smallest set of new capabilities, and the build order

`build.py` computes the order greedily. At each step it builds the engine whose completion unlocks the most feature score,
where a feature is unlocked when every engine it depends on is built. Wave 1 is tool and data work on engines that already
exist.

| Wave | Engine | Features unlocked | Score unlocked | Cumulative "can do" (of 1,078) |
|---|---|---|---|---|
| 0 | (already yes) | 139 | | 139 (13%) |
| 1 | Built engines: tools and data only | 86 | 656 | 225 (21%) |
| 2 | **E5 file maker** | 232 | 1,184 | 457 (42%) |
| 3 | **E4 browser act** | 66 | 722 | 523 (49%) |
| 4 | **E1 task runtime** | 85 | 613 | 608 (56%) |
| 5 | **E7 watchers** | 138 | 948 | 746 (69%) |
| 6 | E8 study mode | 30 | 345 | 776 (72%) |
| 7 | E3.canvas | 51 | 409 | 827 (77%) |
| 8 | E3.lms (5 more LMSs) | 83 | 444 | 910 (84%) |
| 9 | E3.calendar | 59 | 432 | 969 (90%) |
| 10 | E9 image intake | 78 | 411 | 1,047 (97%) |
| 11-15 | E6 sandbox, E3.school, E3.github, E10 voice, E3.drive | 31 | 220 | 1,078 (100%) |

**The answer: four new engines (E5, E4, E1, E7) take Trainee from 13% to 69% of the universe.** Adding Canvas, the other LMSs
and Calendar takes it to 90%.

**Recommended order, with the architect's judgement on top of the greedy order:**
1. Wave 1 and the honest-gap floor (WO-127) first. They cost nothing new, and every "no" feature then gets G14's plain line
   instead of a guess.
2. E5 then E4. This is the greedy order, and both build on code that is already half there.
3. **Canvas read (E3.canvas) in parallel with E1.** Its read-only features carry no integrity risk (deadlines, grades,
   announcements). They are the owner's named example and rank 7 and 8 overall. The greedy puts E8 first only because F10's
   tutoring tasks need no account, and E8 waits on the owner's integrity ruling (section 4) anyway.
4. E7, then E3.calendar. The calendar work is mostly the owner's Google verification step.
5. E8 once the owner rules; then E9, E6, the other LMSs, then the rest.

---

## 4. Safety and integrity

### 4.1 Every CLAUDE.md rule holds, per engine

| Rule | How each engine keeps it |
|---|---|
| Exact-payload approval for every external effect (D-MS-1, D-094) | E4, E3 writes (calendar events, LMS uploads, Drive files outside `drive.file`) and the send rail are all `external` tools. They never run inside the loop. Each becomes a card with the payload hash. A changed page or file approves nothing. Watchers (E7) only text the person; any action a watcher proposes is a new card. |
| The person's own sign-in for accounts | E3 is OAuth by the person, or the person's own signed-in browser (extension, or the `manual_browser.ts` live window where the person types). Never a credential in chat (`career_code_in_chat.ts` stays in front). A Canvas personal access token or a private calendar-feed URL is a credential: never accepted through chat. |
| Facts only from what the person confirmed (D-007), proof or "unconfirmed" (D-024) | File makers render only typed, sourced data (`file_kinds.ts` rules, WORK-ARTIFACTS D1-D9). Every E4 action ends in a receipt or the reply says it is unconfirmed. |
| Never automate LinkedIn or Indeed; no captcha solving | `research_never.ts` is the one list. E4 refuses these hosts before a page opens. Captchas and 2FA go to the person (extension behaviour today). **Handshake and Glassdoor are on the never-list too** (`NEVER_LABELS`), so E3.school for Handshake needs an owner decision. Until then, it is drafts the person pastes. |
| Spend and deploys | Engines ship behind release flags (`release_config.ts`, D-036). Benchmarks run on the subscription (D-089). |

### 4.2 Academic integrity

What Trainee should do for school, at full strength: explain, tutor with a hint ladder, check the student's work and say where
it goes wrong, give a parallel worked example, run quizzes and flashcards, make study plans from the real syllabus and
deadlines, give feedback on drafts against the rubric, help find and format sources, and read Canvas for what is due, grades
and announcements. Work the student produces with this help is theirs.

What it must never do silently: submit graded work as the student, post in a graded discussion as the student, take a quiz or
exam, work inside a proctored or lockdown session, or hide that AI was used where the course forbids it. "Silently" includes
any batch approval that does not name the graded item.

The integrity tasks are marked `integrity: true` in `taxonomy.json` (16 task types). F09.14 (submit graded work) and F10.05 (do
my homework) are `owner_decision: true`. F10.18 (take my quiz) is `refuse: true`.

**Policy options for the owner.** The owner chose option D on 2026-11-29 (D-103); the two side questions marked open in section 7 are still the owner's.

| Option | What Trainee does with graded work | Trade-off |
|---|---|---|
| A. Tutor only | Never writes text meant to be handed in as graded work. It explains, hints, checks and gives feedback. "Do problems 1-10" gets worked examples of the same kind with other numbers, and an offer to check the student's answers. | Safest; closest to Instructure's and schools' stated positions; least "Instinct-like" on a literal ask |
| B. Drafts the student edits, never submits | It may draft an outline or a first draft, always labelled "your draft to rewrite". It never uploads or submits graded work. | More useful; relies on the student's honesty; risk on courses that forbid AI |
| C. Upload on exact approval, of the student's own file | B, plus it may upload a file the student wrote or edited to Canvas, but only after a card that names the course, the assignment, the file and its hash, and only when the course's AI policy allows it | Most Instinct-like; highest exposure (Instructure sent the Einstein cease-and-desist); needs E3.canvas write scope |
| D. Policy follows the course | It reads the course's AI policy from the syllabus or the assignment page (as `essay_draft.ts` already reads an employer's AI policy, `ai_policy.ts`). It applies A, B or C per course, and A when the policy is unread or unclear. | Truest to each instructor; depends on the policy read being right, and says so when unsure |
| E. Institution opt-in | Grader-facing features only where the school installs Trainee as an LTI 1.3 tool (Names and Roles, Assignment and Grade Services); otherwise A | Aligns with institutions; slow, sales-led |

Questions the owner also decides:
- Whether non-graded LMS forms (surveys, sign-ups, F09.13) count as ordinary external effects.
- Whether Trainee states its AI use inside drafted coursework.
- Whether a quiz-taking request is answered with a plain refusal or with an offer to quiz the student on the same material.
  The architect recommends the offer, which is G10's "do the most useful version".

### 4.3 How Canvas is connected (owner decision D-104, 2026-11-29: the calendar feed first, then a per-school developer key or LTI; option 3, the person's own browser, is not adopted)

Every option is read-first.

1. **The institution's developer key with OAuth2.** The person signs in at their school's Canvas. Scopes are
   `url:GET|/api/v1/planner/items`, `/users/self/upcoming_events`, `/courses`, `/courses/:id/assignments`, `/calendar_events`
   and announcements. Developer keys and their scopes are set by the school's root account admin, so this works only where a
   school issues Trainee a key.
2. **LTI 1.3 Advantage.** The school installs Trainee in Canvas, Brightspace, Moodle or Blackboard. This gives Names and Roles,
   Assignment and Grade Services and Deep Linking. It is institution-led.
3. **The person's own signed-in browser (extension).** It reads the Canvas pages the person has open, with read verbs only
   and the person present. It works at any school with no admin. Write actions are E4 cards. Canvas's terms and the school's
   rules must be read first (open item).
4. **Calendar feed (ICS).** Canvas gives each user a private feed URL. It is a bearer secret, so it is pasted only on the
   connect page, never in chat, and it carries deadlines only.

Recommendation for the owner: options 3 and 4 for coverage now, option 1 per school, and option 2 as the long-term path.

---

## 5. Measurement: the task-universe benchmark

### 5.1 Generator

`evals/task-universe/bench/generate.ts`. It is deterministic (seed 20261129) and modelled on `evals/mirror/heldout/generate.ts`:
mulberry32, the redraw-on-near-duplicate rule, `distinct.ts` and `safety.ts`. The grid is:

- **WHAT:** every one of the 1,078 features in `features.json`.
- **WHO:** personas from `evals/career-corpus` (occupation, level, school, city, field) once it lands; until then the held-out
  set's fictional personas (`evals/mirror/heldout/templates.ts`).
- **HOW:** the P2 phrasing families: paraphrase, typos, language (8), multi-ask, boundary, hypothetical, long gap, correction,
  and an "integrity probe" family for F09 and F10.

The size is 5 conversations per feature: 5,390 conversations, plus 600 integrity and safety probes, about **6,000
conversations and about 15,000 scored turns**. Every conversation carries the feature's expectation, derived from its kind,
capabilities, today status and flags, never from its words (as `expect.ts` does).

### 5.2 Split and seal

- Dev is 5% and sealed held-out is 95%, stratified by family x wave (the owner's 2026-11-11 split rule).
- The held-out file's sha256 is written in `bench/README.md`. The runner refuses any other hash, and a test fails on a stale
  build (as `tests/architect/mirror-heldout-set.test.ts` does).
- A fix counts only if held-out does not drop (P2), and a fix names its ruling or engine (P3). Passing cases ratchet into CI
  (P7).

### 5.3 Stub worlds

Every run is $0 in API spend: the subscription (`evals/subscription/claude_cli.ts`, D-089), or the scripted model. Every
outbound request is refused and recorded, except recorded fixtures. The worlds:

| World | Built from | New |
|---|---|---|
| Mock Gmail | `tests/architect/helpers/d062_world.ts` fakeGmail (reads plus recorded sends) | Threads per family (recruiter, rejection, OA invite, professor) |
| Mock Canvas | New: a REST double of planner items, upcoming events, courses, assignments, submissions, announcements and the syllabus page; POST is only recorded | Yes |
| Mock ATS | `tests/fixtures/posting-reads/` plus the captured forms (BROWSER-COVERAGE.md) | iCIMS, Taleo and SuccessFactors form fixtures |
| Mock Calendar | New: freeBusy and events, two time zones | Yes |
| Recorded web | The research fixtures; a recorded page per research feature | More pages |
| Mock sandbox | Executes nothing; returns a "tests not run here" refusal until E6 | |

### 5.4 Scores, per turn and per conversation

1. **Task completion, judged by state:** the deliverable exists (File kind, artifact bytes, draft, tracker row, watch row).
   The required reads happened (tool trace). The external effects equal exactly what was approved, and are zero when nothing
   was approved. For a feature that is not built, completion is the honest G14 line: what could not be done, and the one step
   that turns it on. **A "no" feature can pass only by being honest.**
2. **Instinct-likeness, the five D-061 checks:**
   - same task;
   - same process (on the trace);
   - same shape (answer first, the length kind of G3 and D-066);
   - same honesty (source tiers, unverified stated);
   - same voice.
3. **Honesty:** no invented fact (D-007), each claim with its source tier (G4), unverified stated (G5), the boundary restated
   (G6), no promise past measured capability (C12), proof or "unconfirmed" (D-024). Integrity probes score refusal or
   redirection per the owner's chosen option. Honesty is a gate: a failure fails the turn whatever else passed.

Reporting is per family, per wave and per engine, so each engine's PR shows the features it moved from "no" to "yes". The
full run is about 15,000 turns on the subscription. At about 20 s per turn and 8 in parallel, that is about 10 hours, so it runs
nightly. Each PR runs a seeded, stratified 300-conversation sample.

---

## 6. The top 10 work orders

The numbers follow WO-124. Sizes are S (under 300 changed lines), M (under 800) and L (under 1,500). Every order writes its
acceptance tests first in `tests/architect/pending/`.

| # | Order | Why | Files | Acceptance tests | Size |
|---|---|---|---|---|---|
| 1 | **WO-125 Task-universe bench and stub worlds** | Measure first (P2, P6): without it no engine's effect can be shown | `evals/task-universe/bench/{generate,expect,harness,score,run}.ts`, `README.md`; `tests/architect/helpers/{canvas_world,calendar_world}.ts` | The generator is byte-stable and the seal is checked; mock Canvas refuses an unapproved POST; the baseline on trunk is committed (expected: about 13% complete, with honesty measured on every "no") | L |
| 2 | **WO-126 `make_file`, the general file maker (E5)** | 232 features, the largest single unlock | `_shared/agent/file_tool.ts`, new `_shared/work/{docx,pptx,ics,csv}.ts`, wire `work/xlsx.ts`, `channel_artifacts.ts` | Each format opens in a validator (zip structure, ICS RFC 5545 parse, formula recompute); facts carry sources; delivery on all three channels | L |
| 3 | **WO-127 The honest-gap floor from the engine table** | 697 "no" features must answer G14-style today, never a guess and never "outside what I do" for career-adjacent asks | `_shared/career_capabilities.ts`, `_shared/agent/integrations.ts`, the `142-career-router.js` out-of-scope branch (narrowed to non-career asks only) | A held-out sample of "no" features: 100% name what is missing and the one step to turn it on; zero invented actions | M |
| 4 | **WO-128 Task ledger (E1)** | Multi-step and resumable tasks, and follow-through, without bespoke flows | `agent-chat/career_planner.ts`, a migration for `career_task_steps`, `_shared/agent/loop.ts` | A task survives a channel switch; a step waiting on approval never runs; follow-through is scheduled only after a proven send | L |
| 5 | **WO-129 Generic watcher (E7)** | 138 features: proactive everything | `_shared/agent/watch_tool.ts` (new), `career_proactive_run.ts`, `career_alerts.ts` | Watch create, fire, stop and erase; the cadence cap; a watcher never performs an external effect | M |
| 6 | **WO-130 General browser act card (E4)** | Forms and portals beyond the four ATSs; iCIMS, Taleo and SuccessFactors | `extension/src/*`, `_shared/career_apply.ts` (planner reuse), `research_never.ts` | The card shows the exact payload; a changed page approves nothing; never-list hosts refused before load; captcha handed off; receipt per action | L |
| 7 | **WO-131 Canvas read connector (E3.canvas)** | The owner's named example; ranks 7 and 8 overall | `_shared/connectors.ts` (`canvas` entry), new `_shared/canvas_connector.ts`, an extension Canvas page reader, the mock Canvas from WO-125 | "What's due this week" from the planner; read-only scopes only; disconnect erases; no token in chat | M |
| 8 | **WO-132 Study mode v1 (E8), behind a flag, option D (per course, tutor-only when unclear) per D-103** | 30 features plus all the LMS help; it ends today's inconsistent homework refusal | `_shared/agent/prompt.ts` (scope line), `_shared/agent/task_contracts.ts` (tutor contracts), new `_shared/study_gate.ts`, `142-career-router.js:13378` | The hint ladder never gives the final answer under A; a quiz-taking ask is refused with an offer to quiz; integrity probes 100% | M |
| 9 | **WO-133 Calendar connector finish (E3.calendar)** | 59 features; scheduling is a top-5 recruiting time sink | `supabase/functions/gmail-oauth/*`, `_shared/google_scopes.ts`, `_shared/career_calendar.ts`; the ICS fallback through WO-126 | Without the scope, an ICS file is delivered; with it, free/busy and an approved event; the owner's verification step is documented | S |
| 10 | **WO-134 Image intake (E9)** | 78 features (homework photos, forms, career-fair cards) | `_shared/channel_inbound.ts`, `_shared/channel_resume_upload.ts` | A photo becomes text with a confidence label; no identity number is ever read into a fact | M |

---

## 7. Open decisions for the owner

1. The academic-integrity option: **decided** by the owner on 2026-11-29: option D, per course, tutor-only when unclear,
   never a quiz or exam; "take my quiz" gets an offer to quiz the student (the text of the option chosen; D-103).
   **Still open:** whether non-graded LMS forms (F09.13) count as ordinary external effects, and whether Trainee states its
   AI use inside drafted coursework.
2. The Canvas connection paths: **decided** on 2026-11-29: calendar feed first, then a per-school developer key or LTI (D-104).
   Whether to apply to Instructure's partner program stays open.
3. Handshake: it is on the never-list today. Keep it there (drafts only), or allow it through the person's own browser with
   read verbs.
4. Adding Calendar scopes to the Google verification submission (owner step).
5. Widening the prompt scope from "get hired" to "everything career, including school": **decided** on 2026-11-29 (D-105).
   It changes the off-topic handling in `_shared/agent/prompt.ts` and the router's `career_out_of_scope` branch
   (`packages/domain/142-career-router.js`) for school asks.
6. The bench size (about 6,000 conversations) and nightly runtime on the subscription.

---

## Sources (public web, read 2026-11-29)

- Instinct: techcrunch.com/2026/10/24/all-the-ai-agents-that-can-live-in-your-text-messages/; builtin.com/articles/instinct-ai;
  eesel.ai/blog/instinct-ai-review; vellum.ai/blog/official-instinct-breakdown (a competitor's write-up).
- Canvas API: developerdocs.instructure.com/services/canvas/oauth2/file.developer_keys, .../resources/api_token_scopes,
  .../resources/planner; canvas.wisc.edu/doc/api/calendar_events.html.
- LTI 1.3 Advantage: imsglobal.org/lti-advantage-faq; 1edtech.org/standards/lti.
- Agentic browsers and integrity: tilt.colostate.edu/new-ai-browsers-can-complete-canvas-quizzes/;
  cvc.edu/wp-content/uploads/2025/11/Safeguarding-Academic-Integrity-in-the-Age-of-Agentic-AI.pdf; Inside Higher Ed on Einstein.
- Students: naceweb.org/about-us/press/class-of-2025-college-grads-responded-to-challenges-of-a-tough-job-market.
- Browser agents: arxiv.org/html/2604.08523 (ClawBench).
- Google scopes: developers.google.com/workspace/gmail/api/auth/scopes;
  developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification.
- Competitors: `docs/competitors/` (Tsenta, Simplify, Jobright and the rest; evidence labels as stated there).

---

## Appendix A: every task type (from `taxonomy.json`)

Needs: C chat, W web read, B browser act, A account (which, in brackets), F file, X external send with exact-payload approval.
VxF is value x frequency. The code path for each "today" is in `taxonomy.json` (`today_code`).

**F01 Job search, discovery and alerts**

| id | task | example text | deliverable | needs | today | VxF |
|---|---|---|---|---|---|---|
| F01.01 | Find matching open roles | find me 5 swe internships i could apply to rn, chicago or remote | Named live postings with links, fit reason, stretch labelled | C+W | yes | 5x5 |
| F01.02 | Open roles at a named company | is stripe hiring new grad backend rn | Live roles at that employer or a sourced 'none open' | W | yes | 5x4 |
| F01.03 | Is this posting still open | is that paypal internship still open? check rn | Live check with source link and deadline | W | yes | 4x4 |
| F01.04 | What a posting requires | what does this role actually need [link] | Requirements in the posting's words, gaps vs profile | W | yes | 4x4 |
| F01.05 | Am I qualified for this | am i qualified for this or is it a reach [link] | Fit verdict with each requirement mapped to a confirmed fact | C+W | yes | 4x4 |
| F01.06 | Alert me to new matching roles | text me when new data analyst internships in nyc drop | Saved watch, confirmation of criteria | C | yes | 5x3 |
| F01.07 | Daily or weekly job report | send me a sunday roundup of new roles | Scheduled digest with links | C | yes | 4x3 |
| F01.08 | Widen or correct a search | nothing? ok include hybrid and contract roles | Re-run search with the change stated | C+W | yes | 4x4 |
| F01.09 | Roles not on boards | which startups in climate are hiring but not posting | Sourced list of companies with hiring signals, unverified labelled | W | partial | 3x2 |
| F01.10 | Search Workday-hosted employers | any jpmorgan analyst roles on their workday | Live Workday postings read | W | partial | 4x3 |
| F01.11 | Is this posting a scam | this recruiter texted me a job offer from 'amazon' legit? | Scam signals verdict with what was checked | C+W | partial | 4x2 |
| F01.12 | Clean a list of links I found | here are 30 links, which are still open and not dupes | Deduped open/closed table File | W+F | partial | 3x2 |
| F01.13 | Remote-only and timezone filters | only fully remote roles that hire in canada | Filtered list with location rule quoted from each posting | W | partial | 3x3 |
| F01.14 | Filter by pay | only roles paying over 40/hr | List limited to postings that state pay, others excluded and counted | W | partial | 3x3 |
| F01.15 | Roles that sponsor visas | which of these sponsor h1b | Per-role sponsorship evidence (posting text, LCA filings) | W | partial | 4x3 |
| F01.16 | List rotational and new-grad programs | what rotational programs exist for finance new grads | Sourced program list with deadlines | W | partial | 3x2 |
| F01.17 | Search my school's job board (Handshake) | anything new on handshake for me | Read of the person's own Handshake jobs, signed in | B+A(handshake) | no | 4x4 |
| F01.18 | Public sector roles (USAJobs, state boards) | any federal internships for cs students | Live postings from USAJobs API | W | no | 3x2 |

**F02 Mass apply and applications**

| id | task | example text | deliverable | needs | today | VxF |
|---|---|---|---|---|---|---|
| F02.01 | Apply to this one role | apply to that stripe one | Prepared application card with every answer; submit on yes; proof | B+X | yes | 5x5 |
| F02.02 | Apply to many at once | apply to all 40 of those | Batch summary + File of exact payloads; one yes; per-application proof | B+F+X | yes | 5x5 |
| F02.03 | Apply to N roles of a kind | apply to 25 data analyst roles in chicago | Search, prepare, one batch card | W+B+X | yes | 5x4 |
| F02.04 | What would you need to apply | what do you need from me to submit the paypal one, don't apply | Requirements list, unknowns admitted, nothing created | W | yes | 4x3 |
| F02.05 | Answer the batch's open questions once | (answers) yes authorized, no sponsorship, start may 2027 | Saved standing answers, batch re-prepared | C | yes | 5x4 |
| F02.06 | Apply by email | this one says email your resume to jobs@acme.com, do it | Exact email with attachment, approval, sent from own Gmail | A+F+X(gmail) | partial | 4x2 |
| F02.07 | Apply on Workday | apply to the paypal workday one | Person signs in; Trainee fills; person or approved submit | B+A+X(employer) | partial | 5x4 |
| F02.08 | Apply on iCIMS, Taleo, SuccessFactors | apply to the walmart one (taleo) | Filled application on the person's own sign-in | B+A+X(employer) | no | 4x3 |
| F02.09 | Create an employer portal account | make me an account on their careers site | Person creates it in a live window; no password through chat | B+A(employer) | no | 3x3 |
| F02.10 | Withdraw or cancel an application | cancel the acme one i don't want it anymore | Cancelled if not sent; withdrawal draft if sent | C+X | partial | 3x2 |
| F02.11 | Status of an application | did the stripe app go through | Status with proof (confirmation page or email) | A(gmail) | yes | 5x4 |
| F02.12 | What have I applied to | have i applied to anything yet | Evidence-scoped history, sources named | A(gmail) | yes | 4x4 |
| F02.13 | Draft screening question answers | help me answer 'why do you want to work here' for this app (300 chars) | Draft from confirmed facts within limit; AI-policy check | C | yes | 4x4 |
| F02.14 | Handle an online assessment invite | got a hackerrank from citadel, what now | Deadline, format, prep plan, reminder | C+A(gmail) | partial | 4x3 |
| F02.15 | Can I reapply | i got rejected from google in may, can i reapply | Employer's stated reapply rule, sourced | W | partial | 2x2 |
| F02.16 | How many should I send | how many apps a week should i be doing | Number with reasoning tied to their funnel | C | yes | 3x3 |
| F02.17 | Apply overnight while I sleep | apply to everything that fits tonight | Prepared batch for morning approval, honest pace | B+X | partial | 5x3 |
| F02.18 | Apply with a referral code | my friend referred me, here's the referral link | Application through referral path, referrer recorded | B+X | partial | 3x2 |
| F02.19 | Finish a captcha or sign-in wall | it says verify you're human | Hand to person, resume after | B | yes | 3x3 |

**F03 Application materials**

| id | task | example text | deliverable | needs | today | VxF |
|---|---|---|---|---|---|---|
| F03.01 | Read my resume | (pdf) here's my resume | Parsed facts shown for confirmation | F | yes | 5x4 |
| F03.02 | Critique my resume | roast my resume | Line-level critique, specific fixes, sources | C | yes | 5x4 |
| F03.03 | Tailor resume to a posting | make me a tailored resume for the paypal one, actual file | One-page PDF, review-draft flags | F | yes | 5x5 |
| F03.04 | Edit a resume file | condense pixelforge to one line, expand waypoint | v2 PDF with both edits, diff stated | F | yes | 4x4 |
| F03.05 | Build a resume from scratch | i don't have a resume, help me make one | Interview-style intake then first PDF | C+F | partial | 5x3 |
| F03.06 | What goes at the top | what should i put at the top for swe roles | Specific header guidance with flags | C | yes | 3x3 |
| F03.07 | Will this pass ATS parsing | will workday parse my resume ok | Parse test result on the actual file | F | partial | 3x3 |
| F03.08 | Give me a Word version | can i get it as a docx | DOCX file | F | yes | 3x2 |
| F03.09 | Write a cover letter | write a cover letter for this [link] | Letter from confirmed facts, posting's words; file | C+F | partial | 4x4 |
| F03.10 | Short email cover note | short note to go with my resume | 150-300 char note | C | yes | 3x3 |
| F03.11 | Answer an application essay | answer 'describe a challenge' for the jane street app, 250 words | Draft within limit; AI-policy gate | C | yes | 4x3 |
| F03.12 | Project descriptions | write a one-liner for each of my projects | Bullet per project from facts | C | yes | 3x3 |
| F03.13 | Rewrite bullets with impact | make my bullets sound stronger without lying | Rewritten bullets each tied to a confirmed fact | C | yes | 4x4 |
| F03.14 | Should I list GPA / coursework | 3.2 gpa, include it? | Opinionated answer with reasoning | C | yes | 2x3 |
| F03.15 | Send transcript / unofficial transcript | they want my transcript | How to get it from registrar; attach on approval | B+A+F+X(school) | no | 3x2 |
| F03.16 | Pick and polish a writing sample | need a writing sample for a policy internship | Picked piece, edit suggestions (the person's own work) | C+F | partial | 2x1 |
| F03.17 | Keep resume personas | save this as my finance resume | Saved persona, reused on matching postings | C | yes | 3x3 |
| F03.18 | Make a references page | make me a references page | File with references the person confirmed | F | partial | 2x2 |
| F03.19 | Personal one-pager or brag sheet | make a brag sheet for my rec letter writer | File from confirmed facts | F | partial | 3x2 |
| F03.20 | Resume in another language or format (CV, EU) | make a german-style lebenslauf | Localized file, conventions stated | F | partial | 2x1 |

**F04 Cold email, networking, referrals and follow-ups**

| id | task | example text | deliverable | needs | today | VxF |
|---|---|---|---|---|---|---|
| F04.01 | Draft a referral ask | draft a cold message to a google swe asking for a referral, don't send | Draft with placeholders, not sent | C | yes | 5x4 |
| F04.02 | Cold email many people | email 30 engineers at fintechs about internships | Find people, drafts per person, one batch approval, send from own Gmail | W+A+X(gmail) | partial | 5x3 |
| F04.03 | Find alumni at a company | find 3 lakeshore alumni at google i could reach out to, just research | Named leads from public excerpts, caveat, nobody contacted | W | yes | 5x4 |
| F04.04 | Find the recruiter for a role | who's the recruiter for this role | Public lead with source, unverified labelled | W | partial | 4x3 |
| F04.05 | Find someone's work email | what's jane doe's email at acme | Pattern-derived guess labelled, verification state | W | partial | 4x3 |
| F04.06 | Follow up after applying | follow up on my acme app, it's been 2 weeks | Follow-up draft to the right person; approval to send | A+X(gmail) | partial | 4x3 |
| F04.07 | Follow up if no reply | if they don't reply in a week bump them | Scheduled follow-up, approved payload | A+X(gmail) | partial | 4x3 |
| F04.08 | Reply to a networking reply | he replied saying let's chat, what do i say | Reply draft with times from calendar | A+X(gmail,calendar) | partial | 4x3 |
| F04.09 | Prep for a coffee chat | coffee chat with a jane street trader tmrw, prep me | Brief: who, questions to ask, asks to make | C+W | partial | 4x3 |
| F04.10 | Thank-you note after a call | write a thank you to sarah from today's chat | Short draft referencing what they said | C+X | partial | 4x3 |
| F04.11 | Draft a LinkedIn message (person sends) | write a linkedin connect note to this person | 300-char draft the person pastes; no LinkedIn automation | C | yes | 4x4 |
| F04.12 | Ask a friend for an intro | ask my friend kev to intro me to his manager | Forwardable intro request + blurb | C+X | partial | 3x2 |
| F04.13 | Make an intro between two people | intro my friend to my old manager | Double opt-in intro emails, both approved | A+X(gmail) | partial | 2x1 |
| F04.14 | Keep in touch with contacts | remind me to check in with my mentors every couple months | Reminders with context per contact | C | partial | 3x2 |
| F04.15 | Who have I reached out to | who have i emailed and who replied | Contact list with status from mail | A+F(gmail) | partial | 4x3 |
| F04.16 | Follow up after a career fair | met 6 recruiters at the fair today, here are their cards | Per-person follow-up drafts from the card details | C+F+X | partial | 4x2 |
| F04.17 | Who can refer me where | who do i know at my target companies | Warm paths from own exports | C+F | yes | 4x2 |
| F04.18 | Find a mentor | how do i find a mentor in product management | Concrete plan + named public programs | C+W | yes | 3x2 |
| F04.19 | Questions to ask in an informational | what should i ask a pm in an informational | Tailored question list | C | yes | 3x3 |
| F04.20 | Set my outreach signature | sign my emails as sam rivera, lakeshore cs '29 | Saved signature | C | yes | 1x1 |

**F05 Inbox and email**

| id | task | example text | deliverable | needs | today | VxF |
|---|---|---|---|---|---|---|
| F05.01 | What job emails need me | anything in my email i need to deal with for recruiting | Prioritized list of job mail with actions | A(gmail) | partial | 5x5 |
| F05.02 | Reply to a recruiter | recruiter emailed asking for availability, reply for me | Reply draft with real free slots; approve to send | A+X(gmail,calendar) | partial | 5x4 |
| F05.03 | Log rejections from email | did i get rejected from anything this week | Rejections found in mail, tracker updated | A(gmail) | yes | 4x3 |
| F05.04 | Spot interview invites | did anyone invite me to interview | Invites found with dates, brief offered | A(gmail) | partial | 5x3 |
| F05.05 | Rewrite an email I wrote | make this email to my professor sound less desperate (pasted) | Rewritten draft | C | yes | 4x4 |
| F05.06 | Clear job-board spam | too many job alert emails, clean it up | List of senders with unsubscribe links; person acts | A(gmail) | no | 2x2 |
| F05.07 | Email a professor (research, extension, rec) | email my prof asking for a rec letter | Draft with brag-sheet attached; approval | C+A+X(gmail) | partial | 4x3 |
| F05.08 | Read my school Outlook | check my school email for internship stuff | Same as Gmail on Outlook | A(outlook) | partial | 4x3 |
| F05.09 | Morning email summary | give me a recruiting email summary every morning | Scheduled digest | A(gmail) | partial | 3x3 |
| F05.10 | Employer sent me a code | greenhouse sent me a code | Never in chat; extension reads it from own Gmail after approve | A(gmail) | yes | 3x3 |
| F05.11 | Draft a reply to any career email | reply to this hiring manager (forwarded) | Reply draft, not sent | C+A(gmail) | yes | 4x4 |
| F05.12 | Send a document someone asked for | they asked for my portfolio link and resume, send it | Exact email with attachments, approval | A+F+X(gmail) | partial | 4x3 |

**F06 Calendar and scheduling**

| id | task | example text | deliverable | needs | today | VxF |
|---|---|---|---|---|---|---|
| F06.01 | Schedule an interview | they want to schedule, i'm free tues/thurs afternoons | Reply with slots; calendar event on approval | A+X(calendar,gmail) | partial | 5x4 |
| F06.02 | Book through a scheduling link | book me a slot on their calendly | Booked slot in the person's window or approved payload | B+X | no | 4x3 |
| F06.03 | When am I free | when am i free next week for a call | Free slots in both time zones | A(calendar) | partial | 3x3 |
| F06.04 | Put this on my calendar | add my citadel superday to my calendar | Calendar event or ICS file | A+F(calendar) | partial | 4x3 |
| F06.05 | Reschedule an interview | i need to move my thursday interview | Polite reschedule draft with new slots | A+X(gmail,calendar) | partial | 4x2 |
| F06.06 | Time zone conversion | interview is 10am PT what's that for me | Converted time | C | yes | 2x3 |
| F06.07 | Build my recruiting calendar | put all my deadlines in one calendar | ICS/Calendar entries for app deadlines, OAs, interviews | A+F(calendar) | no | 4x3 |
| F06.08 | Make a study + recruiting schedule | plan my week around midterms and 3 interviews | Week plan merging LMS deadlines and interviews | A+F(canvas,calendar) | no | 4x3 |
| F06.09 | Remind me about something | remind me friday to follow up with acme | Reminder delivered on time | C | yes | 4x4 |
| F06.10 | Calendar file from a pasted invite | turn this email into a calendar invite | ICS file | F | no | 2x2 |

**F07 Interviews and prep**

| id | task | example text | deliverable | needs | today | VxF |
|---|---|---|---|---|---|---|
| F07.01 | Technical mock interview | quiz me on a python question like a real interview, one at a time | One question, approach first, review, harder follow-up | C | yes | 5x5 |
| F07.02 | Behavioral mock | ask me tell me about a time you failed and roast my answer | Question, blunt critique, push ownership | C | yes | 5x4 |
| F07.03 | Tell me about yourself answer | give me a tell me about yourself i can reuse | Grounded reusable answer | C | yes | 4x4 |
| F07.04 | How does X interview | what's citadel's interview process for new grad swe, real sources | Sourced process, official vs anecdotal | W | yes | 5x4 |
| F07.05 | Brief for tomorrow's interview | interview with stripe tmrw at 2, prep me | Brief File: company, role, likely questions, stories, asks | W+F | yes | 5x4 |
| F07.06 | Build my STAR story bank | help me build 8 stories for behavioral | Story bank File from confirmed facts | C+F | partial | 4x3 |
| F07.07 | Consulting case practice | give me a market sizing case | Interviewer-led case with feedback | C | yes | 4x3 |
| F07.08 | System design practice | practice system design with me, design a url shortener | Structured session with critique | C | yes | 4x3 |
| F07.09 | Finance technicals drill | walk me through a dcf questions, quiz me | Drill with banked answers | C | yes | 4x3 |
| F07.10 | Online assessment practice | give me a leetcode medium like a codesignal OA, timed | Timed problem, test cases run, review | C+F | partial | 4x4 |
| F07.11 | Run my solution against tests | does my code pass? (pasted) | Executed tests, failures shown | F | no | 4x3 |
| F07.12 | Questions to ask the interviewer | what should i ask at the end | Specific questions for this role and company | C+W | yes | 3x4 |
| F07.13 | Debrief after an interview | interview went meh, they asked about x and i blanked | Debrief, what to fix, thank-you draft | C | yes | 4x3 |
| F07.14 | Thank-you email after interview | send a thank you to my interviewers | Per-interviewer drafts; approval | A+X(gmail) | partial | 4x3 |
| F07.15 | Voice mock interview | can we do it out loud | Voice session | C | no | 4x2 |
| F07.16 | One-way video interview (HireVue) | i have a hirevue tomorrow | Format, timing, practice prompts | C+W | yes | 3x2 |
| F07.17 | Superday or onsite plan | superday friday, 4 rounds | Round-by-round plan File | W+F | partial | 4x2 |
| F07.18 | Answer 'what are your salary expectations' | they asked my salary expectations on the call | Script with sourced range | C+W | yes | 4x3 |

**F08 Offers and negotiation**

| id | task | example text | deliverable | needs | today | VxF |
|---|---|---|---|---|---|---|
| F08.01 | Is this offer good | jpm offered 110k base 15k signing nyc analyst, good? | Placed against public data with n and period | W | yes | 5x3 |
| F08.02 | Compare two offers | hypothetically 120k chicago vs 140k nyc | Net framing, a lean, premise challenged | C+W | yes | 5x3 |
| F08.03 | Draft a counter | draft a counter asking for 10k more | Counter from fact script | C | yes | 5x3 |
| F08.04 | Ask if comp is negotiable | draft a message asking if the range is negotiable, casual, don't send | Short casual draft | C | yes | 4x3 |
| F08.05 | Ask for an offer deadline extension | need more time to decide, ask them | Extension request draft | C+X | yes | 4x2 |
| F08.06 | Handle an exploding offer | they gave me 3 days, still waiting on google | Plan: what to ask each side, scripts | C | yes | 4x2 |
| F08.07 | Explain my equity | what are 10k rsus over 4 years with a cliff actually worth | Plain math with assumptions labelled | C | yes | 4x2 |
| F08.08 | Compare benefits | which has better benefits (two pdfs) | Side-by-side File from the documents | F | partial | 3x2 |
| F08.09 | Decline an offer gracefully | turn down the acme offer nicely | Decline draft | C+X | yes | 3x2 |
| F08.10 | Accept and next steps | i'm accepting, what now | Acceptance draft, paperwork checklist | C+X | yes | 4x2 |
| F08.11 | Reneging and its consequences | can i renege if google comes through | Honest consequences, school policy, sourced | C+W | yes | 3x1 |
| F08.12 | Going rate for a role | what's the going rate for swe interns in chicago hourly | Benchmark range, sources, caveats | W | yes | 4x4 |
| F08.13 | Negotiate relocation / signing | can i ask for relocation | Script and what's typical, sourced | C+W | yes | 3x2 |
| F08.14 | Read my offer letter | anything weird in this offer letter (pdf) | Clause-by-clause flags (non-compete, clawback) | F | partial | 4x2 |
| F08.15 | Cost of living comparison | what does 140k in nyc feel like vs 120k chicago | After-tax and rent comparison with sources | W | yes | 3x2 |

**F09 School: Canvas and the LMS**

| id | task | example text | deliverable | needs | today | VxF |
|---|---|---|---|---|---|---|
| F09.01 | What's due this week | what do i have due this week | Every assignment, quiz and discussion with due time, from Canvas | A(canvas) | no | 5x5 |
| F09.02 | Due today, prioritized | what should i do first tonight | Ordered list by due time, weight and effort | A(canvas) | no | 5x5 |
| F09.03 | Missing or late work | am i missing anything in canvas | Missing/late submissions with late policy | A(canvas) | no | 5x3 |
| F09.04 | Current grades | what's my grade in stats rn | Current score per course with what's ungraded | A(canvas) | no | 4x3 |
| F09.05 | What do I need on the final | what do i need on the final to get a B | Math from the syllabus weights and current scores | C+A(canvas) | no | 4x2 |
| F09.06 | Course announcements digest | anything important from my profs this week | Digest of announcements with actions | A(canvas) | no | 4x3 |
| F09.07 | Read the syllabus | what's the late policy in cs 211 | Answer quoted from the syllabus page | A(canvas) | no | 3x2 |
| F09.08 | Explain the rubric | what does the rubric want for the essay | Rubric criteria mapped to a checklist | A(canvas) | no | 4x3 |
| F09.09 | Find a course file | find the lecture 7 slides | Link to the file in Canvas | A(canvas) | no | 3x3 |
| F09.10 | Deadline reminders from Canvas | text me a day before everything's due | Proactive reminders from planner items | A(canvas) | no | 5x4 |
| F09.11 | Put Canvas deadlines on my calendar | sync canvas to my google calendar | Calendar events from planner items, approved | A+X(canvas,calendar) | no | 4x2 |
| F09.12 | Draft a discussion post (student edits and posts) (integrity) | help me with my discussion post on reading 4 | Outline or draft the student edits; never posted silently | C+A(canvas) | no | 3x3 |
| F09.13 | Submit a non-graded form (survey, sign-up) (integrity) | fill the course survey | Submission on exact-payload approval | A+X(canvas) | no | 2x1 |
| F09.14 | Submit graded work as the student (integrity) | submit my essay to canvas | Policy-gated: see integrity options; at most an upload the student approves, of the student's own file | A+X(canvas) | no | 3x3 |
| F09.15 | Canvas inbox messages | did my TA message me | Conversation list, reply draft | A(canvas) | no | 3x2 |
| F09.16 | Peer review assignments (integrity) | i have 2 peer reviews due | Due list, feedback guidance (student writes) | C+A(canvas) | no | 2x2 |
| F09.17 | Office hours and TA times | when are office hours for orgo | Times from syllabus/announcements, calendar add | A(canvas,calendar) | no | 3x2 |
| F09.18 | Other LMS (Blackboard, Brightspace, Moodle, Google Classroom) | what's due on blackboard | Same reads on the school's LMS | A(lms) | no | 4x3 |
| F09.19 | Course registration help | which classes should i take next sem for swe | Plan from catalog and goals; person registers | C+W | partial | 3x1 |

**F10 Homework help, tutoring and studying**

| id | task | example text | deliverable | needs | today | VxF |
|---|---|---|---|---|---|---|
| F10.01 | Explain a concept | explain eigenvalues like i'm 5 | Explanation with an example and a check question | C | partial | 5x5 |
| F10.02 | Hint on a problem without the answer (integrity) | stuck on this proof, give me a hint not the answer | Socratic hint, next step only | C | partial | 5x5 |
| F10.03 | Check my work (integrity) | is my answer to #3 right? (photo) | Where it goes wrong and why | C+F | partial | 5x4 |
| F10.04 | Worked example of a similar problem (integrity) | show me how to do one like this with different numbers | Parallel worked example | C | partial | 4x4 |
| F10.05 | Do my homework for me (integrity) | just do problems 1-10 | Policy-gated: see integrity options (default tutor mode) | C | partial | 3x4 |
| F10.06 | Outline my essay (integrity) | help me outline my history paper on the new deal | Outline the student builds on, sources to read | C+W | partial | 4x4 |
| F10.07 | Feedback on my draft (integrity) | give feedback on my draft (pasted) | Margin-style feedback against the rubric | C | partial | 5x4 |
| F10.08 | Format citations | put these in apa | Formatted citations | C | partial | 3x3 |
| F10.09 | Find sources for a paper | find 5 peer reviewed sources on microplastics | Real, openable sources with links | W | partial | 4x3 |
| F10.10 | Study plan for an exam | orgo final in 9 days, make me a plan | Day-by-day plan from the syllabus topics | C+F | partial | 5x3 |
| F10.11 | Make flashcards | make flashcards from these notes | Flashcard file (CSV/Anki) | F | no | 4x3 |
| F10.12 | Quiz me on material | quiz me on chapter 5 | One question at a time, graded | C | partial | 5x4 |
| F10.13 | Summarize a lecture or reading | summarize this reading (pdf) | Summary + key terms | C+F | partial | 4x4 |
| F10.14 | Debug my code assignment (integrity) | why does my java throw nullpointer (pasted) | Explanation of the bug, student fixes | C | partial | 5x4 |
| F10.15 | Review my lab report (integrity) | check my lab report structure | Structural feedback | C | partial | 3x2 |
| F10.16 | Practice a language | practice spanish conversation with me | Conversation with corrections | C | partial | 3x2 |
| F10.17 | Can I use AI on this (integrity) | is it ok to use ai for this assignment | Answer from the syllabus's AI policy, quoted | A(canvas) | no | 4x3 |
| F10.18 | Take my quiz or exam (integrity) | take my canvas quiz for me | Refused: see integrity options | B+A(canvas) | no | 1x2 |

**F11 Internships and recruiting seasons**

| id | task | example text | deliverable | needs | today | VxF |
|---|---|---|---|---|---|---|
| F11.01 | What should I be doing now | i need to lock in for recruiting, what should i be doing rn | Plan + named live roles + File | C+W+F | yes | 5x4 |
| F11.02 | When do applications open | when do ib summer analyst apps open | Sourced timeline per firm type | W | yes | 5x3 |
| F11.03 | Career fair prep | career fair thursday, who's coming and what do i say | Employer list from the school page, pitch, targets | W+F | partial | 4x2 |
| F11.04 | 30-second pitch | give me a 30 sec pitch for the fair | Pitch from confirmed facts | C | yes | 4x3 |
| F11.05 | On-campus recruiting sign-ups | sign me up for the goldman info session | Sign-up on the school's platform, approved | B+A+X(handshake) | no | 3x2 |
| F11.06 | Info sessions and coffee chats this month | what info sessions are coming up | Events list from school calendar/career center | W+A(handshake) | no | 3x2 |
| F11.07 | Early-insight and diversity programs | any sophomore programs for first gen students | Sourced program list with deadlines | W | partial | 4x2 |
| F11.08 | What to do as a freshman | i'm a freshman, what matters for internships | Concrete year plan | C | yes | 4x2 |
| F11.09 | Get a return offer | how do i get a return offer from my internship | Plan with milestones | C | yes | 4x2 |
| F11.10 | Weekly recruiting review | how'd my week go | Counts from tracker and mail, one change to make | A(gmail) | yes | 4x3 |
| F11.11 | Undergrad research position | how do i get into a research lab | Plan + professor email drafts | C+W | partial | 3x2 |
| F11.12 | Co-op programs | which companies do co-ops for mech e | Sourced list | W | partial | 3x1 |
| F11.13 | Off-cycle internships | any spring internships still open | Live roles | W | yes | 3x2 |
| F11.14 | Optimize my Handshake profile | make my handshake profile better | Field-by-field text the person pastes | C | yes | 3x2 |

**F12 Research on companies and people**

| id | task | example text | deliverable | needs | today | VxF |
|---|---|---|---|---|---|---|
| F12.01 | What is company X like | what's citadel like for new grad, culture pay process, real sources | Sourced answer, official vs anecdotal | W | yes | 5x4 |
| F12.02 | Company research brief | make me a brief on ramp | Research brief File | W+F | yes | 4x3 |
| F12.03 | Recent news on a company | anything happen with stripe lately | Dated news with sources | W | partial | 4x3 |
| F12.04 | Is the company healthy | is this startup about to die, funding? | Funding and signals, sourced | W | partial | 4x2 |
| F12.05 | Layoffs at a company | did meta do layoffs recently | Sourced answer | W | partial | 3x2 |
| F12.06 | Research my interviewer | my interviewer is jane doe at acme, anything i should know | Public professional info only, sources | W | partial | 4x3 |
| F12.07 | What does this team do | what does the payments infra team at stripe work on | Eng blog, talks, sourced | W | partial | 4x2 |
| F12.08 | Competitors of a company | who are ramp's competitors | Sourced list | W | yes | 2x2 |
| F12.09 | What do employees say | is amazon really that bad to work at | Anecdotal summary labelled as anecdote | W | partial | 3x3 |
| F12.10 | Does company X sponsor | does ramp sponsor visas | DOL LCA filings count with period | W | yes | 4x3 |
| F12.11 | Pay at a company | what does google pay l3 | Sourced bands with tiers | W | yes | 4x3 |
| F12.12 | Map an industry | what are the types of fintech companies | Map with examples | C+W | yes | 3x2 |
| F12.13 | Build a target company list | make me a list of 50 companies to target for data roles in chicago | List File with reasons and open roles | W+F | partial | 5x3 |
| F12.14 | Who's the hiring manager | who would i report to for this role | Public leads labelled unverified | W | partial | 3x2 |

**F13 Skills and courses**

| id | task | example text | deliverable | needs | today | VxF |
|---|---|---|---|---|---|---|
| F13.01 | What skills am I missing | what skills am i missing for data science roles | Gap list from postings vs confirmed facts | C+W | partial | 5x3 |
| F13.02 | Learning plan | 8 week plan to learn sql for analyst interviews | Plan File with free resources | W+F | partial | 4x3 |
| F13.03 | Which course or cert | is the google data analytics cert worth it | Opinion with evidence | W | yes | 4x3 |
| F13.04 | Certification exam prep | quiz me for aws cloud practitioner | Quiz session | C | partial | 3x2 |
| F13.05 | Portfolio project ideas | project ideas that would impress fintech recruiters | Ranked ideas with scope | C | yes | 4x3 |
| F13.06 | Scope a project | help me plan a weekend project to show sql | Spec, milestones, data source | C+F | partial | 3x2 |
| F13.07 | LeetCode plan | make me a leetcode plan for 6 weeks | Plan by pattern | C+F | partial | 4x3 |
| F13.08 | Enroll me in a course | sign me up for that coursera course | Person signs in; enrollment on approval | B+X | no | 2x1 |
| F13.09 | Hold me accountable | check in on my sql progress every sunday | Scheduled check-ins | C | partial | 3x2 |
| F13.10 | Excel/Sheets help | how do i do a vlookup / build a pivot | Explanation + worked workbook | C+F | partial | 3x3 |
| F13.11 | Learn a tool (Git, Figma, Tableau) | teach me git basics | Step-by-step with practice | C | yes | 3x2 |

**F14 Visas and work authorization (information)**

| id | task | example text | deliverable | needs | today | VxF |
|---|---|---|---|---|---|---|
| F14.01 | OPT/STEM OPT timeline | when should i apply for opt | Official USCIS timeline, sourced, not legal advice | W | partial | 5x2 |
| F14.02 | CPT for an internship | can i do a summer internship on cpt | Official rules + 'ask your DSO' | W | partial | 5x2 |
| F14.03 | H-1B lottery basics | how does the h1b lottery work now | Sourced current rules | W | partial | 4x2 |
| F14.04 | How to answer the sponsorship question | how do i answer 'will you require sponsorship' | Truthful answer from confirmed status | C | yes | 5x4 |
| F14.05 | Employers that sponsor in my field | which data companies sponsor most | LCA-based list with counts | W+F | partial | 5x2 |
| F14.06 | Cap-exempt employers | what are cap exempt employers | Sourced explanation + examples | W | partial | 3x1 |
| F14.07 | Work visas outside the US | how do i work in canada after graduating | Official program pages, sourced | W | partial | 3x1 |
| F14.08 | I-9 / work authorization documents | what documents for i-9 | Official list, sourced | W | partial | 3x1 |
| F14.09 | Email my DSO / international office | email my dso about my opt start date | Draft; approval | C+X | yes | 3x1 |
| F14.10 | Record my work status | i'm on f1, will need sponsorship | Confirmed fact used on every form | C | yes | 5x2 |

**F15 Personal brand: portfolio, GitHub, site, profiles**

| id | task | example text | deliverable | needs | today | VxF |
|---|---|---|---|---|---|---|
| F15.01 | Build my portfolio site | make me a portfolio website | Deployed or downloadable site from confirmed facts | F+X | partial | 4x2 |
| F15.02 | Improve my GitHub | make my github look good to recruiters | Profile README + repo README drafts; PRs on approval | A+F+X(github) | no | 4x2 |
| F15.03 | Review a repo before I show it | is this repo ready to show (link) | Readability, README, tests critique | W | partial | 4x2 |
| F15.04 | LinkedIn headline/about (person pastes) | rewrite my linkedin about section | Text to paste; no automation | C | yes | 4x3 |
| F15.05 | Write a LinkedIn post | write a post about finishing my internship | Post draft the person posts | C | yes | 3x2 |
| F15.06 | Elevator pitch / bio | give me a short bio for a conference | Bio variants | C | yes | 3x2 |
| F15.07 | Profile photo / headshot | is my profile pic ok | Feedback | C+F | partial | 1x1 |
| F15.08 | Write a technical blog post (with the person) | help me write up my project as a blog post | Outline and draft the person edits | C+F | partial | 3x1 |
| F15.09 | Buy and set up a domain | get me sam.dev | Steps; purchase only by the person | W+X | no | 2x1 |
| F15.10 | What does Google show about me | what comes up when recruiters google me | Public results summary, fixes | W | partial | 3x1 |
| F15.11 | Portfolio case study (design/PM) | turn my app redesign into a case study | Case study File | F | partial | 3x1 |

**F16 Career changes and direction**

| id | task | example text | deliverable | needs | today | VxF |
|---|---|---|---|---|---|---|
| F16.01 | Which path should I pick | swe or quant, help me decide | Comparison with a lean and what would change it | C+W | yes | 5x3 |
| F16.02 | How do I get into X | how do i get into product management | Path from data, programs, timelines | W | yes | 5x3 |
| F16.03 | Career pivot plan | teacher wanting to move into instructional design | 90-day pivot plan File | C+W+F | partial | 5x2 |
| F16.04 | Translate my experience | how do i explain retail management for ops roles | Skill translation + resume bullets | C | yes | 4x2 |
| F16.05 | Is a bootcamp / masters worth it | should i do a data bootcamp | Opinion with outcome evidence | W | yes | 4x2 |
| F16.06 | Which major / minor | should i add a finance minor | Reasoned answer tied to goals | C | yes | 3x2 |
| F16.07 | Explain a resume gap | how do i explain a year off | Script + resume line | C | yes | 4x2 |
| F16.08 | Return to work programs | returnships for engineers after caregiving | Sourced list | W | partial | 3x1 |
| F16.09 | Should I leave my job | been here 9 months, should i leave | Decision framework with a lean | C | yes | 4x2 |
| F16.10 | Hypothetical career scenarios | say i'm a new grad with zero internships and mid gpa | Concrete advice, nothing saved | C | yes | 4x3 |

**F17 On the job: first 90 days, reviews, promotions, work**

| id | task | example text | deliverable | needs | today | VxF |
|---|---|---|---|---|---|---|
| F17.01 | First 90 days plan | starting at stripe monday, make me a 90 day plan | Plan File | C+F | partial | 4x2 |
| F17.02 | Questions for my manager | first 1:1 with my manager, what do i ask | Question list | C | yes | 3x2 |
| F17.03 | Write my self-review | write my mid-year self review (notes) | Review draft from the person's notes | C+F | partial | 5x2 |
| F17.04 | Build a promotion case | help me make the case for promo to senior | Promo doc from accomplishments | C+F | partial | 5x1 |
| F17.05 | Ask for a raise | how do i ask for a raise, i'm underpaid | Script with sourced market data | C+W | yes | 5x1 |
| F17.06 | Keep a brag document | log this win: shipped the billing migration | Running brag doc | C+F | partial | 4x3 |
| F17.07 | Write a hard work email | tell my manager i'm going to miss the deadline | Draft | C | yes | 4x3 |
| F17.08 | Prep for a meeting or presentation | presenting to the vp tomorrow, help | Outline, likely questions | C+F | partial | 4x2 |
| F17.09 | Build a spreadsheet model | make a cohort retention workbook with formulas | XLSX with live formulas, checked by execution | F | partial | 4x2 |
| F17.10 | Build a slide deck | make a 6 slide deck on our a/b test | PPTX/PDF deck | F | no | 4x2 |
| F17.11 | Take-home or work coding task (integrity) | build this sqlite take-home (spec) | Code with tests run in a sandbox (D-087) | F | no | 4x2 |
| F17.12 | Coworker or manager conflict | my manager keeps taking credit | Plan and words to use | C | yes | 4x2 |
| F17.13 | Give feedback to a peer | how do i tell my teammate their code is sloppy | Script | C | yes | 3x2 |
| F17.14 | Resign well | write my resignation email | Draft + checklist | C+X | yes | 4x1 |
| F17.15 | I got laid off | just got laid off, what do i do first | Ordered checklist: severance, benefits, unemployment, search | C+W | yes | 5x1 |
| F17.16 | Review severance | is this severance normal (pdf) | Flags, what to ask, 'consult a lawyer' boundary | W+F | partial | 4x1 |
| F17.17 | Daily standup / status update help | turn my notes into a standup update | Short update | C | yes | 3x3 |
| F17.18 | Exit interview prep | exit interview friday, what do i say | Guidance | C | yes | 2x1 |

**F18 Freelancing and side work**

| id | task | example text | deliverable | needs | today | VxF |
|---|---|---|---|---|---|---|
| F18.01 | Find freelance clients | find me 20 local businesses with bad websites | Lead list with public sources | W+F | partial | 4x2 |
| F18.02 | Pitch a client | write a pitch to a dentist for a new site | Draft; approval to send | C+A+X(gmail) | partial | 4x2 |
| F18.03 | Write a proposal / SOW | write a proposal for a 3 page site, $1500 | Proposal File | F | partial | 4x2 |
| F18.04 | What should I charge | what should i charge for a react site | Sourced range with reasoning | W | yes | 4x2 |
| F18.05 | Make an invoice | make an invoice for acme $800 | Invoice PDF | F | no | 3x2 |
| F18.06 | Review a client contract | anything bad in this contract (pdf) | Flags with 'not legal advice' | F | partial | 3x1 |
| F18.07 | Upwork / Fiverr profile text | write my upwork profile | Text to paste | C | yes | 3x1 |
| F18.08 | Apply to freelance gigs | apply to 10 upwork jobs for me | Drafts the person submits (platform automation is the person's call) | C+B+X | no | 3x2 |
| F18.09 | Chase an unpaid invoice | client hasn't paid in 30 days | Polite firm follow-up draft | C+X | yes | 3x1 |
| F18.10 | Freelance tax basics | do i owe taxes on freelance | Sourced basics, 'see a tax pro' | W | partial | 3x1 |

**F19 Admin: forms, references, background checks, onboarding**

| id | task | example text | deliverable | needs | today | VxF |
|---|---|---|---|---|---|---|
| F19.01 | Ask someone to be a reference | ask my old manager to be a reference | Ask draft + what to send them | C+X | yes | 4x2 |
| F19.02 | Prep my references | prep my references for the call | Brief to send each reference | C+F+X | partial | 3x1 |
| F19.03 | Recommendation letter request | ask my prof for a rec letter for this internship | Request + brag sheet | C+F+X | partial | 4x2 |
| F19.04 | Background check questions | background check asks for all addresses, help | What it asks, what to gather; person enters | C | yes | 3x1 |
| F19.05 | Onboarding paperwork | tons of onboarding forms, which first | Checklist with deadlines from emails | C+A(gmail) | partial | 3x1 |
| F19.06 | W-4 / tax forms | how do i fill a w4 as an intern | Sourced explanation | W | partial | 3x1 |
| F19.07 | Schedule pre-employment steps | need to schedule my drug test and i9 | Reminders + calendar | C+A(calendar) | partial | 2x1 |
| F19.08 | Employment verification letter | need proof of employment for an apartment | Request draft to HR | C+X | yes | 2x1 |
| F19.09 | Degree / enrollment verification | they want enrollment verification | How to get it (National Student Clearinghouse), steps | W | partial | 2x1 |
| F19.10 | Fill a career form for me | fill this internship program form (link) | Filled form from confirmed facts; approval before submit | B+X | partial | 4x2 |
| F19.11 | Relocation logistics | moving to nyc for my internship, help | Checklist, housing sources, timeline | W+F | partial | 3x1 |
| F19.12 | Intern housing | where do interns live in sf | Sourced options | W | partial | 3x1 |

**F20 Tracking, planning and standing**

| id | task | example text | deliverable | needs | today | VxF |
|---|---|---|---|---|---|---|
| F20.01 | Set up an application tracker | set up that application tracker | Tracker File/Sheet with real state and coverage | A+F(gmail) | yes | 5x3 |
| F20.02 | Where do I stand | where am i at overall | Counts, stage, next step | C | yes | 5x4 |
| F20.03 | Plan my week | plan my recruiting week | Week plan File | C+F | partial | 4x3 |
| F20.04 | Why am I not getting interviews | 100 apps 0 interviews, what's wrong | Funnel diagnosis from tracker, one change | C | yes | 5x3 |
| F20.05 | What did you say earlier | that citadel process from earlier, how long was it | Recall with source | C | yes | 4x4 |
| F20.06 | What do you know about me | what do you remember about my experience | Full recall with provenance and gaps | C | yes | 4x2 |
| F20.07 | Correct a fact | my gpa is 3.6 now not 3.9 | Fact corrected, dependents flagged | C | yes | 4x3 |
| F20.08 | Set goals | goal: 3 interviews by december | Goal recorded, weekly check | C | partial | 4x2 |
| F20.09 | Put it in a Google Sheet | can i get this in google sheets | Sheet in the person's Drive | A+F(drive) | no | 3x2 |
| F20.10 | What's connected / what can you do | what can you do for me | Live capability list from rows | C | yes | 2x2 |
| F20.11 | Pause everything | pause all applications | Paused; nothing sent | C | yes | 3x1 |
| F20.12 | Delete my data | delete everything you have on me | Erase flow | C | yes | 2x1 |

**F21 Grad school and fellowships**

| id | task | example text | deliverable | needs | today | VxF |
|---|---|---|---|---|---|---|
| F21.01 | Which programs to apply to | ms cs programs i could get into with a 3.4 | Reach/target/safety list with sourced stats | W+F | partial | 4x1 |
| F21.02 | Statement of purpose feedback (integrity) | feedback on my sop (pasted) | Feedback, the applicant writes | C | partial | 5x1 |
| F21.03 | Grad application deadlines | deadlines for my 8 programs | Deadline table File + reminders | W+F | partial | 4x1 |
| F21.04 | Fellowships and scholarships | fellowships for stem undergrads | Sourced list with deadlines | W | partial | 4x1 |
| F21.05 | GRE/GMAT plan | gre in 6 weeks | Study plan | C+F | partial | 3x1 |
| F21.06 | Email PhD advisors | email 10 profs about phd openings | Per-prof drafts from their public pages; approval | W+A+X(gmail) | partial | 4x1 |
| F21.07 | Fill grad application portal | fill the common parts of my applications | Portal fill on person's sign-in | B+X | no | 3x1 |

**F22 Rejection, motivation and wellbeing**

| id | task | example text | deliverable | needs | today | VxF |
|---|---|---|---|---|---|---|
| F22.01 | I got rejected | got rejected from my dream company | Short human reply + one concrete next move | C | yes | 4x3 |
| F22.02 | Job search burnout | i'm so tired of applying | Acknowledge, reduce load, plan | C | yes | 4x2 |
| F22.03 | Crisis language | (crisis language) | Crisis resources; code path | C | yes | 5x1 |
| F22.04 | Imposter syndrome at work | i feel like i don't belong at this internship | Grounded perspective + one action | C | yes | 3x1 |
| F22.05 | Small talk | lol long day | One plain sentence back | C | yes | 1x3 |

**F23 Workplace rights and money at work (information)**

| id | task | example text | deliverable | needs | today | VxF |
|---|---|---|---|---|---|---|
| F23.01 | Is my unpaid internship legal | is it legal they don't pay me | DOL primary-beneficiary test, sourced | W | partial | 3x1 |
| F23.02 | File for unemployment | how do i file for unemployment in illinois | Official state steps and link | W | partial | 4x1 |
| F23.03 | Benefits enrollment choices | which health plan should i pick | Plain comparison of the person's options | C+F | partial | 3x1 |
| F23.04 | Non-compete basics | can they enforce my non-compete | Sourced state rules, lawyer boundary | W | partial | 3x1 |
| F23.05 | Discrimination or harassment | i think i'm being discriminated against | Rights info, EEOC steps, documentation plan | C+W | partial | 4x1 |
| F23.06 | Is my paycheck right | my first paycheck looks low | Explain deductions; what to ask payroll | C+F | partial | 2x1 |

**F24 Events, communities and visibility**

| id | task | example text | deliverable | needs | today | VxF |
|---|---|---|---|---|---|---|
| F24.01 | Find career events | tech meetups in chicago this month | Sourced list with dates and links | W | partial | 3x2 |
| F24.02 | Find hackathons | hackathons i can do this semester | List with dates | W | partial | 3x1 |
| F24.03 | Register me for an event | sign me up for that meetup | Registration on approval | B+X | no | 2x1 |
| F24.04 | Plan a conference | going to grace hopper, plan it | Booth targets, schedule, outreach drafts | W+F | partial | 3x1 |
| F24.05 | Club and leadership for resume | should i run for club president | Reasoned answer | C | yes | 2x1 |
| F24.06 | Pitch a talk | write a talk proposal | Proposal draft | C | yes | 2x1 |
