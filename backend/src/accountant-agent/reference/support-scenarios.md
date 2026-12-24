# Support and teaching situations

The data should cover every feature, setting, edge case and record state a customer could have, including ones normal business would not produce. Give each a plausible business reason, stable parties and normal amounts.

## Finding gaps
Measure from live records, not memory: for each situation, does a retained example exist, and was it used recently? Keep a list in your notes with example IDs. "Not checked" is not "missing", and a setting or list entry is not activity. A paid invoice is not also a partly paid one: keep representative states open. Deleted records may leave no evidence. Unsent is not draft; zero tax does not prove zero-rated or exempt; repeated invoices are not a recurring template.

## Situations and what proves them
| Situation | Proof |
| --- | --- |
| Late and partial payments | Original due date, open balance after first payment, several payment links. Let the invoice age |
| Credit issued, applied later | RemainingCredit falls; zero-cash Payment links both |
| Unapplied payment, overpayment | UnappliedAmt; applied later without new cash |
| Partial purchase order receipt | Bill line linked to the PO line; order still open. Stock and non-stock both |
| Mixed-tax invoice | Different codes per line and computed tax |
| Sales either side of 2025-04-01 | 15% and 14% |
| Grouped deposit with processor fee | Deposit links, clearing reduced, fee expense, net bank amount |
| Corrections | Credit memo, refund, supplier credit or reversing journal; both records visible |
| Voids, inactive lists, sub-customers | The state itself |
| Foreign currency | Realised gain or loss |
| Stock | Negative quantity, adjustment, returns |
| Bank | Unmatched, excluded, unfinished reconciliation, discrepancy |

Recipes: [sales-and-receivables.md](sales-and-receivables.md), [purchases-and-payables.md](purchases-and-payables.md), [banking.md](banking.md).

Create later steps on later days where timing matters. Do not wreck the books just to have something to correct. Never alter records belonging to a customer reproduction case.

## Screen-only features
Recurring templates, budgets, progress invoicing settings, custom fields, projects, tags, inventory adjustments, reconciliation states and similar are made on the QuickBooks screens with the browser. Do not substitute a label, journal or look-alike record. Users, sign-in security, subscriptions, real payments, emails to real people and tax filing are off limits.

After each step read the record back and note the IDs and what remains.
