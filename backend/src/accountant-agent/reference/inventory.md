# Inventory

## How QuickBooks Online handles stock
- Inventory items (`Type: 'Inventory'`, `TrackQtyOnHand: true`) need `IncomeAccountRef`, `ExpenseAccountRef` (cost of goods sold) and `AssetAccountRef` (inventory asset). Quantity tracking must be on in settings.
- Create new stock items with `QtyOnHand: 0` and `InvStartDate`; bring stock in through bills so it has a cost.
- FIFO only. Purchases add cost layers; sales use the oldest first and post cost of goods sold (debit COGS, credit inventory asset).
- Overselling is allowed: quantity goes negative, COGS posts at the latest known cost and is recalculated when stock arrives. Backdated purchases change COGS on later sales. Do this only as a deliberate scenario.
- Quantity changes through: Bill or Purchase (in), Invoice or SalesReceipt (out), CreditMemo or RefundReceipt (back in), VendorCredit (out), and quantity adjustments. Do not edit `QtyOnHand` on an item with history.
- Adjustment through the API is unconfirmed for Canada; use the QuickBooks screen. Editing QtyOnHand is not a substitute (the API does not show the adjustment date), and a journal to the inventory asset account does not move stock.
- A purchase order changes nothing until a bill receives it (see [purchases-and-payables.md](purchases-and-payables.md) for partial receipts).

## Running stock
- Read `select * from Item where Type = 'Inventory'` (`QtyOnHand`, `PurchaseCost`) and `qbo.report('InventoryValuationSummary', {})`.
- Reorder point = average daily units sold x supplier lead days + about a week of sales as safety stock. Order 4 to 6 weeks of sales, rounded to pack size.
- Receive due orders; an order open far past lead time needs a reason (backorder, dispute).
- Wholesale margin about 25 to 40% is believable.
- Check that the inventory asset balance moves with receipts and COGS.
