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

## Release boundaries

- [Web](79-web-dues.md) and [Android](80-android-dues.md) store guest schedules locally. Both use a Gregorian anchor, fixed positive integer IRR per occurrence, one outgoing check or 1–120 payments. If the selected day is unavailable use the last day or skip the month, preserving the original anchor. Reject plans crossing year 2200.
- The guest transaction owns the balance check and ledger posting. Both clients retain the original purchase link when a slot is settled and preserve cancelled slots for [portable backup](57-portable-backup.md). Never count either representation as another expense.
- No schedule replication, background financial alarms, editable principal, partial settlement, interest, incoming check collection or provider integration. No automatic interpretation of a task title as a payment plan. Do not enable cloud payment of local slots without a shared settlement identity and conflict policy.
- Keep Android Room version 5 when hiding the UI. Never downgrade a populated database destructively. Check backup exclusions before device replacement. [Assistant settings](78-assistant.md) affect presentation only. [Joint confirmation](82-joint.md) applies to connected assistant proposals, separate from these local slots.
