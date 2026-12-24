# O01 and Q02 · Portable encrypted guest backup

**Status** · Manual file export and confirmed restore on Android and web. Independent of account login and the cloud replica. [Security design](26-security-design.md) and [guest workspace boundaries](08-sync.md) apply. This is a partial recovery milestone.

## User contract

- Export from guest account settings on Android or History on web. A separate password and its repeat must match. Store the file and password safely. Neither support nor account recovery can reconstruct the password. Web uses the browser download location. Android uses the system document picker. A chosen third-party destination has its own retention policy.
- Include the guest space ID, wallet policies, saved one-time tasks including completion state, expenses, income, all correction and deletion steps and [guest payment schedules](81-payment-review.md). Exclude assistant style, unconfirmed draft content, unsaved edits, operation receipts, sync cursors, transfer queues, local session keys and cloud records. A backup does not migrate a pending cloud operation. Finish reconciliation on the original device before starting a new transfer.
- Restore uses a fresh guest destination. Decrypt and validate before showing the timestamp and the counts of current purchases, income and tasks. A corrected record counts once and a deleted one not at all. Require a second action before writing. Recheck destination emptiness inside the transaction. Existing drafts, saved records or account configuration block a plain restoration. A client may then offer to replace the whole guest space after a second confirmation, as [Android does](android-offline-editing.md#replace-or-erase-the-guest-data). No automatic upload, merge, overwrite or deletion. Retain the original installation and file until the restored data is checked.
- The current export is a point-in-time snapshot. For automatic destinations and screen locks see [Android](65-android-protection.md) and [web](64-browser-protection.md). Password recovery, cloud recovery and automatic rotation remain separate work. The file protects exported content. This does not encrypt the live guest database.

Guest projects, task membership and local manual progress use [version 5](project-backup.md). Cloud projects and Finance-backed progress stay in the connected replica.

## File contract

The extension is `.hmrb`. Reject files above 8 MiB or with an unknown header. Do not select algorithms, iteration counts or allocation sizes from untrusted input. Generate independent random salt and IV for each export.

| Byte range | Contents |
|---|---|
| 0–4 | ASCII `HMRB1` for the original snapshot, `HMRB2` for guest writing, `HMRB3` for guest routines with optional writing, `HMRB4` for payment schedules with optional routines and writing, `HMRB5` for local projects with optional earlier collections, `HMRB6` for income with any of these collections, or `HMRB7` for corrected fields or deleted records with any of these collections |
| 5–20 | 16-byte salt |
| 21–32 | 12-byte IV |
| 33–end | AES-256-GCM ciphertext followed by its 16-byte tag. Authenticate the first 33 bytes as additional data. |

Use the exact UTF-8 password without normalization. The UI requires at least 12 UTF-16 code units after trimming and at most 256 before trimming. Never save or log the password. Derive a 256-bit file key with PBKDF2-HMAC-SHA256 at 600,000 iterations. Use the platform implementations in [Android JCA](https://developer.android.com/reference/javax/crypto/SecretKeyFactory) and [Web Crypto](https://developer.mozilla.org/en-US/docs/Web/API/AesGcmParams). The work factor follows the [OWASP PBKDF2 guidance](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html#pbkdf2). Benchmark memory, derivation and picker behavior on the target device before production.

The authenticated plaintext is UTF-8 JSON with `id`, `savedAt`, `accounts`, `tasks` and `entries`. The [web validator](../web/src/storage/backup.ts) and [Room adapter](../android/app/src/main/kotlin/hamrah/backup/GuestBackup.kt) implement the format. Limit tasks plus entries to 10,000. Use UUIDv4/v7 identifiers and UTC timestamps. Use decimal strings for whole IRR within positive signed 64-bit range. Wallet and bank openings are unknown or zero. Preserve the Tehran business date, optional captured time and original task IDs. A legacy missing capture timestamp can use the confirmation time for cloud transfer only on the same business day.

Each original purchase starts its own chain at version one. Require exactly one reversal and one replacement per corrected parent, consecutive versions, an identical origin and type, a replacement or a [deletion](#deleted-records), and a reversal that repeats the title, wallet, category, business date and amount of its parent. The replacement repeats these fields too, except for the amount and for the fields that [version 7](#version-7--corrected-fields) allows. Derive both postings from the checked entry. Build one local occurrence per task. Store all rows and guest identity in one Room or IndexedDB transaction. Abort on any error. Never copy raw database files.

Version 2 adds the validated `writings` collection described in [guest notes and journal](99-web-private-writing.md). An archive that contains writing requires a reader that supports version 2. Version 1 archives remain readable.

Version 3 adds guest routines. It preserves habit IDs, start dates, hidden state and completed dates. Export checkpoints a running focus timer as paused at the snapshot time, so restoring the file on another device does not count the time between export and restore. Older readers reject version 3. Current readers still accept versions 1 and 2.

## Version 4 · Guest payment plans (F2.1)

Use the lowest compatible header. Version 4 requires a nonempty `dues` array of at most 10,000 rows. Earlier versions reject that field. Unknown headers fail before key derivation. Both manual and scheduled exports use the same snapshot. Restoring does not enable notifications or cloud transfer.

Each slot carries a unique `id`, shared `planId`, `type` (installment, check, rent), nonblank `title` up to 100 UTF-16 units, positive decimal string `irr`, Gregorian `day` (1900–2200), one-based integer `number`, integer `count` up to 120 (one for checks), and `state` (open, cancelled or paid). Plan IDs and slot IDs use the same UUID namespace as other records. Slots in one plan agree on title, amount, kind and count. Dates strictly increase with unique slot numbers. Gaps are allowed because older builds discarded cancellations and web settlements. Dates are explicit, so the file has no calendar field and a plan with Persian months uses the same version. See the [repeat calendar](81-payment-review.md) rules. Never recreate missing slots or infer links from titles or amounts.

Only paid slots require and permit `paymentId`. Each references a distinct original purchase in category other with the exact title and original amount. Corrections change the effective amount while preserving the original link. A replacement, reversal, missing purchase or reused purchase fails validation. Closed slots stay out of reminders and cannot be settled again. Cancellation now retains a hidden record on both clients. Android Room 5 adds a default-false cancellation flag by automatic migration. Web keeps closed records separately in the guest space and assigns new purchases a distinct ID. Older archives retain their original scope.

## Version 6 · Guest income

Use this header only when at least one entry is an income. Reject an income entry under every earlier header, and a version 6 file without one. All earlier collections stay optional. A client from before version 6 refuses the file before key derivation, so it cannot read received money as spending.

An income entry has the field `income` with the literal value `true` and the category `other`. An expense never has this field. A reversal and its replacement carry the same type as their parent. The checked entry derives the postings: an income debits the wallet and credits income, and a reversal swaps both sides. A paid schedule slot cannot reference an income.

Android Room 7 adds a default-false `income` column to `ledger_entry` and `draft` by [automatic migration](../android/app/schemas/hamrah.storage.GuestDb/7.json). The web guest database moves from version 1 to version 2 without changing a store. The new version number keeps older code from opening the data and dropping the type. Existing rows are not rewritten.

## Version 7 · Corrected fields

A guest can correct the title, business date, category and wallet of a posted purchase or income, not only its amount. The step stays one reversal and one replacement of the current entry under the same root.

- Why a correction is not a reversal followed by a new root entry: a new root would break the link between a paid schedule slot and its purchase, and nothing would show that both belong together.
- The reversal repeats its parent exactly. Only the replacement may differ, and only in `title`, `businessDate`, `category`, `wallet` and `irr`. The root, type and capture time never change. An income keeps the category `other`.
- Use this header only when at least one replacement differs from its parent in one of the first four fields or at least one record is deleted. A changed amount alone keeps the lowest earlier header, so most files stay readable by released clients. Reject corrected fields and deletions under every earlier header, and a version 7 file with neither. All earlier collections and income stay optional.
- A client from before version 7 refuses the file before key derivation. It never restores a ledger that it would misread. There is no new JSON field and no database version change.
- A paid slot still references the root purchase, whose title, amount and category match the slot. Later corrections of that purchase do not touch the slot.

### Deleted records

- A deletion posts one reversal of the current entry and no replacement. The reversal repeats its parent and carries the next version and the time of the deletion. Nothing leaves the ledger. The chain ends there.
- A parent therefore has either one reversal and one replacement, or one reversal alone. Reject a replacement without its reversal, two reversals and any child of a reversal.
- A slot that the record had paid opens again in the same transaction and loses its `paymentId`. Reject a paid slot whose payment is deleted.
- Released readers demand both rows for every parent, so a deletion needs version 7 even when no field was corrected.

### Exchange file

The connected runner sends one synthetic ledger from web to Android and back. Both files use version 7.

| Chain in the web file | Fields | Android then |
|---|---|---|
| Purchase that pays slot 1, corrected | Rent, 2026-12-17, bank, 2499999, corrected to another title, 2026-12-18, wallet, 2500000 | Corrects the amount to 2500001 |
| Income | Salary, 2026-12-17, bank, 6000000 | Corrects the amount to 7000000 |
| Deleted purchase | 2026-12-17, wallet, food, 1000000 | Never shows it |
| Deleted payment of slot 3 | Rent, 2026-12-18, wallet, 2499999 | Finds slot 3 open, pays it from the wallet and deletes that payment |

The web file has 8 entries and the Android file 14. In both, slot 1 is paid, slot 2 cancelled and slot 3 open. The localized titles are in the tests.

## Verification and rollback

- [Web unit tests](../web/tests/backup.test.ts), [offline browser test](../web/e2e/backup.spec.ts) and [Android tests](../android/app/src/test/kotlin/hamrah/GuestBackupTest.kt) cover tampering, invalid credentials, malformed correction chains, nonempty destinations and reopening.
- The [connected runner](../deploy/verify-connected.sh) writes a synthetic web file, restores in Android using a Persian password, corrects and deletes records as in the [exchange table](#exchange-file), exports with a new salt and IV, then verifies [web interoperability](../web/live/backup.ts). Both directions passed locally under Robolectric and Node Web Crypto with the earlier version 6 content. For the version 7 content, the Android side passed against a synthetic file from a separate script. The run with both real clients is pending. The browser test also exercises a separate clean profile. Actual Android file-provider behavior is pending.
- The [web](../web/tests/income.test.ts) and [Android](../android/app/src/test/kotlin/hamrah/IncomeTest.kt) income tests cover the header, mixed correction chains, both upgrades and the restored balance.
- The exchange also verifies archived projects, linked tasks, manual history in insertion order, a leap-day deadline and an exact target above the JavaScript safe integer range. The version 4 coverage verifies open, cancelled and paid slots around two corrections, plus a hidden habit, check-in dates separated by a missed day and a paused focus checkpoint in both directions. The original archive formats remain covered by the local backup suites.
- The [Android correction tests](../android/app/src/test/kotlin/hamrah/MoneyCorrectionTest.kt) cover version 7: the header choice, wrong headers, changed reversals, deleted records, a corrected or deleted scheduled payment and the restored balance of both accounts.
- Retain Android Room schema 7 and version 2 of the web guest database. There is no server dependency. Rolling back to a build with an older database version leaves the guest data unreadable until the newer build returns, but it does not change the data. A rollback build must therefore keep both versions and may only hide the income entry points. It may disable new exports while keeping all seven archive versions readable and retaining previously downloaded files and installed data.
