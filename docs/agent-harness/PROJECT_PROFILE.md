# Test Data Lab application (qbo) agent profile

## Purpose and startup

Test Data Lab maintains and inspects a continuously evolving QuickBooks Online test business. Use [owner intent](../../AGENTS.md#owner-intent-read-before-any-work-do-not-re-derive-from-summaries) for the full outcome. Verify actual company records, reports, bank reconciliations and audit evidence when the requested result depends on them. Preserve the desktop focus. Do not run mobile or 390px checks unless explicitly requested.

This is the local project map for [standard 2026.12.12-1](DEVELOPMENT_STANDARD.md). Both clients start with [the workflow](../../AGENT_WORKFLOW.md) and [curated context](CONTEXT.md). See [operational limits](OPERATIONAL_CONTRACT.md) for hook coverage, coordination and Git closeout. Check current source and effective session settings before relying on a route.

## Read only what the task needs

Paths in the following tables are relative to the repository root. Wildcards mean select the relevant existing file; they are not automatically loaded imports.

| Work | Read |
| --- | --- |
| Product/rebuild | prd.md; roadmap.md; docs/plans/continuous-business-operator-completion-2026-10-24.md; REBUILD_RELEASE_EVIDENCE.md |
| Product status and remaining outcomes | docs/plans/app-completion-task-list-2026-11-01.md and docs/agent-harness/FULL_GOAL_EXECUTION.md |
| Orientation | .agents/skills/qbo-project/SKILL.md |
| Backend/frontend | .agents/rules/backend.md; .agents/rules/frontend.md |
| Live-company safety | .agents/rules/qbo-safety.md; .agents/skills/qbo-safety-review/SKILL.md |
| Browser work | docs/agent-harness/APP_AGENT_LOGIN.md, docs/agent-harness/BROWSER_READINESS.md, docs/architecture/qbo-browser-access.md and .claude/skills/qbo-team-delivery/references/terra.md |
| Branch policy | .agents/rules/git.md |
| Startup | docs/development-startup.md; backend/src/server.js |
| Coding-agent model choice | docs/agent-harness/MODEL_SELECTION.md |
| Deterministic checks | docs/agent-harness/DETERMINISTIC_TEST_EXECUTION.md |
| Substantial outcome, sensitive-path or material UI review | docs/agent-harness/ACCEPTANCE_AND_REVIEW.md |

Codex must explicitly read applicable `.agents/rules/` or scoped `CLAUDE.md` documents listed above; these names do not provide native Codex instruction discovery. Claude loads its own matching rules. A workflow in `.claude/skills/` can be read as a procedure by Codex when relevant, but that does not register a Codex skill or grant its tool permissions.

## Commands and evidence

Use [Sol 6.2 Low](DETERMINISTIC_TEST_EXECUTION.md) for deterministic checks, including reruns. Check current manifests, script presence and runner support first. The standard’s review, check and validation commands require the corresponding local scripts. Commands below identify the operation. Apply the [Windows launch requirements](../../AGENT_WORKFLOW.md#local-coordination-and-windows-commands) to actual launches. Source and Git inspection stay with the agent. Browser work, services, live operations and independent review have separate routes.

| Command | Purpose and boundary |
| --- | --- |
| `npm run test --workspace=backend` | Non-live backend tests |
| `node scripts/agent-harness/check-backend-syntax.mjs` | Backend-wide non-live syntax check |
| `npm run build --workspace=frontend` | Static frontend build |
| `npm run lint --workspace=frontend` | Frontend lint |
| `npm run test:launcher` | Isolated launcher tests |
| `npm run dev:preview` | Launcher preview without starting or checking services |
| `npm run test:browser-readiness` | Isolated readiness fixtures only |
| `npm run verify:browser` | Real browser readiness requires the authorized Terra route and a running app. Exit 2 leaves authentication open. |
| `node --test scripts/agent-harness/workflow.test.cjs` | Synthetic command guard fixtures |
| `node scripts/agent-harness/verify.cjs` | Local wiring and helper checks |
| `node scripts/agent-harness/check-standard.cjs` | Read-only local standard validation |
| `node scripts/agent-harness/sol-check.mjs --request <request.json> --receipt <receipt.json>` | Local deterministic runner, verify receipt |
| `node scripts/agent-harness/opus-review.mjs high` or `xhigh` | Independent review using redacted stdin only, no tools |
| `npm run dev`, `npm run dev --workspace=backend`, `npm run start --workspace=backend`, `npm run dev --workspace=frontend`, `npm run preview --workspace=frontend`, `node scripts/agent-harness/reload-backend.mjs` | Persistent runtime control requires explicit authorization |
| `npm run` with `connect`, `seed`, `ar-chain`, `ap-chain`, `read-chains`, `rate-limits` or `sales-order` | Phase 0 operations require explicit current authorization for the target company and environment |

For documentation changes, inspect references, instruction consistency, supported command names, and the owned diff. App builds and live services are not required merely because agent Markdown changed.

## Project safeguards

- Treat connected-company actions as potentially real operations. Never infer sandbox safety from the word test in the product name.
- Two QuickBooks companies exist: the connected flagship My Business and the unconnected Home Business support sandbox (owner direction 2026-12-10). Their different rules are in [the test company registry](../architecture/qbo-test-companies.md); confirm which one a task means.
- Do not run Phase 0 scripts, seed/generate/issue-pack/AI execution, checkpoint, OAuth, or key-saving routes without the existing target-specific authorization.
- Backend startup connects MongoDB. Legacy startup seeding and stale-job rewrites are conditional on server configuration, not unconditional.
- Keep AI writes behind the app approval/tool contracts and company scope. Preserve the canonical-checkout and main/master branch policy.
- My Business is the connected production company ending 2856. Reuse the authorized dedicated sign-in (2026-11-03 and 2026-11-04), verify identity and company and hold the shared lease. Authentication grants no financial authority.
- For Home Business verify the name and company ID `9130357635623236` in the owner's Chrome via Terra. The 2026-12-10 reproduction permission covers its sandbox records and settings. Never connect it through the owner’s app account or transfer this permission to My Business.
- Owner direction 2026-11-04 requires Terra Medium or High for every browser task. Keep credentials with the parent, separate browser ownership and independently verify saved results. For non-browser live evidence, [model routing](MODEL_SELECTION.md) never enlarges authorization.
- Preserve existing status, staged and generated files and concurrent work. Commit and push only owned changes by default on `main` to the configured upstream (`master` only if configured as default). Honor explicit local-only assignments. Reviewers remain read-only.

## Specialist and configuration map

Use `qbo-project` for orientation, `qbo-implementation-plan` for material planning and `qbo-safety-review` for sensitive changes. When delegating, give the worker bounded implementation scope. Preserve independent implementation and safety specialists under [the review gates](ACCEPTANCE_AND_REVIEW.md) alongside Opus review. Check actual client availability. The table lists definitions and declared wiring only.

| Layer | Contents |
| --- | --- |
| `.agents/skills/` | `qbo-implementation-plan`, `qbo-project`, `qbo-safety-review` |
| `.agents/rules/` | `backend.md`, `frontend.md`, `git.md`, `qbo-safety.md` |
| `.claude/skills/` | `qbo-implementation-plan`, `qbo-project`, `qbo-safety-review`, `qbo-team-delivery` |
| `.claude/rules/` | `backend.md`, `frontend.md`, `git.md`, `qbo-safety.md` |
| `.claude/agents/` | `harness-reviewer.md`, `harness-security-reviewer.md`, `harness-worker.md`, `implementation-reviewer.md`, `qbo-safety-reviewer.md`, `worker.md`, historical `test-runner.md` |
| `.codex/agents/` | `harness-reviewer.toml`, `harness-security-reviewer.toml`, `harness-worker.toml` |
| Codex shared hooks | `.codex/hooks.json`: SessionStart, UserPromptSubmit, PreToolUse |
| Claude shared hooks | `.claude/settings.json`: SessionStart, UserPromptSubmit, PreToolUse |

## Activation and verification limits

The [September 7](OPERATIONAL_VERIFICATION_2026-09-07.md) and [September 24](OPERATIONAL_VERIFICATION_2026-09-24.md) records describe those sessions only. Confirm local files and command support, then check client trust, hook execution and effective role permissions separately. Never accept trust or modify settings as a validation step. The [operational contract](OPERATIONAL_CONTRACT.md) covers release evidence. Refresh this map when source, commands or safeguards change.

## Windows command coverage

The shared PreToolUse matcher covers named shell and read tools. It does not inspect general Node REPL JavaScript or every process it can launch. Treat direct Node launches as the operator’s responsibility. Use explicit reviewed arguments and inspect each command for secrets, destructive operations and service effects first. The Sol relay also checks the requested command text locally. No guard or receipt grants permission. Verify actual execution separately from hook trust.
