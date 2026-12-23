# F1 and F2 · Guest payment schedules on web and PWA

Scope · Local outgoing obligations under D-029. Open the schedule section in the guest timeline. Its summary counts today's and overdue unpaid dates in Tehran. This is an in-app reminder, with no background notification, bank connection, account debit or automatic posting.

## Dates and amounts

The [planner](../web/src/finance/dues.ts) takes a title, an explicit amount per payment in whole IRR, a Gregorian ISO first date (1900–2200), a plan type and a [repeat calendar](81-payment-review.md). The [form](../web/src/ui/Dues.tsx) defaults to tomans and converts Persian or Latin digits without floating-point currency. An outgoing check has one payment. Monthly installments and rent have 1–120 payments. Monthly plans repeat in Persian or Gregorian months. The form starts with Persian when the interface is Persian and Gregorian otherwise. The choice only generates dates and is not saved. [Persian months](../web/src/finance/persian.ts) use the shared leap rule, not the browser calendar. For absent days choose the last day of the month (default) or skip that month. The original anchor remains fixed. Skipped months do not consume a payment. Before saving, the preview shows the total and the generated dates in the chosen calendar. A plan longer than 13 dates shows the first 12 and the last. Dates beyond 2200 are rejected.

## State transitions

- Schedule stores sorted pending slots under the existing IndexedDB guest space. UUIDv7 identities distinguish plans and dates. A slot serves as a pending payment draft, independent of the assistant draft. Neither the schedule nor the arrival of a date creates postings.
- Review a slot, including future dates for early settlement. Verify the amount, actual payment day (today in Tehran), account and balance policy. Explicit confirmation records the purchase under Other. The browser does not send money. A blocked account cannot be overridden. A warning needs explicit acceptance. A changed guest version or day invalidates review.
- The [guest command handler](../web/src/storage/local.ts) rechecks state inside one read-write transaction. It consumes the slot identity, writes the purchase and balanced postings, removes the pending slot and saves the command receipt. Replaying a receipt has no new effect. Other retries against the same slot fail as stale. Normal expense corrections remain available. Distinct manually created plans are independent, even when their terms match.
- Cancel one date or all unpaid dates for that plan after review. Posted purchases remain in history. Cancellations do not reschedule siblings.
- No database upgrade, service endpoint or cloud sync for schedules. Portable [version 4](57-portable-backup.md) includes open, cancelled and paid slots. Guest transfer excludes schedules. A restore cannot overwrite pending dates. Confirmed purchases use ordinary backup and transfer eligibility. Clearing site data loses the local schedule. Hide the editor for rollback and preserve the optional dues and closedDues fields. Previous builds cannot display pending dates.

## Verification

Run the web unit tests, production build and Playwright suite. [Calendar cases](../web/tests/monthly-dues.test.ts) replay the shared [date fixture](../tests/fixtures/monthly-dues.json). [Unit cases](../web/tests/dues.test.ts) exercise date boundaries, warning gates, interrupted posting, retry, independent draft retention, cancellation and backup protection. The [browser case](../web/e2e/dues.spec.ts) covers offline creation and settlement across reload at narrow width, and the Persian default with its preview. Installed-PWA and device validation remain separate.
