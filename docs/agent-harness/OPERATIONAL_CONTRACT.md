# Operational coding-agent contract

Local version [2026.12.12-1](DEVELOPMENT_STANDARD.md). Both clients read [CONTEXT.md](CONTEXT.md) on startup and use the [project profile](PROJECT_PROFILE.md) for actual commands and specialist safeguards.

## Model selection and check execution

Follow [MODEL_SELECTION.md](MODEL_SELECTION.md) for Astra leadership, independent Opus plan and outcome reviews, and the mandatory Terra browser exception. Route checks through [Sol 6.2 Low](DETERMINISTIC_TEST_EXECUTION.md). These instructions leave the application's AI and saved client assignments unchanged.

Use [ACCEPTANCE_AND_REVIEW.md](ACCEPTANCE_AND_REVIEW.md) for direct QBO outcome proof, independent sensitive-path reviews and proportionate rendered UI checks. These are coding-agent work requirements; they do not authorize live QBO or database operations.

## Git closeout

Coding requests authorize default Git closeout for the changes the coding agent makes in this repository. The main agent and implementation subagents commit a coherent owned unit promptly when practical; otherwise they commit and push before reporting task completion. No per-task confirmation is needed. An explicit user instruction to leave work local or skip commit/push takes precedence. Read-only reviewers never edit or commit.

Before editing and at closeout, inspect full status, branch and upstream. Stage exact owned paths/hunks, inspect the staged diff, and exclude pre-existing/concurrent work, secrets, local settings and unintended generated files. Push to the already configured upstream promptly. Do not change remotes, rewrite history, create branches/worktrees, or deploy/publish as Git closeout. If unrelated ahead commits, branch policy or a push failure prevents safe remote completion, report what remains local and why. This policy is project authorization for routine commits and pushes, not for unrelated external actions.

## Core specialists

Both clients define `harness-worker`, `harness-reviewer`, and `harness-security-reviewer`. They inherit the selected model rather than pinning a dated one. The implementation worker follows the default closeout policy for its assigned changes; reviewers remain read-only. The worker inherits the parent permission boundary; Codex reviewers use a read-only sandbox, and Claude reviewers have only Read/Glob/Grep tools. Native tool availability still needs verification in the loaded client. Codex parent runtime overrides can supersede a role sandbox default; check effective permissions before relying on read-only enforcement. Retain domain and design specialists and verify availability before use.

Assign disjoint paths, exclusions, target proof and a named parent. Forward the [Windows launch rules](../../AGENT_WORKFLOW.md#local-coordination-and-windows-commands) before commands. Workers do not redelegate without assignment or approve their own release. The lead reconciles local changes, verifies fresh proof and handles independent review. Keep handoffs local and sanitized. Preserve company and database safeguards.

## Shared executable hooks

`scripts/agent-harness/workflow.cjs` is a standalone Node helper with no npm dependencies. It is a development-harness prerequisite, not an application-runtime dependency. Both clients declare three events.

| Event | Behavior |
| --- | --- |
| SessionStart | Check essential document/role files and add a concise orientation message |
| UserPromptSubmit | Emit PROMPT_REMINDER.md plus the app's short PROMPT_ADDENDUM.md |
| PreToolUse | Block recognized secret-file dumps, destructive Git commands, broad staging, and workspace-root/ancestor deletion; add targeted authorization reminders for service, Git closeout, deletion, and configured app-operation commands |

Ordinary service actions and data operations are **authorization reminders**, not unconditional bans. A hook does not have a reliable record of conversational approval, so it never claims to authorize these actions or forces a second confirmation after valid approval. Root instructions and the client's permission system remain responsible for authorization. This replaces older service guards that denied even explicitly requested actions.

Hard blocks cover bounded recognized command patterns. They are not a complete shell interpreter, security sandbox, secret scanner, or application authorization system. Shell aliases, arbitrary code in interpreters, and tools outside the configured matcher are not exhaustively inspected. The helper never emits an `allow` permission decision or rewrites a tool request. Host permissions remain in force.

The shared helper reads only its fixed local policy/reminder files. It does not read transcripts, store prompts, log tool commands, contact accounts, or start/stop services. Required failure behavior is to warn and continue for missing startup or reminder data. Malformed input or failed safety inspection must deny the action without echoing private content. Verify both paths with fixtures.

## Configuration and project-specific hooks

Codex wiring lives in `.codex/hooks.json`; project configuration enables hooks. Claude wiring lives in `.claude/settings.json` using executable-plus-argument form. Old PM/runtime/workspace paths are compatibility wrappers, and their former handlers are removed from active settings to prevent contradictory duplicate reminders. Claude's project freshness check remains separate.

Hook paths resolve from the checkout, including when a session starts in a subdirectory. No personal account settings, model pins, approval modes, trust records or application services are changed by this setup.

## Verification and activation

The lead routes the [profile’s harness checks](PROJECT_PROFILE.md#commands-and-evidence) through the project runner. Exercise synthetic safety fixtures without executing their sample commands. Compare protected command logic, trigger coverage and entrypoints against the original. Verify wiring and run read-only standard validation. Keep drift scope fixed by an allowlist outside checkouts. No repository discovery, automatic synchronization or dependency on another checkout. Retain a path-only handoff for drift work.

Inspect trust status separately without accepting trust or changing permissions. Check effective hooks, model, effort and reviewer restrictions in an authorized fresh session before claiming activation. Distinguish static checks, synthetic behavior, trust and observed client execution. CLI tools may leave ordinary user-profile records. Keep those records private.

The [September 7](OPERATIONAL_VERIFICATION_2026-09-07.md) and [September 24](OPERATIONAL_VERIFICATION_2026-09-24.md) records are historical. Preserve project-specific safeguards and freshness hooks.
