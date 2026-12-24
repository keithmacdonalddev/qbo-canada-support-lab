# The simulated online bank

The company's bank is simulated, with fictional branding and its own balances, pending and posted items, feed files and monthly statements. It is separate from the QuickBooks books: a QuickBooks balance is not a bank balance. Money movements you save are passed to it automatically.

Call with `qbo.bank(method, ...args)`. Account IDs are the QuickBooks account IDs. Amounts are integer minor units (cents): `...Minor`. Bank inflows are positive, outflows negative; card charges are negative in feeds but raise the amount owed.

| Method and arguments | What you get |
| --- | --- |
| `('accounts')` | Every bank account with statement balance, pending items and recent independent activity |
| `('accountDetail', accountId, { period: 'YYYY-MM' })` | One statement month: transactions with running balance and QuickBooks refs, outstanding items. Pass `{}` for the latest |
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
