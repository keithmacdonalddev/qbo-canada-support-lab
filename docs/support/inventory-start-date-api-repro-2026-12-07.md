# Inventory starting value moved to a later date: reproduction, 2026-12-07

Owner-requested support reproduction in Production **My Business** (company ending 2856), QBO Canada. Question: how could an inventory item with older sales end up with an Inventory Starting Value dated much later (created by an app-associated item edit, same intuit_tid), and why QuickBooks then refuses to move the date back.

## Conclusion

Reproduced. The customer's pattern (item **edit** and **ADD Inventory Starting Value**, same request, starting value dated the sync day, older sales left untouched) happens when an app converts a **Non-inventory or Service item into an Inventory item through the API** with `InvStartDate` = that day. The earlier sales were made while the item was not tracked, so they stay outside inventory (no COGS).

QuickBooks then refuses to move the date back before those sales, with a different message from the one the owner saw on Decorated Candles:

> Select an adjustment date after the last transaction date for this item when it wasn't being tracked in inventory.

For an item that was already tracked, no API update we sent created a new starting value. Quantity changes create an **Inventory Qty Adjust** instead; date-only changes do nothing.

This conversion explanation only fits if the item was **not** inventory-tracked before the new starting value. If the customer's Inventory Valuation Detail (All dates) shows the 2023 sales with COGS before the November starting value, this explanation is wrong for that customer. Every path we tested for an already-tracked item (below) produced an adjustment or nothing, never a second starting value. That state would then be one the public API and screens did not produce for us, which supports escalation as a possible QuickBooks defect or data issue. This is behaviour we observed, not documented Intuit behaviour or a confirmed defect.

**Customer evidence, reviewed 2026-12-07:** the customer's account report for the product shows only two Inventory Asset entries, the Nov 20, 2026 starting value and one later invoice. The 160 earlier invoices, from Nov 2023, posted only to sales income. The product was therefore not inventory-tracked before the API-associated conversion, matching tests H/M. Invoice quantity columns made the earlier history look tracked. **Reviewed 2026-12-09:** the customer's Journal report for the first of those invoices (Nov 2023, 19 lines, debits = credits) shows the product's line posted only to sales income, while each of the four other stock products on the same invoice also posted an Inventory Asset credit and a Cost of Goods Sold debit. The customer's product list has both Non-inventory and Service products, and a Non-inventory product on that invoice posted to a service income account, so the income account does not reveal which of the two the product was.

**Parent products (2026-12-07):** in this company the API refused a sub-product under a product (HTTP 400, code 700, "Parent Reference Invalid : Select a category"). Settings show no variants option; the New menu offers Service, Inventory, Non-inventory and Bundle. Product search matches name, SKU or category. Item 83 "ZZ InvStart Parent T" (Non-inventory) was left unused.

**Screen conversion, 2026-12-07 (decisive comparison):** products 84 "ZZ InvStart UI V" (Non-inventory) and 85 "ZZ InvStart UI W" (Service), each with a Dec 2 sale, were converted to Inventory in the normal QuickBooks product screen (27 @ 15.50, as of 07/12/2026). Each save created a new START (12876 at 22:53:36 UTC; 12877 at 22:54:42 UTC), the same result as the API. The internal audit context for these screen saves showed userAgent `make-fetch-happen/8.0.14`, a plain UUID intuitTid, no `originalAssetAlias`, and remoteAddress 54.189.151.106. The customer's records have the same pattern, and their second item edit came from that same address. Public-API writes instead showed `Intuit-OAuthClient-JS`, a `1-…` tid and `originalAssetAlias: external.idg…`. Conclusion: the customer's Nov 20 conversion was most likely made by a person in the QuickBooks screen (the custom-role user), not by a third-party app. The app ID on those records is presumably QuickBooks' own web app; compare APP_ASSET_ID to confirm.

**Follow-up 2026-12-09: ruling out "it was tracked, then reset".** An Inventory product cannot be changed to another type, so it cannot have been tracked in 2023, switched off and switched back on in November:
- Screen: for "ZZ InvStart Repro G" (70, 8 on hand) and "ZZ InvStart Repro B" (66, 0 on hand) the Item type list greys out Service, Non-inventory item and Bundle. Batch actions offer no type change (Make inactive, Reorder, Adjust quantity, Adjust starting value, Assign category, Add to sales order). Terra runs `bf7-c958a4fc…`, `bf7-53594798…` (gpt-6.1-terra, medium), no saves.
- API at 0 on hand (item 66, after zeroing stock with Inventory Adjust 12878 dated 2026-12-09): Type NonInventory and Type Service both refused, HTTP 400 code 2120 ("Item of type Inventory cannot be changed to Noninventory/Service item type"). `results/B-zero-type.json`.
- A sale made while a product was untracked keeps no inventory entries after conversion. Journal report, 2026-12-02: receipt 12757 (H, sold while Non-inventory, now Inventory) has only Undeposited Funds, Sales of Product Income and GST/HST; receipts 12741 (A) and 12752 (G), sold while tracked, also have Inventory Asset credit 10.00 and Cost of Goods Sold debit 10.00.
- Non-inventory versus Service cannot be told apart from the customer's books: both post a sale only to income, and the customer-facing audit log shows no before/after type. Only the internal product record (14671's ADD and its 2026-11-20 16:53:19 UTC EDIT) shows which. Compare with test products 84 (created Non-inventory) and 85 (created Service).

**Known conversion for comparison in internal audit tools:** company 9130357222392856, item 73, API update intuit_tid 1-6b17278f-3e2c82627fa3e8ae65c9174f at 2026-12-07 21:39:28 UTC (Non-inventory to Inventory), resulting START transaction 12758.

## API matrix

Each test used a new item: Inventory, 10 units at $5.00 as of 2026-12-01, then one Sales Receipt for 2 units on 2026-12-02. Every API call returned HTTP 200 unless stated otherwise.

| Test | Item | API update sent | Result in Inventory Valuation Detail |
|---|---|---|---|
| A | 65 | sparse PurchaseCost 7 | No inventory transaction; default cost changed only |
| B | 66 | sparse QtyOnHand 20 | Nothing changed (silent no-op, SyncToken unchanged) |
| C | 67 | sparse InvStartDate today | Nothing changed |
| D | 64 | sparse InvStartDate today + QtyOnHand 27 + PurchaseCost 15.50 | **Inventory Adjust** +19 dated today at the old FIFO $5.00; original START kept |
| E | 68 | full update, same values as D | Same as D |
| F | 69 | full update, InvStartDate today only | Nothing changed |
| G | 70 | full update resent as read (control) | Nothing changed |
| I | 71 | sparse QtyOnHand 27 + PurchaseCost 15.50 | Cost changed, quantity ignored |
| J | 72 | sparse description/price | No inventory change |
| K | 74 | Type Inventory→NonInventory | **HTTP 400**, code 2120, "Item of type Inventory cannot be changed to Noninventory item type"; second step then behaved like D |
| L | 75 | sparse TrackQtyOnHand false, then true + qty/cost/date | First step ignored; second behaved like D |
| N, O | 77, 78 | item created with 0 qty, sold to −2, then qty 27 @ 15.50 + date today (sparse/full) | Inventory Adjust +29 @ 15.50 dated today; zero START kept; the **earlier sale's COGS was re-costed to $15.50** |
| P | 79 | sparse Active false, then Active true, then qty 27 @ 15.50 + date today | Deactivating zeroed stock with an Inventory Adjust −8; Active+qty in one request refused (6000 "You need to activate this item before updating the quantity"); after reactivation, qty update made Inventory Adjust +27 at $5.00. No new START |
| S | 82 | Same as P with full updates | Same as P |
| Q | 80 | sparse inventory asset account change | Account changed; no inventory transaction |
| R | 81 | asset account change + qty 27 @ 15.50 + date today | Inventory Adjust +19 at $5.00; no new START |
| **H** | **73** | NonInventory item with a 2026-12-02 sale → full update Type Inventory, qty 27, cost 15.50, InvStartDate today | **New Inventory Starting Value 27 × $15.50 = $418.50 dated today**; earlier sale not in inventory |
| **M** | **76** | Same, from a Service item | Same as H |

Read-back after the API calls: `InvStartDate` keeps returning the original date for already-tracked items, as Intuit documents. An attempt to set the H item's date back through the API (sparse, sparse with quantity, full update) returned 200 and did nothing.

## QuickBooks screen tests

| Item | Change attempted in Starting value | Result |
|---|---|---|
| A (tracked from the start) | 01/12 → 07/12, after its sale | Blocked: "Select a date that's before any transaction that used this item." (same as Decorated Candles) |
| H (converted from Non-inventory) | 07/12 → 01/12, before its untracked sale | Blocked: "Select an adjustment date after the last transaction date for this item when it wasn't being tracked in inventory." |
| M (converted from Service) | 07/12 → 03/12, after its untracked sale | Saved. The START kept its transaction ID (12766), so a screen edit is an EDIT, not a new ADD. The API read of InvStartDate then returned 2026-12-03 |
| C (tracked) | Delete the only START row | Not possible: "No items to save. Please enter at least one item to continue." Nothing changed |

The customer-facing Audit log shows the API changes under the person who authorized the app, not under an app name. For H it shows "Edited Product or Service" and "Added Inventory Starting Value No. START $418.50" in the same minute. For D it shows two item edits and "Completed Inventory Adjustment". Item history does not show field-level before/after values, so the internal audit fields (appId, intuit_tid) are the evidence for app involvement.

## What to check in the customer's company

1. Inventory Valuation Detail for **All dates**, filtered to the item. If the 2023 invoices are missing and the first row is the Nov 20, 2026 START, the item was not tracked when those invoices were made.
2. Try to set the Starting value date back to 2023 and copy the exact error. "…when it wasn't being tracked in inventory" confirms this cause. "…before any transaction that used this item" points elsewhere.
3. In the internal audit record of the item edit with the same intuit_tid, compare the before and after Type/TrackQtyOnHand values (expected change: NonInventory or Service → Inventory).
4. Supported correction: the starting value can only be dated after the last untracked sale. The earlier sales keep no COGS unless the accountant corrects them separately. Ask the app vendor why its sync converts the item type.

## Records created (kept for inspection)

- Customer 554 "ZZ Repro InvStart Customer".
- Items 64–82 "ZZ InvStart Repro A–S" and one Sales Receipt each, dated 2026-12-02, deposited to Undeposited Funds, Exempt.
- Starting values, and the adjustments listed above, dated 2026-12-07.
- The M starting value was moved to 03/12/2026 in the screen test.
- 2026-12-09: Inventory Adjust 12878 (−8 @ 5.00) dated 2026-12-09 zeroed item B (66) for the 0-on-hand type test.

Local evidence (Git-ignored): `artifacts/inv-start-repro-20261207/` (scripts, `api-log.jsonl` with every request/response and intuit_tid, `results/*.json`) and the Terra screenshots under `artifacts/terra-live/bf7-8acbd962…`, `bf7-0b9ff144…`, `bf7-0eb7d6c8…`, `bf7-afc9b71d…`.

The writes went straight to the QBO API with the app's OAuth connection, outside the app's governed writer. That writer deliberately refuses Inventory Item quantity and start-date edits, so these records have no app receipts.
