# Capture, review and correction

**Status** — Target behavior. See the first-flow specification for the implemented subset.

[Spec index](AGENTS.md) · [Decision register](01-product.md) · [Delivery evidence](41-server.md)

## Interaction contract

Today shows a single composer, an actionable agenda and a compact financial summary. Keep secondary tools discoverable through navigation and settings. Do not place all modules on the home screen. A hidden tool retains its state. Allow switching language, calendar, amount unit, tone and visible modules independently.

1. Accept typing or speech and preserve the original capture instant and zone. Show the transcript for correction. Recording, working, cancelled, failed, local and pending states must be distinguishable.
2. Split the input into independent review cards. Show the inferred title, account, category, amount, unit and date, or task title and schedule. Mark inferred preferences as editable.
3. For an ambiguous amount, show the likely interpretations and a manual field. Preserve all unaffected fields. Telegram accepts a typed reply. A suggestion never changes a posted balance.
4. Let the user choose a subset, confirm all resolved cards, edit, defer or dismiss. Warn about duplicates, negative balances and bulk effects before confirmation. Keep unselected cards open.
5. Present a durable result, location and next action. Use reversal for financial corrections. Show pending delivery separately from local success.

## Usability study

For each language and channel record build, input mode, ambiguous fields, corrections, completion time, abandoned steps, duplicates, consent choices and stored outcome. Use pseudonymous cases. Do not save raw user material in the report. Compare the Persian UI prototypes with the English equivalents using synthetic data.

## Acceptance criteria

| ID | Trigger and required outcome |
|---|---|
| AC-001 | Misheard lunch amount. Type 120000 without losing category or date. Balance stays unchanged before approval. |
| AC-002 | Reject both suggestions. Enter another amount without rerecording or navigating back. |
| AC-003 | Correct the fuel amount in an English expense and call. Preserve the call time and LTR review. |
| AC-004 | Of four proposals confirm two, discard one and leave one open. Persist exactly two effects. |
| AC-005 | Resolve an editable main-card alias to Mellat. After removing the alias ask again when needed. Preserve tone separately. |
| AC-006 | Preview the three unfinished tasks from yesterday before bulk deletion. Cancel safely or allow recovery after confirmation. |
| AC-007 | Deny or revoke SMS permission. Retain manual and voice entry, stop reading and avoid repeated prompts. |
| AC-008 | Match a 2,500,000 IRR debit to 250,000 toman. Ignore the balance field and offer same purchase, separate purchase or dismissal. |
| AC-009 | A delayed SMS or voice report resembles a saved expense. Require a choice. Linking evidence leaves totals unchanged. |
| AC-010 | Ignore OTP and unrelated messages without creating a draft, notification, log or history entry. |
| AC-011 | Transfer 3 million from balances of 10 and 2 million. End at 7 and 5 million with zero income or expense. |
| AC-012 | Lend 2 million and collect 500,000. Outstanding receivable and net cash outflow equal 1.5 million. Neither is spending. |
| AC-013 | Schedule seven hours into 14–17 and 18–20. Fit at most five hours and show at least two unallocated. |
| AC-014 | A remote appointment changes during review. Show the conflict and request renewed approval. |
| AC-015 | Link an estimated oil-change cost to a task. Only a confirmed actual payment affects cash. |
| AC-016 | Hide and restore journal and Pomodoro. Previously entered data returns. |
| AC-017 | Capture a task and purchase on Android in airplane mode, reopen and edit. Restored connectivity alone uploads nothing. |
| AC-018 | No offline speech pack or network. Offer typing immediately and retain audio only by explicit choice. |
| AC-019 | Complete Telegram-only voice entry, detailed review and reporting without installing Android or creating a second account. |
| AC-020 | Repeat a bot confirmation or lose a reply. Return the original result, prevent duplicate effects and retire stale buttons. |
| AC-021 | Preview three guest records and an existing Telegram account, including suspicious matches. Cancellation changes neither space. |
| AC-022 | After PWA readiness, record offline and show device-local status until the server confirms the same operation. |
| AC-023 | Later phase. Attach a receipt to an earlier spoken purchase or create another after review. Show date, amount and unit and permit digit correction. |
| AC-024 | Start offline on Redmi Note 9 with no account or model. Declining a pack must leave typing usable. |
| AC-025 | Interrupt a model download, cancel or run out of storage. Preserve data and the previous working pack, and offer recovery. |
| AC-026 | On provider quota or outage preserve partial suggestions, allow manual completion, deferral or cancellation and prevent unauthorized fallback. |
| AC-027 | A late provider result cannot overwrite a confirmed manual edit or create a separate bot and Mini App record. |
| AC-028 | Sync enabled with third-party processing disabled must never send content to that provider. |
| AC-029 | Reject a well-formed response that changes an explicit amount tenfold or invents an account. Flag the affected field. |

## Related artifacts

- [04-interface.html](04-interface.html)
- [04-interface.html](04-interface.html#p8)
- [34-first-flow.md](34-first-flow.md)
- [35-review.html](35-review.html)
- [39-confirmation-cases.json](39-confirmation-cases.json)
