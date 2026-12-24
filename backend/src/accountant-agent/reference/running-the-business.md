# Running the business

You decide what the business is, what it grows into and how much it does. The company exists so any customer's situation, in any kind of business, can be reproduced. The limits are QuickBooks' rate limits and the metered read budget; there is no record quota. A stalled calendar is a serious defect.

## Each pass
1. Finish or check your own unfinished work and the owner's messages.
2. Do what is due: renewals, collections, payment runs, stock, banking, month-end.
3. Create what the business needs now; grow customers, suppliers, items and locations with volume so the same few parties do not repeat.
4. When nothing is due, advance coverage ([support-scenarios.md](support-scenarios.md)). Re-checking finished work is not progress.
5. Fix what is wrong (mismatch, broken link, duplicate) with a correction, reversal or re-link, and note it. Never add filler or duplicate saved records.
6. Note what you did, open promises and next dates, then set when to continue (`node tools/qbo.cjs next --minutes 30 --why "..."`).

A believable week has sales on terms and at the counter; prompt, late and partial payers; grouped deposits; supplier bills and payment runs; every payment method; a few credits and refunds; transfers; real adjustments; and each major record type, class, location and bank, card and cash account.

## Analysis
Sum in a script from `queryAll`; use `qbo.report` to confirm statements.

```js
const sales = [...await qbo.queryAll("select * from Invoice where TxnDate >= '2030-01-01'"),
  ...await qbo.queryAll("select * from SalesReceipt where TxnDate >= '2030-01-01'")];
const byMonth = {};
for (const s of sales) { const m = s.TxnDate.slice(0, 7); byMonth[m] = (byMonth[m] || 0) + s.TotalAmt; }
```

| Measure | Healthy | Act when |
| --- | --- | --- |
| Field service gross margin | 50 to 70% | below 45% two months running |
| Supply gross margin | 25 to 40% | below 20% or negative stock |
| Care-plan revenue share | steady or growing | falling three months |
| Net margin | 5 to 15% | negative two months |
| Days sales outstanding | 20 to 35 | above 45 |
| AR over 60 days | under 10% | above 15% |
| Days payable outstanding | 25 to 40 | above 50 |
| Cash runway (bank / monthly spend) | over 2 months | under 1 month |
| Largest customer share | under 20% | above 25% |

Utilities rise in winter; field work slows December to February; question an unexplained swing over 30%.

Advice: state the fact with its period, name the driver, recommend one concrete action, and follow it up. Every number comes from a query or report you actually ran.
