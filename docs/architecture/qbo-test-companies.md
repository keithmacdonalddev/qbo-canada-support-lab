# QuickBooks test companies

Two QuickBooks Online companies are available to this project. They have different jobs and different rules. Check which one a task means before touching either.

| | My Business | Home Business |
|---|---|---|
| Company ID (realm) | `9130357222392856` (ending 2856) | `9130357635623236` (ending 3236) |
| Edition | QuickBooks Online Advanced, Canada | QuickBooks Online Plus |
| Job | The flagship company the app and its accountant run continuously | Support-reproduction sandbox: recreate, diagnose and resolve customer issues |
| Added | 2026-05-28 | 2026-12-10, owner direction |
| Connected to the app's API | Yes (the app's one active connection) | **No** |
| Browser route | Shared `qbo-ops` browser, dedicated AI Intuit account | The owner's own Chrome, where the owner is signed in |
| Terra runner | default (`--company my-business`) | `--chrome --company home-business` or `--desktop --company home-business` |
| Rules | All existing safeguards: governed writes, stop list, budgets | Owner, 2026-12-10: "completely free to do any troubleshooting necessary", no limits |

## Home Business (the sandbox)

Owner direction, 2026-12-10: the owner works for Intuit and created this QuickBooks Online Plus test account for troubleshooting. It holds no real money. Agents may create, edit and delete records and change its company settings and features when a reproduction needs it, without asking again.

Why it exists: some screens differ by edition. The first case was the project **Overview** tab with its Print icon, which Plus shows and our Advanced company does not ([write-up](../support/project-overview-print-boxes-repro-2026-12-10.md)).

Working rules:

- Verify the Company ID **and** the name before acting. Read the ID from the keyboard-shortcuts panel (Ctrl+Alt+? on the homepage). A QuickBooks browser profile shows one company at a time, so a tab can silently be on the other company.
- Browser work still goes to GPT-6.1 Terra with a precise task, as for any browser work. Use Computer Use (`--desktop`), which drives the owner's Chrome with the real mouse and keyboard and can see native dialogs such as the print preview; the owner should leave Chrome alone during a run. The Chrome-plugin route (`--chrome`) failed on 2026-12-10 with "Chrome browser access host was unavailable". The dedicated AI Intuit account has no access to this company, so `qbo-session.cjs` and the `qbo-ops` browser do not apply.
- The runner's sandbox profile lets a task name record and setting changes. Computer Use still will not save a financial transaction (bill, expense, invoice) without the owner confirming at that moment, even though the owner pre-approved it; suppliers and accounts were created without that stop. It also refuses payment details, purchases, payment flows, bank connections, emails to any address and user invitations, because those reach outside the company.
- Prefix test records with `ZZ` and list them in the case write-up under `docs/support/`.
- The app's accountant, banking operator, calendar and coverage measures are for My Business only. Nothing in the app reads or writes Home Business.

## API access to Home Business: not set up

The app keeps one active QuickBooks connection per app user. If the owner used the app's **Connect company** flow for Home Business, the app would switch to it and mark the My Business connection revoked (`backend/src/routes/qbo.js`, callback). Agent sign-in, banking and the accountant are tied to My Business and would stop. **Do not connect Home Business through the owner's app account.**

Ways to add API access later, smallest first. Each needs the owner to approve the Intuit consent screen once:

1. A second app user that connects Home Business. No code change; the owner's connection is untouched. `scripts/company-access.js` picks the most recently updated active connection across all users and would need a realm filter first.
2. A sandbox connection the callback stores without revoking the main one, plus a company selector for manual reproduction scripts. Touches the OAuth callback; needs safety and implementation review.

Until then, Home Business work is done in the QuickBooks screens.

## My Business (the flagship)

Unchanged. See [shared browser access](qbo-browser-access.md), the [Terra contract](../../.claude/skills/qbo-team-delivery/references/terra.md) and the owner intent in `AGENTS.md`. Support reproductions that need the API, or that do not depend on edition, can still run there under the existing reproduction rules.
