# Android cloud account and guest review

| Field | Value |
|---|---|
| Stable ID and status | A09 · Account UI implemented, device acceptance pending |
| Owner and affected paths | Android · [Cloud tab](../android/app/src/main/kotlin/hamrah/ui/account/CloudScreen.kt), [review](../android/app/src/main/kotlin/hamrah/ui/account/TransferReview.kt), [screen state](../android/app/src/main/kotlin/hamrah/composition/AccountModel.kt) |
| Dependencies | [D-042](01-product.md), [Q01 and S07](37-work-items.json), [connected sessions](42-connected.md), [guest import](48-guest-import.md), [manifest rules](49-client-transfer.md) |
| Acceptance | [AC-131](30-physical-design.md), [AC-145 through AC-147](34-first-flow.md) |

## User outcome and scope

Today, agenda and purchases continue to use local guest data, including offline. The separate Cloud tab restores saved state on entry. An authenticated user can view the last saved cloud tasks and purchases, refresh them manually or [on resume](54-android-sync.md) and copy selected local data. The user can leave at any point to use guest features. Going back never implies approval or cancellation.

The user can mark a scheduled cloud occurrence done or reopen it online. See [ledger corrections](56-ledger-clients.md) and [schedule changes and trash](58-android-schedule.md) for additional online actions. This slice supports one workspace per Android session. Continuous upload, propagation of subsequent guest edits, arbitrary workspace switching, passkeys and background transfer are outside this UI.

## Online occurrence controls

- Follow [planning semantics](44-planning.md). Show **Mark done** or **Reopen** only when the occurrence has a supported state, a version and a session scope. The accessible button name includes the title and scheduled slot. The action affects one occurrence. It MUST NOT update another occurrence, the series or a guest task.
- Reject taps during an active request, any guest review or upload, or an unresolved task operation. Check that the selected row still belongs to the displayed state. Pass the original row and explicit target state to `CloudClient.setTaskDone`. Show the returned cloud state after success. No optimistic toggle or offline edit queue is available.
- A conflict or rejection shows a localized message with **Refresh**. A pending operation keeps a visible warning across restarts. Disable further status changes and hide transfer selection until the client reconciles it through **Refresh**. The user can still sign out and use guest features.

## Rules and state transitions

1. **Signed out.** Enter the trusted HTTPS origin and email. Registration requests a code, then asks for the 43-character code and a password of 15 to 128 characters. Resend requests a fresh code. Registration ends at sign-in. Password and code are masked and MUST stay out of saved instance state. Signing in MUST NOT upload guest data.
2. **Signed in.** Show the email, origin, workspace suffix and revision above the cloud records. Refresh explicitly requests changes. Render dates in the selected locale. Show whole tomans when divisible by ten, otherwise show the exact amount in IRR. Signing out clears the session and cloud view. If server revocation cannot be confirmed, explain the local sign-out. Pending work stays scoped to its original server, owner and workspace.
3. **Choose sources.** Both groups start unchecked. Open tasks and purchases with their accounts and categories are separate choices. Counts describe local candidates. Drafts, completed tasks and corrected purchases stay local. Preview sends identifiers, versions, types and digests for eligible records. The review shows excluded counts when present. Titles and amounts MUST wait for approval.
4. **Review destination and decisions.** Transfer all requires an empty destination with all rows classified as new. Merge suggests creating new items, linking previously matched items and skipping conflicts. A user can skip a proposed creation or link. Confirmation requires at least one create or link and all dependencies of created expenses. Show counts and wallet policies. Keep edits in memory across rotation and tab switches. A fresh process may restore the preview with default suggestions. Require explicit confirmation again for any unapproved plan.
5. **Pending.** After approval, resume the saved transfer through [CloudClient](../android/app/src/main/kotlin/hamrah/sync/CloudClient.kt). A balance challenge must identify the purchase and its referenced wallet. Show the amount and cause. Accepting applies only to the current challenge. A second challenge requires a second action. Leaving the tab, resuming, or tapping cancel MUST NOT acknowledge a warning.
6. **Terminal.** Report completion only after reconciliation. Cancel a stale plan before starting a new preview. If cancellation discovers a completed transfer, offer resume to reconcile it. Keep the original guest rows on all paths.

## Contract and examples

Use the existing [OpenAPI contract](20-openapi.json) and [queue implementation](../android/app/src/main/kotlin/hamrah/sync/CloudTransfer.kt). The UI never constructs a receipt, changes an operation ID, advances a sync cursor or writes guest data.

| Synthetic input or event | Expected result |
|---|---|
| A local 120,005 IRR purchase and an open task, tasks selected alone | The preview includes only the task. The local purchase remains untouched. |
| User skips the account required by a purchase | Disable confirmation until the account is included or the purchase is skipped. |
| Session denied or expired | Return to sign-in. Another owner cannot see or resume the original queue. |
| Another client changes the destination or a local edit invalidates the plan | Show the stale review message. Cancel and request another preview. |
| Final chunk returns HTTP 409 with `guest.balance_review` | Show the matching expense and wallet. Require a deliberate acceptance before sending the review token. |
| The final reply is lost | Resume by checking server status. A completed transfer reconciles the original receipts without posting new purchases. |
| Another client completes the displayed occurrence first | Show a conflict and let the user refresh. Do not toggle the newer state back. |
| A completion reply is lost | Keep the pending warning while the outcome is uncertain. Refresh checks the operation and latest cloud state. |

## Acceptance and evidence

The resource check compares English and Persian keys, numbered placeholders and references in Kotlin. It does not exercise Compose layouts. Run these cases on a test build using a disposable account and synthetic data before external acceptance.

| ID | Given | When | Then | Evidence |
|---|---|---|---|---|
| A09 | Narrow display, English and Persian | Register, resend, sign in, refresh, go offline and sign out | Controls remain reachable with the keyboard open. Guest records survive. | Device check pending |
| A09 | Two recurring slots and a local copy | Activate Mark done twice quickly, refresh, then reopen | One mutation per deliberate action, labelled by title and slot. The sibling and guest copy remain unchanged. | Device check pending |
| `AC-131` | Cursor on either side of the retention floor | Refresh | Incremental pull or replacement snapshot keeps guest data intact. | Connected check pending |
| `AC-145` | Two purchases requiring warnings | Accept one, then leave and reopen | The second still needs confirmation. | Device check pending |
| `AC-146` | Approved transfer interrupted after commit | Restart and resume under the same account | One cloud effect, original guest rows and a reconciled queue. | Passed with Room and a recreated client. Device process death pending |
| `AC-147` | Restored server or changed epoch | Refresh and compare with a second client | Reconcile once or request review. Never silently replay an obsolete plan. | Two-client check pending |

## Delivery and rollback

This view adds no Room migration or API version. To pause delivery, hide the Cloud entry point while retaining local storage, the sealed queue and its keys. Keep the same identity checks on re-enable. Capture only synthetic test results and error categories in reports. Never include a real email, code, token or financial record.
