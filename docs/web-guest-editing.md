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

An open form is never closed by a change elsewhere. It keeps the typed text, shows the current record and waits for the person to continue with it. Switching between Today and All records keeps the form. Opening a form hides the notes, routines, lock and backup sections of All records without discarding what was typed there. Only a changed draft closes the editor of the assistant review.

After saving, the focus returns to the button that opened the form. When its row has left the list, the saved message takes the focus.

## Correcting money

A correction appends a reversal and a replacement to the entry's chain, as before. It can now change the title, business date, category and wallet besides the amount. The [form](../web/src/ui/CorrectionPanel.tsx) opens from any expense or income in Today or All records. The business date of a new entry is set in the assistant review.

- The reversal repeats every field of its parent. The replacement keeps the root, the type and the capture time. An expense never becomes an income or the reverse, and an income keeps the category `other`. A correction without a change is refused. No stored line is edited.
- Limits: title up to 120 characters after trimming, date from 1900-01-01 to today in Tehran, positive whole IRR. A longer title from an earlier version may stay unchanged.
- [`reassess`](../web/src/finance/money.ts) asks only about money that leaves a wallet. A changed title, date or category asks nothing. An expense moved to another wallet is judged as a new expense there. An income moved away is judged as money leaving its old wallet. The approval covers the exact values and guest version it was shown for.
- A due date that this entry paid keeps pointing at the root purchase, which still has the due's title, amount and category. The form names the due.
- Corrected entries stay on the device. The transfer offers only uncorrected entries, and a plan paid by a corrected entry stays local as a whole. The form says this before saving.

A backup uses header `HMRB7` only when a replacement changes the title, date, category or wallet. Older apps refuse that header before asking for the key. See [portable backup](57-portable-backup.md). The guest database keeps version 2, because existing records already hold every field.
