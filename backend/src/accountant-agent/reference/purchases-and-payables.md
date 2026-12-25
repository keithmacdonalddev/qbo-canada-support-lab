# Purchases and payables

## Records
- **PurchaseOrder** (non-posting): `VendorRef`, `APAccountRef`, lines with `ItemBasedExpenseLineDetail: { ItemRef, Qty, UnitPrice, TaxCodeRef }` or account lines; `POStatus` Open or Closed. Purchase orders are a company setting.
- **Bill**: lines `AccountBasedExpenseLineDetail: { AccountRef, TaxCodeRef, BillableStatus, CustomerRef }` or `ItemBasedExpenseLineDetail`. `DueDate` or `SalesTermRef`; `Balance` is what is unpaid.
- **BillPayment**: `PayType: 'Check'` with `CheckPayment: { BankAccountRef }`, or `'CreditCard'` with `CreditCardPayment: { CCAccountRef }`. Lines `{ Amount, LinkedTxn: [{ TxnId, TxnType: 'Bill' }] }`; partial payments leave the bill open. To use a supplier credit add a `VendorCredit` line; `TotalAmt` is cash paid (0 when the credit covers it).
- **VendorCredit**: bill-style lines; reduces payables until applied by a BillPayment. No money moves.
- **Purchase** (expense, cheque, card charge): `PaymentType` Cash or Check needs a bank account; CreditCard needs a card account. `AccountRef` pays, `EntityRef: { value, type: 'Vendor' }` names the payee. `Credit: true` on a card purchase is a refund, with positive amounts.
- `BillableStatus: 'Billable'` with `CustomerRef` lets the cost be invoiced later.
- Purchase tax: see [sales-tax.md](sales-tax.md).

## Receiving a purchase order
Each bill line links the order line; read the saved PO for its line Ids.

```js
const po = await qbo.get('purchaseorder/' + poId);   // use po.Line[i].Id
await qbo.create('Bill', { TxnDate: today, VendorRef: po.VendorRef, APAccountRef: po.APAccountRef,
  GlobalTaxCalculation: 'TaxExcluded',
  Line: [{ Amount: 100, DetailType: 'ItemBasedExpenseLineDetail',
    LinkedTxn: [{ TxnId: po.Id, TxnType: 'PurchaseOrder', TxnLineId: po.Line[0].Id }],
    ItemBasedExpenseLineDetail: { ItemRef: { value: itemId }, Qty: 4, UnitPrice: 25, TaxCodeRef: { value: taxCodeId } } }]
}, { key: 'receive-' + po.Id + '-1', reason: 'Supplier delivered part of the order' });
```

A smaller quantity leaves the order open for the rest; QuickBooks closes it when fully received or you close it by hand. Check the saved link and PO status, and count earlier receipts before billing more.

## Bill or expense?
- Bill on terms: suppliers who invoice (rent, utilities, subscriptions, stock, subcontractors).
- Bill paid at once: invoice paid on arrival.
- Purchase: card or direct-debit spending with no invoice to track. Do not use it to avoid payables.

| Supplier | Terms | Pattern |
| --- | --- | --- |
| Rent | Due the 1st | Monthly, fixed |
| Utilities | Net 15 to 30 | Monthly, higher in Halifax winters |
| Software | Net 30 or card | Monthly or annual |
| Stock | Net 30 to 45 | Follows purchase orders |
| Subcontractors | Net 15 to 30 | Follows project work |

## Payment run (once or twice a week)
1. List open bills by due date and [verify funds and outstanding commitments](cash-for-payments.md). Keep about two weeks of operating costs.
2. Priority: rent, payroll remittances, tax, critical suppliers, then by due date. Take early-payment discounts when cash allows.
3. Pay near the due date. If cash is tight, part-pay a non-critical bill and note why.
4. Apply open supplier credits before paying cash.
5. Watch bills over 30 days past due, one supplier dominating spend, and expenses outgrowing sales.
