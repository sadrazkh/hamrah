# S07 · Registered cloud reads

| Field | Value |
|---|---|
| Status and owner | Server implementation. [Host](../server/src/Hamrah.Host/Controllers/QueriesController.cs) exposes [Workflows](../server/src/Hamrah.Workflows/Queries/RegisteredReads.cs) |
| Dependencies | D-038, D-039, [connected sessions and sync](42-connected.md), [ledger](43-finance.md), [planning](44-planning.md), [text review](46-assistant.md) |
| Contract | [Read schema](21-read.graphql), [registered documents](22-operations.graphql), [examples](23-examples.json), [authorization](27-access-policy.json) |
| Acceptance | AC-079, AC-084, AC-091, AC-093, AC-094, AC-113 |

## User outcome

An authenticated owner can inspect committed cloud data for a day, a financial interval, a captured draft or a move proposal. Local guests keep reading local data. A successful read never imports a guest record, confirms a suggestion, mutates domain data, acknowledges a queue or advances the replica cursor. A client with pending edits must keep them distinct from these cloud results.

## Transport and authorization

Send `POST /v1/graphql` over HTTPS with JSON containing exactly `operationName` and `variables`. The four operation names select fixed server projections of the registered GraphQL documents. This host has no general GraphQL interpreter. Document text, digest overrides, arbitrary selections, introspection, mutations, batch arrays, URL parameters, unknown variables and client page sizes are unsupported. The hashes in the registry identify the design documents for conformance checks. Clients send only the registered name and variables.

Use the same bearer token or same-origin protected cookie and CSRF header as other POST requests. Every read rechecks the active actor, session, device and membership in the requested workspace. The workflow opens the workspace head under the shared transaction lock before loading owner projections. The personal-space owner has access to all four registered projections. Revisit field authorization before introducing other membership roles. The server sees submitted variables and authorized cloud data. Responses use `Cache-Control: no-store`.

The [test-only Mini App exchange](92-telegram.md) issues a separate five-minute token. Send it as `Authorization: Mini <token>` without a web session cookie. Only Today, ReviewSchedule and ReviewMoney accept this channel. ReviewDraft, ordinary sign-in, sync and mutation routes remain outside the grant. Keep launch data and session secrets out of logs, URLs and persistent browser storage.

Example request for a day without the money panel

```json
{
  "operationName": "Today",
  "variables": {
    "ws": "00000000-0000-4000-8000-000000000001",
    "day": "2026-12-17",
    "zone": "Asia/Tehran",
    "money": false
  }
}
```

An empty workspace returns this shape with its own epoch and read instant

```json
{
  "data": {
    "today": {
      "snapshot": {
        "workspaceId": "00000000-0000-4000-8000-000000000001",
        "epoch": "00000000-0000-4000-8000-000000000003",
        "revision": "0",
        "asOf": "2026-12-17T10:40:00Z"
      },
      "tasks": { "nodes": [], "pageInfo": { "hasNextPage": false, "endCursor": null } }
    }
  }
}
```

## Fixed selections

- `Today(ws, day, zone, money, after?)` requires a Gregorian civil date, an IANA zone and a Boolean. The caller chooses the day in the requested zone. Match stored occurrence dates and original business dates without reinterpreting a purchase or scheduled civil time as UTC. Return the occurrence ID, version, current title, state and stored planning fields. Sort timed occurrences first, then untimed ones, with ID tie-breaking. With `money=false` the workflow skips Finance entirely and omits both monetary fields. Otherwise `expenses` is signed spending for that day and `duePayments` lists open [payment slots](86-cloud-dues.md) for the exact civil day in ID order, including checks and rent. Each installmentId is the slot UUID. Outstanding is a whole IRR string. An empty list means no open slots. Paid and cancelled slots are absent. The list repeats across task pages and must not be added together.
- `ReviewMoney(ws, from, until, after?)` requires an inclusive start and exclusive end covering 1 to 366 days. `accounts` lists bank, cash, receivable and payable accounts. `version` belongs to the account. `balance` is the current balance across all sealed postings. Missing opening yields `balanceKnown=false` and a null balance. `netChange` covers only the requested interval, excluding opening equity movements. Debit increases an asset, credit increases a payable. `netExpense` sums expense-account movement including transfer fees, with prior documents and reversals offset. Show one active row per effective chain, excluding openings and cancellations. Use root ID, latest effective ID, chain version and first-line principal. Order by original business date and instant descending, then root ID. Amounts and counters use exact decimal strings.
- `ReviewDraft(ws, id)` uses the capture ID. Return ordered live item projections with the [S06 states and intents](46-assistant.md), including used and dismissed rows, excluding erased ones. Missing account and category fields have authorized choices. For an ambiguous amount, `amount.ambiguous` allows a fresh unit-bearing expression. The server does not reconstruct choices from discarded raw input. The client can offer locally retained options. Display previews are derived from typed fields. Confirmation still requires exact versions and targets through sync.
- `ReviewSchedule(ws, id)` returns the proposal's original calendar version, affected block IDs, expected versions and proposed instants with `action=move`. The current scheduler only proposes complete moves, so `unplacedMinutes` is zero. Applying still checks calendar and block versions. Reading alone never moves a block.

## Continuations and errors

Task and entry pages contain at most 20 nodes. Omit `after` or send null to begin. If `hasNextPage` is true, send the protected `endCursor` as `after` with identical filters and credentials. It binds the last ID, operation, filters, member, device, workspace, epoch and revision. At the end `endCursor` is null. Each page reauthorizes and locks a fresh read. A changed head invalidates the continuation.

| Situation | Outcome | Client action |
|---|---|---|
| Missing or inaccessible draft or proposal within an authorized workspace | 200 with the requested field null | Close the stale preview |
| Malformed request or cursor, changed filters or device | 400 `input.invalid` | Correct the input or restart paging |
| Missing or invalid session | 401 | Reauthenticate before retry |
| Denied membership, TLS or CSRF check | 403 | Preserve local work and check access |
| Changed epoch or revision | 409 `read.stale_cursor` | Discard partial pages, refresh from the beginning |
| Connection interrupted or server unavailable | No usable result or 503 | Keep the local view and retry the read |

Errors outside successful execution use the host problem envelope. A failed finance read must remain unavailable. Avoid logging variables, private projections or cursor contents.

## Verification and rollout

Run [registered read tests](../server/tests/Hamrah.Integration.Tests/RegisteredReadTests.cs) and the [repository checks](../AGENTS.md). Cover denied selection, access loss, hidden money, tied times, stale cursors, large IRR values, unknown openings, corrected and cancelled purchases and versioned previews. Keep documents and response shapes stable during the six-month compatibility window. Add incompatible changes under new operation names.

No database migration is required. Persist the existing Data Protection key ring. Roll back by withholding this route and preserving existing sync and local data. This first implementation materializes module snapshots under the head lock. Paging bounds the returned task and entry lists, while the memory and lock duration still scale with workspace size. Measure these costs and add indexed module-owned queries before a large rollout. No client connection, cross-device acceptance or live invalidation is implied.
