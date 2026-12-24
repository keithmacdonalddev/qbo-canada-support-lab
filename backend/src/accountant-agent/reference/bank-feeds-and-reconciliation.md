# Bank feeds and reconciliation on the QuickBooks screens

Uploading, matching, adding, excluding, rules and reconciling have no API. Use the browser:

```
node tools/qbo.cjs browser start
node tools/qbo.cjs browser snapshot -i      # then click, fill, upload, screenshot as needed
node tools/qbo.cjs browser stop
```

The bank files and statements are simulated evidence from [simulated-bank.md](simulated-bank.md), not a real bank's confirmation.

## In volume, over years

Most customers get nearly all their transactions this way, so this company needs it in large quantities: several bank and card accounts, each with years of history, hundreds of lines a month, every month reconciled, then kept current. Use bank-first accounts from [simulated-bank.md](simulated-bank.md).

1. **Plan the business behind it.** What part of the company uses this account, who it pays, how it is paid, seasons, growth, staff, rent, fuel, software, card settlements, owner money, loan payments, returns, odd one-offs. The profit it produces must be believable beside the rest of the books. Start with what every customer has: an everyday chequing account and a company card, with sales, supplier payments and ordinary spending across many income and expense categories and the right HST. Do not pick a narrow account because it is easier to code; special-purpose accounts come later. Filed HST periods are no reason to avoid taxable activity: QuickBooks carries late entries into the next return, as it does for customers who catch up their books. Check the closing date, filed HST periods and what the company already recorded for those years, so nothing is counted twice.
2. **Write a generator** in `work/` for lines that look like a real bank printed them, not like test data. Wording as banks and card networks print it (`POS PURCHASE IRVING #2281 TRURO NS`, `INTERAC E-TFR FROM J MACLEOD`, `MISC PAYMENT CANADA LIFE`, `PREAUTH DEBIT EASTLINK`), never a code that gives the category away. A hundred or more payees over the years, many seen once or twice, some new and some gone, names spelled several ways. Use the company's own customers and suppliers where they fit. Growth, slow and busy seasons, a bad month, price rises, irregular amounts and days, weekends and holidays; no two years alike. Check a sample by eye before loading, and that the balance never does something a bank would refuse; then `addLines`.
3. **Rules first.** Make bank rules for what repeats (they can cover most lines, with category, tax and payee, and auto-add), as an experienced bookkeeper would. Leave a realistic share to be matched to invoices, bills and transfers, split, or looked into.
4. **Upload** a file per period, clear For review with batch actions, then reconcile month by month against the issued statements. Steps for a screen you have done once belong in a script: page scripts through `browser eval` do in seconds what clicking does in minutes.
5. **`checkBooks`** after each batch, compare with `months`, and fix what does not agree before going on.

Also create, on purpose and on some months, what support sees: a statement that does not balance until a duplicate or missing line is found, a changed or deleted transaction after reconciling, a statement uploaded or attached, outstanding cheques, an undone reconciliation. Note in `notes/` where each one is.

Do one month from start to finish before the large files.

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
