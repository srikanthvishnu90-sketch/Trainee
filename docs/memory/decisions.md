# Decisions (index)

The full, authoritative table is `docs/architect/DECISIONS.md` (newest last). This file lists recent rows so a new
session can load them quickly. If the two disagree, DECISIONS.md wins; fix this file.

## Recent rulings (from DECISIONS.md on trunk, 2026-12-04)

| ID | Ruling (short) |
|---|---|
| D-089 | All testing runs on the owner's Claude subscription; live users stay on the API; the bar stays 95% |
| D-091 | The S3 release quality check may be measured on the owner's subscription; the bar stays 95% (37/38 every pass) |
| D-092 | No per-message cap on a mass-apply batch |
| D-093 | A batch's open questions are asked all at once, in one numbered message |
| D-094 | A large batch is a chat summary plus a File; the one yes approves exactly what the File lists |
| D-095 | A confirmed resume's header (name, email, phone) counts as confirmed facts bound to that resume |
| D-096 | One contract system: contracts attach to the tool that ran |
| D-097 | A tool call refused for a missing input is resolved only by a later run of the same tool |
| D-098 | The reply-quality eval runs the support judge exactly as production does |
| D-099 | A bare acknowledgement is its own reply kind, `ack` |
| D-100 | An empty search's field knowledge may be paired with what the person said they can do |
| D-101 | A code floor for a gutted reply after an empty search |
| D-102 | S3 lineage also walks a merge's second parent with identical reply code |
| D-103 | Schoolwork is per course, tutor-only when unclear |
| D-104 | Canvas connects through the calendar feed first |
| D-105 | Scope widens to everything career, school included |
| D-106 | The apply VM drives Ashby (jobs.ashbyhq.com, exact host) |
| D-108 | The VM's found questions are gathered per original batch |
| D-109 | A late yes to an unchanged application card counts for up to 24 hours |
| D-111 | S3 for release 13b compares the deployed 12c sitting across the eval-runner change (bound to the deployed SHA) |
| D-112 | An over-cap pasted list of posting links goes to the link turn only |

## Rulings made in review that are not yet DECISIONS rows

These were made while reviewing PRs on 2026-11-30. They live in PR threads and the agents' code; record them as
DECISIONS rows when those PRs land.
- **Detector acceptance bar** (claim and fabrication detectors, #925 and #940): approve when there is no regression
  against trunk, every agreed blocker is fixed, and common honest text is not blocked. New phrasings that trunk also
  misses become follow-up tests, not blockers.
- **R14 orphaned confirmation** (#949): a bare confirmation question ("Is that right?") stands only while the sentence
  before it stands.
- **Field-subject skill credit** (#949): a mapping sentence with no "you" credits the person's stated skills only if
  every later message is one of three exact career-question shapes; any other later message cancels the credit.

## Known gaps in the log
- **D-107 and D-110 are missing from trunk's DECISIONS.md.** They were written on unmerged branches (#902 one digest
  per batch; #901 restate and act). Some D-110 parts merged through #918/#919/#920 without the row.
- **D-111 sits between D-106 and D-108** in the table (it was merged before D-107 to D-110 were recorded).
- **Open roles, live and complete (owner, 2026-12-05; WO-134).** For "I'm looking for a consulting internship for 2027",
  Trainee asks only what changes the result set (often nothing), finds every matching opening, and calls one open only
  after re-checking it on its live board in that turn. A posting missing from its board is never shown as open.
- **Feel bar (owner, 2026-12-04, from Noah Shinn's interview).** Key info first; 2-3 scannable points; anything copyable
  in its own message; short and human; do it end to end and say when done; trust over capability.
- **Stale postings (owner, 2026-12-04).** Postings unseen 14+ days are marked inactive, not deleted or "closed". Delete
  only after 30 days closed and unreferenced.
