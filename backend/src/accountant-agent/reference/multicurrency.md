# Multicurrency

Multicurrency is on and home currency is CAD (confirm in Preferences if in doubt). Turning it on cannot be undone. Use it fully.

## Rules
- Each customer, supplier and bank, card, AR and AP account has one currency, chosen at creation and fixed once it has transactions. AR and AP have one account per currency.
- Transactions carry `CurrencyRef` and `ExchangeRate` (CAD per one foreign unit). Amounts, lines and applications are in `CurrencyRef`. Saved records may show `HomeTotalAmt` and `HomeBalance`.
- Party and transaction currency must match; applications (payments, credits) must be in that currency. A payment may come from a CAD bank or a same-currency bank. A foreign deposit goes to a bank in that currency. Card purchases and expenses use a payment account in the transaction currency.
- Realised gain or loss posts when a foreign invoice or bill is paid at a different rate from the booked one. Unrealised revaluation of open foreign balances is done on the QuickBooks screen.
- Reports are in CAD, with foreign amounts in detail reports.

## Rates
QuickBooks keeps daily rates. Read a dated one instead of guessing or reusing an old one:

```js
const rate = await qbo.get('exchangerate?sourcecurrencycode=USD&asofdate=' + today);
await qbo.create('Bill', { TxnDate: today, VendorRef: { value: usdVendorId }, CurrencyRef: { value: 'USD' }, Line: lines },
  { key: 'usd-bill-' + reference, reason: 'US supplier invoice' });   // omit ExchangeRate to take QuickBooks' rate
```

## Accounts to keep active
Chequing USD (USD), checking (CNY) and Cash on hand AUD (AUD). Confirm IDs and currencies live. Give each modest, funded, believable activity: USD supplier bills and payments, CNY and AUD receipts and spending, transfers from CAD.

## Cases worth having
A US client invoiced in USD and paid later at another rate; a USD bill paid from the USD account; a CAD to USD transfer; open USD receivables revalued at month-end.
