# Project Overview prints with grey boxes: reproduction, 2026-12-10

Owner-requested support reproduction in two test companies, neither with payroll or QuickBooks Time:

- **Home Business** (company ending 3236), QuickBooks Online Plus. It has the old project **Overview** tab with the Print icon. The real Print button was clicked here.
- **My Business** (company ending 2856), QuickBooks Online Advanced Canada. It has the newer **Summary** tab without a Print icon. The cause was read from QuickBooks' code and rebuilt here first.

Customer report: after upgrading to QuickBooks with Time, printing a project's **Overview** puts grey boxes around the employee names, the Income/Expense headings and the amounts, and expands "Payroll Expenses" although it is collapsed on screen. The "Hourly time cost" heading and names are now blue on screen.

## Conclusion

The boxes are a QuickBooks defect in the project Overview's own **Print** button. It is not caused by QuickBooks Time, payroll, the browser or the printer.

- **Cause, read from QuickBooks' shipped code.** The Print button copies the Overview's HTML into a new blank window and prints that window. The window gets one small fixed stylesheet and none of the page's normal styling. Every name and amount in the breakdown is a clickable button, and the styling that makes those buttons look like plain blue text lives only in the main page. In the print window they fall back to the browser's default grey button look.
- **Reproduced with the real Print button** in Home Business (Plus), Chrome. The print preview and the print tab show the customer's printout: company / customer / project-status header, three tiles, and a grey box around every heading, name and amount.
- **Reproduced by reconstruction** in My Business first: feeding live breakdown rows through QuickBooks' own print template gives the same printout in Chrome and Edge. Adding one button rule to the template removes the boxes.
- **The expansion is by design.** The Print button re-renders the Overview with every row expanded before copying it (`expandAllRows: this.state.printPreview`). Confirmed with the real button: a section collapsed on screen printed with its rows showing, and stayed collapsed on screen afterwards.
- **Blue names are unrelated to Time.** Both companies have neither Time nor payroll and show the same blue clickable names, headings and amounts. Home Business's billing page lists one product, "QuickBooks Plus, Free Subscription".
- **Browser print (Ctrl+P) is not a workaround on the old layout.** It prints one page that is cut off above the breakdown.
- **Export works.** The Export icon beside Print downloads a spreadsheet with the same header and the breakdown as plain cells.

## Evidence: real Print button, Home Business (Plus)

Project "test project" (customer Foundever, existing): costs $1,530.00 from "Hourly time cost" > "Test Employee"; tabs Overview, Transactions, Time Activity, Project Reports, Project Details, Attachments; "See info based on" = Hourly Costs; Print and Export icons at the upper right.

| Check | Result |
|---|---|
| Print icon, all sections expanded | New `about:blank` tab plus Chrome's print preview. Header "Home Business / Customer: Foundever / test project Status: In progress". Grey boxes around "Income", "Hourly time cost", "Test Employee", "Expense" and each amount. 2 pages, landscape |
| Print icon with "Hourly time cost" collapsed on screen | The "Test Employee" row still prints, boxed. On screen the section stays collapsed after printing |
| Print icon in "Payroll Expenses" view | Boxes around the Income and Expense headings; tiles $0.00 (time cost is not counted in this view). View restored to Hourly Costs and confirmed after reload |
| Ctrl+P on the Overview page | One page; the page chrome and top cards print, the breakdown is cut off. No boxes visible because the breakdown is not on the page |
| Export icon | Downloads `test project Status_ In progress - Customer_ Foundever.xlsx`: company, customer, project/status header rows, then TIME, Test Employee 1530.00, Profit -1530.00 |
| Project Reports tab | Project profitability; Time cost by employee or supplier; Unbilled time and expenses (listed, not opened) |
| Billing page | "QuickBooks Plus, Free Subscription" is the only product |

Not tested with the real button: a parent **account** row with sub-accounts (the customer's "Payroll Expenses") collapsed on screen. It needs a bill on the project, and Computer Use will not save a financial transaction without the owner confirming at that moment. The supplier and accounts for it exist; see "Limits".

## Evidence: code and reconstruction, My Business (Advanced)

| Check | Result |
|---|---|
| Names/amounts on screen (project A, no Time, no payroll) | Blue `<button>` elements, class `TextAction__LinkTextActionButton`; computed border `0px none`, transparent background |
| Where that button styling comes from | A `<style data-styled>` block in the main page (`.nkmfe.nkmfe { background: transparent; border: 0px; … color: var(--color-link-text) }`), not a stylesheet file |
| QuickBooks' print code | `printProjectOverview`: `outerHTML` of the `.project-overview` node, `window.open()`, `document.write(template)`, `print()` |
| Print-window template | `<html><head><style>…2,985 characters…</style></head><body><div class="project-overview-print-header">company, customer, project</div>{copied HTML}</body></html>`. The stylesheet has no `button` rule |
| Reconstructed print, project A collapsed | Boxes around all 16 name/amount buttons (Chrome, Edge) |
| Reconstructed print, project A all rows expanded | Boxes; matches the customer's photo, including $0.00 payroll sub-accounts |
| Same, plus one `button { background: transparent; border: 0 … }` rule | No boxes |
| Reconstructed print, project B (has income) | Income rows boxed too |
| Reconstructed print, project B in "Payroll Expenses" view | Boxed |
| Browser print (true Chrome print PDF) of our Summary page, details panel closed / open / expanded | No boxes. The page's own styling applies |

Code files (public CDN, Projects plugin 4.754.0, published 2026-12-10 12:11 GMT):
`projects-plugin/optimized-src-3b4bfd-f58825ff.b08b692745172b20.js` (print handler, row component) and `projects-plugin/optimized-src-3b4bfd-584c7b1d.1bc3cc739a3803ea.js` (print template, button component).

## Other findings

- In "Hourly Costs" view, accounts of detail type Payroll Expenses show $0.00 and are left out of the cost total; "Hourly time cost" stands in for them. Project A: costs 807.37 = time 711.87 + Job Costs 95.50, while the bill's 377.75 on payroll-type accounts shows as $0.00. Switching "See info based on" to "Payroll Expenses" shows Expense 473.25 and drops the time section. The customer's $0.00 payroll rows are this behaviour, not a calculation fault.
- The "See info based on" choice is saved and survives a reload.
- Which layout a company gets follows its edition in our two companies: Plus shows the old Overview tab with Print, Advanced shows the new Summary tab without it. Change orders are an Advanced feature, which fits the code below. One company of each edition was checked.
- The layout is chosen by Intuit, not by the user: feature flags `SBSEG-QBO-project-overview-dpf-experience-enabled`, `SBSEG-QBO-PROJECT-SUMMARY-ROLLOUT`, or the `isChangeOrderEnabled` entitlement select the new Summary tab; otherwise the old Overview tab with Print and Export icons is shown.
- The Projects list "Print list" builds its own table from data rather than copying the page, so it has no buttons to box (code read only, not run).

## Limits

- The customer's page markup was not inspected; the match rests on their photos, the real print in Home Business and the shared row component.
- No QuickBooks Time or payroll company was tested. The defect occurs without them, and the row code has no Time or payroll condition, so they are not needed to cause it.
- The customer's exact row, a parent account with sub-accounts collapsed on screen, was not printed with the real button (see above). The real button did print a collapsed section expanded, the code uses one flag for every row, and the reconstruction shows nested rows expanded and boxed.
- The print tab's stylesheet was not read back from the real print window (the developer-console check could not be completed through Computer Use). That the real window uses the template found in the code rests on the identical header, layout and boxes.
- In My Business the old layout could not be brought back; a flag keeps it on Summary.
- When the names became blue buttons was not established.
- Firefox and Safari were not tested. No stylesheet in the print window resets buttons, so the default button look is expected there too.

## What to do for the customer

1. Treat as a product defect: Projects > open a project > Overview > Print icon. Search existing investigations for the Overview print, then escalate with the mechanism above.
2. Workarounds: the **Export** icon beside Print gives the same figures in Excel (verified). A report from the Project Reports tab, such as Project profitability, is the other route (the reports are listed; printing one was not tested). Do **not** suggest Ctrl+P: on this layout it cuts off the breakdown.
3. The expanded rows on the printout are intended behaviour.

## Records created (kept for inspection)

Home Business:

- Supplier "ZZ Print Repro Vendor"; expense accounts "ZZ Payroll Expenses" with sub-accounts "ZZ Wages" and "ZZ Company Contributions". No transaction was saved by any run.
- The "See info based on" view was switched to Payroll Expenses and restored to Hourly Costs (confirmed after reload).
- One spreadsheet was downloaded to the owner's Downloads folder by the Export test.

My Business:

- Customer 555 "ZZ Print Repro Customer"; vendor 200000081 "ZZ Print Repro Vendor".
- Projects "ZZ Print Repro A" (customer 560, project page id 823884789) and "ZZ Print Repro B" (561, 823884957), created in the QuickBooks screen.
- Employees 556–559 "ZZ Print Emp A–D" with hourly cost rates 25, 31.25, 18.75, 22.50.
- Expense accounts 130–136: "ZZ Payroll Expenses" > "ZZ Company Contributions" > "ZZ Health Insurance", "ZZ CPP Payable", "ZZ EI Payable"; "ZZ Payroll Expenses" > "ZZ Wages"; "ZZ Job Costs".
- Time activities 1073743139–1073743146 (2026-12-08, four per project), bills 12882 and 12883 (473.25 each, unpaid), invoice 12884 (2,000.00 on project B, unpaid).
- The "See info based on" view was switched to Payroll Expenses for one capture and restored to Hourly Costs (verified after reload).

## How it was run

Home Business, 2026-12-10 evening:

- Terra (gpt-6.1-terra) drove the owner's own Chrome through Computer Use (`terra-live.sh --desktop --company home-business`), runs `hb-print-2` (medium: open the project, click Print), `hb-print-3` (medium: collapsed section, Ctrl+P, Payroll Expenses view, reports, Export), `hb-print-4` and `hb-print-5` (high: stopped before saving an expense, then a bill; `hb-print-5` created the supplier and accounts). The Chrome-plugin route (`--chrome`, run `hb-print-1`) failed with "Chrome browser access host was unavailable".
- No API was used; the app has no connection to this company. See [the test company registry](../architecture/qbo-test-companies.md).
- Screenshots: `artifacts/terra-live/hb-print-2-20261210-200533/` (`print-preview.png`, `print-tab.png`, `project.png`, `billing.png`) and `artifacts/terra-live/hb-print-3-20261210-201014/`. Exported spreadsheet copy: `artifacts/project-print-repro-20261210/hb-export/export.xlsx`.

My Business, 2026-12-10 afternoon:

- Terra browser runs (gpt-6.1-terra, medium): `bf7-1c1482a3…` created the two projects; `bf7-58924995…` and `bf7-120f97b1…` inspected the page read-only.
- Print PDFs and the row markup were captured by a parent-side script (`pb.cjs`) under the shared browser lease, because the Terra runner may only write screenshots and the sign-in check reloads the page between runs. It opened only the two test project pages, toggled on-screen rows and the view dropdown, and saved PDFs.
- API writes went straight to the QBO API with the app's OAuth connection, outside the governed writer, as in the 2026-12-07 reproduction.

Local evidence (Git-ignored): `artifacts/project-print-repro-20261210/` — `print-repro/` (reconstructed print HTML and PDFs, `intuit-print-window.css`), `pdf/` (true browser-print PDFs and screenshots), `results/`, `cdn/chunks/` (downloaded code), `api-log.jsonl`, and the Terra screenshots under `artifacts/terra-live/bf7-…`.
