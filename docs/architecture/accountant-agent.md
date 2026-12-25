# The accountant (since 2026-12-23)

The accountant is a real coding-agent session run by the backend. Its main model is GPT Astra 6.3 (medium) through Codex on the owner's ChatGPT plan; Claude Opus 5.6 (high) through Claude Code on the Claude plan is the backup (owner decision, 2026-12-23). The owner talks to it on the Accountant page (`/company`). Decision, reasons and design: [the plan](../plans/accountant-agent-core-2026-12-23.md). Code: `backend/src/accountant-agent/`.

## What it can do

Shell and scripts, its own folder and notes (`%LOCALAPPDATA%/TestDataLab/accountant`, or `ACCOUNTANT_HOME`), web lookups, direct QuickBooks reads and writes through `tools/qbo.cjs`, the simulated bank, and the dedicated signed-in QuickBooks browser. It drives that browser itself; no other model is involved.

## The chief accountant and on-demand skills

The chief owns the books. Its standing instructions identify the decision and point to a short reference for that job. The app refreshes the helper and references before each working session. Notes and conversation remain the chief's memory.

- For payment decisions, `bank('cashPosition', accountId)` verifies the retained chain against the adopted bank account and compares the latest completed statement with subsequent recorded activity. It reserves unresolved withdrawals, excludes expected deposits and reports gaps. Partial evidence always has a null available balance. No read changes a baseline or starts a payment. See [the payment skill](../../backend/src/accountant-agent/reference/cash-for-payments.md).
- For an independent challenge or a complex draft, the chief can use [the delegation skill](../../backend/src/accountant-agent/reference/delegation.md). `delegate` consults a reviewer or bookkeeper on the supplied brief through the configured Claude plan. The specialist runs once in a temporary folder without helper credentials, tools, browser or MCP servers. It cannot inspect omitted evidence. Its report is a proposal in the conversation. The chief checks sources and records per-item decisions with `signOff`. Deferred items return via `reports`. Decisions do not execute a change.
- The app runs one consultation at a time, up to three per working session for the two roles and a follow-up, with a 90-second timeout per call. It honors the Claude reserve and can continue alone when the plan or provider is unavailable. No second scheduler runs.

## Rules enforced in `qbo-broker.js`

1. Right company, checked on every request. In the browser, a click or entry on a QuickBooks page needs the page to name the right company.
2. No duplicate saves. The key fixes the `requestid`. After a send with no answer, only a confirmed save or a look in QuickBooks settles it (`unknown` until then). File uploads are never repeated automatically. One bank-made item can be booked once.
3. Every change is logged in `AccountantChange` before it is sent.

One failed or uncertain write never blocks another. Do not add approval, proof or readiness gates in front of writes; that is what this replaced.

## Working life

- Owner messages start work or join it. Stop ends it and drops anything not yet read.
- It carries on by itself at the time it chose, or at the owner's pace (default 30 minutes). Work it started itself respects Pause and the Claude plan reserve (default 80% used); the owner's messages and "Work now" do not.
- Bank-first accounts (owner direction, 2026-12-24): most customers get transactions through the bank feed and reconcile to statements, so the simulated bank also holds accounts whose lines start at the bank. The accountant writes years of activity (`addLines`), gets feed CSVs and monthly PDF statements, and uploads, reviews and reconciles them on the QuickBooks screens. Progress is counted from QuickBooks' own reconciled marks (`checkBooks`) and shown on the bank page. Code: `bank-book.js`, `models/BankBook.js`, `FeedAccounts.jsx`. The older bank accounts follow QuickBooks instead and are unchanged; no transfers between the two kinds.
- The backup takes over when the main model has run out, or Codex is signed out, missing or down. Every new session tries the main model first. Each program keeps its own session; the one taking over is given the recent conversation, and both share the notes, tools and change log. The ChatGPT plan carries on with its extra credits after the plan is used up and has no reserve (owner decision, 2026-12-23); Codex itself reports when nothing is left. The Claude plan stops at 100%. Code: `engine-codex.js`, `engine-claude.js`, and `choose()` in `service.js`.
- A restart, crash or plan limit is picked up again. Work the owner asked for resumes even when paused.
- Only the connected company's owner account can use it, because its shell runs as the Windows user.
- It takes over the company the previous accountant was authorized to run. For any other company it starts paused.

## The previous accountant

`accountantInCharge()` makes the old review loop, its controls and its native banking loop stand aside. Company sync, the daily check and the simulated bank clock keep running under the old `BusinessAgent` row, so leave its monitoring and autonomy switches on. Turning the new accountant off in its settings hands the company back.

## Known limits

- File limits for its shell are instructions plus blocked Read/Edit paths, not a sandbox.
- Later edits or voids of a record already passed to the simulated bank are not passed on.
- The older `/api/company/business-agent/blockers` and `management.capabilityRequests` queues belong to the previous accountant.
