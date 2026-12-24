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
- A session that returned 401 on open stays signed out. A transport failure during the initial session lookup allows automatic retry only on an untouched sign-in form. An answer that arrives after someone started filling in the form is ignored. Once authenticated, verify the session and selected workspace before every pull. A denied or changed session clears the account view. Do not retry credentials.
- Serialize automatic and manual actions within the dialog and, through the `hamrah-account` Web Lock, across tabs. Without Web Locks a page-level queue also covers a dialog that was closed and reopened. Skip automatic checks during an active request or guest transfer review. Never clear a pending confirmation to show a refresh. On a transient failure display a stale-data notice and retain the previous replica. The next eligible check observes bounded exponential backoff and jitter. A rate limit pauses automatic checks for at least one minute. Manual refresh remains available.
- Apply the same schema, epoch, revision and cursor checks as manual refresh. Persist the replica before sending the ACK. Never update guest rows from this path. When the destination changed during review, the original revision still binds approval. Rejection requires a new review.

## Typing and submitting during a sync

An automatic sync and a lost connection are background events. They never disable a field, move focus, unmount a form or trap the dialog. Only the first session restore and an action the user started mark the dialog as busy.

| Event | Forms and typed text | Submitting |
|---|---|---|
| Automatic sync runs | Stay enabled with focus and caret | Waits for the sync, then runs once. If the epoch, revision or connection state changed meanwhile, nothing is sent and the user reviews again. |
| Connection lost, with or without offline access | Stay open with the last known data | Refused with an explanation. Supported offline edits and payments can still be queued. |
| Reload or reconnect, same user, session, device and workspace | Stay open with the last known data until the new replica replaces it | As during a sync |
| New revision, edited record unchanged | Stay as they are | Uses the current version. An open financial review becomes stale and returns to the form. |
| New revision, edited record changed | Text stays, with a notice and the current values | Blocked until the user continues with the current version, which then becomes the base version |
| Epoch change after a server restore | Reset | New review |

- Sign-out, a session change in another tab, a 401 or 403 answer, a different workspace, expired offline access while disconnected and the [app lock](64-browser-protection.md) clear the replica, every form and its text. An answer that arrives afterwards is dropped. While disconnected, a timer applies the same clearing at the session expiry that the server reported.
- Unsent text exists in memory only. Closing the dialog discards it. Saving a private writing draft and queueing an offline edit stay explicit actions with their own storage.
- The dialog can be closed while the session opens, during an automatic sync and while an action waits for one. Closing drops the waiting action. A request already sent is neither cancelled nor repeated, and a reopened dialog waits for it. The dialog stays open while a user action is running.
- A task change with an unknown outcome hides the cloud section until a refresh, without discarding text in its forms. A plan with an unknown outcome shows only its receipt check. A confirmed receipt finishes that plan and leaves the other planning forms as they were.

For example, someone types a repayment of 2,000 IRR against an outstanding 5,000 IRR while another device records a payment that leaves 3,000 IRR. The amount stays in the field and the form shows the new outstanding value. Review is available after choosing the current version, and the command carries that version.

The savings allocation form still resets on every new revision.

## Contract and examples

For example, after a phone finishes a scheduled task, returning to the visible web account triggers a session check, a change pull and an acknowledgment. A lost cursor requires a snapshot. An offline browser retains its guest work and a pending transfer remains paused on reconnect. A read alone generates no push. Reconciliation may send previously authorized [offline proposals](61-web-queue.md).

## Acceptance and evidence

| Case | Given | When | Then | Check |
|---|---|---|---|---|
| W09-W7 | Visible signed-in dialog | Resume, reconnect or wait while active | Coalesce events, skip hidden, offline and idle periods, remove timers on close | [Scheduler tests](../web/tests/foreground.test.ts) |
| W09-W8 | Committed cursor | Pull fails or skips a revision | Keep the cursor and avoid partial ACK | [Replica tests](../web/tests/cloud.test.ts) |
| W09-W9 | Half-typed note, assistant message, plan, loan and saving | Sync, time out, reconnect, receive a new revision | Keep text, focus and caret, and send nothing | [Typing tests](../web/e2e/keep-typed-text.spec.ts), [savings](../web/e2e/keep-savings.spec.ts) |
| W09-W10 | Reviewed action or edited record | Tap during a sync, close during a write, change the record elsewhere | Send once or not at all, always against the displayed version | [Typing tests](../web/e2e/keep-typed-text.spec.ts) |
| W09-W11 | Private text on screen | Sign out here or in another tab, receive 401 or 403, reach session expiry, lock the app | Clear text from the page and storage | [Typing tests](../web/e2e/keep-typed-text.spec.ts) |

## Delivery and rollback

Serve the updated bundle on the existing HTTPS origin. No database or service-worker schema change is required. Roll back to manual refresh by restoring the previous bundle without clearing either IndexedDB database. [Background delivery](62-web-background.md) requires separate consent and browser support. Disable it and resolve offline proposals before downgrading.
