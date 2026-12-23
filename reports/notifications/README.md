# Installed reminder observation sheets

This optional offline aid prepares the [D1.3 and F1.4 hardware checks](../../docs/95-domain-tasks.json). It records observable outcomes against D-066 and D-029. Both gates stay external until the operator reviews real devices. No hardware evidence is included. Only the CSV reader and its synthetic tests run locally. Neither this tool nor a browser fixture can establish notification delivery, app installation or real network access.

## Prepare a trial

Use one build, device and installed client per file. Keep a private run note with the build commit, model class, OS version, browser/version for PWA, installation mode, date, time zone, power restrictions, permission and app lock settings. Use a disposable guest or a synthetic staging workspace with no concurrent writers. Do not copy titles, balances, URLs, device IDs, credentials, screenshots or other personal data into these files. Save observations outside the checkout.

From the repository root in a UTF-8 shell, generate separate sheets. Keep an untouched copy. Validate by passing the filled filename as the last argument.

~~~sh
python reports/notifications/worksheet.py D1.3 android > ../tasks-android.csv
python reports/notifications/worksheet.py D1.3 pwa > ../tasks-pwa.csv
python reports/notifications/worksheet.py F1.4 android > ../payments-android.csv
python reports/notifications/worksheet.py F1.4 pwa > ../payments-pwa.csv
python reports/notifications/worksheet.py D1.3 android ../tasks-android.csv
python reports/notifications/worksheet.py F1.4 pwa ../payments-pwa.csv
~~~

Collect D1.3 first. F1.4 requires D1.3 acceptance. Use fresh synthetic items per independent trial and test both Persian and English. Ensure one active scope and no competing reminders except in the two-tab trial. Enable applicable alerts before the trigger. Keep the system clock synchronized and record instants in UTC. For the installed PWA distinguish a foreground prompt from a worker notification. A worker wake is best effort. Do not enable push to obtain a result.

## Scenarios

Read the [Android](../../docs/76-device-reminders.md) and [installed web](../../docs/75-web-reminders.md) delivery rules before collecting observations.

- **Connected tasks**. Check a default ten-minute reminder, idle or Doze delay and reboot. In the PWA, keep the account visible when due or reopen within the catch-up interval. Compare the old and new trigger after moving an occurrence. Complete a separate task, sign out, expire the grant and test a date-only task in separate trials. For suppressed signals record the original trigger or a planned control instant for a date-only task. Check Android permission denial, revocation, explicit opt-out and a locked device. On the PWA check only one visible notice across two tabs, a locked app and a fully closed page. For the closed trial observe through the entire catch-up window before reopening.
- **Payments**. Use [synthetic rent schedules](../../docs/86-cloud-dues.md) with an explicit Tehran alert time. Test cold launch by tapping a generic notification while the app process is absent, then repeat with the app resumed. For PWA cold launch keep the worker eligible with the page closed. Record a missed notification if the OS does not wake it. Test offline catch-up inside the valid window, background restrictions, revoked permissions and enabled app lock. For the connected PWA, first verify offline access and background sync eligibility. Repeat with the page closed through the window, and with permission denied but the unlocked page visible for foreground fallback. Android guest dues use manual review only. For that trial, open the due list manually without a trigger.
- **Ledger invariants**. At least once per scope, open from a delivered generic notification (manual review for Android guest), unlock normally and review before explicitly confirming exactly one synthetic payment. Follow [payment review](../../docs/81-payment-review.md). For the paid and cancelled controls, reconcile before the expected trigger, then reopen and verify no stale alert or new expense. In Android guest mode inspect the list at the planned control instant. A valid list should omit the settled or cancelled slot. Leave other independent trials unconfirmed as needed.

## CSV contract

Keep the first six generated columns unchanged. Every scenario must appear once in each locale. Store timestamps as text so spreadsheet software preserves the exact format. A generated sheet has no observed data.

| Column | Entry |
|---|---|
| scheduled_utc | Trigger or control instant such as 2026-12-23T12:30:00Z. Leave empty for manual_review. |
| observed_utc | First display instant in the same format. Leave empty for manual_review, silent and missed results. |
| result | generic for an OS notification, foreground for an unlocked in-app reminder, manual for Android guest review, silent for expected suppression, missed for absent expected delivery. Record crash or not_run with all other measurement cells blank if the attempt was interrupted or unavailable. |
| private_detail | yes if a system or locked surface revealed private details, otherwise no. A normal unlocked foreground label does not count. |
| duplicate | yes if repeated delivery occurred for one trigger, otherwise no. |
| before, after_open, after_sync | Payment trials only. Enter nonnegative counts of expense documents before delivery, after opening but before confirmation, and after reconciliation and reopening. Count documents, not postings. Use a manual inspection at the equivalent checkpoint when no alert arrived. |
| confirmed | Payment trials only. Enter yes for a single explicit payment, otherwise no. |

The JSON summary records measured delay in seconds. Android task delay beyond 30 minutes and PWA task or generic payment delay at or beyond 15 minutes are flagged. An overdue visible payment prompt can persist beyond that limit. The PWA closed payment case is best effort. A miss remains visible for review. Keep unsuccessful attempts and rerun separately.

- Exit 0 means the worksheet is internally consistent and no issue was detected. Human review of installation, device conditions, time windows and provenance remains required.
- Exit 1 preserves adverse observations, crashes, unrun trials and missing confirmation checks in the output.
- Exit 2 means malformed or incomplete input. Correct transcription errors without inventing results.

## Verification and rollback

Run `python -m unittest discover -s reports/notifications -v` from the root. Seven synthetic tests cover all four matrices, duplicate and missing rows, malformed inputs, private details, delivery windows, interrupted trials and ledger invariants. No deployment, database, app or permission changes. Delete the generated local sheets after review under the operator's retention policy. The kit can be removed independently.
