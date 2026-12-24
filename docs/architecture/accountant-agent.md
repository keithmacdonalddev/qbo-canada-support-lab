# The accountant (since 2026-12-23)

The accountant is a real coding-agent session run by the backend. Its main model is GPT Astra 6.3 (medium) through Codex on the owner's ChatGPT plan; Claude Opus 5.6 (high) through Claude Code on the Claude plan is the backup (owner decision, 2026-12-23). The owner talks to it on the Accountant page (`/company`). Decision, reasons and design: [the plan](../plans/accountant-agent-core-2026-12-23.md). Code: `backend/src/accountant-agent/`.

## What it can do

Shell and scripts, its own folder and notes (`%LOCALAPPDATA%/TestDataLab/accountant`, or `ACCOUNTANT_HOME`), web lookups, direct QuickBooks reads and writes through `tools/qbo.cjs`, the simulated bank, and the dedicated signed-in QuickBooks browser. It drives that browser itself; no other model is involved.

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
