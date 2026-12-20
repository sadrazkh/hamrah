# F3 · Monthly category budgets in the web client

Status · Browser-local limits in the [connected financial report](63-reports.md). Scope includes web and installed PWA when the current workspace replica is available, including authorized offline access. See the [planning overlay](67-phase-planning.md). No server command, budget sync, guest transfer, system notification, blocking policy or schema migration is introduced.

## Flow and calculation

1. In the account ledger open the income and expense report and select month to date. Set a limit for an expense category. Categories without spending remain selectable. Enter whole toman or rial. The form previews the amount in the display unit. Saving is explicit and optional.
2. The same cap recurs each month. The active report chooses the Persian calendar for Persian and Gregorian for English, with the current civil day in Asia/Tehran. Changing calendars reuses the limit but recomputes the date range. Other report periods hide budget controls. Reopen or refresh the report after a date change.
3. Join the category ID through its backing ledger account ID. Use the signed month-to-date expense amount including same-date corrections, reversal lines and category fees. Income, pending proposals and transfers do not consume the limit. The current replica determines freshness.
4. Compute using integer IRR. For example, 100 toman sets a 1,000 IRR cap. At 799 IRR no warning appears. At 800 IRR the near-limit hint appears. At 1,000 IRR the limit is reached. At 1,001 IRR the report shows the one-rial excess even though whole percentage is still 100. Clamp the visual bar to 0–100. Negative net expense shows zero progress and increases remaining headroom. There is one status per category and no repeated notifications.
5. Edit a cap or explicitly confirm removal. Neither action modifies a posting. The same browser profile and origin can see updates across tabs. Concurrent writes to the same category use the last stored value.

## Storage, acceptance and rollback

The [budget module](../web/src/sync/budget.ts) stores one positive decimal IRR string per origin, owner, workspace and category in localStorage. Store no tokens, email, password, labels or transaction history. The data is not encrypted. Browser profile access can expose identifiers and caps. Normal sign-out retains them for the same owner. Clearing site data removes them. New profiles and other devices start with no limits. Storage failures report a local error while keeping the ledger usable.

Run the [budget tests](../web/tests/budget.test.ts) alongside [report cases](../web/tests/finance-report.test.ts) with npm test. Check overflow, scope isolation, zero spend, calendar transitions, corrected expenses and read/write failure. For UI acceptance save a cap in the [budget panel](../web/src/ui/MonthlyBudget.tsx), reopen the report, change the reporting period, return to month to date and remove the cap. No additional HTTP command should occur.

To roll back remove configured limits in the current UI if desired, then restore the previous bundle. Older builds ignore the dedicated budget keys. Do not clear the entire browser profile as a rollback step.
