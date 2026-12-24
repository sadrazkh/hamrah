# Android · Offline editing for guests

**Status** · Implemented for the local guest space. No account, network, server command or Room migration is involved. Web follows the same rules in its own report. The [guest walkthrough](40-local.md), [portable backup](57-portable-backup.md), [guest reminders](76-device-reminders.md) and [payment schedules](80-android-dues.md) stay authoritative for everything not named here.

## Dates people type

[parseDay](../android/app/src/main/kotlin/hamrah/planning/Plan.kt) is the one reader for typed days. [DateField](../android/app/src/main/kotlin/hamrah/ui/DateField.kt) uses it in every form, for guests and for a cloud account.

- Year first, then month and day with one or two digits, separated twice by the same `/`, `-` or `.`. Digits can be Persian, Arabic or Latin.
- A year from 1278 to 1580 is Persian. A year from 1900 to 2200 is Gregorian. No switch is needed and no other form is guessed. The [Persian calendar](../android/app/src/main/kotlin/hamrah/storage/PersianMonths.kt) decides leap years, not the phone.
- Storage, commands, backups and digests keep the Gregorian ISO day. For example `۱۴۰۵/۱۰/۰۵`, `1405-10-5` and `2026-12-26` all store `2026-12-26`.
- The field shows `۱۴۰۵/۱۰/۰۵` when the interface is Persian and `2026-12-26` in English. It does not rewrite text during typing. Unfinished text stays in the field and in a saved draft, is marked as an error and cannot be confirmed.

[TypedDayTest](../android/app/src/test/kotlin/hamrah/TypedDayTest.kt) covers both calendars, missing leap days, every digit form and the round trip for 1900–2200.
