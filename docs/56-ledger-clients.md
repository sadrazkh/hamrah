# A09 and W09 · Connected personal ledger

| Field | Value |
|---|---|
| Scope | Android and web personal workspace, online commands, local guest storage preserved |
| Owner | [Android finance client](../android/app/src/main/kotlin/hamrah/sync/CloudFinance.kt), [Android view](../android/app/src/main/kotlin/hamrah/ui/account/CloudFinance.kt), [web finance client](../web/src/sync/cloud-finance.ts), [web view](../web/src/ui/CloudFinance.tsx) |
| Dependencies | [Server ledger](43-finance.md), [replication](08-sync.md), [OpenAPI](20-openapi.json), [web sessions](50-web-connected.md), [Android sessions](51-android-connected.md) |
| Delivery | Existing schema 1 and `/v1/sync`. No change to PostgreSQL, Room or the local guest store. |

## User outcome

The cloud account shows cash and bank balances plus active documents. Opening equity and transfers appear separately from ordinary income and expenses. A blank opening means unknown. A zero opening is a known balance. An unknown account shows net movement and an explicit unknown-balance label.

The user selects a record type, checks a summary and confirms the command. No command pays anyone through a bank. New records use the current instant and the `Asia/Tehran` business calendar. Toman input is the default. Convert whole amounts to canonical decimal strings in IRR and enforce the signed 64-bit bound without floating-point arithmetic. The clients accept ASCII, Persian and Arabic-Indic digits.

| Intent | Wire command | Required behavior |
|---|---|---|
| Add a cash or bank account | `CreateAccount` | Omit both opening fields when unknown. Otherwise send `openingAmount` and the Tehran `openingDate` together. |
| Add a category | `CreateAccount` | Select expense or income. The category ID returned by the projection differs from its backing ledger account. |
| Record a purchase or income | `RecordExpense` or `RecordIncome` | Choose a wallet and a matching category ID. Include positive IRR and an optional description. |
| Move money between accounts | `Transfer` | Require two distinct wallets. This interface handles principal without an added fee. |
| Correct a posted amount | `CorrectEntry` | Review original document, then provide the new amount, root ID, effective ID and chain version. The server reverses the former posting and books its replacement on the original business date. |
| Reverse an entry | `CancelEntry` | Review permanence and send the same predecessor proof. No currency field in this payload. Never erase posted history or reverse opening equity through this UI. |

## State transitions and failure handling

1. Read the separate cloud replica. Sum every signed posting by account using arbitrary-precision integers. Include all reversals. In the current document list, skip reversal documents and superseded IDs. A replacement keeps its root and current `chainVersion`. The server owns the transaction, balancing, warnings and versions.
2. Check the owner, workspace, schema, available commands and guest review state. Review the entered values before saving. A locally changed revision invalidates the displayed review. The command has a fresh operation ID. A new entity gets a distinct ID.
3. Before pushing, persist a single unresolved operation per owner and workspace. Web uses `hamrah-ledger-operations` in IndexedDB for correlation metadata. Android stores the command and review in the existing sealed state scoped to origin, owner and workspace. Do not copy approved financial data into guest records. Cloud data is readable by the authorized server. Browser profiles can access the local replica.
4. An accepted response requires the expected operation, entity and epoch. Pull through the receipt revision and check the entity projection before unlocking another submission. On an uncertain reply consult `GET /v1/sync/receipts/{operationId}` and pull. A missing receipt is an instruction to inspect the ledger. Never resubmit the uncertain payment automatically. Reopen using the original account to recover pending writes.
5. For `needsConfirmation` validate the wallet policy version and observed revision. Show the affected wallet and the unknown or negative condition. Only a separate explicit acceptance sends the unchanged reviewed command with a new operation ID and the returned warning. A blocked policy has no bypass. A stale warning requires fresh review. Android can retain the warning in sealed storage. Web keeps it only in the active review and requires a fresh command after losing that review.
6. See [reports and wallet settings](63-reports.md) for offline financial commands, balance policy changes and reporting. Principal tracking, fee entry and scheduled settlements remain separate. Guest expenses remain available offline. Signing in alone never copies them.

## Acceptance and rollback

[Web cases](../web/tests/cloud-finance.test.ts) and [Android cases](../android/app/src/test/kotlin/hamrah/CloudFinanceTest.kt) cover exact amounts, Tehran opening dates, reversal-aware balances, policy refusals, approval and interrupted writes. Use the [HTTPS fixture](53-live.md) to check against real controllers and a disposable database.

For a synthetic acceptance run, add a cash wallet with an unknown opening and an expense category. Confirm an expense, dismiss the balance warning and verify that no charge appeared. Repeat and accept explicitly. Check that the other client sees exactly one expense and the signed net movement. Add a second wallet and exercise a transfer, then correct and reverse it. Compare both wallets against the resulting posting totals. Confirm the guest timeline is unchanged.

Roll back by disabling the connected ledger UI and retaining pending records and their keys. Reconcile unresolved operation IDs before creating a replacement command. Preserve ledger rows, policies, change batches and server receipts.
