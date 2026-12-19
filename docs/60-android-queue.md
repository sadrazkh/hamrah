# A09 · Android deferred cloud edits

| Field | Value |
|---|---|
| Stable ID and status | A09-QUEUE, implemented on Android |
| Owner | Android account · [delivery](../android/app/src/main/kotlin/hamrah/sync/DeferredEdits.kt), [session](../android/app/src/main/kotlin/hamrah/sync/CloudClient.kt), [review](../android/app/src/main/kotlin/hamrah/ui/account/EditCard.kt) |
| Dependencies | [A09](37-work-items.json), [protocol](08-sync.md), [Android account](51-android-connected.md), [foreground updates](54-android-sync.md), [ledger](56-ledger-clients.md), [schedule](58-android-schedule.md) |
| Acceptance | AC-034, AC-039, AC-043, AC-059 and AC-147 within the limits below |

## User outcome and scope

With a valid signed-in session and a previously synchronized workspace, the Android account screen offers a device queue when offline. This extends the earlier online-only behavior. “Pending edits” / «تغییرات در انتظار» shows the proposal separately. The task list, reports and balances continue to reflect the last confirmed replica. A confirmed proposal may be delivered on refresh, foreground reconnection or opted-in background sync. Opening the guest workspace never transfers guest records.

| Action | Offline behavior |
|---|---|
| Complete, reopen or reschedule | Queue the displayed occurrence and its observed version. Moves retain the original time zone and use the validated Gregorian date and optional time. |
| Trash a task | Require confirmation for the whole series. Capture both parent and calendar versions. |
| Restore a task | Require an unexpired item already loaded in memory. Loading the trash list requires connectivity. The server checks expiry and tombstone version again. |
| Create an account, record income or expense, transfer, correct or cancel | Queue the reviewed command with its original entity ID, integer rial values and review summary. Local balances do not change. |
| Change balance policy, import guest data, satisfy a balance warning | Require a connected review. A queued payment never implies approval of a later warning. |

The queue does not provide offline sign-in, offline discovery of deleted items, new cloud task creation or an optimistic ledger. An offline edit cannot depend on a pending account creation. Continue to use the independent guest workspace for local-only capture.

## Rules and state transitions

1. **Capture.** Validate the displayed scope and target under the same process mutex used for all account operations. Store the schema 1 command, operation ID, epoch, observed revision, target key and capture instant in the existing sealed Android storage under origin, user ID and workspace ID. Read task labels from the replica. Never copy deleted titles into the queue. Financial review summaries stay inside the sealed account file. The server processes the authorized plaintext command after delivery.
2. **Bound work.** Limit this client to 100 queued proposals per scope and one per parent task or financial entity. A second edit to the same target requires resolving the first. Keep a guest review, unresolved task intent or unresolved ledger intent exclusive. Block new immediate writes while the queue needs attention. Resolve at most eight waiting proposals per synchronization pass in capture order. Time is a scheduling hint only.
3. **Check freshness.** Fetch the latest replica before sending. A different epoch stops delivery. For occurrences check parent identity, parent version and occurrence version. For trash check both parent and calendar versions. For money require the reviewed workspace revision still to match, even if an unrelated write advanced it. The server remains authoritative for changes racing this check. A financial command must also be supported by the server.
4. **Send once.** Atomically replace the waiting record with the existing task or finance intent in one sealed write before push. Never send local queue metadata. A crash or failed reply after this transition only permits receipt lookup and a pull. Match the operation, epoch, accepted revision and target against the confirmed replica. Inconsistent receipts stay pending. A missing receipt produces an inspection item for deferred edits. Never replay it automatically, even if the device crashed before sending.
5. **Review.** An unsubmitted stale proposal or a definitive occurrence conflict may be reapplied only if the occurrence still exists, is editable and the requested change remains valid. Compare the proposal with the current title, date, time and state. “Apply my proposal to the current version” / «اعمال پیشنهاد روی نسخهٔ فعلی» refreshes again, compares the full displayed selection and allocates a fresh operation ID against that version. A second concurrent change invalidates the action. Immediate online occurrence conflicts use this same review. Money, trash, restore, epoch changes and uncertain outcomes require inspection and a fresh manual action if appropriate. Removing an item requires confirmation and only drops its local proposal.
6. **Warnings.** Pause delivery when the server requests explicit confirmation. Validate account, policy and observed revision using the [ledger flow](56-ledger-clients.md). Only a new user approval can create the warning-bearing command. A blocked expense never converts to an approval.
7. **Retention.** Logout and session loss clear the session and replica. Queued records and unresolved intents remain sealed until resolved or discarded under the same identity. A fresh snapshot cannot erase them. A different account, origin or workspace cannot inspect or dispatch them. Uninstalling or clearing app data can lose pending edits. Do not log payloads, summaries, titles or session material.

## Contract and examples

The existing [OpenAPI contract](20-openapi.json) covers capabilities, snapshot, changes, acknowledgements, push and receipt lookup. No new endpoint, server migration or guest database migration is required.

- An open occurrence at version 6 is moved offline from 2028-03-01 at 09:00 to 2028-03-02 without a time. Delivery uses version 6. The confirmed day changes after version 7 is pulled. Invalid dates and unchanged moves fail before enqueue.
- Another device changes the occurrence before delivery. No write is sent. If the owner selects reapply after comparing version 7, an intervening change to version 8 forces another review.
- A 3,200 IRR expense against an unknown opening balance remains unposted until the warning is accepted. A changed workspace revision, blocked policy or missing receipt never authorizes a second charge. An explicit discard leaves existing ledger records intact.

## Acceptance and evidence

| Case | Given and action | Observable result | Automated check |
|---|---|---|---|
| A09-Q1 | Restart offline, queue a duplicate, lose the push reply | One durable operation and one push. Recovery uses its receipt. | [CloudClientTest](../android/app/src/test/kotlin/hamrah/CloudClientTest.kt) |
| A09-Q2 | Switch owners, restore the server, or change a reviewed occurrence twice | No cross-account delivery. A changed selection needs new consent. | [CloudClientTest](../android/app/src/test/kotlin/hamrah/CloudClientTest.kt) |
| A09-Q3 | Queue a date-only move, trash and restore | Original versions reach the server. Deleted titles stay out of storage. | [CloudScheduleTest](../android/app/src/test/kotlin/hamrah/CloudScheduleTest.kt) |
| A09-Q4 | Queue an expense, trigger a warning, lose a blocked response or change the revision | Explicit acceptance or manual review. No silent retries. | [CloudFinanceTest](../android/app/src/test/kotlin/hamrah/CloudFinanceTest.kt) |

Run `./gradlew :app:testDebugUnitTest --tests 'hamrah.Cloud*Test'` from `android`. These cases use a simulated transport. Separately exercise force-stop, airplane mode, reconnection, real Android Keystore and opt-in background scheduling on the target device. The simulated tests do not establish device performance or live delivery.

## Delivery and rollback

Older caches with no deferred records start with an empty queue. Preserve the existing sealed file and the schema 1 intent readers on upgrade. Before a downgrade, resolve pending intents and drain or explicitly discard each queued proposal. Older builds cannot display these proposals. If delivery must pause, disable background sync and avoid opening the account screen until a compatible build is available. The limits above are client implementation choices. No server policy changes are required.
