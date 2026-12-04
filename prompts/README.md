# Prompt library

Paste-ready prompts for building Trainee features and for each agent role, plus an index of the prompts the running
product uses. Each file carries a version line; bump it when the text changes, and say why in the file's changelog.

| Folder | What | Use it for |
|---|---|---|
| [roles/](roles/) | One prompt per agent role: builder, independent reviewer, sitting-failure fixer, eval improver | Starting an agent on a task with the full brief it needs |
| [features/](features/) | One prompt per product feature, with its spec, rules, acceptance checks and an example of good output | Briefing a builder on a feature change |
| [runtime/INDEX.md](runtime/INDEX.md) | Where the product's own prompts live in code (brain, support judge, eval judges), and how to see any version | Reviewing or changing what the model is told in production |

## How to use
1. Copy the prompt block. Fill every `<angle-bracket>` slot; delete the ones that do not apply.
2. Attach the files it names (agents read files; they cannot see this chat).
3. Check the output against the file's **Expected output** section. Anything missing is a reason to send it back.

## Rules every prompt here keeps
- Facts about the person come only from facts they confirmed (D-007); every action ends with proof or says it is
  unconfirmed (D-024).
- No model calls on an API key: testing goes through the owner's subscription (`claude -p`, keys removed).
- Never weaken a test; never quote a held-out eval turn in product code.
