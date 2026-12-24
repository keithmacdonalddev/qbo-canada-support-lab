# Sales and receivables

## Records
- **Estimate**: `Line[]` with `DetailType: 'SalesItemLineDetail'`, `SalesItemLineDetail: { ItemRef, Qty, UnitPrice, TaxCodeRef }`, `Amount`. `TxnStatus`: Pending, Accepted, Closed, Rejected. `ExpirationDate` optional. To convert, create an Invoice with `LinkedTxn: [{ TxnId: <estimate>, TxnType: 'Estimate' }]` and check the estimate afterwards; do not assume the link converted it. Progress invoicing is a company setting.
- **Invoice**: `CustomerRef` and lines; `DueDate` or `SalesTermRef`; `DocNumber`, `BillEmail`, `CustomerMemo`, `PrivateNote` useful. Line kinds: `SalesItemLineDetail`, `SubTotalLineDetail`, `DiscountLineDetail` (`PercentBased`, `DiscountPercent` or an amount), `DescriptionOnly`. QuickBooks computes `TotalAmt`, `Balance`, `TxnTaxDetail`. A voided invoice keeps its number with zero amount.
- **SalesReceipt**: a sale paid at once. `PaymentMethodRef`, `DepositToAccountRef` (omitted means Undeposited Funds).
- **CreditMemo**: same line shape as an invoice. Stays open (`RemainingCredit`) until applied or refunded.
- **RefundReceipt**: money back to a customer; `DepositToAccountRef` is the paying bank. Tax codes on its lines reverse the tax.
- Billable time: an Invoice linking `LinkedTxn` `TxnType: 'TimeActivity'`.
- QuickBooks may auto-apply credits (a company setting). Check `RemainingCredit` before applying.

## Payments
Each line is `{ Amount, LinkedTxn: [{ TxnId, TxnType: 'Invoice' | 'CreditMemo' }] }`. `TotalAmt` is the cash received. `DepositToAccountRef` omitted means Undeposited Funds. `PaymentMethodRef` and `PaymentRefNum` (cheque number) optional.

- Partial: line Amount below the invoice Balance.
- Several invoices: several lines.
- Unapplied or overpayment: TotalAmt above the applied lines (or no Line); QuickBooks shows `UnappliedAmt`. Apply it later by updating the same Payment with the full Line list and the same TotalAmt, so no new cash is recorded.
- Apply a credit memo (amounts include tax), no new cash:

```js
await qbo.create('Payment', { TxnDate: today, CustomerRef: { value: customerId }, TotalAmt: 0, Line: [
  { Amount: 50, LinkedTxn: [{ TxnId: invoiceId, TxnType: 'Invoice' }] },
  { Amount: 50, LinkedTxn: [{ TxnId: creditMemoId, TxnType: 'CreditMemo' }] }
] }, { key: 'apply-credit-' + creditMemoId + '-' + invoiceId, reason: 'Apply earlier service credit' });
```

Then confirm both the invoice Balance and `RemainingCredit` fell, and that there is no bank deposit. To refund an open credit memo through the API, a RefundReceipt may also need the memo cleared; verify what your result actually linked.

## Recurring billing
This is your own schedule, not a QuickBooks recurring template. Keep a register in your notes: customer, service item, class and location, net price, tax code, terms, billing day, service-period convention, next billing date, payer habit, promises, cancellations.

- Infer a new customer's schedule from their actual history. Stagger billing days. On a short month bill the last day, then return to the usual day.
- One invoice per customer per period. Before billing, check that customer's existing invoices for the period (`PrivateNote` marker, plus date, item and amount, since old ones may lack the marker).
- A good key is customer plus period.
- Missed period: bill it once, naming the period in PrivateNote.
- On cancellation stop renewals and credit only service not delivered.

## Payer habits
Where there is no history, a believable mix is about 70% prompt, 20% late, 10% partial. Customer history wins.

| Cohort | Behaviour |
| --- | --- |
| Prompt care plan | Net 7, pays near due date |
| Project / regional | Net 15/30/45, pays near due date or in weekly runs |
| Late | 7 to 30 days late, a few 31 to 60 with a reason |
| Partial | 40 to 60% near due date, the rest 7 to 21 days later |

Let invoices age naturally; do not collect everything the day it falls due. Keep balances over 60 days exceptional and explained.

## Follow-up
1 to 15 days late: note a friendly reminder. 16 to 30: second reminder and a promise date. 31 to 60: hold further credit or agree a plan. 61+: escalate the balance and risk. These are internal notes: nothing is emailed to anyone.
