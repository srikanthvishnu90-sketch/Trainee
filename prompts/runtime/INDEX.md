# Runtime prompts (what the product and its evals tell the model)

Version: v1 (2026-12-04). These prompts live in code; this index points at them so they are not copied and drift.
See any version with `git log -p -- <file>`, or the text at a commit with `git show <sha>:<file>`.

| Prompt | File | Symbol | Used by |
|---|---|---|---|
| Career brain system prompt | `supabase/functions/_shared/agent/prompt.ts` | `careerSystemPrompt(today)` | every career turn (agent-chat) |
| Reply shape rules (Telegram) | `supabase/functions/_shared/agent/prompt.ts` | `SHAPE_RULES`, `shapeRulesFor`, `NO_ATTACH_RULE` | the brain, per channel |
| Mirror rules (five checks per reply) | `supabase/functions/_shared/agent/prompt.ts` | `MIRROR_RULES` | the brain |
| Support judge (is each sentence supported?) | `supabase/functions/_shared/agent/research/support.ts` | `SUPPORT_JUDGE_SYSTEM` | the reply pipeline, per request |
| Reply writer | `supabase/functions/_shared/career_reply_writer.ts` | (module) | code-routed replies |
| Search judge | `supabase/functions/_shared/career_search_judge.ts` | `JUDGE_PROMPT_INTENT` | job search ranking |
| Eval judge A | `evals/career/run.ts` | `JUDGE_PROMPT` (with `JUDGE_A_SYSTEM` in `evals/career/judges.ts`) | S3 sittings, dev and held-out sets |
| Eval judge B (checklist) | `evals/career/judges.ts` | `JUDGE_B_PROMPT`, `JUDGE_B_SYSTEM` | S3 sittings |

## Changing one
- A change to any file in `scripts/launch/reply-code.ts`'s list is reply code: it needs review and a new S3 sitting.
- A change to an eval judge changes the judge fingerprint; the deploy standard then refuses older sittings as not
  comparable (see D-111 in `docs/architect/DECISIONS.md`). Plan a re-baseline before changing one.
- `supabase/functions/_shared/agent.ts` and `agent-chat/_shared/agent.ts` hold Upmore's old prompts (frozen archive,
  D-006); Trainee does not use them.
