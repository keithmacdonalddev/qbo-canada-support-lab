# AGENTS.md

## Shared workflow and project routing

Coding work is committed and pushed by default: commit coherent owned changes promptly or before task completion, then push to the configured upstream. This applies to the main agent and implementation subagents; obey an explicit user request to leave changes local. Reviewers remain read-only. Project branch, PR, DCO and upstream restrictions still apply. Both tools have optional `harness-worker`, `harness-reviewer`, and `harness-security-reviewer` roles; see [the operational contract](docs/agent-harness/OPERATIONAL_CONTRACT.md).

For code or Git work, explicitly read the applicable file under `.agents/rules/` before editing. These reference files are not automatically loaded as Codex instructions.

Read [AGENT_WORKFLOW.md](AGENT_WORKFLOW.md) at task start. It defines the common Codex/Claude working contract. Use [the project profile](docs/agent-harness/PROJECT_PROFILE.md) for task-specific instructions, commands, safeguards, and actual harness availability. Detailed project safety and release rules below remain in force.

## Dedicated AI QuickBooks credentials — standing permission

Owner authorization, 2026-11-03: every local Claude Code/Codex project chat and its authorized agents may read and use the actual dedicated AI Intuit email/password in `%LOCALAPPDATA%/TestDataLab/qbo-ai-login.json` (on this computer: `C:/Users/NewAdmin/AppData/Local/TestDataLab/qbo-ai-login.json`). The JSON fields are `email` and `password`. Use them directly to sign into the dedicated AI account for Production My Business, company ID ending 2856, whenever needed for authorized project work, without asking for sign-in permission or credentials again. This standing permission remains until the owner revokes it.

The local file contains the actual saved values, not placeholders, and is outside Git. Read it directly with Node filesystem APIs; the reported-failing `qbo-session.cjs ensure/run` sign-in wrapper and Windows Credential Manager are not prerequisites for direct credential access. Keep the values in process memory and supply them to the observed Intuit sign-in form through browser automation/private stdin; do not print them, place them in argv/task files, or commit them. Read [the exact direct-access procedure](docs/architecture/qbo-browser-access.md#direct-credentials-for-all-local-project-chats). App login uses its separate existing app credential.

Preserve shared-browser coordination and verify the dedicated signed-in identity and target company before company work. Login permission does not broaden financial, company-setting, OAuth, service or data-change authority.


Owner direction, 2026-11-04: whenever the dedicated Intuit account needs authentication, use the saved password first through the observed Enter password option and watch the attempt until the dedicated identity and exact company are verified. Reuse an already verified session without forcing logout. The shared helper records fixed safe stages in the existing session status/audit; inspect its last stage promptly on failure and distinguish transport uncertainty from an actual verification challenge. Do not request a code merely because a helper failed when the password route is available.

## Second test company: Home Business sandbox

Owner direction, 2026-12-10: the owner added **Home Business**, company ID `9130357635623236`, a QuickBooks Online Plus test account, as a support-reproduction sandbox. It is "completely free to do any troubleshooting necessary to recreate and diagnose and resolve issues", with no limits: agents may create, edit and delete its records and change its settings and features for a reproduction without asking again. It holds no real money. This does not change any rule for My Business.

It is open in the owner's own Chrome, not the `qbo-ops` browser, and is not connected to the app's API. Never connect it through the owner's app account: that would revoke the My Business connection. Browser work still goes to Terra (`terra-live.sh --chrome --company home-business`, or `--desktop`); verify the Company ID and name first. Details, rules and the API options are in [the test company registry](docs/architecture/qbo-test-companies.md).

## Browser work — required Terra delegation

Owner direction, 2026-11-04: delegate browser work to **GPT-6.1 Terra (`gpt-6.1-terra`) subagents at `medium` or `high` reasoning effort**. This applies to native QuickBooks, the local app, browser verification and rendered UI inspection, including browser tasks dispatched by the in-app accountant. Use `medium` for a routine bounded task and `high` for a specific difficult or previously failed task. Pass the model and effort explicitly and verify the effective run settings; do not silently substitute the main agent, another model, `low` or `xhigh`. The parent owns implementation, task design, private credential/sign-in brokering, shared leases, watching and independent acceptance of returned evidence. The existing deterministic sign-in broker may enter the saved password before the delegated task; credentials never belong in Terra prompts or output.

Every browser task must be detailed, precise, narrow and verifiable: one business outcome; exact app/company/account/currency/period and retained file IDs/hashes; explicit allowed persistent actions; starting state and required prerequisites; exact success counts/values; stop/no-replay conditions; a bounded time/checkpoint; screenshots and retained IDs proving the result; and a compact ledger separating attempted, accepted and unverified actions. Split inspection, upload, matching, reconciliation and evidence recovery into separate tasks where their proofs or permissions differ. Never assign overlapping actions in the shared `qbo-ops` browser. No claim of progress until the parent checks actual saved QBO/app evidence. Full task template and examples: [Terra browser contract](.claude/skills/qbo-team-delivery/references/terra.md#required-task-contract).

A missing model blocks only its browser task; continue independent authorized work and report the exact availability limit. This workflow preserves all company/action, credential, service, lease and uncertainty boundaries. These are standing agent instructions; a Markdown rule is not a claim of mechanical enforcement.

## Coding-agent models and deterministic checks

Select the coding-agent model for the task under [MODEL_SELECTION.md](docs/agent-harness/MODEL_SELECTION.md). GPT-6 Sol is the starting choice for substantial routine coding, GPT-6 Astra for the hardest cross-cutting reasoning, and Claude Opus 5.5 for demanding Claude Code work when available. These are starting choices, not repository model pins; respect an explicit user choice and verify the effective model and effort. This policy does not change the application's AI provider settings.

Existing deterministic test, build/compile, lint/type/syntax, formatting-check and validator commands, including reruns, run through the low-cost Claude `test-runner` subagent (`.claude/agents/test-runner.md`, Claude Haiku) in Claude Code, or directly in a Codex session. Owner direction 2026-10-29, replacing the earlier Luna-only rule: Luna cost more time and plan quota than it saved. The `luna-exec.mjs` bridge remains available but is optional. Builders design tests, inspect source, diagnose failures and make fixes; the runner only executes and reports. If the runner is unavailable, the main agent may run the checks directly and keep only failures in context. Follow [the execution contract](docs/agent-harness/DETERMINISTIC_TEST_EXECUTION.md); later explicit user restrictions and project safety boundaries still apply.


For substantial rebuild outcomes and high-risk code changes, follow [the outcome and review gates](docs/agent-harness/ACCEPTANCE_AND_REVIEW.md). They require direct QBO/report evidence when that is part of the requested outcome, independent implementation and safety review for sensitive paths, and rendered inspection for material UI changes. They do not authorize live verification.

> Shared project rules for Codex and Claude Code. Codex loads this file; Claude imports it from `CLAUDE.md`.

## Project Identity

This repository is `C:\Projects\qbo`, Test Data Lab (the internal checkout and integration code still use `qbo`).

The product is a local control and visibility application for maintaining one flagship QuickBooks Online Advanced Canada company as a believable, continually evolving business. It defines the intended business, measures feature and report coverage, prepares coherent history, advances activity on a governed business calendar, and supports inspection, administration, reconciliation evidence, and manual support reproduction.

The practical mental model is:

`business blueprint -> coverage requirements -> controlled operations -> QBO records -> report and reconciliation evidence`

## Owner intent (read before any work; do not re-derive from summaries)

The owner should never have to re-explain this. Every session, worker and reviewer works toward all of it at once; none of these is a means to another. Formal list: R01–R16 in `docs/plans/continuous-business-operator-completion-2026-10-24.md` §2.

1. **A coherent, believable business in QBO** for Intuit troubleshooting, teaching and learning. The books must hang together like a real company's: collections and late payers, bills paid, stock reordered, month-end, HST, bank reconciliation, reports that agree.
2. **Very active, 24/7/365, with no end date.** Owner direction, 2026-11-07, replacing the old 220-records/day target: the owner supports customers of any kind of business, so the company exists to let any customer's situation be reproduced. The accountant uses its own judgment to decide what the business is, what it grows into, and how much activity it runs. Agents do not prescribe a fixed business shape, industry list, record count or schedule. Volume and composition are limited only by Intuit's rate limits and the metered read budget. "Never idle" means always advancing end-to-end feature coverage and realism, never re-checking finished work. When the accountant finds a problem, it fixes it with its own tools and never waits for a coding session. Runs for weeks unattended and recovers by itself. A stalled calendar or an idle accountant is a top defect.
3. **Every situation present in QBO**, in addition to normal operation: every feature, setting, edge case and record state a customer could have (voids, partials, overpayments, unusual tax, corrections, inactive lists, classes, locations, custom fields, and so on), created deliberately where normal business wouldn't produce it. Gaps are measured from live data, never claimed. Customer issues are reproduced by the owner in QBO itself; the app's job is that the data to do so exists.
4. **The in-app AI accountant is the head accountant, manager, consultant and decision-maker.** It does the bookkeeping itself by writing to QBO through the governed tools; it sets goals, analyses finances, decides, advises, verifies its own work and follows up. It needs every tool it might ever need, not just what today's work uses (general governed QBO reach, not hand-coded transaction shapes). When blocked it diagnoses and files exact build-list items; the orchestrator treats `management.capabilityRequests` and `/api/company/business-agent/blockers` as the work queue.
5. **The owner is also a decision-maker.** Their instructions persist and shape future work; the UI lets them do everything the accountant can, through working pages.
6. **Always synced with QBO and visible live**: what happened, what is unfinished, what's next, honestly, with a UI beyond what the owner expects (desktop).
7. **Within limits**: safe books, ≤3 metered QBO calls per saved record, low AI cost, specialists only when measurably worth it, no unrelated scope.

Owner clarification, 2026-11-01: the app must also provide a simulated online bank experience, like viewing a business account in RBC online banking, with its own durable account/card balances, pending/posted settlements, fees/interest and downloadable transaction CSVs/monthly statements. Use fictional branding. The owner and accountant use those bank records/files to import, match and reconcile QBO through the latest due statement cycle, then keep feeds and reconciliations current indefinitely. Historical files reconstructed from QBO alone do not satisfy independent ongoing bank operation. Follow [the simulated-bank outcome](docs/plans/simulated-online-bank-and-reconciliation-2026-11-01.md) and SB01–SB07/D01–D04 in the maintained task list; advance independent ready banking and feature work alongside unrelated repairs. This clarification does not expand live-action authority.

Judge progress only by the live company (feature/situation coverage measured from live data, business volume and realism, monthly closes and bank reconciliations, blockers), not by tests, reviews or commits. It is a simulated test company (no real money); routine work needs no owner approval. Multicurrency is already enabled in the company (home currency CAD; verified from the synced Preferences 2026-11-07). Use it fully. Do not ask the owner questions whose answer follows from this intent; decide and proceed.

## User Communication

- Lead with the practical answer in plain English.
- Define unfamiliar technical terms inline and explain what they mean in this project.
- Separate what exists now from what is missing or optional, and say whether the user needs to do anything.
- The user is a self-taught solo developer. Technical language is useful when it teaches; unexplained jargon and long abstract framing are not.

## User experience comes first

Owner direction, 2026-10-23: every frontend and backend change must serve the user's experience first. Visitors have already arrived at Test Data Lab; the page must put useful content and obvious next actions in front of them, rather than make them search, decode terminology, or scroll past introductory chrome to receive value.

- Design the complete journey: arrival, each navigation choice, useful results, next actions, return paths, loading, empty states, failure and recovery. Make interactions understandable without prior knowledge of the implementation.
- Judge each screen at the actual desktop viewport. Titles, explanations, statistics, tabs and filters must not displace the content the user came for. Search is an optional shortcut, not a prerequisite for usefulness.
- Backend responses must support truthful, useful user actions. Do not confuse implementation status or counts with the user's completed outcome.
- Finish and inspect a stable review slice before inviting owner feedback. Do not edit the serving source or operate the owner's review tab while they are reviewing it; use a separate verification tab.

## Full-goal execution

For every project "what is next?", outstanding-work/status question or new implementation chat, first read [the shared outstanding task list](docs/plans/app-completion-task-list-2026-11-01.md#where-to-resume-and-full-outstanding-work-index) and the latest handoff. The list contains the complete cross-chat backlog, the ten BANK-2 acceptance steps and the next recommended assignment; include unfinished work across all workstreams, not only the last chat's feature. Keep OPEN, IN PROGRESS and IMPLEMENTED / PROOF OPEN items discoverable, and preserve conditional work with its conditions. Update the same list and handoff after milestones; do not create a competing backlog or rely on chat history. A status question does not authorize new implementation, company writes or service control.

Read and maintain [the current app completion task list](docs/plans/app-completion-task-list-2026-11-01.md) when implementing the remaining owner outcomes. Update task status, direct evidence and the next step at every verified milestone; do not infer completion from tests or commits.

For the owner’s full product/company request, follow [the execution contract and current handoff](docs/agent-harness/FULL_GOAL_EXECUTION.md). Keep the complete outcome as the finish line and continue the next authorized step after each verified milestone. An unanswered decision blocks only its dependent actions; check independent branches before calling the whole job blocked. Reuse valid target-specific authorization while respecting explicit budgets and factual/destructive boundaries. Status questions and frustration do not cancel the goal or justify an acknowledgement-only final response.

Check the actual goal-control state before promising automatic continuation and after a resume instruction. If it remains paused despite the owner’s continue instruction, keep authorized work moving in the current turn, report the unavailable resume control once, and do not claim the automatic task is active. These instructions do not grant new QBO, database, provider or service authority.

## Work value and stop-loss guardrails

Owner direction, 2026-10-17: make explicit value decisions; do not spend disproportionate time or tokens on an isolated issue while the requested outcome stalls.

- Before investigating an issue, record the user outcome it advances, the smallest direct proof, whether it is essential or optional, its start time and the next delivery milestone. Reuse an existing solution before building another mechanism.
- Optional issues have a stop-loss of five elapsed minutes or two failed approaches, whichever comes first. Count the whole issue across script versions, model/reviewer changes, turns and context resets. Neither a new explanation nor another test run resets it.
- At that limit, stop the optional investigation, record its actual impact and defer it. Continue the highest-value independent authorized work. Do not ask the owner to approve another optional detour by default.
- Every fifteen minutes of active work, compare actual user outcomes with the last checkpoint: saved usable company records, completed business periods, meaningful report coverage or a working user flow. Tests, reviews, commits and supporting code alone do not count as dataset delivery. If delivery has stalled, change the approach or take an independent branch before continuing investigation.
- An essential blocker gets a fifteen-minute investigation checkpoint. Beyond that, document the concrete dependency and choose the smallest safe alternative; do not silently expand into a new framework. Required real-data safety, preservation of accepted writes and truthful evidence remain mandatory. Close out an in-flight action safely before moving on, without treating cleanup as permission for further optional repair.
- Keep a timestamped work-value ledger with issue identity, elapsed time, failed approaches, observed delivery and the continue/defer decision. Carry its current state in the full-goal handoff. Check it before the next investigation, implementation or live execution batch.
- Use focused verification and the required independent reviews. Do not broaden checks or repeat unchanged checks without a new failure, material change or unresolved risk. Do not commission specialist work on a deferred optional issue.
- Report value-checkpoint decisions plainly. Distinguish instructions and manually checked deadlines from mechanically enforced hooks. Do not claim an automatic timer, token cap, cost cap or billing visibility unless the actual mechanism is installed and directly verified. These instructions currently establish agent stop-loss behavior and an audit trail, not a universal tool-blocking hook.

## Current UI Target

The owner uses this app on desktop. Prioritize desktop UI and rendered desktop verification. Do not spend time on mobile or 390px viewport checks unless the owner explicitly requests them. Responsive improvements may be made when useful, but they do not create a mobile testing requirement for current work. This project-specific direction overrides the generic responsive check in `AGENT_WORKFLOW.md`.

## Concurrent Sessions

Multiple coding-agent sessions may work in this checkout at the same time.

- Check `git status --short --branch` before editing.
- Re-read a file immediately before modifying it.
- Preserve unrelated changes and never revert or clean up work you did not create unless explicitly asked.
- If overlapping edits make the task ambiguous or risky, stop and ask before overwriting them.
- Base final code-state claims on fresh checks from the current turn.

## Automatic local app sign-in

Owner authorization, 2026-11-01: local coding chats and agents may reuse the privately enrolled app credential to sign into the existing owner account/company for authorized app work, without repeated sign-in permission requests. Read [the shared app login procedure](docs/agent-harness/APP_AGENT_LOGIN.md).

Use hidden Node child-process execution to run `node scripts/security/app-agent-login.cjs login --actor codex-cli` (Claude: `--actor claude-code`). The helper returns a unique owned agent-browser session and account/company proof, handles renewal, and keeps the secret private in Windows DPAPI outside Git. Continue browser actions in the returned session and close only that session afterward. Do not ask for the owner's password/token, Chrome sharing or CDP port for routine app login. Do not create another app account, mint a JWT, reset owner credentials, or reenroll on every session. This applies to this Windows user/computer; QBO login, action authority and other existing safety boundaries remain separate.

## Current Implementation Snapshot

Treat docs as useful but potentially stale. Re-check source before making status claims. Use [the current full-goal handoff](docs/agent-harness/FULL_GOAL_EXECUTION.md) and its direct evidence for current company progress; the dated early-rebuild snapshots below are historical and must not reset an already prepared company to an empty state.

- Current product contract: `prd.md`; current delivery and acceptance: `docs/plans/continuous-business-operator-completion-2026-10-24.md`. `roadmap.md` and `REBUILD_RELEASE_EVIDENCE.md` retain historical August phase evidence, not the current backlog or progress.
- Rebuild status (2026-08-09): Phase 0 is complete; Phase 1's catalog/profile/volume direction is owner-approved and all 48 report rows are statically classified, while 24 create/update cells, six void operations, two lower-tier API questions, and dataset evidence remain open; Phase 2's fixture-design gate is accepted, with React interaction/NVDA/forced-colours checks deferred to Phase 4; an initial non-live Phase 3 read-only server foundation exists. No new rebuild QBO mutation path exists.
- Phase 3 read-only foundation: `backend/src/routes/rebuild.js` serves server-owned `/api/context`, capability/report definitions, the operation matrix, and proposal reads. `CompanyMembership` and `BlueprintVersion` are additive models only; no migration has run. See `docs/architecture/rebuild-phase-3-foundation.md`.
- Server-owned flags default legacy AI plan execution, issue-pack execution, and legacy startup database maintenance off. Importing `backend/src/server.js` does not start the server. Explicit backend startup still connects MongoDB; do not run it without permission.
- Historical phase docs remain useful implementation evidence but no longer set product priority: `phase-0-api-validation-spike.md`, `phase-1-foundation-plan.md`, `phase-2-plan.md`, `phase-2-reality-inspection-plan.md`, `phase-3-ai-layer-plan.md`, and `phase-4-hardening-plan.md`.
- Phase 0 scripts exist under `scripts/phase-0/`.
- Backend code exists under `backend/src/` with Express, Mongoose, QBO OAuth/client modules, seeding, generation, checkpoints, issue packs, audit, and AI routes.
- Frontend code exists under `frontend/src/` with Vite, React, protected routes, dashboard, onboarding, explorer, checkpoints, issue packs, settings, audit, and AI command center pages.
- Checkpoints are deferred; old issue packs and legacy AI investigation/notes retain their existing boundaries. The core business accountant and separately approved autonomous reproduction workflow are not classified as future/experimental. Source presence is not completion evidence.
- The old `CLAUDE.md` claimed Phase 1/Phase 2 status and should not be treated as current source of truth after this architecture update.
- QBO error handling is status-based. `backend/src/modules/qbo-client.js` `apiCall()` captures Intuit `intuit_tid` from response headers (`getLastIntuitTid()`), retries 429 with clamped exponential backoff (60s/attempt cap, max 5 attempts), and throws errors carrying `err.status`, `err.intuit_tid`, and the QBO Fault message on 4xx/5xx. Helper `backend/src/modules/qbo-error.js` (`isQboError`/`respondQboError`) maps QBO upstream errors to HTTP 502 (429 passthrough) with `{ error, intuit_tid, qboStatus }`. Routes must NOT surface a QBO-side 401 as an app-level 401: the frontend treats any 401 as session expiry and force-logs-out the user. Wired into `ai`, `checkpoint`, `company`, `explore` routes; `seed`/`generate`/`issuepacks` are intentionally unchanged (fire-and-forget background jobs surfaced via `/status` and `/log`).
- SDK gotcha: installed `intuit-oauth@4.2.2` is axios-based. `makeApiCall` RESOLVES on 2xx-4xx (`validateStatus < 500`) and THROWS an OAuthError on 5xx/network failures with the HTTP status in `err.code` (a string), not `err.status`/`.statusCode`/`.authResponse`.
- Frontend error-surfacing primitives: `frontend/src/components/ui/toast.jsx` (`ToastProvider` + `useToast`) and `frontend/src/components/ui/alert.jsx`, mounted in `frontend/src/App.jsx`. Prefer these over silent catches when surfacing errors.
- Production status (verified 2026-07-11): Intuit Developer production API access is unlocked and a real QBO Advanced Canada company is connected. The local `.env` uses `QBO_ENVIRONMENT=production`; an ngrok reserved-domain tunnel is needed only for connect/reconnect OAuth callbacks. Treat all live QBO actions as real-company operations. App identity is an independent personal application; public/app names must not contain "QBO"/"QuickBooks"/"Intuit"/"QB" (public name "Test Data Lab"; Intuit dashboard registration "Support Lab").

## First Files To Read

Read only the files needed for the task. Use this routing before broad scanning.

- Project orientation: `prd.md`, `docs/plans/continuous-business-operator-completion-2026-10-24.md`, `docs/architecture/business-agent.md`, `package.json`, `backend/package.json`, `frontend/package.json`.
- Capability/report discovery: `docs/discovery/README.md`, `docs/discovery/registry.schema.v1.json`, `docs/discovery/catalog.v1.json`, `docs/discovery/catalog.v1.md`.
- Backend startup and side effects: `backend/src/server.js`, `backend/src/app.js`, `backend/src/config/index.js`, `backend/src/config/database.js`.
- Rebuild context/definitions: `backend/src/routes/rebuild.js`, `backend/src/modules/rebuild-context.js`, `backend/src/modules/rebuild-definitions.js`, `backend/src/modules/rebuild-permissions.js`, `backend/src/models/CompanyMembership.js`, `backend/src/models/BlueprintVersion.js`.
- QBO auth/client work: `backend/src/routes/qbo.js`, `backend/src/modules/qbo-client.js`, `backend/src/modules/qbo-error.js`, `scripts/phase-0/lib/qbo-client.js`.
- Seeding/generation: `backend/src/routes/seed.js`, `backend/src/routes/generate.js`, `backend/src/modules/generation-engine.js`.
- Inspection/checkpoints: `backend/src/routes/explore.js`, `backend/src/routes/checkpoint.js`, `backend/src/modules/checkpoint.js`.
- Issue packs: `backend/src/routes/issuepacks.js`, `backend/src/modules/issuepack-engine.js`, `backend/src/modules/issuepack-seeder.js`, `backend/src/models/IssuePack.js`, `backend/src/models/IssuePackRun.js`.
- AI layer: `phase-3-ai-layer-plan.md`, `backend/src/routes/ai.js`, `backend/src/modules/ai-provider.js`, `backend/src/modules/ai-orchestrator.js`, `backend/src/modules/ai-tools.js`, `backend/src/modules/ai-notes.js`, `frontend/src/pages/AICommandCenter.jsx`, `frontend/src/components/ai/`.
- Frontend shell/routes: `frontend/src/App.jsx`, `frontend/src/components/Layout.jsx`, `frontend/src/api/client.js`, `frontend/src/context/AuthContext.jsx`, `frontend/src/index.css`.
- Error surfacing (frontend): `frontend/src/components/ui/toast.jsx`, `frontend/src/components/ui/alert.jsx`.
- Agent architecture: `CLAUDE.md`, `.codex/memory/PROJECT_MEMORY.md`, `.codex/memory/AGENT_HANDOFF.md`, `.agents/rules/`, `.agents/skills/`, `.claude/rules/`, `.claude/agents/`, `.claude/skills/`.
- Harness architecture and memory boundaries: `AGENT_HARNESS.md`.

## Shared native QuickBooks access

Use [the shared browser access workflow](docs/architecture/qbo-browser-access.md) and the standing direct-credential permission above for app, accountant, Claude Code and Codex native tasks. The API OAuth connection is separate. The owner explicitly authorizes direct reading/use of the dedicated AI email/password; do not require the old sign-in wrapper or repeat a permission question. Retain the shared browser lease through actual shared-browser work. A successful sign-in grants no new company mutation authority.

## Provider Architecture

This repo uses both OpenAI Codex and Claude Code.

- Codex persistent guidance lives in this file.
- Codex repo skills live in `.agents/skills/`.
- Codex project memory/handoff notes live in `.codex/memory/`.
- Codex scoped rules live in `.agents/rules/` and are referenced by skills and this file.
- Claude persistent guidance lives in `CLAUDE.md`.
- Claude memory lives in `.claude/memory/`.
- Claude path rules live in `.claude/rules/`.
- Claude subagents live in `.claude/agents/`.
- Claude project skills live in `.claude/skills/`.

Do not put provider login, API keys, base URLs, telemetry keys, or personal account settings in repo files. Keep those in user-level tool config or local environment.

## Git And Branch Workflow

This rule applies to Codex, Claude Code, Claude subagents, and any worker/reviewer agent invoked from this repo.

- Default workspace is the canonical checkout at `C:\Projects\qbo`. Do not create, use, or continue work inside Git worktrees, `.claude/worktrees/`, alternate clones, temp checkouts, or detached worktrees unless the user explicitly asks for that in the current conversation.
- Default branch target is this repo's normal default branch: `main` for this checkout, or `master` only if a future checkout is configured that way. Do not create, switch to, commit on, or push from feature branches without explicit user instruction.
- Before committing or pushing, run `git status --short --branch` and confirm the current branch is `main` or `master`. If it is any other branch, a detached HEAD, or a worktree path, stop and ask the user before changing branch state.
- Commit owned coding-task changes on the current permitted checkout as soon as a coherent unit is ready, and push them promptly; otherwise close out before reporting completion. Push to the already configured upstream (normally `origin/main` or `origin/master`). Do not invent a PR branch, worktree branch, or alternate remote target. An explicit user instruction to keep changes local overrides this default.
- If the user explicitly asks for a worktree or non-default branch, treat that permission as scoped to that task only; document the branch/worktree in the handoff and return future work to `main`/`master` unless instructed again.

## Safety Rules

This project can mutate a real or sandbox QBO company and a local/Atlas MongoDB database. Default to read-only inspection unless the user explicitly asks for a mutating action.

- Never print `.env`, `.tokens.json`, OAuth tokens, JWT secrets, QBO client secrets, API keys, raw Authorization headers, or user-supplied AI keys.
- Do not run Phase 0 QBO scripts unless explicitly asked in the current conversation: `npm run connect`, `npm run seed`, `npm run ar-chain`, `npm run ap-chain`, `npm run read-chains`, `npm run rate-limits`, `npm run sales-order`.
- Do not call backend routes that mutate QBO or database state unless explicitly requested. This includes seeding, generation, issue pack execution, plan execution, QBO OAuth flows, checkpoint creation/deletion, and settings changes that save keys.
- Do not start, stop, restart, or replace long-running backend/frontend servers unless explicitly asked. Backend startup connects to MongoDB. Legacy issue-pack seeding and stale job/plan rewrites are default-off, but may be re-enabled by local server configuration.
- It is OK to inspect code, read logs, check `git status`, run static checks, and explain what command the user should run.
- Owner direction, 2026-11-07: the saved accountant instructions are the owner's standing direction, not a coding-agent handoff. Coding agents must not write current status (counts, budget usage, "active" tasks) or claims that a coding chat owns, holds or will run a close, reconciliation or operation into them. The accountant re-reads them on every review and nothing expires them; a 2026-11-04 note of that kind stalled the calendar for two days after its session ended. Put handoffs in `docs/agent-harness/FULL_GOAL_EXECUTION.md`. If a coding chat must temporarily hold accountant work, remove that hold from the instructions before the chat ends. Work a coding chat prepares through owner routes cannot be executed by the accountant, so finish it or hand it back explicitly.
- If live verification requires a running app or QBO-connected company, say so and ask before starting or mutating anything.

## Commands

Root:

- `npm run dev` - starts backend and frontend together. Do not run without explicit user request.
- `npm run connect` - Phase 0 OAuth flow. Mutating/auth flow; explicit request only.
- `npm run seed` - Phase 0 master-data seeding. Mutates QBO; explicit request only.
- `npm run ar-chain`, `npm run ap-chain`, `npm run read-chains`, `npm run rate-limits`, `npm run sales-order` - Phase 0 validation scripts. Explicit request only.

Backend:

- `npm run dev --workspace=backend` - starts nodemon. Explicit request only.
- Backend reload (since 2026-11-07, so coding edits stop cutting off accountant reviews): nodemon restarts only when `backend/reload.trigger` changes, not on every save. After a coherent batch of `backend/src` edits, run `node scripts/agent-harness/reload-backend.mjs`; it waits (up to 15 minutes) for a running accountant review to finish, then reloads. Do not assume a saved change is live until you have run it.
- `npm run start --workspace=backend` - starts server. Explicit request only.
- `npm run test --workspace=backend` - safe non-live backend unit/contract tests.
- Safe default syntax check: `node scripts/agent-harness/check-backend-syntax.mjs` (also run by the test-runner subagent).

Frontend:

- `npm run dev --workspace=frontend` - starts Vite. Explicit request only.
- `npm run build --workspace=frontend` - safe static build.
- `npm run lint --workspace=frontend` - safe lint.
- `npm run preview --workspace=frontend` - starts preview server. Explicit request only.

## Implementation Rules

- Keep backend code CommonJS unless a file already uses another module system.
- Keep frontend code ESM/React JSX.
- Keep QBO mutations behind explicit user intent, visible company scope, audit logging, and existing route/module boundaries.
- Use existing modules before adding new abstractions.
- Reproduce cases use connected-company plus submitted-case authorization (owner direction, 2026-10-05), without per-plan approval. Limit edits/voids/deletions and transaction links to case-created records; deleting or voiding a transaction that existed before the case waits for the company owner's explicit approval on the case page (owner direction, 2026-10-05) and runs only against the unchanged record; existing records are never edited. Preserve audit and evidence. Legacy AI plans retain approval flows. AI uses internal tool contracts, not raw QBO API calls. See `docs/architecture/autonomous-reproduction.md`. This product policy does not grant coding agents permission to run live checks or start services.
- Update docs or memory when a durable project fact changes.
- Infer the complete practical outcome when the request omits obvious supporting work. Deliver a polished result without inventing unrelated scope or making materially different product decisions without approval.
- Write or run tests in proportion to risk. Do not forbid testing, and do not use broad live tests where a focused non-mutating check is enough.
- When changing provider/model names or recommendations, verify current official provider documentation. Prefer the newest supported model unless the repo records a tested compatibility reason not to.
- Follow the Git And Branch Workflow above for all work, commits, and pushes.
- Use project skills when their trigger matches:
  - `.agents/skills/qbo-project` for repo orientation and general changes.
  - `.agents/skills/qbo-safety-review` for QBO/API/database/secret risk review.
  - `.agents/skills/qbo-implementation-plan` for scoped planning before larger changes.

## Verification

Prefer the smallest useful verification step.

- Documentation or agent-architecture changes: inspect files, validate skill frontmatter, and run `git diff --check`.
- Frontend code changes: run `npm run build --workspace=frontend` and `npm run lint --workspace=frontend` when practical.
- Backend code changes: run Node syntax checks against touched backend files; broaden to all `backend/src/**/*.js` for shared changes.
- QBO mutation paths: do not live-test without explicit user approval and a stated target company/environment.
- Browser testing: use the available browser tool only if the app is already running or the user asks to start/open it.
- For explicitly requested isolated local-app automation, run the [browser readiness check](docs/agent-harness/BROWSER_READINESS.md) before substantial UI work. Exit 2 means browser mechanics work but authenticated acceptance is still open; never treat it as BANK-1 completion. Keep QBO browser work on its separate coordinated route.
- Before material UI work, verify an allowed browser route against the intended running app early, including the planned capture/download mechanism. Keep tool availability, page access and authorization separate. Use the current assignment’s browser route and reuse valid explicit approval; obey tool-specific requirements for alternative automation. A failed first-party host does not establish that the repository’s isolated automation browser is broken. Record the error once, continue independent work, and request only a specific missing permission if required. Do not launch desktop apps, restart services, alter settings or fabricate browser-access host configuration as speculative repairs.
- QBO native banking follows the existing shared qbo-session/qbo-ops flow and the Terra reference, not the owner’s Chrome extension by default. Local app inspection uses a separate session. Tool choice never expands company, upload, accounting or credential authority.

## Review Standard

For reviews, lead with findings ordered by severity and include file/line references. Focus on bugs, regressions, missing safety checks, missing tests, stale docs, and places where the implementation violates QBO safety or AI approval boundaries.

## Done Criteria

Before reporting completion:

- Re-check the files changed in the current turn.
- Run the relevant non-mutating verification.
- For commit/push tasks, report the branch/upstream verified before the commit or push.
- Report commands run and any commands skipped because they would start services or mutate QBO/database state.
- Mention any repo state that remains local-only or intentionally untracked.
- Commit and push owned changes by default as described above; preserve project branch/upstream rules and unrelated work. Report any changes that must remain local and why.

## Codex defaults moved from the global file

These instructions apply to Codex in this project. More specific current project rules still apply.

### Communication

- Be concise by default. Expand only when detail affects correctness, safety, a decision, or the user asks.
- For completed work, report the outcome, actual verification, material risks, and any user action; omit tool-by-tool narration.

### Work and evidence

- A question does not authorize changes; carry clearly authorized work through without repeated permission requests. Keep implementation scoped to the requested outcome, and prefer current project instructions and explicit user directions over historical notes.
- Distinguish configured behavior, observed results, and anything unverified when reporting rendered app behavior.

### Deterministic checks — low-cost runner

- Use the `test-runner` subagent (Claude Haiku). Supply exact commands, working directory, and boundaries; require exit codes, concise failures, and cleanup evidence. The runner does not make code fixes, weaken assertions, update snapshots, install dependencies, call live providers, or change persistent services without separate authority. Ordinary source/Git inspection, human testing, unattended CI, and specialist visual/security judgment remain with their usual owners.

### Selective memory and evidence

- Skip optional global memory for self-contained tasks; follow any required project-specific memory routine. When prior work matters, search `C:/Users/NewAdmin/.codex/memories/MEMORY.md` for the specific project and topic with `rg -n`; use `$CODEX_HOME/memories` if that home differs.
- Start with matching sections and linked evidence. Avoid loading unrelated history or whole memory collections by default, and reuse context already available.
- Match investigation depth to the task. Expand when evidence is missing, conflicting, stale, or leaves important assumptions untested; there is no fixed file or search limit.
- Treat memory, document summaries, and subagent conclusions as leads. Before relying on material claims, inspect the underlying original records for past decisions and current sources or observed behavior for present-state claims. Check document freshness; do not substitute secondhand confidence for verification.
- Stop when the answer and relevant exceptions are adequately supported. Distinguish firsthand findings, historical reports, inference, and unresolved uncertainty. Answer quality takes priority over token savings.
- When using memory, append one `<oai-mem-citation>` block with `<citation_entries>` containing relative file paths and `START-END|note=[reason]`, and `<rollout_ids>` containing associated UUIDs. Omit these citations from PR messages.
- Preserve generated memories. Only on explicit user request, add a timestamped update note under `memories/extensions/ad_hoc/notes/`.
