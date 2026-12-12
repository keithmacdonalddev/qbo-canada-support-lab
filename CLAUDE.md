@AGENT_WORKFLOW.md

@docs/agent-harness/DEVELOPMENT_STANDARD.md

@docs/agent-harness/CONTEXT.md

@AGENTS.md

# Claude Code - Test Data Lab

For QBO sign-in, follow the imported [standing direct-credential permission](AGENTS.md#dedicated-ai-quickbooks-credentials--standing-permission): read the actual `email`/`password` from `%LOCALAPPDATA%/TestDataLab/qbo-ai-login.json` and use the dedicated AI account without asking again. The old sign-in wrapper is optional for direct login; keep shared-browser coordination. This file grants no additional company/data actions.

This file is for Claude Code sessions in `C:\Projects\qbo`.

The owner's complete product intent is the "Owner intent" section of `AGENTS.md` (imported above). It is the single source: do not restate or summarize it in memory, handoffs or prompts; link to it.

OpenAI Codex sessions use `AGENTS.md` as the primary project guidance. Claude Code imports that shared guidance above, then uses the Claude-specific architecture below.

## Claude-Specific Architecture

- Durable Claude memory: `.claude/memory/MEMORY.md` and `.claude/memory/project-overview.md`
- Path rules: `.claude/rules/git.md`, `.claude/rules/backend.md`, `.claude/rules/frontend.md`, `.claude/rules/qbo-safety.md`
- Subagents: `.claude/agents/worker.md`, `.claude/agents/implementation-reviewer.md`, `.claude/agents/qbo-safety-reviewer.md`
- Skills: `.claude/skills/qbo-project`, `.claude/skills/qbo-safety-review`, `.claude/skills/qbo-implementation-plan`

## Claude Working Notes

- Treat `AGENTS.md` as the shared project contract. Read [curated context](docs/agent-harness/CONTEXT.md) at startup and follow the [local development standard](docs/agent-harness/DEVELOPMENT_STANDARD.md) and [project routing](docs/agent-harness/MODEL_SELECTION.md). Verify the Astra relay for lead and builder work. Use independent Opus for plan and outcome review and Sol for checks. Retain the required domain reviewers and Terra browser delegation.
- Use `.claude/memory/project-overview.md` for stable project facts.
- Use `.claude/memory/MEMORY.md` for durable decisions that should carry into later Claude sessions.
- Use the safety reviewer subagent for work that touches QBO writes, OAuth tokens, user API keys, AI plan execution, or MongoDB state.
- Use the implementation reviewer subagent before considering a task done when the change affects shared backend behavior, AI execution, auth, QBO integration, or route contracts.

## Git And Branch Rule

Claude Code, subagents, and workers inherit the shared `AGENTS.md` Git And Branch Workflow.

- For coding requests, commit and push your owned changes promptly at a coherent checkpoint or before completion, unless the user explicitly asks to leave them local. This applies to the Claude main agent and implementation subagents; reviewers remain read-only. Follow the shared ownership, branch and staged-diff safeguards.

- Work in the canonical checkout at `C:\Projects\qbo` on `main` by default.
- Do not use `.claude/worktrees/`, create Git worktrees, switch/create branches, or push non-`main`/`master` branches unless the user explicitly asks for that in the current conversation.
- Before committing or pushing, run `git status --short --branch`. If the session is on anything other than `main` or `master`, is detached, or is inside a worktree path, stop and ask the user before changing branch state.

## Runtime Rule

The user owns local runtime control. Do not start, stop, restart, reload, or replace the backend, frontend, OAuth script, QBO validation scripts, or preview server unless the user explicitly asks for that runtime action in the current conversation. This covers `npm run dev`, `npm run dev --workspace=backend`, `npm run dev --workspace=frontend`, `npm run start --workspace=backend`, `npm run preview --workspace=frontend`, and the Phase 0 scripts.

Backend startup connects to MongoDB. Built-in issue-pack seeding and stale job/plan rewrites run only when `config.features.legacyStartupMaintenance` is enabled; inspect the current configuration before drawing conclusions. Startup still requires authorization.

Never free a port with `Stop-Process`, `taskkill`, or any other kill of the port owner. Identify the owner, leave it untouched, and tell the user. Inspecting ports, process owners, logs, and health endpoints is always allowed. When a change requires a restart, make the change and say exactly what to restart — do not perform the restart.

## Secret Rule

Never print `.env`, `.tokens.json`, OAuth tokens, JWT secrets, QBO client secrets, Anthropic API keys, OpenAI API keys, raw Authorization headers, or stored user AI keys.
