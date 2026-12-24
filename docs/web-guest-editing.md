# Editing guest records offline on the web

| Field | Value |
|---|---|
| Stable ID and status | Implemented in the web guest space. Android implements the same rules separately. |
| Owner and affected paths | Web guest storage and views under `web/src/storage`, `web/src/finance` and `web/src/ui`. No server change. |
| Dependencies | [Guest prototype](40-local.md), [portable backup](57-portable-backup.md), [payment schedules](79-web-dues.md), [ledger](09-ledger.md) |

## User outcome and scope

A person without an account or a network can repair what they saved. Everything here runs against the guest database in the browser. Nothing is uploaded.

## Typed dates

The Persian interface shows and accepts a day as `۱۴۰۵/۱۰/۰۵`. The English interface keeps the browser date control. The stored value is always the same ISO day.

- [`typedDay`](../web/src/finance/persian.ts) reads Persian, Arabic and Latin digits with `/`, `-` or `.`, year first. The year alone selects the calendar. 1278 to 1580 is Persian. 1900 to 2200 is Gregorian. A day that does not exist, such as 31 Mehr, is refused. It is never moved to a nearby day.
- [`DateField`](../web/src/ui/DateField.tsx) never rewrites text during typing. It normalizes a readable day when the field loses focus. Unreadable text stays in the field with an explanation, blocks submission and reaches the form as an empty day, also when the field is optional.
- Guest and connected forms use the same field, including the first date of a payment plan. The Persian list of payment dates shows Persian days. The Telegram mini app keeps its browser date control.

The [shared fixture](../tests/fixtures/typed-dates.json) lists accepted, refused and displayed values for both clients.
