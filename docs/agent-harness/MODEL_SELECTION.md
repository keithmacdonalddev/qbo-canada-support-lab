# Coding-agent model selection

The owner’s [local standard](DEVELOPMENT_STANDARD.md) 2026.12.12-1 applies to development in both clients. It replaces earlier generic cost and model defaults. Preserve explicit owner choices, existing assignments, trust and application provider settings.

| Work | Required route |
| --- | --- |
| Lead, planning and implementation | Astra 6.3 High for ordinary work, XHigh for difficult or cross-cutting decisions. Select an explicit Codex subagent or relay the bounded assignment from Claude Code through the local Codex CLI. |
| Independent plan challenge and outcome review | A separate Opus 5.5 High or XHigh reviewer, matched to difficulty. Follow [review gates](ACCEPTANCE_AND_REVIEW.md) before material edits and before closing. |
| Deterministic checks and reruns | Sol 6.2 Low via the [local runner](DETERMINISTIC_TEST_EXECUTION.md). Medium only for choosing checks or interpreting unclear output. |
| Authorized non-browser live evidence | Astra 6.3 Low within the exact existing target, action, budget and evidence boundaries. Preserve stricter specialist or operator requirements. |
| All browser work | Owner mandate 2026-11-04 overrides general evidence routing. Explicit `gpt-6.1-terra` subagent at `medium` for routine tasks or `high` for a specific difficult or previously failed task. |

Verify the effective model, effort, permissions and scope for each invocation. A saved role or requested flag alone proves none of these. If the required route is missing or unverified, identify the affected work, keep its gate open and continue independent authorized work. Never bypass refusals, silently substitute a model or change a saved assignment.

## Independent review from either client

Use `node scripts/agent-harness/opus-review.mjs high` or replace `high` with `xhigh`. Supply only redacted, task-specific evidence on private stdin (up to 120,000 bytes). No tools, repository discovery, credentials, raw company records or transcripts. Verify effective effort, `claude-opus-5-5` identity and zero tools before accepting a review. Keep `CHANGES` and `INSUFFICIENT` open. A `PASS` covers only the supplied evidence. Send the requested outcome, proposed scope and hazards for the plan, then the actual change, direct proof, tests and remaining uncertainty for the outcome. Limit review to two rounds per piece. Report unresolved issues. The lead owns acceptance and the distinct domain reviews.

## Browser exception

Use the [Terra task contract](../../.claude/skills/qbo-team-delivery/references/terra.md#required-task-contract) for native QuickBooks, local app, rendered inspection and accountant-dispatched browser work. The parent controls sign-in, leases, exact scope and independent verification of saved results. Never give Terra credentials. A missing Terra route blocks only the affected browser task. See the [project profile](PROJECT_PROFILE.md) for company-specific limits.

## Historical references

The 2026-09-24 [OpenAI model guidance](https://developers.openai.com/api/docs/guides/latest-model), [model catalog](https://developers.openai.com/api/docs/models), [Opus documentation](https://platform.claude.com/docs/en/models/opus-5-5/overview) and [Claude subagent guidance](https://code.claude.com/docs/en/sub-agents), and the 2026-11-04 [Terra reference](https://developers.openai.com/api/docs/models/gpt-6.1-terra) were earlier checks. Verify current availability separately.

## Claude delivery to Codex

Use the installed native Codex CLI as the implementation relay. Supply these arguments separately from this project root and pass the bounded, sanitized assignment on stdin.

`exec -m gpt-6.3-astra -s workspace-write -c model_reasoning_effort="high" -c features.memories=false -C <absolute-checkout> --json -`

Choose effort for the task, use read-only for inspection and relay the Windows and project restrictions first. Require a fresh thread, verify its turn record for model, effort and checkout, and inspect the actual diff. Use a hidden argument-array launch. If that capability is unavailable the relay is unavailable. Do not substitute a shell or change client permissions. This route grants no authority beyond the assignment.
