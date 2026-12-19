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

This slice excludes background sync, general editing in the cloud replica, automatic propagation of later guest changes, password recovery, passkeys, private records, voice and Telegram. The guest timeline and cloud list remain distinct. A transfer is not a full backup.

## Rules and state transitions

1. Serve the web bundle and `/v1` on one HTTPS origin. A standalone static preview supports guest mode. Registration requests an email verification code, completes registration and then performs a web login. The server needs a mail delivery provider. Opening the account panel restores a session via `GET /auth/session`. A 401 returns to sign-in. Scope a replica by owner and workspace and bootstrap again if the device changes.
2. Requests use same-origin credentials, reject redirects and bypass HTTP caching. POST obtains a CSRF token from `GET /auth/csrf` and sends it in `X-CSRF-Token`. A 403 discards the in-memory token. The client MUST NOT write passwords, verification codes, cookies or CSRF tokens to IndexedDB. The service worker caches static assets only. The server can read approved content. Browser storage is accessible to the origin and local browser profile. This is not end-to-end encryption.
3. Before a connected action, check the current owner, session and workspace membership. Where available, Web Locks serialize actions and BroadcastChannel signals account changes to other tabs. Successful sign-out revokes the browser session, closes the visible cloud view and removes known account replicas. A failed sign-out may leave a valid server session. Retry while connected. Pending jobs and aliases survive sign-out and are retrieved only for their original owner, workspace and guest space.
4. The separate `hamrah-connected` IndexedDB database contains `cloud`, `jobs` and `keys`. Bootstrap a schema-1 snapshot with constant workspace, epoch and revision across pages. Apply consecutive batches in order. Commit the entire replica and cursor in a single IndexedDB write before acknowledging that cursor. On an expired cursor or epoch change, retry once from a fresh snapshot. A failed ACK leaves the committed cursor available for the next refresh. An interrupted page never replaces the last committed replica.
5. Select at most 245 guest records, reserving room for two accounts and three categories within the 250-item limit. Offer open one-time tasks up to 240 characters and confirmed original expenses up to 500 characters. Exclude corrections, completed tasks and legacy purchases without a timestamp matching the Tehran business date. New purchases preserve the draft capture timestamp separately from confirmation. Existing records may use confirmation time when the local day matches. Never invent a purchase time. Amounts are decimal IRR strings throughout.
6. Preserve stable account and category IDs per destination and guest space. When the local opening amount is known, pin the opening day to the earliest selected purchase on that account at its first applicable preview. Include the opening amount, date and account policies in review. Preview sends IDs, kinds, versions and digests only. An empty destination can accept a transfer. Merge allows creating new records, linking matching duplicates and skipping records. Creating a purchase requires both its account and category. Unsupported mappings stay excluded.
7. Store reviewed operation IDs and approved decisions before posting approval. Read server status before resuming. Recheck the selection, destination, epoch, revision, review expiry and dependencies before sending each part of at most 25 creates. A `guest.balance_review` response presents the affected expense and reason. Only explicit confirmation attaches the returned proof to the final part. A lost final reply MUST trigger a status check before retransmission. Completion requires a refreshed replica and accepted receipts matching the operation, target, epoch and applied revision bound. Cancel removes the queue only after the server confirms cancellation or expiry.

## Contract and examples

For a synthetic coffee purchase of 2,500,000 IRR and a task, preview lists a cash account, expense category, purchase and task. An unknown opening balance can require a second confirmation on the cloud destination. A network failure after commit leaves the job queued. Reopen the same account and select resume. A completed status skips the upload and checks receipts. A changed guest title or workspace revision blocks stale approval. Cancel the outstanding review and generate a new preview. A repeated import of unchanged records offers links instead of creating duplicates.

## Acceptance and evidence

| Case | Given | When | Then | Check |
|---|---|---|---|---|
| W09-W1 | Web cookie | Write, 403, account change | Renew CSRF and reject changed session | [Transport tests](../web/tests/cloud.test.ts) |
| W09-W2 | Guest records | Preview, cancel or expire | Filter unsupported records and retain local data | [Selection tests](../web/tests/cloud.test.ts) |
| W09-W3 | Unknown balance | Confirm, lose final reply, resume | Same operations, no duplicate chunk, four receipts | [Recovery tests](../web/tests/cloud.test.ts) |
| W09-W4 | Existing replica | Gap, failed ACK, stale cursor, logout | Reject gap, preserve cursor and rebootstrap | [Replica tests](../web/tests/cloud.test.ts) |

Run `npm test`, `npm run build` and `npm run test:e2e` in `web`. The build includes TypeScript checks. The simulated transport tests above do not establish production delivery, real mailbox connectivity or device performance.

## Delivery and rollback

Deploy the server contract before the bundle. Keep API routes outside SPA fallback and static caches. Observe status codes, trace IDs and retry counts without recording credentials, payloads, proofs or cursors. To roll back, serve the previous guest bundle on the same origin. Preserve both IndexedDB databases. Re-enable the compatible client to resume outstanding imports. No destructive guest migration is needed. Production domain and email delivery are operator decisions. See the [user guide](../web/README.md).
