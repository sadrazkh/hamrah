# Connected financial reports and wallet settings

| Field | Value |
|---|---|
| Stable ID and status | A09 and W09 extension, implemented in Android and web |
| Owner and affected paths | Finance owns ledger writes. [Android projection](../android/app/src/main/kotlin/hamrah/sync/FinanceReport.kt), [Android UI](../android/app/src/main/kotlin/hamrah/ui/account/FinanceReport.kt), [web projection](../web/src/sync/finance-report.ts) and [web UI](../web/src/ui/FinanceReport.tsx) consume the authorized replica. |
| Decisions and dependencies | D-028, D-031, [ledger rules](43-finance.md), [client receipt flow](56-ledger-clients.md), [sync protocol](08-sync.md), [contract](20-openapi.json) |
| Acceptance cases | RPT-01 through RPT-05 below |

## User outcome and scope

Expand the income and expense report in the connected ledger. The report reads posted lines from the selected workspace, including locally cached rows when offline access is available. Guest records and unsent commands stay separate. Review the current wallet settings to change how the server handles unknown and negative balances independently. Settings require connectivity. This release does not add account sharing, a forecasting engine or a bank payment channel.

## Rules and state transitions

- Anchor today to `Asia/Tehran`. Month to date, previous month and year to date use the Persian calendar in Persian and the Gregorian calendar in English. Compare inclusive Gregorian business dates. Custom dates accept valid Gregorian dates from 1900 through 2200, the same interval used by the all-dates preset.
- Use arbitrary-precision integer IRR for sums. Debit minus credit is positive spending for expense accounts. Credit minus debit is positive income for income accounts. Group by ledger account ID and display the account name. Omit zero groups. Net equals income less expenses. Opening equity, loan principal and transfers between wallets do not count as income or expense. Expense lines for fees count.
- Count all postings, including reversals, on their original business dates. For each cash or bank wallet sum signed movement during the interval. Carry earlier postings into the day-end balance. Combine all lines on a day before checking the closing balance. Show the earliest occurrence of the lowest negative closing balance within the interval starting from a known opening. Never infer a negative balance for an unknown opening. Historical lows are informational. The server enforces policy on current projected outflow.
- Each wallet has a separate policy ID and version. Both unknown and negative modes take `warn`, `block` or `allow`. New wallets default to warning with explicit confirmation. Setting a previously unknown opening is optional and irreversible in this UI. Enter whole IRR, including zero, together with the opening date. This amount adds to existing movements. Prior postings remain intact.

## Contract and examples

A reviewed `SetBalancePolicy` command targets the policy ID and sends its exact `baseVersion`. For example, a payload of `{"unknownPolicy":"warn","negativePolicy":"block","openingAmount":"0","openingDate":"2024-03-20"}` establishes a known zero opening. Omitting both opening fields changes only behavior. Supplying only one field or replacing an existing opening is invalid. Cancel before confirmation to leave the ledger unchanged.

The Finance module writes any opening entry and policy under the existing transaction coordinator. Check the receipt, workspace epoch, entity, installed revision and incremented policy version. A newer version requires review. Server rejection, expired authorization and missing proof never imply success. Recover uncertain writes by receipt lookup with the original operation ID. An explicit warning override requires a new operation ID and the server proof.

Web accepts one reviewed offline expense, income or transfer per owner and workspace. Store its original operation ID, body, summary, epoch and revision in `hamrah-ledger-operations`. The local browser profile can read this copy. Reconnect and explicitly confirm sending. If the replica epoch or revision changed, inspect and discard the unsent item before recreating it. IndexedDB atomically replaces the unsent item with receipt correlation metadata before dispatch. Discard applies only to unsent items. Never replay a possibly sent payment automatically.

Android keeps confirmed deferred entries, account creation, corrections and reversals in the sealed queue. The first dispatch after reconnect checks the reviewed revision. Stale entries require review. A warning still requires explicit acceptance. The server can read synchronized records. Neither client counts queued records as posted balances.

## Acceptance and evidence

| ID | Given | When | Then | Automated check or manual evidence |
|---|---|---|---|---|
| RPT-01 | 2024-03-19 at 21:15 UTC | Open Persian year to date | The range starts and ends on March 20. The previous month ends March 19. | Both projection suites |
| RPT-02 | Earlier opening 10, reversed 999, corrected expense 20 and fee 1 | Receive 9007199254740993 the next day | Expense 21, net 9007199254740972 and historical low -11 survive exact arithmetic. | Both projection suites |
| RPT-03 | Unknown wallet | Confirm a zero opening and block negative outflows | Target the policy version, preserve the zero and prevent a second opening. | Both projection suites and connected ledger acceptance |
| RPT-04 | Browser holds a reviewed offline expense | Another change advances the replica | Keep the unsent expense for inspection. Do not send automatically. | Web projection suite |
| RPT-05 | Two clients review the same wallet version | Both submit different settings | Only the first writer succeeds. The second inspects the current policy. | Manual two-client check against [the HTTPS fixture](53-live.md) |

See [web tests](../web/tests/finance-report.test.ts) and [Android tests](../android/app/src/test/kotlin/hamrah/FinanceReportTest.kt). Simulated calendars and fixtures do not establish physical device performance.

## Delivery and rollback

Keep sync schema 1 and the existing receipt endpoint. No database migration is required. Disable the UI entry points independently while retaining pending records, local storage keys, posted entries and receipts. Drain or explicitly resolve pending commands with a compatible client before downgrading. Inspect outcome codes and operation IDs without logging amounts or descriptions. No new owner decision is required.
