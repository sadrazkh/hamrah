# D-029 · Decide whether a message represents a plan or a payment

## Contract for contributors

A future commitment, an assistant proposal and an expense are independent records. Do not equate them by amount, date or matching title. This prevents a false automatic settlement. A person who separately records a purchase from the assistant should cancel the matching pending slot instead of settling it again. Distinct actions can still produce duplicate purchases.

| Input | Result before confirmation | After explicit approval |
|---|---|---|
| Remind me to pay 1000 rials tomorrow | One task with the amount retained as text | One task, no obligation or postings |
| Paid 1000 rials tomorrow | No automatic choice, ask for a rephrase | Review the corrected input |
| Rent on January 31, three monthly payments | Three proposed dates | Three local slots, zero postings |
| Due date arrives | In-app reminder | No automatic ledger effect |
| Review one slot | Temporary payment draft with amount, business day and wallet | One expense plus balanced postings on the actual recording day |
| Cancel an unpaid slot or the remainder | Explicit cancellation review | Keep posted entries and original numbering |

The shared [language fixture](../tests/fixtures/payment-plans.json) anchors date arithmetic to midnight in Tehran. Both clients and the server test it at the same instant, when the UTC date is still December 31. Cases marked review must produce neither automatic proposal. User-selected manual capture remains available.

## Repeat calendar

A plan repeats monthly in one calendar, `gregorian` or `persian`, using the names of recurring tasks. The first date is always a Gregorian ISO day. Persian plans keep its Persian day number, so 2026-12-26 (5 Dey 1405) continues on 2027-01-25 (5 Bahman) and 2027-02-24 (5 Esfand). `last` and `skip` apply to the length of the chosen calendar's month. Each date is counted from the original anchor. A day clamped to 29 Esfand never becomes the next anchor.

**An absent calendar always means Gregorian.** Dates, digests and payment links of existing plans do not change.

| Place | Regenerates dates from the anchor | Consequence |
|---|---|---|
| Guest slots in IndexedDB and Room, cloud due_slot rows | No, each slot stores its date | Store no calendar. No IndexedDB, Room or EF migration. |
| Settlement, cancellation, deferral, alerts and summaries | No | Unchanged |
| [Backup](57-portable-backup.md) versions 4 and 5 | No, only order and range are checked | Format unchanged. Older builds can restore Persian plans. |
| Plan creation on web and Android, ScheduleDues on the server | Yes | The calendar is an input. ScheduleDues has an optional `calendar`. |
| Guest import, in both client checks and ImportDuePlan | Yes, to refuse damaged plans | ImportDuePlan has an optional `calendar`, bound by the item digest |

Clients recover the import calendar from the stored dates. They try Gregorian first and send no field when it matches. They send `"calendar":"persian"` only when the Persian rule alone reproduces every date. A short plan that fits both rules has the same dates either way and travels as Gregorian. The server validates against the stated calendar only. It never guesses.

Generate Persian dates with the shared leap rule, not the platform calendar. The server uses .NET PersianCalendar. ICU 76 places the 1 Farvardin of 1503 and 1536 one day later, and other browser or device builds may differ again. Both clients therefore carry the 33-year rule with these two corrections for 1278–1580. The [date fixture](../tests/fixtures/monthly-dues.json) fixes every new year in the accepted range on web, Android, server and the conformance suite. Fix a disagreement in the code. Never edit an expected date to match one platform.

Deploy the server before clients that offer Persian plans. An older server rejects a command or import with the unknown field and writes no slot. It never falls back to Gregorian dates. An older client shows, settles, cancels and backs up Persian slots normally. After a restore, older web builds do not offer such a plan for guest transfer, and older Android builds stop a transfer that includes it. For rollback hide the choice in new clients and keep the server field. Saved dates need no conversion.

## Release boundaries

- [Web](79-web-dues.md) and [Android](80-android-dues.md) store guest schedules locally. Both use a Gregorian ISO anchor, the chosen repeat calendar, fixed positive integer IRR per occurrence, one outgoing check or 1–120 payments. If the selected day is unavailable use the last day or skip the month, preserving the original anchor. Reject plans crossing year 2200.
- The guest transaction owns the balance check and ledger posting. Both clients retain the original purchase link when a slot is settled and preserve cancelled slots for [portable backup](57-portable-backup.md). Never count either representation as another expense.
- No schedule replication, background financial alarms, editable principal, partial settlement, interest, incoming check collection or provider integration. No automatic interpretation of a task title as a payment plan. Do not enable cloud payment of local slots without a shared settlement identity and conflict policy.
- Keep Android Room version 5 when hiding the UI. Never downgrade a populated database destructively. Check backup exclusions before device replacement. [Assistant settings](78-assistant.md) affect presentation only. [Joint confirmation](82-joint.md) applies to connected assistant proposals, separate from these local slots.
