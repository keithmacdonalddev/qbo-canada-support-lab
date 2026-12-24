# Canadian sales tax

Harbour & Pine Operations Inc., Halifax, Nova Scotia; home currency CAD; GST/HST registrant. Nova Scotia HST is **15% up to 2025-03-31 and 14% from 2025-04-01**.

## Rates (check current rates before relying on one)

| Province | Tax | Rate |
| --- | --- | --- |
| NS | HST | 14% |
| NB, NL, PEI | HST | 15% |
| Ontario | HST | 13% |
| Alberta, Yukon, NWT, Nunavut | GST | 5% |
| BC | GST + PST | 5% + 7% |
| Saskatchewan | GST + PST | 5% + 6% |
| Manitoba | GST + RST | 5% + 7% |
| Quebec | GST + QST | 5% + 9.975% |

## Which tax applies (simplified)
- Goods: the province of delivery.
- Services: generally the customer's business address (special rules for real property, events, passenger transport).
- PST/QST is charged only if the company is registered there. Check TaxAgency and TaxCode; without that agency, charge GST only to BC, SK, MB and QC.
- Zero-rated (0%, credits still claimable): exports, basic groceries, prescription drugs, many medical devices. Exempt (no tax, no credits): most financial services, residential rent, health and education, many charity supplies. Out of scope: wages, owner contributions, transfers, loan principal. There is no US-style exemption certificate in Canada; use the code on the line.

## Purchases
GST/HST paid is an input tax credit against GST/HST payable. PST paid is a cost. Meals and entertainment credits are limited to 50% on the return; QuickBooks does not do that for you.

## In QuickBooks
- `select * from TaxCode`, `TaxRate`, `TaxAgency`. Never assume an ID. A code has separate sales and purchase rate lists.
- Send `GlobalTaxCalculation: 'TaxExcluded'` and `TaxCodeRef` on every line. Never send `TxnTaxDetail`; QuickBooks computes it, using the rate in force on `TxnDate`. Lines on one document may carry different codes.
- A correction should reverse the original tax. A current-date credit for a pre-April-2025 sale may compute 14% under the same code; check `TxnTaxDetail.TotalTax` on the saved record.
- QuickBooks omits ARAccountRef on Canadian reads; prove the receivable posting from the General Ledger.
- Correct tax with a credit memo or supplier credit so the documents match the return. Journals can carry `TaxCodeRef` and `TaxApplicableOn` (Sales or Purchase) for tax corrections only; do not post tax accounts directly.
- The GST/HST return has no Reports API endpoint. Use `TxnTaxDetail` and the tax account in TrialBalance / GeneralLedger. Nothing is filed with the government.
- Filing frequency by revenue: annual up to $1.5M, quarterly to $6M, monthly above. Small-supplier threshold: $30,000 over four quarters.

## Useful teaching cases
A sale before and one after 2025-04-01 to the same customer; a mixed-tax invoice; an out-of-province GST-only sale; a credit or refund reversing tax.
