# Android · Offline editing for guests

**Status** · Implemented for the local guest space. No account, network, server command or Room migration is involved. Web follows the same rules in its own report. The [guest walkthrough](40-local.md), [portable backup](57-portable-backup.md), [guest reminders](76-device-reminders.md) and [payment schedules](80-android-dues.md) stay authoritative for everything not named here.

## Dates people type

[parseDay](../android/app/src/main/kotlin/hamrah/planning/Plan.kt) is the one reader for typed days. [DateField](../android/app/src/main/kotlin/hamrah/ui/DateField.kt) uses it in every form, for guests and for a cloud account.

- Year first, then month and day with one or two digits, separated twice by the same `/`, `-` or `.`. Digits can be Persian, Arabic or Latin.
- A year from 1278 to 1580 is Persian. A year from 1900 to 2200 is Gregorian. No switch is needed and no other form is guessed. The [Persian calendar](../android/app/src/main/kotlin/hamrah/storage/PersianMonths.kt) decides leap years, not the phone.
- Storage, commands, backups and digests keep the Gregorian ISO day.
- The field shows the Persian day in Persian digits when the interface is Persian and the ISO day in English. It does not rewrite text during typing. Unfinished text stays in the field and in a saved draft, is marked as an error and cannot be confirmed.

```text
typed        stored       shown in Persian   shown in English
۱۴۰۵/۱۰/۰۵   2026-12-26   ۱۴۰۵/۱۰/۰۵         2026-12-26
1405-10-5    2026-12-26   ۱۴۰۵/۱۰/۰۵         2026-12-26
2026-12-26   2026-12-26   ۱۴۰۵/۱۰/۰۵         2026-12-26
1405/10/     1405/10/     1405/10/           1405/10/      (error, cannot be saved)
```

[TypedDayTest](../android/app/src/test/kotlin/hamrah/TypedDayTest.kt) covers both calendars, missing leap days, every digit form and the round trip for 1900–2200.

## Edit, move and delete a task

Every guest task row has Edit and Delete. [TaskEditor](../android/app/src/main/kotlin/hamrah/ui/TaskEditor.kt) edits the title (240 characters), the day and an optional Tehran time, with shortcuts for today, tomorrow and a week from today. A guest task has exactly one occurrence, so there is no question about "this occurrence" or "later ones". Recurring tasks exist only in a cloud account and keep their [own dialogs](77-series.md).

- [GuestStore](../android/app/src/main/kotlin/hamrah/storage/GuestStore.kt) changes the task and its occurrence in one Room transaction. The shown row must still be current, so a form opened before another change cannot overwrite it. Identifiers and the done state stay.
- The guest reminder has no separate setting per task. It follows the day and time, and an untimed task uses the clock time chosen above the list. The form says when the reminder comes, that the time has passed, or that reminders are off. The existing Room observer replaces or cancels the alarm after each change.
- Delete always asks first and names the task. It removes the task, its occurrence and its membership in local projects. There is no undo. A copy that was already transferred to a cloud account is not touched.
- Unsaved text is discarded only by the button that says so. A tap outside an edited form does nothing, Back asks first, and a restart of the activity restores the form. A failed save keeps the form open with the reason.
- Editing a task that is part of a transfer under review ends that review with the existing "data changed" message. After a completed transfer the server reports the changed task as a conflict and the review skips it.

[TaskEditTest](../android/app/src/test/kotlin/hamrah/TaskEditTest.kt) covers stale forms, project membership, the backup, the alarm and the transfer review. [EditingScreenTest](../android/app/src/test/kotlin/hamrah/EditingScreenTest.kt) uses the real activity in Persian.

## Correct a purchase or an income

The day of a purchase or income can be chosen while recording it and while recording a scheduled payment. Afterwards [MoneyEditor](../android/app/src/main/kotlin/hamrah/ui/MoneyEditor.kt) corrects the title (120 characters), amount, account, category and day. The day must be between 1900-01-01 and today in Tehran. An expense cannot become an income or the reverse.

- Posted lines never change. One Room transaction writes a reversal that repeats the current entry and a replacement with the new fields, both under the same root. The [version 7 rule](57-portable-backup.md#version-7--corrected-fields) describes the chain and its backup.
- Only money that leaves an account needs an answer from that account's rule. A new title, day or category never asks.

| Change | Account that decides | Amount checked |
|---|---|---|
| Amount only | Same account | Same rule as before for a larger expense or smaller income |
| Expense moves to another account | New account | New amount, as a new expense |
| Income moves to another account | Old account | Old amount, as money going out |

- A warning shows the final values and the account in question before the second confirmation. A block prevents saving. The review binds the policy version of both accounts, and both versions advance when the account changes.
- A scheduled payment stays linked to the original purchase through every correction. The form says so. The plan keeps its own title and amount.
- A corrected record stays on the device during a cloud transfer and is counted there. A plan with a corrected or unselected payment is refused before the preview is sent, with a message that names both ways out.

[MoneyCorrectionTest](../android/app/src/test/kotlin/hamrah/MoneyCorrectionTest.kt) covers postings, both account rules, refused fields, a scheduled payment, the transfer refusal, deletions and the backup versions.

## Delete a purchase or an income

The correction form also has a delete button. One question names the saved title, amount, account and day. Text typed in the form is not part of it and is still there after Back.

- The transaction posts one reversal of the current entry and nothing else, as the [version 7 rule](57-portable-backup.md#deleted-records) describes. The record leaves the lists, totals and balances. Its history stays in the ledger and in backups. There is no undo.
- Deleting an expense never asks the account rule. Deleting an income takes its current amount out of its account, so an unknown or negative balance shows in the question and a blocking rule prevents it. Both need the current policy version and advance it.
- If the record paid a scheduled due, in any corrected form, only that slot opens again with its own day and amount. The question says so. It can be paid again.
- A deleted record is not offered for a cloud transfer and is not counted as left behind. A copy that an earlier transfer already created stays in the cloud account and has to be handled there.

## Replace or erase the guest data

A restore into an empty guest space works as before. If the space already holds a record, draft or setting, the preview shows the content of the file and offers only to replace the data on this device. It never merges.

- The confirmation lists what leaves the device, what takes its place, how many open drafts are lost and whether automatic backups stop. It says that the account and the cloud data do not change.
- [SafetyCopy](../android/app/src/main/kotlin/hamrah/backup/SafetyCopy.kt) archives the current data, empties the space, installs the file and writes the safety copy in one Room transaction. Writing the copy is the last step before the commit. If any step fails, the data and the earlier copy stay as they were. Without a copy nothing is replaced.
- The copy is one file, `safety-v1.bin`, in the app folder that Android excludes from its own backup. It is encrypted with a separate Android Keystore key and holds the same records as a portable backup, so open drafts are not in it. Bringing it back is another replacement and keeps the newer data as the next copy. The person can also delete it.
- A replacement with another space ID stops the scheduled export, because its permission names the earlier space. A file from the same space keeps the schedule.
- Erase has two dialogs. The first names what goes and what stays and suggests a backup file. The second needs a mark and its own button. It deletes all rows of every guest table, the safety copy, the scheduled export with its password and the guest reminder setting. The language, display settings and speech packs stay.
- The signed-in account, its replica and queued cloud changes live in another file and are not touched.
- That file also keeps an unfinished transfer with the titles and amounts of guest records, and a note prepared for transfer with its whole text. After an erase, or a replacement with another space ID, [CloudClient](../android/app/src/main/kotlin/hamrah/sync/CloudClient.kt) removes both for every account without a request. A running request finishes first. The preview on the server expires by itself, and records that had already arrived stay in the account. Only the identifiers of accounts and categories remain, so a later transfer meets the same ones. A replacement with the same space ID keeps the transfer, which then asks for a new review.
- If that file cannot be read or written, erase reports that it did not finish and can run again. The screen already shows the empty space. A replacement is stored by then and reports success. The leftover transfer cannot continue, and the cloud page can cancel it.
- Both actions wait while a writing has unsaved text.
- Deleted rows are not overwritten in storage. Do not present erase as forensic deletion.

[SafetyCopyTest](../android/app/src/test/kotlin/hamrah/SafetyCopyTest.kt) covers the exchange in both directions, a full storage, the schedule and an empty database after erase. [CloudClientTest](../android/app/src/test/kotlin/hamrah/CloudClientTest.kt) covers the removed transfer. [EditingScreenTest](../android/app/src/test/kotlin/hamrah/EditingScreenTest.kt) walks through both erase dialogs. Android Keystore needs a check on a device.

## Screen readers and touch

- A task row is one checkbox with the title, day, time and an overdue mark, plus the state Open or Done. A money row and a payment slot each read as one item with the title, amount, day, account and category or status.
- A button that repeats per row names its item, for example Edit task and the title. A payment slot adds its day, because all slots of a plan share one title. Habits, writings and checklist lines follow the same rule.
- Checkbox lines react on their whole width and are at least 48 dp high. The four sections are tabs with a selected state, and section titles are headings. Results of a correction, deletion, restore or erase are announced.
- Every fixed panel in a section has its own list key. Without it, adding or removing a row above a panel emptied its form.
- The cloud page keeps its earlier labels. It is not part of this section.

[EditingScreenTest](../android/app/src/test/kotlin/hamrah/EditingScreenTest.kt) checks every control of the three guest sections for a name, a unique button label and a 48 dp target, and that a half-filled form survives changing rows. A pass with TalkBack on a phone, large text and right-to-left focus order is still open.
