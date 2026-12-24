# New accountant core: a real agent session

Owner decision, 2026-12-23: "stop patching it and replace the accountant's core with what works here. That means a real agent session with a strong model, direct QuickBooks access, scripts, a browser and its own notes. You would talk to it in the app like you talk to me, and it would keep working between your messages. -- do it"

## Why

From December 8 to 11 the previous accountant ran 116 reviews (122 million tokens) and saved nothing. One old batch held the only writing slot and the same error repeated 1,387 times. On December 10 a coding chat made 24 successful saves in the same company in five minutes. The model was not the difference; the machinery around it was.

## Observable result

1. The owner opens the app and has a conversation with the accountant: sends a message, sees it work live, interrupts or redirects it mid-task, and gets a plain answer.
2. Between messages it carries on running the business by itself, survives a server restart, and says when it will next work and why.
3. It reads and writes QuickBooks directly, writes and runs its own scripts, uses the real QuickBooks screens, and keeps its own notes.
4. The previous accountant's review loop stops while the new one is on. Company sync and the simulated bank keep running, and new money movements still reach the simulated bank.

Proof: a real task given to it through the app's own API and page, saved in My Business, checked by a separate read of QuickBooks.

## The only hard rules (enforced in code, `qbo-broker.js`)

1. **Right company.** The server holds the connection. The agent never receives a token or chooses a company.
2. **No duplicate saves.** Every write has a key. The key fixes the `requestid` Intuit uses to recognise a repeat, so a retry returns the first result. The same key with different content is refused. The same new record sent again under another key within a day is refused unless the agent says the repeat is intended.
3. **Every change is logged** before it is sent, with the reason, the request, the record before an edit, void or delete, the reply and Intuit's reference.

Nothing else blocks a write. One failed or uncertain write never blocks a different one.

## Shape

`backend/src/accountant-agent/`

| File | Job |
|---|---|
| `engine-claude.js` | Runs Claude Code headless on the owner's plan as a child process: starts, resumes, streams, takes messages mid-task, stops. No API key, user hooks, plugins or MCP servers. |
| `service.js` | The conversation, queue, continuing work, plan-limit pauses, restart recovery, live updates. |
| `qbo-broker.js` | The three rules, and the QuickBooks transport. |
| `tool-server.js` | Loopback-only server on a random port with a random key per process. The agent's `qbo` helper talks to it. |
| `bank-link.js` | Hands saved money movements to the existing simulated bank. |
| `workspace.js` | The agent's own folder, outside Git: `%LOCALAPPDATA%/TestDataLab/accountant` (`notes/`, `work/`, `tools/`, `reference/`). |
| `instructions.js` | Its standing instructions, including the owner intent read live from `AGENTS.md`. |
| `tools/qbo.cjs` | The helper, usable from a script or the command line. |
| `reference/*.md` | Accounting and QuickBooks know-how it can open when needed. |

Collections: `AccountantAgent`, `AccountantMessage`, `AccountantChange`. Routes: `/api/company/accountant`. Page: `/company`.

## Helper interface (`tools/qbo.cjs`)

```js
const qbo = require('./tools/qbo.cjs');
await qbo.query("select * from Invoice where Balance > '0' maxresults 100"); // rows
await qbo.queryAll('select * from Customer');                                  // every page
await qbo.get('invoice/123');  await qbo.report('ProfitAndLoss', { start_date, end_date });
await qbo.create('Invoice', body, { key, reason });      // returns the saved record
await qbo.update('Invoice', { Id, ...changes }, { key, reason }); // sparse; SyncToken filled in
await qbo.void('Invoice', id, { key, reason });  await qbo.remove('Bill', id, { key, reason });
await qbo.many([{ op, entity, body, key, reason }, ...]); // up to 200, five at a time, each its own result
await qbo.attach(file, { entity, id, key, reason });
await qbo.changes({ limit, search });                     // what it has changed
await qbo.bank('accounts'); await qbo.bank('accountDetail', accountId); ...
```

Command line: `node tools/qbo.cjs query "..."`, `get`, `report`, `create Invoice file.json --key --reason`, `update`, `void`, `remove`, `many file.json`, `attach`, `changes`, `bank`, `browser start | stop | <agent-browser command>`, `next --minutes 30 --why "..."`.

`browser start` uses the existing dedicated sign-in: the server signs in, checks the identity and company ID, and holds the shared browser lock until `browser stop` or the end of the work session. The password never reaches the agent.

## Continuing work

- A message from the owner starts work at once, or joins the work in progress.
- After each piece of work the agent may choose when to continue (`next`); otherwise the owner's pace setting applies (default 30 minutes).
- Plan limits: Claude reports use of the 5-hour and weekly limits. Continuing work waits when either passes the owner's reserve setting (default 80%), so the accountant does not use up the owner's own coding allowance. Owner messages are still answered until the plan itself refuses.
- A repeated failure to start backs off (1, 5, 15, 60 minutes) and says why on the page.

## Limits stated in instructions, not code

Simulated company: nothing leaves it. No email or invites to real people, real payments, tax filings, purchases, subscription changes, or changes to sign-in security. No reading of credential files, no Git, no app source edits, no control of services.

## Not in this change

Removing the previous accountant's code. It stays switched off until this one is accepted.

How it behaves now, after two independent reviews: [architecture note](../architecture/accountant-agent.md).
