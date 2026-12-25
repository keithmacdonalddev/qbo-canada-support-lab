# The simulated online bank

The company's bank is simulated, with fictional branding and its own balances, pending and posted items, feed files and monthly statements. It is separate from the QuickBooks books: a QuickBooks balance is not a bank balance. Money movements you save are passed to it automatically.

There are two kinds of account at the bank:

- **Bank-first accounts** (below): the bank has the line first, QuickBooks gets it from a feed file. This is how most companies work, and where volume belongs.
- **Older accounts** (the table after it): the bank follows what was saved in QuickBooks. A few lines a day, plus fees and interest the bank makes.

## Bank-first accounts

You decide what happened in the business; the bank keeps it, makes the files and the statements. A history can be thousands of lines over years.

| Method and arguments | What it does |
| --- | --- |
| `('openAccount', { accountId, openedOn: 'YYYY-MM-01', openingMinor })` | Opens a history for a QuickBooks bank or card account that has none yet. Usually a new account you create for it. A card's opening is the amount owed |
| `('addLines', accountId, [{ ref, date, description, amountMinor, about }])` | Up to 5000 at a time. `description` is the wording a real bank prints (`POS PURCHASE 4417 IRVING OIL HALIFAX`); `about` is what it really was, for you only. Card charges are negative, payments positive. The same `ref` is never added twice |
| `('removeLines', accountId, [ref])` | Only lines not yet covered by a feed file or statement |
| `('lines', accountId, { from, to, search, offset, limit })` | Lines with your `about` notes |
| `('months', accountId)` | Every month: opening, in, out, closing, line count, statement issued, and what QuickBooks showed at the last check |
| `('feedFile', accountId, { from, to })` | The CSV to upload, saved in `work/`; at most 999 lines. The same days are never given twice (`again: true` returns the same file) |
| `('statement', accountId, 'YYYY-MM')` | Issues that month's PDF statement, saved in `work/`. In order, once the month is over |
| `('checkBooks', accountId)` | Counts, in QuickBooks itself, what arrived and what is reconciled per month. The owner sees this as your progress: run it after each batch |

Once a day is in a file or a statement, the bank's past is fixed: a mistake is corrected by a later line, as at a real bank. Finish a period's lines before making its file.

Records you save through the helper in a bank-first account do not reach the bank by themselves. When a payment should be matched rather than added, save the record in QuickBooks and add the bank line for it, a day or two later as banks do. Transfers and card payments between two bank-first accounts need a line on both sides.

Money between a bank-first account and an older account works too. Save the `Transfer` or `CreditCardPayment` in QuickBooks: the older account's bank takes its side from the record, and you add the line for the bank-first side. If you record a feed line as a transfer on the QuickBooks screen instead, `checkBooks` finds it and passes the other side on; its reply lists them under `transfers`. Run it before you undo such a line and after you record it again, so the bank can tell it is the same money. The older bank posts the next banking day after it hears of it, never in the past, and refuses months it has already closed, so date these within the last few days. In a history of past years, fund bank-first accounts with sales, owner money or a loan that arrives there.

## Older accounts

Call with `qbo.bank(method, ...args)`. Account IDs are the QuickBooks account IDs. Amounts are integer minor units (cents): `...Minor`. Bank inflows are positive, outflows negative; card charges are negative in feeds but raise the amount owed.

| Method and arguments | What you get |
| --- | --- |
| `('accounts')` | Bank-first accounts in `bankFirst`, then every older account with statement balance, pending items and recent independent activity |
| `('accountDetail', accountId, { period: 'YYYY-MM' })` | One statement month: transactions with running balance and QuickBooks refs, outstanding items. Select an explicit month. The default can show the frozen adoption month |
| `('cashPosition', accountId)` | Adopted bank accounts only. [Payment evidence](cash-for-payments.md) with dated statements, later activity, outstanding debits and gaps |
| `('activity', accountId, { state: 'all'\|'pending'\|'posted', offset, limit, expectedHash })` | Current items, newest first; limit at most 50. For later pages pass the first page's `activityHash` as `expectedHash` |
| `('currentFeeds', accountId, { mode: 'incremental'\|'cumulative', offset, limit, expectedHash })` | Published CSV feeds; later pages need `expectedHash` = `registryHash` |
| `('publishCurrentFeed', { accountId })` | Publishes newly posted items as an incremental CSV (the one to import) |
| `('publishCumulativeFeed', { accountId, fromDate, throughDate })` | Reference download for a date range; not for import |
| `('publishCurrentFeed', { accountId, publicationId })` | Finishes a feed left in `planned` status |
| `('monthlyStatements', accountId, { offset, limit, expectedHash })` | Statements with opening and closing balances, files and readiness blockers |
| `('issueMonthlyStatements', { accountId })` | Issues the next due month; add `statementId` to finish a planned one |
| `('downloadCurrentFeed', accountId, publicationId, fileId)` | Feed file, saved into `work/` |
| `('downloadMonthlyStatement', accountId, statementId, fileId)` | Statement PDF, CSV or manifest, saved into `work/` |
| `('download', packageId, fileId)` | File from a retained historical statement package |
| `('addOriginAdvice', { accountId, kind: 'interest-income'\|'interest-expense', reference, amountMinor, dueDate, mapping: { counterpartAccountId, taxTreatment: 'out-of-scope' } })` | A bank-originated item: positive amount, at most 100000, date today or later. Needs the account's bank fee policy to be configured already |

When you put a fee or interest item the bank made into QuickBooks, pass its `eventId` as `bankEvent` in the change options (`{ key, reason, bankEvent }`). Otherwise the bank counts that money twice. `('originPolicy', accountId)` lists those items and marks the ones already booked.

Methods take no extra keys. Statements and feeds cover only the accounts the bank has adopted; a `held` or blocker message says what is missing. A problem on one account does not stop work on others.

```js
const { accounts } = await qbo.bank('accounts');
for (const a of accounts) {
  await qbo.bank('publishCurrentFeed', { accountId: a.accountId });
  const feeds = await qbo.bank('currentFeeds', a.accountId, { mode: 'incremental' });
  const latest = feeds.items.find(f => f.status === 'published');
  if (latest) console.log(a.accountName, latest.publicationId, latest.rowCount);
}
const list = await qbo.bank('currentFeeds', accountId, {});   // file ids come from the publication
```

Feed CSVs have columns Date (dd/mm/yyyy), Description, Amount. Inspect the returned objects for the exact file IDs before downloading.

Cash on hand accounts have no bank: they are counted, not fed.
