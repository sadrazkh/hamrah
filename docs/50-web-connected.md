# W09 · Connected web and PWA

| Field | Value |
|---|---|
| Status | Implemented for the personal workspace |
| Owner | Web · [account dialog](../web/src/ui/CloudAccount.tsx), [transport and persistence](../web/src/sync/cloud.ts) |
| Decisions | D-038, D-041, D-042, D-044 and D-047 |
| Dependencies | [Sessions and sync](42-connected.md), [guest import](48-guest-import.md), [client manifest](49-client-transfer.md), [OpenAPI](20-openapi.json) |
| Acceptance | AC-145, AC-146 and the web portion of AC-147 |

## User outcome and scope

The PWA starts in the existing guest workspace and stays usable offline. Opening the account dialog checks the browser session. Signing in downloads a separate replica. Users can inspect cloud tasks and active expenses, refresh on demand, preview selected guest records, approve a transfer or merge, resume an interrupted upload and sign out. Guest copies survive all of these actions.

The online cloud list supports completing and reopening a scheduled occurrence. Each visible occurrence has its own date and toggle. See [foreground refresh](55-web-sync.md), [ledger mutations](56-ledger-clients.md), [task changes](59-web-schedule.md) and [local recovery](57-portable-backup.md). This slice excludes background sync, automatic propagation of later guest changes, passkeys, private records, voice and Telegram. The guest timeline and cloud list remain distinct. A transfer is not a full backup.

## Rules and state transitions

1. Serve the web bundle and `/v1` on one HTTPS origin. A standalone static preview supports guest mode. [Username registration](69-username.md) does not require email delivery. A separate web login starts the session. Opening the account panel restores a session via `GET /auth/session`. A 401 returns to sign-in. Scope a replica by owner and workspace and bootstrap again if the device changes.
2. Requests use same-origin credentials, reject redirects and bypass HTTP caching. POST obtains a CSRF token from `GET /auth/csrf` and sends it in `X-CSRF-Token`. A 403 discards the in-memory token. The client MUST NOT write passwords, verification codes, cookies or CSRF tokens to IndexedDB. The service worker caches static assets only. The server can read approved content. Browser storage is accessible to the origin and local browser profile. This is not end-to-end encryption.
3. Before a connected action, check the current owner, session and workspace membership. Where available, Web Locks serialize actions and BroadcastChannel signals account changes to other tabs. [Automatic work does not interrupt typing](55-web-sync.md#typing-and-submitting-during-a-sync). A user action waits for a running sync and is not sent if the reviewed data changed. Successful sign-out revokes the browser session, closes the visible cloud view and removes known account replicas. A failed sign-out may leave a valid server session. Retry while connected. Pending jobs and aliases survive sign-out and are retrieved only for their original owner, workspace and guest space.
4. The separate `hamrah-connected` IndexedDB database contains `cloud`, `jobs` and `keys`. Bootstrap a schema-1 snapshot with constant workspace, epoch and revision across pages. Apply consecutive batches in order. Commit the entire replica and cursor in a single IndexedDB write before acknowledging that cursor. On an expired cursor or epoch change, retry once from a fresh snapshot. A failed ACK leaves the committed cursor available for the next refresh. An interrupted page never replaces the last committed replica.
5. Select at most 245 guest records, reserving room for two accounts and three expense categories within the 250-item limit. Guest income adds one income category. A selection that needs all six of these records can therefore hold 244 guest records. With 245 the preview stops before anything is sent. Offer open one-time tasks up to 240 characters and confirmed original expenses and income up to 500 characters. Income is sent as `RecordIncome` with an income category, never as an expense. Exclude corrections, completed tasks and legacy purchases without a timestamp matching the Tehran business date. New purchases preserve the draft capture timestamp separately from confirmation. Existing records may use confirmation time when the local day matches. A purchase whose day was named or changed in the [review](46-assistant.md) has no known hour. Send 12:00 of its business date in Tehran, like a connected draft. Amounts are decimal IRR strings throughout.
6. Preserve stable account and category IDs per destination and guest space. When the local opening amount is known, pin the opening day to the earliest selected purchase on that account at its first applicable preview. Include the opening amount, date and account policies in review. Preview sends IDs, kinds, versions and digests only. An empty destination can accept a transfer. Merge allows creating new records, linking matching duplicates and skipping records. Creating a purchase requires both its account and category. Unsupported mappings stay excluded.
7. Store reviewed operation IDs and approved decisions before posting approval. Read server status before resuming. Recheck the selection, destination, epoch, revision, review expiry and dependencies before sending each part of at most 25 creates. A `guest.balance_review` response presents the affected expense and reason. Only explicit confirmation attaches the returned proof to the final part. A lost final reply MUST trigger a status check before retransmission. Completion requires a refreshed replica and accepted receipts matching the operation, target, epoch and applied revision bound. Cancel removes the queue only after the server confirms cancellation or expiry.

## Online occurrence changes

The client enables a toggle when the server supports schema 1 and `SetOccurrenceState`. The dialog serializes actions, ignores double clicks and disables changes during a guest review. Under the account lock, verify the session and check the owner, workspace, device and pending job again. The checked state reflects the last pulled occurrence. The guest database MUST remain unchanged.

Send one command to `POST /v1/sync/push` with schema version 1, workspace ID and epoch. Use a fresh UUIDv7 operation ID, the occurrence ID as `entityId`, its exact string version as `baseVersion` and an explicit destination state. For example, completing occurrence version `"2"` sends a payload such as `{"state":"done","changedAt":"2026-12-17T11:00:00.000Z"}`. Reopening it after confirmation targets version `"3"` with `state` set to `"open"`. The timestamp comes from the current client clock, independent of the scheduled date. A recurring parent never substitutes for the selected occurrence.

On a lost reply, read the receipt by operation ID. Never resend the push automatically or enqueue it offline. Pull changes and ACK the replica before indicating success. Require an accepted outcome for the same operation, occurrence and epoch, the next entity version, an applied revision covering the receipt and matching pulled state. A conflict or epoch change triggers a refresh without replay. Report an unconfirmed change if the state has advanced or the target disappeared. An unresolved network failure or missing receipt hides the stale list until the next refresh or until the user reopens the account. Text typed in other forms survives this. A refused reschedule keeps its typed date.

## Password, recovery code and devices

[Requests](../web/src/sync/security.ts) and [panels](../web/src/ui/AccountSecurity.tsx) follow the [server contract](69-username.md#password-change-and-recovery-code).

- The signed-in dialog has a "Password and devices" section. It checks for a code when the dialog opens. A 404 hides password change and codes but keeps the device list. A failed check is repeated when the section opens or the connection returns.
- The panels explain 400, 404, 409, 422, 429 and missing answers themselves. Only a 401 or 403 on a signed-in route reaches the shared handler that clears the account. A 401 from recovery is a refused code, not an ended session.
- The offer to create a code appears after sign-up and after each sign-in while none exists. "Not now" keeps the session ID in `localStorage`, so the offer returns only with a new session.
- Passwords and codes exist only in component state. They never reach IndexedDB, web storage, the address or the service worker. While a new code is on screen, the close button and the first Escape do nothing. A browser can still force the dialog closed. The owner then creates another code.
- Recovery issues no session. On success the sign-in form keeps the username and asks for the new password. A server without the route replaces the form with a short notice.
- The device list shows the last known use, marks this browser and signs out another device after a second tap.

## Contract and examples

For a synthetic coffee purchase of 2,500,000 IRR and a task, preview lists a cash account, expense category, purchase and task. An unknown opening balance can require a second confirmation on the cloud destination. A network failure after commit leaves the job queued. Reopen the same account and select resume. A completed status skips the upload and checks receipts. A changed guest title or workspace revision blocks stale approval. Cancel the outstanding review and generate a new preview. A repeated import of unchanged records offers links instead of creating duplicates.

## Acceptance and evidence

| Case | Given | When | Then | Check |
|---|---|---|---|---|
| W09-W1 | Web cookie | Write, 403, account change | Renew CSRF and reject changed session | [Transport tests](../web/tests/cloud.test.ts) |
| W09-W2 | Guest records | Preview, cancel or expire | Filter unsupported records and retain local data | [Selection tests](../web/tests/cloud.test.ts) |
| W09-W3 | Unknown balance | Confirm, lose final reply, resume | Same operations, no duplicate chunk, four receipts | [Recovery tests](../web/tests/cloud.test.ts) |
| W09-W4 | Existing replica | Gap, failed ACK, stale cursor, logout | Reject gap, preserve cursor and rebootstrap | [Replica tests](../web/tests/cloud.test.ts) |
| W09-W5 | Scheduled cloud task | Complete, lose the reply, reopen | Verify receipt and pull, then use the newer base version without modifying the guest | [Occurrence tests](../web/tests/cloud.test.ts) |
| W09-W6 | Concurrent update or guest review | Attempt a stale or blocked change | Refresh after conflict, never replay, prevent writes during review | [Conflict tests](../web/tests/cloud.test.ts) |
| W09-W7 | Password, code and devices | Create, replace, change, recover, refuse, lose an answer, use an older server | Keep the session on refusal, show a code once, store no secret, hide missing routes | [Unit](../web/tests/account-security.test.ts), [browser](../web/e2e/account-security.spec.ts) |

Run `npm test`, `npm run build` and `npm run test:e2e` in `web`. The build includes TypeScript checks. The simulated transport tests above do not establish production delivery, real mailbox connectivity or device performance.

## Delivery and rollback

Deploy the server contract before the bundle. Keep API routes outside SPA fallback and static caches. Observe status codes, trace IDs and retry counts without recording credentials, payloads, proofs or cursors. To roll back, serve the previous guest bundle on the same origin. Preserve both IndexedDB databases. Re-enable the compatible client to resume outstanding imports. No destructive guest migration is needed. Production domain and email delivery are operator decisions. See the [user guide](../web/README.md).
