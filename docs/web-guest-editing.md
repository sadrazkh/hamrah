# Editing guest records offline on the web

| Field | Value |
|---|---|
| Stable ID and status | Implemented in the web guest space. Android implements the same rules separately. |
| Owner and affected paths | Web guest storage and views under `web/src/storage`, `web/src/finance` and `web/src/ui`. No server change. |
| Dependencies | [Guest prototype](40-local.md), [portable backup](57-portable-backup.md), [payment schedules](79-web-dues.md), [ledger](09-ledger.md) |

## User outcome and scope

A person without an account or a network can repair what they saved. Everything here runs against the guest database in the browser. Nothing is uploaded.

## Typed dates

The Persian interface shows and accepts a Persian day in Persian digits, year first, in the form 1405/10/05. The English interface keeps the browser date control. The stored value is always the same ISO day.

- [`typedDay`](../web/src/finance/persian.ts) reads Persian, Arabic and Latin digits with `/`, `-` or `.`, year first. The year alone selects the calendar. 1278 to 1580 is Persian. 1900 to 2200 is Gregorian. A day that does not exist, such as 31 Mehr, is refused. It is never moved to a nearby day.
- [`DateField`](../web/src/ui/DateField.tsx) never rewrites text during typing. It normalizes a readable day when the field loses focus. Unreadable text stays in the field with an explanation, blocks submission and reaches the form as an empty day, also when the field is optional.
- Guest and connected forms use the same field, including the first date of a payment plan. The Persian list of payment dates shows Persian days. The Telegram mini app keeps its browser date control.

The [shared fixture](../tests/fixtures/typed-dates.json) lists accepted, refused and displayed values for both clients.

## Tasks

Every saved task has an edit button in Today and in All records. The [form](../web/src/ui/TaskPanel.tsx) changes the title, day and time, offers today, tomorrow and one week ahead as one-tap days, and deletes the task after a second confirmation. A guest task happens once and the web app sends no reminder for it. The form says so and offers no recurring scope.

- `editTask` and `deleteTask` in [local storage](../web/src/storage/local.ts) carry the record the form was started on. A record that changed or disappeared since then refuses the command as `stale`. Title, day, time and state are all compared.
- Limits: title up to 240 characters after trimming, day from 1900-01-01 to 2200-12-31, time empty or `HH:mm`. A longer title from an earlier version may stay unchanged.
- Editing keeps the task ID and its completion state. Deleting removes the task, its occurrence and its ID from every guest project in one transaction, because a backup with a dangling project link is invalid. Deletion has no undo.
- A transfer to a cloud account sends the edited values. Editing or deleting a record that a pending transfer already reviewed invalidates that review, as before. Neither changes a cloud copy.

## Open forms and other tabs

An open form is never closed by a change elsewhere. It keeps the typed text, shows the current record and waits for the person to continue with it. Fields the person did not touch then take the current value. This covers tasks, money, account settings and private notes. Switching between Today and All records keeps the form. Opening a form hides the notes, routines, lock and backup sections of All records without discarding what was typed there. Only a changed draft closes the editor of the assistant review. Cancelling a form with typed changes asks once more, and a half-written note has to be saved or cancelled before another one is opened.

After saving, the focus returns to the button that opened the form. When its row has left the list, the saved message takes the focus.

## Correcting money

A correction appends a reversal and a replacement to the entry's chain, as before. It can now change the title, business date, category and wallet besides the amount. The [form](../web/src/ui/CorrectionPanel.tsx) opens from any expense or income in Today or All records. The business date of a new entry is set in the assistant review.

- The reversal repeats every field of its parent. The replacement keeps the root, the type and the capture time. An expense never becomes an income or the reverse, and an income keeps the category `other`. A correction without a change is refused. No stored line is edited.
- Limits: title up to 120 characters after trimming, date from 1900-01-01 to today in Tehran, positive whole IRR. A longer title from an earlier version may stay unchanged.
- [`reassess`](../web/src/finance/money.ts) asks only about money that leaves a wallet. A changed title, date or category asks nothing. An expense moved to another wallet is judged as a new expense there. An income moved away is judged as money leaving its old wallet. The approval covers the exact values and guest version it was shown for.
- A due date that this entry paid keeps pointing at the root purchase, which still has the due's title, amount and category. The form names the due.
- A due can be paid on an earlier day. The payment form takes a day from 1900-01-01 to today in Tehran and starts at today.
- Corrected entries stay on the device. The transfer offers only uncorrected entries, and a plan paid by a corrected entry stays local as a whole. The form says this before saving.

## Deleting a purchase or an income

The correction form offers to delete the record. One question names its title, amount, day and account, and the keep button has the focus. There is no undo.

- The command `deleteEntry` appends one reversal of the current entry and no replacement. The reversal repeats its parent in full. No stored line is removed, and the chain ends there. [`effective`](../web/src/finance/money.ts) leaves out such a chain, so the record disappears from lists, totals and transfers. The balances follow from the postings.
- Deleting an expense asks nothing about the balance. Deleting an income takes its amount out of its wallet and follows that wallet's rule: allow, warn or block. The question shows the warning, and its confirmation accepts it. A command on an older guest version is refused.
- When the record paid a due date, the same transaction opens that one slot again with its day and amount, also when the rest of the plan was cancelled. It can be paid again. The question says so.
- A deleted record is not offered for a transfer to a cloud account. One that was transferred earlier stays in the cloud account, and the app does not say so.
- An earlier version of the app that opens the same database would list a deleted record again and offer to correct it. Do not roll the web app back below this version once records were deleted.

## Backup format

A backup uses header `HMRB7` only when a replacement changes the title, date, category or wallet, or when a record was deleted. A reader accepts a parent with a reversal and a replacement, or with a lone reversal. It refuses a paid due whose payment was deleted. Older apps refuse that header before asking for the key. See [portable backup](57-portable-backup.md). The guest database keeps version 2, because existing records already hold every field.

## Restore into existing data and erase

A backup can be restored into a guest space that already holds data. It replaces that data as a whole and never merges. The [panel](../web/src/ui/BackupPanel.tsx) shows the contents of the file and of this device, downloads an encrypted safety copy with the password typed for the file, and asks a second time before replacing. When the safety copy cannot be made, the question says that the current data will be lost for good. The browser cannot confirm that a download was kept, so the text asks the person to check. An empty space needs only the preview and one confirmation, as before.

[Erase](../web/src/ui/EraseGuest.tsx) removes all guest data of this browser after an explanation and a separate confirmation. The keep button has the focus.

- `restoreGuest` and `eraseGuest` in [local storage](../web/src/storage/local.ts) clear and write all stores in one transaction. A failure keeps the earlier data. Both compare the complete guest space with the reviewed one, because notes and habits change without a new version, and refuse a changed one as `stale`.
- A space counts as empty when it has no draft, entries, tasks, projects, dues, notes, habits or focus and its account settings are the defaults. Its version no longer matters, so an erased space accepts a restore.
- The new space takes the ID of the file, or a new ID after erasing. The version keeps rising, which makes other tabs follow.
- When the ID changes, [what this device holds for the old ID](../web/src/storage/links.ts) goes too: automatic backup with its key, the reminder time for guest payments and unfinished transfers. The panel names each one that exists. Records that already reached the cloud account stay there. Offline access to the account is bound to the guest space and may have to be turned on again.
- The cloud account, its saved copy, the session, queued cloud edits, app lock, language and assistant style stay. The panel says so.
- The unconfirmed draft is not part of a safety copy. The panel says so when one exists.
- A half-written note belongs to the space. Replacing and erasing wait until it is saved or cancelled.

## Keeping the data

After the first saved record the app asks the browser once to [keep its storage](../web/src/storage/persistence.ts). Opening the app or writing a draft does not ask. All records shows the real state beside the backup: kept, may be cleared, or unknown, and offers to ask again when it may be cleared. The text always adds that clearing site data or losing the device removes the data. A browser may refuse, or show its own question.

## New versions

A complete new version waits until the person chooses it or every tab is closed. The [app](../web/src/composition/update.ts) looks for one at start and then at most once an hour while it is visible and online, and shows a notice with an update and a later button.

- The button sends `use-new-version` to the waiting worker, which takes over. The tab then reloads once. Nothing else activates a waiting worker.
- The unsent assistant message is carried over the reload in the session storage of the tab and removed on reading.
- Text typed into any other open field cannot be carried. The first tap then only warns, and a second one reloads.
- Other tabs keep running and get a notice to reload. They are never reloaded for the person.
- The first worker of a new installation is not reported as an update. Pages from before this change have no notice and switch as before, once all tabs are closed.

## Savings form

The cloud savings form belongs to its goal, not to the account revision. Records from other devices leave the chosen posting, amount and unit in place. A new version of the goal asks before the typed values are used with it. A posting that is no longer available has to be chosen again. The form empties only after its own confirmation.

## Reading and reaching

- Every task and money row is a named group. A task names its title, day, time and state: open, done or overdue. The overdue state is also visible. A money row names its type, title, amount, day and account, and whether it was corrected.
- A button that acts on one record names it after its visible text, for tasks, money, dues, notes, habits and assistant proposals.
- Buttons, fields, section headers and checkbox labels are at least 44 by 44 CSS pixels at 320 pixels width, in both directions of writing. Nothing scrolls sideways.

Screen readers and touch hardware are not covered by the automated checks.

## Tests

| Behavior | Tests |
|---|---|
| Typed dates | [reader](../web/tests/typed-dates.test.ts), [browser](../web/e2e/typed-dates.spec.ts), [shared fixture](../tests/fixtures/typed-dates.json) |
| Tasks | [storage](../web/tests/guest-tasks.test.ts), [browser](../web/e2e/guest-editing.spec.ts) |
| Corrections and `HMRB7` | [storage and format](../web/tests/correction.test.ts), [browser](../web/e2e/guest-editing.spec.ts), [paid due](../web/e2e/dues.spec.ts) |
| Deleted money records | [storage and format](../web/tests/correction.test.ts), [browser](../web/e2e/guest-editing.spec.ts), [reopened due](../web/e2e/dues.spec.ts), [exchange with Android](../web/live/backup.ts) |
| Restore and erase | [storage](../web/tests/replace.test.ts), [browser](../web/e2e/replace.spec.ts) |
| Storage and versions | [browser](../web/e2e/update.spec.ts) |
| Savings form | [browser](../web/e2e/keep-savings.spec.ts) |
| Names, states and touch targets | [browser](../web/e2e/accessibility.spec.ts) |
