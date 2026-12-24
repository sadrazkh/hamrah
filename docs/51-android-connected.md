# A09 · Connected Android client

| Field | Value |
|---|---|
| Status | Android implementation for the personal workspace |
| Owner | Android, [connection and transfer](../android/app/src/main/kotlin/hamrah/sync/CloudClient.kt), [guest selection](../android/app/src/main/kotlin/hamrah/sync/GuestSelection.kt) |
| Decisions | D-038, D-041, D-042, D-044 and D-047 |
| Dependencies | [Server sessions](42-connected.md), [guest import](48-guest-import.md), [shared manifest](49-client-transfer.md), [OpenAPI](20-openapi.json) |
| Acceptance | AC-145, AC-146 and the client portion of AC-147 |

## Scope

Users can work entirely offline in the existing guest workspace. The account screen can register by username, sign in, refresh cloud data, explicitly transfer or merge selected records, continue an interrupted transfer and sign out. A login downloads cloud data only. Local additions require a new explicit review. This delivery does not mirror edits, deletions or completion state between the two spaces. See [foreground refresh](54-android-sync.md), [ledger commands](56-ledger-clients.md), [task changes](58-android-schedule.md) and [local recovery](57-portable-backup.md). [Background refresh](65-android-protection.md) is optional. There is no automatic guest upload.

## Sessions and storage

- Configure a trusted HTTPS origin. [Transport](../android/app/src/main/kotlin/hamrah/sync/CloudIO.kt) rejects plain HTTP, redirects, embedded credentials, query strings, fragments and path prefixes. The manifest disables cleartext traffic. The operator must supply a trusted certificate and email service.
- Register with a [username and password](69-username.md), then request an Android session. Previously verified email accounts can sign in with their address.
- Each connected action reloads the durable state under one process-wide coroutine mutex. Network and disk operations run on the I/O dispatcher. The Android Keystore holds the AES key. An atomic file under the app's no-backup directory stores AES-GCM ciphertext with its per-write IV. Guest data remains in the original Room database. A storage failure stops the action. Never recreate the file to silently bypass an unreadable key or lose pending work.
- The active session stores the origin, account, installation, expiry and token pair. Verify account, session, installation, channel and workspace on renewal. An uncertain renewal follows the rule [below](#renewal-on-an-unstable-connection). A revoked or denied session clears the active session and replica. Logout attempts remote revocation, then clears both locally even if the request fails. An offline logout cannot guarantee server revocation.
- The server ends its times with `+00:00`. Read them with `serverTime`. `Instant.parse` accepts only `Z` before Java 12, and older Android versions ship that rule. JVM tests cannot show the difference. `tools/conformance/test_android_times.py` rejects new strict calls, and the [phone test](../android/app/src/androidTest/kotlin/hamrah/PhoneTest.kt) reads such a time on API 26 and 29 emulators.
- Outstanding queues and stable import aliases remain sealed across logout. Retrieve them only for the same HTTPS origin, owner and workspace. The manifest binds the guest space, destination, epoch, revision and ordered item digests. The server sees approved content. This design does not provide end-to-end encryption.

## Password, recovery code and devices

[Client calls](../android/app/src/main/kotlin/hamrah/sync/CloudSecurity.kt), [state](../android/app/src/main/kotlin/hamrah/composition/AccountSecurity.kt) and [panels](../android/app/src/main/kotlin/hamrah/ui/account/SecurityPanels.kt) follow the [server contract](69-username.md#password-change-and-recovery-code).

- The account screen has a "Password and devices" card. It asks the server once per session whether a code exists. A 404 hides password change and recovery but keeps the device list. A failed check offers a retry and is repeated when the connection returns.
- These actions keep their own messages and never use the shared account error handler. A wrong or locked password, a rate limit or a timeout leaves the session, replica and queued edits untouched. A 401 or 403 on a signed-in call still ends the session as before. Recovery sends no bearer and clears nothing.
- The offer to create a code appears after sign-up, and after each sign-in while no code exists. "Not now" stores a mark inside the sealed session, so it is not repeated until the next sign-in.
- Every password and code is entered or shown in a dialog with `FLAG_SECURE`. Typed values use plain composition state. The created code lives in process memory until the owner confirms that it was saved. Back and outside taps do not close it. It never reaches saved instance state, the sealed file or a log. Copying needs a tap and marks the clip as sensitive.
- After a lost reply the message says what may have happened: try the new password before repeating a change or recovery, and create another code after an unanswered request.
- The device list shows the last known use and marks this device. An older server sends only the sign-in time. This device is signed out with the existing button, which also clears its replica.

## Renewal on an unstable connection

Access tokens last about ten minutes, so an ordinary outage often meets a renewal. An outage must not sign the owner out. Before sending, [`rotate()`](../android/app/src/main/kotlin/hamrah/sync/CloudClient.kt) stores a random rotation ID beside the grant in the sealed file and keeps both until the outcome is known. The request carries the ID in `X-Rotation-Id`. The [server rule](26-security-design.md#repeating-a-lost-rotation) decides whether a repeat is safe.

| Outcome | Examples | Client action |
|---|---|---|
| Never reached the server | No network, DNS failure, refused connection, failed TLS handshake | Keep the session, grant and rotation ID. Report `network`. Retry later with the same ID. |
| Rejected | 401, 403, or a reply for another account, session, installation, channel or workspace | Erase the grant, session and replica. Require sign-in. Keep sealed edits for the same owner. |
| Unknown | Timeout or dropped reply after sending, 5xx, 429, redirect, unreadable reply | Same as the first row, with the specific error code. If the server already rotated, it answers the same ID with a fresh pair. |

The first and last rows share one action, so the client never has to guess whether a request arrived. A successful reply replaces the pair and removes the ID in one sealed write. If that write fails, nothing uses the new pair and the next attempt repeats the old ID. A process killed at any point leaves either the old pair with its ID or the new pair. If the ID cannot be stored, nothing is sent.

Foreground, background and hint callers share the connection mutex. A waiting caller rereads the sealed file and uses the pair that the first caller stored. The account screen keeps showing saved records with an offline or retry message. The sign-in form appears only after a rejection. The background job asks Android to retry. Deferred edits, unresolved operations and the cached replica are untouched.

A late repeat fails closed. After the server's window, after the new pair has been used, or on a server that predates this rule and already rotated, the repeated grant counts as reuse. The server revokes the session, the client erases it and the owner signs in again. Older servers ignore the header. A session left without a grant by an earlier app version also requires sign-in.

## Exchange and recovery

1. Download a schema-1 snapshot. Assemble pages in memory with one workspace, epoch and revision until the final cursor. Apply task, occurrence, entry and posting records for the account screen. Save this image separately from the guest tables. Expense totals use integer rials and omit reversed originals.
2. Pull complete batches from the last durable cursor. Require consecutive revisions. Persist each page and its cursor atomically before acknowledgment. An invalidated cursor requires a fresh snapshot. A changed epoch keeps the transfer queue and stops replay for review.
3. At the user's request, refresh the cloud state, check capabilities and read a consistent guest snapshot. Select open single-occurrence tasks and original purchases. Exclude completed tasks, unsupported records and corrected purchases. A wallet or category retains its alias across merges. A known zero opening uses the first selected business date for that wallet. An unknown opening remains unknown. Preserve the configured balance policies. No journal, draft or unrelated local field enters the request.
4. Send only the ordered preview manifest. The response is bound to the reviewed revision. Persist mappings, display labels and operation IDs with the preview. Require exactly one decision per item. Transfer to a fresh destination allows only creates. Merge can also skip items and link exact earlier matches. A payment must reference selected wallet and category dependencies.
5. [Submission](../android/app/src/main/kotlin/hamrah/sync/CloudTransfer.kt) verifies current local state against the manifest before approval and each new part. Persist the decision before requesting approval. Resume from authenticated status, recreate the same operation IDs and send at most 25 creates in one part. Cancellation discards staging only after the server confirms the outcome or the plan is already absent.
6. A final `409 guest.balance_review` stores the expense, wallet, warning and pending review token. Only explicit confirmation promotes it to the next final request. Another warning requires another confirmation. A blocked policy cannot be overridden. A refused, expired or changed plan never deletes the local purchase.
7. For example, after a lost final response, read import status first. A completed plan requires no reupload. Refresh the cloud replica, then resolve each created operation's receipt against its original ID, destination, epoch and applied revision. Only after these checks may the queue be removed. Failed reconciliation preserves the queued operation IDs.

## Online occurrence state

The [task action](../android/app/src/main/kotlin/hamrah/sync/CloudTasks.kt) marks one cloud occurrence done or reopens it. This action never updates a local guest task, even when both spaces contain identical IDs. Rows without an occurrence or supported state are read-only. A pending guest review blocks cloud edits. An unresolved task operation blocks another edit and guest preview.

1. Retain the occurrence version from each snapshot or delta envelope. Bind the displayed occurrence to the origin, account, workspace and epoch. Check the displayed row against the current replica under the same mutex used for imports.
2. Before network I/O persist the operation ID, epoch, occurrence ID, expected version and requested state in the sealed file. Send a single schema-1 `SetOccurrenceState` through `POST /v1/sync/push`. The command uses the occurrence ID, its displayed `baseVersion` and a UTC `changedAt`. State is `open` or `done`.
3. Validate the returned operation ID. Pull and acknowledge changes before showing success. The accepted receipt must match the epoch and occurrence, advance that version by one and have a revision already reached by the replica. The current occurrence must still match both the accepted version and requested state. A newer edit, deletion or epoch change requires another review. Conflicts pull the latest data without retrying the command.
4. On an uncertain response retain the pending marker across restart and logout, scoped to the original account and workspace. Refresh checks `GET /v1/sync/receipts/{operationId}` and pulls current data. A missing receipt is never treated as success. After checking current data, a user can make a new decision. Refresh never resends a push. A failed reconciliation keeps the marker until another refresh.

## Evidence and rollout

[Client tests](../android/app/src/test/kotlin/hamrah/CloudClientTest.kt) cover completion and reopening, stale occurrence conflicts, receipt recovery without resending, a lost final import reply, explicit balance confirmation after restart, a changed source, an epoch change, owner isolation, token rotation, offline and lost renewal replies, simultaneous callers, offline logout and origin restrictions using synthetic transport and Room. [Security cases](../android/app/src/test/kotlin/hamrah/AccountSecurityTest.kt) cover refused and unanswered password actions with a queued edit, one-time codes, an older server and an ended session. The [screen walk](../android/app/src/test/kotlin/hamrah/SecurityScreenTest.kt) opens every password, code, recovery and device panel in Persian and English and checks the secure windows, clipboard and saved state. [Manifest cases](../android/app/src/test/kotlin/hamrah/GuestTransferTest.kt) verify exact digests and deterministic part boundaries. Run the Android checks in [repository guidance](../AGENTS.md). Test Keystore operation, process death, unreliable connectivity, real email and memory use on target hardware before general rollout.

The [opt-in integration test](../android/app/src/test/kotlin/hamrah/LiveConnectionTest.kt) runs with a temporary HTTPS loopback service and an in-memory credential store. Set `HAMRAH_FIXTURE` to the active fixture directory. The first run registers a synthetic Android account, cancels a preview, approves a second one, handles a balance warning and recovers a deliberately lost final reply. It then completes a cloud occurrence, drops that reply too and recovers the change by receipt after reinstantiating the client. After the web client adds data to that same test account, a second run with `HAMRAH_VERIFY_WEB=1` checks that Android reads both task and expense pairs. Neither run exercises hardware-backed key storage.

No Room migration is required. Deploy compatible backend routes first, including Access migration `20261223222903_RefreshRetry`. An earlier app version reads the same file. It ignores a pending rotation ID, so a renewal that was still unanswered may require sign-in after a downgrade. Rollback must preserve the no-backup file, the Keystore alias and the guest database together. Avoid uninstalling the app to change versions. Verify pending receipts before initiating another import.
