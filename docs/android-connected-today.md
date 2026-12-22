# D3.2 · Android connected Today

The connected account dashboard offers **Cloud Today summary** when the current assistant profile permits the overview. Open the panel to load it. The [local overview](78-assistant.md) stays independent. Hiding the cloud overview dismisses the transient presentation and leaves all tasks, drafts, preferences and ledger records in place.

## Scope and reads

- Use the existing authenticated [registered reads](47-reads.md) transport. Select the civil day in Asia/Tehran, independent of the handset zone. Refresh the day boundary on resume and at Tehran midnight. Validate the server asOf instant against that civil day on every page.
- Bind the presentation to the origin, signed-in owner, login session, workspace, epoch, committed revision and day. Recheck the sealed session before each page. Release the client lock between pages so a pending sign-out or refresh can run. Discard changed snapshots, cursor loops, malformed responses and denied sessions. A new revision restarts with a fresh first page.
- Send Today with money enabled and walk its task continuation. Count open occurrence IDs once. Use one consistent copy of the complete duePayments collection and expenses across pages. Sum outstanding whole rials by installment ID, independently of spending. No payment is generated.
- Send ReviewMoney for yesterday through today, ending exclusively at tomorrow. Validate each continuation and keep its repeated netExpense exactly once. Never infer net spending from principal amounts, posting descriptions or the timestamp of a correction. The UI shows tomans for exact multiples of ten and rials otherwise.
- Count all earlier open, dated occurrences in the matching committed replica. Exclude completed, undated and future items. Discover ready and incomplete drafts independently from live replicated draft items. Pending writes are labeled separately. The projection contains only dates, counts, amounts and flags. No journal text, draft text, task titles, account names or receipt bodies are displayed.

## Availability and verification

Until every required page is validated, the screen shows loading or unavailable, never a partial sum as a completed result. While the panel remains mounted, a transient failure or offline transition can show the last complete result for the same key with a stale warning. No summary is written to persistent storage. Sign-out, a different login, a changed revision or epoch, an expired day, or a hidden overview prevents reuse. Refresh the account before retrying an out-of-date read. Reopening or reloading the panel starts fresh.

Run Android Gradle tasks :app:testDebugUnitTest, :app:assembleDebug and :app:lintDebug. ConnectedTodayTest consumes the [shared example](../tests/fixtures/today_summary.json) from the app module test working directory. It exercises the Tehran midnight boundary, distinct overdue rows, exact corrected totals above JavaScript integer precision, repeated page totals, interruption, stale cursors and identity changes. TodaySummaryPreviewTest covers localized rendering and unavailable values.

Check narrow-screen layout, system clock changes, connection loss and session replacement on a test device separately. Roll back by removing the ConnectedToday dashboard item. The summary adds no new query, database migration, permission, persistent cache or sync acknowledgment.
