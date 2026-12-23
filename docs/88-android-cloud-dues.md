# F1 and F2 · Android connected payments

D-029. [Server contract](43-finance.md). The connected finance panel has its own payment schedules. Existing [local plans](80-android-dues.md) stay in the guest database. There is no migration or implicit merging of those plans.

## Review and dispatch

- The connected payment panel lists open due slots ordered by due day. Dates use the Gregorian calendar. Due and overdue dates use the Tehran civil day. The count excludes paid and cancelled slots. These are in-app reminders. No automatic charge or background notification is issued.
- The [editor](../android/app/src/main/kotlin/hamrah/ui/account/CloudDues.kt) accepts an outgoing check or 1–120 rent or installment payments, a title, an amount per occurrence in whole toman and a first date. The [repeat calendar](81-payment-review.md), last-day and skip policies reuse guest date generation. The form starts with Persian when the interface is Persian. Review all dates in the chosen calendar before submitting ScheduleDues. The command names the calendar only for a recurring Persian plan. An accepted schedule alone never posts an expense.
- For one open occurrence, select an existing wallet and expense category. Review the amount, scheduled date and the actual recording day. Submit SettleDue only after payment. A balance warning is separate and must refer to the current account, policy, amount, open slot and replica revision. The original timestamp is retained through that review. CancelDue requires confirmation and only closes the selected slot.
- The [commands](../android/app/src/main/kotlin/hamrah/sync/CloudDues.kt) use new operation identities. The schedule entity is its first occurrence. Payment and cancellation use the open slot ID and its current version. Deferred sends are disabled. The server owns the transaction. Losing a response leaves the existing finance marker awaiting receipt lookup. Never resubmit automatically.
- Projection 6 triggers a fresh snapshot after upgrade so clients that previously ignored due_slot recover all slots. Receipt acceptance requires the expected operation, identity, epoch, revision and refreshed results. A settled slot links to a separate expense ID in the receipt. Stale competing changes require re-review. Ledger corrections use the ordinary finance flow.
- Test CloudDueTest and the Android suite. With synthetic records schedule three rent payments from January 31, inspect the next dates from web, settle one with warning review and cancel another. Verify that only one expense appears after refresh. Repeat with interrupted delivery. Device behavior requires separate verification.
- Roll back by hiding the panel while retaining projection and receipt resolution. Preserve pending intents until reconciled. No Android Room migration is required.

## F2.3 · Reviewed changes

For a single open slot, show the original date when available and require a strictly later Gregorian day through 2200-12-31. Review the current and proposed date before sending DeferDue. Continue showing open slots after deferral. Payment and single cancellation use the current slot version.

Offer a separate future cancellation only for multiple open occurrences. Include the selected occurrence and all later open numbers in that plan, even when a deferred date sorts after a later number. Show the complete list before confirmation. Send the reviewed number/version pairs with explicit future scope. Never infer scope from date order, pagination or the due count.

A changed revision invalidates the displayed review. Require evidence for each returned cancellation against its reviewed version. A recovered deferral already superseded by another revision yields a conflict for inspection without replay. Withhold the new commands to roll back while preserving receipt recovery and existing dates.
