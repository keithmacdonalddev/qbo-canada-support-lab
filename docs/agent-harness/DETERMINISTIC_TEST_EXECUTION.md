# Deterministic check execution

The [local standard](DEVELOPMENT_STANDARD.md) 2026.12.12-1 governs both Codex and Claude Code, including reruns. Use Sol 6.2 Low for tests, builds, compilation, lint, type and syntax checks, formatting checks and validators. Reserve Sol 6.2 Medium for command selection or unclear output. Execute at Low.

## Local runner

1. The lead or builder selects the smallest relevant checks from [PROJECT_PROFILE.md](PROJECT_PROFILE.md) and current source. Inspect what the commands actually do. Supply the project cwd, exact commands, affected paths, exclusions, timeouts, expected artifacts and cleanup requirements. Use a version 1 JSON request with `cwd` set to `.` for the project root, arrays of 1–20 single-line `commands` and `boundaries`, and optional `affectedPaths`, `expectedArtifacts` and `timeoutMs` (10,000–1,800,000). Keep the request within 64 KiB.
2. From this checkout use `node scripts/agent-harness/sol-check.mjs --request <request.json> --receipt <receipt.json>` with the actual paths as separate arguments. Apply the [Windows launch rule](../../AGENT_WORKFLOW.md#local-coordination-and-windows-commands) to Codex and delegates. Use fresh in-project paths under an existing ignored `artifacts/` directory for the request and receipt. Ordinary CLI records may also remain in the user profile. Never commit or forward private records.
3. Verify effective `gpt-6.2-sol` identity and `low` effort, cwd, commands, exit codes, concise failures and cleanup against the request. Missing or inconsistent proof leaves the check unverified. Exit codes 0, 1 and 2 indicate passed, failed and blocked respectively. Require a saved receipt and check its contents. A blocked result alone does not establish unavailability. Return only the needed result and sanitized diagnostics to the builder.
4. Only if the runner is unavailable may the lead run the same independently authorized checks directly. Record why and retain equivalent evidence. Never bypass a refusal, denied command, failed safety inspection or permission boundary. Diagnose a failing check through the builder. Keep execution with the designated parent when assigned.

A hidden parent process does not override a Windows tool restriction for its child. If the runner requires a prohibited tool, report the conflict to the lead before launching it.

The runner executes and reports. It cannot edit source, design fixes, weaken assertions, update snapshots, install dependencies, use live providers, control services, invoke OAuth, mutate MongoDB or perform company operations. A command name alone cannot guarantee isolation. Source and Git inspection, human testing, unattended CI, approved live evidence and specialist judgment retain their own routes. Apply [acceptance gates](ACCEPTANCE_AND_REVIEW.md) separately.

## Provider-neutral execution bridge

Historical migration only. The 2026-09-24 Luna-only policy used `scripts/agent-harness/luna-exec.mjs`. On 2026-10-29 the owner replaced it with Claude Haiku `test-runner` and direct Codex execution due to time and quota costs. The 2026-12-12 local policy supersedes both defaults. Retain the legacy references for compatibility and historical receipts. Neither route is a fallback for a refusal.
