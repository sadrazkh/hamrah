# D1 and D2 · Connected planning and text review on web

Status · Online web and PWA controls for the existing [civil schedule](44-planning.md), [assistant review](46-assistant.md) and schema 1 replication contracts. Planning IDs refer to the [remaining work table](67-phase-planning.md). The host transaction owns each command. No endpoint, migration, speech provider or guest transfer is added.

## Scheduling

The [account dialog](../web/src/ui/CloudAccount.tsx) shows the [connected editor](../web/src/ui/CloudPlanning.tsx) when online. Require an authenticated owner, the server command capability, no pending local task edits and no guest transfer in progress. Authorize the session under the account lock before submitting.

1. Review the title and optional ISO Gregorian date. For a clock time require the date and Asia/Tehran zone. Omit reminder fields on untimed tasks. For timed tasks the default is 10 minutes before, with -1 for off, 0 at the start and an upper bound of 10,080 minutes.
2. Select once or create a bounded daily, weekly, monthly or yearly rule with an interval of 1–365, Persian or Gregorian calendar, clamp or skip for missing dates, and an inclusive end. Recurrence dates are computed by the server, which rejects oversized expansions. Review freezes the displayed fields. An explicit second action submits CreateTask or CreateRecurringTask.
3. Use SetReminder on one open timed occurrence at its displayed version. The editor inherits the task default until overridden. Other occurrences are unaffected. The account dialog integrates [foreground reminder delivery](../web/src/ui/DueReminders.tsx). This is separate from permission prompts, service-worker push delivery and device alarms.

## Assistant

The [suggestion panel](../web/src/ui/CloudAssistant.tsx) explicitly identifies server processing. Only the submitted text is captured, with locale, timestamp, Tehran zone and external processing disabled. The user can correct or rephrase the input after rejection. A capture creates proposals only.

- Display ready and incomplete draft items from the replica. Show dates, amounts and account/category names before approval. Revise one field at a time against the current item version. Require a unit before sending an amount as positive integer IRR. Never infer the multiplier. Create missing wallets and categories in the ledger first.
- The [command builder](../web/src/sync/assistant.ts) supports one ready suggestion or one ready task plus one ready expense from the same capture. A task targets the current calendar state if present. An expense targets the wallet, category and its backing ledger account. Confirming a task leaves its incomplete sibling available. Dismissal requires separate approval. Combined approval binds both item versions and both target sets in one atomic command. A pending field edit disables the combined control. A warning must be accepted for that exact pair or cancelled. No item from another message can join the approval.
- For a balance warning check account, policy version, replica revision and known warning code. Require another explicit confirmation using a new operation ID. A changed revision invalidates the action. Blocked commands and missing evidence never authorize a payment.

## Recovery, acceptance and rollback

The [online request path](../web/src/sync/planning.ts) writes only the operation ID, entity ID, epoch and revision to an owner/workspace-scoped marker before dispatch. It never writes raw text or credentials to this marker. A lost response triggers receipt lookup and a pull. An unresolved marker blocks new submissions in this panel, including after reload. Recover using Check receipt. If inspection is necessary, refresh the replica and explicitly discard only the marker. Never reissue a lost command automatically. Clearing browser data loses the marker. The app cannot guarantee recovery after site-data removal.

Run [planning tests](../web/tests/planning.test.ts) from web with npm test. On the local HTTPS fixture exercise a timed weekly task for two slots, override a single reminder and check its sibling. Capture a mixed command with a unitless amount and a timed call, confirm only the call, resolve the outstanding amount, inspect financial targets and accept any balance warning separately. Verify results after refresh. An offline account retains the [existing task queue](61-web-queue.md) for supported changes. New task creation and text capture need a connection.

Before reverting the bundle resolve unknown operations and retain existing browser data. Older clients may hide open drafts or pending markers. A compatible client can still review the server proposals. No scheduled payment, arbitrary model execution, series-wide rescheduling, browser system notification or hardware performance guarantee is implied.
