# O01 and Q02 · Portable encrypted guest backup

**Status** · Manual file export and confirmed restore on Android and web. Independent of account login and the cloud replica. [Security design](26-security-design.md) and [guest workspace boundaries](08-sync.md) apply. This is a partial recovery milestone.

## User contract

- Export from guest account settings on Android or History on web. A separate password and its repeat must match. Store the file and password safely. Neither support nor account recovery can reconstruct the password. Web uses the browser download location. Android uses the system document picker. A chosen third-party destination has its own retention policy.
- Include the guest space ID, wallet policies, saved one-time tasks including completion state, expenses and all correction pairs. Exclude [payment schedules](81-payment-review.md), assistant style, unconfirmed draft content, unsaved edits, operation receipts, sync cursors, transfer queues, local session keys and cloud records. A backup does not migrate a pending cloud operation. Finish reconciliation on the original device before starting a new transfer.
- Restore uses a fresh guest destination. Decrypt and validate before showing the timestamp, original purchase count and task count. Require a second action before writing. Recheck destination emptiness inside the transaction. Existing drafts, saved records or account configuration block restoration. No automatic upload, merge, overwrite or deletion. Retain the original installation and file until the restored data is checked.
- The current export is a point-in-time snapshot. For automatic destinations and screen locks see [Android](65-android-protection.md) and [web](64-browser-protection.md). Password recovery, cloud recovery and automatic rotation remain separate work. The file protects exported content. This does not encrypt the live guest database.

## File contract

The extension is `.hmrb`. Reject files above 8 MiB or with an unknown header. Do not select algorithms, iteration counts or allocation sizes from untrusted input. Generate independent random salt and IV for each export.

| Byte range | Contents |
|---|---|
| 0–4 | ASCII `HMRB1` for the original snapshot, `HMRB2` for guest writing, or `HMRB3` for guest routines with optional writing |
| 5–20 | 16-byte salt |
| 21–32 | 12-byte IV |
| 33–end | AES-256-GCM ciphertext followed by its 16-byte tag. Authenticate the first 33 bytes as additional data. |

Use the exact UTF-8 password without normalization. The UI requires at least 12 UTF-16 code units after trimming and at most 256 before trimming. Never save or log the password. Derive a 256-bit file key with PBKDF2-HMAC-SHA256 at 600,000 iterations. Use the platform implementations in [Android JCA](https://developer.android.com/reference/javax/crypto/SecretKeyFactory) and [Web Crypto](https://developer.mozilla.org/en-US/docs/Web/API/AesGcmParams). The work factor follows the [OWASP PBKDF2 guidance](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html#pbkdf2). Benchmark memory, derivation and picker behavior on the target device before production.

The authenticated plaintext is UTF-8 JSON with `id`, `savedAt`, `accounts`, `tasks` and `entries`. The [web validator](../web/src/storage/backup.ts) and [Room adapter](../android/app/src/main/kotlin/hamrah/backup/GuestBackup.kt) implement the format. Limit tasks plus entries to 10,000. Use UUIDv4/v7 identifiers and UTC timestamps. Use decimal strings for whole IRR within positive signed 64-bit range. Wallet and bank openings are unknown or zero. Preserve the Tehran business date, optional captured time and original task IDs. A legacy missing capture timestamp can use the confirmation time for cloud transfer only on the same business day.

Each original purchase starts its own chain at version one. Require exactly one reversal and one replacement per corrected parent, consecutive versions, identical origin, title, wallet, category and business date, and an exact reversal amount. Derive both postings from the checked entry. Build one local occurrence per task. Store all rows and guest identity in one Room or IndexedDB transaction. Abort on any error. Never copy raw database files.

Version 2 adds the validated `writings` collection described in [guest notes and journal](99-web-private-writing.md). An archive that contains writing requires a reader that supports version 2. Version 1 archives remain readable.

Version 3 adds guest routines. It preserves habit IDs, start dates, hidden state and completed dates. Export checkpoints a running focus timer as paused at the snapshot time, so restoring the file on another device does not count the time between export and restore. Older readers reject version 3. Current readers still accept versions 1 and 2.

## Verification and rollback

- [Web unit tests](../web/tests/backup.test.ts), [offline browser test](../web/e2e/backup.spec.ts) and [Android tests](../android/app/src/test/kotlin/hamrah/GuestBackupTest.kt) cover tampering, invalid credentials, malformed correction chains, nonempty destinations and reopening.
- The [connected runner](../deploy/verify-connected.sh) writes a synthetic web file, restores in Android using a Persian password, corrects 2,500,000 IRR to 2,500,001 IRR, exports with a new salt and IV, then verifies [web interoperability](../web/live/backup.ts). Both directions passed locally under Robolectric and Node Web Crypto. The browser test also exercises a separate clean profile. Actual Android file-provider behavior is pending.
- The version 3 exchange verifies a hidden habit, check-in dates separated by a missed day and a paused focus checkpoint in both directions. The original archive formats remain covered by the local backup suites.
- Guest writing and routines use Android Room schema 4 and the existing IndexedDB guest record. There is no server dependency. Rollback may hide the editors while keeping all three archive versions readable and retaining previously downloaded files and installed data.
