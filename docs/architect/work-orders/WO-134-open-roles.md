# WO-134: Find every opening that is open right now, after the fewest questions

Owner, 2026-12-05: "the perfectionist ability to identify if an opening is available, dependent on the job they are
looking for. 'Hey I'm looking for a consulting internship for 2027', then Trainee asks the least amount of details needed
to come up with an extremely compelling answer, then finds all the openings available at the moment."

Size cap: 800 lines per PR. Split: (a) the ask, (b) live verification, (c) the answer shape.

## The bar
1. **Fewest questions.** Ask only what changes the result set, and ask it at most once in one message. Never ask
   what the record already holds (confirmed facts, earlier turns).
   - For "consulting internship for 2027": role family, program type and season are already given.
   - The one question worth asking is where, or "anywhere in the US?", and only if there is no location on record.
   - If nothing would change the set, ask nothing: search, and offer to narrow afterwards.
2. **All of them.** Every currently open posting that matches, from every source Trainee reads (the posting pool and
   each board's live API), not the first page. Duplicates are merged across sources.
3. **Open right now, verified.** Before an opening is shown as open, it is re-checked against its live source in the
   same turn: the Greenhouse, Lever or Ashby board API returns it. A posting missing from its board is not shown as
   open.
   - Example: West Monroe 6161660004 was linked by the owner on 2026-12-04, and the live board no longer listed it.
   - Each line says how it was verified ("checked live just now") or that it could not be (D-024).
   - Inactive or closed postings (inactive_at, closed_at) never appear as open.
4. **Compelling, not long** (feel bar, Noah Shinn):
   - Key info first: "12 consulting internships open for summer 2027, checked live just now."
   - Then 2-3 scannable groups, such as by firm tier or by deadline soonest.
   - Each item shows company, role, location, deadline if posted, and link.
   - The full list goes in a File when there are more than 5. Copyable links stay on their own lines.
   - One offer at the end: narrow the list, set an alert, or start applying, where applying is the normal card and
     yes flow.
5. **Truth** (D-007, D-024): no deadline, pay or program detail unless the posting states it. Nothing about the person
   beyond confirmed facts.

## Acceptance (tests first)
- Ask-count tests:
  - 10+ phrasings that need 0 questions: "consulting internship summer 2027 in chicago", "any SWE new grad roles in NYC".
  - 10+ phrasings that need exactly 1: "consulting internship 2027" with no location on record.
  - Never a second question in the same reply.
- A live-check test (fixture boards): a posting absent from its board API is excluded and the count drops. A board
  that errors is reported as unchecked, never as open.
- A completeness test: three sources, with overlapping postings, are merged without duplicates, and all matches are
  returned, not the first page.
- Feel checks (#feel-check gate): the first line carries the count and how it was checked; at most 3 groups in chat;
  over 5 items go to a File; length cap.
- Battery: slop search_* and company asks are re-measured before and after.

## Out of scope
Applying (the existing card and yes flow), the LinkedIn and Indeed bans (unchanged), and new paid data sources.
