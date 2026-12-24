# Deposits, transfers and cash

## Undeposited Funds
Payments and sales receipts can sit in Undeposited Funds, then be grouped into one Deposit. Check existing links first; a record can be deposited once, for its full amount. Clear it the same day unless a bank batch is intended, and explain old balances.

```js
await qbo.create('Deposit', { TxnDate: today, DepositToAccountRef: { value: bankId }, Line: [
  { Amount: 100, LinkedTxn: [{ TxnId: paymentId, TxnType: 'Payment', TxnLineId: '0' }] },
  { Amount: 200, LinkedTxn: [{ TxnId: receiptId, TxnType: 'SalesReceipt', TxnLineId: '0' }] }
] }, { key: 'deposit-' + paymentId + '-' + receiptId, reason: 'Group remittances into one bank deposit' });
```

Use each record's actual TotalAmt; do not send a Deposit total.

Other money in (owner contribution, loan advance, interest): a `DepositLineDetail: { AccountRef, Entity, PaymentMethodRef }` line. `CashBack` takes cash out of a deposit; rarely wanted.

## Merchant fees
Add a negative line to the deposit, keeping the net positive: `{ Amount: -3, DetailType: 'DepositLineDetail', DepositLineDetail: { AccountRef: { value: feeExpenseId } } }`. For a taxable fee, record a separate Purchase with the purchase tax code instead (two bank movements). If a fee is already in the net deposit, never book it again.

## Transfers and cards
- `Transfer`: `FromAccountRef`, `ToAccountRef` (different balance-sheet accounts), `Amount`.
- Pay a card with a Transfer from bank to card, or `CreditCardPayment`: `{ TxnDate, BankAccountRef, CreditCardAccountRef, Amount }`. This is not the same as `BillPayment.CreditCardPayment`, which pays a bill using a card.

## Journals
`JournalEntryLineDetail: { PostingType: 'Debit'|'Credit', AccountRef, Entity?, ClassRef?, DepartmentRef? }` with positive `Amount`; debits equal credits. AR lines need a customer `Entity`, AP lines a supplier. Use for loans, equity and adjustments with a real reason, not to make volume.

## Give every account a job
List active accounts (`select * from Account where AccountType in ('Bank', 'Credit Card')`, plus cash accounts) and see which had no activity this week.
- Cards (Credit Card, Amex 1234, capital one): supplies $75 to 600, fuel $40 to 180, subscriptions $15 to 300, returns with `Credit: true`; pay the statement monthly.
- Banks (Chequing, Chequing XYZ, Test Credit Union, money and the operating bank): spread collections and payments; fund before spending; keep a buffer. Savings sweeps about $500 to 5,000 when affordable; monthly interest as a Deposit to interest income, bank charges as a Purchase to fees.
- Square: merchant sales into Undeposited Funds, deposit to the Square account net of fees, then transfer to operating.
- Cash on hand, tey, AUD cash: petty-cash float, small cash purchases $5 to 80, top up by Transfer. Tips: Deposit to cash against a tips liability, then pay out from cash against the same liability; not revenue or expense.
- Foreign accounts: [multicurrency.md](multicurrency.md).

A balanced ledger or a saved Deposit does not prove a bank match or reconciliation: see [bank-feeds-and-reconciliation.md](bank-feeds-and-reconciliation.md).
