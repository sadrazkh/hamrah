# D1 · Foreground reminders in the web account

Status · Browser and installed PWA while the cloud dialog is visible. This increment consumes the [planning projections](44-planning.md). It requires no new route, server migration, notification permission, push subscription or service worker event. It does not notify closed, hidden or locked surfaces.

## Delivery rules

1. Use the authorized replica for the current workspace and device. Check membership and the absolute session deadline when available. Disconnected views additionally require the [offline grant](61-web-queue.md) deadline supplied by the account dialog. A disconnected view is only as current as the last successful pull.
2. Read scheduled in-app reminders and join each to its open occurrence and open task. Ignore cancelled or deleted records, completed items, reminders without an explicit time offset and missing targets. Use the server trigger instant as supplied. Never subtract a second offset or derive recurring dates from the device calendar.
3. [DueReminders](../web/src/ui/DueReminders.tsx) checks the page visibility and [screen gate](64-browser-protection.md), on mount, timer and visibility changes. Catch up only when the trigger was less than 15 minutes ago. This is a proposed UI default. Reschedule at the earliest future trigger, current reminder expiry, access deadline or one minute, whichever comes first. Browser scheduling and system clock changes can affect timing.
4. Render the task title, civil time and zone inside the current dialog. Dismissal only removes the displayed message. It does not complete the task or consume a persistent server event. Refreshing a replica drops notices for cancelled reminders. A changed version creates a distinct notice.
5. [Arbitrate](../web/src/planning/reminders.ts) overlapping tabs in one IndexedDB read/write transaction per due reminder. Keys are digests of the owner, workspace, epoch, reminder ID, version and trigger time. Store only the digest and expiry, never a title or session token. Sweep expired entries on the next claim attempt. Without available storage, suppression is in memory only. Browser profile clearing can cause repeat display. Closing a tab between claiming and rendering can suppress that notice. No exact delivery guarantee is implied.

## Verification and rollback

Run `node --import tsx --test tests/due-reminders.test.ts` from the web directory. The [four tests](../web/tests/due-reminders.test.ts) consume the [shared schedule](../tests/fixtures/cloud/planner.json), check time boundaries, authorization expiry, stale records and competing claims using simulated IndexedDB.

In a browser, schedule a synthetic reminder in two tabs sharing the same account. Verify a single visible notice and a local-only dismissal. Repeat with the dialog hidden and then return within the catch-up interval. Lock the app before the next trigger. Verify no private reminder on the locked surface. Check both locales on an installed PWA and compare against an actual phone before claiming device delivery.

Rollback by removing the panel. Its claim database is disposable. Keep all task, reminder, queue and session stores intact.

## F1.3 · Payment reminders and review

Payment reminders use the [due eligibility contract](86-cloud-dues.md#f11-payment-reminder-eligibility). The user can set an explicit Tehran clock time for all payment slots in the current guest space or connected workspace. The time and notification choice stay in the local browser profile. A day-only slot remains in its existing review list. In a visible unlocked view, the payment panel recomputes when the open slots, document visibility or app gate change. It also checks at the next trigger. An open slot whose selected time already passed still produces an in-app review prompt on return. Paid and cancelled slots are absent from this check. Opening the prompt never chooses an account, changes a slot or writes an expense.

System notifications are a separate opt-in and require browser permission and an active service worker. They contain a generic review message with no title, amount, account, date or record identifier. An enabled app lock pauses system notification delivery, including on worker wake. Denial or lack of support leaves the in-app prompt available. Clicking a notification returns to the app for review. Each current scope uses its own settings. The connected worker additionally requires a matching unexpired offline grant, opt-in background sync, a valid local replica and permission to review due payments. It uses only the saved replica. The worker does not send an outbox command or refresh data for these notifications, so it can miss a newly added slot or see a cancellation late.

The worker checks on the payment periodic wake event if registration succeeds. Browser scheduling is best effort. A closed page can miss the exclusive 15-minute catch-up window entirely. The open view also checks in that window. Both paths use one IndexedDB claim store with only a digest and its expiry, and one notification tag prevents stacked active notices. Changing the alert time changes its trigger identity. Opting out closes this browser's active payment notification. No push subscription or service configuration is required.

Run `npm test`, `npm run build` and `npm run test:e2e` from the web directory. The [unit cases](../web/tests/payment-alerts.test.ts) exercise shared slot eligibility vectors, overlapping claims and lock suppression. The [browser cases](../web/e2e/payment-alerts.spec.ts) use a synthetic service worker wake and intercept the OS notification API. They check permission refusal, one generic delivery request, foreground catch-up and no ledger changes. Real installed PWA delivery stays in F1.4.

For rollback, disable payment system notifications or remove the payment-specific worker handler and its registration. Keep the foreground due review and all ledger, schedule and queue stores.
