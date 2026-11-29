"""What Trainee can do today per family and sub-family, with the code that does it. 07_assemble.py checks that every
evidence file exists and that each symbol appears in it (a missing one fails the build), so this map cannot drift silently.
Levels: yes = a dedicated tool/flow (and usually a playbook) does the core of it; partial = some sub-tasks are dedicated, or only
the generic grounded-advice path (research_career_question / playbooks) answers it; no = it needs a capability Trainee does not
have (a connector, an action rail) or nothing in the repo handles it."""
CT = "supabase/functions/_shared/agent/career_tools.ts"
CAP = "supabase/functions/_shared/agent/capability_tools.ts"
PB = "supabase/functions/_shared/agent/knowledge/playbooks/"
GENERIC = [(CT, 'name: "research_career_question"'), ("supabase/functions/_shared/agent/research/advice.ts", "researchAdvice")]
FAMILY = {
  "students": ("partial", [(PB + "stage-freshman.md", ""), (PB + "stage-grad-student.md", ""), (CT, 'name: "search_jobs"')] + GENERIC,
     "Career side of school is covered (stage playbooks, internship search). No LMS connector, no coursework help flow."),
  "job_search": ("yes", [(CT, 'name: "search_jobs"'), (CT, 'name: "queue_applications"'), (CT, 'name: "tailor_resume"'), (CT, 'name: "check_posting_open"'),
     (CT, 'name: "set_job_alerts"'), (CT, 'name: "track_application"'), (CAP, 'name: "read_application_mail"'), (CAP, 'name: "export_tracker"'),
     ("supabase/functions/_shared/career_apply.ts", ""), ("supabase/functions/_shared/file_family.ts", '"F-05"')],
     "Search, alerts, tailoring, mass apply with per-payload approval, tracking, application mail."),
  "networking": ("yes", [(CT, 'name: "draft_outreach"'), (CAP, 'name: "find_people"'), (CAP, 'name: "find_email"'), (CT, 'name: "verify_contacts"'),
     (CT, 'name: "referral_map"'), (CT, 'name: "draft_followup"'), ("supabase/functions/_shared/career_contact_send.ts", ""), ("supabase/functions/_shared/career_calendar.ts", "CALENDAR_EVENTS_SCOPE"),
     (PB + "how-cold-email.md", ""), (PB + "how-referral-ask.md", "")],
     "Alumni/people finding, outreach drafts, approved sends over Gmail, follow-ups, scheduling from free/busy."),
  "interviewing": ("yes", [(CT, 'name: "get_interview_questions"'), (CT, 'name: "score_interview_answer"'), (CT, 'name: "interview_brief"'), (CT, 'name: "brief_from_invite"'),
     ("supabase/functions/_shared/career_mock.ts", "export function plan"), (PB + "int-behavioral.md", ""), (PB + "int-technical-or-case.md", ""), ("supabase/functions/_shared/file_family.ts", '"F-13"')],
     "Question banks, scored practice, mock plans, briefs from invites, interview hub File."),
  "offers_negotiation": ("yes", [(CT, 'name: "offer_benchmark"'), ("supabase/functions/_shared/career_offer.ts", ""), ("supabase/functions/_shared/file_family.ts", '"F-15"'),
     (PB + "offer-negotiate.md", ""), (PB + "offer-multiple-and-deadlines.md", "")], "Offer reading, benchmark, comparison File, negotiation playbooks."),
  "onboarding": ("partial", GENERIC, "No onboarding playbook or flow; only generic grounded advice."),
  "on_the_job": ("partial", [(PB + "emo-overwhelm-burnout.md", "")] + GENERIC, "No workplace playbooks (manager, conflict, reviews, raises, managing); generic grounded advice only. No work-task tools."),
  "career_change_upskilling": ("partial", [(PB + "stage-career-changer.md", ""), (PB + "stage-mid-career-move.md", ""), (PB + "stage-bootcamp-self-taught.md", ""),
     (PB + "stage-military-transition.md", ""), (PB + "stage-returning-to-work.md", ""), ("supabase/functions/_shared/agent/path_comparison_tool.ts", ""), ("supabase/functions/_shared/file_family.ts", '"F-03"')] + GENERIC,
     "Changer stage playbooks and path comparison exist; no occupation database is wired (this corpus's occupations.json could be)."),
  "freelancing": ("partial", GENERIC, "Nothing dedicated: no client, pricing, invoice or contract flows; generic advice only."),
  "immigration_work_auth": ("partial", [(PB + "ctx-international-student.md", ""), (PB + "ctx-sponsorship-search.md", ""), (CT, 'name: "career_path_answer"')] + GENERIC,
     "Student and sponsorship context playbooks, firm H-1B filings in career_path_answer; no rules data per visa type."),
  "layoffs_unemployment": ("partial", [(PB + "stage-laid-off.md", "")] + GENERIC, "Laid-off stage playbook; no benefits-filing, severance or COBRA flow."),
  "retirement_transition": ("partial", GENERIC, "Nothing dedicated; generic advice only."),
  "admin": ("partial", [(CT, 'name: "add_profile_fact"'), (CT, 'name: "correct_profile_fact"'), (CAP, 'name: "export_tracker"'), (CAP, 'name: "read_application_mail"'),
     ("supabase/functions/_shared/career_calendar.ts", "CALENDAR_FREEBUSY_SCOPE"), ("supabase/functions/_shared/account_delete.ts", "")] + GENERIC,
     "Profile facts, tracker export, inbox reading, calendar, account deletion; no pay, tax or reference-list flows."),
}
SUB = {
  ("students", "lms-and-online-courses"): ("no", [("supabase/functions/_shared/google_scopes.ts", "gmail.readonly")], "No Canvas/Blackboard/Moodle OAuth connector; Google scopes are Gmail and profile only."),
  ("students", "homework-exams-grades"): ("no", [], "No coursework or tutoring flow; out of the career brain's tool set."),
  ("students", "internships"): ("yes", [(CT, 'name: "search_jobs"'), (CT, 'name: "queue_applications"'), (PB + "stage-sophomore.md", "")], "Internship search and apply use the job-search rails."),
  ("students", "grad-school-admissions"): ("partial", [(PB + "choose-grad-school-vs-job.md", ""), ("supabase/functions/_shared/essay_draft.ts", "")], "Grad-vs-job playbook and essay drafting; no program search."),
  ("job_search", "academic-job-market"): ("partial", [(PB + "emp-research-lab.md", "")] + GENERIC, "No faculty/postdoc search sources."),
  ("job_search", "employment-gaps-and-history"): ("partial", [(PB + "stage-gap-year-or-gap.md", "")], "Playbook only."),
  ("job_search", "relocation-and-remote-search"): ("partial", [(PB + "ctx-relocation-remote.md", ""), (CT, 'name: "search_jobs"')], "Search plus playbook."),
  ("job_search", "recruiters-and-agencies"): ("partial", [("supabase/functions/_shared/career_staffing_agencies.ts", "")], "Agency list; no recruiter-message flow."),
  ("networking", "linkedin-and-online-presence"): ("partial", [(PB + "how-linkedin-manual-outreach.md", "")], "Manual guidance only: LinkedIn automation is forbidden (CLAUDE.md)."),
  ("interviewing", "interview-logistics"): ("partial", [(CAP, 'name: "draft_email_reply"'), ("supabase/functions/_shared/career_calendar.ts", "")], "Reply drafts and calendar; no reschedule flow."),
  ("offers_negotiation", "benefits-equity-and-contracts"): ("partial", [("supabase/functions/_shared/career_offer.ts", "")], "Base/bonus read; equity and benefits valuation not dedicated."),
  ("on_the_job", "workload-stress-and-productivity"): ("partial", [(PB + "emo-overwhelm-burnout.md", "")], "Burnout playbook."),
  ("career_change_upskilling", "explore-an-occupation"): ("partial", GENERIC, "Answered by open research; O*NET occupation data not wired."),
  ("immigration_work_auth", "student-visas-opt-cpt"): ("partial", [(PB + "ctx-international-student.md", "")], "Context playbook."),
  ("immigration_work_auth", "sponsorship-search"): ("partial", [(PB + "ctx-sponsorship-search.md", ""), (CT, 'name: "career_path_answer"')], "Firm H-1B filings and playbook."),
  ("layoffs_unemployment", "unemployment-benefits"): ("no", [], "Filing needs the person's state account; no flow, no state rules data."),
  ("admin", "career-records"): ("yes", [(CAP, 'name: "export_tracker"'), (CT, 'name: "add_profile_fact"'), ("supabase/functions/_shared/account_delete.ts", "")], "Profile facts, tracker export, deletion."),
  ("admin", "references-and-recommendations"): ("partial", GENERIC, "Advice only; no reference list or ask flow."),
}
# A capability Trainee has no rail for makes the intent "no" regardless of family.
MISSING_CAPABILITY = {"signed_in_lms": "No LMS OAuth connector (Canvas, Blackboard, Moodle, Brightspace, Google Classroom, Schoology).",
                      "signed_in_gov": "No state unemployment or government account rail; the person signs in and files themselves."}
