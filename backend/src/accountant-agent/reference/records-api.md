# Writing and reading QuickBooks records

Field names are QuickBooks casing and money is decimal dollars (`125`, not cents), in the transaction's currency.

## Helper

```js
const qbo = require('../tools/qbo.cjs');   // from a script in work/
const open = await qbo.queryAll("select * from Invoice where Balance > '0'");
const customer = (await qbo.query("select * from Customer where DisplayName = 'Example Ltd'"))[0];
const saved = await qbo.create('Invoice', {
  TxnDate: '2030-03-15', DueDate: '2030-03-22',           // your own dates and ids
  CustomerRef: { value: customer.Id },
  GlobalTaxCalculation: 'TaxExcluded',
  PrivateNote: 'Care renewal, service period 2030-03',
  Line: [{ Amount: 200, DetailType: 'SalesItemLineDetail',
    SalesItemLineDetail: { ItemRef: { value: itemId }, Qty: 1, UnitPrice: 200, TaxCodeRef: { value: taxCodeId } } }]
}, { key: 'care-2030-03-' + customer.Id, reason: 'Monthly care service delivered' });
```

- Give each economic event its own stable `key`. Retrying the same key with the same body returns the first result, so that is how you recover a timeout. After a refusal nothing was saved: correct the record and send it with the same key. A different record needs its own key.
- `qbo.many([{ op, entity, body, key, reason }, ...])` sends up to 200; each has its own result. Read them all: some can save while others fail. Do dependent records in a second call, using the IDs returned by the first.
- A failed or uncertain write does not stop other work. Check it (`qbo.changes({ search })`, or query by customer, amount and date) and carry on.
- `qbo.update('Invoice', { Id, PrivateNote: '...' }, { key, reason })` is sparse and fills in SyncToken. Sending `Line` replaces **all** lines, so send the complete list. Do not copy read-only fields (TotalAmt, Balance, TxnTaxDetail, MetaData and the like).
- `qbo.void` works for Invoice, Payment, BillPayment and SalesReceipt. For other transactions use `qbo.remove` or a reversing record. List records are never deleted: update `Active: false`.
- An identical new record within a day is refused unless you pass `allowRepeat: true` (two equal cash sales, for example).
- `unknown` means QuickBooks never gave a clear answer. Send the same key again, or look the record up and run `qbo.settle(key, { id: '123' })` when it is there, `qbo.settle(key, { notSaved: true })` when it is not. File uploads are never repeated for you.
- For issued documents, prefer a credit memo, refund or supplier credit over deleting.
- `qbo.attach(file, { entity, id, key, reason })` attaches a file.
- QuickBooks queries cannot join, and many fields (line details, PrivateNote) cannot be used in `where`. Pull the rows and filter in your script.
- Never invent an ID, account or tax code. Read them.

## Required content and links

| Record | Required content / relationship |
| --- | --- |
| Invoice, CreditMemo | CustomerRef, TxnDate, Line; sales item detail and a tax code on each taxable line |
| SalesReceipt, RefundReceipt | Same, plus DepositToAccountRef (holding or bank for a sale; paying bank for a refund) |
| Estimate | CustomerRef, TxnDate, Line; posts nothing |
| Payment | CustomerRef, TxnDate, TotalAmt; each Line links one Invoice or CreditMemo |
| Bill, VendorCredit | VendorRef, TxnDate, Line; item or account expense detail |
| PurchaseOrder | VendorRef, APAccountRef, TxnDate, Line; posts nothing |
| BillPayment | VendorRef, TxnDate, TotalAmt, PayType, Line linking Bill/VendorCredit |
| Purchase | PaymentType Cash/Check/CreditCard, AccountRef, TxnDate, expense Line |
| Deposit | DepositToAccountRef, TxnDate, Line |
| Transfer | FromAccountRef, ToAccountRef, Amount, TxnDate |
| CreditCardPayment | BankAccountRef, CreditCardAccountRef, Amount, TxnDate (create) |
| JournalEntry | TxnDate, balanced debit and credit Lines |
| TimeActivity | NameOf, matching EmployeeRef or VendorRef, TxnDate |

Item lines must satisfy `Qty x UnitPrice = Amount`.

Other writable records: Customer, Vendor, Employee, Item, Account, Class, Department, Term, PaymentMethod, Attachable, and some Preferences fields (custom transaction numbers, default terms and message, class and location tracking, quantity on hand).

## Faults

A fault carries `code`, `Message`, `Detail` and an `intuit_tid` (keep it as evidence).

| Code / message | Meaning and fix |
| --- | --- |
| 5010 Stale Object Error | The record changed after you read it. Re-read, decide again, resend. |
| 6240 Duplicate Name Exists | DisplayName is used by a customer, supplier or employee, active or inactive. Choose another. |
| 6140 Duplicate Document Number | Omit DocNumber or use a new one. |
| 6000 Business Validation Error | Read Detail. In Canada often "Make sure all your transactions have a GST/HST rate": add TaxCodeRef to every line. |
| 610 Object Not Found | A ref names a deleted or inactive record. Use an active one. |
| 2500 Invalid Reference Id | The ID does not exist here. Read it. |
| 2020 Required Param Missing | Add the field. |
| 2010 Invalid or unsupported property | Unknown or disallowed field; remove it. |
| "Amount is not equal to UnitPrice * Qty" | Recompute Amount. |
| "Transaction must balance" | Journal debits and credits differ. |
| Account period closed | Date is on or before the closing date; use an open date. |
| 429 | Throttled; slow down and read less. |
| 5xx or timeout | It may have saved. Retry with the same key and body, or read before doing anything else. |
