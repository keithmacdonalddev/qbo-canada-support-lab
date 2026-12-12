# Development standard for Test Data Lab application

Version 2026.12.12-1 · Reviewed 2026-12-12 · Codex and Claude Code

## Start with the owner’s goal

Give the practical answer first. Preserve every requested outcome. Read current owner instructions, [workflow](../../AGENT_WORKFLOW.md), [project profile](PROJECT_PROFILE.md) and [curated context](CONTEXT.md). Local owner exceptions win. Check current sources and the actual authorized behavior before diagnosing or claiming success. Questions alone grant no changes. This standard governs coding work only.

Treat QBO actions as potentially real-company operations. Preserve company/environment scope, OAuth/token privacy, AI plan approval, database boundaries, canonical checkout and main/master branch rules. No live mutation or OAuth flow is authorized by an ordinary coding request.

## Keep concurrent work separate

One bounded task per chat. Check status, branch, upstream, active work and file diffs first. Use the local work-coordination skill. From the checkout root, run `node scripts/agent-harness/coordinate.cjs list`, then use the same helper with `claim task-id path1 path2` for exact files before edits. Reread overlapping files. Keep the returned claim ID in the working session. For Git operations claim `@git` separately and recheck the staged diff. Use `release claim-id path1 path2` for only your own paths, including on failure. Claims live under the shared Git directory. They are advisory. Contact the holder on overlap, continue unrelated work, and never clear another task’s claim on age alone.

Preserve the local lead and implementation worker commit and push requirement, the canonical main checkout and explicit local-only assignments. Reviewers never publish changes.

## Delivery and review

1. Name the observable result, exclusions and proof for every requirement. For substantial changes get an independent review of the plan before edits. Explain any small, isolated exception. Respect local design approval and release gates.
2. Use [model routing](MODEL_SELECTION.md) and the team-delivery skill. Astra 6.3 High leads, XHigh for complex decisions. Assign bounded implementation by difficulty. Give each worker the local Windows rules and file ownership, preserve other work, and verify actual model and effort. Claude can relay a bounded assignment to Codex. A role name never selects or proves a model.
3. Use [the check contract](DETERMINISTIC_TEST_EXECUTION.md) for Sol 6.2 Low execution. Use Medium only to select checks or diagnose unclear output. Fix and rerun failures. Existing launch restrictions and refusals remain binding.
4. Give an independent Opus 5.5 High or XHigh reviewer a redacted plan or diff, requirements, actual evidence and limits via stdin to `node scripts/agent-harness/opus-review.mjs high` or `xhigh`. Supply no private data. Check model, effort, packet hash and verdict. Use at most two rounds per piece and fewer where locally required. A missing or inconclusive review remains open.
5. Compare each requested result with direct evidence. State what works, what remains unverified and who acts next. Passing source checks alone cannot prove a live result. Maintain the existing task record before handoff. Keep service control, external changes and publishing within explicit authority.

## Memory and handoff

- Both roots point here. SessionStart adds only bounded local orientation from CONTEXT.md. UserPromptSubmit adds the project reminder. If guidance is unreadable, follow the warning and consult the originals manually. PreToolUse denies malformed inspections and known unsafe commands. It covers only configured inputs. Hooks never authorize an action.
- Use resume-session to find the relevant task record. Treat generated memories as leads and verify facts against the original source. Do not rewrite generated history. No bulk recall, cross-project lookups, transcript imports, secrets or customer data. Preserve any stricter local rules.
- The lead curates durable facts only after verification. Record the source, date and reason. Replace obsolete guidance when a decision changes. Use handoff-prompt for temporary work, evidence, decisions, unresolved risks, blockers and next steps in the existing task record. Never promote an unverified assumption to a standing instruction.
- Use feature when evaluating a proposal. Check evidence, existing coverage, owner value and cost before recommending changes. Keep suggestions separate from implementation authorization.

## Maintenance and evidence

After changing hooks, roles, guidance or memory paths, use agent-harness-audit. Run `node scripts/agent-harness/check-standard.cjs` and the local runner tests. Verify both clients in fresh sessions after configuration changes. Check trust, loaded roots, startup context, discovered role and skill names, permissions and actual tool events separately. Never accept trust on the owner’s behalf. If a client has no hooks, follow the roots manually and report the missing protection. Record intentional exceptions and update the standard version only after review. The checkout works independently of any external inventory.

## Windows command coverage

The shared PreToolUse matcher covers named shell and read tools. It does not inspect general Node REPL JavaScript or every process it can launch. Treat direct Node launches as the operator’s responsibility. Use explicit reviewed arguments and inspect each command for secrets, destructive operations and service effects first. The Sol relay also checks the requested command text locally. No guard or receipt grants permission. Verify actual execution separately from hook trust.
