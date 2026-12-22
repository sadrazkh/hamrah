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
- Capture time converted to the named zone anchors the civil day. The parser supports simple today, tomorrow and day-after-tomorrow tasks. See the [payment intent cases](../tests/fixtures/payment-plans.json). Explicit intentions such as “Remind me to pay 1000 rials tomorrow” create a task proposal only. The amount stays in the title. No payable schedule, expense or transfer is created. Conflicting day words or an explicit plan mixed with a completed purchase in one clause require rephrasing. Separate clauses may still be reviewed together. Web and Android apply these rules to automatic local capture. A manual selection overrides routing. The expense uses capture time. Always show the proposed date, amount and time before approval. Dates outside this grammar can be misunderstood. The user can correct a task date. Historical expenses require a separate ledger command.
- An amount needs an explicit supported unit. `250 thousand tomans` means `2500000` IRR. Unitless input, nonpositive numbers, overflow and conflicting amounts stay unresolved. For `amount` send a canonical positive integer IRR string in `choice` mode or a unit-bearing expression in `freeText`. Never infer scale from the display unit.
- A sole eligible source account or expense category can be preselected. Otherwise require `accountId` or `categoryId` as authorized UUIDs. The user can change a suggested value. Task edits accept `title` up to 240 characters, `dueDate` as ISO civil date and `dueTime` as `HH:mm`. Ambiguous recognized clocks need a correction. The timed-task default is [ten minutes before](44-planning.md).
- Raw capture text and dismissal reasons are not stored as separate fields. Derived titles can contain input fragments. Treat item payloads, change batches and snapshots as private user content. The server sees submitted text. The flow has no speech, Telegram, background learning or third-party processing.

## Concurrency and recovery

1. Authorize the member, check the epoch, lock the workspace head and check the operation receipt. Reusing an operation ID with changed content returns `operation.reused`.
2. Require the exact selected versions in one capture. A purchase targets the source `ledger_account`, the `category` and its backing `ledger_account`. A task targets the current `calendar_state` when present. Refresh stale choices instead of substituting accounts. Reject missing, duplicate or extra targets.
3. Stage planning first. [Finance](43-finance.md) checks current policy and funds. If a warning is due, discard staged planning and save only the warning receipt. After user consent send a fresh operation ID with the same selection, targets and returned warning. A changed revision can require another review.
4. Commit effects, one `draft_use` per selected version, `action_history`, updated item states, one batch and the receipt together. A failure rolls back the transaction. Recover a lost response by reading the receipt or resending the identical operation.
5. For a new key matching an already consumed selection, compare the original approved command including warnings and array order. Return `alreadyApplied` at the original revision without advancing the head. A changed subset or different approval returns `draft.reconcile`. Mixed consumed and fresh items return `draft.partially_used`. Refresh and review remaining proposals independently.

Trashing an assistant-created task erases its source item payload, removes it from snapshots, redacts earlier change content and invalidates pinned images. Metadata prevents reuse after purge. Restoring a task does not reopen a consumed draft. Sibling ledger postings remain intact.

## Deployment and verification

Migrate Access, Planning, Finance, Assistant (`TextDrafts`), then Sync (`ActionHistory`). Use one migration runner. Grant the runtime role schema usage, migration history reads, select and insert for `assistant.conversation`, `assistant.capture`, `assistant.draft_use` and `sync.action_history`, plus select, insert and update for `assistant.draft_item`. Retain the [existing sync and ledger permissions](../deploy/README.md). For rollback pause connected writes, preserve the additive schema, receipts and key ring, and resume with a compatible reader. Earlier hosts cannot project these rows or redact related drafts during trash operations.

Run the [repository checks](../AGENTS.md). [Parser cases](../server/tests/Hamrah.Integration.Tests/TextParserTests.cs) and [schema cases](../tools/conformance/test_assistant.py) cover language and transport. [PostgreSQL cases](../server/tests/Hamrah.Integration.Tests/AssistantTests.cs) and [safety cases](../server/tests/Hamrah.Integration.Tests/AssistantSafetyTests.cs) exercise sibling independence, warnings, cross-workspace refusal, competing keys, replay, erasure and a loopback HTTP request. A fault injected after Sync flushes its receipt but before the shared transaction commits must leave neither a task nor a payment. Retrying the same operation must then succeed exactly once. AC-125 has server concurrency coverage. Testing a real bot remains pending. AC-135 belongs to the guest clients. AC-145 covers grouped and separate outcomes. Check [progress](45-progress.md) for outstanding acceptance.
