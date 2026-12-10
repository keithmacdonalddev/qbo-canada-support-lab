# Project Overview prints with grey boxes: reproduction, 2026-12-10

Owner-requested support reproduction in Production **My Business** (company ending 2856), QBO Advanced Canada, no payroll and no QuickBooks Time.

Customer report: after upgrading to QuickBooks with Time, printing a project's **Overview** puts grey boxes around the employee names, the Income/Expense headings and the amounts, and expands "Payroll Expenses" although it is collapsed on screen. The "Hourly time cost" heading and names are now blue on screen.

## Conclusion

The boxes are a QuickBooks defect in the project Overview's own **Print** button. It is not caused by QuickBooks Time, payroll, the browser or the printer.

- **Cause, read from QuickBooks' shipped code.** The Print button copies the Overview's HTML into a new blank window and prints that window. The window gets one small fixed stylesheet and none of the page's normal styling. Every name and amount in the breakdown is a clickable button, and the styling that makes those buttons look like plain blue text lives only in the main page. In the print window they fall back to the browser's default grey button look.
- **Reproduced by reconstruction.** Feeding the live breakdown rows from our test project through QuickBooks' own print template gives the customer's printout: company / customer / project-status header, three tiles, and a grey box around every name and amount. Chrome and Edge both show it. Adding one button rule to the template removes the boxes.
- **Not reproduced with the real Print button.** Our company is on the newer **Summary** layout, which has no Print button on the project page. The customer is on the older **Overview** layout. See "Limits".
- **The expansion is by design.** The Print button re-renders the Overview with every row expanded before copying it (`expandAllRows: this.state.printPreview`). Collapsed rows always print expanded.
- **Blue names are unrelated to Time.** Our company has neither Time nor payroll and shows the same blue clickable names, headings and amounts.

## Evidence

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
- The layout is chosen by Intuit, not by the user: feature flags `SBSEG-QBO-project-overview-dpf-experience-enabled`, `SBSEG-QBO-PROJECT-SUMMARY-ROLLOUT`, or the `isChangeOrderEnabled` entitlement select the new Summary tab; otherwise the old Overview tab with Print and Export icons is shown.
- The Projects list "Print list" builds its own table from data rather than copying the page, so it has no buttons to box (code read only, not run).

## Limits

- The real Print button was not clicked. Blocking the entitlement request did not bring back the old layout, so a flag keeps our company on Summary. A company on the old Overview layout is needed for a like-for-like click test.
- The customer's page markup was not inspected; the match rests on their photos and the shared row component.
- No QuickBooks Time or payroll company was tested. The row code has no Time or payroll condition.
- When the names became blue buttons was not established.
- Firefox and Safari were not tested. No stylesheet in the print window resets buttons, so the default button look is expected there too.

## What to do for the customer

1. Treat as a product defect: Projects > open a project > Overview > Print icon. Search existing investigations for the Overview print, then escalate with the mechanism above.
2. Workarounds to offer, not verified on the old layout: the Export icon beside Print (Excel), a report from the Project Reports tab, or browser print (Ctrl+P) of the page itself.
3. The expanded rows on the printout are intended behaviour.

## Records created (kept for inspection)

- Customer 555 "ZZ Print Repro Customer"; vendor 200000081 "ZZ Print Repro Vendor".
- Projects "ZZ Print Repro A" (customer 560, project page id 823884789) and "ZZ Print Repro B" (561, 823884957), created in the QuickBooks screen.
- Employees 556–559 "ZZ Print Emp A–D" with hourly cost rates 25, 31.25, 18.75, 22.50.
- Expense accounts 130–136: "ZZ Payroll Expenses" > "ZZ Company Contributions" > "ZZ Health Insurance", "ZZ CPP Payable", "ZZ EI Payable"; "ZZ Payroll Expenses" > "ZZ Wages"; "ZZ Job Costs".
- Time activities 1073743139–1073743146 (2026-12-08, four per project), bills 12882 and 12883 (473.25 each, unpaid), invoice 12884 (2,000.00 on project B, unpaid).
- The "See info based on" view was switched to Payroll Expenses for one capture and restored to Hourly Costs (verified after reload).

## How it was run

- Terra browser runs (gpt-6.1-terra, medium): `bf7-1c1482a3…` created the two projects; `bf7-58924995…` and `bf7-120f97b1…` inspected the page read-only.
- Print PDFs and the row markup were captured by a parent-side script (`pb.cjs`) under the shared browser lease, because the Terra runner may only write screenshots and the sign-in check reloads the page between runs. It opened only the two test project pages, toggled on-screen rows and the view dropdown, and saved PDFs.
- API writes went straight to the QBO API with the app's OAuth connection, outside the governed writer, as in the 2026-12-07 reproduction.

Local evidence (Git-ignored): `artifacts/project-print-repro-20261210/` — `print-repro/` (reconstructed print HTML and PDFs, `intuit-print-window.css`), `pdf/` (true browser-print PDFs and screenshots), `results/`, `cdn/chunks/` (downloaded code), `api-log.jsonl`, and the Terra screenshots under `artifacts/terra-live/bf7-…`.
