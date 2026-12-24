# Lists, classes, locations, time and payroll

## Lists
- **Customer / Vendor**: `DisplayName` (unique across customers, suppliers and employees). Useful: `CompanyName`, `GivenName`, `FamilyName`, `PrimaryEmailAddr: { Address }`, `PrimaryPhone: { FreeFormNumber }`, `BillAddr` (`Line1`, `City`, `CountrySubDivisionCode`, `PostalCode`, `Country`), `SalesTermRef` (customer) / `TermRef` and `AcctNum` (vendor), `CurrencyRef` (set at creation). `Vendor1099` is US only. Use invented contact details.
- Sub-customer: `Job: true`, `ParentRef`, `BillWithParent`. This is not the Projects feature.
- **Item**: `Type` Service, NonInventory or Inventory; `IncomeAccountRef`, and `ExpenseAccountRef` / `PurchaseCost` if bought; `UnitPrice`; `SalesTaxCodeRef`, `PurchaseTaxCodeRef`. Stock items: [inventory.md](inventory.md).
- **Account**: `Name`, `AccountType` (Bank, Accounts Receivable, Other Current Asset, Fixed Asset, Accounts Payable, Credit Card, Other Current Liability, Long Term Liability, Equity, Income, Cost of Goods Sold, Expense, Other Income, Other Expense), `AccountSubType`, `CurrencyRef`. No opening balances; record transactions. An account with a balance cannot be inactivated.
- **Term**: `Name`, `DueDays`, or `DayOfMonthDue` / `DueNextMonthDays`, optional `DiscountPercent` and `DiscountDays`.
- **PaymentMethod**: `Name`, `Type` CREDIT_CARD or NON_CREDIT_CARD.
- **Employee**: `GivenName`, `FamilyName`, `HiredDate`, `BillableTime`, `BillRate`.
- **TaxCode, TaxRate, TaxAgency**: read only here.

## Classes and locations
Location is `Department` in the API. Read `select * from Preferences` for `AccountingInfoPrefs.ClassTrackingPerTxn`, `ClassTrackingPerTxnLine`, `TrackDepartments`, then `select * from Class` and `select * from Department`. The business is organised as Field & Advisory, Supply & Workshop and Care Plans, in Halifax and Dartmouth; confirm against the real lists. `Class` and `Department` need `Name`, optional `ParentRef` with `SubClass` / `SubDepartment`.

Placement:
- Per-line class: `ClassRef` inside `SalesItemLineDetail`, `AccountBasedExpenseLineDetail` or `ItemBasedExpenseLineDetail`.
- Per-transaction class: header `ClassRef` on sales forms. Follow the tracking setting; do not use both.
- Location: header `DepartmentRef` on invoices and other sales forms, Bill, PurchaseOrder, Purchase, Deposit, BillPayment.
- JournalEntry: both go inside `JournalEntryLineDetail`.
- TimeActivity takes both directly. Payment and Transfer take neither.

Give each record its real division and location. Prove use from saved lines, then `qbo.report('ProfitAndLoss', { start_date, end_date, summarize_column_by: 'Classes' })` (or `'Departments'`) and explain "Not specified" amounts. A customer label is not project profitability; Projects, enhanced custom fields and tags are separate features.

## Time
`TimeActivity`: `NameOf` 'Employee' with `EmployeeRef` (or 'Vendor' with `VendorRef`), `CustomerRef`, `ItemRef`, `Hours`, `Minutes`, `BillableStatus`, `HourlyRate`, `Description`. Bill it by linking from an Invoice. Keep days plausible (at most about 10 billable hours); technicians are typically 65 to 80% billable.

## Payroll
The API cannot run payroll, produce paycheques, file T4s or ROEs, or remit. Record it as a summary journal per pay run:
- Debit wages (gross) and employer CPP and EI expense.
- Credit CPP payable (both shares), EI payable (employee plus 1.4 x employee), income tax withheld, and the bank or payroll clearing (net pay).
- Small regular remitters pay source deductions monthly by the 15th of the next month.
- Rates change each January; check them. Roughly CPP 5.95% each side above the $3,500 basic exemption up to the yearly maximum, plus CPP2 above it; EI about 1.6% employee.

Roles in the business: field technician, finance manager, project coordinator, inventory lead, support analyst. Payroll around 35 to 50% of revenue is believable for field services. A journal is not a payroll run; describe it as what it is.
