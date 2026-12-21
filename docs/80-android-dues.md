# F1 and F2 · Android guest payment schedules

Scope · Local outgoing payments under D-029. Guest Finance owns the schedule, policy and ledger transaction. No bank action, cloud schedule API or automatic posting occurs.

## User flow

- Open Purchases and choose Add installments, check or rent. Supply a title, positive whole toman amount per payment and Gregorian first date. Persian and Arabic digits are accepted. A check has exactly one date. Rent and installments have 1–120 payments, with a choice between the last day of a short month and skipping that month. Dates must stay within 1900–2200.
- Review the dates and total before saving. [Generation](../android/app/src/main/kotlin/hamrah/storage/Dues.kt) always offsets from the original day, so a January 31 anchor returns to March 31 after February. A skipped month consumes no payment number. Each slot stores the same checked integer IRR amount. Preview totals use arbitrary precision.
- Purchases shows the schedule including recorded rows. Today shows unpaid due and overdue slots according to Tehran time. These cards are in-app reminders. No background alarm or persistent capture draft is created.
- Review payment opens a temporary draft with the amount, title, source wallet and actual recording day. Early payment is allowed. Closing the draft leaves the slot open. A warning requires acknowledgment. A block prevents recording. The guest ledger supports expenses with an unknown or zero opening balance only. Every positive payment therefore produces unknown or negative balance respectively. The wallet version invalidates competing confirmations. Only confirming actual payment results in a purchase under Other. The estimate shown on the schedule remains the original amount after any subsequent ledger correction.
- Remove slot asks for confirmation, marks only an unpaid occurrence cancelled and preserves other payment numbers. Cancel all unpaid slots removes only unpaid siblings sharing the same immutable plan ID, including any overdue rows. This requires a separate explicit confirmation. Settled slots cannot be removed or posted again. Identical manually created schedules are independent.

## Storage and failure handling

[GuestDb](../android/app/src/main/kotlin/hamrah/storage/GuestDb.kt) uses an additive Room automatic migration from version 1 to 2 with one new table, due_slot. Schedule creation inserts all rows in a single transaction. [GuestStore](../android/app/src/main/kotlin/hamrah/storage/GuestStore.kt) compares the full unposted slot snapshot, current wallet policy version and Tehran day before settlement. It posts an expense voucher through the existing ledger writer, increments the policy version and links the slot to the original purchase ID inside one Room transaction. A rollback leaves the reminder open. A repeated submission finds a different snapshot and cannot charge a second wallet.

Room 5 retains cancelled slots with a default-false cancellation flag. [Portable backups](57-portable-backup.md) include all saved slots and original purchase links. Guest transfer includes eligible purchases and excludes schedules. Restore requires an empty destination including the schedule table. Clearing app data loses schedules. For rollback disable the panel in a forward-compatible build retaining schema 5. Do not downgrade the database or use destructive migration.

## Acceptance

[DuesTest](../android/app/src/test/kotlin/hamrah/DuesTest.kt) covers leap-month anchoring, skipping, invalid check counts and dates, unconfirmed warnings, duplicate concurrent settlement, paired postings, cancellation after settlement and isolation across duplicate schedules. The upgrade test creates a version 1 database from the exported schema, verifies workspace retention and writes a new schedule through Room. For device acceptance upgrade a populated version 1 installation, compare existing purchases, open in airplane mode, verify one past-due check and a 31st schedule, reject then accept a wallet warning, restart and verify one purchase. Verify Persian and English, process interruption, large font and a Tehran midnight rollover. Device and installed upgrade checks remain pending.
