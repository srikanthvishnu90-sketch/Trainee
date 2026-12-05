// Upmore agent-chat edge function — CAREER-ONLY entry handler.
//
// Owner decision 2026-10-15: "Prune the shelved finance half from the
// bundle, re-measure, then deploy" / "yes, or even remove the finance
// portion entirely." The deployed agent-chat artifact therefore contains
// ZERO finance code: this handler's static import graph reaches only the
// career chain (120 access → 130 onboarding → 142 router → 141 doorstep,
// inside 143 containment, through _shared/career_host.js) plus the small
// shared leaves the career path uses (CORS, chat input, thread ownership,
// identity redaction) and the career-only bundle
// (_shared/router_core.career.js, built by
// scripts/build-router-core.py --career-only).
//
// The finance pipeline remains in the repo, shelved behind PRODUCT_MODE in
// agent-chat/handler.ts (pivot mechanics: shelved, not deleted — tag
// finance-final); it is simply not part of this deployed artifact anymore.
//
// Behavior contract: every line below that a career turn can reach is
// copied verbatim from handler.ts (auth, bridge override, profile upsert,
// rate limiting, input parsing, thread ownership, the PRODUCT_MODE career
// branch, the redaction-note prefix). The only handler.ts machinery not
// carried over is the model-cost meter block in the wrapper. Career turns do
// call the model (the brain, drafts, the search judge), so since 2026-10-28
// every turn here leaves an agent_turn_costs row through turnLedger
// (_shared/model_gateway.ts): the calls it made, zero when it made none, or
// "unrecorded" when the sink failed. A missing row is never a zero.

import { canSubmitByHost } from "../_shared/submit_capability.ts"; // R10 owner ruling
import { careerAskCanon } from "../_shared/career_ask_canon.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.117.1";
import { chatSwitches, liveSwitches, readSubmitSettings } from "./chat_switches.ts"; // D-036 release flags (each gate below reads one switch)
import { connectUrlsFor } from "../_shared/connect_link.ts"; // D-037: the send consent link
import { looksLikePendingSecret, redactionNote, redactPending, secretLeadIn } from "../_shared/identity_redact.ts";
import { corsFor } from "./_shared/chat_cors.ts";
import { chatInput, OVER_CAP_REPLY, OverCapText } from "./_shared/chat_input.ts";
import { linkListAsk, overCapRoute, supabaseLinkPending } from "../_shared/career_apply_link.ts";
import { ownerThread, ChatThreadError } from "./_shared/chat_session.ts";
import { CareerAccess, CareerOnboarding, CareerRouter, CareerDoorstep, CareerReply, CareerContainment, CareerBatchApply, CareerJobs, CareerProfile } from "../_shared/router_core.career.js";
import { planCareerTaskIntent, normalizeCareerTaskRequest, createCareerBoardFor, createWorkerBoardProvider, planCareerBatchIntent, planCareerBatchPrepare, normalizeCareerBatchRequest } from "../_shared/career_task_bridge.js";
import { CareerHost } from "../_shared/career_host.js";
import { CareerPool } from "../_shared/career_pool.js";
import { createCareerPersistence, careerRequestHash } from "../_shared/career_persistence.js";
import { alongsideHoldLine, holdUnsent, notConfirmedReply, pauseReply, readControl, reconcile, resumeReply, storeSentReply, unsavedStopReply, workflowReply, type Hold, type StopControl } from "../_shared/career_stop_truth.ts";
import { callModel as callModelUncapped, newMeter, turnLedger, webSearch } from "../_shared/model_gateway.ts";
import { claudeWebProvider, memoryWebCache, recheckPosting, webResearchOn, withWebSearch } from "../_shared/research_web.ts"; // D-060
import { readWorkdayPosting } from "../_shared/workday_posting.ts"; // D-062
import { readApplyFlow } from "../_shared/posting_requirements.ts"; // D-062
import { careerModelConfig } from "./release_model.ts";
// LAUNCH READINESS (2026-10-26): the per-turn model wrapper (no per-person cap since D-046), the per-person turn order, the pool read only when used.
import { spendCap } from "../_shared/career_spend_cap.ts";
import { dropSaidBlockers, finishReply, spendNoteOnce, utcDay } from "../_shared/reply_feel.ts";
import { enterTurnGate, type TurnGate } from "../_shared/career_turn_gate.ts";
import { CONFLICT_CODES, CONFLICT_REPLY, countSend, newTurnEffects, refusedSaveReply, trackTurnEffects } from "../_shared/career_save_replies.ts";
import { poolNeeded } from "./career_pool_need.ts";
import { linkChecker } from "../_shared/link_check.ts";
import { liveBoardReader } from "../_shared/board_verify.ts"; // WO-134 (b)
import { asAsked, fetchAsAsked } from "../_shared/posting_fetch.ts"; // the posting readers' transport: the platform fetch, a redirect it followed kept checkable
import { knowledgeOn } from "../_shared/agent/knowledge/index.ts";
import { fileKindPublisher } from "../_shared/agent/research/file_publisher.ts";
import { modelDerive } from "../_shared/agent/research/derive.ts";
import { RESEARCH_DRAFT_MAX_TOKENS } from "../_shared/agent/research/draft_json.ts";
import { SUPPORT_JUDGE_TIMEOUT_MS, supportJudgeVia } from "../_shared/agent/research/support.ts";
import { replyFlagsMeta } from "../_shared/agent/loop.ts"; // flag-only reply checks saved with the turn (Greptile on #566)
import { withNotRun } from "../_shared/agent/not_run.ts"; // Gap #5: code's not-run lines lead the reply after every rewrite
import { gatewayGroundSearch, memoryGroundCache } from "../_shared/agent/research/ground.ts";
const researchCache = memoryGroundCache();
const webResearchCache = memoryWebCache(); // D-060: per instance, like researchCache
const peopleSearchCache = new Map<string, { at: number; out: AlumniResult }>(); // D-062: per instance, 24 hours (career_alumni_search.ts)
// Review of #589 (DNS rebinding): at startup, can this runtime resolve names (Deno.resolveDns)? Logged once (research_dns_probe);
// when it cannot, the research reader reads nothing (fails closed) instead of fetching without the resolved-address check.
if (researchReplyOn(Deno.env)) void dnsProbe();
import { AGENT_BRAIN_RELEASED, chooseBrain, agentTurn, HISTORY_WINDOW, historyWindow, nonEmptyReply, summaryFor } from "./career_brain.ts";
import { brainMode, draftContinuation, FOLLOWUP_INTENT, questionShaped, pausedToolPolicy, recordCodeDiscussion, researchOverAction, stagedRoute, stagedToolPolicy } from "./career_staged.ts";
import { BOUNDARY_LINE, BOUNDARY_SAID, boundaryOf, correctionOf, hypotheticalOf, plainAnswer } from "../_shared/agent/turn_notes.ts"; // D-061 G1, G6, G8, G9
import { severalAsks } from "../_shared/ask_language.ts"; // D-061 G13
// D-061 G6: a write that moves toward an external effect (a queued or prepared application, a receipt, an email on the rail).
// D-061 G1: an ask to make, change, send or export a document.
const G1_MAKE_ASK = /\b(?:make|build|write|tailor|create|update|edit|change|fix|redo|rewrite|send|give me|generate|export|download|turn|convert|shorten|cut|add|remove|swap|use)\b/i;
// D-061 G10: an ask to write something ("draft a note to ...", "write a short intro message ...").
const G1_WRITE_ASK = /\b(?:draft|write|compose|rewrite|redo)\s+(?:me\s+|up\s+)?(?:a|an|the|my|that|this|short|quick|cold|brief)\b/i;
const G6_EFFECT_WRITE = /apply_jobs|apply_receipts|apply_prepared|apply_prepare|apply_wanted|send_queue|outbox|contact_sends|outlook_sends|card_answer|batch_approv/;
import { turnClock } from "./turn_clock.ts";
let isolateTurns = 0; // D6: turns this isolate has served, so the log can tell a cold start from a warm one
import { CRISIS_INTENT, crisisReply } from "./crisis.ts";
import { backReference, CODE_IN_CHAT_INTENT, CODE_IN_CHAT_REPLY, codeInChat, HELD_REPLY, noteForCodeTurn, refersBack, scrubBackReference } from "../_shared/career_code_in_chat.ts";
import { recordEvent, supabaseEventStore } from "../_shared/agent/timeline.ts";
import { CARD_ANSWER_INTENT, CARD_NEEDS_REPLY_STATUS, cardIntent, cardTurn, cardWaiting, supabaseCardStore } from "../_shared/career_apply_cards.ts";
import { supabaseSendRoutes } from "../_shared/career_apply_send_route.ts";
import { billingTurn, PAY_BY_CHECKOUT, stripeFromEnv, supabaseBillingStore } from "../_shared/career_billing.ts";
import { mockPassNote, mockTurn, supabaseMockStore as supabaseMockStoreUncapped } from "../_shared/career_mock.ts";
import { hiredSourceFromEnv } from "../_shared/career_hired.ts";
import { askNextOpenQuestion, QUESTIONS_INTENT, questionsTurn, supabaseQuestionStore } from "../_shared/career_apply_questions.ts";
import { applicationsTurn, supabaseApplications } from "../_shared/career_apply_status.ts";
import { handoffTurn, supabaseHandoffStore } from "../_shared/career_apply_handoff.ts";
import { emailStatusAsk, outreachStatusTurn } from "../_shared/career_send_rail.ts"; // "where are my emails"
import { standingTurn, supabaseStanding } from "../_shared/career_standing.ts";
// FEATURE 14: receipts
import { receiptTurn, supabaseReceipts } from "../_shared/career_apply_receipt_read.ts";
import { chatScreenFacts } from "../_shared/career_apply_gate.ts";
import { screenAnswerTurn, screenMeta, screenTapTurn, TAP_INTENT, TAP_STALE_REPLY } from "../_shared/career_apply_screen_answer.ts";
import { namedCanon } from "../_shared/career_named_canon.ts"; // R13 messy intent
import { APPLY_QUEUE_INTENT, applyManyAsk, applyTurn, EMPLOYER_ANSWER_INTENT, EMPLOYER_ASK_INTENT, employerAnswerTurn, paceReader, paceTurn, supabaseEmployerAskStore } from "../_shared/career_apply_chat.ts";
import { confirmNotRecordedReply, correctionNotRecordedReply, type EvidenceResult, evidenceEntryCorrections, evidenceResumeConfirmation, heldEvents, heldReply, resumeConfirmationContext } from "../_shared/career_router_evidence.ts";
// FEATURE 9: account memory (stated-fact provenance, standing needs on the router path).
import { accountMemoryAfterTurn, accountMemoryOn, statedFactsBefore } from "../_shared/career_account_memory.ts";
import { entryCorrectionFacts, freshStatedFacts, reopenContradicted, reopenedLine } from "../_shared/career_stated_answers.ts";
import { cloudTurn, supabaseCloudOptinStore } from "../_shared/career_cloud_optin.ts";
import { CLOUD_CARD_INTENT, cloudCardYesTurn, personCloudCardStore } from "../_shared/career_cloud_card_chat.ts";
import { boardFetchFeed, supabasePostingsDb, searchWords } from "../_shared/career_ingest.ts"; // FEATURE E2E: boardFetchFeed
import { supabaseAlertStore } from "../_shared/career_alert_store.ts";
import { syncWatchAlerts } from "../_shared/career_watch_alerts.ts";
import { supabaseWantStore } from "../_shared/career_apply_want.ts";
import { feature1Deps, resumeOnFileReader } from "../_shared/career_apply_from_chat.ts"; // FEATURE 1; FEATURE 16: resumeOnFileReader
import { cancelTurn, prepareAfterAnswers, reprepareQueued, withPending } from "../_shared/career_hosted_prepare.ts"; // FEATURE 17
import { supabaseUndoStore, undoTurn } from "../_shared/career_undo.ts"; // C21/C22: "undo" / "cancel that"
import { statusAsk } from "../_shared/career_apply_status.ts"; // FEATURE 17
import { supabaseMemoryStore } from "../_shared/agent/memory.ts";
import { codePending, readSituation } from "../_shared/career_situation.ts";
import { statusRecordsFrom } from "../_shared/career_capabilities.ts";
import { edgeRenderer, supabasePersonaStore, supabaseResumeStore } from "../_shared/career_tailor.ts";
import { holdsCardApproval, noApplyAsk, parseCheckWords, RESUME_CLARIFY_INTENT, resumeTaskTurn } from "../_shared/career_resume_task.ts"; // R10 WO-A/B
import { supabaseMailStore } from "../_shared/career_mail_store.ts";
import { CONFIRM_INTENT, confirmWhichTurn, supabaseConfirmStore } from "../_shared/career_apply_confirm.ts";
import { EMAIL_INTENT, emailTurn, supabaseEmailStore, supabaseResumes } from "../_shared/career_apply_email.ts";
import { CAREER_SEND_SCOPE, careerTokenFor, sendMail } from "../_shared/career_mail_gmail.ts";
import { supabaseDigestStore, supabaseInterviewStore } from "../_shared/career_brief_store.ts";
import { draftFor, outreachTurn, PAUSED_APPROVE_REPLY, pausedOutreachStore, supabaseOutreachStore } from "../_shared/career_outreach.ts";
import { queueApprovedOutreach, sendRailOn } from "../_shared/career_send_rail.ts"; // MASS NETWORKING M1
import { contactsByName, contactTurn, lastReplyRow, outreachSignature } from "../_shared/career_contact_turn.ts"; // R10 contact outreach wiring
import { supabaseContactStore } from "../_shared/career_contact_pipeline.ts";
import { supabaseSendLimits } from "../_shared/career_contact_send.ts";
import { sendProviders } from "../_shared/mail_providers.ts";
import { repliesTurn, supabaseRepliesStore } from "../_shared/career_outreach_replies.ts"; // MASS NETWORKING M5
import { dohMx, hunterVerifier, supabaseCheckCache } from "../_shared/career_contacts.ts";
import { GMAIL_SEND_SCOPE } from "../_shared/career_outreach_gmail.ts";
import { connectUrl, missingIntegration } from "../_shared/agent/integrations.ts";
// D-062: Gmail read and send, the tracker, public people search (agent/capability_tools.ts).
import { capabilityTools } from "../_shared/agent/capability_tools.ts";
import { supabaseCapabilityStores } from "../_shared/career_capability_stores.ts";
import { type AlumniResult, enforcePeopleReply } from "../_shared/career_alumni_search.ts";
import { inboxReader, sentFinder } from "../_shared/career_mail_reply.ts";
import { accountToken, googleAccounts, ownSendToken } from "../_shared/career_google_accounts.ts"; // D-062: several Google accounts
import { CAREER_READ_SCOPE as GMAIL_READONLY } from "../_shared/career_mail_gmail.ts";
import { documentsOf, materializeArtifacts } from "../_shared/channel_artifacts.ts";
import { scoredN } from "../_shared/career_search.ts";
import { placeFor, placeSpread, planSearchAsk } from "../_shared/search_ask_min.ts"; // WO-134 (a)
import { askFor, isJudgePromptAsk, judgePromptTurn, searchJudgeTurn, searchReplyParts, supabaseJudgeCache, supabaseSearchSources } from "../_shared/career_search_judge.ts"; // FEATURE 5
import { blockerAsk, METRO, widenedAsk } from "../_shared/search_widen.ts"; // R10 WO-C
// R10 WO-D: router outcomes that are not an answer to the message (its catch-alls and the company-intel fallback that sent the
// graduation-window template on production): at a limit these are replaced by the held reply.
const NOT_AN_ANSWER_AT_LIMIT = new Set(["unclaimed", "career_catchall", "career_fallback", "company_intel", "honest_unavailable"]);
const NO_APPLY = /\b(?:don'?t|do not|never|not)\s+(?:\w+\s+){0,2}?apply/i; // R10: "Don't apply yet", "do not apply to anything"
import { wantOf } from "../_shared/search_shortlist.ts"; // R10 WO-C
import { readPersonZone } from "../_shared/person_zone.ts"; // R10 WO-C/WO-D
import { HELD_INTENT, heldReply as limitHeldReply, isResume, type LimitStop, resumedTask, retryAtOf, stopOfError } from "../_shared/limit_stop.ts"; // R10 WO-D
import { offerChatTurn } from "../_shared/career_offer_chat.ts"; // FEATURE 12
import { activityAsk, activityTurn, supabaseActivity } from "../_shared/career_activity.ts"; // REQS DOC 1: Q21, Q249, Q34
import { redoAsk, redoTurn } from "../_shared/career_redo.ts"; // REQS DOC 1: Q83, Q196
import { confirmMailAsk, connectorAsk, connectorChatTurn, connectorFailure } from "../_shared/connectors.ts"; // Task 3 (FEATURE GV's disconnect included)
import { networkingTurn, siteRefusedTurn, supabaseReferralPostings } from "../_shared/career_networking.ts"; // FEATURE 10
import { applyAndReachOf, compoundOutreachAgain, tailorAndApplyOf } from "../_shared/career_compound_ask.ts"; // R9-G
import { plannerOn, plannerTurn, type PlannerTurn } from "./career_planner.ts"; // TASK PLANNER
import { careerTools } from "../_shared/agent/career_tools.ts"; // TASK PLANNER: track_application, remember_instruction
import { CAREER_READ_SCOPE as PEOPLE_READ_SCOPE, supabasePeopleDeps } from "../_shared/career_people.ts"; // D-033
import { CareerWriting } from "../_shared/router_core.career.js"; // FEATURE 4
import { rewriteOn, tailorRewriteTurn } from "../_shared/career_tailor_rewrite.ts"; // FEATURE 4
import { supabaseNewestUpload, supabaseOwnDocx } from "../_shared/career_resume_design.ts"; // RELEASE 9; RELEASE 10: the newest upload, for the format rater
import { supabaseVersionLog } from "../_shared/career_resume_outcomes.ts"; // RELEASE 9
// FEATURE 8: inbox check and follow-ups that can be sent.
import { careerGrant, followupTurn, gmailReadGrant, gmailReadNow, mailNow, supabaseFollowupStores } from "../_shared/career_inbox_followups.ts";
import { gmailSender } from "../_shared/career_outreach_gmail.ts";
import { fileUploadFor, isUploadedResumeText } from "../_shared/channel_resume_upload.ts"; // FEATURE 16
import { replacedResumeLines, replacedResumeStops } from "../_shared/career_resume_replace.ts"; // ONBOARDING ROUND 4
import { staleFactChanges, staleFactLines, stopStaleFacts, untoldFactStopLine, untoldFactStops } from "../_shared/career_apply_stale_facts.ts"; // D-075
import { outlookAsk, outlookChatTurn } from "../_shared/outlook_connector.ts"; // M4: Outlook
import { shapeForTurn } from "../_shared/channel_shape.ts"; // REPLY SHAPE
import { applyHereTurn } from "../_shared/apply_here.ts"; // APPLY HERE: a pasted link or "apply to this" -> one line + one Apply button
import { supabaseFileStore } from "../trainee-file/store.ts";
import { createFileService, personFacingError, supabaseFileKindStore } from "../_shared/file_service.ts"; // FILE KINDS
import { supabaseFamilyMaker } from "../_shared/file_family_make_supabase.ts"; // D-072 (files reachable)
import { supabaseMaterialWriter, withLetterVersions, writeTurnMaterials } from "../_shared/career_material_writer.ts"; // D-072 (files writers)
import { supabaseSearchPlanWriter, writeSearchPlan } from "../_shared/career_search_plan_writer.ts"; // D-072 (files writers)
import { supabasePathStore } from "../_shared/career_path_comparisons.ts"; // D-072 (files writers)
import { researchBriefOn, researchReplyOn } from "../_shared/research_reply.ts"; // R9-C
import { dnsProbe } from "../_shared/research_dns.ts";
import { researchSearchFor } from "../_shared/research_free_sources.ts";
import { prepFileTurn } from "./career_prep_file.ts"; // BETA C03: the interview prep File
import { guardFileClaim } from "../_shared/file_claim_guard.ts"; // SLOP-1: a File named as made needs one made this turn
import { factsForTurn, replyWriterOn, rewrites, writable, writeReply, writerChannel } from "../_shared/career_reply_writer.ts"; // V1 TEXTING VOICE
import { correctedAsk } from "../_shared/search_correction.ts"; // SPEC 2.3
import { applyReadiness } from "../_shared/apply_readiness.ts"; // SPEC 2.2
import { writeReadinessAsk } from "../_shared/readiness_ask.ts";
import { summaryFacts } from "../_shared/apply_status_summary.ts"; // SPEC 6.5
import { resultsFile, whatOf } from "../_shared/role_results.ts"; // ROLE + PAY RESULTS PAGE
import { supabaseAccountStamp, supabaseConfirmedFacts, supabaseJobStore, type JobDeps } from "../_shared/telegram_jobs.ts";
import { APPLY_ALL_INTENT, type ApplyAllOffer, applyAllYesTurn, isApplyAllYes, isConditionalYes, liveOfferRow, readOffer, shadowedOfferRow, supabaseStoppedAt } from "../_shared/apply_all_yes.ts"; // apply all by yes
import { applyAllYesOn, releaseFlagOn } from "./release_config.ts";
import { supabaseTapStore } from "../_shared/channel_card_tap.ts";
import { feedUrlsFor } from "../_shared/file_link.ts";
import { fileCard, fileCardOn, rolesCardSource } from "../_shared/file_card.ts"; // SPEC C.2 / D-049: the chat File card
import { vaultRefreshWrite } from "../_shared/oauth_vault_refresh.ts";
import { reminderTurn, supabaseReminderStore } from "../_shared/career_reminders.ts"; // REQS DOC 2: reminders
import { overviewTurn } from "../_shared/career_overview.ts"; // REQS DOC 2: "any update?", "what's waiting on me?"
import { supabaseBatchFile, supabaseReviewLinks } from "../_shared/application_review_links.ts"; // WO-G: the review File of each application on a card

// WO-033: whether the person's career Google grant carries a scope (gmail.send for outreach). Read failures say "no".
// D-072 (files writers): after the person's watch changed, their search plan carries the watch as it is now saved (a new version only
// when it differs). Never fails the turn.
async function searchPlanAfterWatch(admin: any, userId: string): Promise<void> {
  try {
    const row = await supabaseAlertStore(admin).get(userId);
    await writeSearchPlan(supabaseSearchPlanWriter(admin), userId, { watch: row, now: Date.now() });
  } catch (e) { console.error("search plan: watch not written:", (e as Error)?.message ?? e); }
}
async function careerGrantHas(admin: any, userId: string, scope: string): Promise<boolean> {
  const { data, error } = await admin.from("user_oauth_connections").select("scopes").eq("user_id", userId).eq("provider", "google_career").maybeSingle();
  if (error || !data) return false;
  const scopes = Array.isArray(data.scopes) ? data.scopes : String(data.scopes ?? "").split(/[\s,]+/);
  return scopes.includes(scope);
}

// WO-106 (F5): the reply to a batch ask the router would have "handed to the browser worker": what happened, nothing more.
// LAUNCH READINESS (2026-10-26): what a person reads when their turn could not be saved, in plain words. A conflict (a
// second message, or an erase, changed the conversation while this one was answered) saves nothing; an unconfirmed save
// may or may not have landed. Anything that goes to an employer or a contact still needs their approval of exactly it.
export { CONFLICT_REPLY, refusedSaveReply };

// R10 WO-H, spec F.2 (d): the specific blocker when company research is asked for while research is switched off on this service.
export const RESEARCH_OFF_REPLY = "I can't do that company research here yet: research with checked sources is switched off on this service, so I won't give you facts from memory. Nothing was applied for and no one was contacted.";
export const UNSAVED_REPLY = "I couldn't confirm this reply was saved because saving it to your account failed. Send your message again; nothing goes to an employer or a contact until you approve exactly what is sent.";
// MASS APPLY END TO END (2026-11-04): the batch stack's executor is not deployed (CAREER_BATCH_EXECUTOR, D-037), so its ask is
// not started, said plainly; the reply names the ask that does run on the deployed path (the queue, server preparation, the
// card, the person's yes to its exact payload, the cloud submitter: D-041), in the person's own words where it can. The old
// text sent people to the browser extension, which is no longer the only way an application is prepared or sent.
export const BATCH_NOT_STARTED_REPLY = "I can't start that batch because open-ended batches aren't available yet, so nothing was searched, prepared or sent. What does run: say \"apply to the top <number> <role> jobs in <city>\", or pick from a list I showed (\"apply to all of them\", \"apply to 1 and 3\"), and I put those postings on your apply list; each one is prepared, shown to you exactly as it would be sent, and goes to the employer only after your yes to that card.";
// The same, with the ask that runs written from theirs ("apply to 15 software engineering intern roles" -> "apply to the top
// 15 software engineering intern roles"), offered only when the deployed parser takes it as a search.
// MASS APPLY STATE (review of #496): the receipts the database wrote when each application finished (career_apply_receipts),
// for the ledger's proof and send time: "submitted with the receipt on record" only with one, and "sent today" only by its
// click or finish time, never by a row's updated_at. null when the read fails (said, never guessed).
export async function readLedgerReceipts(admin: { from(t: string): any }, userId: string): Promise<{ application_id: string; reached_employer: string; clicked_at: string | null; finished_at: string; confirmation_id: string | null }[] | null> {
  try {
    const r = await admin.from("career_apply_receipts").select("application_id,reached_employer,clicked_at,finished_at,confirmation_id").eq("user_id", userId).order("finished_at", { ascending: false }).limit(500);
    return r?.error || !Array.isArray(r?.data) ? null : r.data;
  } catch { return null; }
}
export function batchNotStartedReply(message: string): string {
  const m = /^\s*(?:please\s+|can you\s+|could you\s+)?apply\s+(?:me\s+)?(?:to|for)\s+(\d{1,3})\s+(.{3,120}?)\s*[.!]*\s*$/i.exec(String(message ?? ""));
  const said = m ? `apply to the top ${m[1]} ${m[2].trim()}` : null;
  const ask = said ? applyManyAsk(said) : null;
  if (!said || !ask || ask.kind !== "first" || !ask.what) return BATCH_NOT_STARTED_REPLY;
  return `I can't start that batch because open-ended batches aren't available yet, so nothing was searched, prepared or sent. What does run: say "${said}" and I search the postings on file and put the best fits on your apply list; each one is prepared, shown to you exactly as it would be sent, and goes to the employer only after your yes to that card.`;
}
const MAX_MESSAGE_LEN = 4000; // M2: cap input size (same cap as handler.ts)

type TurnCtx = { note: string | null; user: string | null; thread: string | null };
// Host routes and task/batch planners share this existing JSON reply boundary.
type CareerTurnResult = {
  intent: string; reply: string; handler?: string | null; resultStatus?: string;
  contained?: boolean; capabilities?: unknown; action?: unknown;
  result?: Record<string, unknown>; task?: unknown; batch?: unknown;
  // WO-038: the reply as separate messages (an outreach batch), each delivered whole; `reply` stays the joined text.
  parts?: string[];
};

export async function handleChat(req: Request): Promise<Response> {
  const ctx: TurnCtx = { note: null, user: null, thread: null };
  const res = await handleChatInner(req, ctx);
  if (!ctx.note || res.status !== 200) return res;
  try {
    const body = await res.clone().json();
    if (!body || typeof body.reply !== "string") return res;
    body.reply = `${ctx.note} ${body.reply}`;
    const headers = new Headers(res.headers); headers.delete("content-length");
    return new Response(JSON.stringify(body), { status: 200, headers });
  } catch { return res; }
}

async function handleChatInner(req: Request, flowCtx: TurnCtx): Promise<Response> {
  const cors = corsFor(req);
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const authHeader = req.headers.get("Authorization") ?? "";
    const authM = authHeader.match(/^Bearer\s+(.+)$/i);
    if (!authM) return json(cors, { error: "unauthorized" }, 401);
    // Read the body once up front: the bridge override below needs as_user_id
    // and the main flow needs thread_id/message/images.
    const body = await req.json().catch(() => ({}));

    // Service-role path (texting channel, WO-013b-2): when the bearer token is
    // EXACTLY the service_role key, our own backend (trainee-inbound) runs the
    // turn as the person a texting contact belongs to via `as_user_id`. The
    // normal user-JWT path below is completely unchanged.
    // The key itself is never logged.
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const isBridgeCall = serviceKey !== "" && authM[1] === serviceKey;
    const UUID_RX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    let bridgeUserId: string | null = null;
    if (isBridgeCall) {
      const raw = typeof body.as_user_id === "string" ? body.as_user_id : "";
      if (!UUID_RX.test(raw)) return json(cors, { error: "as_user_id must be a valid UUID" }, 400);
      bridgeUserId = raw;
    }

    // The gateway already verified the JWT signature (verify_jwt=true). Extract
    // the user token and pass it EXPLICITLY: auth.getUser() with no argument
    // reads the client session, which does not exist in an edge function, so it
    // would always return null and every signed-in user would get a 401.
    let supabase: any;
    let user: { id: string; email?: string | null };
    if (bridgeUserId) {
      // Bridge path: service_role client (bypasses RLS); every query below is
      // still explicitly scoped with .eq("user_id", user.id).
      supabase = createClient(Deno.env.get("SUPABASE_URL")!, serviceKey);
      user = { id: bridgeUserId };
    } else {
      supabase = createClient(
        Deno.env.get("SUPABASE_URL")!,
        Deno.env.get("SUPABASE_ANON_KEY")!,
        { global: { headers: { Authorization: authHeader } } }
      );
      const { data: { user: u } } = await supabase.auth.getUser(authM[1]);
      if (!u) return json(cors, { error: "unauthorized" }, 401);
      user = u;
    }

    // The rate limiter FKs to profiles — make sure a profile row exists first
    // (the app upserts on sign-in, but API/test callers may not). Without this
    // a missing profile would make the RPC error and look like rate limiting.
    const profileWrite = await supabase.from("profiles").upsert({ id: user.id }, { onConflict: "id" });
    if (profileWrite.error) throw new Error("Account profile unavailable.");

    // Rate limiting: 60 chat requests per fixed 60-minute window per user,
    // enforced on EVERY request (deterministic capabilities included) via
    // the agent_rl_bump RPC — atomic row-locked increment so concurrent
    // requests can't double-spend. A false return is a real 429 (with
    // Retry-After); an RPC *error* is a 500, never a fake "slow down".
    // Bridge path: the hardened agent_rl_bump derives the user from
    // auth.uid(), which is null for service_role callers, so it would always
    // 429. agent_rl_bump_as takes the user explicitly and is executable ONLY
    // by service_role (our own backend) — same window math, same limit.
    const rlFn = bridgeUserId ? "agent_rl_bump_as" : "agent_rl_bump";
    const RATE_LIMIT = 60;
    const { data: rlOk, error: rlErr } = await supabase.rpc(rlFn, { p_user: user.id, p_limit: RATE_LIMIT });
    if (rlErr) {
      console.error("agent_rl_bump failed:", rlErr.message);
      return json(cors, { error: "internal" }, 500);
    }
    if (!rlOk) {
      return new Response(
        JSON.stringify({ error: "rate_limited", message: "Slow down a little — try again in a bit." }),
        { status: 429, headers: { ...cors, "content-type": "application/json", "Retry-After": "3600" } }
      );
    }

    const { thread_id, message: rawMessage, images } = body as { thread_id?: unknown; message?: unknown; images?: unknown };
    // A refused save must say what the turn already did (_shared/career_save_replies.ts): the service client records
    // the turn's writes, the database's answer to a card yes, and each send, from the turn gate to the commit.
    const turnEffects = newTurnEffects();
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { global: { fetch: trackTurnEffects(turnEffects) } });
    // WO-100: the person's situation (every task in flight, the next steps, what Trainee can do), read once per turn,
    // before anything answers; a source that fails is named in it, never guessed. A code an employer emailed them, while
    // waiting, is removed from this text like a labeled one.
    const situation = await readSituation(admin, user.id, Date.now()).catch((e) => { console.error("situation:", e?.message ?? e); return null; });
    // Text, photos, or both (a photo alone is a message: spec 16 item 12).
    // 2026-11-17: past the cap only an apply ask made of known posting links (career_apply_link.ts linkListAsk), and only
    // while the link read is on; such a turn is code's alone (every model call below refuses it: OverCapText).
    const input = chatInput(rawMessage, images, MAX_MESSAGE_LEN, { codePending: codePending(situation),
      ...(Deno.env.get("CAREER_APPLY_LINK") === "off" ? {} : { overCapOk: (t: string) => linkListAsk(t, { crisis: crisisReply }) }) });
    if (!input.ok) return json(cors, { error: input.error }, 400);
    let { message, userContent } = input;
    const { imageBlocks } = input;
    flowCtx.note = redactionNote(input.redacted);
    let removedNow = [...input.redacted];
    // Card or bank details in chat (battery 2026-10-30): removed above, never stored; the person is told where paying goes.
    if (flowCtx.note && input.redacted.some((r: string) => r === "card" || r === "account")) flowCtx.note = `${flowCtx.note} ${PAY_BY_CHECKOUT}`;
    // The safety reply's 400-character limit counts what the person typed, not the longer text with its removal markers.
    const originalLen = typeof rawMessage === "string" ? rawMessage.trim().length : 0;
    // The thread's title is the first 60 characters of the first message (chat_session.ts ownerThread), and the request hash
    // digests the text: a code-shaped token next to a code word is removed BEFORE both ("The Workday portal sent me 739201"
    // must not become a thread title). The same call runs again below, after the split-secret step, on the redacted text.
    // A resume file's own text (its hash is an upload this person made) is not checked for code words: see isUploadedResumeText.
    const fileText = await isUploadedResumeText(admin, user?.id, userContent);
    if (!fileText) {
      const early = codeInChat(message, { userContent, removed: removedNow, codePending: codePending(situation), originalLength: originalLen, hold: !thread_id });
      // What the early pass removed is recorded too: while a code is pending the later pass finds nothing new and returns null,
      // so a removal made only here would otherwise be missing from removedNow and the reply's note (Greptile on #583).
      if (early) {
        message = early.text; userContent = early.userContent;
        removedNow = [...new Set([...removedNow, ...early.removed])];
        flowCtx.note = redactionNote(removedNow);
        if (flowCtx.note && removedNow.some((r: string) => r === "card" || r === "account")) flowCtx.note = `${flowCtx.note} ${PAY_BY_CHECKOUT}`;
      }
    }
    // L4: thread_id must be a string when provided (non-string truthy values
    // would otherwise cause a DB error → noisy 500).
    if (thread_id !== undefined && thread_id !== null && typeof thread_id !== "string")
      return json(cors, { error: "thread_id must be a string" }, 400);

    const turnKey = body.turn_key == null ? crypto.randomUUID() : body.turn_key;
    if (typeof turnKey !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(turnKey)) return json(cors, { error: "invalid_turn_key" }, 400);

    // Scope both JWT and service-role bridge histories to the verified owner.
    let tid: string;
    try { tid = await ownerThread(supabase, user.id, thread_id, message); }
    catch (error) {
      if (error instanceof ChatThreadError) return json(cors, { error: error.code }, error.status);
      throw error;
    }
    flowCtx.user = user.id; flowCtx.thread = tid;
    // The person's newest messages BEFORE this turn, in one read (ADVERSARIAL ROUND 2, and SLOP-5). The user-row lookup is
    // role-filtered, so assistant-only rows (proactive messages, apply cards) never hide them. On a retry of a turn that already
    // committed (same turn_key), this turn's own assistant row is found by its career_turn_key wherever it sits, even under later
    // notices, and the lookup reads the user rows before it, skipping this turn's own redacted user row: the redaction and the
    // request hash match the first attempt and the stored reply replays (reviews and Greptile on #565; review of #925).
    // One read, so the user rows and this turn's own reply come from the same snapshot (a commit cannot land between two reads).
    // turnKey is validated as [A-Za-z0-9_-] above, so it is safe inside the or() filter. 50 rows: a retry still finds its own
    // turn after many later turns (Greptile on #565). Unreadable: this message is read alone, as before; a turn never fails on it.
    let recentUser: string[] = [];
    let prevUserRow: { id: number | string; content: string } | null = null;
    if (thread_id) {
      try {
        const prev = await admin.from("agent_messages").select("id, role, content").eq("thread_id", tid)
          .or(`role.eq.user,meta->>career_turn_key.eq.${turnKey}`).order("id", { ascending: false }).limit(50);
        if (prev.error) console.error("previous messages unreadable:", prev.error.message);
        const rows = (prev.data ?? []) as { id: number | string; role: string; content: unknown }[];
        const ownAt = rows.findIndex((r) => r.role === "assistant");
        const users = (ownAt >= 0 ? rows.slice(ownAt + 1) : rows).filter((r) => r.role === "user").slice(ownAt >= 0 ? 1 : 0);
        // SLOP-5: the last three (the burst career_brain.ts reads), oldest first, as stored (already free of secrets): a secret split over a burst is removed from
        // this message (career_code_in_chat.ts), and a burst that continues "make up some numbers" saves no fact (142 fabricationCue).
        recentUser = users.slice(0, 3).map((r) => String(r.content ?? "")).reverse();
        if (users[0]) prevUserRow = { id: users[0].id, content: String(users[0].content ?? "") };
      } catch (e) { console.error("previous messages unreadable:", (e as Error)?.message ?? e); }
    }
    // ADVERSARIAL ROUND 2 (2026-10-30): the second half of a split secret. When this thread's previous message ended on a
    // password or code label ("my workday password is"), this message's lone value is that secret: removed before anything
    // stores it or a model reads it, and the person is told (identity_redact.ts secretLeadIn / redactPending).
    if (prevUserRow && !imageBlocks.length && (looksLikePendingSecret(message, "password") || looksLikePendingSecret(message, "code"))) {
      const lead = secretLeadIn(prevUserRow.content);
      const red = lead ? redactPending(message, lead) : null;
      if (red) {
        message = red.text; userContent = red.text;
        removedNow = [...new Set([...removedNow, ...red.removed])];
        flowCtx.note = redactionNote(removedNow);
      }
    }
    // SLOP-5 (review of #925, item 7): "Bluebird77!" then "thats my gmail password". The earlier message was a password: it is
    // removed from that stored row and from any reply after it that repeats it, before this turn reads its history (the brain's
    // history is read from the rows below, after this), and the person is told to change it. A retry finds the row already
    // cleared and answers the same way.
    let secretBackRef = false;
    if (prevUserRow && refersBack(message)) {
      const token = backReference(message, prevUserRow.content);
      if (token) {
        const n = await scrubBackReference(admin, { threadId: tid, rowId: prevUserRow.id, token }).catch((e) => { console.error("back-reference:", e?.message ?? e); return 0; });
        if (n) {
          recentUser = recentUser.map((t) => t === prevUserRow!.content ? "[password removed]" : t);
          await recordEvent(supabaseEventStore(admin), { user_id: user.id, kind: "note", subject: "secret_removed", detail: { what: "password", rows: n, said_after: true }, source: "chat" });
          secretBackRef = true;
        }
      } else if (/^\[(?:password|code) removed\]$|^\[possible password held\]$/.test(prevUserRow.content.trim())) secretBackRef = true;
      if (secretBackRef) { removedNow = [...new Set([...removedNow, "password" as const])]; flowCtx.note = redactionNote(removedNow); }
    }
    // ONE-TIME CODES AND PASSWORDS IN CHAT (_shared/career_code_in_chat.ts; offline registry A23): a code or password the person
    // shared is answered below by code's fixed safety text (codeChatText), and a code-shaped token still next to a code word
    // ("Workday sent me 739201") is removed here like a labeled one, before anything stores the text or a model reads it.
    const codeShared = fileText ? null : codeInChat(message, { userContent, removed: removedNow, codePending: codePending(situation), originalLength: originalLen, recent: recentUser });
    if (codeShared) {
      message = codeShared.text; userContent = codeShared.userContent;
      removedNow = [...new Set([...removedNow, ...codeShared.removed])];
      flowCtx.note = redactionNote(removedNow);
      if (flowCtx.note && removedNow.some((r: string) => r === "card" || r === "account")) flowCtx.note = `${flowCtx.note} ${PAY_BY_CHECKOUT}`;
      // A held token is asked about (HELD_REPLY), not reported as a password removed.
      if (codeShared.held && removedNow.every((r) => r === "password")) flowCtx.note = null;
    }
    // The request hash digests the text after EVERY redaction pass (early code-in-chat, the split-secret step, code-in-chat):
    // the turn receipt keeps it, and a hash of a bare 6-digit code is recoverable by trying its million values (Greptile, #564).
    const hashedMessage = message;

    // GO-LIVE FLIP (2026-10-13, owner ruling: "the career version is the
    // final switch" — the money version is gone from live). Career is the
    // product served here. Career turns run the bundled chain in harness
    // order (120 access → 130 onboarding → 142 router → 141 doorstep)
    // inside 143 containment, through _shared/career_host.js — the same
    // dispatch the gauntlet grades (tests/career-http-host.test.cjs).
    // Per-thread career state rides agent_flow_state.state under the
    // "career" key, mirroring the flow router's own use of that table.
    // J8 + J9 (LOOP ACCEPTANCE): module 155's drive stage takes its
    // board adapter from ctx.batchDeps.boardFor, which the host
    // supplies from this composition root. Resolution lives in
    // career_task_bridge: createCareerBoardFor validates a provider's
    // boards against module 149's contract and converts every failure
    // mode to null — the named BOARD_NOT_WIRED stop; no board is ever
    // faked.
    // J9 installs the real provider at this call site:
    // createWorkerBoardProvider, bound to THIS request's authenticated
    // user, gated on the worker's env (UPMORE_CAREER_WORKER_URL +
    // UPMORE_CAREER_WORKER_SECRET). Behind it, the owned browser
    // worker's board service (workers/career-browser/board-service.cjs)
    // vends live module-150 board sessions. The provider needs a
    // SYNCHRONOUS transport — the drive stack (155/149/150) is
    // synchronous end to end — and this Edge runtime has none today
    // (Node composition roots inject workers/career-browser/
    // board-transport.cjs), so the factory resolves null here with or
    // without env present: the seam stays wired, the stop stays
    // honest, and no WIRED claim is made for a path that cannot vend.
    // J10 (the deployed-runtime transport, design of record in the
    // loop joins doc): the batch loop does not wait for a synchronous
    // transport in this runtime — it DELEGATES. When the worker env
    // is present, the host is built with delegateBatch and the router
    // seam hands each batch ask to the owned browser worker as a
    // committed career_batch_intent/v1 (prepare -> the worker runs
    // module 155 in its own process -> the prepared run reads back
    // through the structured career_batch status request -> the yes
    // commits an approve intent -> the worker executes). No browser
    // effect happens in a chat turn; the in-turn provider above is
    // unchanged (still null-resolving here), so the single-application
    // doorstep paths keep their exact J8/J9 behavior.
    const workerUrl = Deno.env.get("UPMORE_CAREER_WORKER_URL") ?? "";
    const workerSecret = Deno.env.get("UPMORE_CAREER_WORKER_SECRET") ?? "";
    const boardFor = createCareerBoardFor(createWorkerBoardProvider({ workerUrl, secret: workerSecret, userId: user.id }));
    const delegateBatch = workerUrl !== "" && workerSecret !== "";
    // WO-106 (F5): set only where a batch executor runs and drains career_batch_intent; unset, a batch ask is never "handed".
    const batchExecutorLive = chatSwitches(Deno.env).batchExecutor;
    const host = CareerHost.createCareerHost({ CareerAccess, CareerOnboarding, CareerRouter, CareerDoorstep, CareerReply, CareerContainment, boardFor, delegateBatch });
    let careerTask;
    try { careerTask = normalizeCareerTaskRequest(body.career_task); }
    catch (_) { return json(cors, { error: "invalid_career_task", action: null, turn_key: turnKey }, 400); }
    let careerBatch;
    try { careerBatch = normalizeCareerBatchRequest(body.career_batch); }
    catch (_) { return json(cors, { error: "invalid_career_batch", action: null, turn_key: turnKey }, 400); }
    const requestHash = await careerRequestHash(hashedMessage, imageBlocks, careerTask ?? (careerBatch ? { batch: careerBatch } : null));
    // Architect ruling (2026-11-17, ag/ma-09): a text over the cap (only a pasted list of posting links gets here) goes
    // straight to the link turn (overCapLinks, applyTurn below); every other code route reads OVER_CAP_ROUTE_TEXT, so none
    // runs its patterns over up to 64,000 characters. Crisis words beside the links are the message instead (overCapRoute).
    const overCapTurn = input.overCap === true ? overCapRoute(message, { crisis: crisisReply }) : null;
    const overCapLinks = overCapTurn?.links ?? null;
    if (overCapTurn) message = overCapTurn.route;
    // fix/r9-apply-completion (after the request hash, which digests what was typed): an apply or job-search ask as people text it (filler, emoji, a typo, Spanish, romanized Hindi,
    // "can you apply me to ...?") is routed by its plain English reading (career_ask_canon.ts), so the apply turn and the
    // router's search read it as they read the plain ask. Only the routing reads it: the stored message is what was typed,
    // and the brain is given the person's own words (typedMessage).
    const typedMessage = message;
    message = careerAskCanon(message) ?? message;
    // R13 messy intent: named roles typed messy ("aply to the da rols at lumen n the da role at stripe") route as the plain ask;
    // the apply turn is given what was typed and says its reading back first (career_messy_ask.ts namedCanon).
    message = namedCanon(message) ?? message;
    const persistence = createCareerPersistence(admin);
    // POOL LOADER (Lane E, Feature Depth Program v2 — closes the gap
    // diagnosed in the Lane D operator checklist §8): ctx.postings is
    // the discovery pool, a per-turn host input. Until this wiring
    // the handler never passed it, so the host defaulted the pool to
    // [] for every user on every turn and discovery answered its
    // honest-empty reply forever ("today it holds no roles at all")
    // while career_kb_postings held 21,688 real postings one read
    // away. The loader (_shared/career_pool.js) reads the KB through
    // this request's service-role client — bounded, recency-ordered,
    // mapped to the corpus shape 142 consumes, every posting
    // carrying its snapshot fetched_on (the KB is an Oct 2026
    // snapshot, not a live feed; freshness of content is the watcher
    // lane's remainder, never implied here). The loader never
    // throws: a failed read degrades to the empty pool and the
    // product's designed honest-empty reply — never a crashed turn,
    // never an invented role. The worker's postingsFor reads through
    // the same loader, so the two pools cannot disagree.
    // Every model call this turn makes goes through one wrapper (_shared/career_spend_cap.ts). D-046: there is no per-person
    // cap; the wrapper only remembers a refusal by the GLOBAL budget (the gateway's reservation) so the reply says so. The
    // name callModel is shadowed here on purpose, so every call site below is seen by that one wrapper.
    const spend = spendCap({ call: callModelUncapped, env: Deno.env });
    // R10 WO-D: the first real limit a model call met this turn (the global budget, its pause or window, the provider's rate
    // limit), so a turn the AI could not finish says what stopped and keeps the task instead of falling to a template (limit_stop.ts).
    let limitStop: LimitStop | null = null, limitRetryAt: number | null = null;
    // Review of ag/ma-09 (2026-11-17): crisis words beside an over-cap link list (overCapRoute gives them as the message and
    // reads no link) are a message like any under the cap, on every brain path: the crisis reply, the router's or the
    // brain's, is never pre-empted by the over-cap refusal below.
    const overCap = input.overCap === true && overCapLinks !== null;
    const callModel: typeof spend.call = async (...a) => {
      if (overCap) throw new OverCapText();
      try { return await spend.call(...a); } catch (e) { if (!limitStop) { limitStop = stopOfError(e); limitRetryAt = retryAtOf(e, Date.now()); } throw e; }
    };
    // 2026-10-28: this turn's cost row, always (see turnLedger): calls made, zero, or unrecorded. Written in finally, below.
    const ledger = turnLedger(admin, user.id, tid);
    // The mock-interview judge's model call goes through the same ceiling (shadowed like callModel).
    // F09: a screen Yes / No tap (body.screen_tap) is never an answer to a mock question: with a tap the mock sees no question as the last word.
    const supabaseMockStore = (a: any) => {
      const store = supabaseMockStoreUncapped(a, { callModel });
      return body.screen_tap && typeof body.screen_tap === "object" ? { ...store, lastAssistantIntent: async () => null } : store;
    };
    // LAUNCH READINESS R1: this person's turns run one at a time, in arrival order (_shared/career_turn_gate.ts). The
    // ticket is taken before the thread is read and given back after the commit, on every path (finally, below).
    let gate: TurnGate | null = null;
    // R10 F.3: a stop, pause or resume turn (career_host.js ctx._stopControl); its reply states only what was read back.
    let stopTurn: StopControl | null = null;
    let stopHold: Hold | null = null;
    const poolLoader = CareerPool.createKbPoolLoader({
      readRows: async (spec: any) => {
        let q: any = admin.from(spec.table).select(spec.select)
          .order(spec.order.column, { ascending: spec.order.ascending, nullsFirst: spec.order.nullsFirst });
        for (const f of (spec.filters ?? [])) {
          if (f.op === "ilike") q = q.ilike(f.column, f.value);
          else if (f.op === "eq") q = q.eq(f.column, f.value);
        }
        const { data, error } = await q.limit(spec.limit);
        if (error) throw new Error(`career_kb_postings read failed: ${error.message}`);
        return data ?? [];
      },
      jobs: { roleFamily: CareerJobs.roleFamily, seniorityBand: CareerJobs.seniorityBand, stripHtml: CareerJobs.stripHtml },
      // D6: the row mapping is CPU; the clock (made just below) counts it apart from the read's I/O wait.
      cpu: (stage: string, fn: () => unknown) => clock.sync(stage, fn),
    });
    // C01 (beta 2026-11-04): the turn's stage clock (turn_clock.ts). One log line per turn names the CPU each synchronous stage
    // spent; past half the Edge CPU limit each stage is logged as it starts, so a 546 names the stage it died in.
    const clock = turnClock();
    let clockTag: Record<string, string | number | boolean | null> = {};
    try {
      gate = await enterTurnGate(admin, user.id, turnKey, { thread: tid });
      const loaded = await clock.wait("load", () => persistence.load({ userId: user.id, threadId: tid, turnKey, requestHash }));
      turnEffects.on = true;
      if (loaded.replay) { ledger.skip(); flowCtx.note = null; return json(cors, loaded.replay, 200); }
      // LAUNCH READINESS X3: the pool is read only on a turn that reaches the router and whose message the router answers
      // with postings (agent-chat/career_pool_need.ts); ensurePool() below reads it once, then puts it on the turn.
      let postings: any[] = [];
      let poolRead = false;
      // TASK PLANNER: a planned step that the router answers reads the pool for its own words (`text`); a turn the pool is
      // not needed for leaves it unread, so a later step that needs it still reads it once.
      // `message` inside readPool is the text the pool is read for: this turn's message, or a planned step's own words.
      // Round-5 ruling: `force` reads the pool for a resume ask whose target names an employer that may be on hand, whatever the
      // router copy would need; the pool counts as read only once a load succeeded, so a failed read is tried again.
      const readPool = async (message: string, force = false) => {
        if (poolRead) return;
        if (!force && !poolNeeded({ host, message, ctx: ctx as unknown as Record<string, unknown>, clock }).needed) return;
        const pool = await clock.wait("pool_load", () => poolLoader.loadPool());
        if (pool.error) console.error("career pool load failed:", pool.error);
        else poolRead = true;
        // V240 LIVE-FIX (probe f2): the window is a discovery slice,
        // not the shelf — when the turn names a specific company/title
        // (the router's OWN parser decides; no second parser lives
        // here), supplement the window with the loader's targeted
        // lookup so a named posting the KB holds beyond the window is
        // findable in-turn. Merged by posting id; the supplement never
        // throws (loader contract), and any failure here leaves the
        // window pool standing on its own — the turn keeps its honest
        // named stop, never a crash, never an invented role.
        postings = pool.postings;
        try {
          const target = typeof (CareerRouter as any).namedRoleTargetOf === "function" ? (CareerRouter as any).namedRoleTargetOf(message, null) : null;
          if (target && target.company) {
            const extra = await clock.wait("pool_load_targeted", () => poolLoader.loadTargeted(target));
            if (extra.postings.length) {
              const seen = new Set(postings.map((p: any) => p.job_id));
              postings = postings.concat(extra.postings.filter((p: any) => !seen.has(p.job_id)));
            }
          }
        } catch { /* the window pool stands on its own */ }
        (ctx as any).postings = postings;
      };
      const ensurePool = (text: string = message) => readPool(text);
      // MUSE-F-002: the thread's batch, if it has one, read back from the worker's own record so a plain-words status ask
      // answers with its true state. Read only; a failed read leaves the thread's standing state to answer.
      let batchRunRecord: unknown = null;
      const batchRunId = (loaded.snapshot as any)?.stores?.batchApplyState?.id;
      if (typeof batchRunId === "string" && batchRunId) {
        try { batchRunRecord = await persistence.readBatchRun({ userId: user.id, runId: batchRunId }); } catch (e) { console.error("career batch status: run record unreadable", (e as Error)?.message ?? e); }
      }
      // ROOT CAUSE 3: the person's profile and tracker are the account's once they use a texting channel (or already are):
      // read whether a texting contact is linked to them (null when unreadable: per-thread, as before).
      let textingLinked: boolean | null = null;
      try {
        const r: any = await admin.from("channel_contacts").select("contact").eq("user_id", user.id).limit(1);
        textingLinked = r && !r.error && Array.isArray(r.data) ? r.data.length > 0 : null;
      } catch { textingLinked = null; }
      const personMemory = accountMemoryOn(Deno.env, { textingLinked, accountHasMemory: !!(loaded.account as any)?.memory && typeof (loaded.account as any).memory === "object" });
      const ctx = clock.sync("ctx_build", () => host.createTurnCtx({ userId: user.id, threadId: tid, now: Date.now(), accountPersistence: true, accountMemory: personMemory /* ROOT CAUSE 3 */, snapshot: loaded.snapshot, account: loaded.account, watchState: loaded.watchState, postings: [], batchRunRecord })) as ReturnType<typeof host.createTurnCtx> & {
        _hostPatch?: Record<string, unknown>; batchApplyState?: unknown; statusRecords?: unknown; alertWatchState?: Record<string, unknown>;
      };
      // WO-100: module 120's "what's connected" reads the live grants, the extension and the phone link (no address).
      if (situation) ctx.statusRecords = statusRecordsFrom(situation.capabilities);
      // SLOP-5: the router reads a burst that continues a made-up claim from these (142 fabricationCue; nothing is stored).
      (ctx as any)._recentUserTexts = recentUser;
      // R10 WO-D: a task a limit stopped is picked up by "continue" once the limit can have cleared: this turn is that task.
      let resumedNote = "", resumedTaskNote = "";
      {
        const held = !careerTask && !careerBatch ? resumedTask((ctx as any).discovery, message, Date.now()) : null;
        if (held) {
          // Routing reads the kept task; the brain keeps the person's own words ("continue") with the thread, whose last reply
          // quotes the kept task (r9-apply-completion: the brain always reads what was typed).
          message = careerAskCanon(held.message) ?? held.message;
          resumedNote = `Picking up what the limit stopped: "${held.message.length > 100 ? `${held.message.slice(0, 97).replace(/\s+\S*$/, "")}...` : held.message}"`;
          (ctx as any).discovery = { ...((ctx as any).discovery ?? {}), heldAtLimit: null };
          // Architect ruling 2 (2026-11-09): the brain reads what was typed ("continue"), with the kept ask as a labelled note.
          resumedTaskNote = `The person's unfinished ask from ${new Date(held.at).toISOString().slice(0, 16).replace("T", " ")} UTC (kept when a limit stopped it; they have now said "continue", so answer this ask): "${held.message.slice(0, 1000)}"`;
        }
      }
      // MASS APPLY STATE (2026-11-04; packages/domain/157-career-apply-ledger.js): the router's approval and submission
      // answers ("show my pending approvals", "was it actually submitted?") read the records this turn already read (the
      // queue, the prepared applications, every thread's tracker), and say only what the live switches serve. Runtime
      // only: neither key is a STATE_KEYS entry, so no snapshot carries them. No situation: no ledger, and the router says
      // nothing it cannot read.
      // Review of #496: the submission claim reads the database's own switch rows and the person's opt-in, and says nothing
      // unless every gate is known on (chat_switches.ts liveSwitches); the receipts give the proof and the send time.
      {
        const capOf = (id: string) => situation ? situation.capabilities.find((c) => c.id === id)?.status ?? null : null;
        const [settings, receipts] = await Promise.all([
          readSubmitSettings(admin),
          situation ? readLedgerReceipts(admin, user.id) : Promise.resolve(null),
        ]);
        (ctx as any).liveSwitches = liveSwitches(Deno.env, { settings, cloudOptIn: capOf("cloud_apply"), gmailSend: capOf("gmail_send") });
        if (situation) (ctx as any).applyLedger = { asOf: situation.as_of, tasks: situation.tasks.filter((t) => t.kind === "application" || t.kind === "apply_request" || t.kind === "tracked"),
          receipts: receipts ?? [], unreadable: [...situation.unreadable.filter((u) => ["jobs", "wanted", "prepared", "threads"].includes(u)), ...(receipts ? [] : ["receipts"])] };
      }
      // WO-002 (D-008): the agent brain answers when CAREER_BRAIN=agent; structured task/batch requests stay on the
      // router path. A model failure falls back to the router so an outage never leaves the person with nothing.
      let out: CareerTurnResult;
      let agentMeta: Record<string, unknown> | null = null;
      const madeFileLinks: string[] = []; // SLOP-1: the links of the Files made on this turn (file_claim_guard.ts)
      const turnDocuments: { format: string; filename: string; mime: string; base64: string; sha256: string | null; material?: Record<string, unknown> }[] = []; // tailor_resume's files, this turn only
      let turnAttachments: unknown[] = [], turnLinks: string[] | null = null, turnFileLinks: string[] = []; // REPLY SHAPE: what the agent staged; the URLs it may show
      let turnPostings: unknown[] = []; // JOB CARDS: what the turn's search found, for channels that show cards
      const events = supabaseEventStore(admin);
      // RESUME CONFIRM RACE (2026-10-30) / KNOWN GAPS (2026-10-30): every fact_confirmed event this turn makes (the router's
      // resume confirmation, a fact stated in chat, the brain's confirm_profile_fact) is held here and written by this
      // turn's own commit (career_host_commit_evidenced), in the transaction that saves the facts they evidence: a refused
      // save writes none, so no event ever names a confirmation no saved record holds.
      const confirmEvents = heldEvents();
      // WO-022: the card of prepared applications and the one text that answers it are code's, before any brain: "show my
      // applications", and "yes" / "yes but not 2" / "no" / "change 2" while the card is this thread's last word. Account
      // controls stay the host's.
      // SERIAL-1461: the id of the message this text replies to, when the channel passes one (a string or a number). A
      // text yes approves a card only in direct reply to the message that carried it.
      const replyTo = typeof body.reply_to_message_id === "string" || typeof body.reply_to_message_id === "number" ? body.reply_to_message_id : null;
      // F09: a tap on the screen's Yes / No buttons (body.screen_tap = { qid, answer }) is an EXPLICIT answer to that one open question and
      // nothing else. Every other consumer of a text yes / no (the card's yes, an employer question, a link, outreach, billing...) is
      // skipped for it, so a button is never read as a typed word by whichever consumer happens to be waiting.
      const tapRaw = body.screen_tap && typeof body.screen_tap === "object" ? body.screen_tap as Record<string, unknown> : null;
      const tapIn = tapRaw ? { qid: String(tapRaw.qid ?? ""), answer: String(tapRaw.answer ?? "") } : null;
      // R10 F.3: a stop in plain words (career_host.js stopControlOf, which also makes it a host turn), and the pause as it
      // stood before this turn: a narrower stop never leaves a pause behind that the reply would not mention.
      const stopAsk = !tapIn && !careerTask && !careerBatch ? ((host as any).stopControlOf?.(message) ?? null) as { kind: "account" | "workflow"; workflows: string[]; boundary: boolean; outstanding: string | null; alongside?: boolean } | null : null;
      const pauseBefore = (ctx as any).globalPause ? JSON.parse(JSON.stringify((ctx as any).globalPause)) : undefined;
      const accountPausedBefore = (loaded.account as any)?.paused === true;
      // M4: Outlook (Microsoft Graph) as a peer of Gmail, from any channel: "connect my outlook" / "use my work email" makes a
      // one-time link bound to this person, channel and thread; "disconnect outlook" deletes the access and what was read
      // from it and cancels its pending sends (_shared/outlook_connector.ts). Code's, before every other turn.
      // Task 3: the connector framework (_shared/connectors.ts), before every other turn: "what's connected" (each connector,
      // its state and use, and what waits on it), "connect gmail" (a one-time link from any channel), "disconnect gmail" /
      // "disconnect outlook" (revoke where possible, erase, cancel pending sends, read back), and a task that needs a
      // connector not connected ("check my outlook"): asked once with the link, parked, resumed by the connect callback.
      // A one-time code or a password shared in chat (codeShared) is code's safety turn before every turn here (codeChatText).
      const codeFirst = !!codeShared?.reply && !tapIn && !careerTask && !careerBatch && !host.isHostControlled(message, ctx);
      const connAns = !codeFirst && !tapIn && !careerTask && !careerBatch && connectorAsk(message)
        ? await connectorChatTurn({ admin, env: Deno.env, fetch, now: Date.now, message, userId: user.id, threadId: tid, bridge: isBridgeCall })
          .catch((e) => { console.error("connector turn:", e?.message ?? e); return connectorFailure(message); })
        : null;
      // OWNER RULE: never LinkedIn, Indeed or Handshake. An ask to apply, message or act on one of them, or a link to one,
      // is declined plainly, naming the site, before every other turn (no card, question, apply, link read or batch sees
      // it): nothing is queued and nothing is left waiting for a later "yes" (career_networking.ts siteRefusedTurn).
      const siteNo = !codeFirst && !tapIn && !connAns && !careerTask && !careerBatch && !host.isHostControlled(message, ctx)
        ? await siteRefusedTurn({ message, userId: user.id, threadId: tid, now: Date.now(), state: ctx as unknown as Record<string, unknown>,
            store: pausedOutreachStore(supabaseOutreachStore(admin), (ctx as any).globalPause?.set === true), events, model: null })
          .catch((e) => { console.error("site refusal turn:", e?.message ?? e); return null; })
        : null;
      const outlookAns = !codeFirst && !tapIn && !connAns && !siteNo && !careerTask && !careerBatch && outlookAsk(message)
        ? await outlookChatTurn({ admin, message, userId: user.id, threadId: tid, bridge: isBridgeCall, now: Date.now(), env: Deno.env })
          .catch((e) => { console.error("outlook turn:", e?.message ?? e); return null; })
        : null;
      // APPLY ALL BY YES (apply_all_yes.ts): a plain yes while the results message's offer is the thread's last word. The card turn answers a
      // yes that does not reply to a card with "reply to the card message"; that answer stands down for a live offer (a yes that does
      // reply to a card still goes to the card).
      const offerLastWord = applyAllYesOn(Deno.env) && (isApplyAllYes(message) || isConditionalYes(message)) && !tapIn
        ? readOffer((await liveOfferRow(admin, tid).catch(() => null))?.meta) : null;
      // CodeRabbit #1 on #634 (architect, round 5): after "don't apply" is the resume task's limit, "Send this one" or a bare yes
      // never approves an open card here; the resume task (or the held reply below) asks which is meant.
      const cardHold = holdsCardApproval((ctx as any).profile, message, Date.now());
      // D-072 (item 4, round 2): the hand-off at a kept wall (career_apply_handoff.ts). "done" after the person finished the one step
      // at the employer's page re-checks it in Trainee's own browser; "done" again shows the exact answers the page holds as a card;
      // a yes while that card is this thread's last word submits exactly that card (its hash), never anything else. It answers only
      // those words, only when a hand-off is waiting, and stands in the card's place (every turn the card turn guards is skipped).
      // Review of #800: it is held exactly as any other card's yes is. After "don't apply" (cardHold) a bare yes approves nothing
      // here either: the held reply below asks which is meant. And a turn another reply answers before the card's place in the
      // order below (the Outlook connector, crisis text) records neither a done nor a yes: the hand-off turn does not run on it
      // (hold: it returns before it reads or writes anything).
      const handoffHeld = cardHold || !!outlookAns
        || (brainMode(Deno.env) === "staged" && !tapIn && !careerTask && !careerBatch && !host.isHostControlled(message, ctx) && !!crisisReply(message));
      const handoffAns = !tapIn && !connAns && !siteNo && !careerTask && !careerBatch && !host.isHostControlled(message, ctx)
        ? await handoffTurn({ message, userId: user.id, threadId: tid, store: supabaseHandoffStore(admin), hold: handoffHeld })
          .catch((e) => { console.error("hand-off turn:", (e as Error)?.message ?? e); return null; })
        : null;
      const card0 = handoffAns ? ({ reply: handoffAns.reply, status: "handoff", handoff: handoffAns } as any) : !cardHold && !tapIn && !connAns && !outlookAns && !siteNo && !careerTask && !careerBatch && !host.isHostControlled(message, ctx)
        // FEATURE 16: OWNER RULE (2026-10-26): no card without a confirmed resume on file (resumeReady).
        ? await cardTurn({ message, userId: user.id, threadId: tid, now: Date.now(), replyTo, resumeReady: resumeOnFileReader(admin, user.id),
          review: (shown) => supabaseReviewLinks(admin, Deno.env)(user.id, shown.map((p) => p.id)),
          // D-094: "show my applications" of a batch that would page: a summary plus the File of every application.
          batchFile: (shown) => supabaseBatchFile(admin, Deno.env)(user.id, shown),
          // The yes says what happens to EACH approved application (career_apply_send_route.ts): the cloud's switches are the
          // release flags and the database's rows, read as the submission claim reads them (chat_switches.ts liveSwitches).
          routes: (ids) => supabaseSendRoutes(admin, user.id, ids, { now: Date.now(),
            cloudOn: async () => liveSwitches(Deno.env, { settings: await readSubmitSettings(admin), cloudOptIn: "on", gmailSend: null }).employerSubmit }),
          store: supabaseCardStore(admin), events })
        : null;
      const card = card0 && offerLastWord && card0.status === CARD_NEEDS_REPLY_STATUS ? null : card0;
      // WO-025: the text mock interview, code's like the card: "mock me for <role> at <company>", "end mock", and the answers
      // while the mock's question is this thread's last word. Same guards as the card; the card goes first.
      const mock = !card && !careerTask && !careerBatch && !host.isHostControlled(message, ctx)
        ? await mockTurn({ message, userId: user.id, threadId: tid, now: Date.now(), store: supabaseMockStore(admin) })
        : null;
      // LOOP 11: a prep ask naming a company with no interview on file is not the mock's: the turn goes on, and the reply
      // that answers it starts with a note naming the interviews that are on file.
      if (!mock && !card && !careerTask && !careerBatch && !host.isHostControlled(message, ctx)) {
        const note = await mockPassNote({ message, userId: user.id, now: Date.now(), store: supabaseMockStore(admin) });
        if (note) flowCtx.note = flowCtx.note ? `${flowCtx.note} ${note}` : note;
      }
      // TASK PLANNER (career_planner.ts; CAREER_PLANNER=on with the brain released, default off): a message asking for two or
      // more actions is planned into steps, and each step runs through the code path that already does that one thing (the
      // router, the apply turn, the networking turn, the tracker and standing-instruction tools, the reminder store), on
      // this turn's state; every turn below is then skipped. A turn it does not claim falls through to them unchanged. It
      // runs after the card and the mock: their own commands and their prompts waiting for an answer are theirs (WO-025/14).
      let planned: Extract<PlannerTurn, { claimed: true }> | null = null;
      // D-035: under the staged release, crisis text is code's before the planner and every action turn below: the core's
      // own 988 reply (crisis.ts) answers it, whatever else the message asks ("I don't want to live anymore. Apply to the
      // Stripe role and remind me Friday" is not a compound ask to plan). It rides the planner's slot, so every turn
      // guarded by !planned is skipped and nothing is queued, drafted or set on this turn. The rollback (router) is as before.
      const crisisText = brainMode(Deno.env) === "staged" && !tapIn && !careerTask && !careerBatch && !host.isHostControlled(message, ctx) ? crisisReply(message) : null;
      if (crisisText) planned = { claimed: true, reply: crisisText, intent: CRISIS_INTENT, resultStatus: "completed", parts: undefined, documents: [], meta: null } as unknown as Extract<PlannerTurn, { claimed: true }>;
      // A one-time code or a password shared in chat (codeShared, above): code's fixed safety text, next to crisis and in the
      // same slot, on every brain setting; no planner, router or model runs on this turn, and crisis text wins. A prompt that
      // is waiting for this very answer keeps it (the card, the mock, and an open application question below, which refuses a
      // secret as an answer and asks again): the value is already removed either way.
      // SLOP-5: a lone token held as a possible password asks what it was; a password named after it is also to be changed.
      const codeChatText = !crisisText && codeFirst && !card && !mock
        ? (codeShared?.held ? HELD_REPLY : secretBackRef ? `${CODE_IN_CHAT_REPLY} Since that password was sent here, change it now.` : CODE_IN_CHAT_REPLY) : null;
      let codeTurn = !!codeChatText;
      if (codeChatText) planned = { claimed: true, reply: codeChatText, intent: CODE_IN_CHAT_INTENT, resultStatus: "completed", parts: undefined, documents: [], meta: null } as unknown as Extract<PlannerTurn, { claimed: true }>;
      // R10 WO-A/B (spec A.2 resume turns 1-3): a resume ask with a target and no posting, a correction to it, a link ask
      // and "send this one" are the resume task's (career_resume_task.ts), in the planner's slot: every action turn below is
      // skipped, so "don't apply" can never start an apply or a batch. Its files ride the reply as documents.
      // R10 (spec A.2 resume T3, F.2): "don't apply", "leave the job search" is a boundary on this message. No apply turn
      // runs on it, and an apply run the router plans on it is undone below (the run the thread held before is kept).
      const noApply = noApplyAsk(message);
      // D-061 G1, G8, G9, G13 (docs/architect/specs/MIRROR-RULINGS.md): a hypothetical, a correction of what Trainee said, or a
      // message with several asks is the brain's, whatever words code's flows below match: those flows (networking drafts, the
      // offer turn, the record reads) stand down on it, and the router's answer reaches the brain as data (career_staged.ts
      // g1CodeAnswers). Payload intents, approvals, the account's controls and bare answers to code's questions run before.
      // D-064 (G13: several messages while work runs): the turn gate (career_turn_gate.ts) is the per-conversation in-flight marker,
      // taken at turn start and given back after the reply's commit. A turn that had to wait on it arrived while the person's previous
      // turn was still running: it is a second ask, the brain's, which answers it and says whether it shares the previous deliverable.
      const whileWorking = !careerTask && !careerBatch && (gate?.outcome === "waited" || gate?.outcome === "timed_out");
      if (whileWorking) (ctx as any)._whileWorking = true;
      const g1Brain = !careerTask && !careerBatch && (whileWorking || hypotheticalOf(message) !== null || correctionOf(message) === "trainee" || severalAsks(message));
      const batchBefore = JSON.stringify((ctx as any).batchApplyState ?? null);
      // D-061 G1: a question about resumes in general ("is one page still the rule for nursing?"), with no resume task open and no
      // ask to make, change or send one, is the brain's question, not code's resume build.
      const g1ResumeQuestion = !(ctx as any)?.profile?._resumeTask && questionShaped(message) && !G1_MAKE_ASK.test(message);
      const resumeAns = !g1ResumeQuestion && !crisisText && !codeTurn && !tapIn && !connAns && !outlookAns && !siteNo && !card && !mock && !careerTask && !careerBatch && !host.isHostControlled(message, ctx)
        ? await resumeTaskTurn({ message, ctx, userId: user.id, now: Date.now(), deps: {
            // An unknown word in the stated target may be an employer in the pool ("the quillstone ... role"): read it then.
            loadPool: () => readPool(message, true),
            // The privacy ruling: the resume opens only on the signed-in File page (a code-built draft File), never a bearer link.
            file: async (data) => { const r = await createFileService({ store: supabaseFileKindStore(admin), env: Deno.env, now: Date.now }).create(user.id, "draft", data, { trusted: true });
              return !r.ok ? { error: personFacingError(r.error) } : r.url ? { url: r.url } : { error: "links to File pages aren't set up" }; },
            // B.6 continuation 1: "make the first bullet less wordy" is the model's wording, metered like every model call
            // here; the module audits it against the bullet's own fact and shows it beside the old one before it is used.
            rewrite: careerModelConfig(Deno.env).apiKey ? async (bullet: string, ask: string) => {
              const m = ledger.track(newMeter());
              try {
                const msg: any = await callModel(careerModelConfig(Deno.env), { system: "Rewrite one resume bullet as the person asks. Keep every fact, number, name and tool it states; add nothing that is not in it. Answer with the new bullet text only.",
                  messages: [{ role: "user", content: JSON.stringify({ bullet, ask }) }], max_tokens: 200 }, { meter: m, role: "chat" });
                const text = (Array.isArray(msg?.content) ? msg.content : []).filter((b: any) => b?.type === "text").map((b: any) => String(b.text ?? "")).join("").trim();
                return text || null;
              } finally { await ledger.record(m); }
            } : undefined,
            // The thread's last reply, so a bare "Make it warmer." is about the resume only right after it was shown.
            lastIntent: async () => { const r = await admin.from("agent_messages").select("meta").eq("thread_id", tid).eq("role", "assistant").order("id", { ascending: false }).limit(1); return r.error ? null : (r.data?.[0]?.meta?.intent ?? null); },
            uploaded: async () => { const r = await admin.from("career_resume_uploads").select("id").eq("user_id", user.id).limit(1); return !r.error && (r.data ?? []).length > 0; } } })
          .catch((e) => { console.error("resume task turn:", e?.message ?? e); return null; })
        : null;
      // CodeRabbit #2 (architect, round 5): a pending rewording preview is an exact payload (its pairs are hashed for the yes), so
      // the reply writer and the channel shape leave it as shown (career_reply_writer.ts PAYLOAD_META).
      if (resumeAns) planned = { claimed: true, reply: resumeAns.reply, intent: resumeAns.intent, resultStatus: resumeAns.resultStatus, parts: undefined, documents: resumeAns.documents,
        meta: resumeAns.task?.proposed?.length ? { resume_preview: resumeAns.task.proposedHash ?? true } : null } as unknown as Extract<PlannerTurn, { claimed: true }>;
      else if (cardHold) planned = { claimed: true, reply: "You asked me not to apply, so I haven't approved or sent anything. Do you want me to submit the application on your card, or send you the resume PDF?",
        intent: RESUME_CLARIFY_INTENT, resultStatus: "awaiting_user", parts: undefined, documents: [], meta: null } as unknown as Extract<PlannerTurn, { claimed: true }>;
      // The planner calls the model: without a model key it is never tried (no failing call, no cost row), as the brain.
      // Review F2 (item 3): a research ask with a no-action boundary ("don't apply or contact anyone") is research, never a planned task.
      if (!resumeAns && !cardHold && !noApply && !crisisText && !codeTurn && !tapIn && !connAns && !outlookAns && !siteNo && !card && !mock && !careerTask && !careerBatch && !researchOverAction(message) && plannerOn(Deno.env, user.id) && !!careerModelConfig(Deno.env).apiKey && !host.isHostControlled(message, ctx)) {
        const pMeter = ledger.track(newMeter()), pCfg = careerModelConfig(Deno.env);
        const pModel = (payload: any) => callModel(pCfg, payload, { meter: pMeter, role: "chat" });
        try {
          const pPostings = supabasePostingsDb(admin), pOutreach = pausedOutreachStore(supabaseOutreachStore(admin), (ctx as any).globalPause?.set === true);
          const pF1 = feature1Deps({ admin, userId: user.id, env: Deno.env, fetch: (i, init) => fetch(i, init), posting: (id) => pPostings.get(id) });
          const pAsk = supabaseEmployerAskStore(admin);
          const p = await plannerTurn({
            userId: user.id, threadId: tid, now: Date.now, model: pModel, ctx: ctx as unknown as Record<string, unknown>,
            tz: await (async () => { try { const r: any = await admin.from("career_alert_prefs").select("tz").eq("user_id", user.id).maybeSingle(); return r?.data?.tz ?? null; } catch { return null; } })(),
            lastIntent: async () => {
              const r = await admin.from("agent_messages").select("meta").eq("thread_id", tid).eq("role", "assistant").order("id", { ascending: false }).limit(1);
              return r.error ? null : ((r.data?.[0]?.meta as any)?.intent ?? null);
            },
            router: async (text) => { await ensurePool(text); return clock.sync("router", () => host.runTurn(text, ctx)) as any; },
            apply: (text, shortlist) => applyTurn({ ...pF1.apply, message: text, typed: typedMessage, userId: user.id, now: Date.now(), postings: pPostings, wants: supabaseWantStore(admin), paused: (ctx as any).globalPause?.set === true,
              apps: () => supabaseApplications(admin)(user.id), facts: chatScreenFacts(CareerProfile.confirmedFacts((ctx as any).profile ?? {}), ((ctx as any).statedFacts?.facts ?? []) as any[]),
              shortlist: shortlist as any, limits: paceReader(admin, user.id), employerAnswers: () => pAsk.answers(tid) }) as any,
            networking: (text) => networkingTurn({ message: text, userId: user.id, threadId: tid, now: Date.now(), state: ctx as unknown as Record<string, unknown>, store: pOutreach, events, attachments: [], postings: supabaseReferralPostings(admin),
              model: chatSwitches(Deno.env).networkingDraft ? pModel : null,
              previousAsk: async () => null,
              reminderPush: chatSwitches(Deno.env).followupReminders,
              textingChannel: async () => {
                const r = await admin.from("channel_contacts").select("channel").eq("user_id", user.id).eq("opted_out", false).order("home", { ascending: false }).limit(1);
                if (r.error) throw new Error(`read your texting channel: ${r.error.message}`);
                return r.data?.[0]?.channel ?? null;
              },
              people: supabasePeopleDeps(admin, { fetch, token: careerTokenFor(careerGrant(admin, Deno.env, fetch), PEOPLE_READ_SCOPE), introPush: chatSwitches(Deno.env).introPush, env: (k) => Deno.env.get(k) }) }) as any,
            tools: careerTools({ postings: (q) => pPostings.search(searchWords(q), 150), memory: supabaseMemoryStore(admin), events }),
            reminders: supabaseReminderStore(admin), // PR #355's store: career_outbox rows the texting channel delivers
          }, message);
          if (p.claimed) planned = p;
          else if (p.why !== "single_ask") console.log(`planner: not claimed (${p.why}); today's chain answers`);
        } catch (e) { console.error("planner: today's chain answers:", (e as Error)?.message ?? e); }
        finally { await ledger.record(pMeter); }
      }
      // END TASK PLANNER
      // Ask once: "what do you need from me" shows the questions only the person can answer, and the text right after
      // answers them by number. Code checks every answer against the employer's own choices; the model never decides.
      // Each of card, mock and questions answers only while its own prompt is the thread's last word, so they never overlap.
      // WO-030: "draft 2" drafts a written answer from the person's confirmed facts through the same gateway and model the
      // brain uses (the model only writes; code checks the employer's AI policy, every fact and the length), and only
      // "use 2" saves it.
      const draftMeter = ledger.track(newMeter());
      // D-037: the "allow sending" link (incremental gmail.send consent), offered only when a send was refused for want of it.
      const sendConsentFor = async (u: string) => (await connectUrlsFor(Deno.env, u, "send", Date.now(), writerChannel((body as any)?.channel))).url;
      const draftCfg = careerModelConfig(Deno.env);
      const asked = !tapIn && !card && !mock && !siteNo && (!planned || codeTurn) && !careerTask && !careerBatch && !host.isHostControlled(message, ctx)
        ? await questionsTurn({ message, userId: user.id, threadId: tid, now: Date.now(), store: supabaseQuestionStore(admin), situation, recent: recentUser,
          draft: { model: (payload) => callModel(draftCfg, payload, { meter: draftMeter, role: "chat" }), facts: () => ((ctx as any).profile?.facts ?? []) } })
        : null;
      // An open application question was waiting for this answer: it refuses the secret and asks again (codeChatText, above).
      if (asked && codeTurn) { planned = null; codeTurn = false; }
      // FEATURE 17: hosted preparation. Their answers saved and nothing left open: their queued postings are prepared
      // again now (the hosted door), and the reply says that instead of "on your computer" (career_hosted_prepare.ts).
      if (asked) await prepareAfterAnswers(asked, { admin, userId: user.id, env: Deno.env, fetch: (i, init) => fetch(i, init) })
        .catch((e) => console.error("feature 17 prepare after answers:", (e as Error)?.message ?? e));
      // END FEATURE 17
      // WO-032: the number that says which application an employer's email confirmed (only while that ask is the thread's
      // last word), and applying by email: "apply by email to Acme" shows the whole email drafted from confirmed facts,
      // and "yes" while it is the last word sends exactly that email once from the person's Gmail, only with
      // CAREER_EMAIL_SEND=on (WO-091c; off, the yes is told so and the card is kept). Code's, like the card.
      const free = !tapIn && !card && !mock && !asked && !siteNo && !planned && !careerTask && !careerBatch && !host.isHostControlled(message, ctx);
      const which = free ? await confirmWhichTurn({ message, userId: user.id, threadId: tid, store: supabaseConfirmStore(admin) }) : null;
      const sendToken = careerTokenFor({
        env: Deno.env, fetch, now: Date.now,
        connection: async (u) => {
          const { data, error } = await admin.from("user_oauth_connections").select("vault_name,scopes").eq("user_id", u).eq("provider", "google_career").maybeSingle();
          if (error) throw new Error(`read the career grant: ${error.message}`);
          return data ?? null;
        },
        readVault: async (name) => {
          const { data, error } = await admin.rpc("oauth_vault_read", { p_name: name });
          if (error) throw new Error("read the career grant's vault entry");
          return data ? String(data) : null;
        },
        writeVault: (name, secret) => vaultRefreshWrite(admin, name, secret, "save the refreshed career grant"),
      }, CAREER_SEND_SCOPE);
      // The resume attached is WO-028's, tailored to the posting from confirmed facts, else the person's own file.
      const resumes = supabaseResumes(admin, { profile: () => ((ctx as any).profile ?? {}), tailor: { render: edgeRenderer(), resumes: supabaseResumeStore(admin) } });
      const emailed = free && !which
        ? await emailTurn({ message, userId: user.id, threadId: tid, now: Date.now(), deps: {
          store: supabaseEmailStore(admin), profile: () => ((ctx as any).profile ?? {}), resume: resumes.resume, attachment: resumes.attachment,
          draft: { model: (payload) => callModel(draftCfg, payload, { meter: draftMeter, role: "chat" }), facts: () => ((ctx as any).profile?.facts ?? []) },
          canSend: async (u) => !!(await sendToken(u)), send: countSend(turnEffects, (u: string, m: any) => sendMail({ fetch, token: sendToken }, u, m)),
          sendConsent: sendConsentFor,
          // WO-091c: email goes from people's own Gmail only once the owner turns it on, like outreach.
          sendOn: chatSwitches(Deno.env).emailSend,
          // OWNER RULE: the same fail-closed resume check as the chat's apply turn and the card.
          resumeOnFile: resumeOnFileReader(admin, user.id),
        } })
        : null;
      await ledger.record(draftMeter);
      // WO-033: the outreach batch and the one text that answers it ("send all", "send 1-7,9", "redo 3", "skip 4", "edit 3:
      // ..."), code's like the card, only while the batch is this thread's last word. The approval binds each exact
      // message; sending is the scheduled run's. A store that cannot be read sends the text on to the brain, never a guess.
      const outreachStore = pausedOutreachStore(supabaseOutreachStore(admin), (ctx as any).globalPause?.set === true), outreachMeter = ledger.track(newMeter());
      const outreachModel = (payload: any) => callModel(careerModelConfig(Deno.env), payload, { meter: outreachMeter, role: "chat" });
      // R10 CONTACT OUTREACH (career_contact_turn.ts): "email <a contact you resolved>" puts that exact email (and its follow-ups)
      // on a card; a yes while the card is the thread's last word queues exactly it on the send rail, from the person's own
      // Gmail or Outlook. Behind CAREER_CONTACT_OUTREACH (RELEASE_NEVER_ON), read at every turn; a contact found by search also
      // needs CAREER_PEOPLE_SEARCH, one the person typed and confirmed does not (D-048 option a). Off, it claims only a yes to a
      // card shown while on, and refuses it. It takes the outreach slot (every later turn stands down).
      const contactAns = !tapIn && !card && !mock && !asked && !which && !emailed && !siteNo && !planned && !careerTask && !careerBatch && !host.isHostControlled(message, ctx)
        ? await (async (now: number) => contactTurn({ message, userId: user.id, now, deps: { paused: (ctx as any).globalPause?.set === true,
            env: (k) => Deno.env.get(k), contacts: { ...supabaseContactStore(admin), byName: contactsByName(admin) }, mx: dohMx(fetch),
            model: outreachModel, senderFacts: () => ((ctx as any).profile?.facts ?? []), signature: outreachSignature(admin),
            mailboxes: async (u) => (await sendProviders(admin, u)).map((x) => ({ id: x.id })), lastCard: () => lastReplyRow(admin, tid),
            store: outreachStore, rail: { rpc: (name, args) => admin.rpc(name, args) }, limits: supabaseSendLimits(admin, { now: () => now }) } }))(Date.now())
          .catch((e) => { console.error("contact turn:", e?.message ?? e); return null; })
        : null;
      const outreachAns = contactAns ? { ...contactAns, parts: undefined } : !tapIn && !card && !mock && !asked && !which && !emailed && !siteNo && !planned && !careerTask && !careerBatch && !host.isHostControlled(message, ctx)
        ? await outreachTurn({ message, userId: user.id, threadId: tid, now: Date.now(), store: outreachStore, events, tz: undefined, paused: (ctx as any).globalPause?.set === true,
            redraft: (d) => draftFor({ model: outreachModel, facts: ((ctx as any).profile?.facts ?? []), r: d.recipient, previous: d.body }),
            gmailConnected: () => careerGrantHas(admin, user.id, GMAIL_SEND_SCOPE), connectAsk: missingIntegration("gmail"),
            // MASS NETWORKING M1: with the sending rail on, exactly the drafts this answer approved are queued, each bound to its
            // approval hash (career_send_rail.ts re-reads and re-hashes every draft; the career-send function sends them).
            ...(sendRailOn(Deno.env) ? { onApproved: async (u: string, items: { draftId: string; approvalHash: string }[]) => {
              const res = await queueApprovedOutreach({ rpc: (name, args) => admin.rpc(name, args), drafts: (uu, ids) => outreachStore.drafts!(uu, ids) }, u, items);
              const refused = res.filter((r) => r.status === "refused");
              if (refused.length) console.error("send rail: approved drafts not queued:", refused.map((r) => r.reason).join(", "));
              return refused.map((r) => ({ draftId: r.sourceId, reason: String(r.reason ?? "") }));
            } } : {}) })
          .catch((e) => { console.error("outreach turn:", e?.message ?? e); return null; })
        : null;
      await ledger.record(outreachMeter);
      // MASS NETWORKING M5: "send all" / "send 1,3" / "send none" while follow-ups, scheduling replies or a calendar invite
      // are this thread's last word (each approved only by its exact payload's hash), "follow up after 5 days", and
      // "what's happened with my outreach" / "who replied" / "who wants to talk", read from the tracked conversations.
      const repliesStore = supabaseRepliesStore(admin);
      const repliesAns = !tapIn && !card && !mock && !asked && !which && !emailed && !outreachAns && !siteNo && !planned && !careerTask && !careerBatch && !host.isHostControlled(message, ctx)
        ? await repliesTurn({ message, userId: user.id, chatThreadId: tid, now: Date.now(), store: repliesStore,
            // Never fails the turn: an unreadable time zone is none (the replies turn says times in UTC then).
            tz: await (async () => { try { const r: any = await admin.from("career_alert_prefs").select("tz").eq("user_id", user.id).maybeSingle(); return r?.data?.tz ?? null; } catch { return null; } })() })
          .catch((e) => { console.error("outreach replies turn:", e?.message ?? e); return null; })
        : null;
      // WO-039: the cloud on and off, code's like the card: "apply for me in the cloud" shows the exact terms, a "yes" while
      // they are the thread's last word (and nothing was texted since) turns it on, and "cloud off" turns it off at any time.
      const cloud = !tapIn && !card && !mock && !asked && !which && !emailed && !outreachAns && !repliesAns && !siteNo && !planned && !careerTask && !careerBatch && !host.isHostControlled(message, ctx)
        ? await cloudTurn({ message, userId: user.id, threadId: tid, now: Date.now(), store: supabaseCloudOptinStore(admin) })
        : null;
      // Option A (chosen 2026-10-22 under the owner's delegation): a text yes never approves or sends; only the person's
      // tap on the exact payload does. A "yes" while the cloud card is the thread's last word only opens that card, read
      // as the person. Never on a channel's service-role turn.
      const cardYes0 = !tapIn && !card && !mock && !asked && !which && !emailed && !outreachAns && !repliesAns && !cloud && !siteNo && !planned && !careerTask && !careerBatch && !host.isHostControlled(message, ctx)
        ? await cloudCardYesTurn({ message, threadId: tid, ownSession: !isBridgeCall, store: personCloudCardStore(supabase) })
        : null;
      // APPLY ALL BY YES (apply_all_yes.ts; owner, 2026-11-02): a bare yes while the results message's offer ("Reply yes and I'll apply to
      // all N shown") is the thread's last word approves exactly the roles that offer named, each through the page Apply's hash-bound
      // path. It takes the cardYes slot (everything after it already stands down for a claimed yes); no live offer: null, nothing new.
      const applyAllYes = !cardYes0 && applyAllYesOn(Deno.env) && !tapIn && !card && !mock && !asked && !which && !emailed && !outreachAns && !repliesAns && !cloud && !siteNo && !planned && !careerTask && !careerBatch && !host.isHostControlled(message, ctx) && (isApplyAllYes(message) || isConditionalYes(message))
        ? await (async () => {
          const live = await liveOfferRow(admin, tid); // the offer's message is the latest row, with no user turn after it
          // Re-review of #902 (1, D-MS-1): an offer a batch's digest was delivered after is not live; the yes approves nothing and
          // is asked, in one line, whether that offer is meant (applyAllYesTurn, shadowed).
          const behind = live ? null : await shadowedOfferRow(admin, tid);
          const last = live ?? behind;
          if (!last || !readOffer(last.meta)) return null;
          const jobDeps: JobDeps = { store: supabaseJobStore(admin), cards: supabaseCardStore(admin), tap: supabaseTapStore(admin), now: Date.now, env: Deno.env, events: supabaseEventStore(admin),
            facts: supabaseConfirmedFacts(admin), account: supabaseAccountStamp(admin) };
          const rd = applyReadiness({ profile: (ctx as any).profile ?? null, ask: (ctx as any).discovery?.lastAsk ?? null });
          // The resume must be on file with its confirmation events (career_resume_on_file, the card's rule); unknown counts as none.
          const onFile = (await resumeOnFileReader(admin, user.id)()) === true;
          const res = await applyAllYesTurn({ message, userId: user.id, now: Date.now(), last, shadowed: !!behind, deps: jobDeps, questions: supabaseQuestionStore(admin), resumeConfirmed: onFile, stoppedAt: supabaseStoppedAt(admin),
            prepare: (u) => reprepareQueued({ admin, userId: u, env: Deno.env, fetch: (i: any, init: any) => fetch(i, init) }) });
          if (!res) return null;
          // What it still needs from the person, asked ONE at a time and in the model's words (readiness_ask.ts, D-007), never code's:
          // a need that keeps roles from being prepared (apply_readiness.ts), else the employer's first open question.
          const parts: string[] = [res.reply];
          let asked1 = false;
          if (res.asks.unprepared || res.asks.questions) {
            const block = rd.ask_now.filter((n) => n.blocks === "apply");
            if (res.asks.unprepared && block.length && replyWriterOn(Deno.env)) {
              const aMeter = ledger.track(newMeter());
              const asked = await writeReadinessAsk({ readiness: { ...rd, ask_now: block }, message, channel: writerChannel((body as any)?.channel), model: (payload) => callModel(careerModelConfig(Deno.env), payload, { meter: aMeter, role: "chat" }) })
                .catch((e) => { console.error("apply-all readiness ask: no question this turn:", (e as Error)?.message ?? e); return null; });
              await ledger.record(aMeter);
              if (asked?.text) { parts.push(asked.text); res.meta = { ...res.meta, readiness_ask: { key: block[0].key } }; }
            } else if (res.asks.questions) {
              const q = await askNextOpenQuestion({ userId: user.id, threadId: tid, now: Date.now(), store: supabaseQuestionStore(admin) }).catch(() => null);
              if (q) { parts.push(q); asked1 = true; }
            }
          }
          return { ...res, parts, asked1, applyAll: true as const };
        })().catch((e) => { console.error("apply all by yes:", (e as Error)?.message ?? e); return null; })
        : null;
      const cardYes: any = cardYes0 ?? applyAllYes;
      // SUBMIT-STEER-1130: "did my application to Acme go through?", "where are my applications": answered from
      // career_apply_jobs, the one record of what was sent, code's like the card. Submitted is said only as recorded;
      // "confirmed" only when the employer confirmed it; an unreadable record is said, never guessed.
      // STEP 4 F1 (2026-10-25): "apply to the <role> role at <Company>" puts the open posting on file into the person's
      // own apply queue (career_apply_wanted), the queue the extension takes from and the server's prepare-ahead run
      // reads; code's, like the card. The reply says what was queued and that nothing is prepared, filled or sent by
      // it. No product ceiling (owner, 2026-10-22; CAPS-1390): only a daily pace the person set themselves is read, and
      // only on an apply ask; the once-per-employer guard and the card's approval stand.
      // SERIAL-1430 (b): "set my daily pace to N" / "no daily pace": the person's own number, kept only when the column holds
      // it (career_apply_pace_set refuses the rest and says the rule); code's, like the card.
      const paced = !tapIn && !card && !mock && !asked && !which && !emailed && !outreachAns && !repliesAns && !cloud && !cardYes && !siteNo && !planned && !careerTask && !careerBatch && !host.isHostControlled(message, ctx)
        ? await paceTurn({ message, userId: user.id, admin })
        : null;
      // The screens read the confirmed facts and what the person stated in chat ("I work at X" lands in statedFacts).
      // Real shapes: profile facts are { kind, text } (location, eligibility, education...), stated facts { kind, value }.
      const screenFactsNow = () => chatScreenFacts(CareerProfile.confirmedFacts((ctx as any).profile ?? {}), ((ctx as any).statedFacts?.facts ?? []) as any[]);
      const screenFacts = screenFactsNow();
      const employerAsk = supabaseEmployerAskStore(admin);
      // Review F2 (item 8): a change or send ask right after a draft was shown stays with that draft (career_staged.ts
      // draftContinuation). Read only for such a message: the thread's last reply, and whether it was a follow-up draft.
      // H2H fix 4 (docs/architect/INSTINCT-HEAD-TO-HEAD.md C4 t6): a draft the brain itself showed ("Draft: Hi Maya, ...") is the
      // draft too; "Make it warmer." was answered "there's no draft in this chat" with a cover letter brought in.
      const draftThread = draftContinuation(message) ? await (async () => {
        const r = await admin.from("agent_messages").select("meta,content").eq("thread_id", tid).eq("role", "assistant").order("id", { ascending: false }).limit(1);
        const last = r.error ? null : r.data?.[0];
        const intent = last?.meta?.intent ?? null;
        return intent === FOLLOWUP_INTENT || intent === "agent" && /^\s*draft\s*:/i.test(String(last?.content ?? ""));
      })().catch(() => false) : false;
      if (draftThread) (ctx as any)._draftThread = true;
      // SERIAL-1490/1491: "is X where you work now?" is answered by the next yes or no while that question is this thread's
      // last word: no queues exactly that posting once, yes keeps it out; the same answer again is told it stands.
      const feature1 = feature1Deps({ admin, userId: user.id, env: Deno.env, fetch: (i, init) => fetch(i, init), posting: (id) => supabasePostingsDb(admin).get(id) });
      // F09: the person's answer to the posting screen's question (meta.screen_ask on the thread's last reply) is saved as a
      // confirmed profile fact, and the held postings are screened again with it (career_apply_screen_answer.ts).
      const screenAns = tapIn ? await (async () => {
          const last = await employerAsk.lastAssistant(tid);
          if (!(ctx as any).profile) (ctx as any).profile = CareerProfile.createProfile({});
          return await screenTapTurn({
            qid: tapIn.qid, answer: tapIn.answer, now: Date.now(), last: last as any, profile: (ctx as any).profile, addFact: (p: any, f: any) => CareerProfile.addFact(p, f),
            rerun: (held) => applyTurn({
              ...feature1.apply, message: "apply to all of them", userId: user.id, now: Date.now(), postings: supabasePostingsDb(admin), wants: supabaseWantStore(admin), paused: (ctx as any).globalPause?.set === true,
              apps: () => supabaseApplications(admin)(user.id), facts: screenFactsNow(), limits: paceReader(admin, user.id), employerAnswers: () => employerAsk.answers(tid),
              shortlist: held.map((h) => ({ id: h.job_id ?? undefined, title: h.title, company: h.company, location: "", url: h.url })) as any,
            }),
          });
        })().catch((e) => { console.error("screen tap turn:", e?.message ?? e); return { reply: TAP_STALE_REPLY, status: "stale", intent: TAP_INTENT, saved: [] } as any; })
        : !card && !mock && !asked && !which && !emailed && !outreachAns && !repliesAns && !cloud && !cardYes && !paced && !siteNo && !planned && !careerTask && !careerBatch && !host.isHostControlled(message, ctx)
        ? await (async () => {
          const last = await employerAsk.lastAssistant(tid);
          if (!(last?.meta as any)?.screen_ask) return null;
          if (!(ctx as any).profile) (ctx as any).profile = CareerProfile.createProfile({});
          return await screenAnswerTurn({
            message, recent: recentUser, now: Date.now(), last: last as any, profile: (ctx as any).profile, addFact: (p: any, f: any) => CareerProfile.addFact(p, f),
            rerun: (held) => applyTurn({
              ...feature1.apply, message: "apply to all of them", userId: user.id, now: Date.now(), postings: supabasePostingsDb(admin), wants: supabaseWantStore(admin), paused: (ctx as any).globalPause?.set === true,
              apps: () => supabaseApplications(admin)(user.id), facts: screenFactsNow(), limits: paceReader(admin, user.id), employerAnswers: () => employerAsk.answers(tid),
              shortlist: held.map((h) => ({ id: h.job_id ?? undefined, title: h.title, company: h.company, location: "", url: h.url })) as any,
            }),
          });
        })().catch((e) => { console.error("screen answer turn:", e?.message ?? e); return null; })
        : null;
      const employerAnsOnly = !tapIn && !card && !mock && !asked && !which && !emailed && !outreachAns && !repliesAns && !cloud && !cardYes && !paced && !siteNo && !planned && !careerTask && !careerBatch && !host.isHostControlled(message, ctx)
        ? await employerAnswerTurn({ message, userId: user.id, threadId: tid, now: Date.now(), store: employerAsk, wants: supabaseWantStore(admin), paused: (ctx as any).globalPause?.set === true,
            apps: () => supabaseApplications(admin)(user.id), facts: screenFacts, limits: paceReader(admin, user.id), employerAnswers: () => employerAsk.answers(tid),
            posting: (id) => supabasePostingsDb(admin).get(id) })
          .catch((e) => { console.error("employer answer turn:", e?.message ?? e); return null; })
        : null;
      const employerAns = (screenAns as any) ?? employerAnsOnly;
      // FEATURE 1: apply from chat (career_apply_from_chat.ts). The apply turn below also resolves positions ("apply to 1
      // and 3", "the 2nd one") on the thread's last list, refuses a listed posting closed or not found on file and every
      // posting when no confirmed resume is on file, asks the worker's prepare-ahead for exactly the rows queued (only with
      // CAREER_PREPARE_AHEAD_URL set; off by default) and starts its reply with the coverage ("3/3 queued; ..."). After the
      // router's batch turn, an answer it recorded in chat is recorded on the matching open queue question as well
      // (career_apply_answers_for reads it). Nothing is approved or sent here: only the card's tap does that.
      // FEATURE 1 end
      // BILLING BY TEXT (owner, 2026-10-27): "what am I paying", "cancel my plan", "my invoices" (career_billing.ts). Before
      // FEATURE 17, so "cancel my plan" is billing and "cancel my application to X" stays the cancel turn's. The price and
      // dates only from the person's own user_subscriptions row; a cancel only on an exact "yes" to the exact payload the
      // ask showed (hash-bound, the thread's last word), once, at period end; receipts with Stripe's own links. The key is
      // read here and never printed; without it billing is said to be unreachable.
      const billing = !card && !mock && !asked && !which && !emailed && !outreachAns && !repliesAns && !cloud && !cardYes && !paced && !employerAns && !siteNo && !planned && !careerTask && !careerBatch && !host.isHostControlled(message, ctx)
        ? await billingTurn({ message, userId: user.id, threadId: tid, now: Date.now(), store: supabaseBillingStore(admin), stripe: stripeFromEnv(fetch, Deno.env.get("STRIPE_SECRET_KEY")) })
          .catch((e) => { console.error("billing turn:", (e as Error)?.message ?? e); return null; })
        : null;
      // END BILLING BY TEXT
      // FEATURE 17: "cancel my application to X" / "don't apply to X": withdrawn before it is sent (career_hosted_prepare.ts).
      const cancelled = !billing && !card && !mock && !asked && !which && !emailed && !outreachAns && !repliesAns && !cloud && !cardYes && !paced && !employerAns && !siteNo && !planned && !careerTask && !careerBatch && !host.isHostControlled(message, ctx)
        ? (await cancelTurn({ message, userId: user.id, admin }).catch((e) => { console.error("feature 17 cancel:", (e as Error)?.message ?? e); return null; }))
          // C21/C22: "undo" / "cancel that" right after an approval: the latest approved application or email, cancelled while it
          // has not gone out, else said plainly that it already went (career_undo.ts). Code's, like the cancel.
          ?? (await undoTurn({ message, userId: user.id, threadId: tid, now: Date.now(), store: supabaseUndoStore(admin) }).catch((e) => { console.error("undo turn:", (e as Error)?.message ?? e); return null; }))
        : null;
      // END FEATURE 17
      // APPLY HERE (apply_here.ts, Telegram): the link(s) or "apply to this" resolved and screened, no queueing; the tap on the one Apply
      // button queues or approves the exact payload. CAREER_APPLY_HERE=off turns off ONLY this intake (the one-line reply and the Apply button): the applyTurn below then answers as before.
      // It does NOT bring back attachments: the no-download default (attach_tool.ts, research_reply.ts attach) is separate and stays on.
      // D-061 G1: a posting link with a question beside it ("is this still open? <link>") is the brain's to read, not the apply
      // intake; a bare "apply here <link>" or a pasted link alone stays code's.
      const g1LinkQuestion = questionShaped(message.replace(/https?:\/\/\S+/gi, " "));
      const hereOut = !noApply && !g1LinkQuestion && Deno.env.get("CAREER_APPLY_HERE") !== "off" && writerChannel((body as any)?.channel) === "telegram" && !billing && !cancelled && !card && !mock && !asked && !which && !emailed && !outreachAns && !repliesAns && !cloud && !cardYes && !paced && !employerAns && !siteNo && !planned && !careerTask && !careerBatch && !host.isHostControlled(message, ctx)
        ? await applyHereTurn({ message, now: Date.now(), db: supabasePostingsDb(admin), fetchFeed: boardFetchFeed((i, init) => fetch(i, init).then(asAsked), { timeoutMs: 8000, personLink: true }),
          readWorkday: (u) => readWorkdayPosting(u, { fetch: fetchAsAsked(), userAgent: `Trainee posting reader (contact: ${Deno.env.get("INGEST_CONTACT_EMAIL") || "unset"})` }), // D-062
            apps: () => supabaseApplications(admin)(user.id), facts: screenFacts,
            last: (() => { const l = (loaded.snapshot as any)?.stores?.discovery?.lastShortlist; return Array.isArray(l) && l.length === 1 ? l[0] : null; })() })
          .catch((e) => { console.error("apply here:", (e as Error)?.message ?? e); return null; })
        : null;
      if (hereOut?.hits.length) turnPostings = hereOut.hits;
      // R9-G (e2e E18): "apply to the <role> role at <Co> and email <name> there about it": the apply half goes to the apply
      // turn and the email half to the networking turn below, each with its own approval (career_compound_ask.ts).
      const reach = hereOut ? null : applyAndReachOf(message);
      // R9-G (e2e E09): "tailor my resume for the <role> role at <Co> and apply with it": the apply half here, the tailor half
      // through the router once the application is queued (below, in the apply answer).
      const tailorApply = hereOut || reach ? null : tailorAndApplyOf(message);
      // R9-G2 (E09): the tailor half runs FIRST, so its PDF is kept for that posting (career_apply_posting_resume_put) before
      // the apply half asks for preparation: the hosted preparation then sends that tailored file for that posting, and its
      // card names it. The router's tailor, then FEATURE 4's rewrite, exactly as every router tailor turn below.
      let tailorHalf: any = null, tailoredKept: { sha: string; filename: string; jobId: string } | null = null;
      if (tailorApply && !billing && !cancelled && !card && !mock && !asked && !which && !emailed && !outreachAns && !repliesAns && !cloud && !cardYes && !paced && !employerAns && !siteNo && !planned && !careerTask && !careerBatch && !host.isHostControlled(message, ctx)) {
        await ensurePool(tailorApply.tailor);
        let tr: any = clock.sync("router", () => host.runTurn(tailorApply.tailor, ctx));
        if (tr?.intent === "career_tailor" && tr.result?.tailorDoc) {
          const rwMeter = ledger.track(newMeter());
          const voiceSamples = (ctx as any).outreach?.voiceSamples ?? null;
          const rw = await tailorRewriteTurn({ out: tr, profile: (ctx as any).profile ?? null, on: rewriteOn(Deno.env),
            model: (payload) => callModel(careerModelConfig(Deno.env), payload, { meter: rwMeter, role: "chat" }),
            voice: Array.isArray(voiceSamples) && voiceSamples.length ? CareerWriting.extractVoiceProfile(voiceSamples) : null })
            .catch((e) => { console.error("tailor rewrite:", e?.message ?? e); return null; });
          if (rw?.summary) { tr = rw.out; agentMeta = { ...(agentMeta || {}), tailor_rewrite: rw.summary }; }
          await ledger.record(rwMeter);
        }
        if (tr?.intent === "career_tailor" && tr.result?.artifact) {
          tailorHalf = tr;
          const art = tr.result.artifact, pdf = art?.pdf;
          const jobId = typeof art?.jobId === "string" ? art.jobId : null;
          if (jobId && pdf && typeof pdf.base64 === "string" && pdf.base64) {
            // Named so the card tells it from their kept file at a glance: "<their file name>_tailored_<Company>.pdf".
            const co = String(art.company || "").replace(/\([^)]*\)/g, " ").replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40);
            const stem = String(pdf.filename || "Resume").replace(/\.pdf$/i, "").replace(/[^A-Za-z0-9_-]+/g, "_").replace(/^[._]+/, "").slice(0, 120) || "Resume";
            const filename = `${stem}${/tailored/i.test(stem) ? "" : "_tailored"}${co && !stem.includes(co) ? `_${co}` : ""}.pdf`;
            const r = await admin.rpc("career_apply_posting_resume_put", { p_user: user.id, p_posting: jobId, p_filename: filename, p_b64: pdf.base64 });
            if (r.error) console.error("posting resume:", r.error.message);
            else if (typeof r.data === "string" && /^[0-9a-f]{64}$/.test(r.data)) tailoredKept = { sha: r.data, filename, jobId };
          }
        }
      }
      const queued: any = hereOut ? { reply: hereOut.reply, intent: APPLY_QUEUE_INTENT, status: hereOut.status } : (overCapLinks !== null && !siteNo && !planned) || (!noApply && !hypotheticalOf(message) && !billing && !cancelled && !card && !mock && !asked && !which && !emailed && !outreachAns && !repliesAns && !cloud && !cardYes && !paced && !employerAns && !siteNo && !planned && !careerTask && !careerBatch && !host.isHostControlled(message, ctx))
        ? await applyTurn({
          ...feature1.apply,
          // FEATURE E2E: a pasted posting link (or a role at a registered board) read from the ATS's public API on demand
          // and stored as the ingest stores it (career_apply_link.ts). CAREER_APPLY_LINK=off turns the read off.
          link: Deno.env.get("CAREER_APPLY_LINK") === "off" ? null
            : { db: supabasePostingsDb(admin), fetchFeed: boardFetchFeed((i, init) => fetch(i, init).then(asAsked), { timeoutMs: 8000, personLink: true }),
              // Links not read within the turn's budget are kept for "keep going" (career_apply_chat.ts LINK_READ_BUDGET_MS).
              pending: supabaseLinkPending(admin) },
          // An over-cap list is read by code as its links alone, so what was typed is passed only when the turn reads it as typed.
          message: overCapLinks ?? reach?.apply ?? tailorApply?.apply ?? message, ...(overCapLinks !== null || reach?.apply || tailorApply?.apply ? {} : { typed: typedMessage }),
          userId: user.id, now: Date.now(), postings: supabasePostingsDb(admin), wants: supabaseWantStore(admin), paused: (ctx as any).globalPause?.set === true,
          apps: () => supabaseApplications(admin)(user.id),
          facts: screenFacts,
          // The batch ask ("apply to these") reads the postings this thread last listed, as the router kept them.
          shortlist: (loaded.snapshot as any)?.stores?.discovery?.lastShortlist ?? null,
          limits: paceReader(admin, user.id),
          employerAnswers: () => employerAsk.answers(tid),
          // R10 fix 12: "the top three" from a shorter list: the thread's last city search, one step wider (its metro area),
          // each role re-checked open on its own page; named beside the list, never queued (career_apply_chat.ts nearby).
          nearby: async (want, listed) => {
            const prev = (loaded.snapshot as any)?.stores?.discovery?.lastAsk;
            if (!prev || typeof prev.role !== "string" || !prev.place || prev.area || prev.remoteOnly || !METRO[String(prev.place).toLowerCase()] || want < 1) return [];
            const zone = await readPersonZone(admin, user.id, (ctx as any).profile ?? null).catch(() => null);
            const n = Math.min(10, want + listed.length);
            const found = await searchJudgeTurn({ clock, message, ask: { ...prev, area: true, keep: [], verify: true, want: n }, userId: user.id, now: Date.now(), profile: (ctx as any).profile ?? null,
              sources: supabaseSearchSources(admin, { cpu: (stage, fn) => clock.sync(stage, fn), window: postings, jobs: { roleFamily: CareerJobs.roleFamily, seniorityBand: CareerJobs.seniorityBand, stripHtml: CareerJobs.stripHtml } }),
              judge: { on: false }, canSubmit: canSubmitByHost, show: n, tz: zone?.tz ?? null, want: n,
              openCheck: linkChecker(fetchAsAsked() as typeof fetch, { ashby: "posting", userAgent: `Trainee job link check (contact: ${Deno.env.get("INGEST_CONTACT_EMAIL") || "unset"})` }) });
            const seen = new Set(listed.map((e) => String(e.id ?? "")).filter(Boolean));
            return (found?.picked ?? []).filter((x) => x.posting && x.checked?.state === "live" && !seen.has(String(x.posting.job_id))).slice(0, want)
              .map((x) => ({ id: x.posting!.job_id, title: x.posting!.title, company: x.posting!.company, location: x.posting!.location, url: x.posting!.url }));
          },
        })
        : null;
      // FEATURE 14: receipts (D-024, G6). "show me the receipt for Stripe", "what did you send to Acme": the receipt the
      // database wrote when the application finished (career_apply_receipts), the person's own only, read by code; what was
      // sent field by field with each answer's fact, where and when, the hashes, the employer's words, and the pictures of
      // the proof attached through the channel artifact path. Nothing is sent or changed by it.
      const receiptAns = !g1Brain && !activityAsk(message) && !billing && !card && !mock && !asked && !which && !emailed && !outreachAns && !repliesAns && !cloud && !cardYes && !paced && !employerAns && !queued && !siteNo && !planned && !careerTask && !careerBatch && !host.isHostControlled(message, ctx)
        ? await receiptTurn({ message, userId: user.id, now: Date.now(), read: supabaseReceipts(admin) }).catch((e) => { console.error("receipt turn:", e?.message ?? e); return null; })
        : null;
      // END FEATURE 14
      // WO-107 (F3): "where are my applications" / "did my application to X go through" / "where do I stand with X", "who
      // emailed me" / "any news from X", "what follow-ups are due": one read model (the queue, the mail events, every
      // thread's tracker, the mail drafts), each record's line named, an unreadable one said. The queue-only status turn
      // below stays as the fallback when the reader itself fails.
      // FEATURE 8: inbox awareness and follow-ups that can be sent (career_inbox_followups.ts). "check my email now" / "I
      // connected my Gmail": one run of the scheduled mail tracking for this person (CAREER_MAIL_TRACKING=on). "send the
      // follow-up to X": the due or drafted follow-up as one email card (outreach store, hash-bound); "yes" while it is the
      // last word sends exactly it once from their Gmail, only with CAREER_EMAIL_SEND=on and gmail.send.
      const f08Stores = supabaseFollowupStores(admin), f08Grant = careerGrant(admin, Deno.env, fetch);
      const f08 = !billing && !card && !mock && !asked && !which && !emailed && !outreachAns && !repliesAns && !cloud && !cardYes && !paced && !employerAns && !queued && !receiptAns && !siteNo && !planned && !careerTask && !careerBatch && !host.isHostControlled(message, ctx)
        ? await followupTurn({ message, userId: user.id, threadId: tid, now: Date.now(), deps: { paused: (ctx as any).globalPause?.set === true,
            read: supabaseStanding(admin), outreach: outreachStore, events, lastAssistant: f08Stores.lastAssistant, addressOnRecord: f08Stores.addressOnRecord,
            name: () => ((ctx as any).profile?.basics?.name ?? null), markSent: f08Stores.markSent,
            mailOn: chatSwitches(Deno.env).mailTracking,
            readNow: (u) => mailNow({ userId: u, now: Date.now(), store: supabaseMailStore(admin), cursor: f08Stores.cursor, read: gmailReadNow(f08Grant, fetch, admin), confirm: supabaseConfirmStore(admin) }),
            sendOn: chatSwitches(Deno.env).emailSend, canSend: async (u, from?: string | null) => !!(await (from ? accountToken({ ...f08Grant, admin }, CAREER_SEND_SCOPE)(u, from) : sendToken(u))), sendConsent: sendConsentFor,
            // D-062: a reply (t) goes from the account its card names, and only from it: no named account sends only when the
            // person has exactly one (ownSendToken refuses otherwise; never "the first grant"). A follow-up card (no t) is unchanged.
            send: countSend(turnEffects, (u: string, m: any, t?: any) => gmailSender({ fetch, token: (uu: string) => (t ? ownSendToken({ ...f08Grant, admin }, CAREER_SEND_SCOPE)(uu, t.from ?? null) : sendToken(uu)) }).send(u, m, t)),
            sendAccounts: async (u) => (await googleAccounts(admin, u)).filter((a) => a.can_send).map((a) => a.mailbox),
            findSent: sentFinder({ fetch, token: accountToken({ ...f08Grant, admin }, GMAIL_READONLY) }), connectAsk: missingIntegration("gmail"), readGrant: gmailReadGrant(admin),
          } }).catch((e) => { console.error("follow-up turn:", e?.message ?? e); return null; })
        : null;
      // ROUTING SCENARIOS (2026-10-29): an email-status ask ("where are my emails", "email status", "any update on my emails")
      // is the send rail's (outreachStatus below), never the standing, application-status or networking turn's: before, "email
      // status" drafted an email to a person named "status" and "any update on my emails" read the application inbox.
      const emailAsk = emailStatusAsk(message);
      const stood = !g1Brain && !emailAsk && !billing && !f08 && !card && !mock && !asked && !which && !emailed && !outreachAns && !repliesAns && !cloud && !cardYes && !paced && !employerAns && !queued && !receiptAns && !siteNo && !planned && !careerTask && !careerBatch && !host.isHostControlled(message, ctx)
        ? await standingTurn({ message, userId: user.id, now: Date.now(), read: supabaseStanding(admin) }).catch((e) => { console.error("standing turn:", e?.message ?? e); return null; })
          // REQS DOC 2: reminders the person sets ("remind me tomorrow at 9am to ..."), and "any update?" / "what's waiting
          // on me?" from the situation read at the top of the turn; each answers only its own asks, before the router.
          ?? await reminderTurn({ message, userId: user.id, now: Date.now(), store: supabaseReminderStore(admin) }).catch((e) => { console.error("reminder turn:", e?.message ?? e); return null; })
          ?? overviewTurn({ message, situation, now: Date.now() })
        : null;
      const status = !g1Brain && !emailAsk && !billing && !f08 && !card && !mock && !asked && !which && !emailed && !outreachAns && !repliesAns && !cloud && !cardYes && !paced && !queued && !stood && !receiptAns && !siteNo && !planned && !careerTask && !careerBatch && !host.isHostControlled(message, ctx)
        ? await applicationsTurn({ message, userId: user.id, now: Date.now(), read: supabaseApplications(admin) })
        : null;
      // FEATURE 17: a status answer also says where each posting they asked for stands before it is on the queue.
      await withPending(stood ?? status, message, { admin, userId: user.id, statusAsk }).catch((e) => console.error("feature 17 pending:", (e as Error)?.message ?? e));
      // END FEATURE 17
      // FEATURE 10: networking from chat. A contacts CSV pasted or attached (`attachments`: [{ name, mime, text }]) is
      // imported into the thread's contacts; "who do I know at X" answers from them; "email Maya at X about ..." drafts
      // from confirmed facts (draftFor) onto the outreach batch that outreachTurn answers, one approval per exact message.
      // Only addresses in the person's own contacts; the model writes only with CAREER_NETWORKING_DRAFT=on (metered).
      // Nothing is sent here: sending stays career-proactive's, behind CAREER_OUTREACH_SEND.
      const netMeter = ledger.track(newMeter());
      // D-061 G1, G10 (D-059): "draft a note to X, don't send" asks for a draft, not code's send-ready outreach batch: the brain
      // writes it (draft_outreach and draft_followup check it in code), shown as a draft, nothing sent. A message carrying an
      // attachment (a contacts file to import) stays code's.
      const g1SendDraft = boundaryOf(message) === "send" && G1_WRITE_ASK.test(message) && !(Array.isArray(body.attachments) && body.attachments.length);
      // Spec F.2: a research ask that says not to contact anyone never starts networking (a people list, intros, outreach).
      const networking = !(g1Brain && !(Array.isArray(body.attachments) && body.attachments.length)) && !g1SendDraft && !researchOverAction(message) && !draftThread && !emailAsk && !billing && !card && !mock && !asked && !which && !emailed && !outreachAns && !repliesAns && !cloud && !cardYes && !paced && !employerAns && (!queued || (!!reach && !queued.ask?.length)) && !f08 && !stood && !status && !receiptAns && !siteNo && !planned && !careerTask && !careerBatch && !host.isHostControlled(message, ctx)
        ? await networkingTurn({ message: queued && reach ? reach.outreach : message, userId: user.id, threadId: tid, now: Date.now(), state: ctx as unknown as Record<string, unknown>, store: outreachStore, events, postings: supabaseReferralPostings(admin),
            attachments: Array.isArray(body.attachments) ? (body.attachments as any[]).filter((a) => a && typeof a === "object").map((a) => ({ name: String(a.name ?? "contacts.csv"), mime: typeof a.mime === "string" ? a.mime : "", text: typeof a.text === "string" ? a.text : null })) : [],
            model: chatSwitches(Deno.env).networkingDraft ? (payload: any) => callModel(careerModelConfig(Deno.env), payload, { meter: netMeter, role: "chat" }) : null,
            previousAsk: async () => {
              const r = await admin.from("agent_messages").select("content").eq("thread_id", tid).eq("role", "user").order("id", { ascending: false }).limit(1);
              return r.error ? null : (r.data?.[0]?.content ?? null);
            },
            // R2: a follow-up reminder is promised as a text only when the scheduled push is on AND the person has a
            // channel it can reach (career_outbox_claim delivers only through channel_target).
            reminderPush: chatSwitches(Deno.env).followupReminders,
            textingChannel: async () => {
              const r = await admin.from("channel_contacts").select("channel").eq("user_id", user.id).eq("opted_out", false).order("home", { ascending: false }).limit(1);
              if (r.error) throw new Error(`read your texting channel: ${r.error.message}`);
              return r.data?.[0]?.channel ?? null;
            },
            // D-033 people finding: the LinkedIn export, Gmail correspondents (the career grant's read scope), pages, intros.
            // D-MN-3 people discovery: web search + public pages when CAREER_PEOPLE_SEARCH=on; off, the reply says so.
            people: supabasePeopleDeps(admin, { fetch, token: careerTokenFor(f08Grant, PEOPLE_READ_SCOPE), introPush: chatSwitches(Deno.env).introPush, env: (k) => Deno.env.get(k) }) })
          .catch((e) => { console.error("networking turn:", e?.message ?? e); return null; })
        : null;
      await ledger.record(netMeter);
      // END FEATURE 10
      // FEATURE 12: offers and negotiation backed by market numbers (career_offer_chat.ts). "I got an offer from X for $Y
      // as a Z in City", "is $95k good for a data analyst in Chicago", "compare my two offers", "help me negotiate": the
      // offer placed against DOL LCA, BLS OEWS and the pay open postings on file state (a median only from 5 or more), and
      // the counter drafted on a card that cites it. Code's, before the router; nothing is sent. The thread keeps its
      // offers in the offerBenchmark store, which the snapshot carries and an erase clears.
      const offered = !g1Brain && !billing && !card && !mock && !asked && !which && !emailed && !outreachAns && !repliesAns && !cloud && !cardYes && !paced && !employerAns && !queued && !f08 && !stood && !status && !networking && !receiptAns && !siteNo && !planned && !careerTask && !careerBatch && !host.isHostControlled(message, ctx)
        ? await offerChatTurn({ message, now: Date.now(), state: (ctx as any).offerBenchmark ?? null, postings: supabasePostingsDb(admin) })
          .catch((e) => { console.error("offer turn:", e?.message ?? e); return null; })
        : null;
      if (offered?.state) (ctx as any).offerBenchmark = offered.state;
      // D-078: a reading shown for the person's yes lives for one turn. A turn another handler answered drops it, so a yes
      // after another turn confirms nothing.
      else if ((ctx as any).offerBenchmark?.shown) (ctx as any).offerBenchmark = { ...(ctx as any).offerBenchmark, shown: null };
      const offerAns = offered?.answer ?? null;
      // END FEATURE 12
      // REQS DOC 1 (Q21, Q249, Q34): "what did you do today", "what did you send this week", "how many applications did you
      // send": counts from the application queue and the email log in the person's own day, the window and the counting
      // method said (career_activity.ts). Read only; a record that cannot be read is named and not counted.
      const activity = !g1Brain && !billing && !card && !mock && !asked && !which && !emailed && !outreachAns && !repliesAns && !cloud && !cardYes && !paced && !employerAns && !queued && !f08 && !stood && !status && !networking && !offerAns && !receiptAns && !siteNo && !planned && !careerTask && !careerBatch && !host.isHostControlled(message, ctx)
        ? await activityTurn({ message, userId: user.id, now: Date.now(), read: supabaseActivity(admin) }).catch((e) => { console.error("activity turn:", e?.message ?? e); return null; })
        : null;
      // REQS DOC 1 (Q83, Q196): "that's not what I asked", "you're not listening", "this is useless" with nothing else in the
      // message: the miss owned in one line, what the last answer was taken as (its recorded intent and search), and one
      // question (career_redo.ts). Read only. A message that carries the real ask after the complaint stays the router's.
      const redo = !activity && !billing && !card && !mock && !asked && !which && !emailed && !outreachAns && !repliesAns && !cloud && !cardYes && !paced && !employerAns && !queued && !f08 && !stood && !status && !networking && !offerAns && !receiptAns && !siteNo && !planned && !careerTask && !careerBatch && redoAsk(message) && !host.isHostControlled(message, ctx)
        ? await (async () => {
            const r = await admin.from("agent_messages").select("meta").eq("thread_id", tid).eq("role", "assistant").order("id", { ascending: false }).limit(1);
            if (r.error) console.error("redo turn: last reply unreadable:", r.error.message);
            return redoTurn({ message, lastIntent: r.error ? null : (r.data?.[0]?.meta?.intent ?? null), discovery: (ctx as any).discovery });
          })().catch((e) => { console.error("redo turn:", e?.message ?? e); return null; })
        : null;
      // MASS NETWORKING M1: "where are my emails" / "what's the status of my emails?": the send rail's own counts
      // (career_send_status) and the approved emails not on the rail; read only, nothing is sent or changed.
      const outreachStatus = !card && !mock && !asked && !which && !emailed && !outreachAns && !cloud && !cardYes && !paced && !employerAns && !queued && !f08 && !stood && !status && !networking && !offerAns && !receiptAns && !planned && !careerTask && !careerBatch && !host.isHostControlled(message, ctx)
        ? await outreachStatusTurn({ message, userId: user.id, rail: { rpc: (name, args) => admin.rpc(name, args) }, approvedNotQueued: async (u) => {
            const d = await admin.from("career_outreach_drafts").select("id").eq("user_id", u).eq("status", "approved").or("recipient->>kind.is.null,recipient->>kind.neq.mail_reply").limit(1000); // a mail reply is never on the rail
            if (d.error) throw new Error(`read approved drafts: ${d.error.message}`);
            const ids = (d.data ?? []).map((r: any) => r.id);
            const onRail = new Set<string>();
            for (let i = 0; i < ids.length; i += 100) { // short request URLs: 100 ids per read
              const q = await admin.from("career_send_queue").select("source_id").eq("user_id", u).eq("kind", "outreach").in("source_id", ids.slice(i, i + 100));
              if (q.error) throw new Error(`read the send queue: ${q.error.message}`);
              for (const r of q.data ?? []) onRail.add(r.source_id);
            }
            return ids.length - onRail.size;
          } }).catch((e) => { console.error("outreach status turn:", e?.message ?? e); return null; })
        : null;
      // FEATURE 13: staged brain release. With CAREER_BRAIN=staged, a turn that every code-first turn above passed on, and
      // that the router itself would answer only with advice or conversation, goes to the brain (career_staged.ts); every
      // action stays code's and the router still answers a model failure. D-035: staged is the committed release
      // (release_config.ts PRODUCTION_BRAIN), so CAREER_BRAIN unset serves it; CAREER_BRAIN=router is the emergency
      // rollback, and then it is never taken and the router answers exactly as before. Read lazily, only when the brain
      // test below is reached. With no model key configured the staged brain is never tried: the router answers, as it
      // does when the model fails (D-035).
      // Review of #790 (round 3): the marker of code's restore question, read only for a plain yes or no, and only while that
      // question is the thread's last word (liveOfferRow: the newest assistant row, no user turn after it). It lives one turn.
      const restoreAsk = plainAnswer(message) ? ((await liveOfferRow(admin, tid).catch(() => null))?.meta as any)?.restore_ask ?? null : null;
      const staged = stagedRoute({ env: Deno.env, message, ctx: ctx as unknown as Record<string, unknown>, host, structured: !!(careerTask || careerBatch), clock, restoreAsk });
      // A "judge prompt: ..." instruction is code's (judgePromptTurn), and without a model key the brain is never tried.
      // R10 WO-C: a follow-up that widens the last search ("include business analyst ... plus remote US internships") is a
      // search, code's: it never goes to the brain, and is never answered by a template a word in it happens to match.
      // F.1: so is "what is actually blocking the search?" (the last search, run again, with its evidenced blocker).
      const f5Widen = widenedAsk(message, (ctx as any).discovery) ?? blockerAsk(message, (ctx as any).discovery);
      const stagedReady = !isJudgePromptAsk(message) && !!careerModelConfig(Deno.env).apiKey && !f5Widen;
      // FEATURE GV (Google verification, 2026-10-26): "disconnect gmail" is answered by the connector framework above
      // (connAns), through the same _shared/google_disconnect.ts: revoked at Google, tokens, rows and mail rows deleted,
      // read back, and now pending sends cancelled. Before any other turn, on every channel.
      if (connAns) {
        out = { reply: connAns.reply, intent: connAns.intent, resultStatus: connAns.resultStatus, contained: false, handler: connAns.handler };
        if (connAns.meta) agentMeta = { ...(agentMeta || {}), ...connAns.meta };
      } else if (siteNo && !mock) { // a mock in progress keeps its answer (its guards are the card's, WO-025)
        out = { reply: siteNo.reply, intent: siteNo.intent, resultStatus: siteNo.status, contained: false, handler: "site_refused" };
      } else if (outlookAns) {
        out = { reply: outlookAns.reply, intent: outlookAns.intent, resultStatus: outlookAns.resultStatus, contained: false, handler: outlookAns.handler };
        if (outlookAns.meta) agentMeta = { ...(agentMeta || {}), ...outlookAns.meta };
      } else if (planned) { // TASK PLANNER: each step's own reply, in order; a waiting prompt a step left is the thread's last word
        if (codeTurn) flowCtx.note = noteForCodeTurn(flowCtx.note); // the safety text says "never in chat" once
        out = { reply: planned.reply, intent: planned.intent, resultStatus: planned.resultStatus, contained: false, handler: crisisText ? "crisis" : codeTurn ? "code_in_chat" : resumeAns ? "resume_task" : "planner", parts: planned.parts,
          ...(planned.documents.length ? { result: { documents: planned.documents } } : {}) };
        agentMeta = planned.meta;
      } else if (card && (card as any).handoff) {
        const h = (card as any).handoff;
        out = { reply: h.reply, intent: h.intent, resultStatus: h.status, contained: false, handler: "handoff" };
        // The exact-answers card's id and hash ride the reply: the next yes in this thread answers that card and no other.
        if (h.meta) agentMeta = { ...(agentMeta || {}), ...h.meta };
      } else if (card) {
        // A card still waiting for its answer stays this thread's last word (D-MS-1: also after "wait", an unclear reply
        // or a number not on it); an answered one does not.
        const waiting = cardWaiting(card);
        out = { reply: card.reply, intent: cardIntent(card), resultStatus: card.status, contained: false, handler: "cards", ...(card.parts ? { parts: card.parts } : {}) };
        // SERIAL-1451: the waiting card's id rides the reply, so the next yes in this thread answers this card and no other.
        if (waiting && card.card_id) agentMeta = { card_id: card.card_id };
        // R9-G (e2e E18): the card answered, and the same message that asked for this application also asked for an email
        // that is still waiting in this thread: that draft batch is shown again, exactly as drafted, so it is the thread's
        // last word and "send 1" answers it. Its approval is its own; the card's answer approved nothing in it.
        if (!waiting && out.intent === CARD_ANSWER_INTENT) {
          const again = await compoundOutreachAgain({ admin, threadId: tid, now: Date.now(),
            waiting: async () => (await outreachStore.latestBatch(user.id)).some((d: any) => d.status === "shown" && (!d.thread_id || d.thread_id === tid)),
            show: () => outreachTurn({ message: "show drafts", userId: user.id, threadId: tid, now: Date.now(), store: outreachStore, events }) })
            .catch((e) => { console.error("compound outreach:", (e as Error)?.message ?? e); return null; });
          if (again) {
            const parts = card.parts || again.parts ? [...(card.parts ?? [card.reply]), ...(again.parts ?? [again.reply])] : null;
            out = { ...out, reply: `${card.reply}\n\nThe email you asked for in the same message is still waiting for your approval:\n\n${again.reply}`, intent: again.intent, ...(parts ? { parts } : {}) };
          }
        }
      } else if (mock) {
        // The mock's own intent: MOCK_INTENT while its question waits, so only then is the next text an answer.
        out = { reply: mock.reply, intent: mock.intent, resultStatus: mock.status, contained: false, handler: "mock" };
      } else if (asked) {
        // Questions shown, or some still open after an answer, stay this thread's last word so "2 yes" answers them; so does
        // every draft turn (a draft shown waits for "use 2"; a refused or failed one leaves the question open).
        const waiting = ["shown", "partial", "answered_next"].includes(asked.status) || asked.status.startsWith("draft");
        out = { reply: asked.reply, intent: waiting ? QUESTIONS_INTENT : "career_apply_questions_answer", resultStatus: asked.status, contained: false, handler: "questions" };
      } else if (which) {
        // A number not on the list leaves the ask waiting; anything else answered it.
        out = { reply: which.reply, intent: which.status === "not_on_list" ? CONFIRM_INTENT : "career_apply_confirm_answer", resultStatus: which.status, contained: false, handler: "confirm" };
      } else if (emailed) {
        // A card waiting for its yes is this thread's last word, by its id (meta.email_card): a yes counts only for the card
        // this reply showed. Anything else answered it, and leaves no email waiting.
        out = { reply: emailed.reply, intent: emailed.waiting ? EMAIL_INTENT : "career_apply_email_answer", resultStatus: emailed.status, contained: false, handler: "email" };
        if (emailed.waiting && emailed.card_id) agentMeta = { email_card: emailed.card_id };
      } else if (outreachAns) {
        out = { reply: outreachAns.reply, intent: outreachAns.intent, resultStatus: outreachAns.status, contained: false, handler: contactAns ? "contact" : "outreach", ...(outreachAns.parts ? { parts: outreachAns.parts } : {}) };
        if (contactAns?.meta) agentMeta = { ...(agentMeta || {}), ...contactAns.meta }; // the card waiting for its yes
      } else if (repliesAns) {
        out = { reply: repliesAns.reply, intent: repliesAns.intent, resultStatus: repliesAns.status, contained: false, handler: "outreach_replies" };
      } else if (cloud) {
        out = { reply: cloud.reply, intent: cloud.intent, resultStatus: cloud.status, contained: false, handler: "cloud" };
      } else if (cardYes?.applyAll) {
        // The yes approved the offer's roles (or said why not); the offer is spent, so a second yes is nothing new.
        out = { reply: cardYes.reply, intent: cardYes.asked1 ? QUESTIONS_INTENT : APPLY_ALL_INTENT, resultStatus: cardYes.status, contained: false, handler: "apply_all_yes", ...(cardYes.parts.length > 1 ? { parts: cardYes.parts } : {}) } as typeof out;
        agentMeta = { ...cardYes.meta };
      } else if (cardYes) {
        // The card stays the last word, so the app shows it again; its Approve is the only way anything is sent.
        out = { reply: cardYes.reply, intent: CLOUD_CARD_INTENT, resultStatus: cardYes.status, contained: false, handler: "cloud_card" };
        agentMeta = { career_approval_card_id: cardYes.card_id, open_card: cardYes.card_id };
      } else if (paced) {
        out = { reply: paced.reply, intent: paced.intent, resultStatus: paced.status, contained: false, handler: "apply_pace" };
      } else if (employerAns) {
        // The question stays the thread's last word while any posting is still unanswered; the answers ride the reply.
        out = { reply: employerAns.reply, intent: employerAns.intent, resultStatus: employerAns.status, contained: false, handler: "apply_employer" };
        agentMeta = { ...(employerAns.answers?.length ? { employer_answers: employerAns.answers } : {}), ...(employerAns.pending?.length ? { employer_question: employerAns.pending } : {}), ...((employerAns as any).meta ?? {}) };
        if (employerAns.intent === EMPLOYER_ANSWER_INTENT && !employerAns.answers?.length) agentMeta = null;
      } else if (billing) {
        // A cancel waiting for its yes is this thread's last word, its exact payload on the reply (meta.billing_cancel).
        out = { reply: billing.reply, intent: billing.intent, resultStatus: billing.status, contained: false, handler: "billing" };
        if (billing.meta) agentMeta = billing.meta;
      } else if (cancelled) { // FEATURE 17
        out = { reply: cancelled.reply, intent: cancelled.intent, resultStatus: cancelled.status, contained: false, handler: "apply_cancel" };
      } else if (queued) {
        // SERIAL-1490: a posting held back by "is X where you work now?" makes the question this thread's last word, with
        // the postings it is about on the reply, so the next yes or no answers exactly them.
        const asking = !!queued.ask?.length;
        out = { reply: queued.reply, intent: asking ? EMPLOYER_ASK_INTENT : queued.intent, resultStatus: queued.status, contained: false, handler: "apply_queue" };
        if (asking) agentMeta = { employer_question: queued.ask };
        // R9-G: the email half of the same message, drafted by the networking turn: both answers, the draft batch last, so
        // "send 1" answers it (OUTREACH_INTENT). The application keeps its own card and its own yes.
        if (reach && networking) {
          const parts = networking.parts ? [queued.reply, ...networking.parts] : null;
          out = { reply: `${queued.reply}\n\n${networking.reply}`, intent: networking.intent, resultStatus: networking.status, contained: false, handler: "apply_queue", ...(parts ? { parts } : {}) };
          agentMeta = { ...(agentMeta ?? {}), compound_outreach: true };
        }
        // R9-G (e2e E09): the tailor half of the same message, by the router's own tailor (truth-checked, its PDF rides the
        // turn's documents). The application's card names the resume file the application sends, exactly; the hosted
        // application sends the resume file the person keeps for the cloud (prepare-runner.ts keptResume), so the reply says
        // so rather than implying the tailored copy goes with it.
        if (tailorApply && !asking && tailorHalf && (queued.status === "queued" || queued.status === "already")) {
          // R9-G2 (E09): the card names the exact file the application sends. With the tailored copy kept for this posting,
          // that is the tailored file; without it (no resume kept for the cloud, or another posting was queued), the kept one.
          const same = tailoredKept && queued.posting?.job_id && String(queued.posting.job_id) === tailoredKept.jobId;
          const sends = same
            ? `The application sends this tailored resume (${tailoredKept!.filename}); its card names that exact file.`
            : "The application's card names the exact resume file it sends: the resume file you keep for applying, as you gave it, not this tailored copy.";
          out = { ...out, reply: `${tailorHalf.reply}\n\n${queued.reply} ${sends}`, result: tailorHalf.result };
        } else if (tailorApply && tailorHalf) {
          // The apply half asked a question or queued nothing: the tailoring stands and is returned, and the reply says
          // where its copy is kept, so a later application to that posting sending it is never a surprise.
          const kept = tailoredKept ? ` The tailored copy (${tailoredKept.filename}) is kept for that posting: when its application is prepared, its card names that file.` : "";
          out = { ...out, reply: `${tailorHalf.reply}\n\n${queued.reply}${kept}`, result: tailorHalf.result };
        }
        // F09: the screen's question for a fact not confirmed rides the reply, so the next message can answer it.
        const sm = screenMeta(queued.screen);
        if (sm) agentMeta = { ...(agentMeta ?? {}), ...sm };
      } else if (receiptAns) {
        // FEATURE 14: the pictures ride result.documents, materialized below like every turn document.
        out = { reply: receiptAns.reply, intent: receiptAns.intent, resultStatus: receiptAns.status, contained: false, handler: "receipt", ...(receiptAns.result ? { result: receiptAns.result as unknown as Record<string, unknown> } : {}) };
      } else if (f08) {
        // FEATURE 8: a card or a question waiting for its answer is this thread's last word by its meta.
        out = { reply: f08.reply, intent: f08.intent, resultStatus: f08.status, contained: false, handler: "followup" };
        if (f08.meta) agentMeta = f08.meta;
      } else if (stood) {
        // A submitted application is "Submitted - confirmed" only on the employer's confirmation email: with none connected the answer says why and carries the connect link.
        const needMail = await confirmMailAsk({ admin, env: Deno.env, fetch, now: Date.now }, { userId: user.id, channel: writerChannel((body as any)?.channel), unconfirmed: Number((stood as any).summary?.submitted_not_confirmed) || 0 }).catch((e) => { console.error("confirm mail ask:", e?.message ?? e); return null; });
        out = { reply: needMail ? `${stood.reply}\n\n${needMail.text}` : stood.reply, intent: stood.intent, resultStatus: stood.status, contained: false, handler: "standing" };
        if ((stood as any).summary) agentMeta = { ...(agentMeta || {}), apply_summary: (stood as any).summary }; // spec 6.5: counts from row states
        if (needMail?.meta) agentMeta = { ...(agentMeta || {}), ...needMail.meta };
      } else if (status) {
        const needMail = await confirmMailAsk({ admin, env: Deno.env, fetch, now: Date.now }, { userId: user.id, channel: writerChannel((body as any)?.channel), unconfirmed: Number((status as any).summary?.submitted_not_confirmed) || 0 }).catch((e) => { console.error("confirm mail ask:", e?.message ?? e); return null; });
        out = { reply: needMail ? `${status.reply}\n\n${needMail.text}` : status.reply, intent: status.intent, resultStatus: status.status, contained: false, handler: "status" };
        if ((status as any).summary) agentMeta = { ...(agentMeta || {}), apply_summary: (status as any).summary }; // spec 6.5: counts from row states
        if (needMail?.meta) agentMeta = { ...(agentMeta || {}), ...needMail.meta };
      } else if (networking) {
        // FEATURE 10: a batch shown is the thread's last word (OUTREACH_INTENT), so "send 1" answers it.
        out = { reply: networking.reply, intent: networking.intent, resultStatus: networking.status, contained: false, handler: "networking", ...(networking.parts ? { parts: networking.parts } : {}) };
      } else if (activity) { // REQS DOC 1: Q21, Q249, Q34
        out = { reply: activity.reply, intent: activity.intent, resultStatus: activity.status, contained: false, handler: "activity" };
      } else if (redo) { // REQS DOC 1: Q83, Q196
        out = { reply: redo.reply, intent: redo.intent, resultStatus: redo.status, contained: false, handler: "redo" };
      } else if (offerAns) { // FEATURE 12: the offer turn's answer; the counter's card rides the reply's meta.
        out = { reply: offerAns.reply, intent: offerAns.intent, resultStatus: offerAns.status, contained: false, handler: "offer", parts: offerAns.parts };
        if (offerAns.card) agentMeta = { offer_card: offerAns.card };
        if (offerAns.comparison) agentMeta = { ...(agentMeta || {}), offer_comparison: offerAns.comparison }; // LOOP 13: the F-15 File's data
      } else if (outreachStatus) {
        out = { reply: outreachStatus.reply, intent: outreachStatus.intent, resultStatus: outreachStatus.status, contained: false, handler: "outreach_status" };
      } else if (overCap) {
        // A text past the cap that no code turn above answered never goes on to the brain or the router (OverCapText).
        out = { reply: OVER_CAP_REPLY, intent: "message_too_long", resultStatus: "refused", contained: false, handler: "over_cap" };
      } else if (!careerTask && !careerBatch && !researchReplyOn(Deno.env) && researchOverAction(message) && !host.isHostControlled(message, ctx)) {
        // R10 WO-H, spec F.2 (d): company research asked with a no-action boundary while research is switched off. The specific
        // blocker, said plainly; never the batch or people-list path the router's keywords pick, and no facts from memory.
        out = { reply: RESEARCH_OFF_REPLY, intent: "company_research", resultStatus: "not_started", contained: false, handler: "research_off" };
      } else if (!careerTask && !careerBatch && ((AGENT_BRAIN_RELEASED && chooseBrain(Deno.env) === "agent") || (stagedReady && staged.toBrain())) && !host.isHostControlled(message, ctx)) {
        const meter = ledger.track(newMeter());
        const cfg = careerModelConfig(Deno.env);
        // WO-027 (B5): the last 40 messages after the latest erase; one more row says whether the thread is longer.
        const hist = await admin.from("agent_messages").select("role,content,meta").eq("thread_id", tid).order("id", { ascending: false }).limit(HISTORY_WINDOW + 1);
        if (hist.error) throw new Error(`agent history: ${hist.error.message}`);
        const win = historyWindow((hist.data || []) as any[]), history = win.history;
        const postingsDb = supabasePostingsDb(admin);
        // WO-023: what is known about the person, every turn. Standing instructions are fundamental: if they cannot be
        // read the turn fails rather than answer without them. Alerts say "could not be read" instead; the applications
        // are the situation read at the top of the turn (WO-100), which names what it could not read.
        const memory = supabaseMemoryStore(admin), alertStore = supabaseAlertStore(admin), now = Date.now();
        const standing = await memory.standing(user.id);
        const alertRow = await alertStore.get(user.id).catch((e) => { console.error("agent memory: alerts", e?.message ?? e); return null; });
        // WO-027: the account's timeline, written by the tools and read by recall; past the window, a summary of it written
        // in code. A timeline that cannot be read never fails the turn: the summary says so instead.
        const tz = alertRow?.tz;
        const recent = win.cut ? await events.recall(user.id, { limit: 200 }).catch((e) => { console.error("agent memory: events", e?.message ?? e); return null; }) : null;
        const summary = summaryFor(win.cut, recent, now, tz);
        // WO-066: the person's own daily application limit (the queue's SQL holds the same bound); unread, the default.
        const daily = await admin.rpc("career_apply_daily_limit", { p_user: user.id }).then((r: any) => r.error ? undefined : Number(r.data) || undefined, () => undefined);
        const capStores = supabaseCapabilityStores(admin);
        let peopleTrace: AlumniResult | null = null;
        // Review of #790 (round 3): the restore question is never asked while an application card is open (a read that fails counts as open).
        const cardPending = !!(await supabaseCardStore(admin).latestOpen(user.id).catch(() => true));
        const turn = await agentTurn({ message: typedMessage, history, restoreAsk, cardPending, hostHold: !!stopAsk, stores: ctx as unknown as Record<string, unknown>, userId: user.id, threadId: tid, now,
          model: (payload) => callModel(cfg, payload, { meter, role: "chat" }), postings: (q) => postingsDb.search(searchWords(q), 150), alerts: alertStore,
          mail: supabaseMailStore(admin), interviews: supabaseInterviewStore(admin), digest: supabaseDigestStore(admin),
          events, tz, summary, ...(resumedTaskNote ? { summary: [summary, resumedTaskNote].filter(Boolean).join("\n\n") } : {}), hired: hiredSourceFromEnv(Deno.env, admin), confirmations: confirmEvents,
          // WO-033: drafts from the person's lists (the model writes, the fact-lock checks), and Hunter when its key is set.
          outreach: { store: outreachStore, model: (payload) => callModel(cfg, payload, { meter, role: "chat" }) },
          conversations: repliesStore,
          // REPLY SHAPE: Telegram with the reply writer on gets the shape rules and the attach_document tool.
          shape: replyWriterOn(Deno.env) && writerChannel((body as any)?.channel) === "telegram",
          // D-061 G11: create_file is offered on every channel, the reply writer on or off. Where File links are not set up
          // (TRAINEE_FILE_BASE_URL and its secret), the File service refuses to make one and tells the brain to say so, so
          // nothing is promised that cannot be opened.
          // D-072 (files writers): a cover letter it makes (a draft of type cover_letter) is written as a version on the Materials File.
          files: withLetterVersions(createFileService({ store: supabaseFileKindStore(admin), env: Deno.env, now: Date.now, records: { application: (u, id) => supabaseFileStore(admin).appRow(u, id) } }),
            supabaseMaterialWriter(admin), (e) => console.error("materials: cover letter version not written:", (e as Error)?.message ?? e)),
          // D-072 (files writers): the paths the person compares in chat (compare_paths), kept for their Path comparison File.
          paths: supabasePathStore(admin),
          // D-072 (files reachable): the record-backed File families (open_record_file), read by the same readers the File server uses.
          familyFiles: supabaseFamilyMaker(admin, createFileService({ store: supabaseFileKindStore(admin), env: Deno.env, now: Date.now })),
          verifier: hunterVerifier({ fetch, apiKey: Deno.env.get("HUNTER_API_KEY"), cache: supabaseCheckCache(admin), now: Date.now }),
          // RELEASE 9: "keep my layout" reads their own Word file; each tailored file is recorded by version for the outcome rates.
          tailor: { posting: (id) => postingsDb.get(id), personas: supabasePersonaStore(admin), resumes: supabaseResumeStore(admin), render: edgeRenderer(), ownDocx: supabaseOwnDocx(admin), upload: supabaseNewestUpload(admin), versions: supabaseVersionLog(admin),
            deliver: (d) => { turnDocuments.push(d); } },
          // WO-066: "apply me to these" puts the postings in the person's own queue; the extension prepares each, and each
          // goes only on its card's tap.
          wants: supabaseWantStore(admin), limits: { daily }, posting: (id) => postingsDb.get(id),
          // WO-106 (F4): each job link is checked against its board just before it is shown.
          linkCheck: linkChecker(fetchAsAsked() as typeof fetch, { userAgent: `Trainee job link check (contact: ${Deno.env.get("INGEST_CONTACT_EMAIL") || "unset"})` }),
          // FEATURE 13: the staged brain answers with the actions that have a code-first owner withheld.
          toolPolicy: pausedToolPolicy(staged.chosen ? stagedToolPolicy(staged.decision) : null, (ctx as any).globalPause?.set === true), // D-114
          // Situation knowledge: the context pack and playbooks (CAREER_KNOWLEDGE=on; off by default).
          knowledge: knowledgeOn(Deno.env),
          // Open career questions: cached, capped web search (D-060: Claude web search, proven live; offered only while web research is on, research_web.ts webResearchOn). The cache is per instance
          // until a table is approved by the owner; the brief is returned as markdown until PR #280 (file kinds) supplies `publish`.
          // R9-C market research (CAREER_RESEARCH_REPLY=on; off by default): Brave with the owner's BRAVE_SEARCH_API_KEY, else the
          // free first-party sources (research_free_sources.ts: SEC EDGAR, BLS OEWS/OOH, USAJOBS, ATS job boards, Wikipedia/Wikidata,
          // GitHub, news RSS, company sites). Every page is read through the free reader: the resolved addresses of every hop,
          // robots.txt, the never-list. The research brief File only with CAREER_RESEARCH_BRIEF=on.
          // D-060 web research on (research_web.ts webResearchOn: CAREER_KNOWLEDGE and the proven gateway web search): the turn's
          // search adds Claude's web search (one call, at most WEB_RESEARCH_SEARCHES searches, cached) to the free sources, official
          // first, and the inline answer takes Instinct's layout (one topic per message, its link on its own line).
          market: researchReplyOn(Deno.env) && cfg.apiKey ? {
            ...researchSearchFor(Deno.env, fetch),
            ...(webResearchOn(Deno.env) ? { search: withWebSearch(claudeWebProvider({ search: (q, w) => webSearch(q, { cfg, meter, ...w }), now: Date.now, cache: webResearchCache }), researchSearchFor(Deno.env, fetch).search), layout: "messages" as const } : {}),
            draft: async (p) => { const r = await callModel(cfg, { system: p.system, messages: p.messages.map((m) => ({ role: m.role, content: [{ type: "text", text: m.content }] })), max_tokens: RESEARCH_DRAFT_MAX_TOKENS }, { meter, role: "chat" }); return (r.content ?? []).filter((b: any) => b?.type === "text").map((b: any) => b.text).join(""); },
            publish: researchBriefOn(Deno.env) ? async (data) => { const r = await createFileService({ store: supabaseFileKindStore(admin), env: Deno.env, now: Date.now }).create(user.id, "research_brief", data); return r.ok && r.url ? { url: r.url } : null; } : null,
            // FAIL_CLOSED.support (off by default; research/support.ts): the judge of layer B. The product's own model (cfg), through
            // callModel (the one door: the budget ledger reserves before anything is sent) and the turn's meter; never called while
            // the switch is off. A refusal, an error or a timeout is "no" for every claim (support.ts judgeAll).
            // (D-098: built by supportJudgeVia, which the reply-quality eval uses too)
            judge: supportJudgeVia((payload) => callModel(cfg, payload, { meter, role: "chat", timeoutMs: SUPPORT_JUDGE_TIMEOUT_MS })),
          } : null,
          // D-060 (C18): "is that posting still open?" re-checked live on the boards the product reads; any other host is named, not guessed.
          // D-062: a Workday posting is read from its own CXS data (workday_posting.ts), with its stated deadline.
          postingRecheck: webResearchOn(Deno.env) ? (url: string) => recheckPosting(url, linkChecker(fetchAsAsked() as typeof fetch, { ashby: "posting", userAgent: `Trainee job link check (contact: ${Deno.env.get("INGEST_CONTACT_EMAIL") || "unset"})` }), Date.now,
            { workday: (u) => readWorkdayPosting(u, { fetch: fetchAsAsked(), userAgent: `Trainee posting reader (contact: ${Deno.env.get("INGEST_CONTACT_EMAIL") || "unset"})` }) }) : null,
          // D-062 (1): "what would you need from me to apply?": the posting's requirements and its application's questions, read
          // from public pages only (posting_requirements.ts); never an account, a saved application or a submission.
          applyFlow: (url: string) => readApplyFlow(url, { fetch: fetchAsAsked(), userAgent: `Trainee posting reader (contact: ${Deno.env.get("INGEST_CONTACT_EMAIL") || "unset"})` }),
          research: webResearchOn(Deno.env) && cfg.apiKey ? { search: gatewayGroundSearch((q, w) => webSearch(q, { cfg, meter, ...w })), cache: researchCache, publish: fileKindPublisher(createFileService({ store: supabaseFileKindStore(admin), env: Deno.env, now: Date.now }), user.id), derive: modelDerive(async (system, user) => { const r = await callModel(cfg, { system, messages: [{ role: "user", content: [{ type: "text", text: user }] }], max_tokens: 200 }, { meter, role: "chat" }); return (r.content ?? []).filter((b: any) => b?.type === "text").map((b: any) => b.text).join(""); }) } : null,
          // D-062 (owner, 2026-11-11: "be able to answer emails, find alumni, do all of it"): the person's Gmail confirmations and the
          // tracker File (CAREER_MAIL_TRACKING), answering an email from their own Gmail (a yes to the exact card sends it:
          // CAREER_EMAIL_SEND), and public people search from web search excerpts (CAREER_PEOPLE_SEARCH; never LinkedIn or Indeed).
          capabilities: capabilityTools({
            mail: supabaseMailStore(admin), tracking: chatSwitches(Deno.env).mailTracking, accounts: (u) => googleAccounts(admin, u), cursor: f08Stores.cursor,
            readNow: (u) => mailNow({ userId: u, now: Date.now(), store: supabaseMailStore(admin), cursor: f08Stores.cursor, read: gmailReadNow(f08Grant, fetch, admin), confirm: supabaseConfirmStore(admin) }),
            connectUrl: connectUrl("gmail"), situation, snapshot: capStores.snapshot,
            files: createFileService({ store: supabaseFileKindStore(admin), env: Deno.env, now: Date.now }),
            people: { on: releaseFlagOn(Deno.env, "CAREER_PEOPLE_SEARCH"), search: cfg.apiKey ? (q, w) => webSearch(q, { cfg, meter, ...w }) : null, cache: peopleSearchCache, onResult: (r) => { peopleTrace = r; } },
            inbox: chatSwitches(Deno.env).mailTracking ? inboxReader({ fetch, token: accountToken({ ...f08Grant, admin }, GMAIL_READONLY), accounts: (u) => googleAccounts(admin, u) }) : null,
            reply: { outreach: outreachStore, sendOn: chatSwitches(Deno.env).emailSend && sendRailOn(Deno.env), canSend: async (u, from) => !!(await (from ? accountToken({ ...f08Grant, admin }, CAREER_SEND_SCOPE)(u, from) : sendToken(u))), name: () => ((ctx as any).profile?.basics?.name ?? null),
              findSent: sentFinder({ fetch, token: accountToken({ ...f08Grant, admin }, GMAIL_READONLY) }) },
          }),
          // D-064 (G13): the person's previous message, when this one arrived while that turn was still running.
          whileWorking: (ctx as any)._whileWorking ? ([...history].reverse().find((m) => m.role === "user")?.content ?? "") : null,
          known: { standing, alerts: alertRow ? { prefs: alertRow.prefs, tz: alertRow.tz } : null, pipeline: null, situation }, memory });
        await ledger.record(meter);
        // D-072 (files writers): the brain's own watch tools change the search plan's watch (F-04), as a watch set by text does.
        if (turn.tool_calls.some((t: any) => t.ok && (t.name === "set_job_alerts" || t.name === "stop_job_alerts"))) await searchPlanAfterWatch(admin, user.id);
        // Architect ruling 3 (2026-11-09): at a limit, the router's own answer stands when it chose a specific intent for THIS message
        // ("what should I wear to a video interview?" -> its interview prep); only its catch-alls and fallback templates are replaced.
        // Architect amendment (r-states, 2026-11-10; R4, R9, E.6 54): a model outage is held the same way. The router answers only
        // when it chose a specific intent for this message; its catch-all never answers a different question.
        const failedTurn = turn.stopped === "model_error" && !turn.tool_calls.some((t) => t.ok && t.effect === "write_own");
        const heldStop: LimitStop | null = failedTurn ? (limitStop ?? "outage") : null;
        let routedAtLimit: typeof out | null = null;
        if (heldStop) {
          await ensurePool();
          const routed = clock.sync("router", () => host.runTurn(message, ctx));
          if (routed.intent && !NOT_AN_ANSWER_AT_LIMIT.has(routed.intent)) routedAtLimit = routed;
        }
        if (routedAtLimit) {
          out = routedAtLimit;
          if (limitStop) agentMeta = { brain: staged.chosen ? "staged" : "agent", stopped: turn.stopped, limit_stop: limitStop, limit_answer: "router", ...replyFlagsMeta(turn as { flags?: unknown }) };
          else console.error("agent brain: model unavailable, answering with the router");
        } else if (heldStop) {
          // R10 WO-D: what stopped (a limit, or the outage), the task kept for "continue", the next step in the person's zone.
          // "continue" while it still holds keeps the task it already holds.
          const kept = (ctx as any).discovery?.heldAtLimit;
          const task = kept?.message && isResume(typedMessage) ? String(kept.message) : String(typedMessage);
          const zone = await readPersonZone(admin, user.id, (ctx as any).profile ?? null);
          out = { reply: limitHeldReply(task, heldStop, zone, limitRetryAt, Array.isArray(turn.tool_calls) ? turn.tool_calls : null), intent: HELD_INTENT, resultStatus: "held", contained: false, handler: "limit_held" };
          (ctx as any).discovery = { ...((ctx as any).discovery ?? {}), heldAtLimit: { message: task.slice(0, 1000), at: Date.now(), stop: heldStop } };
          agentMeta = { brain: staged.chosen ? "staged" : "agent", stopped: turn.stopped, limit_stop: heldStop, ...replyFlagsMeta(turn as { flags?: unknown }) };
        } else {
          // A batch of outreach drafts is shown by code, and its intent makes the next text an answer to it.
          turnPostings = Array.isArray(turn.postings) ? turn.postings : [];
          turnAttachments = turn.attachments ?? []; turnLinks = turn.linksSeen ?? []; turnFileLinks = turn.fileLinks ?? [];
          // The files tailor_resume made this turn ride the reply (documentsOf below), as a router tailor's do.
          // D-062 (G6): after a people search, the caveat and "Nobody was contacted." are in the reply (career_alumni_search.ts).
          if (peopleTrace && !turn.show && turn.stopped === "final") turn.reply = enforcePeopleReply(turn.reply, peopleTrace);
          // D-067 (D-024): the brain's reply is never sent blank, after every check code ran on it.
          turn.reply = nonEmptyReply(turn);
          // Gap #5, review rv4 (A1): a rewrite here (the people caveat above) never drops code's not-run lines (not_run.ts).
          // (Review rv5: the search judge's rewrite, FEATURE 5 below, is on the other branch of this if, the router's turn: it never
          // rewrites a brain turn's reply, and a router turn has no brain tool calls, so no not-run lines to keep.)
          turn.reply = withNotRun(turn.reply, turn.notRunLines);
          out = { reply: turn.reply, intent: turn.show?.intent ?? (turn.tool_calls.some((c: any) => c.name === "draft_followup") ? FOLLOWUP_INTENT : "agent"), resultStatus: turn.stopped, contained: false, handler: "agent", ...(turn.show?.parts ? { parts: turn.show.parts } : {}),
            ...(turnDocuments.length ? { result: { documents: turnDocuments } } : {}) };
          agentMeta = { brain: staged.chosen ? "staged" : "agent", ...(staged.chosen ? { router_intent: staged.decision?.intent ?? null } : {}), tool_calls: turn.tool_calls, stopped: turn.stopped, ...(turn.not_run?.length ? { not_run: turn.not_run } : {}), ...((turn as any).shorten ? { shorten: (turn as any).shorten } : {}), ...((turn as any).set_aside ? { set_aside: (turn as any).set_aside } : {}), ...((turn as any).research ? { research: (turn as any).research } : {}), ...((turn as any).support ? { support: (turn as any).support } : {}), ...((turn as any).pipeline ? { pipeline: (turn as any).pipeline, ...((turn as any).piped ? { piped: (turn as any).piped } : {}) } : {}), pending_approvals: turn.pending_approvals.length, ...(turn.knowledge ? { knowledge: turn.knowledge } : {}),
            // flag-only reply checks (loop.ts): saved with the turn so remaining reply problems can be counted (Greptile on #566)
            ...replyFlagsMeta(turn as { flags?: unknown }), ...(turn.show?.meta ?? {}) };
        }
        // D-075: a fact set aside by code or corrected through correct_profile_fact this turn stops the hosted applications that
        // state its old value (approved and not started: closed unsent; prepared: discarded), whatever reply the turn ended with;
        // the reply says which, or that they could not be checked (career_apply_stale_facts.ts; 20261113140000).
        const factChange = { set_aside: (turn as any).set_aside ?? null, corrected: (turn as any).corrected ?? null };
        const staleChanges = staleFactChanges(factChange);
        if (staleChanges.length) {
          const stops = await stopStaleFacts(admin, user.id, staleChanges, factChange.set_aside?.length ? "set_aside" : "corrected");
          const lines = staleFactLines(stops);
          if (lines.length) out = { ...out, reply: [out.reply, ...lines].join("\n"), ...(out.parts ? { parts: [...out.parts, ...lines] } : {}) };
          agentMeta = { ...(agentMeta || {}), stale_fact_stops: stops === "failed" ? "failed" : Object.fromEntries(Object.entries(stops).map(([k, v]) => [k, v.length])) };
        }
      } else {
        // FEATURE 5: job search ranked by fit and judged (_shared/career_search_judge.ts). "judge prompt: ..." keeps the
        // person's own judging instructions (a standing instruction). After the router decides a turn is a role search
        // (its own parse, discovery.lastParams), the list comes from searchPostings over the live board (career_postings)
        // when it has a match, else the saved snapshot, ranked by fit; with CAREER_JUDGE=on the top N are judged by the
        // model on the fixed scale (metered, cached per posting and profile hash), else the fit order stands. The listed
        // postings become the thread's shortlist, so "apply to these" means them.
        const f5Free = !siteNo && !careerTask && !careerBatch && !host.isHostControlled(message, ctx);
        const f5JudgeOn = Deno.env.get("CAREER_JUDGE") === "on";
        const f5Prompt = f5Free ? await judgePromptTurn({ message, userId: user.id, now: Date.now(), memory: supabaseMemoryStore(admin), judgeOn: f5JudgeOn }) : null;
        if (!f5Prompt) await ensurePool();
        // D-055: the thread's search as it stood before the router ran (the router's own search rewrites lastShortlist), so a
        // correction can say which listed roles it drops (correctionLead).
        const f5Before = (ctx as any).discovery ?? null;
        out = f5Prompt
          ? { reply: f5Prompt.reply, intent: f5Prompt.intent, resultStatus: f5Prompt.status, contained: false, handler: "judge_prompt" }
          : clock.sync("router", () => host.runTurn(message, ctx));
        // askFor: the router's search plus the parameters the message states (level, pay, season, employer, sponsorship), or a
        // role search the router did not run at all (posting_constraints.ts reads it from the message itself).
        const f5Said = f5Free && !f5Prompt ? askFor(message, out, (ctx as any).discovery) : null;
        // WO-134 (a): ask only what changes the result set: at most one question (where), and only when no place is in the message,
        // the record or the thread and the matches spread over several places (search_ask_min.ts). Otherwise the place on record is
        // used and the search runs now.
        const f5Plan = f5Said?.ask && !f5Said.explain ? await clock.wait("search_ask", async () => planSearchAsk({ message, ask: f5Said.ask, profile: (ctx as any).profile ?? null, prior: (ctx as any).discovery ?? null,
          spread: placeFor({ message, ask: f5Said.ask, profile: (ctx as any).profile ?? null, prior: (ctx as any).discovery ?? null }) ? null
            : await placeSpread(supabaseSearchSources(admin, { window: postings }), f5Said.ask).catch(() => null) })) : null;
        if (f5Plan?.question) {
          out = { ...out, reply: f5Plan.question, intent: "career_discovery", resultStatus: "needs_input", handler: "search_ask" };
          (ctx as any).discovery = { ...((ctx as any).discovery ?? {}), pendingAsk: f5Plan.ask, pendingAskAt: Date.now() };
        }
        const f5Ask = f5Plan ? (f5Plan.question ? null : f5Plan.ask) : (f5Said?.ask ?? null);
        let f5Offer: { offer: ApplyAllOffer; ask: string; resumeLine: boolean } | null = null; // the yes the results message ends with (apply_all_yes.ts)
        if (f5Ask) {
          const f5Meter = ledger.track(newMeter());
          const f5Cfg = careerModelConfig(Deno.env);
          try {
            const f5Zone = await readPersonZone(admin, user.id, (ctx as any).profile ?? null);
            const found = await clock.wait("search_judge", () => searchJudgeTurn({ clock, message, ask: f5Ask, userId: user.id, now: Date.now(), profile: (ctx as any).profile ?? null,
              sources: supabaseSearchSources(admin, { cpu: (stage, fn) => clock.sync(stage, fn), window: postings, jobs: { roleFamily: CareerJobs.roleFamily, seniorityBand: CareerJobs.seniorityBand, stripHtml: CareerJobs.stripHtml } }),
              judge: { on: f5JudgeOn, model: (payload) => callModel(f5Cfg, payload, { meter: f5Meter, role: "chat" }), cache: supabaseJudgeCache(admin),
                n: Number(Deno.env.get("CAREER_JUDGE_N")) || undefined, standing: () => supabaseMemoryStore(admin).standing(user.id) },
              // R10 WO-C (fix 6): each role's application page is re-checked before it is shown (Greenhouse, Lever, Ashby and
              // SmartRecruiters public boards by id; any other link by fetching it). The checked time is said in the person's zone.
              // Architect ruling E.21 (release item 8; tests/architect/loop-08-discovery.test.ts): EVERY search re-checks the postings
              // it shows, only those (at most the count asked, never more than 10; a closed one's place goes to the next one, at most
              // 10 pages read), each on its own posting page by id; no board listing is read (Ashby by its posting page). None is
              // called open unless its check passed.
              canSubmit: canSubmitByHost, // R10 owner ruling (apply by message and yes): the posting's own host decides the label
              openCheck: linkChecker(fetchAsAsked() as typeof fetch, { ashby: "posting", userAgent: `Trainee job link check (contact: ${Deno.env.get("INGEST_CONTACT_EMAIL") || "unset"})` }),
              // WO-134 (b), D-113, behind BOARD_LIST_CHECK (off by default; release_config.ts): every match re-checked on its board's live list (one read per board, at most 25 boards, 6 s); gone left out, the rest unchecked.
              boardCheck: releaseFlagOn(Deno.env, "BOARD_LIST_CHECK") ? liveBoardReader(fetchAsAsked() as typeof fetch, { userAgent: `Trainee job link check (contact: ${Deno.env.get("INGEST_CONTACT_EMAIL") || "unset"})` }) : null,
              tz: f5Zone?.tz ?? null, want: f5Ask.want ?? wantOf(message) }));
            // F.1: the blocker question gets the evidenced blocker: a source that could not be read is a connection problem.
            if (!found && f5Said?.explain) out = { ...out, intent: "career_discovery", resultStatus: "blocked", handler: "search_judge",
              reply: "What blocked it: a search connection problem. The job boards could not be read just now, so this says nothing about whether open roles exist. It is not your resume: listing roles never needs a confirmed resume. Nothing was applied for. Ask again in a few minutes and I'll run the same search." };
            if (found) {
              // D-058: what the chat reply no longer says (refresh time, freshness, "Nothing was invented") is the turn's proof.
              if (found.proof) agentMeta = { ...(agentMeta || {}), search_proof: found.proof };
              // ONBOARDING ROUND 2 and F.1: the resume line and the blocker answer (searchReplyParts, shared with the eval harness).
              const prof = (ctx as any).profile;
              const { why, resumeLine } = searchReplyParts({ message, said: f5Said, found, profile: prof, prior: f5Before });
              out = { ...out, reply: why + (f5Said?.append ? `${out.reply}\n\n${found.reply}` : found.reply) + resumeLine, resultStatus: found.status, handler: "search_judge",
                // R10 WO-C: a widened search is a search, whatever the router took the words for (a graduation-window question).
                ...(f5Widen ? { intent: "career_discovery" } : {}) };
              const f5Prior = (ctx as any).discovery ?? {};
              // Spec 2.3: the ask this list was made for is kept on the thread (a later correction starts from it), and after a
              // correction the router's own record of the search (it read "remote only" as a role) is replaced by the corrected one.
              (ctx as any).discovery = { ...f5Prior, lastShortlist: found.shortlist, lastSource: found.source, lastAsk: f5Ask, lastAskAt: Date.now(), pendingAsk: null,
                ...(correctedAsk(message, f5Prior) ? { lastParams: { ...(f5Prior.lastParams ?? {}), ask: String(message).slice(0, 200), roleText: f5Ask.role, whereText: f5Ask.place, remote: f5Ask.remote } } : {}) };
              // ROLE RESULTS PAGE (owner, 2026-11-01 and 11-02): a role ask ("I want X roles that pay $Y", "find me 10 SWE intern roles")
              // on EVERY channel gets one or two plain sentences and then the results page's link ALONE as its own message
              // (role_results.ts); the list itself, with a black Apply on each role, is the hosted page. Without the page (links not
              // configured, nothing kept), the list above stands. "I want X that pays $Y" is also recorded as the person's goal by
              // the router (append): that record stands, and the reply is still the short one (the goal's long acknowledgment would
              // be the wall of text this replaces).
              const picked = found.picked;
              if (picked?.length) {
                const made = await clock.wait("results_page", () => resultsFile({ userId: user.id, now: Date.now(), what: whatOf(f5Ask), floor: f5Ask.limits?.pay ?? null, picked, store: supabaseJobStore(admin),
                  name: prof?.basics?.name ?? null, source: found.source === "none" ? null : found.source,
                  read: found.source === "snapshot" ? picked.map((x) => String(x.posting?.fetched_on ?? "")).filter(Boolean).sort().at(-1) ?? null : null,
                  links: (u, l) => feedUrlsFor(Deno.env, u, l, Date.now()) })).catch((e) => { console.error("results page: the list stands:", (e as Error)?.message ?? e); return null; });
                if (made) {
                  // F.1: the blocker question's answer leads the results message (the page's own two sentences and link stay as they are;
                  // owner 2026-11-01/02: on every channel the list itself is the hosted page).
                  if (why) made.parts[0] = `${why.trim()}\n${made.parts[0]}`;
                  // R10 fix 8 (architect ruling 2026-11-09): the roles by number beside the File link, so one can be chosen in chat.
                  // Architect amendment, D-049 over E.2 #18's chat form: with the File card on, the lines keep the number, employer,
                  // title, location and check state (a role is still chosen by number) and drop the posting links; each role's
                  // inspected link is on the File (F-05), which the card opens. Off: the lines as before.
                  const roleLines = fileCardOn(Deno.env) ? made.lines.map((l) => l.replace(/\)\s+https:\/\/\S+$/, ")")) : made.lines;
                  if (roleLines.length) made.parts[0] = [made.parts[0], ...roleLines].join("\n");
                  out = { ...out, reply: [made.parts[0], made.parts[1]].join("\n") + resumeLine, parts: [made.parts[0], ...(resumeLine ? [resumeLine.trim()] : []), made.parts[1]] };
                  agentMeta = { ...(agentMeta || {}), results_file: made.listId };
                  if (made.url) madeFileLinks.push(made.url);
                  f5Offer = { offer: made.offer, ask: made.offerAsk, resumeLine: !!resumeLine };
                  // SPEC C.2 / D-049: the web chat gets the results page as its File card (the texting channels get it at delivery,
                  // file_card.ts withFileCards); counts from each listed role's own state, read now.
                  if (fileCardOn(Deno.env)) {
                    const src = await rolesCardSource(supabaseJobStore(admin), user.id, made.listId).catch(() => null);
                    const card = src ? fileCard({ ...src, url: made.url }) : null;
                    if (card) (out as any).fileCards = [card];
                  }
                }
              }
              // SPEC 2.2 (apply_readiness.ts): what an application still needs, from CONFIRMED facts only, handed to the model as data.
              // The link above went out in this same turn; the reply carries at most the first blocking question, written by the model
              // (readiness_ask.ts; only with the reply writer on, and a question that fails its checks is dropped, not replaced).
              // A search applies to nothing: this queues nothing and writes no fact.
              {
                const rd = applyReadiness({ profile: prof, ask: f5Ask, resumeLinePending: !!resumeLine });
                agentMeta = { ...(agentMeta || {}), readiness: { ready: rd.ready, ask_now: rd.ask_now.map((n) => ({ key: n.key, chat: n.chat })), missing: rd.missing.map((n) => ({ key: n.key, chat: n.chat, blocks: n.blocks })), secure_only: rd.secure_only.length } };
                if (replyWriterOn(Deno.env) && rd.ask_now.length) {
                  const aMeter = ledger.track(newMeter());
                  const aCfg = careerModelConfig(Deno.env);
                  const asked = await writeReadinessAsk({ readiness: rd, message, channel: writerChannel((body as any)?.channel), model: (payload) => callModel(aCfg, payload, { meter: aMeter, role: "chat" }) })
                    .catch((e) => { console.error("readiness ask: no question this turn:", (e as Error)?.message ?? e); return null; });
                  await ledger.record(aMeter);
                  if (asked?.text) {
                    out = { ...out, reply: `${out.reply}\n\n${asked.text}`, ...(Array.isArray((out as any).parts) ? { parts: [...(out as any).parts, asked.text] } : {}) };
                    agentMeta = { ...(agentMeta || {}), readiness_ask: { key: rd.ask_now[0].key } };
                  } else if (asked) agentMeta = { ...(agentMeta || {}), readiness_ask_dropped: asked.rejected.slice(0, 4) };
                }
              }
              // APPLY ALL BY YES (apply_all_yes.ts): the results message ends with ONE plain question, "Reply yes and I'll apply to all N
              // shown", and the offer it makes (the list, each role's ref and the application tag it has now) is kept in this turn's meta,
              // so a bare yes next approves exactly those. Never when the message already ends with another question (the resume line or a
              // readiness ask): a yes there answers that one. CAREER_APPLY_ALL_YES=off leaves the results message as it was.
              // R10 (architect ruling 5): no apply offer after the person said not to apply ("don't apply yet").
              if (f5Offer && !NO_APPLY.test(String(message ?? "")) && applyAllYesOn(Deno.env) && f5Offer.offer.jobs.some((j) => j.tag) && !f5Offer.resumeLine && (await resumeOnFileReader(admin, user.id)()) === true && !(agentMeta as any)?.readiness_ask) {
                out = { ...out, reply: `${out.reply}\n${f5Offer.ask}`, parts: [...((out as any).parts ?? []), f5Offer.ask] };
                agentMeta = { ...(agentMeta || {}), apply_all_offer: f5Offer.offer };
              }
            }
          } catch (e) { console.error("career search judge: the router's reply stands:", (e as Error)?.message ?? e); }
          await ledger.record(f5Meter);
          // D-072 (files writers): the search the person set or changed is their search plan (F-04): a new version when it differs.
          await writeSearchPlan(supabaseSearchPlanWriter(admin), user.id, { search: f5Ask, now: Date.now() })
            .catch((e) => console.error("search plan: not written:", (e as Error)?.message ?? e));
        } else if (f5Free && (ctx as any).discovery?.lastAsk) {
          // Spec 2.3: a turn that was not a search ends the search a correction could amend ("only remote" three messages later is not one).
          (ctx as any).discovery = { ...(ctx as any).discovery, lastAsk: null, lastAskAt: null };
        }
        // FEATURE 5 (end)
        // D-035: a crisis message the staged route kept off the brain gets code's crisis reply (crisis.ts: the core's own
        // 988 text) when the router did not answer it with one. Under the rollback (CAREER_BRAIN=router) the staged
        // decision is never "crisis", so the router's turn stands exactly as before.
        if (staged.decision?.reason === "crisis" && out.intent !== CRISIS_INTENT) {
          const crisisText = crisisReply(message);
          if (crisisText) out = { reply: crisisText, intent: CRISIS_INTENT, resultStatus: "completed", contained: false, handler: "crisis" };
        }
      }
      // SUBMIT-STEER-1130: the router's confirm of a pasted resume carries no confirmation event, so no application could
      // ever use it. Each fact this turn confirmed whose words Trainee showed the person, and that is in their own upload,
      // gets its persisted fact_confirmed event and an owner provenance; anything else stays unevidenced. Saved with the
      // turn below. The thread is read only on the router's resume confirm.
      // RESUME CONFIRM RACE (2026-10-30): the events are held (confirmEvents) and written by this turn's commit, in the same
      // transaction as the profile they evidence (career_host_commit_evidenced): a refused save writes none.
      let confirmEv: EvidenceResult | null = null;
      if (out.handler !== "agent" && out.intent === "career_resume_ingest" && out.resultStatus === "completed") {
        const recent = await admin.from("agent_messages").select("id,role,content,created_at").eq("thread_id", tid).order("id", { ascending: false }).limit(40);
        if (recent.error) {
          // The thread could not be read, so nothing the router confirmed can be evidenced: held, and said.
          console.error("career evidence: the thread was not read", recent.error.message);
          const ev = await evidenceResumeConfirmation({ userId: user.id, now: Date.now(), message, before: (loaded.account as any)?.memory?.profile ?? (loaded.snapshot as any)?.stores?.profile ?? null,
            after: (ctx as any).profile ?? null, out, shown: null, upload: null, events: confirmEvents });
          confirmEv = ev;
          const held = heldReply(ev);
          if (held) out = { ...out, reply: held, resultStatus: "not_confirmed" };
        } else {
          const seen = await resumeConfirmationContext((recent.data ?? []) as any[], (ctx as any).profile);
          // FEATURE 16: a resume sent as a file (Telegram): the upload recorded is the person's file, by its reference and
          // the sha256 of its bytes (career_resume_uploads), when the message that carried the entries was that file's text.
          seen.upload = await fileUploadFor(admin, user.id, seen.upload);
          // END FEATURE 16
          const ev = await evidenceResumeConfirmation({ userId: user.id, now: Date.now(), message, before: (loaded.account as any)?.memory?.profile ?? (loaded.snapshot as any)?.stores?.profile ?? null,
            after: (ctx as any).profile ?? null, out, shown: seen.shown, upload: seen.upload, said: seen.said, events: confirmEvents });
          confirmEv = ev;
          if (ev.unshown || ev.untraced || ev.refused) console.error(`career evidence: held as drafts: ${ev.unshown} not shown, ${ev.untraced} not in the upload, ${ev.refused} event not recorded`);
          // A confirmation the host could not evidence is not claimed: those facts are drafts again, and the reply says so.
          const held = heldReply(ev);
          if (held) out = { ...out, reply: held, resultStatus: ev.stamped ? "partial" : "not_confirmed" };
          // ONBOARDING ROUND 4 (career_resume_replace.ts): a resume replacing the one on file stops, in this turn's commit,
          // the applications made with the earlier one; the reply says which, and the one being sent that can't be stopped.
          else if (ev.stamped && seen.upload) {
            const stops = await replacedResumeStops(admin, user.id, { sha256: seen.upload.sha256, kind: seen.upload.kind === "file" ? "file" : "paste" })
              .catch((e) => { console.error("career resume replace: not read:", (e as Error)?.message ?? e); return null; });
            if (stops) out = { ...out, reply: [out.reply, ...replacedResumeLines(stops)].join("\n"), parts: undefined };
          }
        }
      }
      // ONBOARDING ROUND 3: a confirmed entry the person corrected in chat gets its own held confirmation event; one that
      // cannot be evidenced goes back to the words they confirmed, and the reply says nothing changed.
      if (out.handler !== "agent" && out.intent === "career_resume_correction" && out.resultStatus === "completed") {
        const ec = await evidenceEntryCorrections({ userId: user.id, now: Date.now(), message, before: (loaded.account as any)?.memory?.profile ?? (loaded.snapshot as any)?.stores?.profile ?? null,
          after: (ctx as any).profile ?? null, out, events: confirmEvents });
        if (!ec.stamped) out = { ...out, reply: correctionNotRecordedReply, resultStatus: "not_recorded" };
      }
      // FEATURE 1: answer capture (DIAGNOSIS F1): the router's batch stack records a chat answer to a stopped application
      // on its own run; the queue executor reads career_apply_questions. The same answer goes on the person's matching
      // open question there too, checked against its choices; the reply says so only when it was recorded.
      if (out.handler !== "agent" && out.intent === "career_batch_apply") {
        const f1 = await feature1.afterRouter({ reply: out.reply, before: (loaded.snapshot as any)?.stores?.profile ?? null, after: (ctx as any).profile ?? null,
          runBefore: (loaded.snapshot as any)?.stores?.batchApplyState ?? null, runAfter: (ctx as any).batchApplyState ?? null });
        if (f1.reply !== out.reply) out = { ...out, reply: f1.reply };
      }
      // FEATURE 1 end
      // FEATURE 4: tailored resume rewrite. The router's tailored resume (select and reorder) gets its bullets reworded
      // toward the posting by the model, each one kept only if the truth audit traces every word, number and name to the
      // fact it cites; the PDF is re-rendered and the reply says what changed and why. CAREER_TAILOR_REWRITE=on only;
      // off, or a model failure, leaves today's resume. One metered call.
      if (out.handler !== "agent" && out.intent === "career_tailor" && (out as any).result?.tailorDoc) {
        const rwMeter = ledger.track(newMeter());
        const rwCfg = careerModelConfig(Deno.env);
        const voiceSamples = (ctx as any).outreach?.voiceSamples ?? null;
        const rw = await tailorRewriteTurn({ out: out as any, profile: (ctx as any).profile ?? null, on: rewriteOn(Deno.env),
          model: (payload) => callModel(rwCfg, payload, { meter: rwMeter, role: "chat" }),
          voice: Array.isArray(voiceSamples) && voiceSamples.length ? CareerWriting.extractVoiceProfile(voiceSamples) : null })
          .catch((e) => { console.error("tailor rewrite:", e?.message ?? e); return null; });
        if (rw?.summary) { out = rw.out as typeof out; agentMeta = { ...(agentMeta || {}), tailor_rewrite: rw.summary }; }
        await ledger.record(rwMeter);
      }
      // END FEATURE 4
      // FEATURE 9: account memory. After a router turn, the facts the person stated in this message get their provenance
      // event, and a standing need the router did not act on is kept on the account (_shared/career_account_memory.ts).
      // The profile and the tracker themselves ride the account record through the host seam (career_host.js).
      if (out.handler !== "agent" && !siteNo && !careerTask && !careerBatch && !host.isHostControlled(message, ctx)) {
        const mem = await accountMemoryAfterTurn({ message, userId: user.id, threadId: tid, now: Date.now(), out, ctx,
          statedBefore: statedFactsBefore(loaded.account, loaded.snapshot), events, evidence: confirmEvents, standing: supabaseMemoryStore(admin) })
          .catch((e) => { console.error("career memory:", e?.message ?? e); return null; });
        if (mem?.patch) out = { ...out, ...mem.patch };
      }
      // END FEATURE 9
      // Release item 9: a fact this turn recorded (sponsorship or graduation date said in chat, or a confirmed education entry's
      // date corrected) that contradicts the person's earlier answer to an employer's question reopens that answer, so it is
      // asked again and never reused (career_stated_answers.ts).
      if (out.handler !== "agent") {
        const fresh = [...freshStatedFacts(statedFactsBefore(loaded.account, loaded.snapshot), (ctx as any).statedFacts?.facts), ...entryCorrectionFacts(confirmEvents.rows())];
        if (fresh.length) {
          const line = reopenedLine(await reopenContradicted(admin, user.id, fresh, Date.now()).catch((e) => { console.error("career stated answers:", e?.message ?? e); return null; }));
          if (line) out = { ...out, reply: `${out.reply}\n${line}`, ...(out.parts ? { parts: [...out.parts, line] } : {}) };
        }
      }
      // D-075: what a claim or submit check stopped because a fact it stated changed (the fact write recorded it; no reply said it
      // yet) is said here, once, on every path.
      {
        const told = untoldFactStopLine(await untoldFactStops(admin, user.id));
        if (told) out = { ...out, reply: `${out.reply}\n${told}`, ...(out.parts ? { parts: [...out.parts, told] } : {}) };
      }
      // BETA C03 / A15.1 (career_prep_file.ts): the router's interview prep File (result.file) is stored as a File for this person
      // and its signed link is sent after the summary; when it cannot be made, the reply says so and gives the page as text.
      if (out.handler !== "agent" && !careerTask && !careerBatch) {
        const pf = await prepFileTurn({ out: out as any, userId: user.id, files: createFileService({ store: supabaseFileKindStore(admin), env: Deno.env, now: Date.now }) })
          .catch((e) => { console.error("prep file:", (e as Error)?.message ?? e); return null; });
        if (pf) { out = pf.out as typeof out; agentMeta = { ...(agentMeta || {}), ...pf.meta }; if (pf.link) madeFileLinks.push(pf.link); }
      }
      // SLOP-1 (D-024; file_claim_guard.ts): a reply on code's path that names a File as made stands only when a File was made this
      // turn and its link is in the reply; otherwise the claim is rewritten and the reply says no File was made. (The brain's replies
      // are held to their tool calls in agent/loop.ts.)
      // Review of #915: the same check runs again on the final text, after the reply writer (below). Re-review: a document that rides
      // the turn (a tailored resume's PDF) backs only the sentence that describes it; every other File claim is still checked.
      // Ruling on #929: the documents that ride this turn, counted (the guard and the writer key on these, not on reply wording).
      const documentsThisTurn = () => { const r = (out as any).result; return Math.max(turnDocuments.length, Array.isArray(r?.documents) ? r.documents.length : 0, r?.artifact?.pdf ? 1 : 0); };
      const fileClaimCheck = () => {
        if (out.handler === "agent") return;
        const documentDelivered = documentsThisTurn();
        const g = guardFileClaim(out as any, madeFileLinks, { documentDelivered });
        if (g.rewritten) { out = g.out as typeof out; agentMeta = { ...(agentMeta || {}), file_claim_rewritten: g.claims.map((c) => c.slice(0, 120)).slice(0, 3) }; }
      };
      fileClaimCheck();
      let taskIntent = null;
      let batchIntent = null;
      const pausedReadback = careerTask && ["status", "reconcile"].includes(careerTask.action) && out.intent === "career_paused" && !ctx._hostPatch;
      if (careerTask && (out.handler !== "CareerHostControl" || pausedReadback)) {
        const plan = await planCareerTaskIntent({ taskRequest: careerTask, message, userId: user.id, threadId: tid,
          turnKey, requestHash, ctx, accountVersion: loaded.accountVersion, account: loaded.account, persistence });
        out = plan.out; taskIntent = plan.intent;
      }
      // J10 batch delegation: a structured career_batch request
      // (status readback / approve) plans exactly like the task path
      // above; a plain batch ASK in delegate mode is detected from
      // the seam's outcome + the skeleton it left on ctx, and its
      // prepare intent is planned from that skeleton. Either way the
      // intent commits transactionally with the reply below, and the
      // reply never claims a state the worker has not written.
      // Re-review of #644 (5): a structured batch approval that arrives with "don't apply" in its words is held too.
      const batchHeld = noApply && careerBatch?.action === "approve";
      if (noApply && (batchHeld || out.intent === "career_batch_apply" || out.intent === APPLY_QUEUE_INTENT)) {
        const prev = JSON.parse(batchBefore);
        if (prev === null) delete (ctx as any).batchApplyState; else (ctx as any).batchApplyState = prev;
        out = { reply: "I haven't applied to anything or put anything on your apply list, as you asked. Nothing was prepared or sent.", intent: "career_apply_held", resultStatus: "not_started", contained: false, handler: "no_apply" };
      }
      const pausedBatchReadback = careerBatch && careerBatch.action === "status" && out.intent === "career_paused" && !ctx._hostPatch;
      if (careerBatch && !batchHeld && (out.handler !== "CareerHostControl" || pausedBatchReadback)) {
        const plan = await planCareerBatchIntent({ batchRequest: careerBatch, message, userId: user.id, threadId: tid,
          turnKey, requestHash, ctx, accountVersion: loaded.accountVersion, account: loaded.account, persistence,
          summarizeRun: (run: unknown) => { const r = CareerBatchApply.restoreRun(run); return r ? CareerBatchApply.speakSummary(r).join("\n") : null; } });
        out = plan.out; batchIntent = plan.intent;
      } else if (delegateBatch && batchExecutorLive && !careerBatch && out.intent === "career_batch_apply" && out.result && out.result.batchDelegate && ctx.batchApplyState) {
        const plan = await planCareerBatchPrepare({ run: ctx.batchApplyState, userId: user.id, threadId: tid,
          turnKey, requestHash, accountVersion: loaded.accountVersion, account: loaded.account });
        if (plan) { batchIntent = plan.intent; out = { ...out, batch: plan.batch }; }
      } else if (!careerBatch && out.intent === "career_batch_apply" && ((out as any).result?.batchDelegate || (out as any).batchDelegate)) {
        // WO-106 (F5; live 2026-10-21, MUSE-F-001/005): "I've handed this to the browser worker" committed a prepare intent
        // that no deployed process runs (batch-executor.cjs is reached only from tests; the worker's run.cjs never loads
        // it), so the batch sat "queued" forever. Until CAREER_BATCH_EXECUTOR=on says an executor drains the intents,
        // nothing is committed, the run is not kept, and the reply says exactly what happened and where applying runs.
        delete (ctx as any).batchApplyState;
        out = { ...out, reply: batchNotStartedReply(message), resultStatus: "not_started" };
      }
      // V1 TEXTING VOICE (_shared/career_reply_writer.ts; PRODUCT AUDIT 2026-10-28): the final reply, written in Trainee's
      // texting voice and checked against this turn's facts (D-007); a rejected or failed write falls back to today's reply
      // with its boilerplate and internal sentences taken out. CAREER_REPLY_WRITER=on only; turns that show an exact
      // payload the person approves are never rewritten. Nothing upstream changes.
      // WRITER ROOT CAUSES (beta C12, 2026-11-06): the staged brain's own reply (handler "agent") is never rewritten: it already
      // passed the loop's reply guards, and the restate-only checker could only cut it (rewrites()).
      // The code-in-chat safety text is fixed words (career_code_in_chat.ts): never rewritten either.
      // R10 F.3 (career_stop_truth.ts): a stop turn's effects are written and read back here, and the reply is built from
      // what was read: a workflow stop holds unsent outreach and is counted from the real tables; an account pause rides
      // this turn's commit and is read back after it (below). Never rewritten by the writer: every word is a state claim.
      {
        const hp = (ctx as any)._hostPatch as Record<string, unknown> | undefined;
        stopTurn = out.handler === "CareerHostControl" && hp?.paused === true && !hp.erase ? { kind: "account" }
          : out.handler === "CareerHostControl" && out.intent === "career_resumed" && hp?.paused === false ? { kind: "resume" }
          : stopAsk && !stopAsk.alongside && out.handler !== "agent" ? { ...stopAsk, cancelled: [] } : null;
      }
      // Review 2026-11-13 round 3: a boundary beside another ask ("find jobs at Plaid, don't contact anyone") is never cancelled.
      // The ask was answered above; the hold is applied here, to effects only, and the reply says what it held.
      if (!stopTurn && stopAsk?.kind === "workflow" && stopAsk.alongside) {
        stopHold = await holdUnsent(admin as any, user.id, Date.now());
        if (stopHold.error) console.error("career stop (alongside): hold failed:", stopHold.error);
        const line = alongsideHoldLine(stopHold);
        if (line) out = { ...out, reply: `${out.reply ?? ""}\n\n${line}`.trim(), ...(out.parts ? { parts: [...out.parts, line] } : {}) };
      }
      if (stopTurn?.kind === "account") {
        // Whatever the chain answered, the pause is the account's: patched onto this turn's commit, read back below.
        (ctx as any).globalPause = { set: true, at: new Date().toISOString(), source: "account_control" };
        (ctx as any)._hostPatch = { ...((ctx as any)._hostPatch ?? {}), paused: true };
        out = { ...out, intent: "career_paused", reply: pauseReply({ counts: await reconcile(admin as any, user.id) }), resultStatus: "completed", parts: undefined };
      } else if (stopTurn?.kind === "workflow") {
        // A narrower stop pauses nothing: a pause the chain set in this thread (141's halt) is put back as it was.
        if (pauseBefore === undefined) delete (ctx as any).globalPause; else (ctx as any).globalPause = pauseBefore;
        const plan = (ctx as any).plan;
        if (plan && typeof plan === "object" && plan.kind === "campaign_plan") { delete (ctx as any).plan; stopTurn.cancelled = ["people_list"]; }
        stopHold = await holdUnsent(admin as any, user.id, Date.now());
        if (stopHold.error) console.error("career stop: hold failed:", stopHold.error);
        out = { ...out, intent: "career_stop_workflow", resultStatus: "completed", parts: undefined,
          reply: workflowReply({ stop: stopTurn, hold: stopHold, counts: await reconcile(admin as any, user.id), accountPaused: accountPausedBefore,
            // The open ask is named with its blocker, from the release switch itself (research_reply.ts): company research is
            // not served in this release, or (served) this message does not say which company.
            researchBlocker: /research/i.test(stopTurn.outstanding ?? "")
              ? (researchReplyOn(Deno.env) ? "this message doesn't say which company, so tell me the company and I'll research it." : "company research isn't turned on in this version of Trainee yet, so I can't look it up for you. Nothing about it was sent anywhere.")
              : null }) };
      } else if (stopTurn?.kind === "resume") out = { ...out, reply: resumeReply, resultStatus: "completed", parts: undefined };
      if (!stopTurn && replyWriterOn(Deno.env) && out.handler !== "code_in_chat" && rewrites(out, agentMeta, { structured: !!(careerTask || careerBatch) })) {
        const wMeter = ledger.track(newMeter());
        const wCfg = careerModelConfig(Deno.env);
        const written = await writeReply({ on: true, message, handler: out.handler ?? null, channel: writerChannel((body as any)?.channel),
          facts: factsForTurn({ reply: out.reply, intent: out.intent, resultStatus: out.resultStatus ?? null, effects: turnEffects, situation,
            counts: (agentMeta as any)?.apply_summary ? summaryFacts((agentMeta as any).apply_summary) : null,
            appliedOk: (agentMeta as any)?.apply_summary ? (agentMeta as any).apply_summary.applied_ok : null, documents: documentsThisTurn() }),
          model: (payload) => callModel(wCfg, payload, { meter: wMeter, role: "chat" }) })
          .catch((e) => { console.error("reply writer: today's reply stands:", e?.message ?? e); return null; });
        if (written && written.text.trim()) {
          if (written.text !== out.reply) out = { ...out, reply: written.text };
          agentMeta = { ...(agentMeta || {}), reply_writer: { source: written.source, rejected: written.rejected.slice(0, 8) } };
        }
        await ledger.record(wMeter);
        fileClaimCheck(); // review of #915: the writer's text is held to the same File-claim rule (its factCheck refuses it first)
      }
      // REPLY SHAPE (_shared/channel_shape.ts): on Telegram with the writer on, the answer is one short paragraph, detail rides as
      // files and links as their own messages (the channel sends them in that order). A turn that shows an exact payload is untouched.
      // LONG ANSWERS WHOLE (beta C12, 2026-11-06): a long answer is sent as whole-sentence parts (the parts contract,
      // channel_inbound.ts replyParts), and out.reply stays the WHOLE answer, so the stored reply (agent_messages) holds all of
      // it. The overflow page (a research_brief needing a source link the turn had) and the one capped second message, whose
      // tail was dropped and never stored, are gone.
      // D-061 G6 (restate the boundary): the person set one ("don't send", "draft only", "don't apply") and code answered this turn:
      // its reply says what was not done, in one line, when it does not already say it. Only when the turn itself sent, queued
      // and submitted nothing (turnEffects, the writes this turn made), so the line is always true. One rule for every code
      // turn, never per prompt. The brain's turns are told the same (turn_notes.ts boundaryNote).
      {
        const b = boundaryOf(message);
        const moved = turnEffects.sent > 0 || turnEffects.sendUnknown > 0 || turnEffects.queued > 0 || [...turnEffects.writes].some((w) => G6_EFFECT_WRITE.test(w));
        if (b && !moved && !stopTurn && out.handler !== "agent" && out.handler !== "code_in_chat" && out.intent !== CRISIS_INTENT && out.reply && !BOUNDARY_SAID.test(out.reply)) {
          const line = BOUNDARY_LINE[b];
          out = { ...out, reply: `${out.reply}\n\n${line}`, ...(out.parts ? { parts: [...out.parts, line] } : {}) };
        }
      }
      let shapeField: { attachments: { filename: string; content: string }[]; links: string[] } | null = null;
      {
        const sh = shapeForTurn({ on: replyWriterOn(Deno.env), channel: writerChannel((body as any)?.channel), reply: out.reply, attachments: turnAttachments, allowedLinks: turnLinks,
          writable: !stopTurn && writable(out, agentMeta, { structured: !!(careerTask || careerBatch) }) });
        if (sh.reply !== out.reply) out = { ...out, reply: sh.reply };
        if (sh.parts) out = { ...out, parts: sh.parts };
        shapeField = sh.shape;
        // FILE KINDS: the links to the pages create_file made were minted by code; they are sent after the answer whatever the shape decided.
        if (turnFileLinks.length) shapeField = { attachments: shapeField?.attachments ?? [], links: [...(shapeField?.links ?? []), ...turnFileLinks.filter((l) => !(shapeField?.links ?? []).includes(l))] };
        if (sh.notes.length) agentMeta = { ...(agentMeta || {}), reply_shape: sh.notes.slice(0, 8) };
      }
      // ONBOARDING SCENARIOS (2026-10-29): a turn answered here, before or beside the host (a card, an apply, a connector, the
      // brain), still ends a pending resume ask's turn: a later bare yes is that turn's, not the resume's (career_host.js).
      (host as any).noteTurn?.(ctx, out.intent, out.resultStatus ?? null);
      for (const rec of ctx.containmentRecords ?? []) console.error("career containment:", JSON.stringify(rec));
      // CHANNEL-DOC-1: documents the turn produced (the tailored
      // resume PDF; the delivery handler's documents) are materialized
      // into the owner-scoped artifact store and ride the reply as
      // bytes-refs — the bytes never ride the reply itself. A document
      // that fails to store is dropped from the contract and said so
      // on the reply; it is never claimed attached.
      let artifactsField: any[] | undefined;
      let artifactNote = "";
      {
        const docs = documentsOf(out.result);
        if (docs.length) {
          const m = await materializeArtifacts(admin, { userId: user.id, threadId: tid, documents: docs });
          if (m.artifacts.length) artifactsField = m.artifacts;
          // D-072 (files writers): each tailored resume or cover letter delivered here is a version on the Materials File
          // (career_material_writer.ts). A failed write never fails the turn: the file was delivered either way.
          await writeTurnMaterials(supabaseMaterialWriter(admin), user.id, docs, m.stored, out.result)
            .catch((e) => console.error("materials: version not written:", (e as Error)?.message ?? e));
          if (m.failed > 0) artifactNote = "One file from this turn couldn't be attached here — ask me to send it again and I'll rebuild it.";
        }
      }
      // R10 WO-B (spec A.5 pattern 3): a parser's own verdict is not evidence for the person ("parse check PASS"); the files and
      // what they hold are. The posting tailor's (142) line keeps what was saved, without the self-report.
      if (/\bparse check\b/i.test(out.reply)) {
        const scrub = parseCheckWords;
        out = { ...out, reply: scrub(out.reply), ...(out.parts ? { parts: out.parts.map(scrub) } : {}) };
      }
      // A model call refused by the global budget (D-038a; no per-person cap since D-046) is said, never hidden.
      // R10 WO-D: a held reply already says what stopped; the note is not repeated under it.
      const spendNote = out.handler === "limit_held" ? null : spend.note();
      if (out.handler === "limit_held") agentMeta = { ...(agentMeta || {}), model_limit: spend.refused() ?? limitStop };
      if (resumedNote) out = { ...out, reply: `${resumedNote}\n${out.reply}`, ...(out.parts ? { parts: [resumedNote, ...out.parts] } : {}) };
      if (spendNote) agentMeta = { ...(agentMeta || {}), model_limit: spend.refused() };
      recordCodeDiscussion(ctx as Record<string, any>, out.intent ?? null, typedMessage, Date.now());
      // Owner priority 1 (2026-12-05, reply_feel.ts finishReply): no narration on a turn with no outbound action, nothing
      // said twice, and over the length cap the copyable blocks are their own messages. The budget line is its own short
      // message, once a day.
      {
        const thread = (ctx as any).trackStore?._careerThread;
        const today = utcDay();
        if (!out.parts) {
          // Blockers are keyed by UTC day: a budget that runs out again on a later day is said again, once that day.
          const b = dropSaidBlockers(out.reply, Array.isArray(thread?.saidBlockers) ? thread.saidBlockers : [], today);
          if (thread && b.newly.length) thread.saidBlockers = [...(thread.saidBlockers ?? []).filter((k: string) => typeof k === "string" && k.startsWith(`${today}|`)), ...b.newly].slice(-20);
          // D-024: whether the narration stays is read from this turn's result (intent, status, card or result shape, the
          // turn's own writes), never from what the person typed.
          const fin = finishReply(b.reply, { boundary: !!boundaryOf(message), intent: out.intent ?? null, handler: (out as any).handler ?? null, status: (out as any).resultStatus ?? (out as any).status ?? null,
            result: (out as any).result, card: (out as any).card ?? null, effects: turnEffects });
          out = { ...out, reply: fin.reply, ...(fin.parts ? { parts: fin.parts } : {}) };
        }
        const note = spendNoteOnce(spendNote, thread?.spendNoteDay, today);
        if (note) {
          if (thread) thread.spendNoteDay = today;
          out = { ...out, reply: `${out.reply}\n${note}`, parts: [...(out.parts ?? [out.reply]), note] };
        }
      }
      const reminders = Array.isArray(loaded.reminders) ? loaded.reminders : [];
      const reminderLines = reminders.map((r:any) => typeof r.speak_line === "string" ? r.speak_line.slice(0,2000) : "").filter(Boolean);
      const respond = () => {
        const reply = (flowCtx.note ? `${flowCtx.note} ${out.reply}` : out.reply) + (artifactNote ? `\n${artifactNote}` : "");
        const visibleReply = [reply, ...reminderLines].join("\n");
        // The same reply as separate messages for a texting channel: the note, each part whole, then the reminders.
        const parts = out.parts ? [...(flowCtx.note ? [flowCtx.note] : []), ...out.parts, ...(artifactNote ? [artifactNote] : []), ...reminderLines] : null;
        return { thread_id: tid, reply: visibleReply, action: null, capabilities: out.capabilities, turn_key: turnKey, reminders, ...(out.task ? { task: out.task } : {}), ...(out.batch ? { batch: out.batch } : {}), ...(parts ? { parts } : {}), ...(artifactsField ? { artifacts: artifactsField } : {}), ...((out as any).fileCards?.length ? { file_cards: (out as any).fileCards } : {}), ...(turnPostings.length ? { postings: turnPostings } : {}), ...(shapeField ? { shape: shapeField } : {}), meta: { career: true, intent: out.intent, result_status: out.resultStatus, contained: out.contained, ...(agentMeta || {}) } };
      };
      const commitTurn = (events: unknown[]) => clock.wait("commit", () => persistence.commit({ userId: user.id, threadId: tid, turnKey, requestHash, revision: loaded.revision, accountVersion: loaded.accountVersion, snapshot: clock.sync("snapshot_extract", () => host.extractSnapshot(ctx)), patch: ctx._hostPatch, input: userContent, response: clock.sync("respond", respond), taskIntent, batchIntent, events }));
      clockTag = { intent: out.intent ?? null, handler: out.handler ?? null };
      const confirmRows = confirmEvents.rows();
      let saved;
      try {
        saved = await commitTurn(confirmRows);
      } catch (error) {
        // RESUME CONFIRM RACE (2026-10-30): the save and the confirmation's events commit together, so an event that could
        // not be written failed the whole commit. A refused save (another thread saved first) is still refused and said
        // ("send it again"). Any other failure of the evidenced commit: the confirmation is not claimed. Its entries go
        // back to drafts, the turn is saved without them, and the reply says nothing was confirmed (a failure of that
        // save as well answers as unsaved, below).
        const code = error && typeof error === "object" && "code" in error ? String((error as any).code) : "storage_unavailable";
        if (!confirmRows.length || CONFLICT_CODES.includes(code)) throw error;
        console.error("career evidence: the confirmation's events were not recorded; its entries stay drafts:", (error as Error)?.message ?? error);
        const ids = new Set(confirmRows.map((e: any) => e?.detail?.confirmation_event_id).filter(Boolean));
        const unstamped: string[] = [];
        for (const f of Array.isArray((ctx as any).profile?.facts) ? (ctx as any).profile.facts : []) {
          if (!f || !ids.has(f.confirmation_event_id)) continue;
          Object.assign(f, { status: "draft", needs_confirmation: true });
          for (const k of ["provenance", "confirmation_event_id", "confirmed_at", "source_ref"]) delete f[k];
          unstamped.push(f.id);
        }
        // KNOWN GAPS (2026-10-30): a fact stated in chat whose event was not written stays a statement on the record, never
        // called confirmed (evidenceStatedFacts' rule for an event that cannot be recorded); its reply is unchanged.
        for (const f of Array.isArray((ctx as any).statedFacts?.facts) ? (ctx as any).statedFacts.facts : []) {
          if (!f || !ids.has(f.confirmation_event_id)) continue;
          for (const k of ["provenance", "confirmation_event_id", "confirmed_at"]) delete f[k];
        }
        // The account memory and stated facts the first try put on the patch carried the stamps; extractSnapshot rebuilds them.
        if (ctx._hostPatch && ("memory" in ctx._hostPatch || "stated_facts" in ctx._hostPatch)) { const { memory: _m, stated_facts: _s, ...rest } = ctx._hostPatch; ctx._hostPatch = rest; }
        if (confirmEv) {
          const ev: EvidenceResult = { ...confirmEv, stamped: Math.max(0, confirmEv.stamped - unstamped.length), refused: confirmEv.refused + unstamped.length, held: [...confirmEv.held, ...unstamped] };
          out = { ...out, reply: (heldReply(ev) ?? out.reply) + (spendNote ? `\n${spendNote}` : ""), parts: undefined, resultStatus: ev.stamped ? "partial" : "not_confirmed" } as typeof out;
        } else if (unstamped.length) {
          // The brain's confirm_profile_fact: its reply said the fact was confirmed; it is not, so the reply says so instead.
          out = { ...out, reply: confirmNotRecordedReply(unstamped.length) + (spendNote ? `\n${spendNote}` : ""), parts: undefined, resultStatus: "not_confirmed" } as typeof out;
        }
        saved = await commitTurn([]);
      }
      // WO-028: "forget everything" also removes the tailored resumes (they carry the person's name and email); best
      // effort, after the erase is recorded, like the rest of the erase's side effects.
      if (ctx._hostPatch?.erase === true) await supabaseResumeStore(admin).removeAll(user.id).catch((e) => console.error("career erase: resumes", e?.message ?? e));
      // A job watch set, changed, paused or stopped by text is the person's alert settings, which the scheduled alerts
      // run reads (career_watch_alerts.ts). After the save: a refused save writes none; a failed write never fails it.
      await syncWatchAlerts({ userId: user.id, before: loaded.watchState, after: ctx.alertWatchState, erased: ctx._hostPatch?.erase === true, store: supabaseAlertStore(admin), now: Date.now() })
        .then(async (r) => {
          if (r.action === "refused") console.error("career watch alerts: not saved:", r.reason);
          // D-072 (files writers): a watch set, changed, paused or stopped is a change to the person's search plan (F-04).
          if (r.action === "saved" || r.action === "off") await searchPlanAfterWatch(admin, user.id);
        })
        .catch((e) => console.error("career watch alerts:", e?.message ?? e));
      flowCtx.note = null;
      // R10 F.3: the stop's effect, read back from the authoritative state after the commit. The reply above stands only
      // if the read agrees; otherwise the person is told exactly what is not confirmed.
      if (stopTurn && !saved.replay) {
        const rb = await readControl(admin as any, user.id, tid);
        const why = stopTurn.kind === "account"
          ? (rb.paused !== true ? (rb.paused === null ? "the account record could not be read back" : "the account record does not show the pause") : rb.quiet !== true ? (rb.quiet === null ? "the send paths' pause check could not be read" : "the send paths' pause check does not show it") : null)
          : stopTurn.kind === "resume"
            ? (rb.paused !== false ? (rb.paused === null ? "the account record could not be read back" : "the account record still shows the pause") : null)
            : (stopTurn.cancelled?.includes("people_list") && rb.planOpen !== false ? (rb.planOpen === null ? "this conversation's record could not be read back" : "this conversation still holds the people list") : null);
        if (why) {
          console.error("career stop: read-back disagrees:", stopTurn.kind, why);
          const sent = { ...saved.response, reply: notConfirmedReply(stopTurn.kind, why), parts: undefined, meta: { ...(saved.response?.meta ?? {}), result_status: "not_confirmed" } };
          delete (sent as any).parts;
          // The stored copy is the reply sent (a replay of this turn returns it, and the thread shows it).
          if (!(await storeSentReply(admin as any, { userId: user.id, threadId: tid, turnKey, response: sent }))) console.error("career stop: the stored copy could not be corrected");
          return json(cors, sent, 200);
        }
      }
      return json(cors, saved.response, 200);
    } catch (error) {
      const code = error && typeof error === "object" && "code" in error ? String(error.code) : "storage_unavailable";
      turnEffects.on = false;
      const conflict = CONFLICT_CODES.includes(code);
      return json(cors, { error: code, reply: stopTurn ? unsavedStopReply(stopTurn.kind, stopHold) : conflict ? refusedSaveReply(code, turnEffects) : UNSAVED_REPLY, action: null, turn_key: turnKey,
        turn_effects: turnEffects.writes.size > 0 || turnEffects.queued > 0 || turnEffects.sent > 0 || turnEffects.sendUnknown > 0 }, conflict ? 409 : 503);
    } finally {
      await ledger.finish().catch((e) => console.error("turn cost ledger:", e?.message ?? e));
      // D6: counts only (never content): postings scored this isolate (router + search), and whether this was its first turn.
      clock.flush({ ...clockTag, scored_n: ((CareerRouter as any).scoredCount?.() ?? 0) + scoredN(), cold: isolateTurns++ === 0 });
      await gate?.leave();
    }
  } catch (e) {
    console.error(e);
    return json(cors, { error: "internal" }, 500);
  }
}

function json(cors: Record<string, string>, body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, "content-type": "application/json" } });
}
