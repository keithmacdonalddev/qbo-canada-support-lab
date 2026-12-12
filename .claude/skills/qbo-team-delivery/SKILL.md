---
name: qbo-team-delivery
description: Multi-agent delivery workflow for building a new accountant workflow or other multi-file backend/UI feature in the Test Data Lab repo (C:/Projects/qbo). Use when the owner asks to build or extend accountant tools, same-day activity workflows, or another feature that needs a plan, implementation, independent review, tests and a commit. Do NOT use for questions, status reports, single-file fixes, documentation-only edits, or reviews the owner asked for without implementation.
---

# QBO Team Delivery

Builds a feature through plan → Opus plan review → Astra implementation → Opus and safety review → tests → commit, with a short owner brief at each checkpoint. Shared repo rules (branch, secrets, services, QBO safety) live in `AGENTS.md` and `.claude/rules/` and are not repeated here. Roles, tool limits and pitfalls are in [references/roles-and-limits.md](references/roles-and-limits.md).

## Workflow

First tell the owner in one line that the qbo-team-delivery workflow is being used and for what. Repeat that line in each brief.

Copy this checklist into the task and tick items as they finish:

```
- [ ] 0. Preflight passes
- [ ] 1. Plan written
- [ ] 2. Independent Opus plan review checked
- [ ] 3. Findings verified against code; owner briefed
- [ ] 4. Astra implementation committed or ready
- [ ] 5. Opus outcome review and safety review checked, fixes verified (≤2 rounds); owner briefed
- [ ] 6. Tests pass (all affected files; frontend lint/build if UI changed)
- [ ] 7. UI checked in a browser (visible changes only)
- [ ] 8. Committed and pushed (own hunks only, secret scan clean)
- [ ] 9. Live result confirmed read-only when the capability first runs
- [ ] 10. Final owner brief
```

0. **Preflight.** Apply AGENT_WORKFLOW.md and docs/agent-harness/DEVELOPMENT_STANDARD.md. Confirm local tools, ownership and permissions. Follow the Windows hidden command rules. Use native equivalents for shell-only scripts.
1. **Plan.** Write goal, files, invariants and tests to `artifacts/luna/tmp/<topic>-plan.txt` (gitignored). Update the matching `docs/plans/*.md`.
2. **Independent plan review.** Supply a sanitized plan and owner criteria to the Opus 5.5 High or XHigh review route in docs/agent-harness/MODEL_SELECTION.md. Verify the actual model, effort and result.
3. **Verify, then brief.** Open the cited file:line for each top finding before accepting it. Brief the owner: findings, accepted or rejected with reason, what changes. A review is never passed on as a spec unverified.
4. **Implement.** Assign a fresh bounded Astra 6.3 worker via Codex with a self-contained brief: goal, spec path, files to read first, rules and the report wanted. Do not use `fork`: a fork inherits the whole conversation and burns hundreds of thousands of tokens of context on every step. Tell it:
   - every saved file must stay syntactically valid, because the backend reloads live;
   - tests run through Sol 6.2 Low, one file per command;
   - commit only its own files.
   Never run two implementers on the same files.
5. **Code reviews.** Run read-only, in parallel:
   - Opus on the sanitized diff and direct outcome evidence (step 2);
   - `qbo-safety-reviewer` when QuickBooks writes or operation state change.
   Verify the findings and fix the confirmed ones. Send fixes larger than a few lines, or on a write path, back to Opus. Stop after two rounds per piece and report what remains to the owner. Record deferred findings in the plan doc.
6. **Tests.** Send exact commands to Sol 6.2 Low through the local deterministic check contract; it reports exit codes and failures only. Broad changes run every `backend/test/business-*.test.js`, plus frontend lint and build when UI changed.
7. **UI check.** For visible changes, screenshot the page in a named `agent-browser` session at desktop width, inspect it, then close the session.
8. **Commit.** Apply the following checks through native hidden equivalents on Windows. On shell-enabled platforms run `bash .claude/skills/qbo-team-delivery/scripts/check-changed-syntax.sh`, stage only owned paths or hunks, run `bash .claude/skills/qbo-team-delivery/scripts/staged-secret-scan.sh`, then commit and push to `origin/main`.
9. **Live check.** When the accountant first uses the capability, confirm in QuickBooks, read-only, what it saved.
10. **Final brief.** Commit, proof (tests, reviews, live evidence), limits, and any owner action.

## Terra visual and live checks

Owner direction 2026-11-04: delegate all browser work to GPT-6.1 Terra (`gpt-6.1-terra`) subagents at explicit `medium` or `high` effort. Read [the required task contract](references/terra.md#required-task-contract); provide one precise, narrow, verifiable assignment with exact targets, allowed changes, success counts, stop conditions, deadline and evidence. Use `medium` for routine bounded tasks and `high` for a specific difficult/failed task. Verify actual settings and returned saved evidence. The existing runner supports wider flags for compatibility; this owner policy requires medium/high. The parent handles private sign-in/leases and acceptance; this grants no new live-write authority. For live runs use the existing hidden `terra-live.sh` route described in the reference.

Persistent QuickBooks BF7 work retains the common `qbo-session.cjs run` entry described in [the Terra reference](references/terra.md), so the governed task shares one lock. For dedicated AI sign-in, the main local coding chat has standing owner permission to read/use `%LOCALAPPDATA%/TestDataLab/qbo-ai-login.json` directly under AGENTS.md; do not require the automatic sign-in wrapper or ask again. Keep actual credential values out of Terra prompts/output and retain shared-browser coordination.

## Fallbacks

- Use docs/agent-harness/MODEL_SELECTION.md and DETERMINISTIC_TEST_EXECUTION.md for missing capabilities. A missing review remains open. Never bypass refusals.
- **agent-browser unavailable:** skip the screenshot, say the UI is unverified, and keep the change uncommitted if it is a material visual change.

## Reference

- [references/roles-and-limits.md](references/roles-and-limits.md): who does what, the test runner, the Codex companion, accountant policy conventions, pitfalls.
- [evals/scenarios.md](evals/scenarios.md): trigger and behaviour scenarios for checking this skill.
- Model choices: `docs/agent-harness/MODEL_SELECTION.md`. Test execution contract: `docs/agent-harness/DETERMINISTIC_TEST_EXECUTION.md`.
