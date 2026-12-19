# A09 · Android foreground synchronization

| Field | Value |
|---|---|
| Stable ID and status | A09-FG, implemented |
| Owner | Android account screen and [replication client](../android/app/src/main/kotlin/hamrah/sync/CloudClient.kt) |
| Decisions | D-005, D-024, D-038 and D-042 |
| Dependencies | [A09](37-work-items.json), [connected Android](51-android-connected.md), [server sessions](42-connected.md), [protocol](08-sync.md) |
| Acceptance | AC-034, AC-039, AC-043, AC-145 and AC-146 within the limits below |

## User outcome and scope

Opening the signed-in cloud screen, resuming it or recovering a validated default network initiates a pull. While that screen remains resumed, Android checks for changes about once a minute. Users can also refresh manually. The guest workspace remains local and usable without a connection. Leaving the screen or pausing the app stops scheduling and releases the connectivity callback. An already started network operation may finish under the connection mutex. [Optional scheduled delivery](65-android-protection.md) runs independently. It shares the [durable queue](60-android-queue.md) and does not use push notifications.

## Rules and state transitions

- The [foreground loop](../android/app/src/main/kotlin/hamrah/sync/ForegroundSync.kt) observes the default network through Android's normal `ACCESS_NETWORK_STATE` permission. A disconnected screen keeps its saved records and displays an offline notice. For example, after a failed pull the automatic retry starts after 10 seconds, doubles to 300 seconds and adds up to two seconds of jitter. Success restores the 60-second interval. Repeated identical network signals do not start extra loops.
- The [account model](../android/app/src/main/kotlin/hamrah/composition/AccountModel.kt) waits for an explicit action to finish and ignores late poll results after another user action starts. Every poll rechecks the signed-in owner, origin and workspace under the storage mutex. Denial clears the session and stops polling. The server may read cloud data. Local encrypted storage and expiry follow [Android session rules](51-android-connected.md).
- A guest preview or interrupted transfer suspends polling. A poll must never preview, approve, submit, resolve warnings, cancel or mutate guest data. Uncertain task operations use receipt lookup and a pull only. A stale operation reports a conflict. The screen never overwrites the server with an old selection.

## Contract and examples

The existing [schema-1 routes](20-openapi.json) remain unchanged. A change at revision 42 on another device appears after the next `GET /v1/sync/changes` from revision 41. Acknowledge only a cursor saved with complete batches. If the cursor is invalid, reacquire the snapshot. A server reset preserves pending intents for reconciliation. HTTP authentication failures require renewed authorization. A local owner change prevents a scheduled poll from issuing requests for the former account.

## Acceptance and evidence

| Case | Expected outcome | Check |
|---|---|---|
| A09-FG-1 | Initial connection and recovery each start one pull. Duplicate availability events have no effect. | [Loop tests](../android/app/src/test/kotlin/hamrah/ForegroundSyncTest.kt) |
| A09-FG-2 | Repeated errors back off. A successful poll resets the interval. | Same loop tests |
| A09-FG-3 | No traffic for an unsigned profile, mismatched owner or pending guest review. Ordinary pulls issue only changes and acknowledgment for a healthy cursor. | [Client tests](../android/app/src/test/kotlin/hamrah/CloudClientTest.kt) |

## Delivery and rollback

No schema migration or new server capability is required. Roll back by disabling the lifecycle observer and retaining the manual action. Preserve the sealed file, keys, pending operations and guest database. Verify foreground transitions, captive portals, VPN changes, clock drift and battery cost on target hardware before general rollout. The timer values are implementation defaults and can be tuned after measurements.
