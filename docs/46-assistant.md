# S06 · Connected text review

**Status** · Server implementation for schema 1. [OpenAPI 0.13.0](20-openapi.json) defines the wire shapes. [Replication](../server/src/Hamrah.Workflows/Replication.cs) owns the transaction. [Android](74-android-planning.md) and [web](73-web-planning.md) offer connected review separately from the [local guest flow](40-local.md). Signing in cannot import or confirm a guest record.

## Typed change review

D2.2 adds [version-bound changes](96-assistant-changes.md) to the supported command list. Resolve an explicit user selection against the connected workspace before requesting a preview. The hosted text model cannot supply target IDs. Preserve the existing creation flow on older clients and servers. Web and Android integration are tracked separately in D2.3 and D2.4.

## Request sequence

Start with an authenticated workspace, its epoch and the current snapshot. Check `GET /v1/capabilities`. Send each command through `POST /v1/sync/push`. Every command has its own receipt. A single `ConfirmDraftItems` groups the selected effects atomically. Two commands in one push can have different outcomes.

| Command | Entity and base version | Behavior |
|---|---|---|
| `CaptureText` | New capture UUID, null | Require text, `fa-IR` or `en`, timestamp with explicit offset or Z, IANA time zone and `allowExternalProcessing`. Return one conversation, capture metadata and ordered proposals via sync. |
| `ReviseDraftItem` | Item ID and current version | Change one field. Recompute the missing list, increment this row only and preserve siblings. |
| `DismissDraftItem` | Item ID and current version | Close an incomplete or ready suggestion. A reason is optional. Dismissal leaves any confirmed sibling intact. |
| `ConfirmDraftItems` | Capture ID and `"1"` | Select distinct ready items with their current versions. Bind the exact targets and, when requested, acknowledge one balance warning. |

For example, “Spent 250 on coffee. Call Sara tomorrow at 9 am.” produces an unresolved expense and a ready call. To approve the call alone, select only its item ID and version. Include the current calendar target if it exists. Read the resulting task, occurrence, reminder, consumption and history via changes. The expense remains editable. For a combined approval resolve the expense first, select both items in a single command and include all financial and calendar targets.

## Extraction and clarification

- [TextParser](../server/src/Modules/Hamrah.Assistant/TextParser.cs) is a bounded, deterministic rule set. It accepts up to 4,000 UTF-16 code units and proposes at most one expense and one task. It normalizes Persian, Arabic and Latin digits. Unknown or conflicting clauses can return `draft.rephrase`. Ask for shorter separate inputs. No network call or model runs in this transaction, even if external processing was allowed.
- Capture time converted to the named zone anchors the civil day. [Days, clock times and direction](#days-clock-times-and-direction) lists the supported expressions. See the [payment intent cases](../tests/fixtures/payment-plans.json). Explicit intentions such as “Remind me to pay 1000 rials tomorrow” create a task proposal only. The amount stays in the title. No payable schedule, expense or transfer is created. Conflicting day words or an explicit plan mixed with a completed purchase in one clause require rephrasing. Separate clauses may still be reviewed together. Web and Android apply these rules to automatic local capture. A manual selection overrides routing. If the text then names a day that cannot be resolved, the local draft has no day and cannot be saved until the user enters one. Always show the proposed date, amount and time before approval. The local clients can change both dates.
- An amount needs an explicit supported unit. `250 thousand tomans` means `2500000` IRR. Unitless input, nonpositive numbers, overflow and conflicting amounts stay unresolved. For `amount` send a canonical positive integer IRR string in `choice` mode or a unit-bearing expression in `freeText`. Never infer scale from the display unit.
- A sole eligible source account or expense category can be preselected. Otherwise require `accountId` or `categoryId` as authorized UUIDs. The user can change a suggested value. Task edits accept `title` up to 240 characters, `dueDate` as ISO civil date and `dueTime` as `HH:mm`. Ambiguous recognized clocks need a correction. The timed-task default is [ten minutes before](44-planning.md).
- Raw capture text and dismissal reasons are not stored as separate fields. Derived titles can contain input fragments. Treat item payloads, change batches and snapshots as private user content. The server sees submitted text. The flow has no speech, Telegram, background learning or third-party processing.

## Days, clock times and direction

The server ([TextDates](../server/src/Modules/Hamrah.Assistant/TextDates.cs)), web ([dates.ts](../web/src/assistant/dates.ts)) and Android ([Dates.kt](../android/app/src/main/kotlin/hamrah/assistant/Dates.kt)) repeat the same rules. [persian-phrases.json](../tests/fixtures/persian-phrases.json) is the shared acceptance fixture and [persian-phrases-extended.json](../tests/fixtures/persian-phrases-extended.json) adds more cases in the same shape. Add a case before changing a rule, then change all three.

“Review” below means that nothing is proposed for the clause. The server returns `draft.rephrase`. A local client keeps the text and asks whether it is an expense or a task.

**Clauses that are not read**

- A guest client proposes the clear clauses and lists the others above the proposals as not read. An unclear clause never drops a clear one beside it.
- Nothing is proposed when the unclear clause can change the meaning of its neighbor: a condition, or a short fragment about days such as “every day”.
- A draft holds one money item and one task. If two clauses compete for one of these places, that place stays empty and both clauses are listed. A price in an unread clause beside a purchase without an amount also leaves the money place empty.
- The server returns `draft.rephrase` for the whole message when one clause is unclear. The connected review does not show the message, so a dropped clause would be invisible there.
- In the shared fixture, `unread` lists these clauses. `connectedIrr` is the amount that the server proposes when it differs from the guest clients.

**Amount**

- Every clause first passes through the [spoken number rules](84-voice.md#spoken-numbers) in typed mode. Numbers in words, digits mixed with words, and compound amounts such as “2 million and 300 thousand” are one number.
- **A guest client does not accept fewer than 1,000 tomans without a scale word.** People usually leave out “thousand”, so “80 tomans” can mean 80,000. The amount stays unresolved and the review offers both readings, 80 thousand and 80 tomans, in the same step as an amount without a unit. A written scale or a unit of rials is accepted as stated.
- The server does not apply this rule. The [confirmation cases](39-confirmation-cases.json) of the released contract fix “250 toman” as 2,500 IRR, and `ReviseDraftItem` reads a typed amount through the same parser, so an answer to the question would be asked about again. A small amount in words stays unresolved on the server.
- After millions, a bare number of hundreds stays unresolved, because “2 million and 300” usually leaves out “thousand”.

**Day**

| Expression | Completed expense or income | Task |
|---|---|---|
| Yesterday, last night, the day before yesterday | That day | Review |
| Today, tonight, or no day | Capture day | Capture day |
| Tomorrow, the day after tomorrow | Review | That day |
| Weekday name | The latest one before today | The next one after today |
| Weekday name with “last” | The latest one before today | Review |
| Jalali or English month with a day number | The latest one up to today | The next one from today |

- The name of the current weekday means today only for a task whose hour is still ahead. Otherwise it is seven days away in the direction of the item.
- A stated year is used as written. Without a year, choose by the direction in the table. A date that passed a few days ago is therefore next year for a task, so the review must show the year. An expense or income on a date that is at most 30 days ahead needs review, because it is more likely a slip than a payment from last year. A date that does not exist, such as day 31 of Mehr, needs review.
- A weekday, a calendar date or tonight does not show whether money was already spent. Such an expense also needs a completed verb. An income always needs one. An expense “for” or “by” a day needs review.
- Several day words must agree on one date.

**Clock**

- The part of the day can stand before or after the hour, or belong to the day word. Hours one to twelve can be written as words.
- Morning keeps the hour, with 12 as midnight. Noon accepts 11, 12 and 1 to 3. Afternoon and evening add twelve hours. Before dawn also keeps the hour, with 12 as 00:00, on the named date.
- Night with 5 to 11 is 17:00 to 23:00. Night or midnight with 12 or 1 to 4 is after midnight.
- With “tonight” or no day, these small night hours mean the first such time at or after the capture minute. That is usually the next date.
- **A named day with a small night hour needs review.** “Tomorrow at 2 at night” can mean the night before or after that day. The hours before dawn are clear and stay on the named date.
- No other hour moves the day. “8 in the morning”, captured at 14:00 without a day, stays today.
- An hour without a part of the day keeps its 24-hour reading. “Hour 5” is 05:00. The default for ambiguous hours is still an open product decision.
- Half past, a quarter past, a quarter to and minutes to an hour are read in words or digits. The word for hour can be left out for “a quarter to eight” and for “half past seven” with a part of the day. A quarter to one is 12:45.
- Ranges, two clocks and contradictory parts of the day are not read. The words stay in the task title and the server lists `dueTime` as missing.

**Time from now**

- “In an hour”, “in half an hour”, “in 20 minutes”, “in two and a half hours” and “in an hour and 20 minutes” are added to the capture time. The result is converted to the named zone, so it can fall on the next date. Seconds are dropped.
- This is a task. A completed purchase or an income with such a time needs review.
- A second day or clock in the clause, two such times, an estimate such as “two or three hours” and longer forms such as “a day and two hours” need review. So does a number that these rules read only in part, such as “2.5 hours” or “2-3 hours”.
- “In three days” and “in two weeks” name a day, like a date. They combine with a clock or a part of the day, on either side. A task goes to that day. A completed purchase or an income needs review.
- Persian “in one day” in words means “some other day”, and the word for nine also means “no”, so “in nine days” in words can mean “no, another day”. Both need review. “9 days” in digits and “in a week” are clear. An estimate, a range, “three days and two hours”, “three days are left”, months, and “three days later”, which does not say later than what, need review.

**Direction**

- Money that has arrived is an income: a salary, bonus, subsidy or prize that was paid, something the person sold or earned, money that someone gave or sent to the person or to the person's account, and money received from a named person. So is money that somebody returned, a debt that somebody paid to the person, and a deposit by somebody else that names no receiver. A sentence with only a payer, an amount and “gave” or “paid”, such as “my boss gave 5 million tomans”, is an income too. An object, a purpose, a receiver, a question or a bank in that sentence changes who paid whom, so it needs review. A deposit for an installment, bill, rent or price is not an income. The web and Android clients read it on the device, for guests and for signed-in users. The server reads it only for the [private Telegram chat](#telegram). `CaptureText` never drafts it and returns `draft.rephrase`. See [income](#income).
- “Got” alone is not enough, because the same Persian verb means “bought”. “Got 50 thousand from Ali” is an income. “Got bread for 50 thousand” needs review.
- Money that the person sent to somebody else, by deposit, card or transfer, is an expense. A bank as the receiver means an own account, unless its name is also a first name.
- Transfers between the person's own accounts, transfers without a receiver, withdrawals, new loans, repaid debts, savings, refunds and discounts are neither an expense nor an income. Expected, conditional, negated or monthly income and questions are not records either. All of them need review.
- A negated purchase or a payment by another person is not an expense.
- An income and an expense in one message, or two of either, need review.
- An intention with an amount is a task. The amount stays in the title.
- Repetition needs review, as do relative periods such as next week, numeric dates, a day of the month without its month, and months of other calendars. The message never becomes a single task for today.

```text
Capture: Thursday 2026-12-24 14:00, Asia/Tehran
دیروز ۲۰۰ هزار تومان ناهار خریدم   -> expense 2026-12-23, 2000000 IRR
فردا ساعت ۵ بعدازظهر جلسه دارم     -> task 2026-12-25 17:00
ساعت ۱۲ شب ...                     -> task 2026-12-25 00:00
فردا ساعت ۱۲ شب ...                -> review
شنبه ساعت ۱۰ ...                   -> task 2026-12-26 10:00
حقوقم ۳۰ میلیون تومان واریز شد     -> income 2026-12-24, 300000000 IRR on web, Android and Telegram
شنبه حقوقم واریز می‌شه             -> task 2026-12-26
هر روز ساعت ۸ یادآوری کن ورزش      -> review
مامان یک میلیون تومن برام ریخت     -> income 10000000 IRR on web, Android and Telegram
صاحبکارم ۵ میلیون تومن داد        -> income 50000000 IRR on web, Android and Telegram
علی برای ناهار ۲ میلیون تومن داد   -> review
برای علی یک میلیون تومن ریختم      -> expense 10000000 IRR
۲ میلیون و ۳۰۰ هزار تومن گوشی خریدم -> expense 23000000 IRR
پس‌فردا صبح ساعت هفت و نیم ورزش     -> task 2026-12-26 07:30
نیم ساعت دیگه دارو بخورم           -> task 2026-12-24 14:30
سه روز دیگه ساعت ۱۰ جلسه دارم      -> task 2026-12-27 10:00
دو سه روز دیگه ...                 -> review
کرایه تاکسی ۸۰ تومن شد             -> expense, the guest review asks for 80 or 80 thousand tomans
```

The connected draft stores a past expense day as `occurredAt` at 12:00 in the capture zone, because the text gives no time. The ledger derives `businessDate` from it. `ReviseDraftItem` has no field for this date. To correct it on the server, dismiss the draft and capture the text again, or record the expense with its own command. An editable date would need a new `occurredAt` value in the `field` enum of the contract.

## Income

### Guest

Guest mode on [web](../web/src/finance/money.ts) and [Android](../android/app/src/main/kotlin/hamrah/finance/Money.kt) records income from the same message box as expenses and tasks. Dictated text goes into that box, so it reaches the same rules and the same review. Nothing is saved without confirmation.

- The review shows the type and lets the person switch between expense and income. A switch resets the category to `other`. When the text is unclear, the person can also choose income before the review. An income needs a title, an amount and a day up to today. It has no expense category.
- Posting debits the wallet and credits income. A correction appends a reversal with swapped sides and a replacement, both marked as income.
- An income never needs a balance decision. With a known zero opening, the guest balance is the money received minus the money spent. A larger expense or a smaller income is checked against the account policy, because both take money out of the account. An unknown opening stays unknown.
- Today shows the money received next to the money spent. The history lists both. The totals are never netted.
- A purchase and an income are separate types in the [encrypted archive](57-portable-backup.md) and in the [cloud transfer](50-web-connected.md), which sends `RecordIncome` with an income category. An income cannot settle a payment schedule.

### Connected account

The connected assistant on [web](../web/src/assistant/income.ts) and [Android](../android/app/src/main/kotlin/hamrah/assistant/Capture.kt) reads the message on the device before it sends anything. If a part of it is an income, the client opens the existing ledger form filled from the text. No text goes to the server for that step. The form posts the existing `RecordIncome` command, so receipts, retries and the offline queue follow the [ledger rules](56-ledger-clients.md). [connected-income.json](../tests/fixtures/connected-income.json) holds the shared cases for both clients.

- The form shows the description, amount, day, cash or bank account and income category. The person reviews and confirms as for any other entry. A sole account or income category is preselected.
- An unclear amount stays empty. The form offers the same readings as the guest review and never picks one.
- An earlier day is sent as 12:00 in Tehran, because the text gives no time. Today keeps the real time. A future day is refused.
- If the workspace has no cash or bank account or no income category, the form says so and leads to the place where the person creates it. Creating one needs a connection and its own confirmation. The income stays open.
- One income is entered at a time. The form lists every other part of the message as not included. After the income is saved, only those parts stay in the box, and the person submits them as a new message.
- A message with a condition is not read as an income. It goes to the server like any other text.
- The person can say that the message is not an income. The client then sends the full text as `CaptureText` and does not ask again for the same text.
- The text stays in the box until the entry is in the ledger or in the queue of this device. After a lost answer, the receipt or a later sync finishes the message. Until the result is known, no second income can be entered.
- Offline, the income waits in the one-entry queue. Task and expense suggestions still need a connection, and their text stays in the box.
- Dictated and transcribed text goes into the same box and takes the same path. It adds no upload and no consent.
- The web client uses this path only if the server lists `RecordIncome` in its capabilities. Otherwise it sends the text as before.

### Telegram

With private confirmations on, the bot reads an income on the Hamrah server and shows it as a card. The card is the only place where it exists until the person approves it, so no draft row replicates and no client can show it as an expense. Approval posts the ordinary `RecordIncome` command. [Private income](92-telegram.md#income-in-the-private-chat) describes the commands.

With confirmations off, the card could not be finished anywhere. The bot then says that received money is recorded in the Hamrah app. The Mini App does not record income and asks the person to rephrase.

### Server drafts

The connected draft supports only `CreateTask` and `RecordExpense`. An income draft is not an additive change today. Draft rows replicate to every client of the workspace, and the released Android client labels each draft that is not a task as a suggested expense. Leaving the row out for older clients would break their revision check. Before the server drafts income, it needs a capability that each client declares, a migration of the `assistant.draft_item` intent constraint, and a review for income in the web, Android, Telegram and Mini App clients. The `RecordIncome` ledger command already works on its own.

## Concurrency and recovery

1. Authorize the member, check the epoch, lock the workspace head and check the operation receipt. Reusing an operation ID with changed content returns `operation.reused`.
2. Require the exact selected versions in one capture. A purchase targets the source `ledger_account`, the `category` and its backing `ledger_account`. A task targets the current `calendar_state` when present. Refresh stale choices instead of substituting accounts. Reject missing, duplicate or extra targets.
3. Stage planning first. [Finance](43-finance.md) checks current policy and funds. If a warning is due, discard staged planning and save only the warning receipt. After user consent send a fresh operation ID with the same selection, targets and returned warning. A changed revision can require another review.
4. Commit effects, one `draft_use` per selected version, `action_history`, updated item states, one batch and the receipt together. A failure rolls back the transaction. Recover a lost response by reading the receipt or resending the identical operation.
5. For a new key matching an already consumed selection, compare the original approved command including warnings and array order. Return `alreadyApplied` at the original revision without advancing the head. A changed subset or different approval returns `draft.reconcile`. Mixed consumed and fresh items return `draft.partially_used`. Refresh and review remaining proposals independently.

Trashing an assistant-created task erases its source item payload, removes it from snapshots, redacts earlier change content and invalidates pinned images. Metadata prevents reuse after purge. Restoring a task does not reopen a consumed draft. Sibling ledger postings remain intact.

## Deployment and verification

Migrate Access, Planning, Finance, Assistant (`TextDrafts`), then Sync (`ActionHistory`). Use one migration runner. Then apply the [runtime grants](../server/src/Hamrah.Host/runtime-grants.sql). For rollback pause connected writes, preserve the additive schema, receipts and key ring, and resume with a compatible reader. Earlier hosts cannot project these rows or redact related drafts during trash operations.

Run the [repository checks](../AGENTS.md). [Parser cases](../server/tests/Hamrah.Integration.Tests/TextParserTests.cs) and [schema cases](../tools/conformance/test_assistant.py) cover language and transport. [PostgreSQL cases](../server/tests/Hamrah.Integration.Tests/AssistantTests.cs) and [safety cases](../server/tests/Hamrah.Integration.Tests/AssistantSafetyTests.cs) exercise sibling independence, warnings, cross-workspace refusal, competing keys, replay, erasure and a loopback HTTP request. A fault injected after Sync flushes its receipt but before the shared transaction commits must leave neither a task nor a payment. Retrying the same operation must then succeed exactly once. AC-125 has server concurrency coverage. Testing a real bot remains pending. AC-135 belongs to the guest clients. AC-145 covers grouped and separate outcomes. Check [progress](45-progress.md) for outstanding acceptance.
