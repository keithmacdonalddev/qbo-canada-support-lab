# Roles, limits and pitfalls

Use the local [model policy](../../../../docs/agent-harness/MODEL_SELECTION.md) and [check contract](../../../../docs/agent-harness/DETERMINISTIC_TEST_EXECUTION.md). Astra 6.3 leads and implements with one fresh worker per file set. Opus 5.5 independently reviews sanitized plans and outcomes. Keep the qbo-safety-reviewer for writes and operation state. Sol 6.2 Low runs exact checks, with one file per test command. Use Terra for authorized browser work. Respect live company boundaries even when testing.

## Accountant workflow conventions

- A new same-day workflow adds a `POLICY` version in `backend/src/modules/business-activity-batch.js`. Keep every earlier policy in `SAVED_POLICIES`, limited to its own workflows and original semantics, so saved batches still rebuild and finish.
- Each new record type needs:
  - compiler payload
  - read-back checks
  - financial-movement postings (or an explicit zero-movement case)
  - lifecycle contract
  - dated tax for taxed types (`business-dated-tax.js` `CHARGES`)
  - tool schema
  - choices
- Owner-facing text must stay current:
  - `businessAgentCapabilities()`
  - the approval dialog in `frontend/src/pages/BusinessWorkspace.jsx`
  - catalog rows in `business-agent-catalog.js` (a test fails when a tool lacks a description)
  - work-list items

## Pitfalls

- The backend runs under nodemon. A half-written file crashes it, and two writers on one file once corrupted it. After edits, run `scripts/check-changed-syntax.sh` and check `http://127.0.0.1:3001/api/health`. Never restart services.
- Lean Mongoose rows contain `Date` values, and the project's `hash()`/`canonical()` refuses them. Convert with `JSON.parse(JSON.stringify(row))` before hashing.
- QuickBooks paged queries report `totalCount` for each page, not for the whole query.
- Test fixtures can hide live shapes. When the shape matters, compare against a real record read-only through the app's client, never printing tokens.
