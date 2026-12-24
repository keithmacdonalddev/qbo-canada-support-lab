# Bank feeds and reconciliation on the QuickBooks screens

Uploading, matching, adding, excluding, rules and reconciling have no API. Use the browser:

```
node tools/qbo.cjs browser start
node tools/qbo.cjs browser snapshot -i      # then click, fill, upload, screenshot as needed
node tools/qbo.cjs browser stop
```

The bank files and statements are simulated evidence from [simulated-bank.md](simulated-bank.md), not a real bank's confirmation.

## Before an upload
Confirm the company, account, currency, the exact file, and what is already in the For Review list and reconciled. Upload each file once. Check the preview: dates (dd/mm/yyyy), signs, row count, amounts. If the outcome is unknown, look at the queue before trying again. Never upload a cumulative reference file or a duplicate of rows already imported.

## Review each line
- **Match** when a record already exists. Check first: one economic movement gets one accounting record, whether made through the API or by Add.
- **Add** only when nothing exists and you know what it is. Set category, tax treatment and tax code, and check the gross amount in the preview.
- **Exclude** duplicates.
- Ambiguous or unknown: leave it and investigate. No forced match or balancing plug. Small value is not a category.

Specific cases:
- Fees and borrowing interest: a real fee or interest expense account.
- Savings interest: debit the bank, credit interest income.
- Returned (NSF) payment: reverse the proven principal back to receivables for that customer, once; never expense principal. A bank NSF fee is a separate item.
- Merchant fee: look at the linked deposit; if the fee already reduces it, book nothing more.
- Card fees: the card account, increasing what is owed.
- Transfers between own accounts: one Transfer, then Match the other side to it. Never two expenses.
- Foreign items: see [multicurrency.md](multicurrency.md).

After Add, read the record back with `qbo.query` to confirm it exists. A record entered by screen is not in `qbo.changes`; note it.

## Reconcile
1. Get the statement (`monthlyStatements`, download the PDF) and use its ending balance and date.
2. On the Reconcile screen pick the account, enter them, and check the beginning balance. An account's first reconciliation starts from whatever QuickBooks shows.
3. Tick what the statement shows. Leave outstanding cheques and deposits in transit unticked.
4. Finish only at a difference of zero. Never accept an adjustment to force it.
5. Keep the report and a screenshot in `work/`; attach the statement if the upload is allowed (optional).

Lines can arrive through daily feeds: reconcile the month from the register whether or not a monthly CSV was imported. Keep reconciliations current once a statement is due.

Say exactly what was done: generated, uploaded, matched, added, excluded and reconciled are separate things. Blank, C and R marks, an unfinished reconciliation or a discrepancy are useful support states and only the screens can create them.

If sign-in or an import fails, inspect the evidence, carry on with other work and return to it.
