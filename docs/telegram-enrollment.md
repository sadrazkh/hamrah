# T1.1 · Private Telegram enrollment and recovery

Proposed transition contract under D-043 and AC-102. [Existing web pairing](92-telegram.md) remains the only deployed design. Independent starts, recovery, Mini App sessions and account transfer stay disabled. T1.2 requires the owner's decision on standalone recovery and account collisions. The [synthetic traces](../tests/fixtures/cloud/telegram-enrollment.json) exercise the proposal in a [pure model](../tools/conformance/test_telegram_enrollment.py). They do not prove live Telegram ownership.

## State and authority

Access alone resolves a validated numeric Telegram sender, scoped to the configured bot, to at most one Identity owner. Require the authenticated webhook, fresh private human sender matching the chat and an unused update. Exclude groups, business messages, forwarded starts and unverified launch data. Display names, phone numbers and usernames are presentation only. Never expose account existence through search or collision errors.

| State | Action and guard | Result |
|---|---|---|
| Unbound | Explicit private start | Offer separate creation or existing-account pairing. Explain cloud storage, optional second method and risk of Telegram loss. No account or consent yet. |
| Offered | Decline or timeout | Discard offer. A new start is required. |
| Offered | Explicit acceptance with fresh single-use offer bound to subject, bot, purpose and terms revision | Create one Identity owner, one personal workspace and owner membership. Bind the subject and attach entitlement ownership to that same principal. Enter sole. |
| Offered | Existing-account choice | Use current web pairing with both proofs and explicit destination. Reject occupied subject or destination. Enter linked without creating an account. |
| Sole or linked | Returning validated sender | Resume the same principal and workspace. Do not copy data or issue a browser or device session. Require independent consent for reports, drafts and reminders. |
| Sole | Fresh Telegram proof and a newly verified independent sign-in method bound to this owner on Hamrah | Enter linked. Pending methods, chat codes, a local device lock and active sessions do not count as recovery. |
| Sole | Disconnect, including loss of Telegram without another method | Reject disconnect. If unable to authenticate, withhold access. No takeover by support, a similar handle or a fresh account. |
| Linked | Disconnect with independent recent authentication for the same owner | Recheck a usable remaining method under lock. Remove binding, outstanding offers, Telegram grants, sessions, pending actions and delivery consent. Preserve the owner, workspace, other methods and entitlement. |
| Linked | Telegram lost, independent login verified | Recover through Hamrah, revoke old channel access as above, rotate affected sessions and notify through verified channels. Require new pairing to reconnect. |
| Suspended | Any start, acceptance, recovery, unlink, read or delivery | Deny. Reserve the binding, invalidate pending proofs and stop deliveries. Only the separate account lifecycle can lift suspension. |

## Existing account discovered later

Offer “Keep separate” by default. Opening another account requires its own login, with no transfer of history, credentials, subscription or consent. Proving both owners does not authorize reassignment of an occupied subject. To switch, first establish and verify a surviving method on the Telegram-created owner. Disconnect there explicitly. Then use a new pairing challenge initiated from the intended account and check the exact destination and private subject again. Never merge workspaces. Reject a destination already paired elsewhere. Preserve both roots even when the owner abandons the switch.

## Transactions and failure

Use short-lived single-use offers, no longer than the current five-minute pairing window. Keep only a digest. Access coordinates one shared PostgreSQL transaction across participating contexts. Serialize claims on the bot and numeric subject, lock affected principals in stable order, recheck status, unique bindings, challenges, terms and remaining credentials, then commit all changes or roll back. Duplicate accepted updates cannot perform writes or resend private content. A fresh start after a lost response resumes the committed owner. Racing removals must leave an independent usable method. Recheck authorization before every read and send. Never collect Hamrah passwords, recovery codes or passkeys in chat. Log only non-sensitive outcomes.

Run python -m unittest discover -s tools/conformance -v from the repository root. Roll back this document, traces and model together. No migration or operator action is required.
