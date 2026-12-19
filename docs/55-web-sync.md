# W09 · Foreground web synchronization

| Field | Value |
|---|---|
| Status | Implemented for the visible account dialog |
| Owner | Web · [foreground scheduler](../web/src/sync/foreground.ts), [account dialog](../web/src/ui/CloudAccount.tsx) |
| Dependencies | [Replica protocol](08-sync.md), [web account](50-web-connected.md), [OpenAPI](20-openapi.json) |
| Acceptance | AC-145, AC-146 and the web portion of AC-147 |

## User outcome and scope

Opening the account dialog checks the browser session and pulls the selected workspace. While the dialog stays visible, changes from another device can appear without pressing Refresh. The guest timeline works independently offline. The component never starts a guest import, approves a pending review or replays a user command on a timer.

## Rules and state transitions

- Coalesce page restoration, tab visibility, window focus and network recovery events for 250 ms. Check every 45 seconds when visible and online. Stop periodic checks after two minutes without interaction so background traffic cannot perpetually renew an idle session. The next interaction resumes polling. Closing the dialog removes the listeners and timers.
- A session that returned 401 on open stays signed out. A transport failure during the initial session lookup allows automatic retry only on an untouched sign-in form. Once authenticated, verify the session and selected workspace before every pull. A denied or changed session clears the account view. Do not retry credentials.
- Serialize automatic and manual actions. Skip automatic checks during an active request or guest transfer review. Never clear a pending confirmation to show a refresh. On a transient failure display a stale-data notice and retain the previous replica. The next eligible check observes bounded exponential backoff and jitter. A rate limit pauses automatic checks for at least one minute. Manual refresh remains available.
- Apply the same schema, epoch, revision and cursor checks as manual refresh. Persist the replica before sending the ACK. Never update guest rows from this path. When the destination changed during review, the original revision still binds approval. Rejection requires a new review.

## Contract and examples

For example, after a phone finishes a scheduled task, returning to the visible web account triggers a session check, a change pull and an acknowledgment. A lost cursor requires a snapshot. An offline browser retains its guest work and a pending transfer remains paused on reconnect. A read alone generates no push. Reconciliation may send previously authorized [offline proposals](61-web-queue.md).

## Acceptance and evidence

| Case | Given | When | Then | Check |
|---|---|---|---|---|
| W09-W7 | Visible signed-in dialog | Resume, reconnect or wait while active | Coalesce events, skip hidden, offline and idle periods, remove timers on close | [Scheduler tests](../web/tests/foreground.test.ts) |
| W09-W8 | Committed cursor | Pull fails or skips a revision | Keep the cursor and avoid partial ACK | [Replica tests](../web/tests/cloud.test.ts) |

## Delivery and rollback

Serve the updated bundle on the existing HTTPS origin. No database or service-worker schema change is required. Roll back to manual refresh by restoring the previous bundle without clearing either IndexedDB database. [Background delivery](62-web-background.md) requires separate consent and browser support. Disable it and resolve offline proposals before downgrading.
