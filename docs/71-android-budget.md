# F3 · Monthly expense limits on Android

Status · Implemented as an optional local extension of the [connected financial report](63-reports.md). This covers the spending-limit component of the [phase plan](67-phase-planning.md). The Finance module continues to own all posted entries. Limits do not alter balance policies or authorize transactions.

## Scope and user flow

1. Sign in, open the income and expense report and select month to date. The device needs a cached replica with at least one expense category. The report remains usable offline with a valid local session.
2. Select monthly budgets, choose a category and set a positive whole amount in toman or IRR. Check the preview before saving. One limit per category recurs each month. The setting is independent of the chosen calendar. Changes affect only this Android installation.
3. Current spend appears below the report with a progress bar. At 80 percent of the cap the row shows an approaching-limit warning. At or above the cap it shows an exhausted warning. These indicators only appear in the report. There is no notification, payment block or automatic transfer.
4. Choose edit or remove, then confirm removal. Deletion affects only that cap. An unavailable category retains a removable limit but has no attributed spend. A storage failure displays a retry message and does not imply a successful save.

## Calculation and storage

- [Projection](../android/app/src/main/kotlin/hamrah/sync/Budget.kt) joins the category ID to its backing ledger account. Match by ID even when two categories share a name. Sum signed expense postings, including reversals and replacement lines, on their original business dates. Exclude unconfirmed proposals, transfers, income, future days and postings before the current month.
- Use the report’s inclusive Tehran date range, Persian month in Persian and Gregorian month in English. Switching language recalculates the date window without converting or duplicating limits. Use integer IRR up to a positive signed 64-bit maximum for a cap. Use arbitrary precision for totals and percentages. Negative net spend retains its sign and renders zero progress. The progress bar stops at 100 percent while the label can exceed it.
- The [panel](../android/app/src/main/kotlin/hamrah/ui/account/BudgetPanel.kt) opens a separate sealed file in app-private no-backup storage. Android Keystore alias `hamrah.budget.v1` protects `budget-v1.bin`. Serialize read-modify-write operations with a process mutex. Partition by server origin, owner UUID and workspace UUID. Within a partition store category UUIDs and integer amount strings only. Leave existing cloud session storage and guest exports unchanged.
- Logout hides limits until the same principal returns. Clearing app data, losing the local key or uninstalling can lose limits. They are absent from cloud replication, browser storage and portable guest backups. Explicitly remove any unwanted caps before downgrade. No database or protocol migration is needed.

## Verification

[BudgetTest](../android/app/src/test/kotlin/hamrah/BudgetTest.kt) covers the Tehran Nowruz boundary, signed corrections, distinct backing account IDs, exact threshold comparisons, large sums, invalid amounts, scope isolation and local removal with a simulated storage adapter. Verify actual Keystore access, process restart, duplicate category titles and edits in airplane mode on a target phone. Hardware acceptance remains separate.
