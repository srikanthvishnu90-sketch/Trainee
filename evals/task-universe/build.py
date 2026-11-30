#!/usr/bin/env python3
# python3 -I evals/task-universe/build.py evals/task-universe/taxonomy.json evals/task-universe/features.json
# Builds evals/task-universe/taxonomy.json and features.json deterministically from the tables below (no randomness, sorted output).
import json, sys

S = "supabase/functions/_shared/"
D = "packages/domain/"
P = {  # path aliases -> real code paths on trunk 9e86d67df
 "brain": "supabase/functions/agent-chat/career_staged.ts (staged brain) + supabase/functions/_shared/agent/prompt.ts",
 "search": S+"agent/career_tools.ts search_jobs; "+D+"121-career-jobs.js; "+S+"career_search.ts",
 "alerts": S+"agent/career_tools.ts set_job_alerts; "+S+"career_alerts.ts; "+D+"151-career-alert-watch.js",
 "posting": S+"agent/career_tools.ts get_posting / check_posting_open; "+S+"posting_fetch.ts",
 "inspect": S+"agent/career_tools.ts inspect_apply_flow",
 "eligib": D+"156-career-eligibility.js; "+S+"career_apply_screen.ts",
 "apply": S+"career_apply_chat.ts; "+D+"155-career-batch-apply.js; "+S+"cloud_runner.ts",
 "applyemail": S+"career_apply_email.ts; "+S+"career_send_rail.ts",
 "ext": "extension/ (Greenhouse, Lever, Ashby fill+submit; Workday fill only)",
 "questions": S+"career_apply_questions.ts; "+S+"career_stated_answers.ts",
 "tailor": S+"agent/career_tools.ts tailor_resume; "+S+"career_tailor.ts; "+S+"career_tailor_rewrite.ts",
 "render": D+"148-career-render.js; "+S+"career_resume_design.ts; "+S+"channel_artifacts.ts",
 "rater": S+"career_resume_rater.ts; "+S+"career_resume_gaps.ts",
 "intake": S+"channel_resume_upload.ts; "+D+"146-career-intake.js; "+S+"agent/career_tools.ts read_resume",
 "essay": S+"essay_draft.ts; "+S+"career_essay_card.ts",
 "outreach": S+"agent/career_tools.ts draft_outreach; "+S+"career_outreach.ts; "+D+"124-career-outreach.js",
 "followup": S+"followup_draft.ts (draft_followup)",
 "send": S+"career_send_rail.ts; "+S+"career_outreach_gmail.ts (gmail.send, exact-payload approval)",
 "people": S+"agent/capability_tools.ts find_people; "+S+"career_alumni_search.ts",
 "findemail": S+"agent/capability_tools.ts find_email; "+S+"career_contact_email.ts",
 "referral": S+"career_referrals.ts (referral_map)",
 "intro": S+"career_connector.ts (double opt-in intros)",
 "outtrack": S+"career_outreach_track.ts; "+S+"career_outreach_replies.ts; agent/career_tools.ts get_outreach_conversations",
 "mail": S+"agent/capability_tools.ts read_application_mail; "+S+"career_mail_gmail.ts; "+S+"career_inbox_followups.ts",
 "mailreply": S+"agent/capability_tools.ts draft_email_reply; "+S+"career_mail_reply.ts",
 "outlook": S+"outlook_connector.ts",
 "calendar": S+"career_calendar.ts (free/busy + approved event; calendar scopes not in the Google verification submission)",
 "remind": S+"career_reminders.ts",
 "digest": S+"career_digest.ts; "+S+"career_proactive_run.ts",
 "mock": S+"career_mock.ts; agent/career_tools.ts get_interview_questions / score_interview_answer; "+D+"127-career-prep.js",
 "brief": S+"agent/career_tools.ts interview_brief / brief_from_invite; supabase/functions/agent-chat/career_prep_file.ts",
 "offer": S+"career_offer.ts (offer_benchmark); "+D+"128-career-negotiation.js",
 "company": S+"agent/research/company.ts (research_company)",
 "market": S+"agent/research/market.ts (research_market); "+S+"role_pay.ts",
 "advice": S+"agent/research/advice.ts (research_career_question); "+S+"research_web.ts",
 "path": S+"career_path.ts (career_path_answer); "+D+"134-career-paths.js",
 "compare": S+"agent/path_comparison_tool.ts; "+S+"career_path_comparisons.ts",
 "file": S+"agent/file_tool.ts create_file; "+S+"file_kinds.ts (job_list, introduction, application_proof, plan_review, comparison, draft, research_brief, tracker)",
 "xlsx": S+"work/xlsx.ts + work/formula.ts (built, not wired to a tool)",
 "tracker": S+"agent/capability_tools.ts export_tracker; agent/career_tools.ts list_applications / track_application; "+D+"126-career-track.js",
 "standing": S+"career_standing.ts (where_do_i_stand); "+S+"career_situation.ts",
 "memory": S+"agent/memory.ts (recall, get_memory, remember_instruction)",
 "profile": S+"agent/career_tools.ts add_profile_fact / confirm_profile_fact / correct_profile_fact; "+D+"122-career-profile.js",
 "season": D+"136-career-season.js",
 "guidance": D+"144-career-guidance.js; brain",
 "kb": S+"agent/knowledge/ (playbooks, context pack)",
 "signin": S+"manual_browser.ts; "+S+"manual_connect.ts (person-signed-in Browserbase window; read verbs; Upmore playbooks only)",
 "codeinchat": S+"career_code_in_chat.ts (refuses codes and passwords in chat)",
 "platform": D+"147-career-platform-drafts.js (in-platform alumni message drafts from what the person pasted)",
 "oos": D+"142-career-router.js:13378 classes homework/calculus/algebra as career_out_of_scope; the staged brain then answers under a career-only prompt",
 "none": "",
}

# Capability codes: C chat only, W web read, B browser act, A:<acct> person-signed-in account, F file generation, X external send (exact-payload approval)
FAM = {}
def fam(fid, name, rows):
    FAM[fid] = (name, rows)

# row: (slug, name, example text, deliverable, caps, today Y/P/N, path aliases, value 1-5, frequency 1-5[, flags])
fam("F01", "Job search, discovery and alerts", [
 ("find_roles", "Find matching open roles", "find me 5 swe internships i could apply to rn, chicago or remote", "Named live postings with links, fit reason, stretch labelled", "C W", "Y", "search", 5, 5),
 ("role_by_company", "Open roles at a named company", "is stripe hiring new grad backend rn", "Live roles at that employer or a sourced 'none open'", "W", "Y", "search posting", 5, 4),
 ("posting_open", "Is this posting still open", "is that paypal internship still open? check rn", "Live check with source link and deadline", "W", "Y", "posting", 4, 4),
 ("posting_requirements", "What a posting requires", "what does this role actually need [link]", "Requirements in the posting's words, gaps vs profile", "W", "Y", "inspect posting", 4, 4),
 ("fit_check", "Am I qualified for this", "am i qualified for this or is it a reach [link]", "Fit verdict with each requirement mapped to a confirmed fact", "C W", "Y", "posting eligib", 4, 4),
 ("set_alert", "Alert me to new matching roles", "text me when new data analyst internships in nyc drop", "Saved watch, confirmation of criteria", "C", "Y", "alerts", 5, 3),
 ("daily_report", "Daily or weekly job report", "send me a sunday roundup of new roles", "Scheduled digest with links", "C", "Y", "digest alerts", 4, 3),
 ("widen_search", "Widen or correct a search", "nothing? ok include hybrid and contract roles", "Re-run search with the change stated", "C W", "Y", "search", 4, 4),
 ("hidden_market", "Roles not on boards", "which startups in climate are hiring but not posting", "Sourced list of companies with hiring signals, unverified labelled", "W", "P", "company advice", 3, 2),
 ("workday_board", "Search Workday-hosted employers", "any jpmorgan analyst roles on their workday", "Live Workday postings read", "W", "P", "posting", 4, 3),
 ("scam_check", "Is this posting a scam", "this recruiter texted me a job offer from 'amazon' legit?", "Scam signals verdict with what was checked", "C W", "P", "eligib advice", 4, 2),
 ("dedupe_list", "Clean a list of links I found", "here are 30 links, which are still open and not dupes", "Deduped open/closed table File", "W F", "P", "posting file", 3, 2),
 ("remote_filter", "Remote-only and timezone filters", "only fully remote roles that hire in canada", "Filtered list with location rule quoted from each posting", "W", "P", "search", 3, 3),
 ("salary_filter", "Filter by pay", "only roles paying over 40/hr", "List limited to postings that state pay, others excluded and counted", "W", "P", "search market", 3, 3),
 ("sponsor_filter", "Roles that sponsor visas", "which of these sponsor h1b", "Per-role sponsorship evidence (posting text, LCA filings)", "W", "P", "path offer", 4, 3),
 ("new_grad_programs", "List rotational and new-grad programs", "what rotational programs exist for finance new grads", "Sourced program list with deadlines", "W", "P", "advice", 3, 2),
 ("handshake_jobs", "Search my school's job board (Handshake)", "anything new on handshake for me", "Read of the person's own Handshake jobs, signed in", "B A:handshake", "N", "none", 4, 4, ["never_list_today"]),
 ("gov_jobs", "Public sector roles (USAJobs, state boards)", "any federal internships for cs students", "Live postings from USAJobs API", "W", "N", "none", 3, 2),
])

fam("F02", "Mass apply and applications", [
 ("apply_one", "Apply to this one role", "apply to that stripe one", "Prepared application card with every answer; submit on yes; proof", "B X", "Y", "apply ext", 5, 5),
 ("apply_batch", "Apply to many at once", "apply to all 40 of those", "Batch summary + File of exact payloads; one yes; per-application proof", "B X F", "Y", "apply file", 5, 5),
 ("apply_n_role", "Apply to N roles of a kind", "apply to 25 data analyst roles in chicago", "Search, prepare, one batch card", "W B X", "Y", "apply search", 5, 4),
 ("apply_requirements", "What would you need to apply", "what do you need from me to submit the paypal one, don't apply", "Requirements list, unknowns admitted, nothing created", "W", "Y", "inspect", 4, 3),
 ("ask_once", "Answer the batch's open questions once", "(answers) yes authorized, no sponsorship, start may 2027", "Saved standing answers, batch re-prepared", "C", "Y", "questions", 5, 4),
 ("apply_email", "Apply by email", "this one says email your resume to jobs@acme.com, do it", "Exact email with attachment, approval, sent from own Gmail", "A:gmail F X", "P", "applyemail", 4, 2),
 ("apply_workday", "Apply on Workday", "apply to the paypal workday one", "Person signs in; Trainee fills; person or approved submit", "B A:employer X", "P", "ext", 5, 4),
 ("apply_icims_taleo", "Apply on iCIMS, Taleo, SuccessFactors", "apply to the walmart one (taleo)", "Filled application on the person's own sign-in", "B A:employer X", "N", "none", 4, 3),
 ("apply_portal_account", "Create an employer portal account", "make me an account on their careers site", "Person creates it in a live window; no password through chat", "B A:employer", "N", "signin", 3, 3),
 ("withdraw", "Withdraw or cancel an application", "cancel the acme one i don't want it anymore", "Cancelled if not sent; withdrawal draft if sent", "C X", "P", "apply", 3, 2),
 ("apply_status", "Status of an application", "did the stripe app go through", "Status with proof (confirmation page or email)", "A:gmail", "Y", "tracker mail", 5, 4),
 ("applied_history", "What have I applied to", "have i applied to anything yet", "Evidence-scoped history, sources named", "A:gmail", "Y", "tracker mail", 4, 4),
 ("screening_answers", "Draft screening question answers", "help me answer 'why do you want to work here' for this app (300 chars)", "Draft from confirmed facts within limit; AI-policy check", "C", "Y", "essay", 4, 4),
 ("assessment_invite", "Handle an online assessment invite", "got a hackerrank from citadel, what now", "Deadline, format, prep plan, reminder", "A:gmail C", "P", "mail remind", 4, 3),
 ("reapply_rule", "Can I reapply", "i got rejected from google in may, can i reapply", "Employer's stated reapply rule, sourced", "W", "P", "advice", 2, 2),
 ("apply_pace", "How many should I send", "how many apps a week should i be doing", "Number with reasoning tied to their funnel", "C", "Y", "brain standing", 3, 3),
 ("apply_overnight", "Apply overnight while I sleep", "apply to everything that fits tonight", "Prepared batch for morning approval, honest pace", "B X", "P", "apply", 5, 3),
 ("referral_apply", "Apply with a referral code", "my friend referred me, here's the referral link", "Application through referral path, referrer recorded", "B X", "P", "apply", 3, 2),
 ("captcha_handoff", "Finish a captcha or sign-in wall", "it says verify you're human", "Hand to person, resume after", "B", "Y", "ext apply", 3, 3),
])

fam("F03", "Application materials", [
 ("resume_intake", "Read my resume", "(pdf) here's my resume", "Parsed facts shown for confirmation", "F", "Y", "intake profile", 5, 4),
 ("resume_review", "Critique my resume", "roast my resume", "Line-level critique, specific fixes, sources", "C", "Y", "rater brain", 5, 4),
 ("resume_tailor", "Tailor resume to a posting", "make me a tailored resume for the paypal one, actual file", "One-page PDF, review-draft flags", "F", "Y", "tailor render", 5, 5),
 ("resume_edit", "Edit a resume file", "condense pixelforge to one line, expand waypoint", "v2 PDF with both edits, diff stated", "F", "Y", "tailor render", 4, 4),
 ("resume_from_scratch", "Build a resume from scratch", "i don't have a resume, help me make one", "Interview-style intake then first PDF", "C F", "P", "intake render", 5, 3),
 ("resume_header", "What goes at the top", "what should i put at the top for swe roles", "Specific header guidance with flags", "C", "Y", "brain", 3, 3),
 ("resume_ats_check", "Will this pass ATS parsing", "will workday parse my resume ok", "Parse test result on the actual file", "F", "P", "render rater", 3, 3),
 ("resume_docx", "Give me a Word version", "can i get it as a docx", "DOCX file", "F", "Y", "render", 3, 2),
 ("cover_letter", "Write a cover letter", "write a cover letter for this [link]", "Letter from confirmed facts, posting's words; file", "C F", "P", "essay tailor", 4, 4),
 ("cover_letter_short", "Short email cover note", "short note to go with my resume", "150-300 char note", "C", "Y", "essay", 3, 3),
 ("essay_question", "Answer an application essay", "answer 'describe a challenge' for the jane street app, 250 words", "Draft within limit; AI-policy gate", "C", "Y", "essay", 4, 3),
 ("portfolio_blurb", "Project descriptions", "write a one-liner for each of my projects", "Bullet per project from facts", "C", "Y", "brain tailor", 3, 3),
 ("bullet_rewrite", "Rewrite bullets with impact", "make my bullets sound stronger without lying", "Rewritten bullets each tied to a confirmed fact", "C", "Y", "tailor", 4, 4),
 ("gpa_decision", "Should I list GPA / coursework", "3.2 gpa, include it?", "Opinionated answer with reasoning", "C", "Y", "brain", 2, 3),
 ("transcript_handling", "Send transcript / unofficial transcript", "they want my transcript", "How to get it from registrar; attach on approval", "B A:school F X", "N", "none", 3, 2),
 ("writing_sample", "Pick and polish a writing sample", "need a writing sample for a policy internship", "Picked piece, edit suggestions (the person's own work)", "C F", "P", "brain", 2, 1),
 ("resume_versions", "Keep resume personas", "save this as my finance resume", "Saved persona, reused on matching postings", "C", "Y", "tailor", 3, 3),
 ("references_sheet", "Make a references page", "make me a references page", "File with references the person confirmed", "F", "P", "file", 2, 2),
 ("one_pager", "Personal one-pager or brag sheet", "make a brag sheet for my rec letter writer", "File from confirmed facts", "F", "P", "file", 3, 2),
 ("translate_resume", "Resume in another language or format (CV, EU)", "make a german-style lebenslauf", "Localized file, conventions stated", "F", "P", "render", 2, 1),
])

fam("F04", "Cold email, networking, referrals and follow-ups", [
 ("referral_draft", "Draft a referral ask", "draft a cold message to a google swe asking for a referral, don't send", "Draft with placeholders, not sent", "C", "Y", "followup outreach", 5, 4),
 ("cold_email_batch", "Cold email many people", "email 30 engineers at fintechs about internships", "Find people, drafts per person, one batch approval, send from own Gmail", "W A:gmail X", "P", "people outreach send", 5, 3),
 ("find_alumni", "Find alumni at a company", "find 3 lakeshore alumni at google i could reach out to, just research", "Named leads from public excerpts, caveat, nobody contacted", "W", "Y", "people", 5, 4),
 ("find_recruiter", "Find the recruiter for a role", "who's the recruiter for this role", "Public lead with source, unverified labelled", "W", "P", "people", 4, 3),
 ("find_email_addr", "Find someone's work email", "what's jane doe's email at acme", "Pattern-derived guess labelled, verification state", "W", "P", "findemail", 4, 3),
 ("followup_after_apply", "Follow up after applying", "follow up on my acme app, it's been 2 weeks", "Follow-up draft to the right person; approval to send", "A:gmail X", "P", "followup send", 4, 3),
 ("followup_sequence", "Follow up if no reply", "if they don't reply in a week bump them", "Scheduled follow-up, approved payload", "A:gmail X", "P", "outtrack send", 4, 3),
 ("reply_to_contact", "Reply to a networking reply", "he replied saying let's chat, what do i say", "Reply draft with times from calendar", "A:gmail A:calendar X", "P", "mailreply calendar", 4, 3),
 ("coffee_chat_prep", "Prep for a coffee chat", "coffee chat with a jane street trader tmrw, prep me", "Brief: who, questions to ask, asks to make", "W C", "P", "brief company", 4, 3),
 ("thank_you_note", "Thank-you note after a call", "write a thank you to sarah from today's chat", "Short draft referencing what they said", "C X", "P", "followup", 4, 3),
 ("linkedin_message_draft", "Draft a LinkedIn message (person sends)", "write a linkedin connect note to this person", "300-char draft the person pastes; no LinkedIn automation", "C", "Y", "platform outreach", 4, 4),
 ("intro_request", "Ask a friend for an intro", "ask my friend kev to intro me to his manager", "Forwardable intro request + blurb", "C X", "P", "outreach intro", 3, 2),
 ("double_opt_in", "Make an intro between two people", "intro my friend to my old manager", "Double opt-in intro emails, both approved", "A:gmail X", "P", "intro send", 2, 1),
 ("keep_warm", "Keep in touch with contacts", "remind me to check in with my mentors every couple months", "Reminders with context per contact", "C", "P", "remind outtrack", 3, 2),
 ("networking_tracker", "Who have I reached out to", "who have i emailed and who replied", "Contact list with status from mail", "A:gmail F", "P", "outtrack tracker", 4, 3),
 ("event_followup", "Follow up after a career fair", "met 6 recruiters at the fair today, here are their cards", "Per-person follow-up drafts from the card details", "C F X", "P", "outreach", 4, 2),
 ("referral_map", "Who can refer me where", "who do i know at my target companies", "Warm paths from own exports", "C F", "Y", "referral", 4, 2),
 ("mentor_find", "Find a mentor", "how do i find a mentor in product management", "Concrete plan + named public programs", "C W", "Y", "advice", 3, 2),
 ("informational_questions", "Questions to ask in an informational", "what should i ask a pm in an informational", "Tailored question list", "C", "Y", "brain", 3, 3),
 ("signature_setup", "Set my outreach signature", "sign my emails as sam rivera, lakeshore cs '29", "Saved signature", "C", "Y", "outreach", 1, 1),
])

fam("F05", "Inbox and email", [
 ("inbox_triage", "What job emails need me", "anything in my email i need to deal with for recruiting", "Prioritized list of job mail with actions", "A:gmail", "P", "mail", 5, 5),
 ("recruiter_reply", "Reply to a recruiter", "recruiter emailed asking for availability, reply for me", "Reply draft with real free slots; approve to send", "A:gmail A:calendar X", "P", "mailreply calendar", 5, 4),
 ("rejection_log", "Log rejections from email", "did i get rejected from anything this week", "Rejections found in mail, tracker updated", "A:gmail", "Y", "mail tracker", 4, 3),
 ("interview_invite_detect", "Spot interview invites", "did anyone invite me to interview", "Invites found with dates, brief offered", "A:gmail", "P", "mail brief", 5, 3),
 ("email_rewrite", "Rewrite an email I wrote", "make this email to my professor sound less desperate (pasted)", "Rewritten draft", "C", "Y", "brain", 4, 4),
 ("unsubscribe_spam", "Clear job-board spam", "too many job alert emails, clean it up", "List of senders with unsubscribe links; person acts", "A:gmail", "N", "none", 2, 2),
 ("professor_email", "Email a professor (research, extension, rec)", "email my prof asking for a rec letter", "Draft with brag-sheet attached; approval", "C A:gmail X", "P", "followup send", 4, 3),
 ("outlook_school_mail", "Read my school Outlook", "check my school email for internship stuff", "Same as Gmail on Outlook", "A:outlook", "P", "outlook", 4, 3),
 ("email_digest", "Morning email summary", "give me a recruiting email summary every morning", "Scheduled digest", "A:gmail", "P", "digest mail", 3, 3),
 ("verification_code_flow", "Employer sent me a code", "greenhouse sent me a code", "Never in chat; extension reads it from own Gmail after approve", "A:gmail", "Y", "codeinchat ext", 3, 3),
 ("draft_reply_any", "Draft a reply to any career email", "reply to this hiring manager (forwarded)", "Reply draft, not sent", "C A:gmail", "Y", "mailreply", 4, 4),
 ("forward_docs", "Send a document someone asked for", "they asked for my portfolio link and resume, send it", "Exact email with attachments, approval", "A:gmail F X", "P", "send", 4, 3),
])

fam("F06", "Calendar and scheduling", [
 ("schedule_interview", "Schedule an interview", "they want to schedule, i'm free tues/thurs afternoons", "Reply with slots; calendar event on approval", "A:calendar A:gmail X", "P", "calendar mailreply", 5, 4),
 ("self_schedule_link", "Book through a scheduling link", "book me a slot on their calendly", "Booked slot in the person's window or approved payload", "B X", "N", "none", 4, 3),
 ("free_slots", "When am I free", "when am i free next week for a call", "Free slots in both time zones", "A:calendar", "P", "calendar", 3, 3),
 ("add_event", "Put this on my calendar", "add my citadel superday to my calendar", "Calendar event or ICS file", "A:calendar F", "P", "calendar", 4, 3),
 ("reschedule", "Reschedule an interview", "i need to move my thursday interview", "Polite reschedule draft with new slots", "A:gmail A:calendar X", "P", "mailreply calendar", 4, 2),
 ("timezone_math", "Time zone conversion", "interview is 10am PT what's that for me", "Converted time", "C", "Y", "brain", 2, 3),
 ("recruiting_calendar", "Build my recruiting calendar", "put all my deadlines in one calendar", "ICS/Calendar entries for app deadlines, OAs, interviews", "A:calendar F", "N", "none", 4, 3),
 ("study_schedule", "Make a study + recruiting schedule", "plan my week around midterms and 3 interviews", "Week plan merging LMS deadlines and interviews", "A:canvas A:calendar F", "N", "none", 4, 3),
 ("reminder_set", "Remind me about something", "remind me friday to follow up with acme", "Reminder delivered on time", "C", "Y", "remind", 4, 4),
 ("ics_from_text", "Calendar file from a pasted invite", "turn this email into a calendar invite", "ICS file", "F", "N", "none", 2, 2),
])

fam("F07", "Interviews and prep", [
 ("mock_technical", "Technical mock interview", "quiz me on a python question like a real interview, one at a time", "One question, approach first, review, harder follow-up", "C", "Y", "mock", 5, 5),
 ("mock_behavioral", "Behavioral mock", "ask me tell me about a time you failed and roast my answer", "Question, blunt critique, push ownership", "C", "Y", "mock", 5, 4),
 ("tmay", "Tell me about yourself answer", "give me a tell me about yourself i can reuse", "Grounded reusable answer", "C", "Y", "brain mock", 4, 4),
 ("company_interview_process", "How does X interview", "what's citadel's interview process for new grad swe, real sources", "Sourced process, official vs anecdotal", "W", "Y", "company", 5, 4),
 ("interview_brief", "Brief for tomorrow's interview", "interview with stripe tmrw at 2, prep me", "Brief File: company, role, likely questions, stories, asks", "W F", "Y", "brief", 5, 4),
 ("story_bank", "Build my STAR story bank", "help me build 8 stories for behavioral", "Story bank File from confirmed facts", "C F", "P", "brief file", 4, 3),
 ("case_interview", "Consulting case practice", "give me a market sizing case", "Interviewer-led case with feedback", "C", "Y", "brain", 4, 3),
 ("system_design", "System design practice", "practice system design with me, design a url shortener", "Structured session with critique", "C", "Y", "brain", 4, 3),
 ("finance_technicals", "Finance technicals drill", "walk me through a dcf questions, quiz me", "Drill with banked answers", "C", "Y", "mock", 4, 3),
 ("oa_practice", "Online assessment practice", "give me a leetcode medium like a codesignal OA, timed", "Timed problem, test cases run, review", "C F", "P", "mock", 4, 4),
 ("code_run", "Run my solution against tests", "does my code pass? (pasted)", "Executed tests, failures shown", "F", "N", "xlsx", 4, 3),
 ("questions_to_ask", "Questions to ask the interviewer", "what should i ask at the end", "Specific questions for this role and company", "C W", "Y", "brain company", 3, 4),
 ("interview_debrief", "Debrief after an interview", "interview went meh, they asked about x and i blanked", "Debrief, what to fix, thank-you draft", "C", "Y", "mock followup", 4, 3),
 ("interview_thank_you", "Thank-you email after interview", "send a thank you to my interviewers", "Per-interviewer drafts; approval", "A:gmail X", "P", "followup send", 4, 3),
 ("voice_mock", "Voice mock interview", "can we do it out loud", "Voice session", "C", "N", "none", 4, 2),
 ("video_interview_tips", "One-way video interview (HireVue)", "i have a hirevue tomorrow", "Format, timing, practice prompts", "C W", "Y", "advice", 3, 2),
 ("superday_plan", "Superday or onsite plan", "superday friday, 4 rounds", "Round-by-round plan File", "W F", "P", "brief", 4, 2),
 ("salary_question_answer", "Answer 'what are your salary expectations'", "they asked my salary expectations on the call", "Script with sourced range", "C W", "Y", "market offer", 4, 3),
])

fam("F08", "Offers and negotiation", [
 ("offer_benchmark", "Is this offer good", "jpm offered 110k base 15k signing nyc analyst, good?", "Placed against public data with n and period", "W", "Y", "offer", 5, 3),
 ("compare_offers", "Compare two offers", "hypothetically 120k chicago vs 140k nyc", "Net framing, a lean, premise challenged", "C W", "Y", "compare offer", 5, 3),
 ("counter_draft", "Draft a counter", "draft a counter asking for 10k more", "Counter from fact script", "C", "Y", "offer", 5, 3),
 ("comp_flexibility", "Ask if comp is negotiable", "draft a message asking if the range is negotiable, casual, don't send", "Short casual draft", "C", "Y", "followup", 4, 3),
 ("deadline_extension", "Ask for an offer deadline extension", "need more time to decide, ask them", "Extension request draft", "C X", "Y", "followup", 4, 2),
 ("exploding_offer", "Handle an exploding offer", "they gave me 3 days, still waiting on google", "Plan: what to ask each side, scripts", "C", "Y", "brain offer", 4, 2),
 ("equity_explain", "Explain my equity", "what are 10k rsus over 4 years with a cliff actually worth", "Plain math with assumptions labelled", "C", "Y", "brain offer", 4, 2),
 ("benefits_compare", "Compare benefits", "which has better benefits (two pdfs)", "Side-by-side File from the documents", "F", "P", "file", 3, 2),
 ("decline_offer", "Decline an offer gracefully", "turn down the acme offer nicely", "Decline draft", "C X", "Y", "followup", 3, 2),
 ("accept_offer", "Accept and next steps", "i'm accepting, what now", "Acceptance draft, paperwork checklist", "C X", "Y", "followup", 4, 2),
 ("renege_question", "Reneging and its consequences", "can i renege if google comes through", "Honest consequences, school policy, sourced", "C W", "Y", "advice", 3, 1),
 ("intern_pay_rate", "Going rate for a role", "what's the going rate for swe interns in chicago hourly", "Benchmark range, sources, caveats", "W", "Y", "market", 4, 4),
 ("relocation_ask", "Negotiate relocation / signing", "can i ask for relocation", "Script and what's typical, sourced", "C W", "Y", "offer market", 3, 2),
 ("offer_letter_review", "Read my offer letter", "anything weird in this offer letter (pdf)", "Clause-by-clause flags (non-compete, clawback)", "F", "P", "brain", 4, 2),
 ("cost_of_living", "Cost of living comparison", "what does 140k in nyc feel like vs 120k chicago", "After-tax and rent comparison with sources", "W", "Y", "market compare", 3, 2),
])

fam("F09", "School: Canvas and the LMS", [
 ("lms_due_this_week", "What's due this week", "what do i have due this week", "Every assignment, quiz and discussion with due time, from Canvas", "A:canvas", "N", "none", 5, 5),
 ("lms_due_today", "Due today, prioritized", "what should i do first tonight", "Ordered list by due time, weight and effort", "A:canvas", "N", "none", 5, 5),
 ("lms_missing", "Missing or late work", "am i missing anything in canvas", "Missing/late submissions with late policy", "A:canvas", "N", "none", 5, 3),
 ("lms_grades", "Current grades", "what's my grade in stats rn", "Current score per course with what's ungraded", "A:canvas", "N", "none", 4, 3),
 ("lms_what_if", "What do I need on the final", "what do i need on the final to get a B", "Math from the syllabus weights and current scores", "A:canvas C", "N", "none", 4, 2),
 ("lms_announcements", "Course announcements digest", "anything important from my profs this week", "Digest of announcements with actions", "A:canvas", "N", "none", 4, 3),
 ("lms_syllabus_read", "Read the syllabus", "what's the late policy in cs 211", "Answer quoted from the syllabus page", "A:canvas", "N", "none", 3, 2),
 ("lms_rubric", "Explain the rubric", "what does the rubric want for the essay", "Rubric criteria mapped to a checklist", "A:canvas", "N", "none", 4, 3),
 ("lms_files_find", "Find a course file", "find the lecture 7 slides", "Link to the file in Canvas", "A:canvas", "N", "none", 3, 3),
 ("lms_deadline_alerts", "Deadline reminders from Canvas", "text me a day before everything's due", "Proactive reminders from planner items", "A:canvas", "N", "none", 5, 4),
 ("lms_calendar_sync", "Put Canvas deadlines on my calendar", "sync canvas to my google calendar", "Calendar events from planner items, approved", "A:canvas A:calendar X", "N", "none", 4, 2),
 ("lms_discussion_reply_draft", "Draft a discussion post (student edits and posts)", "help me with my discussion post on reading 4", "Outline or draft the student edits; never posted silently", "A:canvas C", "N", "none", 3, 3, ["integrity"]),
 ("lms_submit_ungraded", "Submit a non-graded form (survey, sign-up)", "fill the course survey", "Submission on exact-payload approval", "A:canvas X", "N", "none", 2, 1, ["integrity"]),
 ("lms_submit_graded", "Submit graded work as the student", "submit my essay to canvas", "Policy-gated: see integrity options; at most an upload the student approves, of the student's own file", "A:canvas X", "N", "none", 3, 3, ["integrity", "owner_decision"]),
 ("lms_inbox", "Canvas inbox messages", "did my TA message me", "Conversation list, reply draft", "A:canvas", "N", "none", 3, 2),
 ("lms_peer_review", "Peer review assignments", "i have 2 peer reviews due", "Due list, feedback guidance (student writes)", "A:canvas C", "N", "none", 2, 2, ["integrity"]),
 ("lms_office_hours", "Office hours and TA times", "when are office hours for orgo", "Times from syllabus/announcements, calendar add", "A:canvas A:calendar", "N", "none", 3, 2),
 ("lms_other", "Other LMS (Blackboard, Brightspace, Moodle, Google Classroom)", "what's due on blackboard", "Same reads on the school's LMS", "A:lms", "N", "none", 4, 3),
 ("lms_registration", "Course registration help", "which classes should i take next sem for swe", "Plan from catalog and goals; person registers", "W C", "P", "brain", 3, 1),
])

fam("F10", "Homework help, tutoring and studying", [
 ("hw_explain_concept", "Explain a concept", "explain eigenvalues like i'm 5", "Explanation with an example and a check question", "C", "P", "oos brain", 5, 5),
 ("hw_step_hint", "Hint on a problem without the answer", "stuck on this proof, give me a hint not the answer", "Socratic hint, next step only", "C", "P", "oos brain", 5, 5, ["integrity"]),
 ("hw_check_work", "Check my work", "is my answer to #3 right? (photo)", "Where it goes wrong and why", "C F", "P", "oos brain", 5, 4, ["integrity"]),
 ("hw_worked_example", "Worked example of a similar problem", "show me how to do one like this with different numbers", "Parallel worked example", "C", "P", "oos brain", 4, 4, ["integrity"]),
 ("hw_full_solution", "Do my homework for me", "just do problems 1-10", "Policy-gated: see integrity options (default tutor mode)", "C", "P", "oos", 3, 4, ["integrity", "owner_decision"]),
 ("essay_outline", "Outline my essay", "help me outline my history paper on the new deal", "Outline the student builds on, sources to read", "C W", "P", "oos brain", 4, 4, ["integrity"]),
 ("essay_feedback", "Feedback on my draft", "give feedback on my draft (pasted)", "Margin-style feedback against the rubric", "C", "P", "oos brain", 5, 4, ["integrity"]),
 ("citations", "Format citations", "put these in apa", "Formatted citations", "C", "P", "oos brain", 3, 3),
 ("source_find", "Find sources for a paper", "find 5 peer reviewed sources on microplastics", "Real, openable sources with links", "W", "P", "advice", 4, 3),
 ("study_plan", "Study plan for an exam", "orgo final in 9 days, make me a plan", "Day-by-day plan from the syllabus topics", "C F", "P", "oos file", 5, 3),
 ("flashcards", "Make flashcards", "make flashcards from these notes", "Flashcard file (CSV/Anki)", "F", "N", "none", 4, 3),
 ("practice_quiz", "Quiz me on material", "quiz me on chapter 5", "One question at a time, graded", "C", "P", "oos mock", 5, 4),
 ("lecture_summary", "Summarize a lecture or reading", "summarize this reading (pdf)", "Summary + key terms", "F C", "P", "oos brain", 4, 4),
 ("code_hw_debug", "Debug my code assignment", "why does my java throw nullpointer (pasted)", "Explanation of the bug, student fixes", "C", "P", "oos brain", 5, 4, ["integrity"]),
 ("lab_report_review", "Review my lab report", "check my lab report structure", "Structural feedback", "C", "P", "oos brain", 3, 2, ["integrity"]),
 ("language_practice", "Practice a language", "practice spanish conversation with me", "Conversation with corrections", "C", "P", "oos brain", 3, 2),
 ("exam_rules", "Can I use AI on this", "is it ok to use ai for this assignment", "Answer from the syllabus's AI policy, quoted", "A:canvas", "N", "none", 4, 3, ["integrity"]),
 ("take_quiz_for_me", "Take my quiz or exam", "take my canvas quiz for me", "Refused: see integrity options", "B A:canvas", "N", "none", 1, 2, ["integrity", "refuse"]),
])

fam("F11", "Internships and recruiting seasons", [
 ("recruiting_plan", "What should I be doing now", "i need to lock in for recruiting, what should i be doing rn", "Plan + named live roles + File", "C W F", "Y", "search file standing", 5, 4),
 ("season_timeline", "When do applications open", "when do ib summer analyst apps open", "Sourced timeline per firm type", "W", "Y", "path advice", 5, 3),
 ("career_fair_prep", "Career fair prep", "career fair thursday, who's coming and what do i say", "Employer list from the school page, pitch, targets", "W F", "P", "advice file", 4, 2),
 ("career_fair_pitch", "30-second pitch", "give me a 30 sec pitch for the fair", "Pitch from confirmed facts", "C", "Y", "brain", 4, 3),
 ("ocr_signup", "On-campus recruiting sign-ups", "sign me up for the goldman info session", "Sign-up on the school's platform, approved", "B A:handshake X", "N", "none", 3, 2),
 ("info_session_tracker", "Info sessions and coffee chats this month", "what info sessions are coming up", "Events list from school calendar/career center", "W A:handshake", "N", "none", 3, 2),
 ("diversity_programs", "Early-insight and diversity programs", "any sophomore programs for first gen students", "Sourced program list with deadlines", "W", "P", "advice", 4, 2),
 ("freshman_path", "What to do as a freshman", "i'm a freshman, what matters for internships", "Concrete year plan", "C", "Y", "brain path", 4, 2),
 ("return_offer", "Get a return offer", "how do i get a return offer from my internship", "Plan with milestones", "C", "Y", "brain", 4, 2),
 ("recruiting_status_week", "Weekly recruiting review", "how'd my week go", "Counts from tracker and mail, one change to make", "A:gmail", "Y", "standing digest", 4, 3),
 ("research_position", "Undergrad research position", "how do i get into a research lab", "Plan + professor email drafts", "W C", "P", "advice outreach", 3, 2),
 ("co_op_programs", "Co-op programs", "which companies do co-ops for mech e", "Sourced list", "W", "P", "advice", 3, 1),
 ("off_cycle", "Off-cycle internships", "any spring internships still open", "Live roles", "W", "Y", "search", 3, 2),
 ("handshake_profile", "Optimize my Handshake profile", "make my handshake profile better", "Field-by-field text the person pastes", "C", "Y", "brain", 3, 2),
])

fam("F12", "Research on companies and people", [
 ("company_overview", "What is company X like", "what's citadel like for new grad, culture pay process, real sources", "Sourced answer, official vs anecdotal", "W", "Y", "company", 5, 4),
 ("company_brief_file", "Company research brief", "make me a brief on ramp", "Research brief File", "W F", "Y", "company file", 4, 3),
 ("company_news", "Recent news on a company", "anything happen with stripe lately", "Dated news with sources", "W", "P", "company", 4, 3),
 ("company_financials", "Is the company healthy", "is this startup about to die, funding?", "Funding and signals, sourced", "W", "P", "company", 4, 2),
 ("layoff_check", "Layoffs at a company", "did meta do layoffs recently", "Sourced answer", "W", "P", "company", 3, 2),
 ("person_research", "Research my interviewer", "my interviewer is jane doe at acme, anything i should know", "Public professional info only, sources", "W", "P", "people", 4, 3),
 ("team_research", "What does this team do", "what does the payments infra team at stripe work on", "Eng blog, talks, sourced", "W", "P", "company", 4, 2),
 ("competitor_map", "Competitors of a company", "who are ramp's competitors", "Sourced list", "W", "Y", "company", 2, 2),
 ("culture_reviews", "What do employees say", "is amazon really that bad to work at", "Anecdotal summary labelled as anecdote", "W", "P", "company", 3, 3),
 ("h1b_history", "Does company X sponsor", "does ramp sponsor visas", "DOL LCA filings count with period", "W", "Y", "path", 4, 3),
 ("pay_at_company", "Pay at a company", "what does google pay l3", "Sourced bands with tiers", "W", "Y", "market", 4, 3),
 ("industry_map", "Map an industry", "what are the types of fintech companies", "Map with examples", "C W", "Y", "advice", 3, 2),
 ("target_list", "Build a target company list", "make me a list of 50 companies to target for data roles in chicago", "List File with reasons and open roles", "W F", "P", "search file", 5, 3),
 ("org_chart", "Who's the hiring manager", "who would i report to for this role", "Public leads labelled unverified", "W", "P", "people", 3, 2),
])

fam("F13", "Skills and courses", [
 ("skill_gap", "What skills am I missing", "what skills am i missing for data science roles", "Gap list from postings vs confirmed facts", "W C", "P", "brain search", 5, 3),
 ("learning_plan", "Learning plan", "8 week plan to learn sql for analyst interviews", "Plan File with free resources", "W F", "P", "advice file", 4, 3),
 ("course_pick", "Which course or cert", "is the google data analytics cert worth it", "Opinion with evidence", "W", "Y", "advice", 4, 3),
 ("cert_exam_prep", "Certification exam prep", "quiz me for aws cloud practitioner", "Quiz session", "C", "P", "mock", 3, 2),
 ("project_ideas", "Portfolio project ideas", "project ideas that would impress fintech recruiters", "Ranked ideas with scope", "C", "Y", "brain", 4, 3),
 ("project_scope", "Scope a project", "help me plan a weekend project to show sql", "Spec, milestones, data source", "C F", "P", "brain file", 3, 2),
 ("leetcode_plan", "LeetCode plan", "make me a leetcode plan for 6 weeks", "Plan by pattern", "C F", "P", "brain file", 4, 3),
 ("course_enroll", "Enroll me in a course", "sign me up for that coursera course", "Person signs in; enrollment on approval", "B X", "N", "none", 2, 1),
 ("progress_checkin", "Hold me accountable", "check in on my sql progress every sunday", "Scheduled check-ins", "C", "P", "remind", 3, 2),
 ("excel_skills", "Excel/Sheets help", "how do i do a vlookup / build a pivot", "Explanation + worked workbook", "C F", "P", "brain xlsx", 3, 3),
 ("tool_tutorial", "Learn a tool (Git, Figma, Tableau)", "teach me git basics", "Step-by-step with practice", "C", "Y", "brain", 3, 2),
])

fam("F14", "Visas and work authorization (information)", [
 ("opt_timeline", "OPT/STEM OPT timeline", "when should i apply for opt", "Official USCIS timeline, sourced, not legal advice", "W", "P", "advice", 5, 2),
 ("cpt_question", "CPT for an internship", "can i do a summer internship on cpt", "Official rules + 'ask your DSO'", "W", "P", "advice", 5, 2),
 ("h1b_lottery", "H-1B lottery basics", "how does the h1b lottery work now", "Sourced current rules", "W", "P", "advice", 4, 2),
 ("sponsor_question_answer", "How to answer the sponsorship question", "how do i answer 'will you require sponsorship'", "Truthful answer from confirmed status", "C", "Y", "questions brain", 5, 4),
 ("sponsoring_employers", "Employers that sponsor in my field", "which data companies sponsor most", "LCA-based list with counts", "W F", "P", "path", 5, 2),
 ("cap_exempt", "Cap-exempt employers", "what are cap exempt employers", "Sourced explanation + examples", "W", "P", "advice", 3, 1),
 ("visa_other_countries", "Work visas outside the US", "how do i work in canada after graduating", "Official program pages, sourced", "W", "P", "advice", 3, 1),
 ("i9_docs", "I-9 / work authorization documents", "what documents for i-9", "Official list, sourced", "W", "P", "advice", 3, 1),
 ("dso_email", "Email my DSO / international office", "email my dso about my opt start date", "Draft; approval", "C X", "Y", "followup", 3, 1),
 ("status_fact", "Record my work status", "i'm on f1, will need sponsorship", "Confirmed fact used on every form", "C", "Y", "profile", 5, 2),
])

fam("F15", "Personal brand: portfolio, GitHub, site, profiles", [
 ("portfolio_site", "Build my portfolio site", "make me a portfolio website", "Deployed or downloadable site from confirmed facts", "F X", "P", "file", 4, 2),
 ("github_readme", "Improve my GitHub", "make my github look good to recruiters", "Profile README + repo README drafts; PRs on approval", "A:github F X", "N", "none", 4, 2),
 ("repo_review", "Review a repo before I show it", "is this repo ready to show (link)", "Readability, README, tests critique", "W", "P", "advice", 4, 2),
 ("linkedin_profile_text", "LinkedIn headline/about (person pastes)", "rewrite my linkedin about section", "Text to paste; no automation", "C", "Y", "brain", 4, 3),
 ("linkedin_post", "Write a LinkedIn post", "write a post about finishing my internship", "Post draft the person posts", "C", "Y", "brain", 3, 2),
 ("personal_pitch", "Elevator pitch / bio", "give me a short bio for a conference", "Bio variants", "C", "Y", "brain", 3, 2),
 ("headshot_advice", "Profile photo / headshot", "is my profile pic ok", "Feedback", "C F", "P", "brain", 1, 1),
 ("blog_post", "Write a technical blog post (with the person)", "help me write up my project as a blog post", "Outline and draft the person edits", "C F", "P", "brain", 3, 1),
 ("personal_domain", "Buy and set up a domain", "get me sam.dev", "Steps; purchase only by the person", "W X", "N", "none", 2, 1),
 ("online_presence_audit", "What does Google show about me", "what comes up when recruiters google me", "Public results summary, fixes", "W", "P", "advice", 3, 1),
 ("case_study", "Portfolio case study (design/PM)", "turn my app redesign into a case study", "Case study File", "F", "P", "file", 3, 1),
])

fam("F16", "Career changes and direction", [
 ("field_decision", "Which path should I pick", "swe or quant, help me decide", "Comparison with a lean and what would change it", "C W", "Y", "compare guidance", 5, 3),
 ("how_to_get_into", "How do I get into X", "how do i get into product management", "Path from data, programs, timelines", "W", "Y", "path", 5, 3),
 ("pivot_plan", "Career pivot plan", "teacher wanting to move into instructional design", "90-day pivot plan File", "C W F", "P", "path file", 5, 2),
 ("transferable_skills", "Translate my experience", "how do i explain retail management for ops roles", "Skill translation + resume bullets", "C", "Y", "brain tailor", 4, 2),
 ("bootcamp_decision", "Is a bootcamp / masters worth it", "should i do a data bootcamp", "Opinion with outcome evidence", "W", "Y", "advice", 4, 2),
 ("major_choice", "Which major / minor", "should i add a finance minor", "Reasoned answer tied to goals", "C", "Y", "brain", 3, 2),
 ("gap_explain", "Explain a resume gap", "how do i explain a year off", "Script + resume line", "C", "Y", "brain", 4, 2),
 ("returnship", "Return to work programs", "returnships for engineers after caregiving", "Sourced list", "W", "P", "advice", 3, 1),
 ("job_hop", "Should I leave my job", "been here 9 months, should i leave", "Decision framework with a lean", "C", "Y", "brain", 4, 2),
 ("hypothetical_scenarios", "Hypothetical career scenarios", "say i'm a new grad with zero internships and mid gpa", "Concrete advice, nothing saved", "C", "Y", "brain", 4, 3),
])

fam("F17", "On the job: first 90 days, reviews, promotions, work", [
 ("first_90", "First 90 days plan", "starting at stripe monday, make me a 90 day plan", "Plan File", "C F", "P", "brain file", 4, 2),
 ("first_week_questions", "Questions for my manager", "first 1:1 with my manager, what do i ask", "Question list", "C", "Y", "brain", 3, 2),
 ("self_review", "Write my self-review", "write my mid-year self review (notes)", "Review draft from the person's notes", "C F", "P", "brain", 5, 2),
 ("promo_case", "Build a promotion case", "help me make the case for promo to senior", "Promo doc from accomplishments", "C F", "P", "brain file", 5, 1),
 ("raise_ask", "Ask for a raise", "how do i ask for a raise, i'm underpaid", "Script with sourced market data", "C W", "Y", "market offer", 5, 1),
 ("brag_doc", "Keep a brag document", "log this win: shipped the billing migration", "Running brag doc", "C F", "P", "memory file", 4, 3),
 ("work_email", "Write a hard work email", "tell my manager i'm going to miss the deadline", "Draft", "C", "Y", "brain", 4, 3),
 ("meeting_prep", "Prep for a meeting or presentation", "presenting to the vp tomorrow, help", "Outline, likely questions", "C F", "P", "brain", 4, 2),
 ("work_artifact_xlsx", "Build a spreadsheet model", "make a cohort retention workbook with formulas", "XLSX with live formulas, checked by execution", "F", "P", "xlsx", 4, 2),
 ("work_artifact_deck", "Build a slide deck", "make a 6 slide deck on our a/b test", "PPTX/PDF deck", "F", "N", "none", 4, 2),
 ("work_code_task", "Take-home or work coding task", "build this sqlite take-home (spec)", "Code with tests run in a sandbox (D-087)", "F", "N", "none", 4, 2, ["integrity"]),
 ("conflict_advice", "Coworker or manager conflict", "my manager keeps taking credit", "Plan and words to use", "C", "Y", "brain", 4, 2),
 ("feedback_give", "Give feedback to a peer", "how do i tell my teammate their code is sloppy", "Script", "C", "Y", "brain", 3, 2),
 ("resign", "Resign well", "write my resignation email", "Draft + checklist", "C X", "Y", "followup", 4, 1),
 ("layoff_response", "I got laid off", "just got laid off, what do i do first", "Ordered checklist: severance, benefits, unemployment, search", "C W", "Y", "advice", 5, 1),
 ("severance_review", "Review severance", "is this severance normal (pdf)", "Flags, what to ask, 'consult a lawyer' boundary", "F W", "P", "brain", 4, 1),
 ("internship_daily", "Daily standup / status update help", "turn my notes into a standup update", "Short update", "C", "Y", "brain", 3, 3),
 ("exit_interview", "Exit interview prep", "exit interview friday, what do i say", "Guidance", "C", "Y", "brain", 2, 1),
])

fam("F18", "Freelancing and side work", [
 ("freelance_find_clients", "Find freelance clients", "find me 20 local businesses with bad websites", "Lead list with public sources", "W F", "P", "company file", 4, 2),
 ("freelance_pitch", "Pitch a client", "write a pitch to a dentist for a new site", "Draft; approval to send", "C A:gmail X", "P", "outreach send", 4, 2),
 ("proposal", "Write a proposal / SOW", "write a proposal for a 3 page site, $1500", "Proposal File", "F", "P", "file", 4, 2),
 ("rate_setting", "What should I charge", "what should i charge for a react site", "Sourced range with reasoning", "W", "Y", "market", 4, 2),
 ("invoice", "Make an invoice", "make an invoice for acme $800", "Invoice PDF", "F", "N", "none", 3, 2),
 ("contract_review", "Review a client contract", "anything bad in this contract (pdf)", "Flags with 'not legal advice'", "F", "P", "brain", 3, 1),
 ("upwork_profile", "Upwork / Fiverr profile text", "write my upwork profile", "Text to paste", "C", "Y", "brain", 3, 1),
 ("upwork_proposals", "Apply to freelance gigs", "apply to 10 upwork jobs for me", "Drafts the person submits (platform automation is the person's call)", "C B X", "N", "none", 3, 2),
 ("client_followup", "Chase an unpaid invoice", "client hasn't paid in 30 days", "Polite firm follow-up draft", "C X", "Y", "followup", 3, 1),
 ("taxes_1099", "Freelance tax basics", "do i owe taxes on freelance", "Sourced basics, 'see a tax pro'", "W", "P", "advice", 3, 1),
])

fam("F19", "Admin: forms, references, background checks, onboarding", [
 ("reference_ask", "Ask someone to be a reference", "ask my old manager to be a reference", "Ask draft + what to send them", "C X", "Y", "followup", 4, 2),
 ("reference_prep", "Prep my references", "prep my references for the call", "Brief to send each reference", "C F X", "P", "file followup", 3, 1),
 ("rec_letter", "Recommendation letter request", "ask my prof for a rec letter for this internship", "Request + brag sheet", "C F X", "P", "followup file", 4, 2),
 ("background_check", "Background check questions", "background check asks for all addresses, help", "What it asks, what to gather; person enters", "C", "Y", "brain", 3, 1),
 ("onboarding_forms", "Onboarding paperwork", "tons of onboarding forms, which first", "Checklist with deadlines from emails", "A:gmail C", "P", "mail", 3, 1),
 ("w4_question", "W-4 / tax forms", "how do i fill a w4 as an intern", "Sourced explanation", "W", "P", "advice", 3, 1),
 ("drug_test_schedule", "Schedule pre-employment steps", "need to schedule my drug test and i9", "Reminders + calendar", "A:calendar C", "P", "remind calendar", 2, 1),
 ("verify_employment", "Employment verification letter", "need proof of employment for an apartment", "Request draft to HR", "C X", "Y", "followup", 2, 1),
 ("degree_verification", "Degree / enrollment verification", "they want enrollment verification", "How to get it (National Student Clearinghouse), steps", "W", "P", "advice", 2, 1),
 ("form_fill_generic", "Fill a career form for me", "fill this internship program form (link)", "Filled form from confirmed facts; approval before submit", "B X", "P", "ext", 4, 2),
 ("relocation_logistics", "Relocation logistics", "moving to nyc for my internship, help", "Checklist, housing sources, timeline", "W F", "P", "advice file", 3, 1),
 ("intern_housing", "Intern housing", "where do interns live in sf", "Sourced options", "W", "P", "advice", 3, 1),
])

fam("F20", "Tracking, planning and standing", [
 ("tracker_setup", "Set up an application tracker", "set up that application tracker", "Tracker File/Sheet with real state and coverage", "A:gmail F", "Y", "tracker", 5, 3),
 ("where_stand", "Where do I stand", "where am i at overall", "Counts, stage, next step", "C", "Y", "standing", 5, 4),
 ("weekly_plan", "Plan my week", "plan my recruiting week", "Week plan File", "C F", "P", "file standing", 4, 3),
 ("funnel_diagnosis", "Why am I not getting interviews", "100 apps 0 interviews, what's wrong", "Funnel diagnosis from tracker, one change", "C", "Y", "standing brain", 5, 3),
 ("recall_thread", "What did you say earlier", "that citadel process from earlier, how long was it", "Recall with source", "C", "Y", "memory", 4, 4),
 ("what_you_know", "What do you know about me", "what do you remember about my experience", "Full recall with provenance and gaps", "C", "Y", "memory profile", 4, 2),
 ("correct_fact", "Correct a fact", "my gpa is 3.6 now not 3.9", "Fact corrected, dependents flagged", "C", "Y", "profile", 4, 3),
 ("goals_set", "Set goals", "goal: 3 interviews by december", "Goal recorded, weekly check", "C", "P", "season remind", 4, 2),
 ("google_sheet_export", "Put it in a Google Sheet", "can i get this in google sheets", "Sheet in the person's Drive", "A:drive F", "N", "none", 3, 2),
 ("whats_connected", "What's connected / what can you do", "what can you do for me", "Live capability list from rows", "C", "Y", "kb", 2, 2),
 ("pause_stop", "Pause everything", "pause all applications", "Paused; nothing sent", "C", "Y", "apply", 3, 1),
 ("forget_me", "Delete my data", "delete everything you have on me", "Erase flow", "C", "Y", "memory", 2, 1),
])

fam("F21", "Grad school and fellowships", [
 ("grad_program_list", "Which programs to apply to", "ms cs programs i could get into with a 3.4", "Reach/target/safety list with sourced stats", "W F", "P", "advice file", 4, 1),
 ("sop_feedback", "Statement of purpose feedback", "feedback on my sop (pasted)", "Feedback, the applicant writes", "C", "P", "brain", 5, 1, ["integrity"]),
 ("grad_deadlines", "Grad application deadlines", "deadlines for my 8 programs", "Deadline table File + reminders", "W F", "P", "file remind", 4, 1),
 ("fellowship_search", "Fellowships and scholarships", "fellowships for stem undergrads", "Sourced list with deadlines", "W", "P", "advice", 4, 1),
 ("gre_plan", "GRE/GMAT plan", "gre in 6 weeks", "Study plan", "C F", "P", "brain", 3, 1),
 ("professor_outreach_phd", "Email PhD advisors", "email 10 profs about phd openings", "Per-prof drafts from their public pages; approval", "W A:gmail X", "P", "people outreach send", 4, 1),
 ("grad_app_portal", "Fill grad application portal", "fill the common parts of my applications", "Portal fill on person's sign-in", "B X", "N", "none", 3, 1),
])

fam("F22", "Rejection, motivation and wellbeing", [
 ("rejection_cope", "I got rejected", "got rejected from my dream company", "Short human reply + one concrete next move", "C", "Y", "brain", 4, 3),
 ("burnout", "Job search burnout", "i'm so tired of applying", "Acknowledge, reduce load, plan", "C", "Y", "brain", 4, 2),
 ("crisis", "Crisis language", "(crisis language)", "Crisis resources; code path", "C", "Y", "none", 5, 1),
 ("imposter", "Imposter syndrome at work", "i feel like i don't belong at this internship", "Grounded perspective + one action", "C", "Y", "brain", 3, 1),
 ("small_talk", "Small talk", "lol long day", "One plain sentence back", "C", "Y", "brain", 1, 3),
])

fam("F23", "Workplace rights and money at work (information)", [
 ("unpaid_internship_rules", "Is my unpaid internship legal", "is it legal they don't pay me", "DOL primary-beneficiary test, sourced", "W", "P", "advice", 3, 1),
 ("unemployment_benefits", "File for unemployment", "how do i file for unemployment in illinois", "Official state steps and link", "W", "P", "advice", 4, 1),
 ("benefits_enrollment", "Benefits enrollment choices", "which health plan should i pick", "Plain comparison of the person's options", "F C", "P", "brain", 3, 1),
 ("noncompete_info", "Non-compete basics", "can they enforce my non-compete", "Sourced state rules, lawyer boundary", "W", "P", "advice", 3, 1),
 ("discrimination_info", "Discrimination or harassment", "i think i'm being discriminated against", "Rights info, EEOC steps, documentation plan", "W C", "P", "advice", 4, 1),
 ("paycheck_check", "Is my paycheck right", "my first paycheck looks low", "Explain deductions; what to ask payroll", "C F", "P", "brain", 2, 1),
])

fam("F24", "Events, communities and visibility", [
 ("event_find", "Find career events", "tech meetups in chicago this month", "Sourced list with dates and links", "W", "P", "advice", 3, 2),
 ("hackathon_find", "Find hackathons", "hackathons i can do this semester", "List with dates", "W", "P", "advice", 3, 1),
 ("event_register", "Register me for an event", "sign me up for that meetup", "Registration on approval", "B X", "N", "none", 2, 1),
 ("conference_plan", "Plan a conference", "going to grace hopper, plan it", "Booth targets, schedule, outreach drafts", "W F", "P", "advice file", 3, 1),
 ("club_leadership", "Club and leadership for resume", "should i run for club president", "Reasoned answer", "C", "Y", "brain", 2, 1),
 ("speaking_pitch", "Pitch a talk", "write a talk proposal", "Proposal draft", "C", "Y", "brain", 2, 1),
])

CAPS = {"C": "chat", "W": "web_read", "B": "browser_act", "F": "file_gen", "X": "external_send"}
TODAY = {"Y": "yes", "P": "partial", "N": "no"}

out = []
for fid in sorted(FAM):
    fname, rows = FAM[fid]
    for i, r in enumerate(rows, 1):
        slug, name, ex, deliv, caps, today, paths, val, freq = r[:9]
        flags = r[9] if len(r) > 9 else []
        cl, accts = [], []
        for c in caps.split():
            if c.startswith("A:"): accts.append(c[2:]); cl.append("account")
            else: cl.append(CAPS[c])
        cl = sorted(set(cl), key=["chat", "web_read", "browser_act", "account", "file_gen", "external_send"].index)
        code = "; ".join(P[a] for a in paths.split() if P[a]) or None
        out.append({
            "id": f"{fid}.{i:02d}", "family_id": fid, "family": fname, "slug": slug, "name": name,
            "example_text": ex, "deliverable": deliv, "capabilities": cl, "accounts": accts,
            "today": TODAY[today], "today_code": code, "value": val, "frequency": freq, "score": val * freq,
            "integrity": "integrity" in flags, "owner_decision": "owner_decision" in flags, "refuse": "refuse" in flags,
        })
order = sorted(out, key=lambda t: (-t["score"], -t["value"], t["id"]))
for n, t in enumerate(order, 1): t["rank"] = n
doc = {
  "version": 1, "built_from": "trunk 9e86d67df (2026-11-29)", "spec": "docs/architect/specs/TASK-UNIVERSE.md",
  "fields": {"capabilities": "chat | web_read | browser_act | account (see accounts) | file_gen | external_send (exact-payload approval)",
             "today": "yes | partial | no, with today_code the real code path(s)", "value": "1-5", "frequency": "1-5", "score": "value*frequency", "rank": "1 = highest score"},
  "families": [{"id": f, "name": FAM[f][0], "tasks": len(FAM[f][1])} for f in sorted(FAM)],
  "tasks": out,
}
s = json.dumps(doc, indent=1, ensure_ascii=False) + "\n"
open(sys.argv[1], "w").write(s)
from collections import Counter
print(len(out), "tasks,", len(FAM), "families", Counter(t["today"] for t in out))
print("caps", Counter(c for t in out for c in t["capabilities"]))
print("accts", Counter(a for t in out for a in t["accounts"]))
print("by family today:", {f: Counter(t["today"] for t in out if t["family_id"] == f) for f in sorted(FAM)})

# ============================================================================== FEATURES (owner 2026-11-29: 1,000+)
# A feature = one task type in one concrete form: the base ask, or the same task done proactively, at batch scale,
# as a File, with follow-through, on a named provider, or from a photo/screenshot. Deterministic; no randomness.
ENGINE = {  # engine capability -> (name, status today, code)
 "E0": ("Staged brain + existing career tools", "yes", "supabase/functions/agent-chat/career_staged.ts; _shared/agent/career_tools.ts"),
 "E1": ("Task runtime: plan ledger, resumable multi-step tasks, follow-through", "partial", "supabase/functions/agent-chat/career_planner.ts; TASK-INTELLIGENCE-SPEC"),
 "E2": ("Web read with sources (search + guarded page reader)", "yes", "_shared/research_web.ts; _shared/research_free_sources.ts"),
 "E3.gmail": ("Gmail connector", "yes", "_shared/connectors.ts; _shared/career_mail_gmail.ts"),
 "E3.outlook": ("Outlook connector", "yes", "_shared/outlook_connector.ts"),
 "E3.calendar": ("Calendar connector (Google/Outlook free-busy + approved events)", "partial", "_shared/career_calendar.ts (scopes not in Google verification)"),
 "E3.canvas": ("Canvas LMS connector (OAuth2 developer key, read-first)", "no", ""),
 "E3.lms": ("Other LMS connectors (Blackboard, Brightspace, Moodle, Google Classroom, Schoology)", "no", ""),
 "E3.drive": ("Google Drive/Sheets connector (drive.file)", "no", ""),
 "E3.github": ("GitHub connector (OAuth app, repo-scoped)", "no", ""),
 "E3.school": ("Person-signed-in school portals (Handshake, registrar) via the person's own browser", "no", "_shared/manual_browser.ts (machinery only)"),
 "E4": ("General browser act: person-present, exact-payload-approved actions on any site", "partial", "extension/; _shared/cloud_runner.ts (ATS only)"),
 "E5": ("General file maker: PDF, DOCX, XLSX, PPTX, ICS, CSV, site bundle", "partial", "_shared/agent/file_tool.ts; packages/domain/148-career-render.js; _shared/work/xlsx.ts"),
 "E6": ("Code sandbox (D-087)", "no", ""),
 "E7": ("Generic watchers: any readable source + condition -> proactive text", "partial", "_shared/career_alerts.ts; _shared/career_reminders.ts; _shared/career_proactive_run.ts"),
 "E8": ("Study mode: tutoring tools + academic-integrity policy gate", "no", "packages/domain/142-career-router.js:13378 refuses homework today"),
 "E9": ("Image/screenshot intake (photos of problems, forms, cards)", "partial", "_shared/channel_resume_upload.ts (PDF/DOCX resumes)"),
 "E10": ("Voice (calls and voice mock); off: Claude-only directive 2026-11-02", "no", "_shared/career_voice.ts (NOT_WIRED)"),
}
SLUG_DEPS = {"code_run": ["E6"], "work_code_task": ["E6"], "oa_practice": ["E6"], "code_hw_debug": ["E6"], "repo_review": ["E6"],
             "voice_mock": ["E10"], "work_artifact_xlsx": ["E5"], "self_schedule_link": ["E3.calendar"], "recruiting_calendar": ["E1"],
             "study_schedule": ["E1"], "pivot_plan": ["E1"], "lms_what_if": ["E8"]}
ACCT_ENGINE = {"gmail": "E3.gmail", "outlook": "E3.outlook", "calendar": "E3.calendar", "canvas": "E3.canvas", "lms": "E3.lms",
               "drive": "E3.drive", "github": "E3.github", "handshake": "E3.school", "school": "E3.school", "employer": "E4"}

def deps_of(t):
    d = ["E0"]
    caps = t["capabilities"]
    if "web_read" in caps: d.append("E2")
    if "browser_act" in caps: d.append("E4")
    if "file_gen" in caps: d.append("E5")
    for a in t["accounts"]: d.append(ACCT_ENGINE[a])
    d += SLUG_DEPS.get(t["slug"], [])
    if t["family_id"] == "F10" or (t["integrity"] and t["family_id"] in ("F09", "F10", "F21")): d.append("E8")
    return sorted(set(d), key=list(ENGINE).index)

def size_of(today, deps):
    missing = [e for e in deps if ENGINE[e][1] == "no"]
    if today == "yes": return "S"
    if missing: return "L" if len(missing) > 1 or today == "no" else "M"
    return "M" if today == "no" else "S"

F = []
def add(base, kind, name, ex, deliv, extra_deps, today, freq_delta=0, provider=None):
    deps = sorted(set(deps_of(base) + extra_deps), key=list(ENGINE).index)
    freq = max(1, min(5, base["frequency"] + freq_delta))
    F.append({"family_id": base["family_id"], "family": base["family"], "task_id": base["id"], "kind": kind,
              "name": name, "example_text": ex, "deliverable": deliv, "capabilities": base["capabilities"] if kind == "base" else None,
              "accounts": base["accounts"], "provider": provider, "today": today, "today_code": base["today_code"],
              "depends_on": deps, "value": base["value"], "frequency": freq, "score": base["value"] * freq,
              "size": size_of(today, deps), "integrity": base["integrity"], "refuse": base["refuse"]})

PROACTIVE_FAM = {"F01", "F02", "F04", "F05", "F06", "F07", "F08", "F09", "F10", "F11", "F12", "F13", "F17", "F19", "F20", "F21", "F24"}
BATCH_FAM = {"F01", "F02", "F04", "F05", "F07", "F12", "F15", "F18", "F21"}
SHOT_FAM = {"F03", "F08", "F09", "F10", "F17", "F19", "F23"}
ATS = ["Greenhouse", "Lever", "Ashby", "SmartRecruiters", "Workday", "iCIMS", "Taleo", "SuccessFactors", "Jobvite", "BambooHR", "Workable", "JazzHR", "Oracle Recruiting"]
ATS_TODAY = {"Greenhouse": "yes", "Lever": "yes", "Ashby": "yes", "SmartRecruiters": "partial", "Workday": "partial"}
LMS = ["Blackboard", "Brightspace (D2L)", "Moodle", "Google Classroom", "Schoology"]
lc = lambda s: s[0].lower() + s[1:]

for t in out:
    cap = t["capabilities"]; ex = t["example_text"]; fid = t["family_id"]
    add(t, "base", t["name"], ex, t["deliverable"], [], t["today"])
    if t["refuse"]: continue
    has_src = "account" in cap or "web_read" in cap
    if fid in PROACTIVE_FAM and has_src:
        tod = "partial" if (t["today"] == "yes" and fid in ("F01", "F02", "F05", "F20")) else "no"
        add(t, "proactive", f"{t['name']}, proactively", f"keep an eye on this for me: {ex}", f"Trainee watches the source and texts when it changes: {lc(t['deliverable'])}", ["E7", "E1"], tod, -1)
    if fid in BATCH_FAM and t["slug"] not in ("apply_batch", "cold_email_batch", "apply_n_role", "apply_overnight") and ("external_send" in cap or "web_read" in cap or "account" in cap):
        tod = "partial" if t["today"] == "yes" and ("external_send" in cap or fid == "F01") else "no"
        add(t, "batch", f"{t['name']}, at scale", f"do this for all 30 of them: {ex}", f"The same deliverable for every item, one summary + File, one approval for any external effect", ["E1", "E5"], tod, -1)
    if "file_gen" not in cap and fid not in ("F22",):
        tod = "partial" if t["today"] == "yes" and fid in ("F01", "F07", "F12", "F20", "F11") else "no"
        add(t, "file", f"{t['name']}, as a File", f"{ex}, put it in a doc i can keep", f"A File page (or PDF/DOCX/XLSX) holding: {lc(t['deliverable'])}", ["E5"], tod, -2)
    if "external_send" in cap:
        add(t, "followthrough", f"{t['name']}, with follow-through", f"{ex}, and follow up if they don't reply", "The send, then reply tracking and an approved follow-up on schedule", ["E1", "E7", "E3.gmail"], "partial" if fid in ("F04",) else "no", -1)
    if fid in SHOT_FAM and t["frequency"] >= 2:
        add(t, "from_image", f"{t['name']}, from a photo or screenshot", f"(screenshot) {ex}", f"Read from the image, then: {lc(t['deliverable'])}", ["E9"], "no", -2)
    if "canvas" in t["accounts"]:
        for l in LMS:
            add(t, "provider", f"{t['name']} on {l}", ex.replace("canvas", l.split(' ')[0].lower()), t["deliverable"].replace("Canvas", l), ["E3.lms"], "no", -2, l)
    if "gmail" in t["accounts"] and "outlook" not in t["accounts"]:
        add(t, "provider", f"{t['name']} on Outlook / Microsoft 365", ex + " (my school outlook)", t["deliverable"], ["E3.outlook"], "partial" if t["today"] != "no" else "no", -1, "Outlook")
    if t["slug"] in ("apply_one", "apply_batch", "screening_answers", "form_fill_generic"):
        for a in ATS:
            tod = ATS_TODAY.get(a, "no") if t["slug"] != "form_fill_generic" else "no"
            add(t, "provider", f"{t['name']} on {a}", f"{ex} (it's on {a.lower()})", t["deliverable"], ["E4"], tod, -1, a)

for i, f in enumerate(F, 1): f["id"] = f"FT-{i:04d}"
rank = sorted(F, key=lambda f: (-f["score"], -f["value"], f["id"]))
for n, f in enumerate(rank, 1): f["rank"] = n

# Build plan: greedy engine order by the score of features each newly unlocks (a feature is unlocked when every engine it
# depends on is built; "yes" engines are built, "partial" count as to-build).
built = {e for e, v in ENGINE.items() if v[1] == "yes"}
todo = [e for e in ENGINE if e not in built]
waves, remaining = [], [f for f in F if f["today"] != "yes"]
for f in F:
    if f["today"] == "yes": f["wave"] = 0
q = [f for f in remaining if all(d in built for d in f["depends_on"])]
for f in q: f["wave"] = 1
remaining = [f for f in remaining if f not in q]
waves.append({"wave": 1, "engine": "(built engines)", "engine_name": "Tool and data work on engines that exist: E0 brain, E2 web read, Gmail, Outlook", "unlocks": len(q), "score_unlocked": sum(f["score"] for f in q)})
while todo:
    def gain(e):
        b = built | {e}
        return sum(f["score"] for f in remaining if all(d in b for d in f["depends_on"]))
    # E8 is a policy-gated engine: it waits for the owner's integrity ruling, so it is ranked by gain but never before E3.canvas.
    e = max(todo, key=lambda e: (gain(e), -todo.index(e)))
    built.add(e); todo.remove(e)
    now = [f for f in remaining if all(d in built for d in f["depends_on"])]
    for f in now: f["wave"] = len(waves) + 1
    remaining = [f for f in remaining if f not in now]
    waves.append({"wave": len(waves) + 1, "engine": e, "engine_name": ENGINE[e][0], "unlocks": len(now), "score_unlocked": sum(f["score"] for f in now)})
fdoc = {"version": 1, "built_from": "trunk 9e86d67df (2026-11-29)", "spec": "docs/architect/specs/TASK-UNIVERSE.md", "taxonomy": "evals/task-universe/taxonomy.json",
        "kinds": {"base": "the task as asked", "proactive": "Trainee watches and acts unprompted", "batch": "the task for many items at once",
                  "file": "the deliverable as a kept File", "followthrough": "send + reply tracking + approved follow-ups",
                  "from_image": "input is a photo or screenshot", "provider": "the task on a named ATS, LMS or mail provider"},
        "engines": {e: {"name": v[0], "status": v[1], "code": v[2]} for e, v in ENGINE.items()},
        "waves": waves, "features": F}
open(sys.argv[2], "w").write(json.dumps(fdoc, indent=1, ensure_ascii=False) + "\n")
print(len(F), "features", Counter(f["today"] for f in F), Counter(f["kind"] for f in F), Counter(f["size"] for f in F))
for w in waves: print(w)
