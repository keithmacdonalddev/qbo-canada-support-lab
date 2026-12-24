# Month-end and year-end

Four separate things: accounting adjustments, report tie-outs, bank and card reconciliation, and closing date. A balanced trial balance proves only that debits equal credits.

## Steps
1. Settle anything uncertain (`qbo.changes`), enter missing bills, check renewals and reversals were not doubled.
2. Post accruals, prepaid releases and reversals.
3. Reconcile banks and cards: [bank-feeds-and-reconciliation.md](bank-feeds-and-reconciliation.md).
4. Tie out the reports below.
5. If you decide to close the books, the closing date is set on the settings screen; the API cannot set it.

```js
const range = { start_date: '2030-03-01', end_date: '2030-03-31', accounting_method: 'Accrual' };
for (const name of ['ProfitAndLoss', 'BalanceSheet', 'TrialBalance', 'GeneralLedger']) await qbo.report(name, range);
await qbo.report('AgedReceivables', { report_date: '2030-03-31' });
await qbo.report('AgedPayables', { report_date: '2030-03-31' });
```

A truncated report is not evidence; narrow the range.

| Check | Tie |
| --- | --- |
| Cash and clearing | Bank ledger to statements; Undeposited Funds items explained |
| Receivables | Aging (and AgedReceivableDetail) to AR; credits and overdue promises explained |
| Payables | Aging (and AgedPayableDetail) to AP; supplier credits traced |
| Adjustments | Accrual list; prepaid opening + additions - releases = ledger |
| Sales tax | Source tax totals to tax account movements |
| Inventory | InventoryValuationSummary to the asset account; negative quantities flagged |
| Performance | P&L against prior month and year; CashFlow; material swings explained |
| Dimensions | P&L by Classes and Departments |

## Accrual and reversal
Debit expense, credit an accrued-liability (Other Current Liability) account:

```js
const line = (type, accountId) => ({ Amount: 600, DetailType: 'JournalEntryLineDetail',
  JournalEntryLineDetail: { PostingType: type, AccountRef: { value: accountId } } });
await qbo.create('JournalEntry', { TxnDate: monthEnd, PrivateNote: 'Utilities estimate; reverse next month',
  Line: [line('Debit', expenseId), line('Credit', accruedId)] }, { key: 'accrual-utilities-2030-03', reason: 'Service used, not yet billed' });
```

Reversal is not automatic through the API: on the first day of the next month post the same entry with PostingType swapped, naming the original. Then enter the real bill normally. Do not accrue what is already billed.

## Prepaids, deferred revenue, depreciation
Code the original bill or purchase to a prepaid asset (Other Current Asset). Each service month: debit expense, credit prepaid, naming the source and period. The last release takes the remaining cents. No release before service starts. If it was already expensed, do not buy it again. Deferred revenue and book depreciation follow the same pattern only with a real schedule.

## Year-end
Read `select * from CompanyInfo` for `FiscalYearStartMonth`. Add annual prepaid and accrual roll-forwards, fixed-asset and depreciation schedule, bad debts, inventory count and owner balances. Do not zero income and expense to retained earnings by hand; QuickBooks does that. No invented tax provisions or capital cost allowances.
